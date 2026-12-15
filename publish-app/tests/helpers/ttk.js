const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..', '..');
const FILES = ['shared/types.js', 'client/gameplay/util.js', 'client/gameplay/pathfinding.js', 'client/gameplay/zoneSystem.js', 'client/gameplay/skillSystem.js', 'client/gameplay/aiBot.js', 'client/gameplay/playerControl.js', 'client/gameplay/storyMode.js', 'client/gameplay/battleEngine.js'];

function loadGameplay() {
  const win = {};
  const ctx = vm.createContext({ window: win, console, Math, Date, Set, Float32Array, Int32Array, Uint8Array, self: win });
  FILES.forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }));
  return win.GZ;
}

const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, 'client/data', p), 'utf8'));
const loadData = () => ({ gears: readJson('gears.json'), aliens: readJson('aliens.json'), map: readJson('maps.json'), sfx: readJson('sfx.json') });

/**
 * 量度「玩家 → 標準獵人」TTK（真實秒數，包含 hitstop）。
 * 空曠地圖、無外星人、靶子被動站樁；玩家鎖定準星持續開火，開場放一次 Q（若有）及 W（若為傷害技）。
 */
function measureTTK(loadout, opts) {
  const o = Object.assign({ dist: 200, seed: 1, specials: ['Q', 'W'], maxSec: 12 }, opts);
  const GZ = loadGameplay();
  GZ.AI.updateBot = () => {};
  const data = loadData();
  data.map.obstacles = [];
  data.map.alienCounts = Object.assign({}, data.map.alienCounts, { minor: 0, elite: 0, minorMax: 0, eliteMax: 0 });
  const bus = new GZ.Types.EventBus();
  const m = GZ.Battle.createMatch({
    data,
    bus,
    seed: o.seed,
    botCount: 1,
    player: { name: 'ttk', base: Object.assign({}, GZ.Types.BALANCE.standardHunter), loadout },
    onEnd: () => {},
  });
  m.entities = m.entities.filter((e) => e.type !== 'ALIEN');
  for (let i = 0; i < 60 * 6 && m.introLeft > 0; i++) m.update(1 / 60);
  const p = m.player;
  const t = m.hunters.find((h) => h !== p);
  t.base = Object.assign({}, GZ.Types.BALANCE.standardHunter);
  t.loadout = GZ.Types.defaultLoadout();
  m.recalc(t);
  t.hp = t.maxHp;
  t.liquid = t.liquidMax;
  t.secondWind = true; // TTK 基準不含「底牌」一次性翻盤（另有專項測試）
  const z = m.zone.cur;
  p.x = z.cx;
  p.y = z.cy;
  t.x = p.x + o.dist;
  t.y = p.y;
  m.input.yaw = 0;
  m.input.pitch = -0.02;
  m.update(1 / 60);
  const rdt = 1 / 60;
  let wall = 0;
  m.setFire(true);
  o.specials.forEach((s) => {
    const sk = GZ.Skills.skillFor(m, p, s);
    if (sk && ['x_lock', 'x_spread', 'sword_slash', 'beam', 'z_gravity'].includes(sk.skill.type)) m.cmdSkill(s);
  });
  while (t.alive && wall < o.maxSec) {
    m.realTick(rdt);
    m.update(rdt * m.timeScale());
    m.input.yaw = 0;
    wall += rdt;
    t.x = p.x + o.dist;
    t.y = p.y;
    t.kbx = t.kby = 0;
  }
  return { ttk: t.alive ? Infinity : wall, hits: m.stats.hitsDealt, shots: m.stats.hitsDealt };
}

function avgTTK(loadout, opts, seeds) {
  const ss = seeds || [1, 2, 3, 4, 5, 6];
  const rs = ss.map((seed) => measureTTK(loadout, Object.assign({}, opts, { seed })).ttk);
  return rs.reduce((a, b) => a + b, 0) / rs.length;
}

module.exports = { loadGameplay, loadData, measureTTK, avgTTK };
