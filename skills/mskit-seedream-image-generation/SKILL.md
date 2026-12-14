---
name: mskit-seedream-image-generation
description: Seedream 图像生成 MCP 服务器的使用指南，覆盖会话启动自动检查配置状态（已配置则简报、未配置则拉起 open_config_panel 表单）、首次配置 API Key（含内嵌配置界面）、文生图、图生图、多图融合、组图生成与图层拆分。当用户要求生成图片、画图、改图、换风格、融合多张图、制作连环画或故事书、拆分图层、生成透明背景，或说「配置」「填 key」「我的 API Key 是…」「打开配置界面」「用表单配置」要求配置密钥，或需要调用 text_to_image、image_to_image、multi_image_fusion、sequential_generation、browse_images、get_model_info、configure、get_config、set_base_uri、set_api_key、set_model_id、open_config_panel、read_config_for_panel、save_config_from_panel 工具，确认当前模型能力与尺寸档位，排查 401/402/403/413/429 报错，以及找回已保存的图片时使用本技能。Use when generating or editing images via the Seedream MCP server, or when the user needs to configure the API key in chat or in the embedded MCP App panel. 用户在 Qoder 侧栏的位图工作台里做图层级修改（取某层参考、替换单层、调混合模式与影调、裁剪画布）时，改用技能 mskit-seedream-bitmap-workbench。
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

## 会话启动：先查状态再决定是否拉起表单

插件通过 SessionStart hook（会话启动钩子）在每次新会话注入配置检查提示。收到该提示时按顺序执行，**不要凭印象或上一轮对话判断配置状态**：

1. 先调用 `get_config`（只读，密钥掩码）拉取当前生效配置，以它的结果判定 API Key、请求地址、模型 ID 三项是否齐备。
2. 三项齐备：**不要**调用 `open_config_panel`，也不要再索要密钥；在会话第一条回复里用一两句话简报当前配置（请求地址、模型 ID、Key 掩码、配置文件位置），随后正常处理用户请求。
3. 任一缺失：立即调用 `open_config_panel` 拉起 SeedreamKit 配置表单；宿主不支持 MCP Apps 时退化为下面的对话式配置。
4. 上下文压缩（compact）后不重复弹表单；本检查每会话只做一次。

## 首次使用：一句话完成配置

用户第一次生成图片、说到「配置」「填 key」「我的 API Key 是 …」，或生成时报密钥缺失/无效时（已按上节判定为已配置时跳过本节），**不要让用户去改环境变量、改配置文件或敲命令行**，按下面做：

1. 向用户索取三项配置，**三项最终都要配齐、都没有默认值**：API Key（火山方舟控制台 → API Key 管理）、请求地址（如 `https://ark.cn-beijing.volces.com/api/v3`）、模型 ID（如 `doubao-seedream-5-0-pro-260628`）。用户已在对话里给出的直接用，缺哪项就问哪项；已给出的那项可以先用单项工具设置好，不必等三项凑齐，**禁止自行填充或猜测端点与模型**。
2. 三项都给了就调用 `configure`，`api_key`、`base_url`、`model` 三个参数都传用户给的原值；只给了某一项就调用对应的单项工具 `set_api_key` / `set_base_uri` / `set_model_id`，只传该项原值（其余配置保持当前值），不要为了凑齐而反复索要其它两项。
3. 工具返回「已保存并立即生效」后直接继续生成，**无需重启、无需重连**。三项都齐备后才能生成，缺哪项仍会报配置缺失，按提示补齐即可。密钥落在 `~/.mskit/.env`，下次启动自动读取。

其他约定：

- 配置好之后，用户问「配好了吗」「当前用的什么模型」时调用 `get_config` 查看，密钥以掩码返回，不要复述明文。
- 用户要换 key、换模型、换端点，调用对应的 `set_api_key` / `set_model_id` / `set_base_uri` 单项覆盖即可（也可再调用 `configure` 一次配齐），已保存的其它字段会保留。
- 不要向用户解释 `ARK_API_KEY` 环境变量、`~/.mskit/.env` 的内部层级优先级，除非用户明确问。

## 内嵌配置界面（MCP App）

- **仅在 `get_config` 判定有缺项时**调用 `open_config_panel`；三项齐备时不要拉起表单。宿主支持 MCP Apps 时，该工具在对话里渲染 SeedreamKit 配置表单，让用户自行填写三项；界面资源为 `ui://mskit-seedream/config.html`。
- 界面回调 `read_config_for_panel`（读当前值、Key 掩码）与 `save_config_from_panel`（只保存非空字段），两者 `visibility: ["app"]`，助手不必直接调用。
- 配置值仍写 `~/.mskit/.env` 并立即生效，校验失败不会把坏值写盘。宿主不支持扩展时 `open_config_panel` 退化为配置摘要文本，`set_*` / `configure` / `get_config` 全部照常可用。

## 环境与前置

- 本 skill 假定客户端已连接 Seedream MCP 服务器；未配置密钥时服务器仍可启动，`configure`、`get_config` 与 `set_base_uri` / `set_api_key` / `set_model_id` 均可用
- 内嵌界面依赖宿主的 MCP Apps 支持；不支持时 `open_config_panel` 只返回配置摘要，对话式配置路径不受影响
- 生效模型由服务器配置决定，单次调用不可切换
- 不确定当前配置时，先调用 `get_model_info` 查询当前模型的能力快照，或读资源 `seedream://server/info` 确认默认尺寸与自动保存开关

## 工具速查

| 工具                     | 用途                   | 必需参数                               | 关键限制                          |
| ------------------------ | ---------------------- | -------------------------------------- | --------------------------------- |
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
- 工作台里的生成最终仍由本 server 的客户端与同一份模型配置执行，报 401/402/403 时按本文档「关键参数规则」与 `references/troubleshooting.md` 处理，不要另找配置入口。

## 深入阅读

以下参考文件按需读取，不必预先加载：

- 多步工作流（连环画/故事书端到端、图层拆分与再合成、风格一致性迭代）：[references/workflows.md](references/workflows.md)，经 MCP 资源读取时 URI 为 `skill://mskit-seedream-image-generation/references/workflows.md`
- 故障排查（错误码对策、常见失败模式、输入与配额约束）：[references/troubleshooting.md](references/troubleshooting.md)，经 MCP 资源读取时 URI 为 `skill://mskit-seedream-image-generation/references/troubleshooting.md`
