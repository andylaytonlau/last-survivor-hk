const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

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
        botCount: 0,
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

const ch1 = STORY.chapters[0];

test('任務鐘：開局大字倒數未入最後 60 秒', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 3, { story: { chapter: ch1, allies: 0 } });
  settleIntro(m);
  for (let i = 0; i < 20; i++) {
    m.player.hp = m.player.maxHp;
    m.update(1 / 60);
  }
  const st = m.snapshot().story;
  assert.ok(st, 'story hud');
  assert.ok(st.missionLeft > 300, 'ch1 限時應仲好長 ' + st.missionLeft);
  assert.strictEqual(st.missionUrgent, false);
  assert.ok(Math.abs(st.missionLeft - (m.dur - m.t)) < 0.05);
});

test('任務鐘：最後 60 秒每秒音效，歸零接 failOutro', () => {
  const GZ = loadGameplay();
  const { m, getResult } = newMatch(GZ, 8, { story: { chapter: ch1, allies: 0 } });
  const sounds = [];
  m.onSound = (k) => sounds.push(k);
  settleIntro(m);
  m.t = m.dur - 2.25;
  let guard = 0;
  while (!m.over && guard++ < 400) {
    m.player.hp = m.player.maxHp;
    m.player.alive = true;
    m.update(1 / 60);
  }
  assert.ok(m.over, 'should end');
  const r = getResult();
  assert.strictEqual(r.reason, 'timeout');
  assert.strictEqual(r.story.cleared, false);
  assert.strictEqual(r.story.outro, ch1.failOutro);
  assert.ok(r.story.outro.length > 0);
  const hot = sounds.filter((k) => k === 'countdownHot');
  assert.ok(hot.length >= 2, 'last seconds beep ' + sounds.join(','));
  assert.ok(sounds.includes('countdownEnd'), 'zero sting');
  assert.ok(!sounds.includes('countdown'), 'under 10s uses hot tick only');
});

test('任務鐘：60 秒外用 countdown，10 秒內改 countdownHot', () => {
  const GZ = loadGameplay();
  const { m } = newMatch(GZ, 9, { story: { chapter: ch1, allies: 0 } });
  const sounds = [];
  m.onSound = (k) => sounds.push(k);
  settleIntro(m);
  m.t = m.dur - 12.2;
  for (let i = 0; i < 60 * 3 && !m.over; i++) {
    m.player.hp = m.player.maxHp;
    m.update(1 / 60);
  }
  assert.ok(sounds.includes('countdown'), sounds.join(','));
  assert.ok(sounds.includes('countdownHot'), sounds.join(','));
  const st = m.snapshot().story;
  assert.strictEqual(st.missionUrgent, true);
  assert.ok(st.missionLeft < 10);
});

test('任務鐘：已通關或陣亡中，歸零唔覆蓋結算', () => {
  const GZ = loadGameplay();
  const cleared = newMatch(GZ, 11, { story: { chapter: ch1, allies: 0 } });
  settleIntro(cleared.m);
  cleared.m.story.done = true;
  cleared.m.t = cleared.m.dur + 2;
  cleared.m.update(1 / 60);
  assert.strictEqual(cleared.m.over, false);
  assert.strictEqual(cleared.getResult(), null);

  const dead = newMatch(GZ, 12, { story: { chapter: ch1, allies: 0 } });
  settleIntro(dead.m);
  dead.m.player.alive = false;
  dead.m.pendingDeath = true;
  dead.m.t = dead.m.dur + 1;
  dead.m.update(1 / 60);
  assert.strictEqual(dead.m.over, false, 'death settlement keeps the clock from stealing the result');
});

test('大逃殺時限到仍然 timeout，冇 story 結算', () => {
  const GZ = loadGameplay();
  const { m, getResult } = newMatch(GZ, 4, { botCount: 1 });
  settleIntro(m);
  m.t = m.dur - 0.02;
  let guard = 0;
  while (!m.over && guard++ < 30) {
    m.player.hp = m.player.maxHp;
    m.update(1 / 60);
  }
  assert.strictEqual(getResult().reason, 'timeout');
  assert.ok(!getResult().story);
});

test('HUD 大字鐘貼頂、最後 60 秒紅脈動，音效有 countdown', () => {
  const hud = fs.readFileSync(path.join(root, 'client/ui/battleHUD.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'client/ui/styles.css'), 'utf8');
  const audio = fs.readFileSync(path.join(root, 'client/input/audio.js'), 'utf8');
  assert.match(hud, /id="h-clock"/);
  assert.match(hud, /missionUrgent/);
  assert.match(css, /clockPulse/);
  assert.match(css, /\.mission-clock\.urgent b/);
  assert.match(css, /#hud\.story \.hud-chip\.time/);
  assert.match(audio, /countdownHot/);
  assert.match(audio, /countdownEnd/);
});
