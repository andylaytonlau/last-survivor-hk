const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
function loadGameplay() {
  const win = {};
  const ctx = vm.createContext({ window: win, console, Math, Date, Set, Float32Array, Int32Array, Uint8Array, self: win });
  const files = ['shared/types.js', 'client/gameplay/util.js', 'client/gameplay/pathfinding.js', 'client/gameplay/zoneSystem.js', 'client/gameplay/skillSystem.js', 'client/gameplay/aiBot.js', 'client/gameplay/playerControl.js', 'client/gameplay/storyMode.js', 'client/gameplay/battleEngine.js'];
  files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }));
  return win.GZ;
}
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, 'client/data', p), 'utf8'));
const data = { gears: readJson('gears.json'), aliens: readJson('aliens.json'), map: readJson('maps.json'), sfx: readJson('sfx.json') };

function newMatch(GZ, loadout, seed) {
  const bus = new GZ.Types.EventBus();
  let result = null;
  const m = GZ.Battle.createMatch({
    data,
    bus,
    seed,
    player: { name: '測試', base: { maxHp: 120, suitLiquidMax: 100, attack: 18, defense: 8, moveSpeed: 220 }, loadout },
    onEnd: (r) => (result = r),
  });
  return { m, getResult: () => result };
}

test('整局模擬（玩家待機）可跑完並產生結算', () => {
  const GZ = loadGameplay();
  const { m, getResult } = newMatch(GZ, GZ.Types.defaultLoadout(), 7);
  for (let i = 0; i < 60 * 600 && !m.over; i++) m.update(1 / 60);
  assert.ok(m.over, 'match should end');
  const r = getResult();
  assert.ok(r.placement >= 1 && r.placement <= 12);
  assert.strictEqual(r.totalHunters, 12);
});

test('所有裝備組合皆可施放技能而不崩潰', () => {
  const GZ = loadGameplay();
  const loadouts = [
    { suitId: 'gantz_suit', primaryWeaponId: 'x_shotgun', secondaryWeaponId: 'gantz_sword', vehicleId: 'gantz_bike' },
    { suitId: 'hard_suit', primaryWeaponId: 'z_gun', secondaryWeaponId: null, vehicleId: 'gantz_mech' },
    { suitId: 'gantz_suit', primaryWeaponId: 'gantz_sword', secondaryWeaponId: 'y_gun', vehicleId: 'flying_bike' },
  ];
  loadouts.forEach((lo, i) => {
    const { m } = newMatch(GZ, lo, 100 + i);
    for (let k = 0; k < 200; k++) m.update(1 / 60);
    const p = m.player;
    for (let k = 0; k < 60 * 120 && !m.over; k++) {
      if (k % 20 === 0) ['Q', 'W', 'E', 'R'].forEach((s) => GZ.Skills.cast(m, p, s, { x: p.x + 100, y: p.y }));
      if (k % 90 === 0 && p.alive) m.goTo(p, p.x + (Math.random() - 0.5) * 400, p.y + (Math.random() - 0.5) * 400);
      m.update(1 / 60);
    }
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.hp));
  });
});

test('縮圈半徑隨時間單調縮小', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, GZ.Types.defaultLoadout(), 3);
  let prev = Infinity;
  for (let t = 0; t <= 480; t += 5) {
    const c = GZ.Zone.currentCircle(m.zone, t).c;
    assert.ok(c.r <= prev + 1e-6);
    prev = c.r;
  }
});

function settleIntro(m) {
  for (let i = 0; i < 60 * 6 && m.introLeft > 0; i++) m.update(1 / 60);
}

test('第三人稱：WASD 依鏡頭 yaw 位移（前進與側移）', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, GZ.Types.defaultLoadout(), 11);
  settleIntro(m);
  const p = m.player;
  m.setLook(-m.input.yaw + 0, 0);
  const fx = Math.cos(m.input.yaw);
  const fy = Math.sin(m.input.yaw);
  const x0 = p.x;
  const y0 = p.y;
  m.setMove(1, 0);
  for (let i = 0; i < 30; i++) m.update(1 / 60);
  const fwd = (p.x - x0) * fx + (p.y - y0) * fy;
  assert.ok(fwd > 40, 'forward should advance along yaw, got ' + fwd);
  const x1 = p.x;
  const y1 = p.y;
  m.setMove(0, 1);
  for (let i = 0; i < 30; i++) m.update(1 / 60);
  const side = (p.x - x1) * -fy + (p.y - y1) * fx;
  assert.ok(side > 30, 'right strafe should move to camera-right, got ' + side);
});

test('第三人稱：準星瞄準實體並由左鍵自動連射命中', () => {
  const GZ = loadGameplay();
  const lo = Object.assign(GZ.Types.defaultLoadout(), { primaryWeaponId: 'z_gun' });
  const { m } = newMatch(GZ, lo, 21);
  settleIntro(m);
  const p = m.player;
  const alien = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  alien.x = p.x + 260;
  alien.y = p.y;
  alien.hp = alien.maxHp = 9999;
  m.input.yaw = 0;
  m.update(1 / 60);
  assert.strictEqual(m.aim.ent, alien, 'crosshair should lock entity ahead');
  const hp0 = alien.hp;
  m.setFire(true);
  for (let i = 0; i < 120; i++) m.update(1 / 60);
  assert.ok(alien.hp < hp0, 'holding fire should damage the targeted entity');
});

