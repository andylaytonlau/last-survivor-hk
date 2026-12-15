const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { AuthManager } = require('../server/authManager');
const Types = require('../shared/types');

const root = path.join(__dirname, '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, 'client/data', p), 'utf8'));
const data = { gears: readJson('gears.json'), aliens: readJson('aliens.json'), map: readJson('maps.json'), sfx: readJson('sfx.json') };
const STORY = readJson('story.json');

function loadGameplay() {
  const win = {};
  const ctx = vm.createContext({ window: win, console, Math, Date, Set, Float32Array, Int32Array, Uint8Array, self: win });
  const files = ['shared/types.js', 'client/gameplay/util.js', 'client/gameplay/pathfinding.js', 'client/gameplay/zoneSystem.js', 'client/gameplay/skillSystem.js', 'client/gameplay/aiBot.js', 'client/gameplay/playerControl.js', 'client/gameplay/storyMode.js', 'client/gameplay/battleEngine.js'];
  files.forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }));
  return win.GZ;
}

function newMatch(GZ, seed, extra) {
  const bus = new GZ.Types.EventBus();
  let result = null;
  const m = GZ.Battle.createMatch(
    Object.assign(
      {
        data,
        bus,
        seed,
        player: { name: '測試', base: { maxHp: 120, suitLiquidMax: 100, attack: 18, defense: 8, moveSpeed: 220 }, loadout: GZ.Types.defaultLoadout() },
        onEnd: (r) => (result = r),
      },
      extra
    )
  );
  return { m, getResult: () => result };
}

const settleIntro = (m) => {
  for (let i = 0; i < 60 * 6 && m.introLeft > 0; i++) m.update(1 / 60);
};

// ---------- 資料驗證 ----------

test('story.json：章節、階段類型、星人 ID 全部有效', () => {
  const alienIds = new Set(data.aliens.types.map((a) => a.id));
  assert.ok(STORY.chapters.length >= 5);
  const ids = new Set();
  STORY.chapters.forEach((ch, i) => {
    assert.ok(!ids.has(ch.id), 'unique chapter id');
    ids.add(ch.id);
    assert.strictEqual(ch.no, i + 1);
    assert.ok(ch.briefing.length >= 3 && ch.reward > 0 && ch.timeLimit > 60);
    assert.ok(ch.start.x > 0 && ch.start.x < data.map.width && ch.start.y > 0 && ch.start.y < data.map.height);
    ch.targets.forEach((t) => assert.ok(STORY.dossier[t], 'dossier for ' + t));
    ch.stages.forEach((st) => {
      assert.ok(['purge', 'hold', 'reach', 'collect'].includes(st.type), st.type);
      if (st.type === 'hold' || st.type === 'reach') assert.ok(st.marker && st.marker.x > 0, 'marker needed');
      if (st.type === 'collect') assert.ok((st.points && st.points.length) || st.need > 0, 'collect points');
      if (st.type === 'hold') assert.ok(st.hold > 0);
      const groups = (st.spawn || []).concat(...(st.events || []).map((e) => e.spawn || []));
      groups.forEach((g) => assert.ok(alienIds.has(g.id), 'alien id ' + g.id));
      (st.waveTypes || []).forEach((w) => assert.ok(alienIds.has(w), 'wave alien ' + w));
    });
  });
  Object.keys(STORY.dossier).forEach((k) => assert.ok(alienIds.has(k)));
});

// ---------- 引擎：每一章都可以通關 ----------

STORY.chapters.forEach((ch) => {
  test('故事引擎：' + ch.id + ' ' + ch.title + ' 可由腳本玩家通關並產生故事結算', () => {
    const GZ = loadGameplay();
    const { m, getResult } = newMatch(GZ, 500 + ch.no, { botCount: 0, story: { chapter: ch, allies: 0 } });
    assert.ok(m.story);
    let guard = 0;
    while (!m.over && guard++ < 60 * 60 * 20) {
      const p = m.player;
      p.hp = p.maxHp;
      const S = m.story;
      const st = S.cfg.stages[Math.max(0, S.idx)];
      if (S.marker && !S.between) {
        p.x = S.marker.x;
        p.y = S.marker.y;
      }
      if (st && st.type === 'collect' && S.collectPts) {
        const next = S.collectPts.find((pt) => !pt.taken);
        if (next) {
          p.x = next.x;
          p.y = next.y;
        }
      }
      if (st && st.type !== 'hold' && guard % 30 === 0) {
        m.entities.filter((e) => e.type === 'ALIEN' && e.alive).forEach((a) => m.hurt(a, 99999, p, {}));
      } else if (st && st.type === 'hold' && guard % 600 === 0) {
        m.entities.filter((e) => e.type === 'ALIEN' && e.alive).forEach((a) => m.hurt(a, 99999, p, {}));
      }
      m.update(1 / 60);
    }
    assert.ok(m.over, 'chapter should end');
    const r = getResult();
    assert.ok(r.story, 'story result attached');
    assert.strictEqual(r.story.chapterId, ch.id);
    assert.strictEqual(r.story.cleared, true, 'cleared ' + JSON.stringify(r.story));
    assert.strictEqual(r.story.stagesCleared, ch.stages.length);
    assert.ok(r.earnedPoints >= ch.reward);
  });
});

