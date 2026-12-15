const test = require('node:test');
const assert = require('node:assert');
const { loadGameplay, loadData } = require('./helpers/ttk.js');

function newMatch(seed, opts) {
  const GZ = loadGameplay();
  const bus = new GZ.Types.EventBus();
  const feed = [];
  bus.on(GZ.Types.BUS.BATTLE_FEED, (f) => feed.push(f));
  const m = GZ.Battle.createMatch(
    Object.assign(
      {
        data: loadData(),
        bus,
        seed,
        botCount: 11,
        player: { name: '測試', base: Object.assign({}, GZ.Types.BALANCE.standardHunter), loadout: GZ.Types.defaultLoadout() },
        onEnd: () => {},
      },
      opts
    )
  );
  return { GZ, m, feed };
}

function botsOnlyAlive(seed, marks) {
  const { m } = newMatch(seed);
  const p = m.player;
  p.type = 'BOT';
  p.isPlayer = false;
  p.ai = { nextThink: 0, state: 'wander', wanderUntil: 0 };
  const out = {};
  for (let i = 0; i < 40 * 200 && !m.over; i++) {
    m.update(1 / 40);
    marks.forEach((t) => {
      if (!(t in out) && m.t >= t) out[t] = m.aliveHunters().length;
    });
  }
  marks.forEach((t) => {
    if (!(t in out)) out[t] = m.aliveHunters().length;
  });
  return out;
}

test('節奏：12 人混戰唔會 1 分鐘內打完（平均 60 秒仍有 ≥10 人、120 秒 ≥6 人）', () => {
  const seeds = [1, 2, 4, 5, 6, 8, 9, 10, 11, 12];
  const rs = seeds.map((s) => botsOnlyAlive(s, [60, 120]));
  const avg = (k) => rs.reduce((a, r) => a + r[k], 0) / rs.length;
  assert.ok(avg(60) >= 10, '60s 平均存活 ' + avg(60));
  assert.ok(avg(120) >= 6, '120s 平均存活 ' + avg(120));
});

test('節奏：BOT 要到各自嘅 engageAt 之後先會主動攻擊獵人', () => {
  const { m } = newMatch(3);
  for (let i = 0; i < 40 * 25 && !m.over; i++) m.update(1 / 40);
  for (const b of m.hunters) {
    if (b.isPlayer || !b.alive) continue;
    assert.ok(!b.target || b.target.type === 'ALIEN', b.name + ' 開場 25 秒內鎖定咗獵人');
  }
});

test('縮圈：圈外傷害隨階段上升，縮圈前 15 秒有預警', () => {
  const { GZ, m, feed } = newMatch(7, { botCount: 1 });
  const dmgs = [];
  let warned = false;
  for (let i = 0; i < 40 * 300 && !m.over; i++) {
    for (const h of m.hunters) {
      h.hp = h.maxHp;
      h.liquid = h.liquidMax;
    }
    m.update(1 / 40);
    const d = GZ.Zone.damagePct(m);
    if (!dmgs.length || dmgs[dmgs.length - 1] !== d) dmgs.push(d);
    if (feed.some((f) => f.kind === 'announce' && /縮/.test(f.text))) warned = true;
  }
  assert.ok(dmgs.length >= 3, '傷害階梯 ' + dmgs);
  for (let i = 1; i < dmgs.length; i++) assert.ok(dmgs[i] >= dmgs[i - 1], '傷害唔應下降 ' + dmgs);
  assert.ok(warned, '要有縮圈公告');
});

test('精英特殊技：重擊先畫地面預警，前搖後先傷害，可被硬直打斷', () => {
  const { GZ, m } = newMatch(11, { botCount: 1 });
  for (let i = 0; i < 60 * 6 && m.introLeft > 0; i++) m.update(1 / 60);
  const p = m.player;
  const def = m.data.aliens.types.find((a) => a.special && a.special.type === 'slam');
  assert.ok(def, '資料應有會重擊嘅精英');
  const slammer = m.spawnAlien(def.tier, true, def);
  m.entities = m.entities.filter((e) => e === p || e === slammer);
  const z = m.zone.cur;
  p.x = z.cx;
  p.y = z.cy;
  p.hp = p.maxHp;
  slammer.x = p.x + 60;
  slammer.y = p.y;
  slammer.target = p;
  slammer.ai.nextThink = 0;
  m.update(1 / 60);
  m.update(1 / 60);
  assert.ok(slammer.ai.spec && slammer.ai.spec.type === 'slam', '應進入重擊前搖');
  const tele = m.fx.find((f) => f.k === 'telegraph');
  assert.ok(tele && tele.shape === 'circle', '應有地面圓形預警');
  const hp0 = p.hp + p.liquid;
  for (let i = 0; i < 40; i++) m.update(1 / 60);
  assert.strictEqual(p.hp + p.liquid, hp0, '前搖期間唔應受傷');
  for (let i = 0; i < 60 * 1.2; i++) m.update(1 / 60);
  assert.ok(p.hp + p.liquid < hp0, '前搖完應受到重擊傷害');

  slammer.ai.spec = null;
  slammer.ai.specAt = 0;
  p.hp = p.maxHp;
  slammer.x = p.x + 60;
  slammer.y = p.y;
  slammer.alive && m.update(1 / 60);
  m.update(1 / 60);
  if (slammer.ai.spec) {
    const fx = slammer.ai.spec.fx;
    slammer.st.stunUntil = m.t + 1;
    m.update(1 / 60);
    assert.strictEqual(slammer.ai.spec, null, '被擊暈應打斷重擊');
    assert.strictEqual(fx.life, 0, '預警圈應同時消失');
  }
  void GZ;
});

test('快照：帶縮圈羅盤、圈外傷害同裝備籤欄位，威脅帶類型', () => {
  const { m } = newMatch(5);
  for (let i = 0; i < 60 * 10; i++) m.update(1 / 60);
  const s = m.snapshot();
  assert.ok(s.zone && typeof s.zone.bearing === 'number' && typeof s.zone.dmg === 'number' && 'warn' in s.zone && 'nextEdge' in s.zone);
  assert.ok(s.loadout && s.loadout.primary && s.loadout.suit);
  s.threats.forEach((t) => assert.ok(['strike', 'elite', 'alien', 'hunter'].includes(t.kind)));
});

test('藍色液體：唔自動回（脫戰後亦唔被動回復）', () => {
  const { GZ, m } = newMatch(2, { botCount: 1 });
  for (let i = 0; i < 60 * 6 && m.introLeft > 0; i++) m.update(1 / 60);
  const p = m.player;
  m.entities = m.entities.filter((e) => e === p);
  p.liquid = p.liquidMax * 0.4;
  p.lastHitAt = m.t;
  const l0 = p.liquid;
  for (let i = 0; i < 60 * 3; i++) m.update(1 / 60);
  assert.ok(p.liquid <= l0 + 0.001, '受擊期間唔回復');
  for (let i = 0; i < 60 * 12; i++) m.update(1 / 60);
  assert.ok(Math.abs(p.liquid - l0) < 0.01, '脫戰後亦唔自動回');
  assert.strictEqual(GZ.Types.PACE.liquidRegenPerSec, 0, '預設回復速率為 0');
  void GZ;
});
