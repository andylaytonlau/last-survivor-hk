const test = require('node:test');
const assert = require('node:assert');
const { loadGameplay, loadData, avgTTK } = require('./helpers/ttk');

const BASE = { suitId: 'gantz_suit', primaryWeaponId: 'x_gun', secondaryWeaponId: null, vehicleId: null };
const WEAPONS = [
  { id: 'x_gun', loadout: BASE, specials: ['Q'] },
  { id: 'x_shotgun', loadout: { ...BASE, primaryWeaponId: 'x_shotgun' }, specials: ['Q'] },
  { id: 'gantz_sword', loadout: { ...BASE, primaryWeaponId: 'gantz_sword' }, specials: ['Q'] },
  { id: 'z_gun', loadout: { ...BASE, primaryWeaponId: 'z_gun' }, specials: ['Q'] },
  { id: 'hard_suit', loadout: { ...BASE, suitId: 'hard_suit' }, specials: ['W'] },
];
const gears = Object.fromEntries(loadData().gears.map((g) => [g.id, g]));

test('平衡：每件武器對標準獵人 TTK 落喺 1.5–2.5 秒（最佳距離＋開場特殊技）', () => {
  const GZ = loadGameplay();
  const { min, max } = GZ.Types.BALANCE.ttkTarget;
  const rows = [];
  for (const w of WEAPONS) {
    const engage = gears[w.id]._balance.engage;
    const ttk = avgTTK(w.loadout, { dist: engage, specials: w.specials });
    rows.push(`${w.id.padEnd(12)} 距離 ${String(engage).padStart(3)}  TTK ${ttk.toFixed(2)}s`);
    assert.ok(ttk >= min && ttk <= max, `${w.id} TTK ${ttk.toFixed(2)}s 超出 ${min}-${max}s`);
  }
  console.log('\n' + rows.join('\n'));
});

test('平衡：特殊技係 TTK 一部分（X 槍冇特殊技慢過目標區間）', () => {
  const noSpecial = avgTTK(BASE, { dist: 260, specials: [] });
  const withSpecial = avgTTK(BASE, { dist: 260, specials: ['Q'] });
  assert.ok(noSpecial > 2.5, 'x_gun without special should exceed band: ' + noSpecial);
  assert.ok(withSpecial < noSpecial);
});

test('平衡：霰彈槍遠離最佳距離後散彈失準，TTK 明顯變慢（射程 × 後座力取捨）', () => {
  const lo = { ...BASE, primaryWeaponId: 'x_shotgun' };
  const near = avgTTK(lo, { dist: 170, specials: ['Q'] });
  const far = avgTTK(lo, { dist: 330, specials: ['Q'], maxSec: 20 });
  assert.ok(far > near + 0.5, `shotgun far ${far.toFixed(2)} should be slower than near ${near.toFixed(2)}`);
});

test('平衡：BOT 打玩家傷害受 botVsPlayerMult 縮減，玩家打 BOT 唔受影響', () => {
  const GZ = loadGameplay();
  const data = loadData();
  const bus = new GZ.Types.EventBus();
  const m = GZ.Battle.createMatch({ data, bus, seed: 5, botCount: 2, player: { name: 'p', base: GZ.Types.BALANCE.standardHunter, loadout: GZ.Types.defaultLoadout() }, onEnd: () => {} });
  for (let i = 0; i < 400 && m.introLeft > 0; i++) m.update(1 / 60);
  const [bot, bot2] = m.hunters.filter((h) => !h.isPlayer);
  [m.player, bot, bot2].forEach((h) => {
    h.liquid = 0;
    h.def = 0;
    h.hp = h.maxHp = 5000;
  });
  const a = m.hurt(m.player, 100, bot, {});
  const b = m.hurt(bot2, 100, m.player, {});
  assert.ok(Math.abs(a - 100 * GZ.Types.BALANCE.botVsPlayerMult) < 1e-6, 'bot→player ' + a);
  assert.ok(Math.abs(b - 100) < 1e-6, 'player→bot ' + b);
});

function freshMatch(seed) {
  const GZ = loadGameplay();
  const data = loadData();
  data.map.obstacles = [];
  const bus = new GZ.Types.EventBus();
  const hits = [];
  bus.on(GZ.Types.BUS.BATTLE_HIT, (h) => hits.push(h));
  const m = GZ.Battle.createMatch({ data, bus, seed, botCount: 1, player: { name: 'p', base: GZ.Types.BALANCE.standardHunter, loadout: GZ.Types.defaultLoadout() }, onEnd: () => {} });
  for (let i = 0; i < 400 && m.introLeft > 0; i++) m.update(1 / 60);
  return { GZ, m, hits };
}

