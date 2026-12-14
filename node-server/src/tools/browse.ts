/** 图片浏览工具：扫描读权限边界内的图片目录，支持递归/分页/格式过滤。 */
import { readdir, stat, realpath } from "node:fs/promises";
import { join, resolve, extname, sep, isAbsolute } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { getActiveConfig } from "../config/config.js";
import { SeedreamValidationError } from "../utils/core/errors.js";
import {
  getSession,
  legacyImagesRoot,
  seedreamRoot,
} from "../utils/io/session.js";
import { buildToolResult, browseErrorStructured } from "./outputs.js";

const SUPPORTED_EXTS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".avif", ".heic", ".heif"]);

export interface BrowseParams {
  directory?: string | null;
  recursive?: boolean;
  max_depth?: number;
  limit?: number;
  offset?: number;
  format_filter?: string[] | null;
  show_details?: boolean;
}

/** 读权限边界：seedream 全部会话目录 ∪ 旧 images 目录 ∪ 工作区。 */
function getReadScope(): string[] {
  const config = getActiveConfig();
  const roots = [seedreamRoot(), legacyImagesRoot()];
  const folder=getSession().workingDirectory;
  if(folder)roots.push(folder);
  if (config.workspace_root) roots.push(resolve(config.workspace_root));
  else roots.push(resolve(process.cwd()));
  return roots.map((r) => resolve(r));
}

function isWithin(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(root + sep);
}

async function scanDir(
  dir: string,
  recursive: boolean,
  maxDepth: number,
  depth: number,
  formats: Set<string> | null,
  out: Array<{ path: string; size?: number; modified?: string }>,
  excludeArchive=false,
): Promise<void> {
  if (depth > maxDepth) return;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if(excludeArchive&&depth===0&&entry.name==="原始图")continue;
      if (recursive) await scanDir(full, recursive, maxDepth, depth + 1, formats, out);
    } else if (entry.isFile()) {
      const ext = extname(entry.name).toLowerCase();
      if (!SUPPORTED_EXTS.has(ext)) continue;
      if (formats && !formats.has(ext)) continue;
      const item: { path: string; size?: number; modified?: string } = { path: resolve(full) };
      try {
        const st = await stat(full);
        item.size = st.size;
        item.modified = st.mtime.toISOString();
      } catch { /* 忽略 stat 失败 */ }
      out.push(item);
    }
  }
}

export async function executeBrowse(params: BrowseParams): Promise<CallToolResult> {
  const tool = "browse_images";
  try {
    const config = getActiveConfig();
    const sessionDir = getSession().directory;
    const directory = params.directory ?? ".";
    const recursive = params.recursive ?? true;
    const maxDepth = params.max_depth ?? 3;
    const limit = params.limit ?? 50;
    const offset = params.offset ?? 0;
    const showDetails = params.show_details ?? false;
    void config;

    // 归一化格式过滤
    let formats: Set<string> | null = null;
    if (params.format_filter && params.format_filter.length) {
      const normalized = params.format_filter
        .map((s) => s.trim().toLowerCase())
        .map((s) => (s.startsWith(".") ? s : `.${s}`))
        .filter((s) => SUPPORTED_EXTS.has(s));
      if (normalized.length) formats = new Set(normalized);
    }

    // 解析目录：默认当前会话目录；相对路径基于会话目录；绝对路径须在读权限边界内。
    let target: string;
    if (directory === "." || directory === "") {
      target = sessionDir;
    } else if (isAbsolute(directory) || /^[A-Za-z]:[\\/]/.test(directory)) {
      target = resolve(directory);
    } else {
      target = resolve(getSession().workingDirectory||sessionDir, directory);
    }
    let realTarget: string;
    try {
      realTarget = await realpath(target);
    } catch {
      throw new SeedreamValidationError(`目录不存在或不可读: ${directory}`);
    }
    const scope = getReadScope();
    if (!scope.some((root) => isWithin(realTarget, root))) {
      throw new SeedreamValidationError(`目录路径越出读取范围: ${directory}`);
    }

    const all: Array<{ path: string; size?: number; modified?: string }> = [];
    await scanDir(realTarget, recursive, maxDepth, 0, formats, all, directory==="."||directory==="");
    all.sort((a, b) => a.path.localeCompare(b.path));

    const page = all.slice(offset, offset + limit);
    const images = page.map((item, idx) => {
      const entry: Record<string, unknown> = { index: offset + idx + 1, path: item.path.replace(/\\/g, "/") };
      if (showDetails) {
        entry.size_mb = item.size != null ? Number((item.size / 1024 / 1024).toFixed(4)) : null;
        entry.modified = item.modified ?? null;
      }
      return entry;
    });

    const hasMore = offset + page.length < all.length;
    const structured: Record<string, unknown> = {
      tool,
      success: true,
      status: "completed",
      error: null,
      directory,
      resolved_directories: [realTarget.replace(/\\/g, "/")],
      workspace_roots: scope.map((r) => r.replace(/\\/g, "/")),
      session_dir: sessionDir.replace(/\\/g, "/"),
      working_directory:getSession().workingDirectory,
      session_hash: getSession().sessionHash,
      count: images.length,
      total_count: all.length,
      offset,
      has_more: hasMore,
      next_offset: hasMore ? offset + page.length : null,
      images,
      recursive,
      max_depth: maxDepth,
      limit,
      format_filter: params.format_filter ?? null,
      show_details: showDetails,
    };
    return buildToolResult(structured);
  } catch (exc) {
    const message = exc instanceof Error ? exc.message : String(exc);
    return buildToolResult(browseErrorStructured(tool, "validation_error", message), { isError: true, text: message });
  }
}
