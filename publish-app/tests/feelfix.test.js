const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { loadGameplay, loadData } = require('./helpers/ttk.js');

function newMatch(seed, opts) {
  const GZ = loadGameplay();
  const bus = new GZ.Types.EventBus();
  const m = GZ.Battle.createMatch(
    Object.assign(
      {
        data: loadData(),
        bus,
        seed,
        botCount: 1,
        player: { name: '測試', base: Object.assign({}, GZ.Types.BALANCE.standardHunter), loadout: GZ.Types.defaultLoadout() },
        onEnd: () => {},
      },
      opts
    )
  );
  return { GZ, m };
}

test('feelfix：鏡頭望天時 camH 唔低過地面', () => {
  const { GZ, m } = newMatch(11);
  GZ.Control.attach(m);
  m.input.pitch = GZ.Control.PITCH_MAX;
  m.input.f = 0;
  m.computeAim();
  assert.ok(m.aim.camH >= 0.42, 'camH ' + m.aim.camH);
  // 極端望天 + 長 boom 仍夾住
  m.input.ads = false;
  m.computeAim();
  assert.ok(m.aim.camH >= 0.42);
});

test('feelfix：後退速度慢過前進，有加速鈍感', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'client/gameplay/playerControl.js'), 'utf8');
  assert.match(src, /0\.52/);
  assert.match(src, /7\.5/);
  const r = fs.readFileSync(path.join(__dirname, '..', 'client/assets/renderer3d.js'), 'utf8');
  assert.match(r, /actWalk/);
  assert.doesNotMatch(r, /timeScale = \(a\.back \? -/);
});

test('feelfix：重擊令玩家／敵人倒地＋硬直', () => {
  const { GZ, m } = newMatch(21);
  m.introLeft = 0;
  const p = m.player;
  const bot = m.hunters.find((h) => !h.isPlayer);
  assert.ok(bot);
  const beforeLiq = bot.liquid + bot.hp;
  m.hurt(bot, bot.maxHp * 0.35, p, { heavy: true });
  assert.ok(bot.downUntil > m.t, 'enemy knockdown');
  assert.ok(bot.st.stunUntil >= bot.downUntil - 0.01, 'enemy stun');
  assert.ok(bot.flinch > 0);
  assert.ok(bot.liquid + bot.hp < beforeLiq, 'damage applied');
  m.hurt(p, p.maxHp * 0.35, bot, { heavy: true });
  assert.ok(p.downUntil > m.t, 'player knockdown');
  assert.ok(p.st.stunUntil >= p.downUntil - 0.01);
});

test('feelfix：打擊感常數含 knockdown，hitstop 仍 40–80ms', () => {
  const { GZ } = newMatch(3);
  const f = GZ.Types.FEEL;
  assert.ok(f.knockdown && f.knockdown.dur >= 0.7);
  [f.hitstop.light, f.hitstop.heavy, f.hitstop.taken, f.hitstop.takenHeavy].forEach((v) => {
    assert.ok(v >= 0.04 && v <= 0.08, 'hitstop ' + v);
  });
  assert.ok(f.shake.takenHeavy >= 9);
});

test('feelfix：節奏放慢 — 近戰前兆／精英 windup／reactSec', () => {
  const { GZ } = newMatch(4);
  assert.ok(GZ.Types.PACE.reactSec >= 0.55);
  assert.ok(GZ.Types.TACTICS.exposedSec >= 1.3);
  const aliens = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'client/data/aliens.json'), 'utf8'));
  const q = aliens.types.find((a) => a.id === 'qiongqi');
  const t = aliens.types.find((a) => a.id === 'taotie');
  assert.ok(q.special.windup >= 0.9);
  assert.ok(t.special.windup >= 1.2);
  const bot = fs.readFileSync(path.join(__dirname, '..', 'client/gameplay/aiBot.js'), 'utf8');
  assert.match(bot, /m\.t \+ 0\.5/);
});
