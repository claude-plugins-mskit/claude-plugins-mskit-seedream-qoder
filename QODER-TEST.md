# 在 Qoder 中测试

本压缩包包含已构建的两个 MCP 单文件，不包含依赖库目录。

## 打开项目

首次打开时核对无弹窗，再点击“打开文件夹”选择一个新文件夹，确认生成 seedream.project.json 和 .seedream。让 Agent 调用 bitmap_workspace 查询 current，确认 workingDirectory 与所选路径一致。切换目录后重开，核对标签页和图层。

## 安装

1. 将 ZIP 解压到 Qoder 的插件目录，确保 `mskit-seedream-5.9.2/.claude-plugin/plugin.json` 存在。
2. 在 Qoder 中重新加载插件，并确认两个 MCP 服务正常启动。
3. 首次使用图片处理功能前，在解压后的插件目录安装运行期依赖：

   ```bash
   cd node-server
   npm ci --omit=dev
   ```

   Windows 也可以使用 `npm ci --omit=dev`（PowerShell / CMD / Git Bash 均可）。
   需要 Node.js 20.19+ 或 22.12+。依赖只用于 `sharp` 图片处理，不参与 MCP 单文件加载。

## MCP 入口

- 生成服务器：`scripts/mskit-mcp-seedream.js`
- 位图工作台：`scripts/mskit-seedream-bitmap.js`

## 重新打包

在仓库根目录执行：

```bash
node scripts/package.mjs
```

产物默认写入 `releases/mskit-seedream-<version>.zip`。脚本会排除 `node_modules`、`dist-modules`、`vendor`、`.git`、`.workbuddy`、预览页与旧 ZIP。
