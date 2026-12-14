/**
 * Seedream 模型家族解析与能力声明，数据驱动的模型家族解析。
 * 新增模型只扩展本表，校验/配置/客户端共享单一数据源。
 */
import {
  SEEDREAM_50PRO_FLASH_MAX_REFERENCE_IMAGES,
  SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES,
  SEEDREAM_50PRO_FLASH_MIN_SIZE_PIXELS,
  SEEDREAM_50PRO_FLASH_MAX_SIZE_PIXELS,
  SEEDREAM_5X_MIN_SIZE_PIXELS,
  SEEDREAM_5X_MAX_SIZE_PIXELS,
  SEEDREAM_45_MIN_SIZE_PIXELS,
  SEEDREAM_45_MAX_SIZE_PIXELS,
  SEEDREAM_40_MIN_SIZE_PIXELS,
  SEEDREAM_40_MAX_SIZE_PIXELS,
} from "../core/constants.js";

export const MODEL_FAMILY_50_PRO = "5.0-pro";
export const MODEL_FAMILY_50_LITE = "5.0-lite";
export const MODEL_FAMILY_50_FLASH = "5.0-flash";
export const MODEL_FAMILY_45 = "4.5";
export const MODEL_FAMILY_40 = "4.0";
export const MODEL_FAMILY_UNKNOWN = "unknown";

export interface ModelCapabilities {
  family: string;
  display_name: string;
  supports_fast_optimize_prompt: boolean;
  max_reference_images: number;
  supports_layer_decomposition: boolean;
  supports_background: boolean;
  allowed_presets: string[];
  min_size_pixels: number | null;
  max_size_pixels: number | null;
  supports_output_format: boolean;
  supports_stream: boolean;
  supports_tools: boolean;
  supports_sequential_generation: boolean;
}

// 家族解析 token 表，按匹配优先级排列：Flash 必须先于 Lite。
const MODEL_FAMILY_TOKENS: Array<[string, string[]]> = [
  [MODEL_FAMILY_50_PRO, ["doubao-seedream-5-0-pro", "doubao-seedream-5.0-pro"]],
  [MODEL_FAMILY_50_FLASH, ["doubao-seedream-5-0-flash", "doubao-seedream-5.0-flash"]],
  [MODEL_FAMILY_50_LITE, ["doubao-seedream-5-0", "doubao-seedream-5.0"]],
  [MODEL_FAMILY_45, ["doubao-seedream-4-5", "doubao-seedream-4.5"]],
  [MODEL_FAMILY_40, ["doubao-seedream-4-0", "doubao-seedream-4.0"]],
];

/** 模型友好别名 → 真实 Model ID。 */
export const MODEL_ALIASES: Record<string, string> = {
  "doubao-seedream-5.0-pro": "doubao-seedream-5-0-pro-260628",
  "doubao-seedream-5.0": "doubao-seedream-5-0-260128",
  "doubao-seedream-5.0-lite": "doubao-seedream-5-0-260128",
  "doubao-seedream-5.0-flash": "doubao-seedream-5-0-flash-260915",
  "doubao-seedream-4.5": "doubao-seedream-4-5-251128",
  "doubao-seedream-4.0": "doubao-seedream-4-0-250828",
};

/** 已下线模型特征 token。 */
export const DEPRECATED_MODEL_TOKENS = [
  "doubao-seedream-3-0",
  "doubao-seedream-3.0",
  "doubao-seededit-3-0",
  "doubao-seededit-3.0",
];

