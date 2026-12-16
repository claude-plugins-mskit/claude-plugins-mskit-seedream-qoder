/**
 * 生成链路的运行期依赖（打包态实现）：直接 import node-server 的 TypeScript 源码，
 * 由 vite/esbuild 编译期内联——单文件产物不再需要 node-server 的 dist 或 node_modules。
 *
 * 只取这两个模块（配置读取 + 火山方舟 HTTP 调用），它们的依赖闭包是纯 Node 内建模块，
 * 不会把整个 MCP 服务器拖进来。
 */
import * as routing from "../node-server/src/utils/core/routing.ts";
import { SeedreamClient } from "../node-server/src/client/http.ts";
import { getActiveConfig } from "../node-server/src/config/config.ts";

export async function loadSeedreamDeps() {
  return { getActiveConfig, SeedreamClient, routing };
}
