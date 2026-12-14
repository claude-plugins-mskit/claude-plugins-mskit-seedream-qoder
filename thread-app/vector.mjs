/**
 * 矢量图层的「元素模型」——纯函数，不碰文件系统，前后端各有一份同构实现。
 *
 * 一个矢量图层 = 一份 SVG + 一个图形模型。模型 JSON 内嵌在
 * `<desc id="mskit-vector">` 里，结构是 `{ v:1, w, h, elements:[…] }`；
 * 每个元素带一个稳定的 `id`（如 `e3`），Agent 与界面都用它定位「要改哪一个图形」。
 *
 * 元素类型与字段（与 app.js 的 drawVectorElement / elementToSvg 一一对应）：
 *   path    { pts:[[x,y]…], stroke, width, alpha }
 *   rect    { x, y, w, h, fill, stroke, sw, alpha }
 *   ellipse { cx, cy, rx, ry, fill, stroke, sw, alpha }
 *   line    { x1, y1, x2, y2, stroke, sw, alpha }
 *   gradient{ kind:"linear"|"radial", x, y, w, h, x1, y1, x2, y2, r, from, to, alpha }
 *   text    { x, y, props:{…}, bbox:{x,y,width,height}?, svg:"<原样标记>" }
 *
 * 位移用 `tx` / `ty`（相对原始位置的平移），序列化时包一层
 * `<g transform="translate(tx ty)">`——这样任何类型（含无法在服务端重排版的中文文字）
 * 都能平移而不需要重新排版。
 */

export const VECTOR_TYPES = ["path", "rect", "ellipse", "line", "gradient", "text"];

const round1 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

