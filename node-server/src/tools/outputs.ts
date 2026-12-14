/** 结构化输出组装，字段遵循三套输出结构。 */
import type { CallToolResult } from "@modelcontextprotocol/server";

export interface ErrorDict {
  type: string;
  message: string;
  code?: string;
}

export function buildErrorDict(type: string, message: string): ErrorDict {
  return { type, message };
}

/** 生成类错误 structuredContent（覆盖全部生成工具字段，缺省为 null）。 */
export function generationErrorStructured(tool: string, type: string, message: string): Record<string, unknown> {
  return {
    tool,
    success: false,
    status: "failed",
    error: buildErrorDict(type, message),
    prompt: null,
    optimize_prompt_options: null,
    layer_decomposition: null,
    background: null,
    size: null,
    watermark: null,
    max_images: null,
    response_format: null,
    output_format: null,
    stream: null,
    tools: null,
    request_count: null,
    parallelism: null,
    data: null,
    usage: null,
    batch: null,
    auto_save: null,
    truncated_events: null,
    deadline_exceeded: null,
  };
}

/** 浏览类错误 structuredContent。 */
export function browseErrorStructured(tool: string, type: string, message: string): Record<string, unknown> {
  return {
    tool,
    success: false,
    status: "failed",
    error: buildErrorDict(type, message),
    directory: null,
    resolved_directories: null,
    workspace_roots: null,
    count: null,
    total_count: null,
    offset: null,
    has_more: null,
    next_offset: null,
    images: null,
    recursive: null,
    max_depth: null,
    limit: null,
    format_filter: null,
    show_details: null,
  };
}

/** 模型信息类错误 structuredContent。 */
export function modelInfoErrorStructured(tool: string, type: string, message: string): Record<string, unknown> {
  return {
    tool,
    success: false,
    status: "failed",
    error: buildErrorDict(type, message),
    model_id: null,
    display_name: null,
    aliases: null,
    family: null,
    capabilities: null,
  };
}

/** 压缩严格 JSON（无多余空白），对齐 dump_compact_strict_json。 */
export function compactJson(value: unknown): string {
  return JSON.stringify(value);
}

/** 把 structuredContent 组装为工具结果：content[0].text 为紧凑 JSON 摘要 + structuredContent 镜像。 */
export function buildToolResult(structured: Record<string, unknown>, opts: { isError?: boolean; text?: string } = {}): CallToolResult {
  const text = opts.text ?? compactJson(structured);
  const result: CallToolResult = {
    content: [{ type: "text", text }],
    structuredContent: structured as never,
  };
  if (opts.isError) result.isError = true;
  return result;
}

/** 精简大字段后的人类可读文本：base64 载荷替换为长度占位。 */
export function summarizeStructured(structured: Record<string, unknown>): string {
  const clone = JSON.parse(JSON.stringify(structured)) as Record<string, unknown>;
  const data = clone.data;
  if (Array.isArray(data)) {
    for (const item of data) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      for (const key of ["b64_json", "url"]) {
        if (typeof obj[key] === "string" && (obj[key] as string).length > 200) {
          obj[key] = `<${(obj[key] as string).length} chars>`;
        }
      }
    }
  }
  return compactJson(clone);
}
