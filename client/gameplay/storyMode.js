(function () {
  const GZ = (window.GZ = window.GZ || {});
  const { dist, angleTo, normAngle, clamp } = GZ.Util;
  const T = GZ.Types;

  const ALLY_KITS = [
    { name: '阿龍', primaryWeaponId: 'gantz_sword', secondaryWeaponId: 'y_gun' },
    { name: '小雪', primaryWeaponId: 'x_gun', secondaryWeaponId: 'y_gun' },
    { name: '阿豪', primaryWeaponId: 'x_shotgun', secondaryWeaponId: null },
  ];

  const say = (m, text) => m.announce(text, null);

  function voice(m, text) {
    if (!text) return;
    say(m, '【黑球】' + text);
    if (m.player) m.sfx('spot', m.player.x, m.player.y, { h: 160, size: 36, color: '#ff2a55', text: 'ゴゴゴ' });
    if (m.onVoice) m.onVoice(text);
  }

  function openPoint(m, cx, cy, r, tries) {
    for (let i = 0; i < (tries || 24); i++) {
      const a = m.rng() * Math.PI * 2;
      const d = Math.sqrt(m.rng()) * r;
      const x = clamp(cx + Math.cos(a) * d, 90, m.map.width - 90);
      const y = clamp(cy + Math.sin(a) * d, 90, m.map.height - 90);
      if (m.pointFree(x, y, 26)) return { x, y };
    }
    return { x: cx, y: cy };
  }

  /** 於指定位置生成一組星人；aggro 放大，令佢哋會主動壓上嚟，唔會企喺度等 */
  function spawnGroup(m, g, fallback) {
    const def = m.data.aliens.types.find((a) => a.id === g.id);
    if (!def) return [];
    const at = g.at || fallback;
    const out = [];
    for (let i = 0; i < (g.n || 1); i++) {
      const p = openPoint(m, at.x, at.y, g.r || 120);
      const ch = m.story.cfg;
      const k = ch.alien || {};
      const tuned = Object.assign({}, def, {
        aggro: def.aggro * (g.aggro || 1.7),
        hp: Math.round(def.hp * (k.hp || 1) * (g.hp || 1)),
        attack: def.attack * (k.atk || 1) * (g.atk || 1),
        speed: def.speed * (k.speed || 1),
      });
      const a = m.spawnAlien(def.tier, true, tuned);
      a.x = p.x;
      a.y = p.y;
      a.home = { x: p.x, y: p.y };
      a.storyTarget = !!g.named;
      a.paired = !!g.named && !!m.story.cfg.stages[m.story.idx] && m.story.cfg.stages[m.story.idx].pairedKill;
      if (g.named) a.name = g.named;
      m.fxRing(p.x, p.y, 60, g.named ? '#ffb000' : '#ff2a55', 0.5);
      out.push(a);
    }
    return out;
  }

  function resolveAllies(m, ch) {
    if (m.storyAllies != null) return Math.max(0, m.storyAllies | 0);
    if (ch.allies != null) return Math.max(0, ch.allies | 0);
    return T.STORY.DEFAULT_ALLIES || 0;
  }

  function attach(m, cfg) {
    const ch = cfg.chapter;
    const S = {
      cfg: ch,
      idx: -1,
      stageT: 0,
      done: false,
      started: false,
      spawned: [],
      held: 0,
      waveAt: 0,
      firedEvents: {},
      marker: null,
      clearedStages: 0,
      allyLost: 0,
      allyTotal: 0,
      collected: 0,
      collectPts: [],
      pairedDeadline: 0,
      pairedArmed: false,
      deaths: [],
      hostDriven: !!cfg.coop,
    };
    m.story = S;
    m.storyAllies = cfg.allies != null ? cfg.allies : resolveAllies(m, ch);
    m.dur = ch.timeLimit;
    m.player.team = 'gantz';
    const start = ch.start;
    m.player.x = start.x;
    m.player.y = start.y;
    const first = ch.stages[0];
    const fp = first.marker || first.focus || (first.points && first.points[0]) || start;
    m.player.facing = angleTo(start.x, start.y, fp.x, fp.y);
    const allies = m.hunters.filter((h) => !h.isPlayer);
    const want = Math.min(allies.length, m.storyAllies);
    allies.slice(want).forEach((h) => {
      h.alive = false;
      m.entities.splice(m.entities.indexOf(h), 1);
      m.hunters.splice(m.hunters.indexOf(h), 1);
    });
    allies.slice(0, want).forEach((h, i) => {
      const kit = ALLY_KITS[i % ALLY_KITS.length];
      h.team = 'gantz';
      h.isAlly = true;
      h.name = kit.name;
      h.base = Object.assign({}, T.BALANCE.standardHunter);
      h.loadout = { suitId: 'gantz_suit', primaryWeaponId: kit.primaryWeaponId, secondaryWeaponId: kit.secondaryWeaponId, vehicleId: null };
      m.recalc(h);
      h.hp = h.maxHp;
      h.liquid = h.liquidMax;
      const p = openPoint(m, start.x, start.y, 130);
      h.x = p.x;
      h.y = p.y;
      h.ai.engageAt = 0;
    });
    S.allyTotal = want;
    if (cfg.coopRoster) {
      S.coopRoster = cfg.coopRoster.slice();
      S.coopAlive = cfg.coopRoster.filter((r) => r.alive !== false).length;
    }
    m.schedule(0.2, () => beginStage(m, 0));
  }

  function beginStage(m, i) {
    const S = m.story;
    if (m.over) return;
    S.idx = i;
    S.between = false;
    S.stageT = 0;
    S.spawned = [];
    S.held = 0;
    S.rushSaid = false;
    S.rushAt = 0;
    S.waveAt = 0;
    S.firedEvents = {};
    S.collected = 0;
    S.collectPts = [];
    S.pairedDeadline = 0;
    S.pairedArmed = false;
    const st = S.cfg.stages[i];
    S.marker = st.marker ? { x: st.marker.x, y: st.marker.y, r: st.marker.r || 150 } : null;
    if (st.type === 'collect' && st.points) {
      S.collectPts = st.points.map((p) => ({ x: p.x, y: p.y, r: p.r || 90, taken: false }));
      const first = S.collectPts[0];
      if (first) S.marker = { x: first.x, y: first.y, r: first.r, kind: 'collect' };
    }
    m.feedMsg('【' + (i + 1) + '／' + S.cfg.stages.length + '】' + st.title);
    if (st.voice) voice(m, st.voice);
    else if (st.say) say(m, st.say);
    (st.spawn || []).forEach((g) => S.spawned.push(...spawnGroup(m, g, st.focus || S.marker || S.cfg.start)));
    if (m.onStoryProgress) m.onStoryProgress({ kind: 'stage', idx: i });
  }

  function runEvents(m, st, progress) {
    const S = m.story;
    (st.events || []).forEach((ev, i) => {
      if (S.firedEvents[i]) return;
      const hit = (ev.t != null && S.stageT >= ev.t) || (ev.progress != null && progress >= ev.progress);
      if (!hit) return;
      S.firedEvents[i] = true;
      if (ev.text) say(m, ev.text);
      if (ev.sfx && m.player) m.sfx(ev.sfx, m.player.x, m.player.y, { h: 150, size: 40, color: '#ff2a55' });
      if (ev.shake) m.shake(ev.shake);
      (ev.spawn || []).forEach((g) => S.spawned.push(...spawnGroup(m, g, st.focus || S.marker || S.cfg.start)));
    });
  }

  function aliveSpawned(S) {
    let n = 0;
    for (const a of S.spawned) if (a.alive) n++;
    return n;
  }

  function namedAlive(S) {
    return S.spawned.filter((a) => a.alive && a.storyTarget);
  }

  function stageProgress(m, st) {
    const S = m.story;
    if (st.type === 'hold') return clamp(S.held / st.hold, 0, 1);
    if (st.type === 'reach') {
      const d = dist(m.player.x, m.player.y, S.marker.x, S.marker.y);
      return clamp(1 - Math.max(0, d - S.marker.r) / Math.max(1, dist(S.cfg.start.x, S.cfg.start.y, S.marker.x, S.marker.y)), 0, 1);
    }
    if (st.type === 'collect') {
      const need = st.need || S.collectPts.length || 1;
      return clamp(S.collected / need, 0, 1);
    }
    const total = S.spawned.length || 1;
    return clamp(1 - aliveSpawned(S) / total, 0, 1);
  }

  function completeStage(m) {
    const S = m.story;
    S.clearedStages++;
    const last = S.idx >= S.cfg.stages.length - 1;
    m.fxRing(m.player.x, m.player.y, 120, '#ffd700', 0.8);
    m.sfx('win', m.player.x, m.player.y, { h: 150, size: 40, color: '#ffd700', text: last ? '任務完成' : '區域肅清' });
    S.marker = null;
    if (S.cfg.stages[S.idx].type === 'hold') {
      for (const a of S.spawned) {
        if (!a.alive) continue;
        a.alive = false;
        a.deadAt = m.t;
        m.fxRing(a.x, a.y, a.r * 2, '#9aa0b4', 0.4);
      }
    }
    if (last) {
      S.done = true;
      say(m, S.cfg.outro || '任務完成。黑球正在計算得分。');
      voice(m, '任務完成。計算得分。');
      m.slowTime(1.2, 0.35);
      m.schedule(1.8, () => m.finish('clear'));
    } else {
      const delay = S.cfg.stages[S.idx].gap != null ? S.cfg.stages[S.idx].gap : 2.6;
      const next = S.idx + 1;
      S.between = true;
      m.schedule(delay, () => beginStage(m, next));
    }
    if (m.onStoryProgress) m.onStoryProgress({ kind: 'stageClear', idx: S.idx, cleared: S.clearedStages });
  }

  function updateCollect(m, st) {
    const S = m.story;
    const p = m.player;
    if (!p.alive) return;
    let next = null;
    for (const pt of S.collectPts) {
      if (pt.taken) continue;
      if (!next) next = pt;
      if (dist(p.x, p.y, pt.x, pt.y) <= pt.r + p.r) {
        pt.taken = true;
        S.collected++;
        m.fxRing(pt.x, pt.y, 80, '#00f0ff', 0.7);
        m.sfx('win', pt.x, pt.y, { h: 100, size: 28, color: '#00f0ff', text: '碎片' });
        say(m, '信號碎片 ' + S.collected + '／' + (st.need || S.collectPts.length));
        if (m.onStoryProgress) m.onStoryProgress({ kind: 'collect', n: S.collected });
      }
    }
    if (next && !next.taken) S.marker = { x: next.x, y: next.y, r: next.r, kind: 'collect' };
    else if (S.collected >= (st.need || S.collectPts.length)) S.marker = null;
  }

  function updatePaired(m, st) {
    if (!st.pairedKill) return;
    const S = m.story;
    const named = S.spawned.filter((a) => a.storyTarget);
    const dead = named.filter((a) => !a.alive);
    const alive = named.filter((a) => a.alive);
    if (dead.length >= 1 && alive.length >= 1) {
      if (!S.pairedArmed) {
        S.pairedArmed = true;
        S.pairedDeadline = m.t + st.pairedKill;
        say(m, '連殺窗口！' + st.pairedKill + ' 秒內擊殺剩餘雙子！');
        voice(m, '連續擊殺。');
      } else if (m.t > S.pairedDeadline) {
        S.pairedArmed = false;
        alive.forEach((a) => {
          a.hp = a.maxHp;
          a.flash = 0.3;
          a.flashMax = 0.3;
          a.flashTint = 'gold';
          m.fxRing(a.x, a.y, a.r * 3, '#ffb000', 0.6);
        });
        // 復活已死雙子
        dead.forEach((a) => {
          a.alive = true;
          a.hp = a.maxHp;
          a.deadAt = 0;
          m.fxRing(a.x, a.y, a.r * 3, '#ff2a55', 0.7);
        });
        say(m, '雙子再生！必須連續擊殺。');
        voice(m, '失敗。再生。');
      }
    } else if (alive.length === 0 && dead.length >= 2) {
      S.pairedArmed = false;
    }
  }

  /** 最後 60 秒每秒一響；歸零唔喺度結算（交 expire） */
  function tickClock(m) {
    const S = m.story;
    if (!S || S.done || m.over || !m.player || !m.player.alive) return;
    const left = m.dur - m.t;
    if (left <= 0 || left > 60) return;
    const sec = Math.ceil(left);
    if (S.beepSec === sec) return;
    S.beepSec = sec;
    m.sound(sec <= 10 ? 'countdownHot' : 'countdown', m.player.x, m.player.y);
  }

  /** 任務時限歸零：黑球宣佈失敗，再交 story 結算（failOutro）。已通關或陣亡中唔覆蓋。 */
  function expire(m) {
    if (m.over) return;
    const S = m.story;
    if (!S || S.done || m.pendingDeath) return;
    if (m.player && !m.player.alive) return;
    say(m, '時限已過，任務失敗。');
    voice(m, '時限已過。失敗。');
    if (m.player) m.sound('countdownEnd', m.player.x, m.player.y);
    m.finish('timeout');
  }

  function update(m, dt) {
    const S = m.story;
    if (m.over || !S) return;
    tickClock(m);
    if (S.between || S.done || S.idx < 0) return;
    const st = S.cfg.stages[S.idx];
    if (!st) return;
    S.stageT += dt;
    const p = m.player;

    for (const h of m.hunters) {
      if (h.isAlly && !h.alive && !h.lossShown) {
        h.lossShown = true;
        S.allyLost++;
        S.deaths.push(h.name);
        say(m, h.name + ' 犧牲了…');
        voice(m, h.name + '，出局。');
      }
    }
    if (p && !p.alive && !S.playerDeathShown) {
      S.playerDeathShown = true;
      S.deaths.push(p.name);
      say(m, (S.cfg.deathBeat || '你陣亡了。永久死亡。'));
    }

    if (st.type === 'hold' && S.marker) {
      const inside = p.alive && dist(p.x, p.y, S.marker.x, S.marker.y) <= S.marker.r + p.r;
      S.held = clamp(S.held + (inside ? dt : -dt * 0.5), 0, st.hold);
      if (st.waveEvery && S.stageT >= S.waveAt && aliveSpawned(S) < (st.cap || 12)) {
        S.waveAt = S.stageT + st.waveEvery;
        const types = st.waveTypes || ['minor_oni'];
        const id = types[Math.floor(m.rng() * types.length)];
        const a = m.rng() * Math.PI * 2;
        const ring = st.ringR || S.marker.r + 330;
        const at = { x: S.marker.x + Math.cos(a) * ring, y: S.marker.y + Math.sin(a) * ring };
        S.spawned.push(...spawnGroup(m, { id, n: st.waveN || 3, r: 90 }, at));
        if (m.rng() < 0.5) m.sfx('spot', at.x, at.y, { h: 80, size: 26, color: '#ff2a55' });
      }
    }

    if (st.type === 'collect') updateCollect(m, st);
    updatePaired(m, st);
    if (st.type === 'purge' && S.stageT > 35 && p.alive && allEventsFired(S, st)) rushRemnants(m, S, p);

    const prog = stageProgress(m, st);
    runEvents(m, st, prog);

    if (st.limit && S.stageT > st.limit) {
      say(m, '時限已過，任務失敗。');
      voice(m, '時限已過。失敗。');
      m.finish('failed');
      return;
    }

    if (S.marker && m.t >= S.markFxAt) {
      S.markFxAt = m.t + 0.5;
      const k = st.type === 'hold' ? S.held / st.hold : st.type === 'collect' ? prog : 0;
      const col = st.type === 'hold' ? (k > 0.66 ? '#6dff9c' : '#ffd700') : st.type === 'collect' ? '#00f0ff' : '#00f0ff';
      m.fxBeam(S.marker.x, S.marker.y, S.marker.x, S.marker.y, 10, col, 0.7, 0, 340);
      m.fxRing(S.marker.x, S.marker.y, S.marker.r, col, 0.55);
    }
    if (st.type === 'collect') {
      for (const pt of S.collectPts) {
        if (pt.taken) continue;
        if (m.t >= (pt.fxAt || 0)) {
          pt.fxAt = m.t + 0.55;
          m.fxRing(pt.x, pt.y, pt.r, '#00f0ff', 0.5);
        }
      }
    }

    let done = false;
    if (st.type === 'purge') done = S.spawned.length > 0 && aliveSpawned(S) === 0 && allEventsFired(S, st);
    else if (st.type === 'hold') done = S.held >= st.hold;
    else if (st.type === 'reach') done = dist(p.x, p.y, S.marker.x, S.marker.y) <= S.marker.r + p.r && (!st.clearFirst || aliveSpawned(S) === 0);
    else if (st.type === 'collect') done = S.collected >= (st.need || S.collectPts.length) && allEventsFired(S, st);
    if (done) completeStage(m);
  }

  /** 肅清尾聲：剩餘星人被追蹤信號鎖定，主動朝玩家壓上，避免滿街追最後一兩隻 */
  function rushRemnants(m, S, p) {
    if (m.t < (S.rushAt || 0)) return;
    S.rushAt = m.t + 1.2;
    const left = S.spawned.filter((a) => a.alive);
    if (left.length === 0 || left.length > 3) return;
    if (!S.rushSaid) {
      S.rushSaid = true;
      say(m, '黑球：「剩下的獵物，正在靠近。」');
    }
    left.forEach((a) => {
      a.target = p;
      m.goTo(a, p.x, p.y);
    });
  }

  function allEventsFired(S, st) {
    const evs = st.events || [];
    for (let i = 0; i < evs.length; i++) if (!S.firedEvents[i]) return false;
    return true;
  }

  function hud(m) {
    const S = m.story;
    const p = m.player;
    const idx = Math.max(0, Math.min(S.idx, S.cfg.stages.length - 1));
    const st = S.cfg.stages[idx];
    const missionLeft = Math.max(0, (m.dur || 0) - m.t);
    const base = {
      chapter: S.cfg.title,
      chapterNo: S.cfg.no,
      stage: idx + 1,
      stages: S.cfg.stages.length,
      allies: m.hunters.filter((h) => h.isAlly && h.alive).length,
      alliesTotal: S.allyTotal,
      between: !!S.between,
      done: S.done,
      pairedLeft: S.pairedArmed ? Math.max(0, S.pairedDeadline - m.t) : null,
      coopAlive: S.coopAlive,
      missionLeft,
      missionUrgent: missionLeft > 0 && missionLeft <= 60,
    };
    if (S.idx < 0 || S.between || S.done) return Object.assign(base, { title: S.done ? '任務完成' : S.idx < 0 ? '傳送完成…' : '區域肅清・下一區域準備中…', hint: '', progress: S.done || S.between ? 1 : 0, label: '', marker: null, named: [] });
    const prog = stageProgress(m, st);
    let label = '';
    if (st.type === 'purge') {
      label = '剩餘星人 ' + aliveSpawned(S) + ' / ' + S.spawned.length;
      if (S.pairedArmed) label += '・連殺 ' + Math.ceil(Math.max(0, S.pairedDeadline - m.t)) + 's';
    } else if (st.type === 'hold') label = '佔領 ' + Math.floor(S.held) + ' / ' + st.hold + ' 秒' + (S.marker && dist(p.x, p.y, S.marker.x, S.marker.y) > S.marker.r + p.r ? '・回到圈內！' : '');
    else if (st.type === 'collect') label = '碎片 ' + S.collected + ' / ' + (st.need || S.collectPts.length);
    else label = '前往標記點';
    let marker = null;
    if (S.marker) marker = { x: S.marker.x, y: S.marker.y, r: S.marker.r, d: dist(p.x, p.y, S.marker.x, S.marker.y), bearing: normAngle(angleTo(p.x, p.y, S.marker.x, S.marker.y) - m.aim.yaw), kind: st.type };
    const named = namedAlive(S).map((a) => ({ name: a.name, hp: a.hp / a.maxHp }));
    return Object.assign(base, { title: st.title, hint: st.hint || '', progress: prog, label, marker, named, stageLeft: st.limit ? Math.max(0, st.limit - S.stageT) : null });
  }

  function decorateResult(m, reason, result) {
    const S = m.story;
    const P = T.POINTS;
    const k = result.kills;
    const cleared = reason === 'clear' && result.survived;
    result.story = {
      chapterId: S.cfg.id,
      chapterNo: S.cfg.no,
      title: S.cfg.title,
      cleared,
      stagesCleared: S.clearedStages,
      stages: S.cfg.stages.length,
      allyLost: S.allyLost,
      allyTotal: S.allyTotal,
      reward: S.cfg.reward,
      outro: cleared ? S.cfg.outro || '' : S.cfg.failOutro || '任務失敗。',
      deathBeat: result.died ? S.cfg.deathBeat || '' : '',
      deaths: S.deaths.slice(),
    };
    result.placement = 1;
    const c = result.captures || { alien: 0, elite: 0, hunter: 0 };
    result.earnedPoints =
      k.alien * P.alien +
      k.elite * P.elite +
      (c.alien || 0) * P.captureAlien +
      (c.elite || 0) * P.captureElite +
      (cleared ? S.cfg.reward : 0);
  }

  /** 房主／伺服器推送進度：落後客戶端可跳到同一階段（最小同步） */
  function applyProgress(m, payload) {
    const S = m.story;
    if (!S || !payload) return;
    if (payload.kind === 'stage' && payload.idx != null && payload.idx > S.idx && !S.done) {
      S.between = false;
      beginStage(m, payload.idx);
    }
    if (payload.kind === 'coopAlive' && payload.n != null) S.coopAlive = payload.n;
  }

  GZ.Story = { attach, update, hud, decorateResult, applyProgress, resolveAllies, expire };
})();
