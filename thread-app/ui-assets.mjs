/**
 * 界面资源（开发态实现）：从磁盘读 app.html / app.js / vendor/konva.min.js。
 *
 * 打包时会被 vite 换成 ui-assets.bundled.mjs（`?raw` 编译期内联），
 * 这样 `node server.mjs` 照旧按文件读、单文件产物则不再依赖这些散件。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function uiAssets() {
  return {
    html: fs.readFileSync(path.join(HERE, "app.html"), "utf8"),
    js: fs.readFileSync(path.join(HERE, "app.js"), "utf8"),
    konva: fs.readFileSync(path.join(HERE, "vendor", "konva.min.js"), "utf8"),
  };
}
