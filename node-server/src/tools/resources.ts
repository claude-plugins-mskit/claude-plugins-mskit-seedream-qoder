/** 资源与风格 Prompt 注册，注册 5 个资源 + 4 个 prompt。 */
import skillManifest from "../skills/mskit-seedream-image-generation/SKILL.md?raw";
import refTroubleshooting from "../skills/mskit-seedream-image-generation/references/troubleshooting.md?raw";
import refWorkflows from "../skills/mskit-seedream-image-generation/references/workflows.md?raw";
import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { getActiveConfig } from "../config/config.js";
import { modelPayloads } from "../utils/model/capabilities.js";

const SKILL_NAME = "mskit-seedream-image-generation";
/**
 * 技能文件编译期内联（vite ?raw）：单文件分发时没有 skills/ 目录可读。
 * 新增参考文件要在这里登记，否则 skill://…/references/<新文件> 会 404。
 */
const SKILL_FILES: Record<string, string> = {
  "SKILL.md": skillManifest,
  "references/workflows.md": refWorkflows,
  "references/troubleshooting.md": refTroubleshooting,
};

const SKILL_DESCRIPTION = "Seedream 图像生成 MCP 服务器的使用指南，覆盖文生图、图生图、多图融合、组图生成与图层拆分。当用户要求生成图片、画图、改图、换风格、融合多张图、制作连环画或故事书、拆分图层、生成透明背景，或需要调用 text_to_image、image_to_image、multi_image_fusion、sequential_generation、browse_images、get_model_info 工具，确认当前模型能力与尺寸档位，排查 401/402/403/413/429 报错，以及找回已保存的图片时使用本技能。Use when generating or editing images via the Seedream MCP server.";

function jsonResource(server: McpServer, uri: string, name: string, title: string, getText: () => string) {
  server.registerResource(name, uri, { title, mimeType: "application/json" }, async (readUri) => ({
    contents: [{ uri: readUri.href, mimeType: "application/json", text: getText() }],
  }));
}

let modelsPayloadCache: string | null = null;

export function registerResourcesAndPrompts(server: McpServer, serverInfo: { name: string; version: string }): void {
  // seedream://workspace/roots
  jsonResource(server, "seedream://workspace/roots", "workspace_roots", "工作区根目录", () => {
    const config = getActiveConfig();
    const roots = [config.workspace_root || process.cwd()];
    return JSON.stringify({ roots, fallback: config.workspace_root ? false : true }, null, 2);
  });

  // seedream://server/info
  jsonResource(server, "seedream://server/info", "server_info", "服务器信息", () => {
    const config = getActiveConfig();
    return JSON.stringify({
      name: serverInfo.name,
      version: serverInfo.version,
      model_id: config.model_id,
      default_size: config.default_size,
      auto_save_enabled: config.auto_save_enabled,
    }, null, 2);
  });

  // seedream://models/info
  jsonResource(server, "seedream://models/info", "models_info", "模型能力清单", () => {
    if (modelsPayloadCache === null) modelsPayloadCache = JSON.stringify({ models: modelPayloads() }, null, 2);
    return modelsPayloadCache;
  });

  // skill://<name>/SKILL.md
  server.registerResource("skill_manifest", `skill://${SKILL_NAME}/SKILL.md`, {
    title: "Seedream 图像生成技能主文件",
    mimeType: "text/markdown",
    description: SKILL_DESCRIPTION,
  }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "text/markdown", text: SKILL_FILES["SKILL.md"] }],
  }));

  // skill://<name>/references/{path}
  // 注意：SDK v2 里模板必须传 ResourceTemplate 实例；直接给带 {path} 的字符串不会被当成模板，
  // 读取时会一律 Resource not found（旧实现就是这么坏的）。
  server.registerResource("skill_reference", new ResourceTemplate(`skill://${SKILL_NAME}/references/{path}`, { list: undefined }), {
    title: "Seedream 图像生成技能参考文件",
    mimeType: "text/markdown",
    description: "Agent Skill 参考文件：多步工作流与故障排查，按需读取。",
  }, async (uri, variables) => {
    const path = String((variables as Record<string, unknown>).path ?? "");
    if (path.includes("..") || path.includes("/") || path.includes("\\")) throw new Error("skill 参考文件路径越界");
    const text = SKILL_FILES[`references/${path}`];
    if (text === undefined) throw new Error(`skill 参考文件不存在: ${path}`);
    return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
  });

  // ---- 4 个风格 Prompt ----
  const prefix = "请使用 text_to_image 工具生成图片，将以下内容作为 prompt 参数：\n";
  const subjectSchema = z.string().min(1).max(100000).regex(/\S/).describe("生成图片的主题描述");
  const styles: Array<[string, string, string, string]> = [
    ["seedream_style_anime", "动漫风格生图", "动漫风格生图提示词模板", "日系动漫风格，赛璐珞上色，鲜艳饱和的色彩，精细流畅的线条，柔和光影，高细节"],
    ["seedream_style_realistic", "写实摄影风格生图", "写实摄影风格生图提示词模板", "写实摄影风格，高清细节，自然光影，景深效果，专业摄影质感"],
    ["seedream_style_watercolor", "水彩画风格生图", "水彩画风格生图提示词模板", "水彩画风格，柔和晕染，通透色彩，手绘质感，留白"],
    ["seedream_style_oil_painting", "油画风格生图", "油画风格生图提示词模板", "油画风格，厚重笔触，丰富层次，经典光影，艺术质感"],
  ];
  for (const [name, title, description, suffix] of styles) {
    server.registerPrompt(name, { title, description, argsSchema: z.object({ subject: subjectSchema }) }, async ({ subject }) => ({
      messages: [{ role: "user", content: { type: "text", text: `${prefix}${subject}，${suffix}` } }],
    }));
  }
}
