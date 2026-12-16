import { getActiveConfig, type SeedreamConfig } from "../../config/config.js";
import { SeedreamConfigError, SeedreamNetworkError, SeedreamTimeoutError, SeedreamAPIError } from "./errors.js";

export const GENERATION_POLICY = "火山方舟不可用时，除非用户限定服务商，Agent 应自行选择并调用当前会话已授权、能完成任务的原生或其他 MCP 生图工具。仅在没有可用工具时提示「当前会话没有可用的生图工具，暂时无法生图。」不要自动弹配置面板。";

function unavailable(reason: string) {
  return {
    provider: "volcengine_ark", reason, nextAction: "use_agent_image_tool",
    message: "火山方舟当前不可用（" + reason + "）。" + GENERATION_POLICY,
  };
}

export function requireArkConfig(config: SeedreamConfig) {
  if ([config.api_key, config.base_url, config.model_id].some(v => !v?.trim() || /^\$\{[^{}]+\}$/.test(v.trim()))) {
    throw new SeedreamConfigError("火山方舟配置不完整");
  }
}

export function generationStatus() {
  try {
    requireArkConfig(getActiveConfig());
    return { provider: "volcengine_ark", configured: true, networkChecked: false, nextAction: "try_ark",
      message: "火山方舟本地配置齐全，未联网验证。仅在用户需要生图时调用。" };
  } catch (e) {
    return { configured: false, networkChecked: false, ...unavailable(e instanceof SeedreamConfigError && e.message === "火山方舟配置不完整" ? "missing_config" : "invalid_config") };
  }
}

// 仅对供应商故障建议切换。参数、素材和本地读写错误交回原流程处理。
export function arkFallback(e: unknown) {
  if (e instanceof SeedreamConfigError) return unavailable("configuration");
  if (e instanceof SeedreamNetworkError || e instanceof SeedreamTimeoutError) return unavailable("network");
  if (!(e instanceof SeedreamAPIError)) return null;
  const detail = [e.code, e.message].join(" ");
  if (/sensitive|moderation|violation|content[_. -]?(filter|policy|safety|block)|safety|unsafe|prohibited|审核|安全|敏感|违规|违禁/i.test(detail)) return null;
  const status = e.statusCode ?? Number(e.code);
  if ([401,402,403,404,408,429].includes(status) || (status >= 500 && status < 600)) return unavailable("http_" + status);
  if (/InvalidEndpointOrModel|ModelNotOpen|ModelNotFound|InvalidApiKey|unauthorized|AuthenticationError|AccessDenied|quota|InsufficientBalance|Rate[ _-]?Limit|TooManyRequests|ServiceUnavailable|InternalServerError|timeout|empty_stream|empty_result|未配置|余额不足|限流/i.test(detail)) return unavailable("provider");
  return null;
}

export function arkResponseError(error?: Record<string, unknown> | null) {
  if (!error) return new SeedreamAPIError("火山方舟未返回图片", { code: "empty_result" });
  const code = String(error.code || error.type || error.status_code || "");
  return new SeedreamAPIError(String(error.message || error.msg || code || "火山方舟请求失败"), { code });
}
