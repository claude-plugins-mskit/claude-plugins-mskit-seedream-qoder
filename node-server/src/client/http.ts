/**
 * 火山方舟 HTTP 调用层，遵循火山方舟 HTTP 调用的关键对外契约：
 * URL 构造（根地址追加 /images/generations）、Bearer 认证、429/5xx 重试、
 * 响应结构归一（success/data/usage/status/error/tools）、SSE 流解析。
 */
import { getActiveConfig, SeedreamConfig } from "../config/config.js";
import {
  SeedreamAPIError,
  SeedreamNetworkError,
  SeedreamTimeoutError,
  SeedreamMCPError,
  parseRetryAfter,
} from "../utils/core/errors.js";
import { log } from "../utils/core/log.js";

export interface ApiResult {
  success: boolean;
  data: unknown[];
  usage: Record<string, unknown>;
  status: string | null;
  error?: Record<string, unknown>;
  tools?: unknown;
  truncated_events?: number;
  deadline_exceeded?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractMessage(value: unknown, limit = 500): string {
  if (value == null) return "";
  let text: string;
  if (typeof value === "string") text = value;
  else if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const nested = obj.message ?? obj.msg ?? obj.error ?? obj.detail;
    text = nested != null && nested !== value ? extractMessage(nested, limit) : JSON.stringify(obj);
  } else text = String(value);
  return text.length > limit ? text.slice(0, limit) + "…" : text;
}

function responseError(endpoint: string, status: number, body: string): SeedreamAPIError {
  // 保留方舟的错误码，避免把内容审核拒绝误判为权限或网络问题。
  let code: string | undefined;
  try {
    const parsed = JSON.parse(body);
    const value = parsed?.error?.code ?? parsed?.code;
    if (typeof value === "string") code = value;
  } catch { /* 非 JSON 由原有文本逻辑处理 */ }
  return new SeedreamAPIError(`${endpoint} API 调用失败（HTTP ${status}）: ${extractMessage(body)}`, { statusCode:status, code });
}

export class SeedreamClient {
  readonly config: SeedreamConfig;

  constructor(config?: SeedreamConfig) {
    this.config = config ?? getActiveConfig();
  }

  /** 请求地址：根地址自动追加 /images/generations；已含该路径则不重复。 */
  buildGenerationUrl(): string {
    const base = this.config.base_url.replace(/\/+$/, "");
    return base.endsWith("/images/generations") ? base : `${base}/images/generations`;
  }

  private headers(): Record<string, string> {
    if (!this.config.api_key) {
      throw new SeedreamAPIError("API Key 未配置，请先通过配置面板或 set_api_key 设置");
    }
    return {
      Authorization: `Bearer ${this.config.api_key}`,
      "Content-Type": "application/json",
    };
  }

  /** 校验三项配置是否齐备，未齐备时给出引导错误。 */
  private requireConfig(): void {
    if (!this.config.api_key) throw new SeedreamAPIError("API Key 未配置，请先通过配置面板或 set_api_key 设置");
    if (!this.config.base_url) throw new SeedreamAPIError("请求地址未配置，请先通过配置面板或 set_base_uri 设置");
    if (!this.config.model_id) throw new SeedreamAPIError("模型未配置，请先通过配置面板或 set_model_id 设置");
  }

  /** 归一 API 响应为统一结构，对齐 _build_api_result。 */
  normalizeResult(payload: Record<string, unknown>): ApiResult {
    const data = Array.isArray(payload.data) ? payload.data : payload.data != null ? [payload.data] : [];
    let status = typeof payload.status === "string" ? payload.status : null;
    const topError = payload.error && typeof payload.error === "object" && !Array.isArray(payload.error)
      ? (payload.error as Record<string, unknown>)
      : typeof payload.error === "string" && payload.error ? {message:payload.error}
      : /blocked|sensitive|moderation|filtered|safety/i.test(String(payload.finish_reason || status || "")) ? {code:"content_filter",message:"内容审核未通过"} : null;
    const hasValidImage = data.some((item) => {
      if (!item || typeof item !== "object") return false;
      const obj = item as Record<string, unknown>;
      return typeof obj.url === "string" || typeof obj.b64_json === "string";
    });
    const usage = payload.usage && typeof payload.usage === "object" && !Array.isArray(payload.usage)
      ? (payload.usage as Record<string, unknown>)
      : {};

    if (topError && !hasValidImage) {
      return {
        success: false,
        data: data.length ? data : [],
        usage,
        status: "failed",
        error: topError,
        tools: payload.tools,
      };
    }
    const result: ApiResult = {
      success: true,
      data: data.length ? data : [],
      usage,
      status,
      tools: payload.tools,
    };
    if (topError) result.error = topError;
    return result;
  }