export function escapeXmlText(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function unescapeXmlText(text) {
  return String(text).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

/** 从 SVG 文本解析出模型；没有内嵌模型时返回空模型（调用方决定是否可编辑）。 */
export function parseVectorModel(svgText, fallbackW = 512, fallbackH = 512) {
  const model = { v: 1, w: Math.max(1, Math.round(fallbackW || 512)), h: Math.max(1, Math.round(fallbackH || 512)), elements: [], embedded: false };
  const svg = String(svgText || "");
  const head = /<svg[^>]*>/i.exec(svg);
  if (head) {
    const w = /\bwidth\s*=\s*"([\d.]+)"/i.exec(head[0]);
    const h = /\bheight\s*=\s*"([\d.]+)"/i.exec(head[0]);
    if (w) model.w = Math.max(1, Math.round(Number(w[1])));
    if (h) model.h = Math.max(1, Math.round(Number(h[1])));
  }
  const desc = /<desc[^>]*id="mskit-vector"[^>]*>([\s\S]*?)<\/desc>/i.exec(svg);
  if (desc) {
    try {
      const json = JSON.parse(unescapeXmlText(desc[1]));
      if (Array.isArray(json?.elements)) model.elements = json.elements;
      if (Number(json?.w) > 0) model.w = Math.round(Number(json.w));
      if (Number(json?.h) > 0) model.h = Math.round(Number(json.h));
      model.embedded = true;
    } catch { /* 只有画面没有模型：当空层处理，别把整层弄丢 */ }
  }
  return normalizeModel(model);
}

/**
 * 补齐 id 与默认值。缺 id 的元素按出现顺序分配最小的空闲 `e<k>`，
 * 所以同一份模型每次规范化结果一致（前后端、多次调用之间都稳定）。
 */
export function normalizeModel(model) {
  const out = {
    v: 1,
    w: Math.max(1, Math.round(num(model?.w, 512))),
    h: Math.max(1, Math.round(num(model?.h, 512))),
    elements: Array.isArray(model?.elements) ? model.elements.filter((e) => e && VECTOR_TYPES.includes(e.t)) : [],
    // 是否内嵌过模型：规范化不改这个事实，否则元素级编辑会误判成「外部 SVG」
    embedded: model?.embedded === true,
  };
  const used = new Set(out.elements.map((e) => e.id).filter(Boolean));
  let next = 0;
  for (const el of out.elements) {
    if (!el.id) {
      while (used.has(`e${next}`)) next++;
      el.id = `e${next}`;
      used.add(el.id);
      next++;
    }
    if (el.tx === undefined) el.tx = 0;
    if (el.ty === undefined) el.ty = 0;
  }
  return out;
}

export function nextElementId(model) {
  const used = new Set((model?.elements || []).map((e) => e.id));
  let i = 0;
  while (used.has(`e${i}`)) i++;
  return `e${i}`;
}

export function findElement(model, elementId) {
  const id = String(elementId || "");
  return (model?.elements || []).find((e) => e.id === id) || null;
}

export function elementIndex(model, elementId) {
  const id = String(elementId || "");
  return (model?.elements || []).findIndex((e) => e.id === id);
}

/** 元素包围盒（含 tx/ty 位移），取不到时返回 null。 */
export function elementBBox(el) {
  if (!el) return null;
  const dx = num(el.tx), dy = num(el.ty);
  let box = null;
  if (el.t === "path") {
    const pts = Array.isArray(el.pts) ? el.pts : [];
    if (!pts.length) return null;
    const xs = pts.map((p) => num(p[0])), ys = pts.map((p) => num(p[1]));
    const half = Math.max(0.5, num(el.width, 2)) / 2;
    box = { x: Math.min(...xs) - half, y: Math.min(...ys) - half, width: Math.max(...xs) - Math.min(...xs) + half * 2, height: Math.max(...ys) - Math.min(...ys) + half * 2 };
  } else if (el.t === "rect" || el.t === "gradient") {
    box = { x: num(el.x), y: num(el.y), width: Math.max(0.5, num(el.w)), height: Math.max(0.5, num(el.h)) };
  } else if (el.t === "ellipse") {
    box = { x: num(el.cx) - num(el.rx), y: num(el.cy) - num(el.ry), width: Math.max(0.5, num(el.rx) * 2), height: Math.max(0.5, num(el.ry) * 2) };
  } else if (el.t === "line") {
    const x1 = num(el.x1), y1 = num(el.y1), x2 = num(el.x2), y2 = num(el.y2), half = Math.max(0.5, num(el.sw, 2)) / 2;
    box = { x: Math.min(x1, x2) - half, y: Math.min(y1, y2) - half, width: Math.abs(x2 - x1) + half * 2, height: Math.abs(y2 - y1) + half * 2 };
  } else if (el.t === "text") {
    const b = el.bbox;
    if (!b) return null;
    box = { x: num(b.x), y: num(b.y), width: Math.max(1, num(b.width)), height: Math.max(1, num(b.height)) };
  }
  if (!box) return null;
  return { x: round1(box.x + dx), y: round1(box.y + dy), width: round1(box.width), height: round1(box.height) };
}

/** 一句话描述，给 Agent 看（不知道元素长什么样时靠它决定改哪个）。 */
export function describeElement(el, index) {
  const bbox = elementBBox(el);
  const base = {
    elementId: el.id,
    elementIndex: index,
    type: el.t,
    bbox,
    moved: num(el.tx) || num(el.ty) ? { dx: round1(num(el.tx)), dy: round1(num(el.ty)) } : null,
  };
  if (el.t === "text") {
    const p = el.props || {};
    return {
      ...base,
      text: String(p.text ?? p.value ?? "").slice(0, 80) || null,
      color: p.color || null,
      fontSize: num(p.fontSize) || null,
      fontFamily: p.fontFamily || null,
    };
  }
  if (el.t === "path") return { ...base, stroke: el.stroke || null, strokeWidth: num(el.width, 2), pointCount: (el.pts || []).length };
  if (el.t === "gradient") return { ...base, kind: el.kind || "linear", from: el.from || null, to: el.to || null };
  return { ...base, fill: el.fill || null, stroke: el.stroke || null, strokeWidth: el.t === "line" ? num(el.sw, 2) : (el.sw ? num(el.sw) : null) };
}

const OP = (el) => (Number.isFinite(el.alpha) && el.alpha < 1 ? ` opacity="${round1(el.alpha)}"` : "");

/** 单个元素 → SVG 标记。文字用保存时的原样快照（服务端没有排版能力，不能重算）。 */
export function elementSvg(el) {
  const inner = elementInner(el);
  if (!inner) return "";
  const dx = num(el.tx), dy = num(el.ty);
  return dx || dy ? `<g transform="translate(${round1(dx)} ${round1(dy)})">${inner}</g>` : inner;
}

function elementInner(el) {
  const op = OP(el);
  if (el.t === "path") {
    const pts = Array.isArray(el.pts) ? el.pts : [];
    if (!pts.length) return "";
    const d = pts.map((p, i) => `${i ? "L" : "M"}${round1(p[0])} ${round1(p[1])}`).join(" ");
    return `<path d="${d}" fill="none" stroke="${el.stroke || "#000000"}" stroke-width="${round1(num(el.width, 2))}" stroke-linecap="round" stroke-linejoin="round"${op}/>`;
  }
  if (el.t === "rect") {
    return `<rect x="${round1(el.x)}" y="${round1(el.y)}" width="${round1(Math.max(0.5, num(el.w)))}" height="${round1(Math.max(0.5, num(el.h)))}"`
      + ` fill="${el.fill || "none"}"${el.stroke ? ` stroke="${el.stroke}" stroke-width="${round1(num(el.sw))}"` : ""}${op}/>`;
  }
  if (el.t === "ellipse") {
    return `<ellipse cx="${round1(el.cx)}" cy="${round1(el.cy)}" rx="${round1(Math.max(0.5, num(el.rx)))}" ry="${round1(Math.max(0.5, num(el.ry)))}"`
      + ` fill="${el.fill || "none"}"${el.stroke ? ` stroke="${el.stroke}" stroke-width="${round1(num(el.sw))}"` : ""}${op}/>`;
  }
  if (el.t === "line") {
    return `<line x1="${round1(el.x1)}" y1="${round1(el.y1)}" x2="${round1(el.x2)}" y2="${round1(el.y2)}"`
      + ` stroke="${el.stroke || "#000000"}" stroke-width="${round1(num(el.sw, 2))}" stroke-linecap="round"${op}/>`;
  }
  if (el.t === "gradient") {
    const id = `grad-${el.id || "x"}`;
    const stops = `<stop offset="0" stop-color="${el.from || "#ffffff"}"/><stop offset="1" stop-color="${el.to || "#000000"}"/>`;
    const paint = el.kind === "radial"
      ? `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${round1(el.x1)}" cy="${round1(el.y1)}" r="${round1(Math.max(1, num(el.r, 1)))}">${stops}</radialGradient>`
      : `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${round1(el.x1)}" y1="${round1(el.y1)}" x2="${round1(el.x2)}" y2="${round1(el.y2)}">${stops}</linearGradient>`;
    return `<defs>${paint}</defs><rect x="${round1(el.x)}" y="${round1(el.y)}" width="${round1(Math.max(0.5, num(el.w)))}" height="${round1(Math.max(0.5, num(el.h)))}" fill="url(#${id})"${op}/>`;
  }
  if (el.t === "text") {
    // 文字：原样快照。没有快照说明是旧模型或外部 SVG，返回空（调用方会拦下来，避免丢字）。
    return typeof el.svg === "string" && el.svg.trim() ? el.svg : "";
  }
  return "";
}

/** 模型 → SVG（落盘内容）。desc 里存整份模型，供下次继续矢量编辑。 */
export function vectorSvgText(model) {
  const m = normalizeModel(model);
  const w = Math.max(1, Math.round(m.w));
  const h = Math.max(1, Math.round(m.h));
  const body = m.elements.map(elementSvg).filter(Boolean).join("");
  const json = JSON.stringify({ v: 1, w, h, elements: m.elements });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`
    + `<desc id="mskit-vector">${escapeXmlText(json)}</desc>${body}</svg>`;
}

/** 用模型自身的元素拼一遍，看会不会丢内容：文字元素必须有快照。 */
export function missingSnapshots(model) {
  return (model?.elements || []).filter((el) => el.t === "text" && !(typeof el.svg === "string" && el.svg.trim())).map((el) => el.id);
}

// ---- 元素级变更（供 MCP 工具调用；都直接改传入的 model） ----

const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|none|transparent|[a-zA-Z]{3,20})$/;
function ensureColor(value, field) {
  const v = String(value).trim();
  if (!COLOR_RE.test(v)) throw new Error(`${field} 不是合法颜色：${value}`);
  return v;
}

/** 支持的补丁字段（按类型），未知字段直接报错，避免「以为改了其实没改」。 */
const PATCH_FIELDS = {
  rect: ["x", "y", "width", "height", "fill", "stroke", "strokeWidth", "opacity"],
  ellipse: ["cx", "cy", "rx", "ry", "fill", "stroke", "strokeWidth", "opacity"],
  line: ["x1", "y1", "x2", "y2", "stroke", "strokeWidth", "opacity"],
  path: ["stroke", "strokeWidth", "opacity", "points"],
  gradient: ["x", "y", "width", "height", "x1", "y1", "x2", "y2", "r", "from", "to", "kind", "opacity"],
  text: ["fill", "stroke", "strokeWidth", "opacity"],
};

export function updateElement(el, patch) {
  const fields = PATCH_FIELDS[el.t] || [];
  const given = Object.keys(patch || {}).filter((k) => patch[k] !== undefined && patch[k] !== null);
  if (!given.length) throw new Error("patch 至少要给一个字段");
  const unknown = given.filter((k) => !fields.includes(k));
  if (unknown.length) {
    throw new Error(`元素 ${el.id}（${el.t}）不支持改 ${unknown.join(", ")}；可改字段：${fields.join(", ")}`);
  }
  const before = structuredCloneish(el);
  for (const key of given) {
    const v = patch[key];
    if (key === "fill" || key === "stroke" || key === "from" || key === "to") {
      const color = ensureColor(v, key);
      if (key === "fill") el.fill = color;
      else if (key === "stroke") el.stroke = color;
      else if (key === "from") el.from = color;
      else el.to = color;
    } else if (key === "opacity") {
      const n = Number(v);
      if (!(n >= 0 && n <= 1)) throw new Error("opacity 必须在 0~1");
      el.alpha = n;
    } else if (key === "strokeWidth") {
      const n = Number(v);
      if (!(n >= 0 && n <= 1000)) throw new Error("strokeWidth 必须在 0~1000");
      if (el.t === "path") el.width = n; else el.sw = n;
    } else if (key === "points") {
      if (!Array.isArray(v) || v.length < 2) throw new Error("points 至少两个点");
      el.pts = v.map((p) => [Number(p[0]) || 0, Number(p[1]) || 0]);
    } else if (key === "width" || key === "height") {
      const n = Number(v);
      if (!(n > 0)) throw new Error(`${key} 必须大于 0`);
      if (key === "width") { if (el.t === "path") el.width = n; else el.w = n; } else el.h = n;
    } else if (key === "kind") {
      if (v !== "linear" && v !== "radial") throw new Error('kind 只能是 "linear" 或 "radial"');
      el.kind = v;
    } else {
      el[key] = Number(v);
    }
  }
  if (el.t === "text") el.svg = patchTextMarkup(el.svg, patch);
  return { element: el, before };
}

function structuredCloneish(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * 文字元素没有排版能力，只能改「不影响字宽」的属性：直接改快照里的属性值。
 * 改字号 / 字体 / 文案会改变排版，要回界面用文字工具改。
 */
function patchTextMarkup(svg, patch) {
  let out = String(svg || "");
  const setAttr = (markup, attr, value) => {
    const re = new RegExp(`(<text\\b[^>]*?)\\s${attr}="[^"]*"`, "gi");
    if (re.test(markup)) return markup.replace(re, `$1 ${attr}="${value}"`);
    return markup.replace(/<text\b/gi, (m) => `${m} ${attr}="${value}"`);
  };
  if (patch.fill !== undefined && patch.fill !== null) out = setAttr(out, "fill", ensureColor(patch.fill, "fill"));
  if (patch.stroke !== undefined && patch.stroke !== null) out = setAttr(out, "stroke", ensureColor(patch.stroke, "stroke"));
  if (patch.strokeWidth !== undefined && patch.strokeWidth !== null) {
    out = setAttr(out, "stroke-width", String(Number(patch.strokeWidth)));
    out = setAttr(out, "stroke-linejoin", "round");
    out = setAttr(out, "paint-order", "stroke");
  }
  if (patch.opacity !== undefined && patch.opacity !== null) {
    const v = Number(patch.opacity);
    if (!(v >= 0 && v <= 1)) throw new Error("opacity 必须在 0~1");
    out = /^<g\b[^>]*\bopacity="[^"]*"/i.test(out)
      ? out.replace(/^(<g\b[^>]*?)\sopacity="[^"]*"/i, `$1 opacity="${v}"`)
      : `<g opacity="${v}">${out}</g>`;
  }
  return out;
}

