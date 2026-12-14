/**
 * Vite 构建配置：把整个 node-server 打成**单个 ESM 文件** scripts/mskit-mcp-seedream.js。
 *
 * 为什么打包：插件分发时不想带 node_modules（MCP SDK / zod 都进 bundle），
 * 也不想带 dist/app/config_panel.html 与 dist/skills/** 这些散件——
 * 它们改成 `?raw` 静态导入，编译期就变成字符串常量。
 *
 * 三个 Node 侧的细节：
 *  - 必须走 SSR/Node 环境构建（build.ssr + ssr.target=node）：默认的 client 环境会把
 *    `@modelcontextprotocol/server/stdio` 解析成非 Node 的替身，运行时报
 *    「StdioServerTransport is not supported in this environment」。
 *  - `src/**` 用 NodeNext 写法（import "./server.js" 实际指向 server.ts），
 *    vite 只会按字面找 .js，这里补一个"找不到 .js 就回退 .ts"的解析器。
 *  - `ssr.noExternal: true` 才能把 MCP SDK、zod 一起打进来；默认 SSR 会把依赖留在外面。
 *    node: 内建模块与带原生二进制的 sharp 仍然外置。
 */
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = dirname(fileURLToPath(import.meta.url));

/** NodeNext：`import "./x.js"` 指向 `src/x.ts`。 */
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
  plugins: [jsToTs()],
  ssr: {
    target: "node",
    noExternal: true,
    external: ["sharp", "dotenv"],
  },
  build: {
    ssr: resolve(root, "src/main.ts"),
    target: "node20",
    outDir: resolve(root, "..", "scripts"),
    // 两个项目共用根目录 scripts/，不能清空另一个项目的产物。
    emptyOutDir: false,
    minify: false,
    sourcemap: false,
    rollupOptions: {
      external: [/^node:/, "sharp", "dotenv"],
      output: { entryFileNames: "mskit-mcp-seedream.js", format: "es", codeSplitting: false },
    },
  },
});
