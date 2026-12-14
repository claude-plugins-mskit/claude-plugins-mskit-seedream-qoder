/**
 * 生成独立预览页 preview.html（无需 Qoder 宿主即可查看界面）。
 * 演示两套数据：一个分层图（单标签页内 3 个 PNG 叠加）+ 一组组图（3 个独立标签页）。
 * 用 sharp 现场生成真实 PNG，避免 shell 变量展开破坏 base64。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const read = (p) => fs.readFileSync(path.join(HERE, p), "utf8");

async function demoImages() {
  let sharp;
  try {
    sharp = createRequire(path.join(ROOT, "node-server", "package.json"))("sharp");
  } catch {
    throw new Error("演示图生成需要 node-server 的 sharp 依赖，请先 cd node-server && npm install");
  }
  const W = 400, H = 300;
  const make = async (svg, bg = { r: 0, g: 0, b: 0, alpha: 0 }) => {
    const buf = await sharp({ create: { width: W, height: H, channels: 4, background: bg } })
      .composite([{ input: Buffer.from(`<svg width="${W}" height="${H}">${svg}</svg>`), top: 0, left: 0 }])
      .png().toBuffer();
    return buf.toString("base64");
  };

  // ---- 分层图：3 个 PNG 层，同尺寸、左上角对齐叠加 ----
  const bg = await make(
    '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a2040"/><stop offset="1" stop-color="#5a2c60"/></linearGradient></defs>' +
    '<rect width="400" height="300" fill="url(#g)"/><g fill="#8daeff" opacity="0.45">' +
    '<rect x="30" y="120" width="50" height="180"/><rect x="100" y="80" width="45" height="220"/>' +
    '<rect x="165" y="150" width="60" height="150"/><rect x="250" y="60" width="55" height="240"/>' +
    '<rect x="325" y="110" width="50" height="190"/></g>' +
    '<circle cx="330" cy="60" r="26" fill="#ffe9b0" opacity="0.75"/>',
    { r: 26, g: 32, b: 60, alpha: 1 });
  const mid = await make(
    '<g fill="#ffffff" opacity="0.22"><circle cx="90" cy="90" r="42"/><circle cx="150" cy="70" r="26"/>' +
    '<circle cx="300" cy="210" r="55"/></g>' +
    '<path d="M0 250 Q100 210 200 250 T400 245 V300 H0Z" fill="#c48ce7" opacity="0.35"/>');
  const top = await make(
    '<circle cx="200" cy="150" r="70" fill="#f4a54b" opacity="0.92"/>' +
    '<circle cx="200" cy="150" r="70" fill="none" stroke="#fff" stroke-width="3"/>' +
    '<text x="200" y="162" font-size="42" fill="#1a1a1a" text-anchor="middle" font-family="sans-serif" font-weight="bold">S</text>');

  // ---- 组图：3 张独立成品 ----
  const palettes = [["#2b5876", "#4e4376", "① 分镜一"], ["#7b4397", "#dc2430", "② 分镜二"], ["#11998e", "#38ef7d", "③ 分镜三"]];
  const seq = [];
  for (const [c1, c2, label] of palettes) {
    seq.push(await make(
      `<defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>` +
      `<rect width="400" height="300" fill="url(#s)"/>` +
      '<g fill="none" stroke="#ffffff" stroke-opacity="0.35" stroke-width="2"><circle cx="200" cy="150" r="60"/><circle cx="200" cy="150" r="95"/></g>' +
      `<text x="200" y="162" font-size="26" fill="#ffffff" text-anchor="middle" font-family="sans-serif">${label}</text>`));
  }
  return [bg, mid, top, ...seq];
}

const images = await demoImages();
const stackNames = ["cyber-city-background", "glow-mid-layer", "subject-transparent"];
const seqNames = ["storyboard-01", "storyboard-02", "storyboard-03"];
const layers = images.map((src, index) => {
  const isStack = index < 3;
  const name = isStack ? stackNames[index] : seqNames[index - 3];
  return {
    index, id: `layer-${index}`, name, fileName: `${name}.png`,
    tool: isStack ? "image_to_image" : "sequential_generation",
    prompt: isStack ? "赛博朋克城市分层演示" : `组图第 ${index - 2} 张`,
    mime: "image/png", size: Math.round(src.length * 0.75), createdAt: null,
    src: `data:image/png;base64,${src}`, width: 400, height: 300,
    groupId: isStack ? "grp-stack" : "grp-seq",
    groupKind: isStack ? "layer-stack" : "sequence",
    groupIndex: isStack ? index : index - 3,
    visible: true, locked: false, opacity: 1, offsetX: 0, offsetY: 0,
    rotation: 0, scaleX: 1, scaleY: 1, blend: "normal", adjustments: null,
  };
});
// 演示非破坏性图层视觉：中景发光层用 screen 混合 + 提饱和，主体层略微旋转缩小。
layers[1].blend = "screen";
layers[1].adjustments = { saturation: 0.35, contrast: 0.08 };
layers[2].rotation = -6;
layers[2].scaleX = 0.92;
layers[2].scaleY = 0.92;
// 演示矢量（SVG）图层：内容只在内存里（draft），标签页上会显示 *
const vectorModel = { v: 1, w: 400, h: 300, elements: [
  { t: "rect", x: 24, y: 236, w: 240, h: 44, fill: "#0e1628CC", stroke: "#8daeff", sw: 2, alpha: 1 },
  { t: "text", x: 36, y: 244, props: {
    text: "矢量标注层 · SVG", fontId: "sans", size: 22, weight: 700, italic: false, underline: false, strike: false,
    align: "left", letter: 0, lineHeight: 1.35, strokeWidth: 0, opacity: 100, rotate: 0,
    shadow: { on: false, blur: 10, dx: 0, dy: 6 }, color: "#EAF0FF", strokeColor: "#000000", shadowColor: "#000000" } },
] };
const vectorSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">`
  + `<desc id="mskit-vector">${JSON.stringify(vectorModel).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")}</desc>`
  + `<rect x="24" y="236" width="240" height="44" fill="#0e1628CC" stroke="#8daeff" stroke-width="2"/>`
  + `</svg>`;
layers.push({
  index: 6, id: "layer-6", name: "矢量标注层", fileName: "layer-6-标注.svg",
  format: "svg", draft: true, svg: vectorSvg, tool: "paint", prompt: "矢量图层演示",
  mime: "image/svg+xml", size: vectorSvg.length, createdAt: null, src: `data:image/svg+xml;base64,${Buffer.from(vectorSvg, "utf8").toString("base64")}`,
  width: 400, height: 300, groupId: "grp-stack", groupKind: "layer-stack", groupIndex: 3,
  visible: true, locked: false, opacity: 1, offsetX: 0, offsetY: 0,
  rotation: 0, scaleX: 1, scaleY: 1, blend: "normal", adjustments: null,
});

const documents = [
  { id: "stack-grp-stack", name: "分层图 · 赛博朋克城市", kind: "stack", groupKind: "layer-stack", groupId: "grp-stack", layerCount: 4, layerIndexes: [0, 1, 2, 6], width: 400, height: 300, unsaved: true },
  ...[3, 4, 5].map((i) => ({ id: `single-${i}`, name: seqNames[i - 3], kind: "single", groupKind: "sequence", groupId: "grp-seq", layerCount: 1, layerIndexes: [i], width: 400, height: 300 })),
];
const state = {
  sessionHash: "preview-demo", mode: "stack", directory: "本地预览 · 分层图 + 组图演示", warnings: [],
  sessions: [], view: { panX: 0, panY: 0, zoom: 1 }, selected: null, selection: null,
  layers, documents, activeDocumentId: "stack-grp-stack",
  activeDocument: documents[0], revision: 1,
};

let html = read("app.html");
const js = read("app.js").replace(/<\/script/gi, "<\\/script");
const konva = read("vendor/konva.min.js").replace(/<\/script/gi, "<\\/script");

// 注意：app.html 的占位符外层已有 <script> 标签，这里只放纯 JS 字符串。
const pre = `window.__BITMAP_PREVIEW_STATE__=${JSON.stringify(state).replace(/<\//g, "<\\/")};\n`;
html = html.replace("/*__KONVA__*/", () => konva).replace("/*__APP_JS__*/", () => pre + js);
fs.writeFileSync(path.join(HERE, "preview.html"), html);

console.log(`preview.html 已生成：${(Buffer.byteLength(html, "utf8") / 1024).toFixed(0)}KB`);
console.log(`演示图：${images.length} 张（分层 3 + 组图 3）→ ${documents.length} 个标签页`);
console.log(`script 标签：${(html.match(/<script/g) || []).length} 开 / ${(html.match(/<\/script>/g) || []).length} 闭`);
