/**
 * 生成参数校验，遵循生成参数校验的关键契约：
 * 尺寸档位/像素区间、并行参数、组图数量、提示词与水印等。
 */
import { SeedreamValidationError } from "./errors.js";
import {
  getModelCapabilities,
  layerDecompositionPresets,
  presetNumericSortKey,
} from "../model/capabilities.js";
import {
  MAX_PARALLEL_REQUEST_COUNT,
  MAX_SEQUENTIAL_TOTAL_IMAGES,
  VALID_RESPONSE_FORMATS,
  VALID_OUTPUT_FORMATS,
  VALID_GENERATION_TOOL_TYPES,
  VALID_BACKGROUND_MODES,
  VALID_OPTIMIZE_MODES,
} from "./constants.js";

function fail(message: string): never {
  throw new SeedreamValidationError(message);
}

export function parseBool(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  const s = String(value ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off", ""].includes(s)) return false;
  return Boolean(value);
}

/** 解析 "<宽>x<高>" 像素值，返回 [w, h] 或 null。 */
export function parsePixelSize(size: string): [number, number] | null {
  const m = /^(\d+)[x×](\d+)$/i.exec(size.trim());
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (w <= 0 || h <= 0) return null;
  return [w, h];
}

function coerceIntInRange(value: unknown, field: string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    fail(`${field} 必须在 ${min}-${max} 之间`);
  }
  return n;
}

/** 尺寸校验与标准化，对齐 validate_size_for_model。 */
export function validateSizeForModel(
  size: string,
  modelId: string,
  opts: { layerDecomposition?: boolean } = {},
): string {
  const caps = getModelCapabilities(modelId);
  const trimmed = String(size ?? "").trim();
  if (!trimmed) fail("size 不能为空");

  if (opts.layerDecomposition) {
    const allowed = layerDecompositionPresets();
    if (trimmed === "auto") return "auto";
    if (!allowed.includes(trimmed)) {
      fail(`图层拆分场景 size 仅支持 ${[...allowed].sort((a, b) => presetNumericSortKey(a)[0] - presetNumericSortKey(b)[0]).join("/")} 或 auto`);
    }
    return trimmed;
  }

  const pixels = parsePixelSize(trimmed);
  if (pixels) {
    const [w, h] = pixels;
    const product = w * h;
    if (caps.min_size_pixels != null && product < caps.min_size_pixels) {
      fail(`尺寸 ${trimmed} 像素总量低于 ${caps.display_name} 的下限 ${caps.min_size_pixels}`);
    }
    if (caps.max_size_pixels != null && product > caps.max_size_pixels) {
      fail(`尺寸 ${trimmed} 像素总量超过 ${caps.display_name} 的上限 ${caps.max_size_pixels}`);
    }
    return trimmed;
  }

  if (!caps.allowed_presets.includes(trimmed)) {
    fail(`size 仅支持 ${caps.allowed_presets.join("/")} 或 <宽>x<高> 像素值；${caps.display_name} 支持的档位为 ${caps.allowed_presets.join("/")}`);
  }
  return trimmed;
}

export function validateResponseFormat(value: string): string {
  const v = String(value ?? "").trim().toLowerCase();
  if (!VALID_RESPONSE_FORMATS.includes(v)) fail(`response_format 仅支持 ${VALID_RESPONSE_FORMATS}`);
  return v;
}

export function validateOutputFormat(value: unknown, modelId: string): string | null {
  if (value == null || value === "") return null;
  const v = String(value).trim().toLowerCase();
  if (!VALID_OUTPUT_FORMATS.includes(v)) fail(`output_format 仅支持 ${VALID_OUTPUT_FORMATS}`);
  if (!getModelCapabilities(modelId).supports_output_format) {
    fail(`当前模型不支持 output_format；支持该能力的模型见 get_model_info`);
  }
  return v;
}

export function validateBackground(value: unknown, modelId: string, opts: { outputFormat?: string | null } = {}): string | null {
  if (value == null || value === "") return null;
  const v = String(value).trim().toLowerCase();
  if (!VALID_BACKGROUND_MODES.includes(v)) fail(`background 仅支持 ${VALID_BACKGROUND_MODES}`);
  if (!getModelCapabilities(modelId).supports_background) {
    fail(`当前模型不支持 background；支持该能力的模型见 get_model_info`);
  }
  if (v === "transparent" && opts.outputFormat === "jpeg") {
    fail("background=transparent 与 output_format=jpeg 互斥");
  }
  return v;
}

