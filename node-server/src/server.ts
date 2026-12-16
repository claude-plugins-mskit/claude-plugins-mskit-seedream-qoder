/**
 * MCP 服务器注册：7 个生成/只读工具 + 5 个配置工具 + 3 个 MCP App 工具 + 资源。
 * 工具名、描述、参数 schema、annotations 集中声明。
 */
import panelHtml from "./app/config_panel.html?raw";
import { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool, registerAppResource } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import {
  TextToImageSchema, ImageToImageSchema, MultiImageFusionSchema, SequentialGenerationSchema,
  BrowseImagesSchema, GenerationOutputSchema, BrowseOutputSchema, ModelInfoOutputSchema, ConfigOutputSchema,
} from "./tools/schemas.js";
import { executeGeneration, type GenerationToolName, type GenerationParams } from "./tools/generation.js";
import { executeBrowse } from "./tools/browse.js";
import { executeModelInfo } from "./tools/modelInfo.js";
import {
  setBaseUri, setApiKey, setModelId, configure, getConfigText,
  openConfigPanel, readConfigForPanel, saveConfigFromPanel,
} from "./tools/configTools.js";
import { registerResourcesAndPrompts } from "./tools/resources.js";

import { generationStatus, GENERATION_POLICY } from "./utils/core/routing.js";

const PANEL_URI = "ui://mskit-seedream/config.html";

export const SERVER_NAME = "mskit-mcp-seedream";
export const SERVER_VERSION = "4.4.1";
export const SERVER_DESCRIPTION = "基于火山引擎 Seedream API 的 MCP 图像生成服务器。";
export const SERVER_INSTRUCTIONS = "Seedream 图像生成工具，支持文生图、图生图、多图融合、组图输出与图片浏览。需要生图时可用 get_generation_status 静默检查本地配置。内容审核拒绝不得换工具重试。" + GENERATION_POLICY;

// 工具描述
const TOOL_DESCRIPTIONS: Record<string, string> = {
  text_to_image: "文生图：根据文字指令生成单张图片。适用：从零开始按文字描述创建图片。示例：生成「赛博朋克风格的城市夜景」。不适用：需要基于已有图片修改时改用 image_to_image；需要一次生成多张风格一致的图片时改用 sequential_generation。",
  image_to_image: "图文生图：基于已有图片进行编辑。适用：在保留输入图片主体或构图的前提下做元素增删、风格转化、材质替换、色调迁移、改变背景或视角尺寸等。示例：「把人物背景换成海滩」。不适用：纯文字生图改用 text_to_image；融合多张图片特征改用 multi_image_fusion。",
  multi_image_fusion: "多图融合：融合多张参考图片的特征生成新图片。适用：把多张图片的风格或元素合并到一张新图。示例：「将图1的服装换到图2的模特身上」，需用「图1/图2」指代输入图片顺序。不适用：仅编辑单张图片改用 image_to_image；生成一组连贯分镜改用 sequential_generation。",
  sequential_generation: "组图输出：一次生成多张内容关联的图片。适用：漫画分镜、品牌视觉套图等需要一组风格一致、内容连贯图片的场景。示例：「生成4格漫画，主角依次出现在4个场景」。组图生成需当前模型支持。不适用：融合多张参考图特征改用 multi_image_fusion。",
  browse_images: "本地图片浏览：列出读权限（工作区 ∪ 图片目录）内的图片文件。适用：在调用生成工具前查看可用的参考图片，或确认已生成图片的保存情况。支持递归、分页、按格式过滤。默认浏览图片目录；返回的条目为绝对路径，可直接填入参考图参数。",
  get_model_info: "查询当前配置模型的能力快照。返回当前模型 ID、别名与能力字段：提示词优化档位、参考图上限、图层拆分、透明背景、尺寸档位与像素区间，以及 output_format、stream、web_search、组图生成的支持情况。生成工具的模型相关参数是否可用以本工具结果为准；不支持时生成工具会报错并附支持该能力的模型清单。模型由服务器配置决定，更换模型请告知用户调整服务器配置。",
};

const GEN_ANNOTATIONS = { readOnlyHint: false, openWorldHint: true };
const READ_ANNOTATIONS = { readOnlyHint: true, openWorldHint: false };
const SETUP_ANNOTATIONS = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/**
 * registerTool 的宽松包装：SDK 用严格泛型把 outputSchema 与回调 structuredContent 绑定，
 * 而本项目的输出由统一构造器在运行时装配，静态上无法逐工具匹配。此包装只在类型层
 * 放宽签名，运行时仍调用原生 registerTool，行为不变。
 */
function regTool(
  server: McpServer,
  name: string,
  config: Record<string, unknown>,
  cb: (args: Record<string, unknown>) => unknown,
): void {
  (server.registerTool as (n: string, c: Record<string, unknown>, f: (a: Record<string, unknown>) => unknown) => void)(name, config, cb);
}

