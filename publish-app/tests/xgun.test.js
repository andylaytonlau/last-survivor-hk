const test = require('node:test');
const assert = require('node:assert');
const { loadGameplay, loadData } = require('./helpers/ttk.js');

function setup() {
  const GZ = loadGameplay();
  GZ.AI.updateBot = () => {};
  GZ.AI.reflex = () => {};
  GZ.AI.updateAlien = () => {};
  const data = loadData();
  data.map.obstacles = [];
  const bus = new GZ.Types.EventBus();
  const sounds = [];
  const m = GZ.Battle.createMatch({
    data,
    bus,
    seed: 7,
    botCount: 1,
    player: { name: 'p', base: GZ.Types.BALANCE.standardHunter, loadout: GZ.Types.defaultLoadout() },
    onEnd: () => {},
  });
  m.onSound = (kind) => sounds.push(kind);
  for (let i = 0; i < 400 && m.introLeft > 0; i++) m.update(1 / 60);
  const p = m.player;
  const bot = m.hunters.find((h) => !h.isPlayer);
  const aliens = m.entities.filter((e) => e.type === 'ALIEN');
  const a = aliens[0];
  aliens.slice(1).forEach((o) => {
    o.alive = false;
  });
  bot.alive = false;
  bot.x = -4000;
  bot.y = -4000;
  a.x = p.x + 200;
  a.y = p.y;
  a.hp = a.maxHp = 8000;
  a.vx = a.vy = 0;
  m.input.yaw = 0;
  m.input.pitch = -0.02;
  m.setFire(false);
  m.update(1 / 60);
  return { GZ, m, p, a, bot, sounds };
}

function step(m, sec, pin) {
  const n = Math.round(sec * 60);
  for (let i = 0; i < n; i++) {
    if (pin) pin();
    m.realTick(1 / 60);
    m.update((1 / 60) * m.timeScale());
  }
}

test('X 槍基本係延時鎖定，約 1 秒先傷，收火取消', () => {
  const { GZ, m, p, a, sounds } = setup();
  const spec = GZ.Skills.basicSpec(m, p);
  assert.strictEqual(spec.type, 'xdelay');
  assert.ok(Math.abs(spec.delay - 1) < 1e-6, 'delay ' + spec.delay);

  const pin = () => {
    a.x = p.x + 200;
    a.y = p.y;
    a.alive = true;
  };
  m.setFire(true);
  let sawMuzzle = false;
  step(m, 0.45, () => {
    pin();
    if (m.fx.some((f) => f.k === 'muzzle')) sawMuzzle = true;
  });
  assert.ok(p.xgun, '鎖定未建立 aim=' + (m.aim.ent ? m.aim.ent.type : 'none'));
  assert.strictEqual(p.xgun.tgt, a);
  assert.strictEqual(p.xgun.committed, false);
  assert.ok(p.xgun.until - p.xgun.born >= 0.95 && p.xgun.until - p.xgun.born <= 1.05);
  assert.strictEqual(a.hp, 8000, '1 秒前唔應該有傷害');
  assert.ok(sounds.includes('xgunLock'));
  assert.ok(sawMuzzle, '鎖定當下有槍口火光');

  m.setFire(false);
  step(m, 0.9, pin);
  assert.strictEqual(a.hp, 8000, '收火後唔應該引爆');
  assert.strictEqual(p.xgun, null);
  assert.ok(sounds.includes('xgunCancel'));
});

test('X 槍按住瞄準約 1 秒後先引爆，並有爆炸音', () => {
  const { m, p, a, sounds } = setup();
  const pin = () => {
    a.x = p.x + 200;
    a.y = p.y;
  };
  m.setFire(true);
  step(m, 0.7, pin);
  assert.strictEqual(a.hp, 8000);
  assert.ok(p.xgun);
  step(m, 0.55, pin);
  assert.ok(a.hp < 8000, '過咗約 1 秒應該扣血 hp=' + a.hp);
  assert.ok(sounds.includes('xgunBoom'));
  assert.ok(m.fx.some((f) => f.k === 'ring'), '引爆有衝擊環');
});

test('X 槍瞄離目標會取消尚未引爆嘅鎖定', () => {
  const { m, p, a } = setup();
  const pin = () => {
    a.x = p.x + 200;
    a.y = p.y;
  };
  m.setFire(true);
  step(m, 0.35, pin);
  assert.ok(p.xgun);
  m.input.yaw = Math.PI;
  step(m, 0.25, pin);
  assert.strictEqual(p.xgun, null, '瞄離應該解鎖');
  step(m, 0.9, pin);
  assert.strictEqual(a.hp, 8000);
});

test('X 槍 BOT 鎖定係權威提交：唔使按住開火都會响 1 秒後引爆', () => {
  const { GZ, m, p, a, bot } = setup();
  bot.alive = true;
  bot.x = a.x - 180;
  bot.y = a.y;
  bot.path = [];
  bot.hp = bot.maxHp;
  bot.loadout = Object.assign({}, bot.loadout, { primaryWeaponId: 'x_gun' });
  m.recalc(bot);
  const spec = GZ.Skills.basicSpec(m, bot);
  assert.strictEqual(spec.type, 'xdelay');
  m.setFire(false);
  const ok = GZ.Skills.doBasic(m, bot, a, spec);
  assert.strictEqual(ok, true);
  assert.ok(bot.xgun && bot.xgun.committed);
  const pin = () => {
    a.x = p.x + 200;
    a.y = p.y;
    bot.x = a.x - 180;
    bot.y = a.y;
    bot.path = [];
  };
  step(m, 0.45, pin);
  assert.strictEqual(a.hp, 8000);
  assert.ok(bot.xgun, 'BOT 鎖定中途唔應該消失');
  step(m, 0.7, pin);
  assert.ok(a.hp < 8000, 'BOT 鎖定約 1 秒後應該引爆 hp=' + a.hp);
  assert.strictEqual(m.input.fire, false);
});