export const MODEL_CAPABILITIES: Record<string, ModelCapabilities> = {
  [MODEL_FAMILY_50_PRO]: {
    family: MODEL_FAMILY_50_PRO,
    display_name: "doubao-seedream-5.0-pro",
    supports_fast_optimize_prompt: true,
    max_reference_images: SEEDREAM_50PRO_FLASH_MAX_REFERENCE_IMAGES,
    supports_layer_decomposition: true,
    supports_background: true,
    allowed_presets: ["1K", "1.5K", "2K"],
    min_size_pixels: SEEDREAM_50PRO_FLASH_MIN_SIZE_PIXELS,
    max_size_pixels: SEEDREAM_50PRO_FLASH_MAX_SIZE_PIXELS,
    supports_output_format: true,
    supports_stream: false,
    supports_tools: false,
    supports_sequential_generation: false,
  },
  [MODEL_FAMILY_50_LITE]: {
    family: MODEL_FAMILY_50_LITE,
    display_name: "doubao-seedream-5.0",
    supports_fast_optimize_prompt: false,
    max_reference_images: SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES,
    supports_layer_decomposition: false,
    supports_background: false,
    allowed_presets: ["2K", "3K", "4K"],
    min_size_pixels: SEEDREAM_5X_MIN_SIZE_PIXELS,
    max_size_pixels: SEEDREAM_5X_MAX_SIZE_PIXELS,
    supports_output_format: true,
    supports_stream: true,
    supports_tools: true,
    supports_sequential_generation: true,
  },
  [MODEL_FAMILY_50_FLASH]: {
    family: MODEL_FAMILY_50_FLASH,
    display_name: "doubao-seedream-5.0-flash",
    supports_fast_optimize_prompt: false,
    max_reference_images: SEEDREAM_50PRO_FLASH_MAX_REFERENCE_IMAGES,
    supports_layer_decomposition: true,
    supports_background: true,
    allowed_presets: ["1K", "1.5K", "2K"],
    min_size_pixels: SEEDREAM_50PRO_FLASH_MIN_SIZE_PIXELS,
    max_size_pixels: SEEDREAM_50PRO_FLASH_MAX_SIZE_PIXELS,
    supports_output_format: true,
    supports_stream: false,
    supports_tools: false,
    supports_sequential_generation: false,
  },
  [MODEL_FAMILY_45]: {
    family: MODEL_FAMILY_45,
    display_name: "doubao-seedream-4.5",
    supports_fast_optimize_prompt: false,
    max_reference_images: SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES,
    supports_layer_decomposition: false,
    supports_background: false,
    allowed_presets: ["2K", "4K"],
    min_size_pixels: SEEDREAM_45_MIN_SIZE_PIXELS,
    max_size_pixels: SEEDREAM_45_MAX_SIZE_PIXELS,
    supports_output_format: false,
    supports_stream: true,
    supports_tools: false,
    supports_sequential_generation: true,
  },
  [MODEL_FAMILY_40]: {
    family: MODEL_FAMILY_40,
    display_name: "doubao-seedream-4.0",
    supports_fast_optimize_prompt: true,
    max_reference_images: SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES,
    supports_layer_decomposition: false,
    supports_background: false,
    allowed_presets: ["1K", "2K", "4K"],
    min_size_pixels: SEEDREAM_40_MIN_SIZE_PIXELS,
    max_size_pixels: SEEDREAM_40_MAX_SIZE_PIXELS,
    supports_output_format: false,
    supports_stream: true,
    supports_tools: false,
    supports_sequential_generation: true,
  },
  [MODEL_FAMILY_UNKNOWN]: {
    family: MODEL_FAMILY_UNKNOWN,
    display_name: "当前",
    supports_fast_optimize_prompt: true,
    max_reference_images: SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES,
    supports_layer_decomposition: true,
    supports_background: true,
    allowed_presets: ["1K", "1.5K", "2K", "3K", "4K"],
    min_size_pixels: null,
    max_size_pixels: null,
    supports_output_format: true,
    supports_stream: true,
    supports_tools: true,
    supports_sequential_generation: true,
  },
};

export function resolveModelFamily(modelId: string): string {
  const normalized = (modelId || "").toLowerCase();
  for (const [family, tokens] of MODEL_FAMILY_TOKENS) {
    if (tokens.some((token) => normalized.includes(token))) return family;
  }
  return MODEL_FAMILY_UNKNOWN;
}

export function getModelCapabilities(modelId: string): ModelCapabilities {
  return MODEL_CAPABILITIES[resolveModelFamily(modelId)];
}

export function getMaxReferenceImages(modelId: string): number {
  return getModelCapabilities(modelId).max_reference_images;
}

/** 展开模型别名并统一小写；未命中别名原样小写返回。 */
export function normalizeModelSelector(value: string): string {
  const trimmed = (value || "").trim().toLowerCase();
  return MODEL_ALIASES[trimmed] ?? trimmed;
}

export function presetNumericSortKey(preset: string): [number, string] {
  const n = Number.parseFloat(preset.replace(/K$/, ""));
  return Number.isNaN(n) ? [Number.POSITIVE_INFINITY, preset] : [n, preset];
}

export function layerDecompositionPresets(): string[] {
  const presets = new Set<string>();
  for (const [family, caps] of Object.entries(MODEL_CAPABILITIES)) {
    if (family !== MODEL_FAMILY_UNKNOWN && caps.supports_layer_decomposition) {
      caps.allowed_presets.forEach((p) => presets.add(p));
    }
  }
  return [...presets];
}

export function layerDecompositionPresetsText(): string {
  return layerDecompositionPresets().sort((a, b) => {
    const [na] = presetNumericSortKey(a);
    const [nb] = presetNumericSortKey(b);
    return na - nb;
  }).join("/");
}

export function supportedFamilyDisplayNames(capability: keyof ModelCapabilities): string {
  return Object.entries(MODEL_CAPABILITIES)
    .filter(([family, caps]) => family !== MODEL_FAMILY_UNKNOWN && caps[capability] === true)
    .map(([, caps]) => caps.display_name)
    .join("、");
}

export function limitedReferenceFamiliesAnnotation(): string {
  const groups = new Map<number, string[]>();
  for (const [family, caps] of Object.entries(MODEL_CAPABILITIES)) {
    if (family === MODEL_FAMILY_UNKNOWN || caps.max_reference_images >= SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES) continue;
    const arr = groups.get(caps.max_reference_images) ?? [];
    arr.push(caps.display_name);
    groups.set(caps.max_reference_images, arr);
  }
  const parts = [...groups.entries()].map(([limit, names]) => `${names.join("、")} 最多 ${limit} 张`);
  return parts.length ? `（${parts.join("；")}）` : "";
}

/** get_model_info / 资源清单共用的模型载荷。 */
export function modelPayloads(): Array<Record<string, unknown>> {
  return Object.entries(MODEL_ALIASES).map(([alias, modelId]) => {
    const caps = { ...getModelCapabilities(modelId) };
    caps.allowed_presets = [...caps.allowed_presets].sort((a, b) => {
      const [na] = presetNumericSortKey(a);
      const [nb] = presetNumericSortKey(b);
      return na - nb;
    });
    return { alias, model_id: modelId, ...caps };
  });
}
