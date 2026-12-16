/** 生成类工具处理：参数校验 → 能力门控 → 请求构造 → API 调用 → 自动保存 → 输出组装。 */
import type { CallToolResult } from "@modelcontextprotocol/server";
import { getActiveConfig } from "../config/config.js";
import { SeedreamClient } from "../client/http.js";
import {
  prepareImageInput, prepareImagesInParallel,
} from "../utils/images/prepare.js";
import { autoSave, prepareOriginals } from "../utils/images/autosave.js";
import { SeedreamValidationError, formatErrorForUser } from "../utils/core/errors.js";
import {
  validateSizeForModel, validateResponseFormat, validateOutputFormat, validateBackground,
  validateLayerDecomposition, validateWatermark, validateOptimizePromptOptions, validateStream,
  validateTools, validateParallelGenerationOptions, resolveSequentialMaxImages,
  validateSequentialImageLimit, validateSequentialGenerationSupport,
} from "../utils/core/validators.js";
import { buildToolResult, generationErrorStructured, summarizeStructured } from "./outputs.js";
import { requireArkConfig, arkFallback, arkResponseError } from "../utils/core/routing.js";
import { log } from "../utils/core/log.js";

export interface GenerationParams {
  prompt?: string | null;
  image?: string | string[] | null;
  optimize_prompt_options?: { mode: string } | null;
  layer_decomposition?: boolean | null;
  background?: string | null;
  size?: string | null;
  watermark?: boolean | null;
  response_format?: string;
  output_format?: string | null;
  stream?: boolean;
  tools?: Array<{ type: string }> | null;
  request_count?: number;
  parallelism?: number | null;
  max_images?: number | null;
  auto_save?: boolean | null;
  save_path?: string | null;
  custom_name?: string | null;
}

export type GenerationToolName = "text_to_image" | "image_to_image" | "multi_image_fusion" | "sequential_generation";

function errResult(tool: string, exc: unknown): CallToolResult {
  const type = exc instanceof SeedreamValidationError ? "validation_error" : "api_error";
  const fallback = arkFallback(exc);
  const message = fallback?.message ?? formatErrorForUser(exc);
  const structured = generationErrorStructured(tool, type, message);
  if (fallback) structured.error = { type, ...fallback };
  return buildToolResult(structured, { isError: true, text: message });
}

/** 校验并归一公共参数，返回 API 请求基础字段。 */
function validateCommon(
  params: GenerationParams,
  tool: GenerationToolName,
): {
  prompt: string | null;
  size: string;
  watermark: boolean;
  response_format: string;
  output_format: string | null;
  stream: boolean;
  tools: Array<{ type: string }> | null;
  optimizeOpts: Record<string, unknown> | null;
  requestCount: number;
  parallelism: number;
} {
  const config = getActiveConfig();
  const modelId = config.model_id;

  // 图层拆分仅 image_to_image 生效
  const layerDecomp = tool === "image_to_image" ? validateLayerDecomposition(params.layer_decomposition, modelId) : false;

  // prompt 必填校验（image_to_image 图层拆分场景可缺省）
  let prompt: string | null;
  if (params.prompt == null || String(params.prompt).trim() === "") {
    if (tool === "image_to_image" && layerDecomp) prompt = null;
    else throw new SeedreamValidationError("prompt 不能为空");
  } else {
    prompt = String(params.prompt);
    if (prompt.length > 100000) throw new SeedreamValidationError("prompt 超过长度上限");
  }

  const optimizeOpts = validateOptimizePromptOptions(params.optimize_prompt_options, modelId);
  const size = validateSizeForModel(params.size ?? config.default_size, modelId, { layerDecomposition: layerDecomp });
  const watermark = params.watermark == null ? config.default_watermark : Boolean(params.watermark);
  const responseFormat = validateResponseFormat(params.response_format ?? "url");
  const outputFormat = validateOutputFormat(params.output_format, modelId);
  const stream = validateStream(params.stream ?? false, modelId);
  const tools = validateTools(params.tools, modelId);
  const { requestCount, parallelism } = validateParallelGenerationOptions({
    requestCount: params.request_count ?? 1,
    parallelism: params.parallelism ?? null,
    stream,
  });

  return { prompt, size, watermark, response_format: responseFormat, output_format: outputFormat, stream, tools, optimizeOpts, requestCount, parallelism };
}

function buildCommonRequest(
  v: ReturnType<typeof validateCommon>,
): Record<string, unknown> {
  const req: Record<string, unknown> = { model: getActiveConfig().model_id };
  if (v.prompt !== null) req.prompt = v.prompt;
  if (v.optimizeOpts) req.optimize_prompt_options = v.optimizeOpts;
  req.size = v.size;
  req.watermark = v.watermark;
  req.response_format = v.response_format;
  if (v.output_format) req.output_format = v.output_format;
  if (v.stream) req.stream = true;
  if (v.tools) req.tools = v.tools;
  return req;
}

