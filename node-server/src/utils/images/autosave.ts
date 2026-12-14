/**
 * 自动保存：把生成图片的 URL 或 base64 落到当前会话工作目录，并登记到 images.json。
 *
 * 保存位置约定：默认 <sessionHash 目录>/；调用方显式指定 save_path 时以该路径为准。
 * 无论落在哪里，条目都登记进当前会话的 images.json（仅安全元数据）。
 *
 * 顺序固定：先原子落盘（.part → 可选 fsync → rename → 复核字节数），
 * 全部写完才登记 images.json —— 注册表里不会出现「盘上没有」的图片。
 */
import { access,lstat,mkdir, open, rename, stat, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { getActiveConfig } from "../../config/config.js";
import { getSession, registerImages, type RegisterImageInput, type ImageGroupKind } from "../io/session.js";
import { log } from "../core/log.js";

export interface AutoSaveSummary {
  enabled: boolean;
  saved_count?: number;
  failed_count?: number;
  directory?: string;
  session_hash?: string;
  registry?: string;
  paths?: string[];
  note?: string;
  originals?: string[];
}

interface SavedImage {
  absolute_path: string;
  size: number;
  mime_type: string;
  source: string;
  /** 在本次生成结果中的原始顺序，用作 group_index。 */
  index: number;
}



function safeName(prefix: string, index: number, ext: string): string {
  const cleaned = prefix.replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 60) || "image";
  const stamp = Date.now();
  return `${cleaned}_${stamp}_${index}${ext}`;
}

/** 按字节魔数嗅探真实扩展名（按字节推断扩展名）。 */
function extFromBytes(buf: Buffer): string | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a")) return ".gif";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return ".webp";
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") return ".heic";
  return null;
}

function extFromMime(mime: string, b64OrUrl: string): string {
  if (/png/i.test(mime) || b64OrUrl.startsWith("data:image/png")) return ".png";
  if (/webp/i.test(mime)) return ".webp";
  if (/gif/i.test(mime)) return ".gif";
  return ".jpg";
}