test('第三人稱：閃避給予無敵幀並有冷卻、位移固定距離', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, GZ.Types.defaultLoadout(), 31);
  settleIntro(m);
  const p = m.player;
  m.setMove(1, 0);
  const x0 = p.x;
  const y0 = p.y;
  m.cmdDodge();
  m.update(1 / 60);
  assert.ok(p.iframeUntil > m.t, 'i-frames active after dodge');
  const hp = p.hp;
  m.hurt(p, 50, null, {});
  assert.strictEqual(p.hp, hp, 'no damage during i-frames');
  for (let i = 0; i < 20; i++) m.update(1 / 60);
  assert.ok(Math.hypot(p.x - x0, p.y - y0) > 100, 'dodge covers distance');
  const ready = m.control.dodgeReadyAt;
  m.cmdDodge();
  m.update(1 / 60);
  assert.strictEqual(m.control.dodgeReadyAt, ready, 'dodge on cooldown cannot retrigger');
  assert.ok(m.snapshot().dodge.rem > 0);
});

test('外星人近戰攻擊前有前搖預警', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, GZ.Types.defaultLoadout(), 41);
  settleIntro(m);
  const p = m.player;
  const a = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  a.x = p.x + 30;
  a.y = p.y;
  a.ai.atkAt = 0;
  a.ai.target = p;
  a.target = p;
  let sawWindup = false;
  let hit = false;
  const hp0 = p.hp;
  for (let i = 0; i < 90 && !hit; i++) {
    m.update(1 / 60);
    if (a.ai.windup) sawWindup = true;
    if (p.hp < hp0) hit = true;
    a.x = p.x + 30;
    a.y = p.y;
  }
  assert.ok(sawWindup, 'melee should telegraph before damage');
});

test('快照包含第三人稱 HUD 欄位', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, GZ.Types.defaultLoadout(), 51);
  settleIntro(m);
  const s = m.snapshot();
  ['yaw', 'pitch', 'ads', 'combo', 'dodge', 'threats', 'radar'].forEach((k) => assert.ok(k in s, k));
  assert.ok(Number.isFinite(s.radar.yaw));
});

test('跳躍：拋物線落地、不可二段跳、不影響縮圈與閃避', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, GZ.Types.defaultLoadout(), 61);
  settleIntro(m);
  const p = m.player;
  assert.strictEqual(p.z, 0);
  m.cmdJump();
  m.update(1 / 60);
  assert.ok(p.z > 0, 'leaves ground');
  let peak = 0;
  let air = 0;
  for (let i = 0; i < 120 && p.z > 0; i++) {
    m.update(1 / 60);
    peak = Math.max(peak, p.z);
    air++;
    if (i === 5) {
      const vz = p.vz;
      m.cmdJump();
      m.update(1 / 60);
      assert.ok(p.vz < vz, 'no double jump in air');
    }
  }
  assert.strictEqual(p.z, 0, 'lands');
  assert.ok(peak > 0.8 && peak < 2, 'sensible peak height ' + peak);
  assert.ok(air / 60 > 0.4 && air / 60 < 1.0, 'sensible air time');
  assert.ok(m.snapshot().jump && m.snapshot().jump.air === false);
  m.cmdJump();
  m.update(1 / 60);
  m.cmdDodge();
  m.update(1 / 60);
  assert.ok(p.iframeUntil > m.t, 'dodge works mid-jump');
});

test('跳躍期間縮圈照常推進', () => {
  const GZ = loadGameplay();
  GZ.AI.updateBot = () => {};
  const { m } = newMatch(GZ, GZ.Types.defaultLoadout(), 62);
  m.entities = m.entities.filter((e) => e.type !== 'ALIEN');
  settleIntro(m);
  const r0 = m.zone.cur.r;
  let jumps = 0;
  for (let i = 0; i < 60 * 140 && !m.over; i++) {
    m.player.hp = m.player.maxHp;
    if (i % 60 === 0) {
      m.cmdJump();
      jumps++;
    }
    m.update(1 / 60);
  }
  assert.ok(jumps > 100);
  assert.ok(m.zone.cur.r < r0, 'zone shrinks while player keeps jumping');
});

test('輸入綁定：Space 跳躍、Shift 閃避', () => {
  const handlers = {};
  const win = {
    innerWidth: 800,
    innerHeight: 600,
    addEventListener: (t, f) => (handlers[t] = f),
    removeEventListener() {},
  };
  const ctx = vm.createContext({ window: win, document: { addEventListener() {}, removeEventListener() {} }, console, Math });
  vm.runInContext(fs.readFileSync(path.join(root, 'client/input/inputBinding.js'), 'utf8'), ctx);
  const calls = [];
  const m = {
    input: {},
    setMove() {},
    cmdDodge: () => calls.push('dodge'),
    cmdJump: () => calls.push('jump'),
    cmdSkill: (s) => calls.push('skill' + s),
  };
  const canvas = { addEventListener() {}, removeEventListener() {} };
  win.GZ.Input.bind(m, canvas, {});
  const key = (o) => handlers.keydown(Object.assign({ target: null, repeat: false, preventDefault() {} }, o));
  key({ key: ' ', code: 'Space' });
  key({ key: 'Shift', code: 'ShiftLeft' });
  key({ key: 'Shift', code: 'ShiftLeft', repeat: true });
  key({ key: 'q', code: 'KeyQ' });
  assert.deepStrictEqual(calls, ['jump', 'dodge', 'skillQ']);
});
