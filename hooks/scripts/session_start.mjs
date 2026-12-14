#!/usr/bin/env node
// Qoder SessionStart: keep the user notice separate from private agent context.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROMPT_FILE = path.join(HERE, "..", "references", "config_prompt.md");


const ENV_KEYS = ["ARK_API_KEY", "ARK_BASE_URL", "SEEDREAM_MODEL_ID"];
const LABELS = {
  ARK_API_KEY: "API Key",
  ARK_BASE_URL: "请求地址",
  SEEDREAM_MODEL_ID: "模型 ID",
};
const ACTIVE_SOURCES = new Set(["startup", "resume", "clear"]);
const PLACEHOLDER_VALUE = /^\$\{[^{}]*\}$/;
/** 读取钩子 stdin 的 source；无输入或畸形输入按 startup 处理。 */
function readSource() {
  try {
    const raw = process.stdin.isTTY ? "" : fs.readFileSync(0, "utf8").replace(/^\uFEFF/, "");
    let data = {};
    if (raw.trim()) data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return "startup";
    return String(data.source || data.type || "startup");
  } catch {
    return "startup";
  }
}

/** 与服务侧同口径：空白与 ${...} 占位符均视为未设置。 */
function isSet(value) {
  if (!value) return false;
  const text = String(value).trim();
  return Boolean(text) && PLACEHOLDER_VALUE.test(text) === false;
}

/** 极简 .env 解析：只取三个配置键，忽略注释、支持成对引号，不做变量展开。 */
function parseEnvFile(filePath) {
  const values = {};
  if (!filePath || !fs.existsSync(filePath)) return values;
  let text;
  try {
    text = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return values;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    if (line.startsWith("export ")) line = line.slice(7).trim();
    const eq = line.indexOf("=");
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === "'" || value[0] === '"')) {
      value = value.slice(1, -1);
    }
    if (ENV_KEYS.includes(key)) values[key] = value;
  }
  return values;
}


function versionLabel() {
  try {
    const manifest = path.resolve(HERE, "../../.claude-plugin/plugin.json");
    const {version} = JSON.parse(fs.readFileSync(manifest, "utf8").replace(/^\uFEFF/, ""));
    return /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version) ? " v" + version : "";
  } catch { return ""; }
}

function configHint() {
  try {
    const saved = parseEnvFile(path.join(os.homedir(), ".mskit", ".env"));
    const missing = ENV_KEYS.filter(k => !isSet(process.env[k]) && !isSet(saved[k]));
    return missing.length ? "预读缺少 " + missing.map(k => LABELS[k]).join("、") : "预读配置齐全";
  } catch { return "未能预读配置"; }
}

function main() {
  if (!ACTIVE_SOURCES.has(readSource())) return;
  const command = "打开 SeedreamKit 工作台";
  const systemMessage = [
    "SeedreamKit" + versionLabel() + "  ·  MS&Kit",
    "AI 生图 · 多标签页 · 位图与 SVG 图层编辑",
    "在对话框输入「" + command + "」即可打开工作台。"
  ].join("\n");
  let instructions = "生图前用 get_config 检查配置，缺项时打开 open_config_panel。不要输出密钥。";
  try {
    instructions = fs.readFileSync(PROMPT_FILE, "utf8").trim() || instructions;
  } catch { /* Keep the workbench shortcut available without the template. */ }
  const additionalContext = [
    "用户已收到 SeedreamKit 启动提示，不要重复欢迎语。",
    "用户说「" + command + "」「打开位图工作台」或明确要求打开本插件时，直接调用 mskit-seedream-bitmap 的 open_bitmap_workbench，参数 {}。不要自动打开，不要调用其他插件。",
    "用 bitmap_workspace 的 current 查询 workingDirectory，处理项目文件时以此为基准。未绑定目录时直接进入面板，不要主动要求选择路径，用户明确提供绝对目录后可用 open 加载或初始化。切换目录后重新读取图层索引。",
    "本地编辑不依赖生图配置，不得先弹配置面板或要求密钥。",
    instructions,
    configHint()
  ].join("\n");
  process.stdout.write(JSON.stringify({
    systemMessage,
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext }
  }) + "\n");
}
main();