function mimeFromExt(ext: string): string {
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

/** 保存一张图片，返回落盘元数据或 null。 */
/**
 * 原子落盘一张图：先写 `<路径>.part`，按 `auto_save_fsync` 决定是否刷盘，
 * 再 rename 到目标名，最后按字节数复核（不一致就删掉半成品并报错）。
 */
async function writeImageAtomic(path: string, buf: Buffer, fsync: boolean): Promise<void> {
  const tmp = `${path}.part`;
  const handle = await open(tmp, "w", 0o600);
  try {
    await handle.writeFile(buf);
    if (fsync) await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, path);
  const st = await stat(path);
  if (st.size !== buf.length) {
    await unlink(path).catch(() => {});
    throw new Error(`落盘校验失败：期望 ${buf.length} 字节，实际 ${st.size} 字节`);
  }
}

async function saveOne(
  item: Record<string, unknown>,
  index: number,
  dir: string | null,
  originals: string,
  customName?: string | null,
  config = getActiveConfig(),
): Promise<SavedImage | null> {
  try {
    const b64 = item.b64_json;
    const url = item.url;
    let buf: Buffer | null = null;
    let ext = ".jpg";
    let source = "url";
    if (typeof b64 === "string" && b64) {
      const dataUriMatch = /^data:image\/([^;]+);base64,(.*)$/s.exec(b64);
      const payload = dataUriMatch ? dataUriMatch[2] : b64;
      buf = Buffer.from(payload, "base64");
      ext = extFromMime(dataUriMatch ? dataUriMatch[1] : "", b64);
      source = "b64_json";
    } else if (typeof url === "string" && url.startsWith("data:")) {
      const m = /^data:image\/([^;]+);base64,(.*)$/s.exec(url);
      if (m) {
        buf = Buffer.from(m[2], "base64");
        ext = extFromMime(m[1], url);
        source = "data_uri";
      }
    } else if (typeof url === "string" && /^https?:\/\//i.test(url)) {
      const resp = await fetch(url, { signal: AbortSignal.timeout(config.auto_save_download_timeout * 1000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      buf = Buffer.from(await resp.arrayBuffer());
      ext = extFromMime(resp.headers.get("content-type") || "", url);
      source = "url";
    }
    if (!buf?.length) return null;
    // 字节签名优先于 URL/MIME 推断，避免伪装后缀落盘。
    ext = extFromBytes(buf) ?? ext;
    const original=join(originals,"模型-"+Date.now()+"-"+randomUUID()+ext);
    await writeImageAtomic(original,buf,true);
    item.original_path=original;
    if(!dir)return null;
    if (buf.length > config.auto_save_max_file_size) {
      log.warning(`自动保存跳过超大图片（${buf.length} 字节）`);
      return null;
    }
    const prefix = customName || "image";
    const name = safeName(prefix, index + 1, ext);
    const path = join(dir, name);
    await writeImageAtomic(path, buf, config.auto_save_fsync);
    return { absolute_path: resolve(path), size: buf.length, mime_type: mimeFromExt(ext), source, index };
  } catch (exc) {
    log.warning(`自动保存第 ${index + 1} 张图片失败: ${String(exc)}`);
    return null;
  }
}

export interface AutoSaveOptions {
  enabled: boolean;
  savePath?: string | null;
  customName?: string | null;
  tool?: string;
  prompt?: string | null;
  /** 图层拆分（layer_decomposition）开启时，一次生成的多张 PNG 属于同一张图的分层。 */
  layerDecomposition?: boolean;
}

/** 对生成结果中的图片条目执行自动保存，就地回填本地路径字段并登记注册表。 */
export async function prepareOriginals(){
  const info=getSession();
  const originals=join(info.workingDirectory||info.directory,"原始图");
  await mkdir(originals,{recursive:true});
  if((await lstat(originals)).isSymbolicLink())throw Error("原始图目录不能是链接");
  await access(originals,constants.W_OK);
  return {info,originals};
}

export async function autoSave(data: unknown[], opts: AutoSaveOptions, target: Awaited<ReturnType<typeof prepareOriginals>>): Promise<AutoSaveSummary> {
  const config = getActiveConfig();
  const {info,originals}=target;
  let dir: string|null=null;
  let note: string|undefined;
  if(opts.enabled)try {
    dir = opts.savePath?.trim()?resolve(info.workingDirectory||process.cwd(),opts.savePath.trim()):info.directory;
    await mkdir(dir, { recursive: true });
  } catch (exc) {
    dir=null;note="无法创建工作副本目录："+String(exc);
  }
  const imageItems = data.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object");
  const saved: SavedImage[] = [];
  let failed = 0;
  await Promise.all(imageItems.map(async (item, index) => {
    const result = await saveOne(item, index, dir, originals, opts.customName, config);
    if (result) {
      item.local_path = result.absolute_path;
      item.path = result.absolute_path;
      saved.push(result);
    } else failed++;
  }));

  // 登记进当前会话 images.json；注册表写入失败不影响生成结果本身。
  const paths=imageItems.map(item=>item.original_path).filter((p):p is string=>typeof p==="string");
  if(paths.length<imageItems.length)note="部分原图未能保存，请检查下载地址或磁盘空间";
  if(!dir)return {enabled:opts.enabled,originals:paths,note,failed_count:opts.enabled?failed:0};
  if (saved.length) {
  
    const insideSession = dir === info.directory || dir.startsWith(info.directory + sep);
    // 分组语义：
    //  - layer-stack：图层拆分，一次生成的多张 PNG 是同一张图的层 → 一个标签页内按顺序叠加
    //  - sequence：组图 / 并行候选，每张是独立成品 → 每张一个标签页
    //  - single：单图浏览
    const groupKind: ImageGroupKind = saved.length === 1
      ? "single"
      : opts.layerDecomposition ? "layer-stack" : "sequence";
    const groupId = randomUUID();
    const ordered = [...saved].sort((a, b) => a.index - b.index);
    const entries: RegisterImageInput[] = ordered.map((entry) => ({
      file_name: basename(entry.absolute_path),
      absolute_path: entry.absolute_path,
      size: entry.size,
      mime_type: entry.mime_type,
      tool: opts.tool ?? "seedream",
      prompt: opts.prompt ?? null,
      source: insideSession ? entry.source : `${entry.source} (external path)`,
      group_id: groupId,
      group_kind: groupKind,
      group_index: entry.index,
    }));
    try {
      if(!info.workingDirectory || dir===info.directory)await registerImages(entries,info);
    } catch (exc) {
      log.warning(`登记 images.json 失败: ${String(exc)}`);
    }
  }


  return {
    enabled: true,originals:paths,note,
    saved_count: saved.length,
    failed_count: failed,
    directory: dir,
    session_hash: info.sessionHash,
    registry: info.imagesFile,
    paths: saved.map((entry) => entry.absolute_path),
  };
}
