/** 用户级配置文件读写，实现用户级配置读写。 */
import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import {
  USER_CONFIG_DIR_NAME,
  USER_ENV_FILE_NAME,
} from "../utils/core/constants.js";
import { SeedreamConfigError } from "../utils/core/errors.js";

export const API_KEY_ENV = "ARK_API_KEY";
export const BASE_URL_ENV = "ARK_BASE_URL";
export const MODEL_ENV = "SEEDREAM_MODEL_ID";

/** 用户可见设置名 → { envKey, overrideKey, label }。 */
export const SETTING_SPECS: Record<string, { envKey: string; overrideKey: string; label: string }> = {
  base_uri: { envKey: BASE_URL_ENV, overrideKey: "base_url", label: "请求地址" },
  api_key: { envKey: API_KEY_ENV, overrideKey: "api_key", label: "API Key" },
  model_id: { envKey: MODEL_ENV, overrideKey: "model", label: "模型" },
};

export function userEnvFile(): string {
  const base = homedir();
  if (!base) throw new SeedreamConfigError("无法定位用户主目录");
  return join(base, USER_CONFIG_DIR_NAME, USER_ENV_FILE_NAME);
}

/** 读取 .env 为键值表；文件缺失或不可读时返回空表。支持 BOM 与引号包裹值。 */
export function readSavedEnv(): Record<string, string> {
  const path = userEnvFile();
  if (!existsSync(path)) return {};
  try {
    const raw = readFileSync(path, "utf-8").replace(/^\uFEFF/, "");
    const result: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'")))
      ) {
        value = value.slice(1, -1);
      }
      result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

/** 密钥展示掩码：长度 ≤8 全星，否则首4 + 8星 + 末4。 */
export function maskSecret(secret: string): string {
  const stripped = (secret || "").trim();
  if (stripped.length <= 8) return "*".repeat(stripped.length);
  return `${stripped.slice(0, 4)}${"*".repeat(8)}${stripped.slice(-4)}`;
}

/** 把非空键值合并写入用户级 .env，尽量收紧权限为 0600。 */
export function saveCredentials(values: Record<string, string>): string {
  const path = userEnvFile();
  try {
    mkdirSync(join(path, ".."), { recursive: true });
  } catch (exc) {
    throw new SeedreamConfigError(`无法创建配置目录 ${join(path, "..")}: ${String(exc)}`);
  }
  const merged = readSavedEnv();
  for (const [key, value] of Object.entries(values)) {
    const text = String(value).trim();
    if (text) merged[key] = text;
  }
  const content = Object.entries(merged).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
  try {
    writeFileSync(path, content, "utf-8");
  } catch (exc) {
    throw new SeedreamConfigError(`无法写入配置文件 ${path}: ${String(exc)}`);
  }
  try {
    chmodSync(path, 0o600);
  } catch {
    // 平台不支持权限设置时不阻断写入
  }
  return path;
}
