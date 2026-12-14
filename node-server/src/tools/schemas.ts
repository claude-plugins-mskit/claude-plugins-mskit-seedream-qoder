/**
 * 工具 inputSchema / outputSchema 的单一来源，逐字段定义平铺签名。
 * 描述与约束字面量稳定，确保客户端看到的 schema 一致。
 */
import { z } from "zod";
import {
  PROMPT_MIN_LENGTH, PROMPT_MAX_LENGTH, TOOLS_MAX_ITEMS, SAVE_PATH_MAX_LENGTH,
  DIRECTORY_MAX_LENGTH, CUSTOM_NAME_MAX_LENGTH, MULTI_IMAGE_MIN_ITEMS,
  MAX_PARALLEL_REQUEST_COUNT, MAX_SEQUENTIAL_TOTAL_IMAGES, MAX_DEPTH_MIN, MAX_DEPTH_MAX,
  LIMIT_MIN, LIMIT_MAX, OFFSET_MIN, OFFSET_MAX, FORMAT_FILTER_ITEM_MAX_LENGTH,
  FORMAT_FILTER_MAX_ITEMS, SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES,
} from "../utils/core/constants.js";
import { layerDecompositionPresetsText } from "../utils/model/capabilities.js";

// ---- 描述常量 ----
const TEXT_TO_IMAGE_PROMPT_DESCRIPTION = "用于生成图片的提示词，建议不超过300个汉字或600个英文单词。例如：一只戴墨镜的猫坐在月球上，写实风格。";
const IMAGE_TO_IMAGE_PROMPT_DESCRIPTION = "图片修改或风格转换的指令，建议不超过300个汉字或600个英文单词；图层拆分场景可缺省，由模型自动识别拆分意图。例如：把背景换成雪山、将照片转为水彩画风格。";
const MULTI_IMAGE_FUSION_PROMPT_DESCRIPTION = "融合目标或风格描述，建议不超过300个汉字或600个英文单词。请使用“图X”指定图像（如：将图1的服装换为图2的服装）。";
const SEQUENTIAL_PROMPT_DESCRIPTION = "连贯的组图提示，需明确数量与内容，不超过300个汉字或600个英文单词。例如：生成4格漫画分镜，主角是戴红帽子的女孩，依次出现在咖啡馆、街道、公园、家中。";
const OPTIMIZE_PROMPT_OPTIONS_DESCRIPTION = "提示词优化配置，仅支持 standard 或 fast，fast 需当前模型支持。";
const SINGLE_IMAGE_DESCRIPTION = "参考图片，支持图像 URL、本地文件路径或 Base64 图片数据。本地文件路径须在读取范围内，越界会被拒绝。其中相对路径仅限图片保存目录内。例如：https://example.com/a.png 或 2026-08-15/image_to_image/b.jpeg。";
const MULTI_IMAGE_DESCRIPTION = `输入图像，数量 2-${SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES} 张，部分模型上限更低；每张支持图像 URL、本地文件路径或 Base64 图片数据。本地文件路径须在读取范围内，越界会被拒绝。其中相对路径仅限图片保存目录内。例如：https://example.com/a.png 或 2026-08-15/multi_image_fusion/b.jpeg。`;
const SEQUENTIAL_IMAGE_DESCRIPTION = `可选的参考图片，单张或多张，最多 ${SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES} 张；每张支持图像 URL、本地文件路径或 Base64 图片数据。本地文件路径须在读取范围内，越界会被拒绝。其中相对路径仅限图片保存目录内。例如：https://example.com/a.png 或 2026-08-15/sequential_generation/b.jpeg。`;
const LAYER_DECOMPOSITION_DESCRIPTION = "是否开启图层拆分，需当前模型支持；开启后将单张输入图拆解为 1 张底图与最多 16 个带透明通道的 PNG 图层，可配合 prompt 指定拆分意图。";
const BACKGROUND_DESCRIPTION = "图片透明通道，需当前模型支持；transparent 生成透明背景图（需输入单张带透明通道的图片），opaque 生成常规实体背景图。";
const SIZE_DESCRIPTION = "生成图片尺寸，可选 1K/1.5K/2K/3K/4K 或 <宽>x<高> 像素值，需当前模型支持；未提供时使用全局默认值。例如：2K 或 2048x2048。";
const SIZE_WITH_LAYER_DESCRIPTION = `生成图片尺寸，可选 1K/1.5K/2K/3K/4K 或 <宽>x<高> 像素值，需当前模型支持；图层拆分场景仅支持 ${layerDecompositionPresetsText()} 档位或 auto，未提供时默认 auto；其余场景未提供时使用全局默认值。例如：2K 或 2048x2048。`;
const WATERMARK_DESCRIPTION = "是否添加水印；未提供时沿用全局默认值（默认不添加）。";
const MAX_IMAGES_DESCRIPTION = `本次请求允许生成的最大图片数量，范围 1-${MAX_SEQUENTIAL_TOTAL_IMAGES}；未提供时按参考图数量推导为 ${MAX_SEQUENTIAL_TOTAL_IMAGES} 减参考图张数，参考图数量与其之和不得超过 ${MAX_SEQUENTIAL_TOTAL_IMAGES}。`;
const RESPONSE_FORMAT_DESCRIPTION = "响应格式，url 返回可下载链接，b64_json 返回 base64 数据。";
const OUTPUT_FORMAT_DESCRIPTION = "输出图片格式，可选 jpeg 或 png，需当前模型支持。";
const STREAM_DESCRIPTION = "是否启用流式输出，需当前模型支持；开启后将以事件流返回生成进度，且 request_count 必须为 1。";
const TOOLS_DESCRIPTION = "模型工具配置，目前仅支持联网搜索（web_search），需当前模型支持。";
const REQUEST_COUNT_DESCRIPTION = "同一提示并行发起的独立生成次数，每次各产出一张图；适合一次获取多张候选图，与组图工具的 max_images 无关。";
const REQUEST_COUNT_SEQUENTIAL_DESCRIPTION = "同一提示并行发起的独立生成次数，每次各产出一组图片，组内图片数量由模型按提示词决定，最多 max_images 张；适合一次获取多组独立的组图结果。";
const PARALLELISM_DESCRIPTION = "并行度上限（1-10），不得超过 request_count；未提供时自动取 min(request_count, 10)，一般无需手动指定。";
const AUTO_SAVE_DESCRIPTION = "是否另存工作副本并登记图片。模型原件始终保留在原始图目录，路径见 auto_save.originals。";
const SAVE_PATH_DESCRIPTION = "自定义保存目录，未提供时使用自动保存配置的默认路径。";
const CUSTOM_NAME_DESCRIPTION = "自定义文件名前缀，未提供时根据提示词自动生成。";
const DIRECTORY_DESCRIPTION = "要浏览的目录路径，默认浏览图片保存目录。本地文件路径须在读取范围内，越界会被拒绝。其中相对路径仅限图片保存目录内。返回的条目为本地文件路径，可直接填入参考图参数。";
const RECURSIVE_DESCRIPTION = "是否递归查找子目录。";
const MAX_DEPTH_DESCRIPTION = "递归查找的最大深度（1-10）。";
const LIMIT_DESCRIPTION = "返回的最大文件数量（1-200）。";
const OFFSET_DESCRIPTION = "分页偏移量（从第几张开始返回，0-100000），默认 0；配合 limit 翻页。";
const FORMAT_FILTER_DESCRIPTION = "需要过滤的图片后缀列表，如 ['.jpeg', '.png']；仅保留受支持的后缀。空列表或全部后缀不受支持时跳过扫描并返回校验错误，支持的后缀见错误信息。";
const SHOW_DETAILS_DESCRIPTION = "是否展示文件大小、修改时间等详细信息。";

