/**
 * 端到端集成测试（隔离 HOME + mock 火山方舟 API）：
 * 1) configure 写入隔离 .env，权限 0600；2) get_config 掩码回显；
 * 3) text_to_image 向 mock API 发出正确请求体并归一响应；4) MCP App 面板工具读写。
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { mkdirSync, writeFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const fakeHome = mkdtempSync(join(tmpdir(), "seedream-node-test-"));
const capturedRequests = [];

// ---- mock 火山方舟 API ----
const mockApi = createHttpServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    capturedRequests.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body || "{}") });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      status: "completed",
      data: [{ url: "https://example.com/generated.png", b64_json: tinyPngBase64 }],
      usage: { generated_images: 1 },
    }));
  });
});
await new Promise((resolve) => mockApi.listen(0, "127.0.0.1", resolve));
const apiPort = mockApi.address().port;
// 1x1 透明 PNG，让自动保存无需走真实网络下载；url 字段保留供契约断言。
const tinyPngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const testSessionId = "it-session-001";
const expectedHash = createHash("sha256").update(testSessionId, "utf-8").digest("hex");

function assert(cond, label) {
  if (!cond) { console.error(`✗ ${label}`); process.exitCode = 1; }
  else console.log(`✓ ${label}`);
}

// ---- 启动 server（隔离 HOME，指向 mock API）----
// 本地 mock 用 http://，需开启内网豁免开关
const env = { ...process.env, USERPROFILE: fakeHome, HOME: fakeHome, QODER_SESSION_ID:testSessionId, SEEDREAM_ALLOW_HTTP_BASE_URL: "true" };
const child = spawn(process.execPath, [
  join(root, "..", "scripts", "mskit-mcp-seedream.js"), "--transport", "stdio", "--session-id", testSessionId,
], {
  cwd: root, env, stdio: ["pipe", "pipe", "pipe"],
});
let stderr = "";
child.stderr.on("data", (d) => { stderr += d.toString(); });
let nextId = 1;
const pending = new Map();
let buf = "";
child.stdout.on("data", (chunk) => {
  buf += chunk.toString();
  for (const line of buf.split("\n")) {
    if (!line.trim()) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  }
  // 仅保留最后一个不完整行
  const lines = buf.split("\n");
  buf = lines[lines.length - 1];
});
function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("超时: " + method + "\n" + stderr)), 10000);
    pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
function notify(method, params) { child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n"); }

try {
  await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "it", version: "1" } });
  notify("notifications/initialized", {});

  // 1) configure 写隔离 .env
  const cfg = await request("tools/call", {
    name: "configure",
    arguments: {
      api_key: "test-key-1234567890abcdef",
      base_uri: `http://127.0.0.1:${apiPort}/api/v3`,
      model_id: "doubao-seedream-5.0-pro",
    },
  });
  assert(!cfg.result?.isError, `configure 成功${cfg.result?.isError ? ": " + cfg.result.content?.[0]?.text : ""}`);
  const envPath = join(fakeHome, ".mskit", ".env");
  const envText = readFileSync(envPath, "utf-8");
  assert(envText.includes("ARK_API_KEY=test-key-1234567890abcdef"), ".env 写入 ARK_API_KEY");
  assert(envText.includes("ARK_BASE_URL="), ".env 写入 ARK_BASE_URL");
  // 配置落盘的是原始别名，展开只在内存配置中发生
  assert(envText.includes("SEEDREAM_MODEL_ID=doubao-seedream-5.0-pro"), ".env 写入原始模型别名");
  if (process.platform !== "win32") {
    assert((statSync(envPath).mode & 0o777) === 0o600, ".env 权限为 0600");
  }

  // 2) get_config 掩码
  const gc = await request("tools/call", { name: "get_config", arguments: {} });
  const gcText = gc.result.content[0].text;
  assert(gcText.includes("test********cdef"), "get_config 密钥掩码首4末4");
  assert(!gcText.includes("test-key-1234567890abcdef"), "get_config 不泄露明文密钥");

  // 3) get_model_info 反映已配置模型能力
  const mi = await request("tools/call", { name: "get_model_info", arguments: {} });
  const miOut = mi.result.structuredContent;
  assert(miOut.model_id === "doubao-seedream-5-0-pro-260628", "get_model_info 返回配置的完整模型 ID");
  assert(miOut.capabilities.sequential_generation === false, "5.0-pro 不支持组图生成（能力表生效）");
  assert(miOut.capabilities.max_reference_images === 10, "5.0-pro 参考图上限 10");

  // 4) text_to_image 全链路
  const gen = await request("tools/call", {
    name: "text_to_image",
    arguments: { prompt: "一只戴墨镜的猫", size: "2K", response_format: "url", auto_save: true },
  });
  assert(!gen.result?.isError, "text_to_image 调用成功");
  const genOut = gen.result.structuredContent;
  assert(genOut.success === true && genOut.status === "completed", "生成结果 status=completed");
  assert(genOut.data?.[0]?.url === "https://example.com/generated.png", "生成结果 data 含图片 URL");
  assert(genOut.prompt === "一只戴墨镜的猫", "生成结果回显 prompt");
  assert(genOut.size === "2K", "生成结果回显 size");

  // 校验 mock API 收到的请求
  assert(capturedRequests.length === 1, "mock API 收到 1 次请求");
  const cap = capturedRequests[0];
  assert(cap.url === "/api/v3/images/generations", "请求 URL 正确追加 /images/generations");
  assert(cap.auth === "Bearer test-key-1234567890abcdef", "Bearer 认证头正确");
  assert(cap.body.model === "doubao-seedream-5-0-pro-260628", "请求体 model 正确");
  assert(cap.body.prompt === "一只戴墨镜的猫", "请求体 prompt 正确");
  assert(cap.body.size === "2K", "请求体 size 正确");
  assert(cap.body.response_format === "url", "请求体 response_format 正确");

  // 5) 会话工作目录与 images.json
  const seedreamRoot = join(fakeHome, ".mskit", "seedream");
  const sessionDir = join(seedreamRoot, expectedHash);
  const currentFile = join(seedreamRoot, "current-session.json");
  assert(existsSync(currentFile), "current-session.json 已创建");
  assert(JSON.parse(readFileSync(currentFile, "utf-8")).sessionHash === expectedHash,
    "current-session.json 指向 sha256(sessionId) hash");
  assert(existsSync(sessionDir), "会话 hash 目录已创建");
  const regPath = join(sessionDir, "images.json");
  assert(existsSync(regPath), "images.json 已创建");
  const registry = JSON.parse(readFileSync(regPath, "utf-8"));
  assert(registry.sessionHash === expectedHash && registry.sessionId === testSessionId,
    "images.json 记录会话 hash 与 sessionId");
  assert(registry.count === 1 && registry.images.length === 1, "images.json 登记 1 张生成图片");
  const regImg = registry.images[0];
  assert(regImg.tool === "text_to_image" && regImg.prompt === "一只戴墨镜的猫",
    "images.json 登记 tool 与 prompt");
  assert(regImg.status === "saved" && regImg.source === "b64_json", "images.json 登记来源与状态");
  assert(regImg.size > 0 && regImg.mime_type === "image/png", "images.json 登记大小与 MIME");
  assert(existsSync(join(sessionDir, regImg.file_name)), "注册条目对应的图片文件真实存在");
  assert(regImg.path === join(sessionDir, regImg.file_name).replace(/\\/g, "/"), "注册路径为会话目录内绝对路径");
  assert(!JSON.stringify(registry).includes("test-key-1234567890abcdef"), "images.json 不泄露 API Key");
  assert(!JSON.stringify(registry).includes(tinyPngBase64), "images.json 不落 base64 图片数据");
  const autoSaveOut = genOut.auto_save;
  assert(autoSaveOut.session_hash === expectedHash, "auto_save 回显会话 hash");
  assert(autoSaveOut.saved_count === 1, "auto_save 报告保存 1 张");

  // 6) browse_images 默认浏览当前会话目录
  const browse = await request("tools/call", { name: "browse_images", arguments: {} });
  const browseOut = browse.result.structuredContent;
  assert(browseOut.session_hash === expectedHash, "browse_images 返回当前会话 hash");
  assert(browseOut.total_count === 1, "browse_images 默认列出会话目录内 1 张图片");
  assert(browseOut.session_dir === sessionDir.replace(/\\/g, "/"), "browse_images 返回会话目录");

  // Change the binding after startup to exercise the live server, not just initialization.
  const project=join(fakeHome,"项目 示例"),id="a".repeat(64);
  const assets=join(project,".seedream","seedream",id),links=join(fakeHome,".mskit","seedream-workspaces");
  mkdirSync(assets,{recursive:true});mkdirSync(links,{recursive:true});
  writeFileSync(join(project,"seedream.project.json"),JSON.stringify({format:"SeedreamKit.workspace",version:1,id}));
  writeFileSync(join(assets,"images.json"),JSON.stringify({sessionHash:id,images:[],projects:{test:{name:"原标签"}}}));
  writeFileSync(join(links,expectedHash+".json"),JSON.stringify({directory:project,id}));
  const local=await request("tools/call",{name:"text_to_image",arguments:{prompt:"项目内测试",size:"2K",response_format:"url",auto_save:true}});
  const files=JSON.parse(readFileSync(join(assets,"images.json"),"utf8"));
  assert(!local.result.isError && files.images.length===1 && existsSync(join(assets,files.images[0].file_name)),"生图服务跟随工作台选择的本地目录");
  assert(files.projects.test.name==="原标签","生图保留已有项目元数据");
  const originalPath=local.result.structuredContent.auto_save.originals[0];
  assert(originalPath.startsWith(join(project,"原始图")) && readFileSync(originalPath).equals(readFileSync(join(assets,files.images[0].file_name))),"模型原件与工作副本字节相同");
  const only=await request("tools/call",{name:"text_to_image",arguments:{prompt:"只留原件",auto_save:false}});
  const archive=only.result.structuredContent.auto_save.originals[0];
  assert(archive!==originalPath && existsSync(archive),"关闭工作副本自动保存后仍独立保留模型原件");
  const localBrowse=await request("tools/call",{name:"browse_images",arguments:{}});
  assert(localBrowse.result.structuredContent.working_directory===project && localBrowse.result.structuredContent.total_count===1,"图片浏览返回当前工作目录");

  // 7) MCP App 面板工具
  const panel = await request("tools/call", { name: "read_config_for_panel", arguments: {} });
  assert(panel.result.structuredContent.ready === true, "面板 read 返回 ready=true");
  assert(panel.result.structuredContent.api_key_masked.includes("********"), "面板 read 密钥掩码");
  const save = await request("tools/call", {
    name: "save_config_from_panel", arguments: { model_id: "doubao-seedream-4.5" },
  });
  assert(save.result.structuredContent.ok === true, "面板 save 成功");
  assert(save.result.structuredContent.state.model_id === "doubao-seedream-4-5-251128", "面板 save 后模型别名已展开");

  console.log("\n集成测试通过（隔离 HOME，未触碰真实用户配置）");
} catch (exc) {
  console.error("集成测试异常:", exc);
  console.error("stderr:", stderr);
  console.error("captured:", JSON.stringify(capturedRequests, null, 2));
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
  mockApi.close();
  rmSync(fakeHome, { recursive: true, force: true });
}
