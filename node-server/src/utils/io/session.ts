/**
 * 会话工作目录：~/.mskit/seedream/<sessionHash>/。
 *
 * 约定（与宿主画布软件一致）：
 *  - sessionId 为 UUID v4，sessionHash = sha256(sessionId) 的 64 位十六进制；
 *  - 每个会话一个 hash 目录，生成图片直接落在目录内；
 *  - 目录内 images.json 注册该会话的全部图片（仅安全元数据，不落 base64 /
 *    带签名 URL / 密钥）；
 *  - 根 seedream/current-session.json 指向当前会话 hash。
 *
 * 目录解析遵循数据根语义：<data_root|homedir>/.mskit/seedream，
 * 不随进程启动目录漂移（data_root 未配置时恒为用户主目录）。
 */
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { USER_CONFIG_DIR_NAME } from "../core/constants.js";
import { getActiveConfig } from "../../config/config.js";
import { log } from "../core/log.js";

export interface SessionInfo {
  sessionId: string;
  sessionHash: string;
  directory: string;
  imagesFile: string;
  workingDirectory?: string;
}

/** 一次生成调用的图片分组语义，供位图工作台决定标签页与叠加方式。 */
export type ImageGroupKind = "single" | "sequence" | "layer-stack";

export interface RegisteredImage {
  id: string;
  file_name: string;
  path: string;
  relative_path: string;
  size: number;
  mime_type: string;
  created_at: string;
  tool: string;
  prompt: string | null;
  source: string;
  status: "saved";
  /** 同一次生成调用的唯一标识；缺省视为各自独立的单图。 */
  group_id?: string;
  /** single=单图浏览，sequence=组图（每张一个标签页），layer-stack=分层图（一个标签页内叠加）。 */
  group_kind?: ImageGroupKind;
  /** 组内顺序：分层图用于叠加顺序，组图用于标签页顺序。 */
  group_index?: number;
}

interface ImagesRegistry {
  version: number;
  sessionHash: string;
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  count: number;
  images: RegisteredImage[];
}

let session: SessionInfo | null = null;
let writeQueue: Promise<void> = Promise.resolve();

const PROMPT_REGISTRY_MAX_LENGTH = 500;

/** 数据根目录：显式 SEEDREAM_DATA_ROOT 或用户主目录，恒为绝对路径。 */
export function dataRoot(): string {
  const configured = getActiveConfig().data_root;
  if (configured && configured.trim()) {
    const raw = configured.trim();
    return isAbsolute(raw) ? resolve(raw) : resolve(process.cwd(), raw);
  }
  return resolve(homedir());
}

/** 应用数据目录 <data_root>/.mskit。 */
export function mskitRoot(): string {
  return join(dataRoot(), USER_CONFIG_DIR_NAME);
}

/** 会话工作目录根 <data_root>/.mskit/seedream。 */
export function seedreamRoot(): string {
  return join(mskitRoot(), "seedream");
}

/** 旧版图片目录 <data_root>/.mskit/images，仅用于向后兼容读取。 */
export function legacyImagesRoot(): string {
  return join(mskitRoot(), "images");
}

function atomicWriteJson(path: string, value: unknown): void {
  const tmp = `${path}.part`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 });
  renameSync(tmp, path);
}

function readRegistry(path: string, info: SessionInfo): ImagesRegistry {
  if (!existsSync(path)) {
    const now = new Date().toISOString();
    return {
      version: 1,
      sessionHash: info.sessionHash,
      sessionId: info.sessionId,
      createdAt: now,
      updatedAt: now,
      count: 0,
      images: [],
    };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as Partial<ImagesRegistry>;
    if(info.workingDirectory && (parsed.sessionHash!==info.sessionHash||!Array.isArray(parsed.images))) throw Error("项目索引无效");
    return {
      ...parsed,
      version: 1,
      sessionHash: info.sessionHash,
      sessionId: info.sessionId,
      createdAt: typeof parsed.createdAt === "string" ? parsed.createdAt : new Date().toISOString(),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
      count: Array.isArray(parsed.images) ? parsed.images.length : 0,
      images: Array.isArray(parsed.images) ? parsed.images : [],
    };
  } catch {
    if(info.workingDirectory)throw Error("项目索引无法读取，已停止登记");
    // 注册表损坏时不吞掉已有图片文件：以空表重建，原文件保留为 .corrupt 供排查。
    try {
      renameSync(path, `${path}.corrupt-${Date.now()}`);
    } catch { /* 忽略备份失败 */ }
    const now = new Date().toISOString();
    return {
      version: 1,
      sessionHash: info.sessionHash,
      sessionId: info.sessionId,
      createdAt: now,
      updatedAt: now,
      count: 0,
      images: [],
    };
  }
}