test('故事引擎：預設無 AI 隊友；開啟 allies 時同陣營不互傷', () => {
  const GZ = loadGameplay();
  const ch = STORY.chapters[0];
  assert.strictEqual(ch.allies, 0, 'story default solo');
  const solo = newMatch(GZ, 76, { botCount: 0, story: { chapter: ch, allies: 0 } });
  settleIntro(solo.m);
  assert.ok(!solo.m.hunters.some((h) => h.isAlly), 'no allies by default');
  const { m } = newMatch(GZ, 77, { botCount: 2, story: { chapter: ch, allies: 2 } });
  settleIntro(m);
  const ally = m.hunters.find((h) => h.isAlly);
  assert.ok(ally, 'ally exists when enabled');
  assert.ok(ally.team && ally.team === m.player.team);
  assert.strictEqual(m.isEnemy(m.player, ally), false);
  for (let i = 0; i < 60 * 30 && !m.over; i++) {
    m.player.hp = m.player.maxHp;
    m.update(1 / 60);
  }
  const s = m.snapshot();
  assert.ok(s.story && s.story.stages === ch.stages.length);
});

test('故事引擎：reach 限時失敗會以 failed 結束', () => {
  const GZ = loadGameplay();
  const ch = STORY.chapters.find((c) => c.stages.some((s) => s.limit));
  assert.ok(ch, 'a chapter with a timed stage exists');
  const { m, getResult } = newMatch(GZ, 91, { botCount: 0, story: { chapter: ch, allies: 0 } });
  const target = ch.stages.findIndex((s) => s.limit);
  let guard = 0;
  while (!m.over && guard++ < 60 * 60 * 15) {
    const S = m.story;
    m.player.hp = m.player.maxHp;
    if (S.idx < target && S.marker) {
      m.player.x = S.marker.x;
      m.player.y = S.marker.y;
    }
    if (S.idx < target && S.collectPts) {
      const next = S.collectPts.find((pt) => !pt.taken);
      if (next) {
        m.player.x = next.x;
        m.player.y = next.y;
      }
    }
    if (S.idx < target) m.entities.filter((e) => e.type === 'ALIEN' && e.alive).forEach((a) => m.hurt(a, 99999, m.player, {}));
    m.update(1 / 60);
  }
  assert.ok(m.over);
  assert.strictEqual(getResult().story.cleared, false);
});

test('大逃殺不受故事模式影響：無 story 狀態、縮圈存在', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 5);
  settleIntro(m);
  assert.ok(!m.story);
  const s = m.snapshot();
  assert.ok(!s.story);
  assert.ok(m.zone && m.zone.cur.r > 0);
  assert.strictEqual(m.hunters.length, 12);
});

// ---------- 戰術系統 ----------

test('戰術：破綻窗口內對星人傷害 ×1.45', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 12);
  settleIntro(m);
  const p = m.player;
  const a = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  a.hp = a.maxHp = 99999;
  a.def = 0;
  a.facing = 0;
  p.x = a.x + 80;
  p.y = a.y;
  const h0 = a.hp;
  m.hurt(a, 100, p, {});
  const normal = h0 - a.hp;
  a.exposedUntil = m.t + 5;
  const h1 = a.hp;
  m.hurt(a, 100, p, {});
  const exposed = h1 - a.hp;
  assert.ok(Math.abs(exposed / normal - Types.TACTICS.exposedMult) < 0.01, 'ratio ' + exposed / normal);
});

test('戰術：側擊／背擊對星人有傷害加成', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 13);
  settleIntro(m);
  const p = m.player;
  const a = m.entities.find((e) => e.type === 'ALIEN' && e.alive);
  a.hp = a.maxHp = 99999;
  a.def = 0;
  a.facing = 0;
  a.exposedUntil = 0;
  // 正面
  p.x = a.x + 100;
  p.y = a.y;
  const frontHp = a.hp;
  m.hurt(a, 100, p, {});
  const front = frontHp - a.hp;
  // 側面
  p.x = a.x;
  p.y = a.y + 100;
  const sideHp = a.hp;
  m.hurt(a, 100, p, {});
  const side = sideHp - a.hp;
  // 背後
  p.x = a.x - 100;
  p.y = a.y;
  const backHp = a.hp;
  m.hurt(a, 100, p, {});
  const back = backHp - a.hp;
  assert.ok(side / front > 1.1, 'flank ' + side / front);
  assert.ok(back / front > 1.25, 'backstab ' + back / front);
});

