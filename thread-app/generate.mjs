/**
 * 工作台生图闭环：选区坐标 + 层图（参考） + 提示词 → Seedream API → 返回图片落盘注册。
 *
 * 参考图直接用会话目录内的绝对路径（SeedreamClient 在读权限范围内接受本地路径）。
 * 生成结果按意图分组写回同会话 images.json：
 *  - single     → 单图，作为新标签页（浏览模式）
 *  - sequence   → 组图，每张一个标签页
 *  - layer-stack→ PNG 拆图，同一标签页内按顺序叠加
 * replaceIndex 指定时（选区改图），单张结果替换该层的图片文件，保持图层数不变。
 *
 * 三段式，顺序不可颠倒（模型回来的图一律走这条路）：
 *   ① 落盘：像素先原子写入会话目录（.part → fsync → rename），失败就清掉这次写的文件；
 *   ② 建模型：全部文件就位后才改 images.json（文档模型的唯一来源），原子写回；
 *   ③ 回读：用 JSON 重建文档模型并逐条校验（文件在、字节数对、宽高有），
 *      只把结构摘要返回给上层——像素由前端拿 get_bitmap_state 从模型里加载。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  readGeneratedImage, readRegistry, writeRegistry, seedreamRoot, originalsDir, archiveOriginal,
  readDocumentModel, documentModelSummary, imageSizeOf, svgToPngBuffer, dropDraft, writeFileAtomic,
} from "./store.mjs";
import { loadSeedreamDeps } from "./dep-loader.mjs";

function generationFailure(error, routing) {
  const fallback = routing.arkFallback(error);
  if (!fallback) return error;
  return Object.assign(new Error(fallback.message), { fallback });
}

async function api() {
  const {getActiveConfig, SeedreamClient, routing} = await loadSeedreamDeps();
  try {
    const config = getActiveConfig();
    routing.requireArkConfig(config);
    return {config, Client:SeedreamClient, routing};
  } catch (error) {
    throw generationFailure(error, routing);
  }
}

/** 测试环境用假客户端：返回给定数量的 1x1 PNG data URI，不触网。 */
class MockClient {
  constructor(config) { this.config = config; }
  async call(tool, request) {
    const count = Number(process.env.SEEDREAM_BITMAP_MOCK_COUNT || 1);
    const png = process.env.SEEDREAM_BITMAP_MOCK_PNG
      || "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVR4nGNwCEj4DwADtAHwZ4ncewAAAABJRU5ErkJggg==";
    const data = Array.from({ length: Math.max(1, count) }, () => ({ b64_json: `data:image/png;base64,${png}` }));
    return { success: true, data, usage: {}, status: "completed", tools: null };
  }
}

function describeRegion(r) {
  if (!r) return "";
  if (r.type === "rect") return `\n[编辑区域] 图片内部坐标矩形 x=${r.x}, y=${r.y}, width=${r.width}, height=${r.height}：仅修改该区域内内容，区域外保持完全一致。`;
  if (r.type === "polygon") return `\n[编辑区域] 图片内部坐标多边形顶点（依次连接闭合）：${JSON.stringify(r.points)}：仅修改多边形内内容，区域外保持完全一致。`;
  return `\n[编辑区域] 图片内部坐标手绘轮廓点（按绘制顺序闭合）：${JSON.stringify(r.points)}：严格按轮廓修改，不要用外接矩形代替，轮廓外保持完全一致。`;
}