  /** 发起生成请求。requestData 为完整请求体；stream 时走 SSE 解析。 */
  async call(endpoint: string, requestData: Record<string, unknown>, stream = false): Promise<ApiResult> {
    this.requireConfig();
    const url = this.buildGenerationUrl();
    const body = JSON.stringify(requestData);
    const maxRetries = this.config.max_retries;
    const timeoutMs = this.config.api_timeout * 1000;
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: this.headers(),
          body,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (response.status === 429 || response.status >= 500) {
          const retryable = true;
          if (retryable && attempt < maxRetries) {
            const retryAfter = parseRetryAfter(response.headers);
            const delayMs = retryAfter != null ? retryAfter * 1000 : Math.min(1000 * 2 ** attempt, 15000);
            log.warning(`${endpoint} 返回 ${response.status}，${delayMs}ms 后重试（${attempt + 1}/${maxRetries}）`);
            await sleep(delayMs);
            continue;
          }
          const errBody = await response.text().catch(() => "");
          throw responseError(endpoint, response.status, errBody);
        }

        if (!response.ok) {
          const errBody = await response.text().catch(() => "");
          throw responseError(endpoint, response.status, errBody);
        }

        if (stream || (response.headers.get("content-type") || "").includes("text/event-stream")) {
          return await this.parseSse(response, endpoint);
        }

        const payload = (await response.json()) as Record<string, unknown>;
        return this.normalizeResult(payload);
      } catch (exc) {
        clearTimeout(timer);
        lastError = exc;
        if (exc instanceof SeedreamAPIError) throw exc;
        if (exc instanceof Error && exc.name === "AbortError") {
          if (attempt < maxRetries) {
            log.warning(`${endpoint} 调用超时，重试（${attempt + 1}/${maxRetries}）`);
            continue;
          }
          throw new SeedreamTimeoutError(`${endpoint} API 调用超时`);
        }
        if (attempt < maxRetries) {
          log.warning(`${endpoint} 网络错误，重试（${attempt + 1}/${maxRetries}）: ${String(exc)}`);
          await sleep(Math.min(1000 * 2 ** attempt, 15000));
          continue;
        }
        throw new SeedreamNetworkError(`${endpoint} 网络连接失败: ${String(exc)}`);
      }
    }
    throw lastError instanceof SeedreamMCPError ? lastError : new SeedreamAPIError(`${endpoint} API 调用意外结束`);
  }

  /** 解析 SSE 流：累积 data 事件，取最后一个含 data 或完整结果的事件。 */
  private async parseSse(response: Response, endpoint: string): Promise<ApiResult> {
    if (!response.body) throw new SeedreamAPIError(`${endpoint} 流式响应无内容`, {code:"empty_stream"});
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let lastPayload: Record<string, unknown> | null = null;
    let truncated = 0;
    const maxEvent = this.config.sse_event_max_size ?? this.config.stream_buffer_max_size;
    const deadline = Date.now() + this.config.api_timeout * 1000;

    const handleEvent = (block: string) => {
      const lines = block.split(/\r?\n/);
      const dataLines = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart());
      if (!dataLines.length) return;
      const raw = dataLines.join("\n");
      if (raw === "[DONE]") return;
      if (raw.length > maxEvent) {
        truncated++;
        return;
      }
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        // 流事件可能包裹在 data 字段内
        const inner = parsed.data && typeof parsed.data === "object" ? (parsed.data as Record<string, unknown>) : parsed;
        lastPayload = inner;
      } catch {
        truncated++;
      }
    };

    try {
      while (true) {
        if (Date.now() > deadline) break;
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          handleEvent(block);
        }
      }
      if (buffer.trim()) handleEvent(buffer);
    } finally {
      reader.releaseLock();
    }

    if (!lastPayload) {
      return { success: false, data: [], usage: {}, status: "failed", error: { type: "empty_stream", message: "流式响应未返回有效结果" }, truncated_events: truncated };
    }
    const result = this.normalizeResult(lastPayload);
    if (truncated) result.truncated_events = truncated;
    return result;
  }
}
