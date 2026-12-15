const test = require('node:test');
const assert = require('node:assert');
const { loadGameplay, loadData } = require('./helpers/ttk.js');

const GZ = loadGameplay();
const map = loadData().map;
const lows = map.obstacles.filter((o) => o.low);
const solid = map.obstacles.filter((o) => !o.low);

test('矮掩體：近處探身可越過射擊，遠處會被擋', () => {
  assert.ok(lows.length > 0, '地圖需要矮掩體');
  const o = lows[0];
  const cx = o.x + o.w / 2;
  const cy = o.y + o.h / 2;
  assert.strictEqual(GZ.Util.blocksShot(o, cx, cy), false, '貼住矮牆時唔擋');
  assert.strictEqual(GZ.Util.blocksShot(o, cx, cy + o.h / 2 + GZ.Util.LEAN * 0.5), false);
  assert.strictEqual(GZ.Util.blocksShot(o, cx, cy + o.h / 2 + GZ.Util.LEAN * 3), true, '遠處被擋');
  const high = { x: 0, y: 0, w: 40, h: 40 };
  assert.strictEqual(GZ.Util.blocksShot(high, 20, 20), true, '實心障礙永遠擋');
});

test('矮掩體有缺口：同一排矮掩體之間存在可通行空隙', () => {
  const grid = GZ.Path.buildGrid(map, 12);
  let gaps = 0;
  lows.forEach((a) => {
    lows.forEach((b) => {
      if (a === b) return;
      const gx = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
      const gy = Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
      if ((gx > 20 && gx < 140 && gy < 0) || (gy > 20 && gy < 140 && gx < 0)) gaps++;
    });
  });
  assert.ok(gaps > 0, '至少有一組矮掩體之間留有開口');
  assert.ok(grid.cols > 0);
});

test('出生點同星人出生點唔喺障礙物內', () => {
  const inside = (p, o) => p.x > o.x && p.x < o.x + o.w && p.y > o.y && p.y < o.y + o.h;
  [...map.spawns, ...map.alienSpawns].forEach((p) => {
    const hit = map.obstacles.find((o) => inside(p, o));
    assert.ok(!hit, `(${p.x},${p.y}) 卡喺障礙物內：${hit && hit.kind}`);
  });
});

test('地圖連通：所有出生點同第一個出生點之間有路徑', () => {
  const grid = GZ.Path.buildGrid(map, 12);
  const a = map.spawns[0];
  [...map.spawns.slice(1), ...map.alienSpawns].forEach((p) => {
    const path = GZ.Path.findPath(grid, a.x, a.y, p.x, p.y);
    assert.ok(path && path.length > 0, `(${a.x},${a.y}) → (${p.x},${p.y}) 無路徑`);
  });
});

test('實心障礙不會封死彌敦道主幹（橫向貫穿）', () => {
  const grid = GZ.Path.buildGrid(map, 12);
  const road = map.streets.horizontal[0];
  const y = road.c;
  const path = GZ.Path.findPath(grid, 60, y, map.width - 60, y);
  assert.ok(path && path.length > 0, '主幹道可橫向貫穿');
  assert.ok(solid.length > 0);
});