// ---- 复用的子 schema ----
const promptField = (desc: string) => z.string().min(PROMPT_MIN_LENGTH).max(PROMPT_MAX_LENGTH).regex(/\S/).describe(desc);

const optimizePromptOptions = z.object({
  mode: z.enum(["standard", "fast"]).default("standard").describe("提示词优化模式：standard 高质量，fast 优先速度，fast 需当前模型支持。"),
}).strict().describe(OPTIMIZE_PROMPT_OPTIONS_DESCRIPTION);

const generationTool = z.object({
  type: z.enum(["web_search"]).describe("工具类型，目前仅支持 web_search。"),
}).strict();

// 响应与执行共享字段
const responseAndExecution = {
  response_format: z.enum(["url", "b64_json"]).default("url").describe(RESPONSE_FORMAT_DESCRIPTION),
  output_format: z.enum(["jpeg", "png"]).nullable().default(null).describe(OUTPUT_FORMAT_DESCRIPTION),
  stream: z.boolean().default(false).describe(STREAM_DESCRIPTION),
  tools: z.array(generationTool).max(TOOLS_MAX_ITEMS).nullable().default(null).describe(TOOLS_DESCRIPTION),
  request_count: z.number().int().min(1).max(MAX_PARALLEL_REQUEST_COUNT).default(1).describe(REQUEST_COUNT_DESCRIPTION),
  parallelism: z.number().int().min(1).max(MAX_PARALLEL_REQUEST_COUNT).nullable().default(null).describe(PARALLELISM_DESCRIPTION),
  auto_save: z.boolean().nullable().default(null).describe(AUTO_SAVE_DESCRIPTION),
  save_path: z.string().max(SAVE_PATH_MAX_LENGTH).regex(/\S/).nullable().default(null).describe(SAVE_PATH_DESCRIPTION),
  custom_name: z.string().max(CUSTOM_NAME_MAX_LENGTH).regex(/\S/).nullable().default(null).describe(CUSTOM_NAME_DESCRIPTION),
};

