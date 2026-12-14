/** 配置类工具：set_base_uri / set_api_key / set_model_id / configure / get_config。 */
import { applyCredentials, applySetting, getPanelState } from "../config/setup.js";
import { getActiveConfig } from "../config/config.js";
import { maskSecret } from "../config/env.js";
import { formatErrorForUser } from "../utils/core/errors.js";

function textResult(text: string, isError = false) {
  return isError ? { content: [{ type: "text" as const, text }], isError: true } : { content: [{ type: "text" as const, text }] };
}

export function setBaseUri(value: string) {
  try {
    const { path } = applySetting("base_uri", value);
    return textResult(`请求地址已保存并生效：${getActiveConfig().base_url}\n配置文件：${path}`);
  } catch (exc) {
    return textResult(`保存失败：${formatErrorForUser(exc)}`, true);
  }
}

export function setApiKey(value: string) {
  try {
    const { path } = applySetting("api_key", value);
    return textResult(`API Key 已保存并生效：${maskSecret(getActiveConfig().api_key)}\n配置文件：${path}`);
  } catch (exc) {
    return textResult(`保存失败：${formatErrorForUser(exc)}`, true);
  }
}

export function setModelId(value: string) {
  try {
    const { path } = applySetting("model_id", value);
    return textResult(`模型已保存并生效：${getActiveConfig().model_id}\n配置文件：${path}`);
  } catch (exc) {
    return textResult(`保存失败：${formatErrorForUser(exc)}`, true);
  }
}

export function configure(apiKey: string, baseUri: string, modelId: string) {
  try {
    const { config, path } = applyCredentials(apiKey, baseUri, modelId);
    return textResult(
      `配置已保存并立即生效：\n请求地址：${config.base_url}\n模型：${config.model_id}\nAPI Key：${maskSecret(config.api_key)}\n配置文件：${path}`,
    );
  } catch (exc) {
    return textResult(`配置失败：${formatErrorForUser(exc)}`, true);
  }
}

export function getConfigText(): string {
  const config = getActiveConfig();
  const state = getPanelState();
  return [
    `请求地址：${config.base_url || "未配置"}`,
    `模型：${config.model_id || "未配置"}`,
    `API Key：${config.api_key ? maskSecret(config.api_key) : "未配置"}`,
    `配置文件：${state.config_file}`,
    `状态：${state.ready ? "已就绪" : "待配置（三项需配齐）"}`,
  ].join("\n");
}

/** App 面板工具的实现（返回结构化对象，由 server 层包装为结构化工具结果）。 */
export function openConfigPanel() {
  return getPanelState();
}

export function readConfigForPanel() {
  return getPanelState();
}

export function saveConfigFromPanel(baseUri: string, apiKey: string, modelId: string) {
  const values: Array<[string, string, (v: string) => void]> = [
    ["base_uri", baseUri, (v) => { applySetting("base_uri", v); }],
    ["api_key", apiKey, (v) => { applySetting("api_key", v); }],
    ["model_id", modelId, (v) => { applySetting("model_id", v); }],
  ];
  const saved: string[] = [];
  const errors: string[] = [];
  for (const [field, value, setter] of values) {
    const trimmed = (value || "").trim();
    if (!trimmed) continue;
    try {
      setter(trimmed);
      saved.push(field);
    } catch (exc) {
      errors.push(`${field}: ${formatErrorForUser(exc)}`);
    }
  }
  let message: string;
  if (errors.length) message = "部分配置未保存：" + errors.join("；");
  else if (saved.length) message = "已保存并立即生效：" + saved.join("、");
  else message = "没有需要保存的修改（三项均为空）";
  return { ok: !errors.length && Boolean(saved.length), message, saved, errors, state: getPanelState() };
}
