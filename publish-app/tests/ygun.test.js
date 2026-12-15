const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
function loadGameplay() {
  const win = {};
  const ctx = vm.createContext({ window: win, console, Math, Date, Set, Float32Array, Int32Array, Uint8Array, self: win });
  const files = [
    'shared/types.js',
    'client/gameplay/util.js',
    'client/gameplay/pathfinding.js',
    'client/gameplay/zoneSystem.js',
    'client/gameplay/skillSystem.js',
    'client/gameplay/aiBot.js',
    'client/gameplay/playerControl.js',
    'client/gameplay/storyMode.js',
    'client/gameplay/battleEngine.js',
  ];
  files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }));
  return win.GZ;
}
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, 'client/data', p), 'utf8'));
const data = { gears: readJson('gears.json'), aliens: readJson('aliens.json'), map: readJson('maps.json'), sfx: readJson('sfx.json') };

function newMatch(GZ, seed) {
  const bus = new GZ.Types.EventBus();
  const hits = [];
  bus.on(GZ.Types.BUS.BATTLE_HIT, (h) => hits.push(h));
  const m = GZ.Battle.createMatch({
    data,
    bus,
    seed,
    botCount: 0,
    player: {
      name: '測試',
      base: { maxHp: 120, suitLiquidMax: 100, attack: 18, defense: 8, moveSpeed: 220 },
      loadout: { suitId: 'gantz_suit', primaryWeaponId: 'x_gun', secondaryWeaponId: 'y_gun', vehicleId: null },
    },
    onEnd: () => {},
  });
  return { m, hits };
}

function settleIntro(m) {
  for (let i = 0; i < 60 * 6 && m.introLeft > 0; i++) m.update(1 / 60);
}

function nearestAlien(m, p) {
  let best = null;
  let bd = Infinity;
  for (const e of m.entities) {
    if (!e.alive || e.type !== 'ALIEN') continue;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < bd) {
      bd = d;
      best = e;
    }
  }
  return best;
}

test('gears.json Y 槍為 y_capture 持續瞄準規格', () => {
  const y = data.gears.find((g) => g.id === 'y_gun');
  assert.ok(y);
  assert.strictEqual(y.skill.type, 'y_capture');
  assert.ok(y.skill.duration >= 2000 && y.skill.duration <= 3000);
  assert.ok(y.skill.aimCone > 0);
});

test('POINTS／computePoints 捕捉與擊殺分欄', () => {
  const GZ = loadGameplay();
  const P = GZ.Types.POINTS;
  assert.ok(P.captureAlien > 0 && P.captureElite > 0 && P.captureHunter > 0);
  const killsOnly = GZ.Types.computePoints({ alien: 2, elite: 0, hunter: 0 }, 5, false);
  const withCap = GZ.Types.computePoints({ alien: 2, elite: 0, hunter: 0 }, 5, false, { alien: 1, elite: 0, hunter: 0 });
  assert.strictEqual(killsOnly, 2 * P.alien);
  assert.strictEqual(withCap, 2 * P.alien + P.captureAlien);
});

test('Y 槍鎖定後持續瞄準完成＝捕捉（非擊殺）', () => {
  const GZ = loadGameplay();
  const { m, hits } = newMatch(GZ, 42);
  settleIntro(m);
  const p = m.player;
  const alien = nearestAlien(m, p) || m.spawnAlien('minor');
  assert.ok(alien && alien.alive);
  // 貼近並對準；定身＋凍結 AI think，避免目標走位令瞄準失敗
  alien.x = p.x + 80;
  alien.y = p.y;
  alien.path = [];
  alien.target = null;
  alien.st.rootUntil = m.t + 30;
  alien.st.stunUntil = m.t + 30;
  if (alien.ai) {
    alien.ai.nextThink = m.t + 99;
    alien.ai.spec = null;
  }
  m.input.yaw = 0;
  m.input.pitch = 0;
  m.aim.yaw = 0;
  m.aim.ent = alien;
  const ok = GZ.Skills.cast(m, p, 'W', { ent: alien, x: alien.x, y: alien.y, yaw: 0 });
  assert.ok(ok, '應成功鎖定捕捉');
  assert.ok(p.capture, '應進入捕捉通道');
  assert.strictEqual(p.kills.alien, 0);
  // 持續瞄準 2.6 秒（每幀重鎖 yaw／位置，模擬玩家跟瞄）
  for (let i = 0; i < 60 * 3; i++) {
    alien.x = p.x + 80;
    alien.y = p.y;
    alien.path = [];
    alien.st.rootUntil = Math.max(alien.st.rootUntil, m.t + 1);
    m.input.yaw = 0;
    m.aim.yaw = 0;
    m.aim.ent = alien;
    p.facing = 0;
    m.update(1 / 60);
    if (!alien.alive) break;
  }
  assert.ok(!alien.alive, '目標應被送走');
  assert.ok(!p.capture);
  assert.strictEqual(p.kills.alien, 0, '捕捉不計擊殺');
  assert.strictEqual(p.captures.alien, 1, '捕捉計入 captures');
  assert.strictEqual(p.earnedPoints, GZ.Types.POINTS.captureAlien);
  assert.ok(hits.some((h) => h.kind === 'capture' && h.byPlayer));
  assert.ok(!hits.some((h) => h.kind === 'kill'));
});

test('Y 槍失去瞄準會中斷捕捉', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 43);
  settleIntro(m);
  const p = m.player;
  const alien = nearestAlien(m, p) || m.spawnAlien('minor');
  alien.x = p.x + 80;
  alien.y = p.y;
  m.aim.yaw = 0;
  m.aim.ent = alien;
  assert.ok(GZ.Skills.cast(m, p, 'W', { ent: alien, x: alien.x, y: alien.y, yaw: 0 }));
  assert.ok(p.capture);
  // 轉頭超過 aimCone
  for (let i = 0; i < 20; i++) {
    m.aim.yaw = Math.PI;
    m.update(1 / 60);
  }
  assert.ok(!p.capture, '應中斷');
  assert.ok(alien.alive, '目標仍存活');
  assert.strictEqual(p.captures.alien, 0);
});

test('結算 snapshot 含 captures 且與 kills 分開', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 44);
  settleIntro(m);
  const p = m.player;
  p.kills.alien = 2;
  p.captures.alien = 3;
  p.earnedPoints = GZ.Types.computePoints(p.kills, 4, false, p.captures);
  const snap = m.snapshot();
  assert.strictEqual(snap.player.kills.alien, 2);
  assert.strictEqual(snap.player.captures.alien, 3);
  m.finish('timeout');
  assert.strictEqual(m.result.kills.alien, 2);
  assert.strictEqual(m.result.captures.alien, 3);
  assert.strictEqual(
    m.result.earnedPoints,
    GZ.Types.computePoints(m.result.kills, m.result.placement, m.result.died, m.result.captures)
  );
});