export function createServer(): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION, title: "Seedream Image MCP" },
    { instructions: `${SERVER_DESCRIPTION} ${SERVER_INSTRUCTIONS}` },
  );

  // ---- 7 个生成/只读工具 ----
  const genTools: Array<{ name: GenerationToolName; schema: z.ZodTypeAny }> = [
    { name: "text_to_image", schema: TextToImageSchema },
    { name: "image_to_image", schema: ImageToImageSchema },
    { name: "multi_image_fusion", schema: MultiImageFusionSchema },
    { name: "sequential_generation", schema: SequentialGenerationSchema },
  ];
  for (const { name, schema } of genTools) {
    regTool(server, name, {
      title: `Seedream ${name.replace(/_/g, " ")}`,
      description: TOOL_DESCRIPTIONS[name],
      inputSchema: schema,
      outputSchema: GenerationOutputSchema,
      annotations: GEN_ANNOTATIONS,
    }, async (args) => await executeGeneration(name, args as GenerationParams));
  }

  regTool(server, "browse_images", {
    title: "Seedream 图片浏览",
    description: TOOL_DESCRIPTIONS.browse_images,
    inputSchema: BrowseImagesSchema,
    outputSchema: BrowseOutputSchema,
    annotations: READ_ANNOTATIONS,
  }, async (args) => await executeBrowse(args as never));

  regTool(server, "get_generation_status", {
    title: "检查火山方舟生图配置",
    description: "只读检查本地配置，无网络请求、不生图、不返回密钥。try_ark 表示可尝试调用，use_agent_image_tool 表示由 Agent 选择会话中的其他生图工具。",
    inputSchema: z.object({}),
    annotations: READ_ANNOTATIONS,
  }, async () => {
    const status = generationStatus();
    return { content: [{ type: "text", text: status.message }], structuredContent: status };
  });

  regTool(server, "get_model_info", {
    title: "Seedream 模型信息",
    description: TOOL_DESCRIPTIONS.get_model_info,
    outputSchema: ModelInfoOutputSchema,
    annotations: READ_ANNOTATIONS,
  }, async () => executeModelInfo());

  // ---- 5 个配置工具 ----
  const str = z.string();
  server.registerTool("set_base_uri", {
    title: "设置请求地址",
    description: "设置火山方舟 API 请求地址并立即生效，写入用户级配置文件。",
    inputSchema: z.object({ base_uri: str.describe("API 端点，如 https://ark.cn-beijing.volces.com/api/v3") }),
  }, async ({ base_uri }) => setBaseUri(base_uri));

  server.registerTool("set_api_key", {
    title: "设置 API Key",
    description: "设置火山方舟 API Key 并立即生效，密钥明文存于用户级配置文件，回显时打码。",
    inputSchema: z.object({ api_key: str.describe("火山方舟 API Key") }),
  }, async ({ api_key }) => setApiKey(api_key));

  server.registerTool("set_model_id", {
    title: "设置模型 ID",
    description: "设置图像生成模型 ID 并立即生效。",
    inputSchema: z.object({ model_id: str.describe("模型 ID，如 doubao-seedream-5-0-pro-260628") }),
  }, async ({ model_id }) => setModelId(model_id));

  server.registerTool("configure", {
    title: "一次配置全部三项",
    description: "一次设置请求地址、API Key 与模型 ID 三项并立即生效。",
    inputSchema: z.object({
      api_key: str.describe("火山方舟 API Key"),
      base_uri: str.describe("API 端点"),
      model_id: str.describe("模型 ID"),
    }),
    annotations: SETUP_ANNOTATIONS,
  }, async ({ api_key, base_uri, model_id }) => configure(api_key, base_uri, model_id));

  server.registerTool("get_config", {
    title: "查看当前配置",
    description: "返回当前生效配置：请求地址、模型 ID、API Key 掩码与配置文件位置。",
    annotations: READ_ANNOTATIONS,
  }, async () => ({ content: [{ type: "text" as const, text: getConfigText() }] }));

  // ---- 3 个 MCP App 工具 + ui:// 资源 ----
  // 配置面板 HTML 编译期内联（vite ?raw），运行时不再读 dist/app/config_panel.html。

  registerAppTool(server, "open_config_panel", {
    title: "打开 SeedreamKit 配置面板",
    description: "打开内嵌配置界面，查看并设置请求地址、API Key 与模型 ID。留空字段不修改，保存后立即生效。不支持内嵌界面的客户端会收到配置摘要。",
    _meta: { ui: { resourceUri: PANEL_URI, prefersBorder: true } },
  }, async () => {
    const state = openConfigPanel();
    return { content: [{ type: "text" as const, text: JSON.stringify(state) }], structuredContent: state as never };
  });

  registerAppTool(server, "read_config_for_panel", {
    title: "读取 SeedreamKit 配置面板当前值",
    description: "供配置界面读取当前生效值，API Key 只回掩码。",
    _meta: { ui: { visibility: ["app"] } },
  }, async () => {
    const state = readConfigForPanel();
    return { content: [{ type: "text" as const, text: JSON.stringify(state) }], structuredContent: state as never };
  });

  registerAppTool(server, "save_config_from_panel", {
    title: "保存 SeedreamKit 配置面板提交的值",
    description: "保存界面提交的字段；空字符串表示不修改该项，其余配置保持原值。",
    inputSchema: z.object({
      base_uri: str.default("").describe("API 端点，留空不修改"),
      api_key: str.default("").describe("API Key，留空不修改"),
      model_id: str.default("").describe("模型 ID，留空不修改"),
    }),
    outputSchema: ConfigOutputSchema as never,
    _meta: { ui: { visibility: ["app"] } },
  }, async ({ base_uri, api_key, model_id }) => {
    const result = saveConfigFromPanel(base_uri, api_key, model_id);
    return { content: [{ type: "text" as const, text: result.message }], structuredContent: result as never };
  });

  registerAppResource(server, "config_panel", PANEL_URI, {
    title: "SeedreamKit 配置面板界面",
    description: "对话内嵌配置界面，无外部依赖。",
    mimeType: "text/html;profile=mcp-app",
  }, async () => ({
    contents: [{ uri: PANEL_URI, mimeType: "text/html;profile=mcp-app", text: panelHtml }],
  }));

  // ---- 5 个资源 + 4 个风格 Prompt ----
  registerResourcesAndPrompts(server, { name: SERVER_NAME, version: SERVER_VERSION });

  return server;
}