test('戰術：底牌每條命只觸發一次，且為不死之身的一瞬', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 14);
  settleIntro(m);
  const p = m.player;
  p.hp = p.maxHp * 0.3;
  p.liquid = 0;
  m.hurt(p, p.maxHp * 0.12, m.hunters[1], {});
  assert.ok(p.alive && p.secondWind, 'second wind armed');
  assert.ok(p.iframeUntil > m.t, 'brief invulnerability');
  assert.ok(p.adrenUntil > m.t, 'adrenaline window');
  const until = p.adrenUntil;
  m.t += 0.6;
  p.iframeUntil = 0;
  p.hp = p.maxHp * 0.2;
  m.hurt(p, 1, m.hunters[1], {});
  assert.strictEqual(p.adrenUntil, until, 'only once per life');
});

test('戰術：補給箱出現於指定時間並可被拾取', () => {
  const GZ = loadGameplay();
  GZ.AI.updateBot = () => {};
  const { m } = newMatch(GZ, 22);
  settleIntro(m);
  m.entities = m.entities.filter((e) => e.type !== 'ALIEN');
  const first = Types.TACTICS.supplyTimes[0];
  for (let i = 0; i < 60 * (first + 2) && !m.supply; i++) {
    m.player.hp = m.player.maxHp;
    m.update(1 / 60);
  }
  assert.ok(m.supply, 'supply spawned');
  const p = m.player;
  p.hp = p.maxHp * 0.4;
  p.x = m.supply.x;
  p.y = m.supply.y;
  m.update(1 / 60);
  m.update(1 / 60);
  assert.ok(!m.supply, 'supply consumed');
  assert.ok(p.hp > p.maxHp * 0.4, 'healed');
  assert.ok(p.buffUntil > m.t, 'attack buff');
});

test('戰術：連殺與懸賞，擊殺獵人回復並計入連殺', () => {
  const GZ = loadGameplay();
  GZ.AI.updateBot = () => {};
  const { m } = newMatch(GZ, 31);
  settleIntro(m);
  const p = m.player;
  const victims = m.hunters.filter((h) => !h.isPlayer).slice(0, 3);
  p.hp = p.maxHp * 0.5;
  victims.forEach((v) => {
    v.hp = 1;
    m.hurt(v, 999, p, {});
  });
  assert.strictEqual(m.stats.maxStreak, 3);
  assert.ok(p.hp > p.maxHp * 0.5, 'kill heals');
});

test('機器人：掩體搜尋回傳不被視線遮擋的位置', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 41);
  settleIntro(m);
  const bot = m.hunters.find((h) => !h.isPlayer);
  const spot = GZ.AI.findCover(m, bot, m.player, 600);
  if (spot) {
    assert.ok(Number.isFinite(spot.x) && Number.isFinite(spot.y));
    assert.strictEqual(m.hasLOS(spot.x, spot.y, m.player.x, m.player.y), false);
  }
});

// ---------- 伺服器：故事結算 ----------

test('伺服器：章節解鎖鏈、首次通關全額獎勵、重玩 25%、擊殺受上限約束', () => {
  const a = new AuthManager({ persist: false });
  const code = a.createAccount().accountCode;
  const ch1 = STORY.chapters[0];
  const ch2 = STORY.chapters[1];
  assert.throws(() => a.storyStart(code, ch2.id), /先通關/);
  assert.throws(() => a.storyStart(code, 'nope'), /未知/);
  assert.ok(a.storyStart(code, ch1.id).account);
  const first = a.storySettle(code, ch1.id, { cleared: true, kills: { alien: 9999, elite: 9999 } });
  assert.strictEqual(first.firstClear, true);
  assert.strictEqual(first.kills.alien, ch1.killCap.alien);
  assert.strictEqual(first.earned, Math.min(Types.STORY.REWARD_CAP, ch1.killCap.alien * 2 + ch1.killCap.elite * 5 + ch1.reward));
  assert.deepStrictEqual(first.account.story.cleared, [ch1.id]);
  assert.ok(a.storyStart(code, ch2.id), 'ch2 unlocked');
  const again = a.storySettle(code, ch1.id, { cleared: true, kills: { alien: 0 } });
  assert.strictEqual(again.firstClear, false);
  assert.strictEqual(again.earned, Math.max(2, Math.floor(ch1.reward * 0.25)));
});

test('伺服器：故事陣亡同樣永久死亡（積分保留、裝備清空）', () => {
  const a = new AuthManager({ persist: false });
  const code = a.createAccount().accountCode;
  const r = a.storySettle(code, STORY.chapters[0].id, { died: true, cleared: true, kills: { alien: 3 } });
  assert.strictEqual(r.cleared, false, 'dead cannot clear');
  assert.strictEqual(r.account.currentCharacter.isAlive, false);
  assert.strictEqual(r.account.totalPoints, 6);
  assert.deepStrictEqual(r.account.loadout, Types.defaultLoadout());
  assert.strictEqual(a.login(code).account.currentCharacter.generation, 2);
});

