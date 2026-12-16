/**
 * 生成链路的运行期依赖：node-server 的配置模块与 HTTP 客户端（开发态实现）。
 *
 * 两个项目各自独立构建，开发态按路径去读 node-server 的模块产物：
 *   1. node-server/dist-modules（`npm run build:modules`，tsc 逐模块输出）
 *   2. node-server/dist（旧版 tsc 构建残留，兜底）
 * 打包态由 vite 换成本目录下的 dep-loader.bundled.mjs，把这两个模块编译期内联。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = process.env.SEEDREAM_PLUGIN_ROOT || path.dirname(HERE);

let cached = null;

function modulesDir() {
  for (const sub of ["dist-modules", "dist"]) {
    const dir = path.join(PLUGIN_ROOT, "node-server", sub);
    if (fs.existsSync(path.join(dir, "config", "config.js"))) return dir;
  }
  throw new Error("找不到 node-server 的模块产物，请先 cd node-server && npm run build:modules");
}

export async function loadSeedreamDeps() {
  if (cached) return cached;
  const dir = modulesDir();
  const load = (rel) => import(pathToFileURL(path.join(dir, rel)).href);
  const [cfg, client, routing] = await Promise.all([load("config/config.js"), load("client/http.js"), load("utils/core/routing.js")]);
  cached = { routing, getActiveConfig: cfg.getActiveConfig, SeedreamClient: client.SeedreamClient };
  return cached;
}
