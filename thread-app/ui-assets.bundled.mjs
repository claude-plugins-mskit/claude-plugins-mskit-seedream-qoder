/**
 * 界面资源（打包态实现）：`?raw` 由 vite 在编译期替换成文件内容字符串。
 * 单文件产物里没有 app.html / app.js / vendor/konva.min.js 可读，只能这么内联。
 * 由 vite.config.mjs 的 seedream-inline-variants 插件把 "./ui-assets.mjs" 换成本文件。
 */
import html from "./app.html?raw";
import js from "./app.js?raw";
import konva from "./vendor/konva.min.js?raw";

export function uiAssets() {
  return { html, js, konva };
}
