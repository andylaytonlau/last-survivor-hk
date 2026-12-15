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

function newMatch(seed) {
  const GZ = loadGameplay();
  const bus = new GZ.Types.EventBus();
  const hits = [];
  bus.on(GZ.Types.BUS.BATTLE_HIT, (h) => hits.push(h));
  const m = GZ.Battle.createMatch({
    data,
    bus,
    seed: seed || 42,
    botCount: 0,
    player: { name: '測試', base: { maxHp: 120, suitLiquidMax: 100, attack: 18, defense: 8, moveSpeed: 220 }, loadout: GZ.Types.defaultLoadout() },
  });
  return { GZ, m, hits };
}

function skipIntro(m) {
  for (let i = 0; i < 60 * 6 && m.introLeft > 0; i++) m.update(1 / 60);
}

test('護甲藍液先吸傷，肉身 HP 不變', () => {
  const { m } = newMatch(11);
  skipIntro(m);
  const p = m.player;
  p.def = 0;
  p.liquid = 80;
  p.hp = p.maxHp;
  const hp0 = p.hp;
  m.hurt(p, 30, null, {});
  assert.ok(p.liquid < 80, '藍液應被消耗');
  assert.strictEqual(p.hp, hp0, '護甲未穿前肉身唔應掉血');
  assert.ok(p.liquid >= 49 && p.liquid <= 51, '約吸 30 傷害');
});

test('藍液穿破：破損警告＋leak FX＋之後傷害直達肉身', () => {
  const { m, hits } = newMatch(12);
  skipIntro(m);
  const p = m.player;
  p.def = 0;
  p.liquid = 20;
  p.hp = p.maxHp;
  const hp0 = p.hp;
  m.hurt(p, 45, null, {});
  assert.strictEqual(p.liquid, 0, '藍液應穿盡');
  assert.ok(p.suitBreachedAt != null, '應標記破損時間');
  assert.ok(p.hp < hp0, '溢出傷害應打到肉身');
  assert.ok(Math.abs(p.hp - (hp0 - 25)) < 0.6, '溢出約 25 傷害直達肉身');
  assert.ok(hits.some((h) => h.kind === 'suit_breach'), '應發出 suit_breach');
  assert.ok(
    m.fx.some((f) => f.k === 'leak' || (f.k === 'burst' && f.color === '#00f0ff')),
    '應有藍液洩漏／爆破 VFX'
  );
  const snap = m.snapshot();
  assert.ok(snap.player.suitBreached && snap.player.overload, '快照應標破損');
  assert.ok(snap.player.leakActive, '快照應標洩漏中');

  const hp1 = p.hp;
  p.def = 0; // recalc 後防禦回升；測肉身通道時清零
  m.hurt(p, 10, null, {});
  assert.strictEqual(p.liquid, 0);
  assert.ok(Math.abs(p.hp - (hp1 - 10)) < 0.6, '破損後傷害直達肉身');
});

test('藍液唔自動回', () => {
  const { GZ, m } = newMatch(13);
  skipIntro(m);
  const p = m.player;
  p.liquid = 40;
  p.lastHitAt = m.t - 30;
  for (let i = 0; i < 60 * 10; i++) m.update(1 / 60);
  assert.ok(Math.abs(p.liquid - 40) < 0.01, '10 秒後藍液仍係 40');
  assert.strictEqual(GZ.Types.PACE.liquidRegenPerSec, 0);
});

test('HUD 快照欄位：liquidFrac／suitBreached 清晰', () => {
  const { m } = newMatch(14);
  skipIntro(m);
  const p = m.player;
  p.liquid = p.liquidMax * 0.5;
  let s = m.snapshot();
  assert.ok(Math.abs(s.player.liquidFrac - 0.5) < 0.01);
  assert.strictEqual(s.player.suitBreached, false);
  p.liquid = 0;
  p.suitBreachedAt = m.t;
  s = m.snapshot();
  assert.strictEqual(s.player.liquidFrac, 0);
  assert.strictEqual(s.player.suitBreached, true);
  assert.strictEqual(s.player.overload, true);
});

test('戰鬥服 HUD 標記同破損文案喺 styles／battleHUD 存在（?q=low 亦係 DOM）', () => {
  const hud = fs.readFileSync(path.join(root, 'client/ui/battleHUD.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'client/ui/styles.css'), 'utf8');
  assert.ok(hud.includes('護甲藍液') && hud.includes('肉身'), 'HUD 應標肉身／護甲藍液');
  assert.ok(hud.includes('breach-banner') && hud.includes('suit_breach'), '應有破損橫幅同事件');
  assert.ok(css.includes('.breach-banner') && css.includes('.bar.liq.empty'), '破損／空條樣式');
  assert.ok(css.includes('z-index: 40'), 'HUD 應保持前景可見');
});
