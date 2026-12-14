/** stdio MCP 冒烟测试：initialize → tools/list → resources/list → 若干只读/配置工具调用。 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// 隔离 HOME：会话初始化会创建 ~/.mskit/seedream/<hash>/，测试不得污染真实用户目录。
const fakeHome = mkdtempSync(join(tmpdir(), "seedream-node-smoke-"));
const child = spawn(process.execPath, [join(root, "..", "scripts", "mskit-mcp-seedream.js"), "--transport", "stdio"], {
  cwd: root,
  env: { ...process.env, USERPROFILE: fakeHome, HOME: fakeHome },
  stdio: ["pipe", "pipe", "pipe"],
});

let stderr = "";
child.stderr.on("data", (d) => { stderr += d.toString(); });

let nextId = 1;
const pending = new Map();
child.stdout.on("data", (chunk) => {
  const text = chunk.toString();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`超时: ${method}\n${stderr}`)); }, 8000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}

function assert(cond, label) {
  if (!cond) { console.error(`✗ ${label}`); process.exitCode = 1; }
  else console.log(`✓ ${label}`);
}

try {
  const init = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "1.0.0" },
  });
  assert(init.result?.serverInfo?.name === "mskit-mcp-seedream", "initialize 返回正确 serverInfo");
  assert(init.result?.serverInfo?.version === "4.4.1", "initialize 返回正确 version");
  notify("notifications/initialized", {});

  const tools = await request("tools/list", {});
  const names = tools.result?.tools?.map((t) => t.name) ?? [];
  const expected = [
    "text_to_image", "image_to_image", "multi_image_fusion", "sequential_generation",
    "browse_images", "get_model_info", "set_base_uri", "set_api_key", "set_model_id",
    "configure", "get_config", "open_config_panel", "read_config_for_panel", "save_config_from_panel",
  ];
  console.log("工具列表:", names.join(", "));
  for (const name of expected) assert(names.includes(name), `工具存在: ${name}`);

  // 检查生成工具 inputSchema 有平铺字段与 additionalProperties:false
  const t2i = tools.result.tools.find((t) => t.name === "text_to_image");
  assert(t2i?.inputSchema?.properties?.prompt !== undefined, "text_to_image 有 prompt 参数");
  assert(t2i?.inputSchema?.properties?.request_count !== undefined, "text_to_image 有 request_count 参数");
  assert(t2i?.outputSchema !== undefined, "text_to_image 有 outputSchema");
  assert(t2i?.inputSchema?.additionalProperties === false, "inputSchema additionalProperties=false");

  // MCP App 元数据
  const panel = tools.result.tools.find((t) => t.name === "open_config_panel");
  const uri = panel?._meta?.ui?.resourceUri ?? panel?._meta?.["ui/resourceUri"];
  assert(uri === "ui://mskit-seedream/config.html", "open_config_panel 带 ui resourceUri");

  const resources = await request("resources/list", {});
  const uris = resources.result?.resources?.map((r) => r.uri) ?? [];
  assert(uris.includes("ui://mskit-seedream/config.html"), "配置面板 ui:// 资源已注册");
  for (const u of ["seedream://workspace/roots", "seedream://server/info", "seedream://models/info",
                   "skill://mskit-seedream-image-generation/SKILL.md"]) {
    assert(uris.includes(u), `资源存在: ${u}`);
  }

  const prompts = await request("prompts/list", {});
  const promptNames = prompts.result?.prompts?.map((p) => p.name) ?? [];
  for (const p of ["seedream_style_anime", "seedream_style_realistic", "seedream_style_watercolor", "seedream_style_oil_painting"]) {
    assert(promptNames.includes(p), `Prompt 存在: ${p}`);
  }

  // get_model_info（无配置也能返回）
  const info = await request("tools/call", { name: "get_model_info", arguments: {} });
  assert(info.result?.structuredContent?.tool === "get_model_info", "get_model_info 返回结构化结果");
  assert(info.result?.structuredContent?.success === true, "get_model_info success=true");

  // get_config（未配置应给出待配置状态）
  const cfg = await request("tools/call", { name: "get_config", arguments: {} });
  assert(typeof cfg.result?.content?.[0]?.text === "string", "get_config 返回文本");

  // 参数校验：空 prompt 应被 schema 拒绝（isError）
  const bad = await request("tools/call", { name: "text_to_image", arguments: { prompt: "" } });
  assert(bad.result?.isError === true, "空 prompt 被校验拒绝");

  console.log("\n--- stderr（前 5 行）---");
  console.log(stderr.split("\n").slice(0, 5).join("\n"));
} catch (exc) {
  console.error("冒烟测试异常:", exc);
  console.error("stderr:", stderr);
  process.exitCode = 1;
} finally {
  child.kill("SIGTERM");
  rmSync(fakeHome, { recursive: true, force: true });
}
