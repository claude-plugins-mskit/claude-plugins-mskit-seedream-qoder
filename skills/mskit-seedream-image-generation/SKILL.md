---
name: mskit-seedream-image-generation
description: Seedream 图像生成 MCP 服务器的使用指南，覆盖火山方舟可用性检查、会话备用工具选择、用户主动配置、文生图、图生图、多图融合、组图生成与图层拆分。当用户要求生成图片、画图、改图、换风格、融合多张图、制作连环画或故事书、拆分图层、生成透明背景，或说「配置」「填 key」「我的 API Key 是…」「打开配置界面」「用表单配置」要求配置密钥，或需要调用 text_to_image、image_to_image、multi_image_fusion、sequential_generation、browse_images、get_model_info、configure、get_config、set_base_uri、set_api_key、set_model_id、open_config_panel、read_config_for_panel、save_config_from_panel 工具，确认当前模型能力与尺寸档位，排查 401/402/403/413/429 报错，以及找回已保存的图片时使用本技能。Use when generating or editing images via the Seedream MCP server, or when the user needs to configure the API key in chat or in the embedded MCP App panel. 用户在 Qoder 侧栏的位图工作台里做图层级修改（取某层参考、替换单层、调混合模式与影调、裁剪画布）时，改用技能 mskit-seedream-bitmap-workbench。
---

# Seedream 图像生成指南

## 何时使用本技能

- 用户要求生成图片、画图、作画（文生图）
- 用户要求修改图片、换风格、换背景（图生图）
- 用户要求把多张图片融合、合成、拼贴（多图融合）
- 用户要求制作连环画、故事书、分镜组图（组图生成）
- 用户要求拆分图层、生成透明背景素材
- 用户询问当前模型与能力，或要找回之前生成的图片
- 用户要求打开配置界面、用表单填写配置（支持 MCP Apps 的宿主可用 `open_config_panel`）

## 生图工具选择

仅在任务需要生图或模型改图时，优先使用火山方舟。可用 get_generation_status 静默复核本地配置，结果优先于启动预读。配置齐全不代表联网成功，缺少状态工具时仍可直接尝试可用的方舟入口。
火山方舟不可用时，除非用户限定服务商，Agent 应自行选择并调用当前会话已授权、能完成任务的原生或其他 MCP 生图工具。仅在没有可用工具时提示「当前会话没有可用的生图工具，暂时无法生图。」不要自动弹配置面板。
若方舟工具缺失、配置无效、鉴权或额度不足、限流、模型不可用、网络超时、服务故障，或收到 use_agent_image_tool，检查当前会话实际可调用的其他工具，按文生图、参考图编辑、透明背景和组图等需求选择并执行。保留用户意图、参考图、选区、尺寸和数量。generate_bitmap 与 Seedream 生成工具共用方舟，不能互相作为备用。不要虚构工具或只给提示词。用户明确要求配置时才打开 open_config_panel，勿索要或展示密钥。
内容审核拒绝不得改用其他工具绕过。输入错误先修正，已出图时保留结果，不因部分失败、下载或写入问题重复生成。普通会话直接交付图片。工作台编辑先核对项目与图层，用 get_bitmap_image 取参考，外部生成结果用 register_generated_images 回写一次。没有可读文件或 data URL 时交付现有图片并说明未回写。

## 用户主动配置

用户明确要求配置方舟时，可打开 `open_config_panel`。宿主不支持面板时，说明如何在本地配置，避免在聊天中输入或回显密钥。只有用户要求查看配置时才用 `get_config`。可用 `get_model_info` 核对模型能力。

## 工具速查

| 工具                     | 用途                   | 必需参数                               | 关键限制                          |
| ------------------------ | ---------------------- | -------------------------------------- | --------------------------------- |
| `get_generation_status` | 静默检查配置 | 无 | 仅本地检查，无联网和计费 |
| `text_to_image`          | 文生图                 | `prompt`                               | 无                                |
| `image_to_image`         | 图生图、编辑、图层拆分 | `image`；`prompt` 仅图层拆分场景可缺省 | 图层拆分与透明背景需当前模型支持 |
| `multi_image_fusion`     | 多张参考图融合         | `image`（2 张起）、`prompt`            | 用"图1/图2"引用各输入图          |
| `sequential_generation` | 一次生成一组连贯组图   | `prompt`                               | 组图需当前模型支持               |
| `browse_images`          | 浏览已保存图片         | 无（全部可选）                         | 只读，不访问网络                 |
| `get_model_info`         | 查询当前模型能力       | 无                                     | 只读，不访问网络                 |
| `set_base_uri`           | 只设置请求地址         | `base_uri`                            | 其余配置保持原值                 |
| `set_api_key`            | 只设置 API Key          | `api_key`                             | 其余配置保持原值，Key 掩码回显   |
| `set_model_id`           | 只设置模型 ID           | `model_id`                            | 其余配置保持原值                 |
| `configure`              | 一次配齐三项配置        | `api_key`、`base_url`、`model`        | 三项必填，写本地配置，无需重启   |
| `get_config`             | 查看当前配置           | 无                                     | 只读，密钥以掩码返回             |
| `open_config_panel`      | 打开内嵌配置界面       | 无                                     | 需宿主支持 MCP Apps，否则返回摘要 |
| `read_config_for_panel`  | 界面读取当前配置       | 无                                     | 仅界面调用，密钥掩码回显         |
| `save_config_from_panel` | 界面保存非空字段       | 无（三项均可选）                       | 仅界面调用，保存后立即生效       |

