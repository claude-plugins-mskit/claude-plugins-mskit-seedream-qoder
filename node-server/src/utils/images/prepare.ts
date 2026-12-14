/**
 * 图像输入归一化：URL / Data URI 原样透传，本地文件读取并转为 Base64 Data URI。
 * 实现图片准备的对外语义（读权限边界、格式探测）。
 */
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import { getActiveConfig } from "../../config/config.js";
import { getSession, legacyImagesRoot, seedreamRoot } from "../io/session.js";
import { SeedreamValidationError } from "../core/errors.js";
import { MAX_IMAGE_FILE_SIZE } from "../core/constants.js";

export type ImageRefKind = "data" | "url" | "local";

export function classifyImageReference(image: string): ImageRefKind {
  const s = image.trim();
  if (/^data:image\//i.test(s)) return "data";
  if (/^https?:\/\//i.test(s)) return "url";
  return "local";
}

function getImagesRoot(): string {
  const s=getSession();
  return s.workingDirectory||s.directory;
}

/** 读权限边界：seedream 所有会话目录 ∪ 旧 images 目录 ∪ workspace_root。 */
function getReadScope(): string[] {
  const config = getActiveConfig();
  const roots = [seedreamRoot(), legacyImagesRoot()];
  const folder=getSession().workingDirectory;
  if(folder)roots.push(folder);
  if (config.workspace_root) roots.push(resolve(config.workspace_root));
  else roots.push(resolve(process.cwd()));
  return roots;
}

function isWithin(candidate: string, root: string): boolean {
  const rel = candidate.startsWith(root + sep) || candidate === root;
  return rel;
}

/** 把输入归一化为 API 可用字符串。 */
export async function prepareImageInput(image: string): Promise<string> {
  const normalized = image.trim();
  if (!normalized) throw new SeedreamValidationError("image 参数不能为空字符串");
  const kind = classifyImageReference(normalized);
  if (kind === "data" || kind === "url") return normalized;

  // 本地路径：相对路径仅限图片保存目录内；绝对路径须在读权限边界内。
  const target = isAbsolute(normalized) ? resolve(normalized) : resolve(getImagesRoot(), normalized);
  const scope = getReadScope();
  let realTarget: string;
  try {
    realTarget = await realpath(target);
  } catch {
    throw new SeedreamValidationError(`本地图片不存在或不可读: ${normalized}`);
  }
  if (!scope.some((root) => isWithin(realTarget, resolve(root)))) {
    throw new SeedreamValidationError(`本地图片路径越出读取范围: ${normalized}`);
  }
  const buf = await readFile(realTarget);
  if (buf.length > MAX_IMAGE_FILE_SIZE) {
    throw new SeedreamValidationError(`本地图片超过大小上限 ${MAX_IMAGE_FILE_SIZE} 字节: ${normalized}`);
  }
  const mime = inferImageMime(buf);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

/** 按魔数探测图片 MIME，对齐 formats.infer_extension_from_bytes。 */
function inferImageMime(buf: Buffer): string {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a")) return "image/gif";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf.length >= 12 && buf.subarray(4, 12).toString("ascii") === "ftypavif") return "image/avif";
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") return "image/heic";
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return "image/bmp";
  return "application/octet-stream";
}

/** 并发受限地预处理多张图。 */
export async function prepareImagesInParallel(images: string[], concurrency = 5): Promise<string[]> {
  const results = new Array<string>(images.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, images.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= images.length) break;
      results[index] = await prepareImageInput(images[index]);
    }
  });
  await Promise.all(workers);
  return results;
}
