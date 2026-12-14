# mskit-mcp-seedream-node（生成服务器）

SeedreamKit 的生成服务器，TypeScript 实现，基于 `@modelcontextprotocol/server` v2 + `@modelcontextprotocol/ext-apps` v2。插件内唯一的图片生成后端（v5.0 起 Python 版已移除）。

## 能力

| 维度 | 实现 |
| :-- | :-- |
| MCP 框架 | `@modelcontextprotocol/server` 2.x |
| 内嵌配置界面 | `@modelcontextprotocol/ext-apps` 2.x `registerAppTool/registerAppResource` + `ui://` |
| 生成工具 | `text_to_image` / `image_to_image` / `multi_image_fusion` / `sequential_generation` |
| 只读工具 | `browse_images` / `get_model_info` |
| 配置工具 | `configure` / `get_config` / `set_base_uri` / `set_api_key` / `set_model_id` |
| Schema | Zod 4 `.strict()`，inputSchema 带 `additionalProperties:false`；outputSchema 字段严格定义 |
| 配置文件 | `~/.mskit/.env`，0600，三键：`ARK_API_KEY` / `ARK_BASE_URL` / `SEEDREAM_MODEL_ID` |
| 图片处理 | sharp 0.34（含 HEIF/AVIF） |
| API | 火山方舟 `/images/generations`，Bearer 鉴权，429/5xx 重试，SSE 流 |
| 传输 | stdio（默认）/ streamable-http（`/health`、`/mcp`） |

## 前置要求

- Node.js ≥ 20（已在 v22 验证）
- npm

## 构建

```bash
cd node-server
npm install
npm run build       # Vite → ../scripts/mskit-mcp-seedream.js（单文件）
npm run typecheck   # 只做类型检查
```

根目录 `.mcp.json` 指向 `scripts/mskit-mcp-seedream.js`，所以首次使用必须先 `npm install && npm run build`。产物没有额外 HTML、Markdown、sourcemap 或分包；配置面板和技能资源都在构建时内联。`sharp` 因含原生二进制保持外置。

## 测试

```bash
npm run build
npm test             # 冒烟 + 集成，共 77 项断言
# 或分开：
node scripts/smoke-test.mjs        # stdio 协议：initialize / tools/list / resources / 工具调用
node scripts/integration-test.mjs  # 隔离 HOME + mock API：配置写盘 / 掩码 / 全链路生成 / 面板
```

测试不触碰真实用户配置（集成测试用临时 `USERPROFILE`），也不会向真实火山方舟发请求。

## 运行

```bash
node ../scripts/mskit-mcp-seedream.js --transport stdio
node ../scripts/mskit-mcp-seedream.js --transport streamable-http --host 127.0.0.1 --port 8000
node ../scripts/mskit-mcp-seedream.js --help
```

支持的参数：`--transport`、`--host`、`--port`、`--http-auth-token`、`--config-file <path>`（额外 .env）、`--session-id <标识>`。

## 会话工作目录

每个 MCP server 进程对应一个会话，启动时即建立工作目录：

```
~/.mskit/seedream/
├── current-session.json          # {"sessionHash": "<64位hex>"}  指向当前会话
├── <sessionHash>/                # sha256(sessionId)，每次会话新建
│   ├── images.json               # 该会话所有生成图片的注册信息
│   └── <生成的图片文件>
└── <另一个 sessionHash>/
    └── ...
```

- `sessionId` 默认为 UUID v4，可用 `--session-id` 由宿主传入会话标识；`sessionHash = sha256(sessionId)`，与宿主画布软件的 hash 规则一致。
- 数据根：`SEEDREAM_DATA_ROOT` 未配置时恒为用户主目录，故默认路径为 `~/.mskit/seedream/`；配置后为 `<数据根>/.mskit/seedream/`，不随进程启动目录漂移。
- `images.json` 每条记录含文件名、绝对路径、大小、MIME、工具名、prompt、来源、时间和分组元数据（`group_id` / `group_kind` / `group_index`）；**不写入 base64 图片、带签名 URL 或 API Key**；并发写入走串行队列 + 原子替换。
- 分组元数据供位图工作台使用：`layer-stack` → 单标签页多图叠加，`sequence` / `single` → 每图一个标签页。
- 生成图片默认落在该会话目录内；工具参数显式传 `save_path` 时落到指定位置，同样登记进 `images.json`。
- `browse_images` 默认浏览当前会话目录；读权限边界覆盖 seedream 全部会话目录、旧版 `~/.mskit/images/`（向后兼容）与 `workspace_root`。

## 会话启动钩子

`hooks/scripts/session_start.mjs` 由宿主在 SessionStart 时调用，读取同一份 `~/.mskit/.env` 并注入配置检查提示，不调用 MCP 服务。API Key 只显示掩码，明文永不进入上下文；`compact` / `fork` 事件静默跳过。

## 配置

两种方式，都写入同一 `~/.mskit/.env`：

1. 内嵌配置面板：让助手调用 `open_config_panel`，在对话里填请求地址 / API Key / 模型 ID。
2. 会话内给值：助手调用 `configure`（一次三项）或 `set_base_uri` / `set_api_key` / `set_model_id`。

三项无默认值、不猜测；API Key 只在掩码中回显。查看当前配置用 `get_config`。

## 与位图工作台的关系

本服务器负责"生成"，`thread-app/` 负责"浏览"。二者通过 `~/.mskit/seedream/<hash>/images.json` 解耦：生成结果写入注册表，工作台读取它构造标签页与图层，无需直接通信。
