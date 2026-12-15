#!/usr/bin/env node
// 為旺角地圖補上可讀掩體（矮牆／路障／的士／巴士站／花槽）。可重複執行：先清除舊的生成物。
// 用法：node tools/gen_cover.js
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, '..', 'client', 'data', 'maps.json');
const map = JSON.parse(fs.readFileSync(file, 'utf8'));

const GEN = new Set(['barrier', 'taxi', 'minibus', 'busPanel', 'bench', 'planter', 'lowwall']);
map.obstacles = map.obstacles.filter((o) => !GEN.has(o.kind));
map.obstacles.forEach((o) => {
  if (o.kind === 'stall') o.low = true;
});

const add = (kind, x, y, w, h, extra) => map.obstacles.push(Object.assign({ x: Math.round(x), y: Math.round(y), w, h, kind }, extra || {}));
const rectsOverlap = (a, b, pad) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
const keepClear = [].concat(map.spawns, [{ x: 1600, y: 1950 }, { x: 1600, y: 1400 }, { x: 380, y: 800 }, { x: 380, y: 640 }, { x: 980, y: 900 }, { x: 1600, y: 1200 }]);

const win = {};
new Function('window', fs.readFileSync(path.join(__dirname, '..', 'client', 'gameplay', 'pathfinding.js'), 'utf8'))(win);
const { buildGrid } = win.GZ.Path;
function reach(obstacles) {
  const g = buildGrid(Object.assign({}, map, { obstacles }), 22);
  const seen = new Uint8Array(g.cols * g.rows);
  const sx = Math.floor(map.spawns[0].x / g.cell);
  const sy = Math.floor(map.spawns[0].y / g.cell);
  const stack = [sy * g.cols + sx];
  seen[stack[0]] = 1;
  let n = 0;
  while (stack.length) {
    const i = stack.pop();
    n++;
    const cx = i % g.cols;
    const cy = (i / g.cols) | 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= g.cols || ny >= g.rows) continue;
        const j = ny * g.cols + nx;
        if (seen[j] || g.blocked[j]) continue;
        if (dx && dy && (g.blocked[cy * g.cols + nx] || g.blocked[ny * g.cols + cx])) continue;
        seen[j] = 1;
        stack.push(j);
      }
  }
  const free = g.blocked.reduce((a, b) => a + (b ? 0 : 1), 0);
  return { reached: n, free };
}
const base = reach(map.obstacles);

const pending = [];
const q = (kind, x, y, w, h, extra) => pending.push(Object.assign({ x: Math.round(x), y: Math.round(y), w, h, kind }, extra || {}));

// 彌敦道（x 1470–1730）：兩側護欄錯位排列，中線留空；路口之間分段、留缺口讓人穿越
const nathan = map.streets.vertical.find((s) => s.c === 1600);
const crossings = map.streets.horizontal.map((s) => [s.c - s.w / 2 - 14, s.c + s.w / 2 + 14]);
let cursor = 20;
const spans = [];
crossings.forEach(([a, b]) => {
  spans.push([cursor, a]);
  cursor = b;
});
spans.push([cursor, map.height - 100]);
spans.forEach(([a, b]) => {
  for (let y = a + 14; y + 110 <= b; y += 250) {
    q('barrier', nathan.c - 80, y, 12, 110, { low: true });
    if (y + 125 + 110 <= b) q('barrier', nathan.c + 68, y + 125, 12, 110, { low: true });
  }
});

// 路邊的士（紅色）與小巴（綠色、較高、實心）
[[1500, 680], [1500, 1100], [1500, 1560], [1688, 690], [1688, 1170], [1688, 1760]].forEach(([x, y]) => q('taxi', x, y, 44, 106, { low: true }));
[[1688, 1580], [1500, 2080]].forEach(([x, y]) => q('minibus', x, y, 46, 128, {}));

// 巴士站：兩塊實心側板＋中間缺口＋長椅（低）
const busStop = (x, y, vertical) => {
  if (vertical) {
    q('busPanel', x, y, 40, 10, {});
    q('busPanel', x, y + 140, 40, 10, {});
    q('bench', x + 8, y + 55, 22, 40, { low: true });
  } else {
    q('busPanel', x, y, 10, 40, {});
    q('busPanel', x + 140, y, 10, 40, {});
    q('bench', x + 55, y + 8, 40, 22, { low: true });
  }
};
busStop(1500, 470, true);
busStop(1690, 1000, true);
busStop(1500, 1730, true);
busStop(1690, 2140, true);
busStop(560, 842, false);
busStop(1860, 842 + 0, false);

// 路口轉角花槽／矮牆：每個路口 2 個對角，形成交叉火力的掩護點
map.streets.vertical.forEach((sv) =>
  map.streets.horizontal.forEach((sh) => {
    if (sv.c === 1600 && sh.c === 1400) return;
    const ox = sv.w / 2 - 34;
    const oy = sh.w / 2 - 34;
    q('planter', sv.c + ox - 18, sh.c - oy - 18, 36, 36, { low: true });
    q('planter', sv.c - ox - 18, sh.c + oy - 18, 36, 36, { low: true });
  })
);

// 旺角道／花園街：街中矮牆（可繞行、可探身）
[[640, 884], [760, 884], [1180, 884], [2010, 884], [2400, 884], [640, 1934], [2400, 1934], [1180, 1934]].forEach(([x, y], i) => q('lowwall', x, y, i % 2 ? 110 : 140, 18, { low: true }));

// 彌敦道路口（1600,1400）：四個矮花槽圍成「拒馬」，留出十字缺口
[[1520, 1330], [1650, 1330], [1520, 1450], [1650, 1450]].forEach(([x, y]) => q('lowwall', x, y, 60, 18, { low: true }));

const BPAD = +(process.env.BPAD || 24);
const placed = [];
const bad = (o) => {
  const hitBuilding = map.obstacles.some((b) => rectsOverlap(o, b, BPAD));
  const hitPlaced = placed.some((b) => rectsOverlap(o, b, 56));
  const hitKeep = keepClear.some((p) => p.x > o.x - 30 && p.x < o.x + o.w + 30 && p.y > o.y - 30 && p.y < o.y + o.h + 30) || (map.alienSpawns || []).some((p) => p.x > o.x - 14 && p.x < o.x + o.w + 14 && p.y > o.y - 14 && p.y < o.y + o.h + 14);
  return hitBuilding || hitPlaced || hitKeep;
};
const order = { busPanel: 0, bench: 0, barrier: 1, taxi: 2, minibus: 2, lowwall: 3, planter: 4 };
pending.sort((a, b) => order[a.kind] - order[b.kind]);
pending.forEach((o) => {
  const slides = o.kind === 'taxi' || o.kind === 'minibus' ? [0, 50, -50, 100, -100, 150, -150, 200, -200] : [0];
  for (const d of slides) {
    const c = Object.assign({}, o, { y: o.y + d });
    if (bad(c)) continue;
    const trial = reach(map.obstacles.concat(placed, [c]));
    const lost = base.free - trial.free;
    if (base.reached - trial.reached > base.free - trial.free) continue;
    void lost;
    placed.push(c);
    return;
  }
  if (process.env.DEBUG) console.log('skip', o.kind, o.x, o.y);
});
placed.forEach((o) => map.obstacles.push(o));
fs.writeFileSync(file, JSON.stringify(map, null, 1) + '\n');
const count = {};
placed.forEach((o) => (count[o.kind] = (count[o.kind] || 0) + 1));
console.log('placed', placed.length, '/', pending.length, count);