const sizeAndWatermark = {
  size: z.string().nullable().default(null).describe(SIZE_DESCRIPTION),
  watermark: z.boolean().nullable().default(null).describe(WATERMARK_DESCRIPTION),
};

export const TextToImageSchema = z.object({
  prompt: promptField(TEXT_TO_IMAGE_PROMPT_DESCRIPTION),
  optimize_prompt_options: optimizePromptOptions.nullable().default(null),
  ...sizeAndWatermark,
  ...responseAndExecution,
}).strict();

export const ImageToImageSchema = z.object({
  image: z.string().regex(/\S/).describe(SINGLE_IMAGE_DESCRIPTION),
  prompt: promptField(IMAGE_TO_IMAGE_PROMPT_DESCRIPTION).nullable().default(null),
  optimize_prompt_options: optimizePromptOptions.nullable().default(null),
  layer_decomposition: z.boolean().nullable().default(null).describe(LAYER_DECOMPOSITION_DESCRIPTION),
  background: z.enum(["transparent", "opaque"]).nullable().default(null).describe(BACKGROUND_DESCRIPTION),
  size: z.string().nullable().default(null).describe(SIZE_WITH_LAYER_DESCRIPTION),
  watermark: z.boolean().nullable().default(null).describe(WATERMARK_DESCRIPTION),
  ...responseAndExecution,
}).strict();

export const MultiImageFusionSchema = z.object({
  prompt: promptField(MULTI_IMAGE_FUSION_PROMPT_DESCRIPTION),
  image: z.array(z.string().regex(/\S/)).min(MULTI_IMAGE_MIN_ITEMS).max(SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES).describe(MULTI_IMAGE_DESCRIPTION),
  optimize_prompt_options: optimizePromptOptions.nullable().default(null),
  ...sizeAndWatermark,
  ...responseAndExecution,
}).strict();

export const SequentialGenerationSchema = z.object({
  prompt: promptField(SEQUENTIAL_PROMPT_DESCRIPTION),
  optimize_prompt_options: optimizePromptOptions.nullable().default(null),
  image: z.union([
    z.string().regex(/\S/),
    z.array(z.string().regex(/\S/)).max(SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES),
  ]).nullable().default(null).describe(SEQUENTIAL_IMAGE_DESCRIPTION),
  ...sizeAndWatermark,
  max_images: z.number().int().min(1).max(MAX_SEQUENTIAL_TOTAL_IMAGES).nullable().default(null).describe(MAX_IMAGES_DESCRIPTION),
  response_format: responseAndExecution.response_format,
  output_format: responseAndExecution.output_format,
  stream: responseAndExecution.stream,
  tools: responseAndExecution.tools,
  request_count: z.number().int().min(1).max(MAX_PARALLEL_REQUEST_COUNT).default(1).describe(REQUEST_COUNT_SEQUENTIAL_DESCRIPTION),
  parallelism: responseAndExecution.parallelism,
  auto_save: responseAndExecution.auto_save,
  save_path: responseAndExecution.save_path,
  custom_name: responseAndExecution.custom_name,
}).strict();

