const test = require('node:test');
const assert = require('node:assert');
const { AuthManager } = require('../server/authManager');
const Types = require('../shared/types');

const mk = () => new AuthManager({ persist: false });

test('新帳號：16 位密碼、存活角色、預設裝備', () => {
  const a = mk();
  const acc = a.createAccount();
  assert.match(acc.accountCode, /^\d{16}$/);
  assert.strictEqual(acc.currentCharacter.isAlive, true);
  assert.deepStrictEqual(acc.loadout, Types.defaultLoadout());
  Types.STAT_KEYS.forEach((k) => assert.ok(acc.currentCharacter.baseStats[k] >= Types.STAT_RANGES[k][0]));
});

test('登入驗證與非法密碼', () => {
  const a = mk();
  const acc = a.createAccount();
  assert.strictEqual(a.login(acc.accountCode).account.accountCode, acc.accountCode);
  assert.throws(() => a.login('1234'));
  assert.throws(() => a.login('9999999999999999'));
});

test('積分表：星人+2 精英+5 獵人+10 食雞+30 第2-3名+15', () => {
  assert.strictEqual(Types.computePoints({ alien: 3, elite: 1, hunter: 2 }, 1, false), 6 + 5 + 20 + 30);
  assert.strictEqual(Types.computePoints({}, 2, true), 15);
  assert.strictEqual(Types.computePoints({}, 3, true), 15);
  assert.strictEqual(Types.computePoints({}, 4, true), 0);
});

test('永久死亡：保留積分/通關次數/神裝，清空裝備，登入後生成新一代', () => {
  const a = mk();
  const acc = a.createAccount();
  const code = acc.accountCode;
  a.devGrantPoints(code, 100);
  a.hundredChoice(code, 2);
  a.openHidden(code);
  a.saveLoadout(code, { suitId: 'gantz_suit', primaryWeaponId: 'z_gun', secondaryWeaponId: 'gantz_sword', vehicleId: 'gantz_bike' });
  const r = a.settle(code, { placement: 5, died: true, kills: { alien: 5, elite: 1, hunter: 1 } });
  assert.strictEqual(r.earned, 10 + 5 + 10);
  assert.strictEqual(r.account.currentCharacter.isAlive, false);
  assert.deepStrictEqual(r.account.loadout, Types.defaultLoadout());
  assert.strictEqual(r.account.totalPoints, 25);
  assert.strictEqual(r.account.hundredPointClears, 1);
  assert.deepStrictEqual(r.account.unlockedHighTierGear, ['z_gun']);
  const again = a.login(code).account;
  assert.strictEqual(again.currentCharacter.isAlive, true);
  assert.strictEqual(again.currentCharacter.generation, 2);
  assert.strictEqual(again.hiddenCompartmentFound, true);
});

test('100 分選單：選項 2 依通關次數解鎖神裝，選項 1 繼承最高屬性 +5%', () => {
  const a = mk();
  const code = a.createAccount().accountCode;
  assert.throws(() => a.hundredChoice(code, 2), /積分不足/);
  a.devGrantPoints(code, 500);
  const order = [];
  for (let i = 0; i < 4; i++) order.push(a.hundredChoice(code, 2).result.gearId);
  assert.deepStrictEqual(order, Types.HIGH_TIER_ORDER);
  assert.throws(() => a.hundredChoice(code, 2), /全數/);
  assert.strictEqual(a.get(code).totalPoints, 100);
  const prev = a.get(code).currentCharacter.baseStats;
  const key = Types.highestStatKey(prev);
  const res = a.hundredChoice(code, 1);
  assert.strictEqual(res.result.stat, key);
  assert.strictEqual(res.account.currentCharacter.baseStats[key], Math.round(prev[key] * 1.05));
  assert.strictEqual(res.account.currentCharacter.generation, 2);
  assert.strictEqual(res.account.hundredPointClears, 5);
  assert.throws(() => a.hundredChoice(code, 3));
});

test('裝備驗證：未取得的裝備不可裝備', () => {
  const a = mk();
  const code = a.createAccount().accountCode;
  const lo = Object.assign(Types.defaultLoadout(), { vehicleId: 'gantz_bike' });
  assert.throws(() => a.saveLoadout(code, lo), /尚未取得/);
  a.openHidden(code);
  assert.doesNotThrow(() => a.saveLoadout(code, lo));
  assert.throws(() => a.saveLoadout(code, Object.assign({}, lo, { primaryWeaponId: 'y_gun' })), /無法放入/);
});

test('Socket 流程：登入 → 配對補位 → 結算（含 token 驗證）', async () => {
  const { createApp } = require('../server/index');
  const { io: ioc } = require('socket.io-client');
  const { server, auth } = createApp({ auth: new AuthManager({ persist: false }), fillWaitMs: 100, dev: true });
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  const c = ioc('http://localhost:' + port);
  const call = (ev, p) => new Promise((res) => c.emit(ev, p || {}, res));
  const started = new Promise((res) => c.on(Types.SOCKET.ROOM_START, res));
  const created = await call(Types.SOCKET.AUTH_NEW);
  assert.ok(created.ok);
  const j = await call(Types.SOCKET.ROOM_JOIN);
  assert.ok(j.ok);
  const st = await started;
  assert.strictEqual(st.botCount, 11);
  const early = await call(Types.SOCKET.MATCH_SETTLE, { token: st.token, report: { placement: 1, died: false, kills: {} } });
  assert.strictEqual(early.ok, false);
  await new Promise((r) => setTimeout(r, 3100));
  const bad = await call(Types.SOCKET.MATCH_SETTLE, { token: 'nope', report: {} });
  assert.strictEqual(bad.ok, false);
  const ok = await call(Types.SOCKET.MATCH_SETTLE, { token: st.token, report: { placement: 1, died: false, kills: { alien: 5, hunter: 1 } } });
  assert.ok(ok.ok, ok.error);
  assert.strictEqual(ok.earned, 10 + 10 + 30);
  const replay = await call(Types.SOCKET.MATCH_SETTLE, { token: st.token, report: { placement: 1, died: false, kills: {} } });
  assert.strictEqual(replay.ok, false);
  void auth;
  c.close();
  server.close();
});
