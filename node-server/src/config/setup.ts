/** 会话内配置写入：先校验后落盘，立即生效。先校验后落盘，立即生效。 */
import {
  API_KEY_ENV,
  BASE_URL_ENV,
  MODEL_ENV,
  saveCredentials,
  userEnvFile,
  readSavedEnv,
  maskSecret,
  SETTING_SPECS,
} from "./env.js";
import { buildConfigFromSources, getActiveConfig, setActiveConfig, SeedreamConfig } from "./config.js";
import { SeedreamConfigError } from "../utils/core/errors.js";

export interface PanelState {
  base_uri: string;
  api_key_masked: string;
  model_id: string;
  config_file: string;
  saved_fields: string[];
  ready: boolean;
}

/** 返回界面可安全展示的配置快照，密钥只给掩码。 */
export function getPanelState(): PanelState {
  const config = getActiveConfig();
  let fileDisplay = "";
  try {
    fileDisplay = userEnvFile();
  } catch {
    fileDisplay = "（无法定位用户主目录）";
  }
  return {
    base_uri: config.base_url,
    api_key_masked: config.api_key ? maskSecret(config.api_key) : "未配置",
    model_id: config.model_id,
    config_file: fileDisplay,
    saved_fields: Object.keys(readSavedEnv()).sort(),
    ready: Boolean(config.api_key && config.base_url && config.model_id),
  };
}

/** 落盘三项配置并重建活动配置。三项必填，先校验后写盘。 */
export function applyCredentials(apiKey: string, baseUrl: string, model: string): { config: SeedreamConfig; path: string } {
  const key = (apiKey || "").trim();
  const endpoint = (baseUrl || "").trim();
  const modelId = (model || "").trim();
  if (!key) throw new SeedreamConfigError("API Key 不能为空");
  if (!endpoint) throw new SeedreamConfigError("请求地址不能为空，请提供 API 端点（如 https://ark.cn-beijing.volces.com/api/v3）");
  if (!modelId) throw new SeedreamConfigError("模型不能为空，请提供模型 ID（如 doubao-seedream-5-0-pro-260628）");

  // 先构建校验，通过后才落盘
  const config = buildConfigFromSources({ api_key: key, base_url: endpoint, model: modelId });
  const path = saveCredentials({
    [API_KEY_ENV]: key,
    [BASE_URL_ENV]: endpoint,
    [MODEL_ENV]: modelId,
  });
  setActiveConfig(config);
  return { config, path };
}

/** 落盘单项配置并重建活动配置；其余项保持原值。 */
export function applySetting(setting: string, value: string): { config: SeedreamConfig; path: string } {
  const spec = SETTING_SPECS[setting];
  if (!spec) throw new SeedreamConfigError(`未知的配置项: ${setting}`);
  const text = (value || "").trim();
  if (!text) throw new SeedreamConfigError(`${spec.label}不能为空`);

  const config = buildConfigFromSources({ [spec.overrideKey]: text });
  const path = saveCredentials({ [spec.envKey]: text });
  setActiveConfig(config);
  return { config, path };
}