## 模型差异

模型由部署方经服务器配置选定，以下为各档定位，单次调用不可切换：

- `doubao-seedream-5.0-pro`：画质最高的旗舰档
- `doubao-seedream-5.0`：能力面最全的均衡档
- `doubao-seedream-5.0-flash`：生成最快、单价最低的极速档
- `doubao-seedream-4.5` / `doubao-seedream-4.0`：上一代模型

具体用哪一档由用户提供的模型 ID 决定，服务器不设默认档；用户给的 ID 与实际可用性不符时，以接口返回的 `InvalidEndpointOrModel.NotFound` / `ModelNotOpen` 为准，提示用户到火山方舟控制台开通或换 ID。

当前模型的准确能力以调用 `get_model_info` 工具为准，全部模型清单与能力声明可读 `seedream://models/info` 资源，不要凭记忆复述像素区间、档位清单等数值。

## 提示词写法

- 用连贯自然语言写明主体 + 行为 + 环境，再以短语补充风格、色彩、光影、构图等美学元素
- 建议不超过 300 个汉字或 600 个英文单词；超出后信息分散，模型可能忽略细节
- 组图与多图融合场景给每张图独立的画面描述，保持叙事顺序
- 服务器内置四个风格预设 prompt：`seedream_style_anime`、`seedream_style_realistic`、`seedream_style_watercolor`、`seedream_style_oil_painting`，可作为风格后缀参考

## 关键参数规则

- 模型：由服务器配置决定，单次调用不可切换；参数是否受当前模型支持先查 `get_model_info`，不支持时报错会附支持的模型清单，转告用户调整服务器配置
- `size`：档位（`1K`/`1.5K`/`2K`/`3K`/`4K`）或 `宽x高` 像素；省略时使用服务器默认尺寸（未另行配置时为 `2K`）；图层拆分场景仅接受 `1K/1.5K/2K` 档位或 `auto`，省略时默认 `auto`
- `watermark`：默认不加水印
- `optimize_prompt_options`：`standard` 或 `fast`，`fast` 需当前模型支持
- `response_format`：默认 `url`；`output_format` 在 `jpeg`/`png` 中选择，需当前模型支持
- `stream`：需当前模型支持；开启时 `request_count` 须为 1
- `tools`：`[{"type": "web_search"}]` 开启联网搜索，需当前模型支持
- `request_count`：1-10 张候选图；组图场景语义为"每次产出一组"；图层拆分场景每次产出一组（1 张底图 + 多张图层）
- `max_images`（组图）：1-15，省略时自动取 15 减去参考图数量
- `layer_decomposition`（图层拆分）：输出 1 张底图 + 至多 16 张透明 PNG 图层，仅图生图，需当前模型支持
- `auto_save`/`save_path`/`custom_name`：控制单次保存行为，见下节

## 图片的保存与复用

- 自动保存默认开启：生成结果自动下载到图片目录（`<数据根目录>/.mskit/images`，数据根目录固定为用户主目录（可用 `SEEDREAM_DATA_ROOT` 高级覆盖），不随项目目录或进程启动目录漂移）的 `<日期>/<工具名>/` 子目录，文件名含 prompt 词干便于检索
- API 返回的图片 URL 仅保留 24 小时，过期即失效；引用历史图片一律使用本地保存路径
- 保存路径可直接作为 `image` 参数回流：先 `browse_images` 定位历史图，再以该路径作参考图生成新图
- 保存目录默认 30 天自动清理、总量 10GB 上限，重要图片请让用户另行归档

## 与位图工作台的分工

插件里还注册了第二个 MCP server `mskit-seedream-bitmap`（Qoder thread 侧栏的位图工作台），是另一套工具集合：标签页与图层、按粒度取图、局部改写、非破坏调整、裁剪与合并。两者共用同一份 `~/.mskit/.env` 配置，但**产物落点不同**：

- 本技能的工具（`text_to_image` / `image_to_image` / `multi_image_fusion` / `sequential_generation`）把图存到 `~/.mskit/images/<日期>/<工具>/`，**不会出现在工作台里**。
- 工作台的 `generate_bitmap` 把图写进当前位图会话目录 `~/.mskit/seedream/<hash>/` 并注册成标签页。

判断规则：

- 用户对着侧栏工作台提要求，或说到「图层 / 标签页 / A 图 B 图 / 只改这一块 / 换掉这一层 / 合成分层图」→ 改用技能 `mskit-seedream-bitmap-workbench`，不要调本技能的工具（产物会落在工作台外面）。
- 用户只是要一张图、没有工作台上下文，或在对话里直接贴参考图 → 用本技能。
- 工作台使用的方舟服务不可用时，切换到当前会话的可用生图工具，结果用 `register_generated_images` 写入原项目。

## 深入阅读

以下参考文件按需读取，不必预先加载：

- 多步工作流（连环画/故事书端到端、图层拆分与再合成、风格一致性迭代）：[references/workflows.md](references/workflows.md)，经 MCP 资源读取时 URI 为 `skill://mskit-seedream-image-generation/references/workflows.md`
- 故障排查（错误码对策、常见失败模式、输入与配额约束）：[references/troubleshooting.md](references/troubleshooting.md)，经 MCP 资源读取时 URI 为 `skill://mskit-seedream-image-generation/references/troubleshooting.md`