test('Socket：STORY_START 發 token，STORY_SETTLE 驗證章節與時間', async () => {
  const { createApp } = require('../server/index');
  const { io: ioc } = require('socket.io-client');
  const { server } = createApp({ auth: new AuthManager({ persist: false }), fillWaitMs: 100, dev: true });
  await new Promise((r) => server.listen(0, r));
  const c = ioc('http://localhost:' + server.address().port);
  const call = (ev, p) => new Promise((res) => c.emit(ev, p || {}, res));
  assert.ok((await call(Types.SOCKET.AUTH_NEW)).ok);
  const ch1 = STORY.chapters[0];
  const locked = await call(Types.SOCKET.STORY_START, { chapterId: STORY.chapters[1].id });
  assert.strictEqual(locked.ok, false);
  const st = await call(Types.SOCKET.STORY_START, { chapterId: ch1.id });
  assert.ok(st.ok, st.error);
  assert.ok(st.token);
  const early = await call(Types.SOCKET.STORY_SETTLE, { token: st.token, report: { chapterId: ch1.id, cleared: true, kills: {} } });
  assert.strictEqual(early.ok, false, 'clear too fast is rejected');
  const st2 = await call(Types.SOCKET.STORY_START, { chapterId: ch1.id });
  const wrong = await call(Types.SOCKET.STORY_SETTLE, { token: st2.token, report: { chapterId: STORY.chapters[1].id, cleared: false, kills: {} } });
  assert.strictEqual(wrong.ok, false, 'chapter mismatch rejected');
  const st3 = await call(Types.SOCKET.STORY_START, { chapterId: ch1.id });
  await new Promise((r) => setTimeout(r, 3100));
  const ok = await call(Types.SOCKET.STORY_SETTLE, { token: st3.token, report: { chapterId: ch1.id, cleared: false, kills: { alien: 2 } } });
  assert.ok(ok.ok, ok.error);
  assert.strictEqual(ok.earned, 4);
  const replay = await call(Types.SOCKET.STORY_SETTLE, { token: st3.token, report: { chapterId: ch1.id, cleared: false, kills: {} } });
  assert.strictEqual(replay.ok, false);
  c.close();
  server.close();
});

test('第一章難度：純單人站著不動無法通關（必須出手）', () => {
  const ch = STORY.chapters[0];
  assert.strictEqual(ch.allies, 0);
  assert.ok(ch.unknownFirst, 'first encounter incomplete intel');
  for (const seed of [11, 22, 33]) {
    const GZ = loadGameplay();
    const { m, getResult } = newMatch(GZ, seed, { botCount: 0, story: { chapter: ch, allies: 0 } });
    for (let i = 0; i < 60 * 90 && !m.over; i++) m.update(1 / 60);
    const r = getResult();
    assert.ok(!r || !r.story || !r.story.cleared, 'afk must not clear chapter 1 (seed ' + seed + ')');
    assert.ok(!m.over || (r && !r.story.cleared) || m.story.idx <= 1, 'stuck or failed without clearing');
  }
});

test('合作房：建立／加入／房間碼／規則字串', () => {
  const { createApp } = require('../server/index');
  const { AuthManager } = require('../server/authManager');
  const { io: ioc } = require('socket.io-client');
  return (async () => {
    const { server } = createApp({ auth: new AuthManager({ persist: false }), fillWaitMs: 100, dev: true });
    await new Promise((r) => server.listen(0, r));
    const port = server.address().port;
    const a = ioc('http://localhost:' + port);
    const b = ioc('http://localhost:' + port);
    const call = (c, ev, p) => new Promise((res) => c.emit(ev, p || {}, res));
    const accA = await call(a, Types.SOCKET.AUTH_NEW);
    assert.ok(accA.ok);
    const accB = await call(b, Types.SOCKET.AUTH_NEW);
    assert.ok(accB.ok);
    const created = await call(a, Types.SOCKET.COOP_CREATE, { chapterId: 'ch1' });
    assert.ok(created.ok, created.error);
    assert.ok(created.code && created.code.length === Types.COOP.CODE_LEN);
    assert.ok(created.rules && created.rules.indexOf('永久死亡') !== -1);
    const joined = await call(b, Types.SOCKET.COOP_JOIN, { code: created.code });
    assert.ok(joined.ok, joined.error);
    assert.strictEqual(joined.members.length, 2);
    const early = await call(a, Types.SOCKET.COOP_START);
    assert.ok(early.ok, early.error);
    a.close();
    b.close();
    server.close();
  })();
});