export function validateLayerDecomposition(value: unknown, modelId: string): boolean {
  if (value == null || value === "") return false;
  const enabled = parseBool(value);
  if (enabled && !getModelCapabilities(modelId).supports_layer_decomposition) {
    fail(`当前模型不支持 layer_decomposition；支持该能力的模型见 get_model_info`);
  }
  return enabled;
}

export function validateWatermark(value: unknown): boolean {
  if (value == null) return false;
  return parseBool(value);
}

export function validatePrompt(prompt: string | null | undefined, opts: { allowMissing?: boolean } = {}): string | null {
  if (prompt == null) {
    if (opts.allowMissing) return null;
    fail("prompt 不能为空");
  }
  const text = String(prompt).trim();
  if (!text) {
    if (opts.allowMissing) return null;
    fail("prompt 不能为空");
  }
  if (text.length > 100000) fail("prompt 超过长度上限");
  return text;
}

export function validateTools(value: unknown, modelId: string): Array<{ type: string }> | null {
  if (value == null) return null;
  if (!Array.isArray(value)) fail("tools 必须是列表");
  if (value.length > 8) fail("tools 条目数超过上限 8");
  const result: Array<{ type: string }> = [];
  for (const item of value) {
    const type = String((item as Record<string, unknown>)?.type ?? "").trim().toLowerCase();
    if (!VALID_GENERATION_TOOL_TYPES.includes(type)) fail(`tools.type 仅支持 ${VALID_GENERATION_TOOL_TYPES}`);
    if (!getModelCapabilities(modelId).supports_tools) fail("当前模型不支持 tools");
    result.push({ type });
  }
  return result;
}

export function validateOptimizePromptOptions(value: unknown, modelId: string): Record<string, unknown> | null {
  if (value == null) return null;
  const obj = value as Record<string, unknown>;
  const mode = String(obj.mode ?? "standard").trim().toLowerCase();
  if (!VALID_OPTIMIZE_MODES.includes(mode)) fail(`optimize_prompt_options.mode 仅支持 ${VALID_OPTIMIZE_MODES}`);
  if (mode === "fast" && !getModelCapabilities(modelId).supports_fast_optimize_prompt) {
    fail("当前模型不支持 optimize_prompt_options.mode=fast");
  }
  return { mode };
}

export function validateStream(value: unknown, modelId: string): boolean {
  const enabled = parseBool(value);
  if (enabled && !getModelCapabilities(modelId).supports_stream) fail("当前模型不支持 stream");
  return enabled;
}

export function validateMaxImages(value: unknown): number {
  return coerceIntInRange(value ?? MAX_SEQUENTIAL_TOTAL_IMAGES, "max_images", 1, MAX_SEQUENTIAL_TOTAL_IMAGES);
}

export function resolveSequentialMaxImages(maxImages: unknown, images?: string[] | null): number {
  if (maxImages != null && maxImages !== "") return validateMaxImages(maxImages);
  const referenceCount = images?.length ?? 0;
  return Math.max(1, MAX_SEQUENTIAL_TOTAL_IMAGES - referenceCount);
}

export function validateSequentialImageLimit(maxImages: number, images?: string[] | null): void {
  const total = maxImages + (images?.length ?? 0);
  if (total > MAX_SEQUENTIAL_TOTAL_IMAGES) {
    fail(`参考图数量与 max_images 之和 ${total} 超过上限 ${MAX_SEQUENTIAL_TOTAL_IMAGES}`);
  }
}

export function validateSequentialGenerationSupport(modelId: string): void {
  if (!getModelCapabilities(modelId).supports_sequential_generation) {
    fail("当前模型不支持组图生成 sequential_generation");
  }
}

export interface ParallelOptions {
  requestCount: number;
  parallelism: number;
}

export function validateParallelGenerationOptions(opts: {
  requestCount: number;
  parallelism?: number | null;
  stream?: boolean;
}): ParallelOptions {
  const requestCount = coerceIntInRange(opts.requestCount, "request_count", 1, MAX_PARALLEL_REQUEST_COUNT);
  let parallelism = opts.parallelism == null ? Math.min(requestCount, 10) : coerceIntInRange(opts.parallelism, "parallelism", 1, MAX_PARALLEL_REQUEST_COUNT);
  if (parallelism > requestCount) parallelism = requestCount;
  if (opts.stream && requestCount !== 1) fail("stream=true 时 request_count 必须为 1");
  return { requestCount, parallelism };
}