export const BrowseImagesSchema = z.object({
  directory: z.string().max(DIRECTORY_MAX_LENGTH).regex(/\S/).nullable().default(null).describe(DIRECTORY_DESCRIPTION),
  recursive: z.boolean().default(true).describe(RECURSIVE_DESCRIPTION),
  max_depth: z.number().int().min(MAX_DEPTH_MIN).max(MAX_DEPTH_MAX).default(3).describe(MAX_DEPTH_DESCRIPTION),
  limit: z.number().int().min(LIMIT_MIN).max(LIMIT_MAX).default(50).describe(LIMIT_DESCRIPTION),
  offset: z.number().int().min(OFFSET_MIN).max(OFFSET_MAX).default(0).describe(OFFSET_DESCRIPTION),
  format_filter: z.array(z.string().max(FORMAT_FILTER_ITEM_MAX_LENGTH)).max(FORMAT_FILTER_MAX_ITEMS).nullable().default(null).describe(FORMAT_FILTER_DESCRIPTION),
  show_details: z.boolean().default(false).describe(SHOW_DETAILS_DESCRIPTION),
}).strict();

// ---- 输出 schema ----
function baseOutputHelper() {
  return {
    tool: z.string(),
    success: z.boolean(),
    status: z.string().nullable().optional(),
    error: z.record(z.string(), z.unknown()).nullable().optional(),
  };
}

export const GenerationOutputSchema = z.object({
  ...baseOutputHelper(),
  prompt: z.string().nullable().optional(),
  optimize_prompt_options: z.record(z.string(), z.unknown()).nullable().optional(),
  layer_decomposition: z.boolean().nullable().optional(),
  background: z.string().nullable().optional(),
  size: z.string().nullable().optional(),
  watermark: z.boolean().nullable().optional(),
  max_images: z.number().nullable().optional(),
  response_format: z.string().nullable().optional(),
  output_format: z.string().nullable().optional(),
  stream: z.boolean().nullable().optional(),
  tools: z.array(z.record(z.string(), z.unknown())).nullable().optional(),
  request_count: z.number().nullable().optional(),
  parallelism: z.number().nullable().optional(),
  data: z.array(z.record(z.string(), z.unknown())).nullable().optional(),
  usage: z.record(z.string(), z.unknown()).nullable().optional(),
  batch: z.record(z.string(), z.unknown()).nullable().optional(),
  auto_save: z.record(z.string(), z.unknown()).nullable().optional(),
  truncated_events: z.number().nullable().optional(),
  deadline_exceeded: z.boolean().nullable().optional(),
});

export const BrowseOutputSchema = z.object({
  ...baseOutputHelper(),
  directory: z.string().nullable().optional(),
  resolved_directories: z.array(z.string()).nullable().optional(),
  workspace_roots: z.array(z.string()).nullable().optional(),
  count: z.number().nullable().optional(),
  total_count: z.number().nullable().optional(),
  offset: z.number().nullable().optional(),
  has_more: z.boolean().nullable().optional(),
  next_offset: z.number().nullable().optional(),
  images: z.array(z.record(z.string(), z.unknown())).nullable().optional(),
  recursive: z.boolean().nullable().optional(),
  max_depth: z.number().nullable().optional(),
  limit: z.number().nullable().optional(),
  format_filter: z.array(z.string()).nullable().optional(),
  show_details: z.boolean().nullable().optional(),
});

export const ModelInfoOutputSchema = z.object({
  ...baseOutputHelper(),
  model_id: z.string().nullable().optional(),
  display_name: z.string().nullable().optional(),
  aliases: z.array(z.string()).nullable().optional(),
  family: z.string().nullable().optional(),
  capabilities: z.record(z.string(), z.unknown()).nullable().optional(),
});

export const ConfigOutputSchema = z.object({
  ok: z.boolean().optional(),
  message: z.string().optional(),
  saved: z.array(z.string()).optional(),
  errors: z.array(z.string()).optional(),
  state: z.record(z.string(), z.unknown()).optional(),
});