function extFromBytes(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return ".webp";
  return ".png";
}
function mimeFromExt(ext) {
  return ext === ".jpg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
}
function shapeFromBytes(buf) {
  // PNG IHDR
  if (buf.length >= 24 && buf.subarray(12, 16).toString("ascii") === "IHDR") {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  return null;
}

function decodeItem(item) {
  if (!item || typeof item !== "object") return null;
  const b64 = typeof item.b64_json === "string" ? item.b64_json : null;
  const url = typeof item.url === "string" ? item.url : null;
  if (b64) {
    const m = /^data:image\/([^;]+);base64,(.*)$/s.exec(b64);
    const buf = Buffer.from(m ? m[2] : b64, "base64");
    return buf.length ? buf : null;
  }
  if (url && url.startsWith("data:")) {
    const m = /^data:image\/([^;]+);base64,(.*)$/s.exec(url);
    if (m) { const buf = Buffer.from(m[2], "base64"); return buf.length ? buf : null; }
  }
  return null;
}

/** 原子写一张图：复用 store 的 writeFileAtomic（.part → fsync → rename → 复核字节数）。 */
function writeImageAtomic(dir, fileName, buf) {
  const file = path.join(dir, fileName);
  try {
    return writeFileAtomic(file, buf);
  } catch (e) {
    const text = String(e?.message || e);
    throw new Error(text.includes("落盘校验失败") ? `${text}（${fileName}）` : `图片落盘失败：${fileName} — ${text}`);
  }
}

/**
 * 阶段三的校验：文档模型里的每个图层都要能对上真实文件。
 * 只要有一条对不上就报错——宁可报错，也不要让前端加载到一个「模型里有、盘上没有」的图层。
 */
function verifyPersisted(dir, reg, model, indexes) {
  const byIndex = new Map(model.layers.map((l) => [l.index, l]));
  for (const i of indexes) {
    const entry = reg.images[i];
    const layer = byIndex.get(i);
    if (!entry || !layer) {
      throw new Error(`文档模型缺图层 index=${i}：images.json 已写入但模型没重建出来`);
    }
    const file = path.join(dir, path.basename(String(entry.file_name || "")));
    if (!fs.existsSync(file)) throw new Error(`图层文件不存在：${file}`);
    const size = fs.statSync(file).size;
    if (size !== Number(entry.size)) {
      throw new Error(`图层文件字节数不一致：${entry.file_name} 注册表 ${entry.size} / 实际 ${size}`);
    }
    if (!(layer.width > 0) || !(layer.height > 0)) {
      throw new Error(`图层尺寸读不出来：${entry.file_name}（文件头与注册表都没有宽高）`);
    }
  }
}

/**
 * 执行一次生成并把结果写回会话。
 * @param {object} args
 *  tool: text_to_image | image_to_image | multi_image_fusion | sequential_generation
 *  prompt: string
 *  referenceIndexes: number[] 层 index（作为参考图，最多 10）
 *  region: 选区对象 | null
 *  resultKind: single | sequence | layer-stack
 *  replaceIndex: number | null 单图替换目标层
 *  size, watermark, layer_decomposition, max_images, request_count
 */
export async function generateAndRegister(explicitHash, args) {
  const { hash, dir, reg } = readRegistry(explicitHash);
  if (!hash || !reg || !dir) throw new Error("会话或 images.json 不存在，请先打开工作台生成图片");
  const tool = ["text_to_image", "image_to_image", "multi_image_fusion", "sequential_generation"].includes(args.tool)
    ? args.tool : "image_to_image";
  const prompt = String(args.prompt || "").trim();
  if (!prompt) throw new Error("提示词不能为空");
  const resultKind = ["single", "sequence", "layer-stack"].includes(args.resultKind) ? args.resultKind : "single";

  // 参考图只读元数据 + SVG 文本，不把整份 base64 拉进内存。
  const snap = readDocumentModel(hash);
  const refs = (Array.isArray(args.referenceIndexes) ? args.referenceIndexes : [])
    .map((i) => snap.layers.find((l) => l.index === Number(i)))
    .filter(Boolean);
  if (refs.length > 10) throw new Error("参考图最多 10 张");

  // 矢量层不能直接喂模型：先栅格化成临时 PNG（模型只认位图）。
  const referencePaths = [];
  for (const l of refs) {
    if (l.format === "svg") {
      const png = await svgToPngBuffer(l.svg || "");
      const tmpFile = path.join(os.tmpdir(), `seedream-ref-${hash.slice(0, 8)}-${l.index}.png`);
      fs.writeFileSync(tmpFile, png, { mode: 0o600 });
      referencePaths.push(tmpFile);
    } else {
      referencePaths.push(path.join(dir, path.basename(l.fileName || l.relativePath || "")));
    }
  }
  const missing = referencePaths.filter((p) => !fs.existsSync(p));
  if (missing.length) throw new Error("参考图文件不存在，请刷新后重试");

  const fullPrompt = prompt + describeRegion(args.region);
  const mocking = process.env.SEEDREAM_BITMAP_MOCK === "1";
  const { config, Client: RealClient, routing } = mocking
    ? { config: { model_id: "mock", default_size: "1K", default_watermark: false }, Client: MockClient }
    : await api();
  const Client = mocking ? MockClient : RealClient;
  const request = {
    model: config.model_id,
    prompt: fullPrompt,
    size: args.size || config.default_size,
    watermark: args.watermark == null ? config.default_watermark : !!args.watermark,
    response_format: "b64_json",
  };
  if (tool === "text_to_image") {
    // 无参考图
  } else if (tool === "image_to_image") {
    if (!referencePaths.length) throw new Error("单图参考生图需要选择一张参考图层");
    request.image = referencePaths[0];
    if (args.layer_decomposition === true) request.layer_decomposition = true;
    if (args.background) request.background = args.background;
  } else if (tool === "multi_image_fusion") {
    if (referencePaths.length < 2) throw new Error("多图参考生图至少需要 2 张参考图层");
    request.image = referencePaths.slice(0, 10);
  } else if (tool === "sequential_generation") {
    if (referencePaths.length) request.image = referencePaths.slice(0, 10);
    if (Number(args.max_images) >= 1) request.max_images = Math.min(Number(args.max_images), 20);
  }

  const replaceIndex = Number.isInteger(args.replaceIndex) ? args.replaceIndex : null;
  const target = replaceIndex != null ? reg.images[replaceIndex] : null;
  if (replaceIndex != null && (!target || target.archived === true)) {
    throw new Error("replaceIndex="+replaceIndex+" 对应的图层不存在或已归档");
  }
  originalsDir(dir);
  let items;
  try {
    const apiResult = await new Client(config).call(tool, request, false);
    const data = Array.isArray(apiResult?.data) ? apiResult.data : [];
    items = data.map(decodeItem).filter(Boolean);
    if (!items.length) {
      if (data.some(x => x?.url)) throw Error("返回了图片链接，请取回已有结果，不要重新生成");
      const detail = apiResult?.error || data.find(x => x?.error)?.error;
      throw routing.arkResponseError(typeof detail === "string" ? {message:detail} : detail);
    }
  } catch (error) {
    throw mocking ? error : generationFailure(error, routing);
  }
  return persistGeneration({hash,dir,reg,tool,resultKind,fullPrompt,replaceIndex,target,items,referencePaths});
}

// 外部生图工具由宿主 Agent 调用。仅接收实际产物，不加载方舟配置或重新发起生成。
export async function registerGeneratedImages(explicitHash, args) {
  const {hash, dir, reg} = readRegistry(explicitHash);
  if (!hash || !dir || !reg) throw Error("请先打开工作台项目。已生成的图片无需重新生成");
  const {images, resultKind = "single", replaceIndex = null, documentId} = args;
  if (!Array.isArray(images) || !images.length || images.length > 20) throw Error("需要 1 到 20 张生成结果");
  if (!["single","sequence","layer-stack"].includes(resultKind) || (resultKind === "single" && images.length !== 1))
    throw Error("单图只能传一张，多图请选择 sequence 或 layer-stack");
  const state = readDocumentModel(hash);
  const doc = state.documents.find(d => d.id === state.activeDocumentId);
  if (documentId != null && documentId !== doc?.id) throw Error("当前标签页已切换，请重新核对生成结果的目标");
  let target = null;
  if (replaceIndex != null) {
    if (!Number.isInteger(replaceIndex) || resultKind !== "single" || !documentId || !doc?.layerIndexes.includes(replaceIndex))
      throw Error("替换仅支持当前 documentId 内的单个图层");
    const layer = state.layers.find(l => l.index === replaceIndex);
    if (!layer || layer.locked || layer.effects?.stackAdjustment || layer.effects?.original)
      throw Error("请选择当前项目中未锁定、未保护的内容图层");
    target = reg.images[replaceIndex];
  }
  const items = [];
  let bytes = 0;
  for (const image of images) {
    const buf = await readGeneratedImage(image);
    bytes += buf.length;
    if (bytes > 128 * 1024 * 1024) throw Error("单次回写上限 128 MB");
    items.push(buf);
  }
  return persistGeneration({hash,dir,reg,tool:"agent_image",resultKind,fullPrompt:String(args.prompt || ""),
    replaceIndex,target,items,referencePaths:[]});
}

async function persistGeneration({hash,dir,reg,tool,resultKind,fullPrompt,replaceIndex,target,items,referencePaths}) {
  const batch = "模型-" + Date.now() + "-" + randomUUID();
  const originals = items.map((buf,i) => archiveOriginal(dir,batch+"-"+(i+1),extFromBytes(buf),buf));
  // 单图结果只保留第一张；组图/拆图保留全部。
  if (resultKind === "single") items = items.slice(0, 1);

  const groupId = randomUUID();
  const groupKind = resultKind === "layer-stack" ? "layer-stack" : resultKind === "sequence" ? "sequence" : "single";
  const created = [];
  let replaced = null;

  // ---- 阶段 ①：模型返回的像素先全部落到磁盘（写完就校验字节数） ----
  const plans = [];
  if (target) {
    const buf = items[0];
    const ext = extFromBytes(buf);
    // 不覆盖旧文件：另存新名，旧名记进 previous_file_name 作为回退点。
    const stem = path.basename(String(target.file_name || `layer-${replaceIndex}`)).replace(/\.[^.]+$/, "");
    plans.push({ buf, ext, fileName: `${stem}-gen${randomUUID().slice(0, 6)}${ext}` });
  } else {
    for (const buf of items) {
      const ext = extFromBytes(buf);
      const safe = (fullPrompt || "image").replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 24) || "image";
      plans.push({ buf, ext, fileName: `gen-${randomUUID().slice(0, 8)}-${safe}${ext}` });
    }
  }
  const written = [];
  try {
    for (const p of plans) written.push({ ...p, file: writeImageAtomic(dir, p.fileName, p.buf) });
  } catch (e) {
    // 半途失败：把这次已写的文件清掉，别在会话目录里留孤儿图。
    for (const w of written) { try { fs.unlinkSync(w.file); } catch { /* 清不掉就算了，下次保存会报 */ } }
    throw e;
  }

  // ---- 阶段 ②：文件都在盘上了，才写 images.json（文档模型的唯一来源） ----
  for (let i = 0; i < written.length; i++) {
    const w = written[i];
    const shape = (await imageSizeOf(w.buf)) || shapeFromBytes(w.buf);
    if (target) {
      const previous = String(target.file_name || target.relative_path || "");
      const wasVector = target.format === "svg";
      target.previous_file_name = previous;
      target.file_name = w.fileName;
      target.relative_path = w.fileName;
      target.path = w.file.replace(/\\/g, "/");
      target.size = w.buf.length;
      target.mime_type = mimeFromExt(w.ext);
      target.prompt = fullPrompt;
      target.tool = tool;
      target.updated_at = new Date().toISOString();
      // 模型只回位图：矢量层被替换后就不再是矢量层了。
      delete target.format;
      delete target.draft;
      if (target.effects) delete target.effects.brushBase;
      if (shape) { target.width = shape.width; target.height = shape.height; }
      if (wasVector) dropDraft(hash, replaceIndex);
      replaced = {
        index: replaceIndex, fileName: w.fileName, previousFileName: previous,
        tool, fromVector: wasVector, bytes: w.buf.length,
        width: shape?.width ?? null, height: shape?.height ?? null,
      };
    } else {
      const entry = {
        id: `img_${randomUUID().slice(0, 8)}`,
        file_name: w.fileName,
        path: w.file.replace(/\\/g, "/"),
        relative_path: w.fileName,
        size: w.buf.length,
        mime_type: mimeFromExt(w.ext),
        created_at: new Date().toISOString(),
        tool,
        prompt: fullPrompt,
        source: "seedream-workbench",
        status: "saved",
        group_id: groupId,
        group_kind: groupKind,
        group_index: i,
      };
      if (shape) { entry.width = shape.width; entry.height = shape.height; }
      reg.images.push(entry);
      created.push({
        index: reg.images.length - 1, fileName: w.fileName,
        bytes: w.buf.length, width: shape?.width ?? null, height: shape?.height ?? null,
      });
    }
  }
  writeRegistry(hash, reg);

  // ---- 阶段 ③：用 JSON 重建文档模型并逐条校验，只把结构摘要交出去 ----
  // 像素不进返回值：前端收到回执后自己拿 get_bitmap_state 从模型里加载。
  const model = readDocumentModel(hash);
  verifyPersisted(dir, reg, model, replaced ? [replaced.index] : created.map((c) => c.index));
  return {
    hash, tool, resultKind, created, replaced, originals,
    requestCount: items.length, prompt: fullPrompt,
    refs: { replaceIndex, referenceCount: referencePaths.length },
    model: documentModelSummary(model),
  };
}

export { seedreamRoot };
