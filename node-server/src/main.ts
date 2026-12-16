/** 启动入口：stdio / streamable-http 两种 transport，提供完整 CLI 参数。 */
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { readFileSync, existsSync } from "node:fs";
import { createServer } from "./server.js";
import { buildConfigFromSources, getActiveConfig, setActiveConfig } from "./config/config.js";
import { initSession } from "./utils/io/session.js";
import { setLogLevel, log } from "./utils/core/log.js";

interface Args {
  transport: "stdio" | "streamable-http";
  host: string;
  port: number;
  authToken?: string;
  configFile?: string;
  sessionId?: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { transport: "stdio", host: "127.0.0.1", port: 8000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--transport" && argv[i + 1]) args.transport = argv[++i] as Args["transport"];
    else if (a === "--host" && argv[i + 1]) args.host = argv[++i];
    else if (a === "--port" && argv[i + 1]) args.port = Number(argv[++i]);
    else if (a === "--http-auth-token" && argv[i + 1]) args.authToken = argv[++i];
    else if (a === "--config-file" && argv[i + 1]) args.configFile = argv[++i];
    else if (a === "--session-id" && argv[i + 1]) args.sessionId = argv[++i];
    else if (a === "--help" || a === "-h") {
      process.stdout.write(`用法: mskit-mcp-seedream-node [选项]\n\n选项:\n  --transport <stdio|streamable-http>  传输方式（默认 stdio）\n  --host <地址>                        HTTP 绑定地址（默认 127.0.0.1）\n  --port <端口>                        HTTP 端口（默认 8000）\n  --http-auth-token <令牌>             Bearer 鉴权令牌\n  --config-file <路径>                 额外 .env 配置文件\n  --session-id <标识>                  会话标识（默认自动生成 UUID v4；hash = sha256(标识)）\n  -h, --help                           显示帮助\n`);
      process.exit(0);
    }
  }
  return args;
}

function loadConfigFile(path: string): void {
  if (!existsSync(path)) throw new Error(`配置文件不存在: ${path}`);
  const raw = readFileSync(path, "utf-8").replace(/^\uFEFF/, "");
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 0) continue;
    const key = t.slice(0, eq).trim();
    let value = t.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.configFile) loadConfigFile(args.configFile);
  if (args.authToken) process.env.SEEDREAM_HTTP_AUTH_TOKEN = args.authToken;

  // 触发配置构建与日志级别设置
  // stdio 在配置无效时仍须提供状态工具。HTTP 传输必须先通过完整配置校验。
  let configured = false;
  try {
    setLogLevel(getActiveConfig().log_level);
    configured = true;
  } catch (error) {
    if (args.transport !== "stdio") throw error;
    log.warning("火山方舟配置无效，生图工具将返回备用工具提示");
  }
  log.info(`Seedream MCP Node 版启动，传输=${args.transport}`);

  // 宿主会话 ID 优先：确保生成服务与位图工作台写入/读取同一个 hash 目录。
  // 未展开的 ${...} 占位符视为未提供，避免把字面量当会话 ID。
  const envSessionId = [process.env.QODER_SESSION_ID, process.env.SEEDREAM_SESSION_ID]
    .find((v) => v && v.trim() && !/^\$\{[^{}]+\}$/.test(v.trim()));
  // 每个进程对应一个会话工作目录：~/.mskit/seedream/<sha256(sessionId)>/。
  if (configured) {
    const session = initSession(args.sessionId || envSessionId);
    log.info(`会话 hash=${session.sessionHash}`);
  }

  const server = createServer();

  if (args.transport === "stdio") {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    log.info("stdio 传输已连接");
  } else {
    // streamable-http：用 SDK 的 WebStandard transport + Node http 服务。
    const { WebStandardStreamableHTTPServerTransport } = await import("@modelcontextprotocol/server");
    const http = await import("node:http");
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    const token = getActiveConfig().http_auth_token;
    const httpServer = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      if (url.pathname === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }
      if (token) {
        const auth = req.headers.authorization;
        if (auth !== `Bearer ${token}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Unauthorized" }));
          return;
        }
      }
      // 走 WebStandard transport 的 fetch 接口
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      }
      try {
        const webReq = new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
          method: req.method,
          headers,
          body: req.method === "GET" ? undefined : body,
        });
        const webRes = await transport.handleRequest(webReq);
        const resHeaders: Record<string, string> = {};
        webRes.headers.forEach((value, key) => { resHeaders[key] = value; });
        res.writeHead(webRes.status, resHeaders);
        res.end(Buffer.from(await webRes.arrayBuffer()));
      } catch (exc) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(exc) }));
      }
    });
    httpServer.listen(args.port, args.host, () => {
      log.info(`streamable-http 已监听 http://${args.host}:${args.port}/mcp`);
    });
  }

  // 优雅退出
  const shutdown = async () => {
    try { await server.close(); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((exc) => {
  process.stderr.write(`启动失败: ${exc instanceof Error ? exc.stack : String(exc)}\n`);
  process.exit(1);
});