test('打擊感：hitstop 落喺 40–80ms（輕擊／重擊／擊殺）', () => {
  const { GZ } = freshMatch(61);
  const h = GZ.Types.FEEL.hitstop;
  [h.light, h.heavy, h.killAlien, h.killHunter, h.taken, h.takenHeavy].forEach((v) => assert.ok(v >= 0.04 && v <= 0.08, 'hitstop ' + v));

  const { m } = freshMatch(62);
  const a = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  a.hp = a.maxHp = 9999;
  m.hitstop = 0;
  m.hurt(a, 30, m.player, {});
  assert.ok(m.hitstop >= 0.04 && m.hitstop <= 0.08, 'light hitstop ' + m.hitstop);
  m.hitstop = 0;
  m.hurt(a, 30, m.player, { heavy: true });
  assert.ok(m.hitstop >= 0.04 && m.hitstop <= 0.08, 'heavy hitstop ' + m.hitstop);
  assert.ok(m.timeScale() < 0.1, 'time nearly frozen during hitstop');
  for (let i = 0; i < 10; i++) m.realTick(1 / 60);
  assert.strictEqual(m.hitstop, 0, 'hitstop drains in real time');
});

test('打擊感：命中觸發閃白、受擊後仰、傷害數字、擬聲字、鏡頭震動與準星 hit marker', () => {
  const { m, hits } = freshMatch(63);
  const a = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  a.hp = a.maxHp = 9999;
  const fx0 = m.fx.length;
  m.hurt(a, 40, m.player, { heavy: true });
  assert.ok(a.flash > 0 && a.flashMax >= 0.14, 'hit flash');
  assert.ok(a.flinch > 0, 'flinch');
  assert.strictEqual(a.flashTint, 'gold');
  const added = m.fx.slice(fx0);
  assert.ok(added.some((f) => f.k === 'text' && /^\d+/.test(f.text)), 'floating damage number');
  assert.ok(added.some((f) => f.k === 'sfx'), 'onomatopoeia');
  assert.ok(m.camera.shakeAmt > 0, 'camera shake');
  assert.ok(hits.some((h) => h.kind === 'dealt' && h.heavy), 'hit marker event');
});

test('打擊感：重擊令敵人硬直（打斷前搖、減速），且有冷卻避免連續鎖死', () => {
  const { m } = freshMatch(64);
  const a = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  a.hp = a.maxHp = 9999;
  a.ai.windup = { at: m.t + 0.3, tgt: m.player };
  m.hurt(a, 20, m.player, { heavy: true });
  assert.ok(a.st.staggerUntil > m.t, 'staggered');
  assert.strictEqual(a.ai.windup, null, 'windup interrupted');
  const until = a.st.staggerUntil;
  m.hurt(a, 20, m.player, { heavy: true });
  assert.strictEqual(a.st.staggerUntil, until, 'stagger cooldown prevents chain-lock');
});

test('打擊感：連射令準星 bloom 擴大、停火後回復；快照帶 bloom', () => {
  const { m } = freshMatch(65);
  const p = m.player;
  const alien = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  alien.x = p.x + 260;
  alien.y = p.y;
  alien.hp = alien.maxHp = 99999;
  m.input.yaw = 0;
  m.update(1 / 60);
  assert.strictEqual(m.control.bloom, 0);
  m.setFire(true);
  let peak = 0;
  for (let i = 0; i < 90; i++) {
    alien.x = p.x + 260;
    alien.y = p.y;
    m.update(1 / 60);
    peak = Math.max(peak, m.control.bloom);
  }
  assert.ok(peak > 0.12, 'bloom grows while firing: ' + peak);
  assert.ok('bloom' in m.snapshot());
  m.setFire(false);
  for (let i = 0; i < 120; i++) m.update(1 / 60);
  assert.ok(m.control.bloom < peak * 0.2, 'bloom recovers');
});

test('打擊感：開火產生槍口火光、子彈與擬聲字', () => {
  const { m } = freshMatch(66);
  const p = m.player;
  const alien = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  alien.x = p.x + 200;
  alien.y = p.y;
  m.input.yaw = 0;
  m.update(1 / 60);
  m.setFire(true);
  let muzzle = false;
  let sfx = false;
  for (let i = 0; i < 20; i++) {
    alien.hp = alien.maxHp = 9999;
    m.update(1 / 60);
    muzzle = muzzle || m.fx.some((f) => f.k === 'muzzle');
    sfx = sfx || m.fx.some((f) => f.k === 'sfx');
  }
  assert.ok(muzzle, 'muzzle flash fx');
  assert.ok(sfx, 'shot onomatopoeia');
});
