/** 模型信息工具，构造模型信息 payload 与文本。 */
import type { CallToolResult } from "@modelcontextprotocol/server";
import { getActiveConfig } from "../config/config.js";
import {
  getModelCapabilities, MODEL_ALIASES, MODEL_FAMILY_UNKNOWN, presetNumericSortKey,
} from "../utils/model/capabilities.js";
import { buildToolResult, modelInfoErrorStructured } from "./outputs.js";

export function executeModelInfo(): CallToolResult {
  const tool = "get_model_info";
  try {
    const config = getActiveConfig();
    const caps = getModelCapabilities(config.model_id);
    const known = caps.family !== MODEL_FAMILY_UNKNOWN;
    const capabilities = {
      optimize_prompt_modes: caps.supports_fast_optimize_prompt ? ["standard", "fast"] : ["standard"],
      max_reference_images: caps.max_reference_images,
      layer_decomposition: caps.supports_layer_decomposition,
      transparent_background: caps.supports_background,
      size_presets: [...caps.allowed_presets].sort((a, b) => presetNumericSortKey(a)[0] - presetNumericSortKey(b)[0]),
      min_size_pixels: caps.min_size_pixels,
      max_size_pixels: caps.max_size_pixels,
      output_format: caps.supports_output_format,
      stream: caps.supports_stream,
      web_search: caps.supports_tools,
      sequential_generation: caps.supports_sequential_generation,
    };
    const payload = {
      model_id: config.model_id,
      display_name: known ? caps.display_name : null,
      aliases: Object.entries(MODEL_ALIASES).filter(([, id]) => id === config.model_id).map(([alias]) => alias),
      family: caps.family,
      capabilities,
    };
    const structured = { tool, success: true, status: "completed", error: null, ...payload };
    return buildToolResult(structured, { text: renderText(payload) });
  } catch (exc) {
    const message = exc instanceof Error ? exc.message : String(exc);
    return buildToolResult(modelInfoErrorStructured(tool, "api_error", message), { isError: true, text: message });
  }
}

function renderText(payload: Record<string, unknown>): string {
  const caps = payload.capabilities as Record<string, unknown>;
  const lines: string[] = [];
  if (payload.family === MODEL_FAMILY_UNKNOWN) {
    lines.push(`当前模型：${payload.model_id}（未识别家族，能力按全放行兜底）`);
  } else {
    lines.push(`当前模型：${payload.display_name}（${payload.model_id}）`);
  }
  if ((payload.aliases as string[]).length) lines.push(`别名：${(payload.aliases as string[]).join("、")}`);
  lines.push(`提示词优化：${(caps.optimize_prompt_modes as string[]).join("、")}`);
  lines.push(`参考图上限：${caps.max_reference_images} 张`);
  const low = caps.min_size_pixels as number | null;
  const high = caps.max_size_pixels as number | null;
  const range = low == null && high == null ? "不设限" : low == null ? `不超过 ${high}` : high == null ? `不低于 ${low}` : `${low}-${high}`;
  lines.push(`尺寸档位：${(caps.size_presets as string[]).join("/")}；像素总量 ${range}`);
  const labels: Array<[string, string]> = [
    ["图层拆分", "layer_decomposition"], ["透明背景", "transparent_background"],
    ["output_format", "output_format"], ["流式输出", "stream"],
    ["联网搜索", "web_search"], ["组图生成", "sequential_generation"],
  ];
  const supported = labels.filter(([, key]) => caps[key]).map(([label]) => label);
  const unsupported = labels.filter(([, key]) => !caps[key]).map(([label]) => label);
  lines.push(`支持：${supported.join("、") || "无"}`);
  lines.push(`不支持：${unsupported.join("、") || "无"}`);
  return lines.join("\n");
}