/** 初始化（或惰性获取）当前会话。进程内至多一个，多次调用返回同一实例。 */
function folderSession(): SessionInfo | null {
  const sid=process.env.QODER_SESSION_ID||process.env.SEEDREAM_SESSION_ID||"local";
  const pointer=join(homedir(),".mskit","seedream-workspaces",createHash("sha256").update(sid).digest("hex")+".json");
  if(!existsSync(pointer))return null;
  const bound=JSON.parse(readFileSync(pointer,"utf8"));
  if(bound.legacy)return null;
  const meta=JSON.parse(readFileSync(join(bound.directory,"seedream.project.json"),"utf8"));
  if(meta.format!=="SeedreamKit.workspace"||meta.version!==1||meta.id!==bound.id||!/^[a-f0-9]{64}$/.test(meta.id))throw Error("请重新打开项目文件夹");
  const directory=join(bound.directory,".seedream","seedream",meta.id);
  const imagesFile=join(directory,"images.json");
  if(!existsSync(imagesFile))throw Error("找不到项目素材索引");
  return {sessionId:meta.id,sessionHash:meta.id,directory,imagesFile,workingDirectory:bound.directory};
}

export function getSession(): SessionInfo {
  const folder=folderSession();
  if(folder)return folder;
  if (session) return session;
  const sessionId = randomUUID();
  const sessionHash = createHash("sha256").update(sessionId, "utf-8").digest("hex");
  const directory = join(seedreamRoot(), sessionHash);
  const imagesFile = join(directory, "images.json");
  mkdirSync(directory, { recursive: true });
  // current-session.json 与画布软件同名同形，宿主可直接读取定位当前会话目录。
  atomicWriteJson(join(seedreamRoot(), "current-session.json"), { sessionHash });
  session = { sessionId, sessionHash, directory, imagesFile };
  if (!existsSync(imagesFile)) {
    atomicWriteJson(imagesFile, readRegistry(imagesFile, session));
  }
  log.info(`会话工作目录: ${directory}`);
  return session;
}

/** 显式指定 sessionId 时使用既有 ID 派生 hash（供宿主传入会话标识）。 */
export function initSession(explicitSessionId?: string): SessionInfo {
  if (session) return session;
  const sessionId = explicitSessionId && explicitSessionId.trim()
    ? explicitSessionId.trim()
    : randomUUID();
  const sessionHash = createHash("sha256").update(sessionId, "utf-8").digest("hex");
  const directory = join(seedreamRoot(), sessionHash);
  const imagesFile = join(directory, "images.json");
  mkdirSync(directory, { recursive: true });
  atomicWriteJson(join(seedreamRoot(), "current-session.json"), { sessionHash });
  session = { sessionId, sessionHash, directory, imagesFile };
  if (!existsSync(imagesFile)) {
    atomicWriteJson(imagesFile, readRegistry(imagesFile, session));
  }
  log.info(`会话工作目录: ${directory}`);
  return session;
}

export interface RegisterImageInput {
  file_name: string;
  absolute_path: string;
  size: number;
  mime_type: string;
  tool: string;
  prompt?: string | null;
  source?: string;
  group_id?: string;
  group_kind?: ImageGroupKind;
  group_index?: number;
}

/**
 * 把已落盘的图片登记进当前会话的 images.json。
 * 串行队列保证并发生成时读-改-写不丢条目；原子替换避免半截文件。
 */
export function registerImages(entries: RegisterImageInput[],info=getSession()): Promise<void> {
  if (!entries.length) return Promise.resolve();
  const task = writeQueue.then(async () => {
    const registry = readRegistry(info.imagesFile, info);
    for (const entry of entries) {
      const prompt = entry.prompt
        ? entry.prompt.length > PROMPT_REGISTRY_MAX_LENGTH
          ? `${entry.prompt.slice(0, PROMPT_REGISTRY_MAX_LENGTH)}…`
          : entry.prompt
        : null;
      registry.images.push({
        id: `img_${randomUUID().slice(0, 8)}`,
        file_name: entry.file_name,
        path: entry.absolute_path.replace(/\\/g, "/"),
        relative_path: entry.file_name,
        size: entry.size,
        mime_type: entry.mime_type,
        created_at: new Date().toISOString(),
        tool: entry.tool,
        prompt,
        source: entry.source ?? "url",
        status: "saved",
        ...(entry.group_id ? { group_id: entry.group_id } : {}),
        ...(entry.group_kind ? { group_kind: entry.group_kind } : {}),
        ...(typeof entry.group_index === "number" ? { group_index: entry.group_index } : {}),
      });
    }
    registry.count = registry.images.length;
    registry.updatedAt = new Date().toISOString();
    atomicWriteJson(info.imagesFile, registry);
  });
  writeQueue = task.catch(() => { /* 失败不阻塞后续写 */ });
  return task;
}

/** 读取当前会话注册表（只读副本，供资源/工具使用）。 */
export function readCurrentRegistry(): ImagesRegistry {
  const info = getSession();
  return readRegistry(info.imagesFile, info);
}
