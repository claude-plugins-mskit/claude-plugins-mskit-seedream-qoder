import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";

// Exercise the UI handlers with Konva reporting a transparent, full-canvas top layer.
const source = readFileSync(new URL("./app.js",import.meta.url),"utf8").replaceAll("\r\n","\n");
const handlers = {};
const on = (key, fn) => { handlers[key] = fn; };
const makeNode = i => ({
  on, id: () => "layer-" + i, name: () => "bitmap-layer", visible: () => true,
  x: () => 50, y: () => 50, width: () => 100, height: () => 100,
  position(p) { this.x = () => p.x; this.y = () => p.y; }
});
const lower = makeNode(0), top = makeNode(4);
let point = [0,0], saved, locked = false;
const ctx = {
  stage: {on, getPointerPosition: () => point, scaleX: () => 0.2}, window: {addEventListener:on},
  node:top, l:{index:4}, layerNodes:new Map([[0,lower],[4,top]]), selectedIndex:0,
  toLocal:p=>p, tool:null, layerDrag:null, suppressLayerClick:false, findLayer:()=>({locked}),
  selectLayer:i=>{ctx.selectedIndex=i;}, saveLayerOffset:(...args)=>{saved=args;},
  uiLayer:{batchDraw(){}}, imageLayer:{batchDraw(){}}, setSendStatus(){},
  PAINT_TOOLS:[], standalone:false, cropMode:false, cropDrag:null, vecDrag:null, text:{}, paint:{}, drag:null, drawing:false
};
for (const start of ['stage.on("mousedown touchstart"', 'window.addEventListener("mousemove"', 'window.addEventListener("mouseup"', 'node.on("click tap"']) {
  const i = source.indexOf(start);
  assert.ok(i >= 0);
  const end = source.indexOf(start.startsWith("node") ? "\n      });" : "\n    });",i);
  assert.ok(end > i);
  runInNewContext(source.slice(i,source.indexOf(";",end)+1),ctx);
}
const down = () => handlers["mousedown touchstart"]({target:top,evt:{type:"mousedown"}});
const click = () => handlers["click tap"]({});
down();
point = [40,-15];
handlers.mousemove({});
click();
handlers.mouseup();
click();
assert.deepEqual(saved,[0,40,-15]);
assert.equal(ctx.selectedIndex,0);
assert.equal(top.x(),50);
locked = true;
down(); click();
assert.equal(ctx.layerDrag,null);
assert.equal(ctx.selectedIndex,0);
locked = false;
down(); click(); handlers.mouseup();
assert.equal(ctx.selectedIndex,4);
console.log("Passed: lower-layer drag at 20% zoom, click suppression, lock, normal click");

