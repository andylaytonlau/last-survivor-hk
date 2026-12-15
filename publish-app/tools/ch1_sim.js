#!/usr/bin/env node
/**
 * 故事章節平衡量度：腳本玩家（afk / active）逐章跑完，輸出各階段耗時、玩家 vs 隊友擊殺、受傷與死亡。
 *   node tools/ch1_sim.js [chapterNo=1] [seeds=24]
 * 基線：無 AI 隊友（純單人）。ALLIES=2 可覆寫。
 * afk    = 玩家企喺出生點唔郁唔開火 → 必須無法通關（站著不動會死／卡關）
 * active = 玩家瞄準最近星人持續點射、貼身閃避、拉開距離（中等操作）
 */
const fs = require('fs');
const path = require('path');
const { loadGameplay, loadData } = require('../tests/helpers/ttk');

const root = path.join(__dirname, '..');
const STORY = JSON.parse(fs.readFileSync(path.join(root, 'client/data/story.json'), 'utf8'));
const chNo = parseInt(process.argv[2] || '1', 10);
const nSeeds = parseInt(process.argv[3] || '24', 10);
const ch = STORY.chapters.find((c) => c.no === chNo);
if (process.env.CH) Object.assign(ch, JSON.parse(process.env.CH));
const ALLIES = process.env.ALLIES != null ? parseInt(process.env.ALLIES, 10) : 0;

function run(policy, seed) {
  const GZ = loadGameplay();
  const data = loadData();
  let result = null;
  const m = GZ.Battle.createMatch({
    data,
    bus: new GZ.Types.EventBus(),
    seed,
    botCount: ALLIES,
    player: { name: 'sim', base: Object.assign({}, GZ.Types.BALANCE.standardHunter), loadout: GZ.Types.defaultLoadout() },
    onEnd: (r) => (result = r),
    story: { chapter: ch, allies: ALLIES },
  });
  const p = m.player;
  const stageAt = [];
  let lastIdx = -1;
  const allyKills = () => m.hunters.filter((h) => h.isAlly).reduce((s, h) => s + h.kills.alien + h.kills.elite, 0);
  let minHp = 1;
  let lastLook = -1;
  let wall = 0;
  const dt = 1 / 60;
  while (!m.over && wall < 600) {
    m.realTick(dt);
    const S = m.story;
    if (S.idx !== lastIdx) {
      stageAt.push({ idx: S.idx, t: wall, pk: p.kills.alien + p.kills.elite, ak: allyKills() });
      lastIdx = S.idx;
    }
    if (policy !== 'afk' && p.alive && m.introLeft <= 0) {
      let best = null;
      let bd = 1e9;
      for (const e of m.entities) {
        if (e.type !== 'ALIEN' || !e.alive) continue;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      const hold = S.cfg.stages[Math.max(0, S.idx)].type === 'hold';
      const outside = S.marker && Math.hypot(S.marker.x - p.x, S.marker.y - p.y) > S.marker.r - 20;
      if (S.marker && !S.between && (!best || bd > 420 || (hold && outside))) {
        const ang = Math.atan2(S.marker.y - p.y, S.marker.x - p.x);
        m.input.yaw = ang;
        m.setMove(1, 0);
        m.setFire(false);
      } else if (best) {
        if (policy === 'novice') {
          if (Math.floor(wall / 0.35) !== lastLook) {
            lastLook = Math.floor(wall / 0.35);
            m.input.yaw = Math.atan2(best.y - p.y, best.x - p.x);
          }
        } else m.input.yaw = Math.atan2(best.y - p.y, best.x - p.x);
        m.setFire(bd < 520 && m.hasLOS(p.x, p.y, best.x, best.y));
        if (policy === 'novice') {
          m.setMove(hold && outside ? 1 : bd > 480 ? 1 : 0, 0);
          if ((hold && outside) || bd > 480) m.input.yaw = hold && outside ? Math.atan2(S.marker.y - p.y, S.marker.x - p.x) : Math.atan2(best.y - p.y, best.x - p.x);
        } else if (bd < 150) m.setMove(-1, wall % 3 < 1.5 ? 0.6 : -0.6);
        else if (bd > 330) m.setMove(0.7, 0);
        else m.setMove(0, wall % 2 < 1 ? 0.8 : -0.8);
        if (policy !== 'novice') {
          if (bd < 80 && best.tier !== 'minor') m.cmdDodge();
          else if (bd < 55 && Math.floor(wall * 2) % 4 === 0) m.cmdDodge();
        }
      } else {
        m.setMove(0, 0);
        m.setFire(false);
      }
    }
    m.update(dt * m.timeScale());
    wall += dt;
    if (p.alive) minHp = Math.min(minHp, (p.hp + p.liquid) / (p.maxHp + p.liquidMax));
  }
  const clearT = stageAt.map((s, i) => (i + 1 < stageAt.length ? stageAt[i + 1].t - s.t : wall - s.t));
  return {
    cleared: !!(result && result.story && result.story.cleared),
    died: !p.alive,
    time: wall,
    stageSec: clearT.map((x) => +x.toFixed(1)),
    pk: p.kills.alien + p.kills.elite,
    ak: allyKills(),
    dmgTaken: Math.round(m.stats.damageTaken),
    minHp,
    shots: m.stats.shotsFired,
    hits: m.stats.hitsDealt,
    allyLost: result && result.story ? result.story.allyLost : 0,
  };
}

const avg = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const f = (x, n) => (+x).toFixed(n == null ? 1 : n);
console.log('Chapter', ch.no, ch.title, '· allies', ALLIES, '(baseline solo)', '· limit', ch.timeLimit, 's · seeds', nSeeds);
(process.env.POLICIES || 'afk,novice,active').split(',').forEach((policy) => {
  const rs = [];
  for (let s = 1; s <= nSeeds; s++) rs.push(run(policy, 1000 + s * 37));
  const nst = ch.stages.length;
  const stg = [];
  for (let i = 0; i < nst; i++) stg.push(f(avg(rs.map((r) => r.stageSec[i] || 0))));
  console.log(
    policy.padEnd(6),
    'clear', rs.filter((r) => r.cleared).length + '/' + nSeeds,
    '| died', rs.filter((r) => r.died).length,
    '| time avg', f(avg(rs.map((r) => r.time))) + 's',
    '(min ' + f(Math.min(...rs.map((r) => r.time))) + ', max ' + f(Math.max(...rs.map((r) => r.time))) + ')',
    '| stages', stg.join('/'),
    '| kills player', f(avg(rs.map((r) => r.pk))), 'ally', f(avg(rs.map((r) => r.ak))),
    '| dmgTaken', f(avg(rs.map((r) => r.dmgTaken)), 0),
    '| minHP', f(avg(rs.map((r) => r.minHp)) * 100, 0) + '%',
    '| shots/hits', f(avg(rs.map((r) => r.shots)), 0) + '/' + f(avg(rs.map((r) => r.hits)), 0),
    '| allyLost', f(avg(rs.map((r) => r.allyLost)), 2)
  );
});








