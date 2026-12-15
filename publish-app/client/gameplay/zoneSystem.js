(function () {
  const GZ = (window.GZ = window.GZ || {});
  const { lerp, clamp, dist } = GZ.Util;

  /** 8 分鐘電磁縮圈：由 maps.json 的 zone.phases 驅動，每階段隨機偏移圓心（保證新圈包含於舊圈內） */
  function create(map, rng) {
    const z = map.zone;
    const stages = [{ cx: z.center.x, cy: z.center.y, r: z.initialRadius }];
    z.phases.forEach((p) => {
      const prev = stages[stages.length - 1];
      const maxOff = Math.max(0, prev.r - p.radius) * 0.7;
      const ang = rng() * Math.PI * 2;
      const off = rng() * maxOff;
      stages.push({ cx: prev.cx + Math.cos(ang) * off, cy: prev.cy + Math.sin(ang) * off, r: p.radius });
    });
    return { map, phases: z.phases, stages, cur: { cx: stages[0].cx, cy: stages[0].cy, r: stages[0].r }, phaseIdx: -1, shrinking: false, announced: {}, warned: {} };
  }

  function currentCircle(zone, t) {
    let from = zone.stages[0];
    let c = { cx: from.cx, cy: from.cy, r: from.r };
    let phaseIdx = -1;
    let shrinking = false;
    for (let i = 0; i < zone.phases.length; i++) {
      const p = zone.phases[i];
      const a = zone.stages[i];
      const b = zone.stages[i + 1];
      if (t >= p.startSec) {
        const k = clamp((t - p.startSec) / p.shrinkSec, 0, 1);
        c = { cx: lerp(a.cx, b.cx, k), cy: lerp(a.cy, b.cy, k), r: lerp(a.r, b.r, k) };
        phaseIdx = i;
        shrinking = k < 1;
      }
    }
    return { c, phaseIdx, shrinking };
  }

  function nextEvent(zone, t) {
    for (let i = 0; i < zone.phases.length; i++) {
      const p = zone.phases[i];
      if (t < p.startSec) return { label: '縮圈倒數', sec: p.startSec - t, phase: i + 1 };
      if (t < p.startSec + p.shrinkSec) return { label: '電磁縮圈中', sec: p.startSec + p.shrinkSec - t, phase: i + 1 };
    }
    return { label: '最終安全圈', sec: 0, phase: zone.phases.length };
  }

  /** 圈外每秒扣血（佔最大生命百分比）：基礎值 × 當前階段倍率，越後期越痛，逼人入圈 */
  function damagePct(m) {
    const base = m.map.zone.damagePctPerSec;
    const idx = Math.max(0, m.zone.phaseIdx);
    const ph = m.zone.phases[idx];
    return base * ((ph && ph.damageMult) || 1);
  }

  function update(m, dt) {
    const zone = m.zone;
    const res = currentCircle(zone, m.t);
    zone.cur = res.c;
    for (let i = 0; i < zone.phases.length; i++) {
      const left = zone.phases[i].startSec - m.t;
      if (left > 0 && left <= 15 && !zone.warned[i]) {
        zone.warned[i] = true;
        m.announce('15 秒後縮圈（第 ' + (i + 1) + '／' + zone.phases.length + ' 階段）：移向白色安全圈', 'zoneWarn');
      }
    }
    if (res.phaseIdx !== zone.phaseIdx) {
      if (res.phaseIdx >= 0 && !zone.announced[res.phaseIdx]) {
        zone.announced[res.phaseIdx] = true;
        m.announce('黑球發布腦內炸彈界線 — 第 ' + (res.phaseIdx + 1) + ' 階段縮圈', 'zone');
      }
      zone.phaseIdx = res.phaseIdx;
    }
    zone.shrinking = res.shrinking;
    const pct = damagePct(m);
    for (const e of m.entities) {
      if (!e.alive || e.type === 'ALIEN') continue;
      const out = dist(e.x, e.y, zone.cur.cx, zone.cur.cy) > zone.cur.r;
      e.outsideZone = out;
      if (out) {
        e.zoneTick = (e.zoneTick || 0) + dt;
        m.hurt(e, e.maxHp * pct * dt, null, { zone: true });
        if (e.zoneTick > 1) {
          e.zoneTick = 0;
          if (e.isPlayer) m.fxText(e.x, e.y, '縮圈傷害！', '#ff2a55', 0.9, 20, 0, 80);
        }
      }
    }
  }

  function inside(zone, x, y, margin) {
    return dist(x, y, zone.cur.cx, zone.cur.cy) <= zone.cur.r - (margin || 0);
  }

  GZ.Zone = { create, update, nextEvent, inside, currentCircle, damagePct };
})();