/** 执行生成工具主流程。 */
export async function executeGeneration(tool: GenerationToolName, params: GenerationParams): Promise<CallToolResult> {
  try {
    const config = getActiveConfig();
    requireArkConfig(config);
    const v = validateCommon(params, tool);
    const client = new SeedreamClient(config);
    const requestBase = buildCommonRequest(v);

    // 图片输入预处理 + 工具特有字段
    const extra: Record<string, unknown> = {};
    if (tool === "image_to_image") {
      if (typeof params.image !== "string" || !params.image.trim()) {
        throw new SeedreamValidationError("image 参数必须是非空字符串");
      }
      extra.image = await prepareImageInput(params.image);
      const layerDecomp = validateLayerDecomposition(params.layer_decomposition, config.model_id);
      if (layerDecomp) extra.layer_decomposition = true;
      const bg = validateBackground(params.background, config.model_id, { outputFormat: v.output_format });
      if (bg) extra.background = bg;
    } else if (tool === "multi_image_fusion") {
      const images = Array.isArray(params.image) ? params.image : [];
      if (images.length < 2) throw new SeedreamValidationError("image 数量不能少于 2");
      const maxRef = (await import("../utils/model/capabilities.js")).getMaxReferenceImages(config.model_id);
      if (images.length > maxRef) throw new SeedreamValidationError(`image 数量不能超过 ${maxRef}`);
      extra.image = await prepareImagesInParallel(images, config.image_prepare_concurrency);
    } else if (tool === "sequential_generation") {
      validateSequentialGenerationSupport(config.model_id);
      let images: string[] = [];
      if (typeof params.image === "string") images = [params.image];
      else if (Array.isArray(params.image)) images = params.image;
      const maxImages = resolveSequentialMaxImages(params.max_images, images.length ? images : null);
      validateSequentialImageLimit(maxImages, images.length ? images : null);
      extra.max_images = maxImages;
      if (images.length) extra.image = await prepareImagesInParallel(images, config.image_prepare_concurrency);
    }

    Object.assign(requestBase, extra);

    const target=await prepareOriginals();
    // 并行 request_count 次
    const tasks = Array.from({ length: v.requestCount }, () => client.call(tool, requestBase, v.stream));
    const results = await Promise.allSettled(tasks);

    // 聚合数据
    const allData: Array<Record<string, unknown>> = [];
    let usage: Record<string, unknown> = {};
    let status: string | null = "completed";
    let firstError: Record<string, unknown> | undefined;
    let truncatedEvents: number | undefined;
    let deadlineExceeded: boolean | undefined;
    let failure: unknown;
    for (const itemResult of results) {
      if (itemResult.status === "rejected") {
        if (!failure || !arkFallback(itemResult.reason)) failure = itemResult.reason;
        status = "partial";
        continue;
      }
      const r = itemResult.value;
      for (const item of r.data) {
        if (!item || typeof item !== "object") continue;
        const image = item as Record<string, unknown>;
        if ([image.url, image.b64_json].some(x => typeof x === "string" && x.trim())) allData.push(image);
        else if (image.error) firstError ??= typeof image.error === "object" ? image.error as Record<string, unknown> : {message:String(image.error)};
      }
      usage = { ...usage, ...r.usage };
      if (r.status && r.status !== "completed") status = r.status;
      if (r.error) firstError = r.error;
      if (r.truncated_events) truncatedEvents = (truncatedEvents ?? 0) + r.truncated_events;
      if (r.deadline_exceeded) deadlineExceeded = true;
    }

    if (!allData.length) {
      if (failure && !arkFallback(failure)) return errResult(tool, failure);
      return errResult(tool, firstError ? arkResponseError(firstError) : failure ?? arkResponseError());
    }
    // 已经拿到部分图片时先保留，避免整批再次生成。
    if (failure || firstError) {
      status = "partial";
      firstError ??= { type: "partial", message: "部分请求失败，请保留已生成图片，勿重复整批调用。" };
    }

    // 自动保存
    const saveEnabled = params.auto_save == null ? config.auto_save_enabled : Boolean(params.auto_save);
    const autoSaveSummary = await autoSave(allData, {
      enabled: saveEnabled,
      savePath: params.save_path,
      customName: params.custom_name,
      tool,
      prompt: v.prompt ?? null,
      layerDecomposition: Boolean(params.layer_decomposition),
    },target);

    const structured: Record<string, unknown> = {
      tool,
      success: true,
      status: status ?? "completed",
      error: firstError ?? null,
      prompt: v.prompt,
      optimize_prompt_options: v.optimizeOpts,
      layer_decomposition: tool === "image_to_image" ? (params.layer_decomposition ?? null) : null,
      background: tool === "image_to_image" ? (params.background ?? null) : null,
      size: v.size,
      watermark: v.watermark,
      max_images: tool === "sequential_generation" ? (extra.max_images ?? null) : null,
      response_format: v.response_format,
      output_format: v.output_format,
      stream: v.stream,
      tools: v.tools,
      request_count: v.requestCount,
      parallelism: v.parallelism,
      data: allData,
      usage,
      batch: v.requestCount > 1 ? { request_count: v.requestCount, parallelism: v.parallelism } : null,
      auto_save: autoSaveSummary,
      truncated_events: truncatedEvents ?? null,
      deadline_exceeded: deadlineExceeded ?? null,
    };

    return buildToolResult(structured, { text: [summarizeStructured(structured),status === "partial" ? "仅部分成功，请保留已有结果，勿整批重试。" : "",autoSaveSummary.note].filter(Boolean).join("\n") });
  } catch (exc) {
    log.error(`工具执行失败: ${String(exc)}`);
    return errResult(tool, exc);
  }
}