export function moveElement(el, dx, dy) {
  const x = Number(dx) || 0, y = Number(dy) || 0;
  if (!x && !y) throw new Error("dx / dy 不能都为 0");
  el.tx = round1(num(el.tx) + x);
  el.ty = round1(num(el.ty) + y);
  return el;
}

export function removeElement(model, elementId) {
  const i = elementIndex(model, elementId);
  if (i < 0) throw new Error(`没有元素 ${elementId}`);
  const [removed] = model.elements.splice(i, 1);
  return removed;
}

/** 新增元素：只接受几何类（文字要排版，回界面用文字工具）。 */
export function makeElement(spec, model) {
  const t = String(spec?.type || spec?.t || "");
  if (!["rect", "ellipse", "line", "path", "gradient"].includes(t)) {
    throw new Error(`add 只支持 rect / ellipse / line / path / gradient${t === "text" ? "（文字请用界面文字工具 T 排版后落笔）" : ""}`);
  }
  const el = { t, id: nextElementId(model), tx: 0, ty: 0 };
  const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
  if (t === "rect" || t === "gradient") {
    el.x = n(spec.x); el.y = n(spec.y);
    el.w = Math.max(0.5, n(spec.width, 100)); el.h = Math.max(0.5, n(spec.height, 100));
    if (t === "rect") {
      el.fill = ensureColor(spec.fill ?? "#4C8DFF", "fill");
      if (spec.stroke) { el.stroke = ensureColor(spec.stroke, "stroke"); el.sw = Math.max(0, n(spec.strokeWidth, 2)); }
    } else {
      el.kind = spec.kind === "radial" ? "radial" : "linear";
      el.from = ensureColor(spec.from ?? spec.fill ?? "#4C8DFF", "from");
      el.to = ensureColor(spec.to ?? spec.stroke ?? "#000000", "to");
      el.x1 = n(spec.x1, el.x); el.y1 = n(spec.y1, el.y);
      el.x2 = n(spec.x2, el.x + el.w); el.y2 = n(spec.y2, el.y + el.h);
      el.r = Math.max(1, n(spec.r, Math.max(el.w, el.h) / 2));
    }
  } else if (t === "ellipse") {
    el.cx = n(spec.cx); el.cy = n(spec.cy);
    el.rx = Math.max(0.5, n(spec.rx, 50)); el.ry = Math.max(0.5, n(spec.ry, 50));
    el.fill = ensureColor(spec.fill ?? "#4C8DFF", "fill");
    if (spec.stroke) { el.stroke = ensureColor(spec.stroke, "stroke"); el.sw = Math.max(0, n(spec.strokeWidth, 2)); }
  } else if (t === "line") {
    el.x1 = n(spec.x1); el.y1 = n(spec.y1);
    el.x2 = n(spec.x2, el.x1 + 100); el.y2 = n(spec.y2, el.y1);
    el.stroke = ensureColor(spec.stroke ?? spec.fill ?? "#111111", "stroke");
    el.sw = Math.max(0.5, n(spec.strokeWidth, 2));
  } else if (t === "path") {
    const pts = Array.isArray(spec.points) ? spec.points : [];
    if (pts.length < 2) throw new Error("path 需要 points:[[x,y],…]，至少两个点");
    el.pts = pts.map((p) => [n(p[0]), n(p[1])]);
    el.stroke = ensureColor(spec.stroke ?? spec.fill ?? "#111111", "stroke");
    el.width = Math.max(0.5, n(spec.strokeWidth, 2));
  }
  if (spec.opacity !== undefined && spec.opacity !== null) {
    const o = Number(spec.opacity);
    if (!(o >= 0 && o <= 1)) throw new Error("opacity 必须在 0~1");
    el.alpha = o;
  }
  model.elements.push(el);
  return el;
}
