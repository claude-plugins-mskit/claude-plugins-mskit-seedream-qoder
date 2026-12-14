/**
 * Vite 构建配置：把整个 thread-app 打成**单个 ESM 文件** scripts/mskit-seedream-bitmap.js。
 *
 * 单文件里没有磁盘文件可读，于是两处"开发态实现"在构建时被替换成内联实现：
 *   ./ui-assets.mjs   → ui-assets.bundled.mjs   界面（app.html / app.js / konva）用 ?raw 内联
 *   ./dep-loader.mjs  → dep-loader.bundled.mjs  生成链路依赖（node-server 的 config / client）
 *
 * 其它要点：
 *  - Node 环境构建（build.ssr + ssr.target=node），否则 node: 内建模块与 createRequire 会被当成浏览器目标处理。
 *  - node-server 用 NodeNext 写法（import "./x.js" 指向 x.ts），这里复用同样的"找不到 .js 就回退 .ts"解析器。
 *  - 带原生二进制的 sharp 外置：它只在 createRequire 里按需加载，不进 bundle。
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = dirname(fileURLToPath(import.meta.url));

/** 开发态模块 → 内联实现的替换表（只在打包时生效）。 */
const INLINE_VARIANTS = {
  "./ui-assets.mjs": "ui-assets.bundled.mjs",
  "./dep-loader.mjs": "dep-loader.bundled.mjs",
};

function inlineVariants() {
  return {
    name: "seedream-inline-variants",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer) return null;
      const to = INLINE_VARIANTS[source];
      return to ? resolve(root, to) : null;
    },
  };
}

/** NodeNext：`import "./x.js"` 指向 `x.ts`。 */
function jsToTs() {
  return {
    name: "seedream-js-to-ts",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || !source.startsWith(".") || !source.endsWith(".js")) return null;
      const abs = resolve(dirname(importer), source);
      if (existsSync(abs)) return null;
      const ts = `${abs.slice(0, -3)}.ts`;
      return existsSync(ts) ? ts : null;
    },
  };
}

export default defineConfig({
  plugins: [inlineVariants(), jsToTs()],
  ssr: { target: "node", noExternal: true },
  build: {
    ssr: resolve(root, "server.mjs"),
    target: "node20",
    outDir: resolve(root, "..", "scripts"),
    // 两个项目共用根目录 scripts/，不能清空另一个项目的产物。
    emptyOutDir: false,
    minify: false,
    sourcemap: false,
    rollupOptions: {
      external: [/^node:/, "sharp"],
      output: { entryFileNames: "mskit-seedream-bitmap.js", format: "es", codeSplitting: false },
    },
  },
});
