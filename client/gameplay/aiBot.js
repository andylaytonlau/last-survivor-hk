(function () {
  const GZ = (window.GZ = window.GZ || {});
  const { dist, angleTo, clamp, segRect } = GZ.Util;
  const PACE = GZ.Types.PACE;

  function pointInZone(m, margin) {
    const z = m.zone.cur;
    const a = m.rng() * Math.PI * 2;
    const r = Math.max(40, (z.r - margin) * Math.sqrt(m.rng()));
    return { x: clamp(z.cx + Math.cos(a) * r, 80, m.map.width - 80), y: clamp(z.cy + Math.sin(a) * r, 80, m.map.height - 80) };
  }

  function weaponReach(m, e) {
    const spec = GZ.Skills.basicSpec(m, e);
    return spec ? spec.range : 60;
  }

  function trySkills(m, e, tgt, hpFrac) {
    const S = GZ.Skills;
    const d = dist(e.x, e.y, tgt.x, tgt.y);
    const aim = { ent: tgt, x: tgt.x, y: tgt.y };
    const bigTarget = tgt.type !== 'ALIEN' || tgt.tier === 'elite';
    const Q = S.skillFor(m, e, 'Q');
    if (Q && m.t >= e.cd.Q && bigTarget && m.rng() < 0.6) {
      const type = Q.skill.type;
      const reach = type === 'sword_slash' ? 230 : Q.gear.range * 0.92;
      if (d <= reach && S.cast(m, e, 'Q', aim)) return;
    }
    const W = S.skillFor(m, e, 'W');
    if (W && m.t >= e.cd.W && m.rng() < 0.6) {
      const type = W.skill.type;
      let ok = false;
      if (type === 'y_capture') ok = d <= W.gear.range * 0.85 && (bigTarget || tgt.hp / tgt.maxHp < 0.55);
      else if (type === 'sword_slash') ok = d <= 230 && bigTarget;
      else if (type === 'beam') ok = d <= W.skill.length * 0.9 && bigTarget;
      if (ok && S.cast(m, e, 'W', aim)) return;
    }
    const E = S.skillFor(m, e, 'E');
    if (E && m.t >= e.cd.E && hpFrac < 0.45 && tgt.type !== 'ALIEN' && d < 320 && m.rng() < 0.5) {
      S.cast(m, e, 'E', aim);
      return;
    }
    const R = S.skillFor(m, e, 'R');
    if (R && m.t >= e.cd.R && !e.st.vehicle && tgt.type !== 'ALIEN' && d > 260 && d < 700 && m.rng() < 0.3) S.cast(m, e, 'R', aim);
  }

  function initBot(m, e) {
    const ai = e.ai;
    if (ai.engageAt != null) return;
    const roll = m.rng();
    // 再減「傻衝」：更多 passive／balanced，engage 更晚，initiative 間接被 style 壓低
    ai.style = roll < 0.42 ? PACE.styles.passive : roll < 0.84 ? PACE.styles.balanced : PACE.styles.hunter;
    ai.ignore = {};
    ai.engageAt = PACE.engageFrom + 8 + m.rng() * (PACE.engageSpread + 12);
    ai.alert = 0.75 + m.rng() * 0.4;
    ai.dodgeSkill = 0.22 + m.rng() * 0.45;
    ai.strafeDir = m.rng() < 0.5 ? 1 : -1;
    ai.strafeUntil = 0;
    ai.reactUntil = 0;
    ai.dodgeReadyAt = 0;
    ai.reflexAt = 0;
    // 由已抽出嘅隨機數衍生，避免改變整場 rng 序列（TTK 基準測試依賴固定種子）
    ai.flanker = ai.style !== PACE.styles.passive && (ai.alert * 100) % 1 < 0.65;
    ai.flankSide = -ai.strafeDir;
    ai.coverUntil = 0;
  }

  /** 揀獵人目標：集火殘血、撿便宜打正同星人糾纏嘅對手、懸賞目標加權；唔係單純打最近嗰個 */
  function pickHunterTarget(m, e, range) {
    let best = null;
    let bs = range;
    for (const o of m.entities) {
      if (!o.alive || o.type === 'ALIEN' || !m.isEnemy(e, o) || !m.canSee(e, o)) continue;
      const d = dist(e.x, e.y, o.x, o.y) - o.r;
      if (d > range * 1.2) continue;
      const frac = (o.hp + o.liquid * 0.6) / (o.maxHp + o.liquidMax * 0.6);
      let s = d;
      if (frac < 0.45) s -= 130;
      if (o.target && o.target.type === 'ALIEN' && o.target.alive && dist(o.x, o.y, o.target.x, o.target.y) < 260) s -= 90;
      if (o.streak >= 3) s -= 70;
      if (e.target === o) s -= 60;
      if (s < bs) {
        bs = s;
        best = o;
      }
    }
    return best;
  }

  /** 搵一個可以擋住威脅視線、又唔喺其他建築內嘅掩體位（建築背面） */
  function findCover(m, e, from, maxD) {
    let best = null;
    let bd = Infinity;
    for (const o of m.map.obstacles) {
      const cx = o.x + o.w / 2;
      const cy = o.y + o.h / 2;
      const half = Math.hypot(o.w, o.h) / 2;
      if (dist(e.x, e.y, cx, cy) > maxD + half) continue;
      const a = angleTo(from.x, from.y, cx, cy);
      const reach = half + 46;
      const px = clamp(cx + Math.cos(a) * reach, 60, m.map.width - 60);
      const py = clamp(cy + Math.sin(a) * reach, 60, m.map.height - 60);
      if (!m.pointFree(px, py, 20) || !GZ.Zone.inside(m.zone, px, py, 60)) continue;
      if (m.hasLOS(from.x, from.y, px, py)) continue;
      const d = dist(e.x, e.y, px, py);
      if (d < bd) {
        bd = d;
        best = { x: px, y: py };
      }
    }
    return best;
  }

  /** 弧線包抄：逼近時偏離正面，繞到對手側面先貼近，令對手要轉身 */
  function flankMove(m, e, tgt, reach, d) {
    const ai = e.ai;
    const ang = angleTo(tgt.x, tgt.y, e.x, e.y);
    const off = ai.flankSide * Math.min(0.95, 0.3 + d / 1000);
    const rr = Math.max(reach * 0.85, 60);
    const tx = clamp(tgt.x + Math.cos(ang + off) * rr, 80, m.map.width - 80);
    const ty = clamp(tgt.y + Math.sin(ang + off) * rr, 80, m.map.height - 80);
    if (!m.pointFree(tx, ty, 14) || !GZ.Zone.inside(m.zone, tx, ty, 60)) {
      ai.flankSide = -ai.flankSide;
      m.goTo(e, tgt.x, tgt.y);
      return;
    }
    m.goTo(e, tx, ty);
  }

  /** 故事模式友軍（Gantz 小隊）：跟隊長、優先打玩家附近嘅星人、殘血靠回隊長 */
  function allyThink(m, e) {
    const ai = e.ai;
    initBot(m, e);
    const lead = m.player;
    const hpFrac = (e.hp + e.liquid * 0.6) / (e.maxHp + e.liquidMax * 0.6);
    if (e.target && (!e.target.alive || dist(e.x, e.y, e.target.x, e.target.y) > 640)) e.target = null;
    if (hpFrac < 0.35 && lead.alive) {
      e.target = null;
      ai.state = 'regroup';
      m.goTo(e, lead.x + (m.rng() - 0.5) * 120, lead.y + (m.rng() - 0.5) * 120);
      if (m.t >= e.cd.E) GZ.Skills.cast(m, e, 'E', {});
      return;
    }
    if (!e.target) {
      const near = lead.alive ? lead : e;
      e.target = m.nearestEnemy(e, 560, (o) => o.type === 'ALIEN' && dist(o.x, o.y, near.x, near.y) < 700);
    }
    if (e.target) {
      const reach = Math.max(36, weaponReach(m, e) * 0.78);
      const d = dist(e.x, e.y, e.target.x, e.target.y) - e.target.r;
      if (d > reach || !m.hasLOS(e.x, e.y, e.target.x, e.target.y)) m.goTo(e, e.target.x, e.target.y);
      else e.path = [];
      ai.state = 'assist';
      trySkills(m, e, e.target, hpFrac);
    } else if (lead.alive && dist(e.x, e.y, lead.x, lead.y) > 230) {
      ai.state = 'follow';
      const a = m.rng() * Math.PI * 2;
      m.goTo(e, lead.x + Math.cos(a) * 130, lead.y + Math.sin(a) * 130);
    } else {
      ai.state = 'idle';
      e.path = [];
    }
  }

  /** 戰鬥位移：遠程獵人橫移＋保持距離，近戰獵人貼身後繞圈；令對手有走位、可閃避，而唔係企喺度對射 */
  function fightMove(m, e, tgt, reach, d) {
    const ai = e.ai;
    const spec = GZ.Skills.basicSpec(m, e);
    const melee = spec && spec.type === 'melee';
    const ang = angleTo(e.x, e.y, tgt.x, tgt.y);
    if (m.t >= ai.strafeUntil) {
      ai.strafeDir = m.rng() < 0.5 ? 1 : -1;
      ai.strafeUntil = m.t + 0.9 + m.rng() * 1.1;
    }
    let tx;
    let ty;
    if (!melee && d < reach * 0.42) {
      tx = e.x - Math.cos(ang) * 110 + Math.cos(ang + Math.PI / 2) * ai.strafeDir * 40;
      ty = e.y - Math.sin(ang) * 110 + Math.sin(ang + Math.PI / 2) * ai.strafeDir * 40;
    } else {
      const k = melee ? 55 : 95;
      tx = e.x + Math.cos(ang + Math.PI / 2) * ai.strafeDir * k;
      ty = e.y + Math.sin(ang + Math.PI / 2) * ai.strafeDir * k;
    }
    tx = clamp(tx, 80, m.map.width - 80);
    ty = clamp(ty, 80, m.map.height - 80);
    if (!GZ.Path.lineClear(m.grid, e.x, e.y, tx, ty) || !GZ.Zone.inside(m.zone, tx, ty, 40)) {
      ai.strafeDir = -ai.strafeDir;
      ai.strafeUntil = m.t + 0.8;
      e.path = [];
      return;
    }
    e.path = [{ x: tx, y: ty }];
  }

  function updateBot(m, e, dt) {
    const ai = e.ai;
    initBot(m, e);
    if (m.t < ai.nextThink) return;
    ai.nextThink = m.t + 0.22 + m.rng() * 0.15;
    if (e.team) return allyThink(m, e);
    const z = m.zone.cur;
    const dz = dist(e.x, e.y, z.cx, z.cy);
    const margin = m.zone.shrinking ? 170 : 90;
    const hpFrac = (e.hp + e.liquid * 0.6) / (e.maxHp + e.liquidMax * 0.6);
    const R = GZ.Skills.skillFor(m, e, 'R');

    if (dz > z.r - margin) {
      const p = { x: z.cx + (m.rng() - 0.5) * z.r * 0.5, y: z.cy + (m.rng() - 0.5) * z.r * 0.5 };
      e.target = null;
      m.goTo(e, p.x, p.y);
      ai.state = 'zone';
      if (R && dz > z.r + 60 && m.t >= e.cd.R && !e.st.vehicle) GZ.Skills.cast(m, e, 'R', {});
      return;
    }

    if (e.target && (!e.target.alive || !m.canSee(e, e.target) || dist(e.x, e.y, e.target.x, e.target.y) > (e.target.type === 'ALIEN' ? 700 : 520))) e.target = null;

    if (ai.state === 'cover' && m.t < ai.coverUntil && e.path.length) return;
    if (m.supply) {
      const sd = dist(e.x, e.y, m.supply.x, m.supply.y);
      const engaged = e.target && e.target.type !== 'ALIEN' && dist(e.x, e.y, e.target.x, e.target.y) < 260;
      if (!engaged && sd < 950 && (hpFrac < 0.85 || sd < 520 || ai.style === PACE.styles.hunter) && sd / e.speed < m.supply.until - m.t) {
        e.target = null;
        ai.state = 'supply';
        m.goTo(e, m.supply.x, m.supply.y);
        return;
      }
    }

    const gate = m.t >= ai.engageAt;
    const late = m.t >= PACE.lateGameSec;
    const range = (m.t < 120 ? 200 : m.t < 240 ? 300 : 430) * ai.alert * ai.style.range;
    const retal = e.lastHitBy && e.lastHitBy.type !== 'ALIEN' && e.lastHitBy.alive && m.t - (e.lastHitAt || -99) < 4 && m.canSee(e, e.lastHitBy) ? e.lastHitBy : null;
    const enemyHunter = gate ? retal || pickHunterTarget(m, e, range) : null;
    if (enemyHunter) {
      const theirFrac = (enemyHunter.hp + enemyHunter.liquid * 0.6) / (enemyHunter.maxHp + enemyHunter.liquidMax * 0.6);
      let engage = e.target === enemyHunter || retal === enemyHunter;
      if (!engage && m.t >= (ai.ignore[enemyHunter.id] || 0)) {
        const p = Math.min(0.95, ai.style.initiative * (late ? 1.7 : 1) * (theirFrac < 0.4 ? 1.8 : 1) * (e.level >= enemyHunter.level - 1 ? 1 : 0.5));
        engage = hpFrac > 0.5 && m.rng() < p;
        if (!engage) ai.ignore[enemyHunter.id] = m.t + 9;
      }
      if (engage && hpFrac > 0.55) {
        if (e.target !== enemyHunter) {
          ai.reactUntil = m.t + PACE.reactSec * (0.9 + m.rng() * 0.7);
          if (enemyHunter.isPlayer) m.sfx('spot', e.x, e.y, { h: e.r * 3 + 34, size: 32, color: '#ff2a55' });
        }
        e.target = enemyHunter;
        ai.state = 'fight';
      } else if (engage && hpFrac <= 0.55) {
        const a = angleTo(enemyHunter.x, enemyHunter.y, e.x, e.y);
        e.target = null;
        const cover = findCover(m, e, enemyHunter, 420);
        if (cover) {
          m.goTo(e, cover.x, cover.y, true);
          ai.state = 'cover';
          ai.coverUntil = m.t + 3.5;
        } else {
          m.goTo(e, clamp(e.x + Math.cos(a) * 280, 80, m.map.width - 80), clamp(e.y + Math.sin(a) * 280, 80, m.map.height - 80));
          ai.state = 'flee';
        }
        if (m.t >= e.cd.E) GZ.Skills.cast(m, e, 'E', {});
        if (R && m.t >= e.cd.R && !e.st.vehicle) GZ.Skills.cast(m, e, 'R', {});
        return;
      }
    }
    if (hpFrac <= 0.4) {
      const threat = m.nearestEnemy(e, 230, (o) => o.type === 'ALIEN');
      if (threat) {
        const a = angleTo(threat.x, threat.y, e.x, e.y);
        e.target = null;
        m.goTo(e, clamp(e.x + Math.cos(a) * 320, 80, m.map.width - 80), clamp(e.y + Math.sin(a) * 320, 80, m.map.height - 80));
        ai.state = 'flee';
        if (m.t >= e.cd.E) GZ.Skills.cast(m, e, 'E', {});
        return;
      }
    }
    if (!e.target || ai.state === 'wander' || ai.state === 'zone') {
      const alien = m.nearestEnemy(e, hpFrac > 0.55 && e.level >= 2 ? 700 : 520, (o) => o.type === 'ALIEN' && (o.tier !== 'elite' || e.level >= 3));
      if (alien) {
        e.target = alien;
        ai.state = 'hunt';
      }
    }

    if (e.target) {
      const tgt = e.target;
      const reach = Math.max(36, weaponReach(m, e) * 0.78);
      const d = dist(e.x, e.y, tgt.x, tgt.y) - tgt.r;
      const los = m.hasLOS(e.x, e.y, tgt.x, tgt.y);
      if (d > reach || !los) {
        // 沒視線／遠距：優先找掩體再接近，減少直線傻衝
        if (tgt.type !== 'ALIEN' && !los && hpFrac < 0.75) {
          const cover = findCover(m, e, tgt, 380);
          if (cover && dist(e.x, e.y, cover.x, cover.y) > 40) {
            m.goTo(e, cover.x, cover.y, true);
            ai.state = 'cover';
            ai.coverUntil = m.t + 2.2;
          } else if (ai.flanker && d > reach * 1.2) flankMove(m, e, tgt, reach, d);
          else m.goTo(e, tgt.x, tgt.y);
        } else if (tgt.type !== 'ALIEN' && ai.flanker && d > reach * 1.2) flankMove(m, e, tgt, reach, d);
        else m.goTo(e, tgt.x, tgt.y);
      } else if (tgt.type !== 'ALIEN') fightMove(m, e, tgt, reach, d);
      else e.path = [];
      if (m.t >= ai.reactUntil) trySkills(m, e, tgt, hpFrac);
    } else {
      ai.state = 'wander';
      if (m.t >= ai.wanderUntil || !e.path.length) {
        const p = pointInZone(m, 260);
        m.goTo(e, p.x, p.y);
        ai.wanderUntil = m.t + 5 + m.rng() * 5;
      }
    }
  }

  /** 每幀反射：BOT 見到來襲子彈／即將落下嘅星人重擊時，按個人技術機率閃避（有冷卻、有殘影，玩家睇得出） */
  function reflex(m, e) {
    const ai = e.ai;
    initBot(m, e);
    if (m.t < ai.reflexAt || e.botDodge || e.dash || m.t < e.st.stunUntil || m.t < ai.dodgeReadyAt) return;
    ai.reflexAt = m.t + 0.08;
    let ux = 0;
    let uy = 0;
    let found = false;
    for (const p of m.projectiles) {
      if (p.owner === e || !m.isEnemy(p.owner, e) || p.kind === 'xshot') continue;
      const rx = e.x - p.x;
      const ry = e.y - p.y;
      const sp2 = p.vx * p.vx + p.vy * p.vy;
      if (sp2 < 1) continue;
      const t = (rx * p.vx + ry * p.vy) / sp2;
      if (t < 0 || t > 0.4) continue;
      const cx = rx - p.vx * t;
      const cy = ry - p.vy * t;
      if (Math.hypot(cx, cy) > e.r + p.r + 14) continue;
      const l = Math.hypot(cx, cy) || 1;
      ux = cx / l;
      uy = cy / l;
      if (l < 1) {
        ux = -p.vy / Math.sqrt(sp2);
        uy = p.vx / Math.sqrt(sp2);
      }
      found = true;
      break;
    }
    if (!found) {
      for (const a of m.entities) {
        if (a.type !== 'ALIEN' || !a.alive || !a.ai.spec || a.target !== e) continue;
        const d = dist(a.x, a.y, e.x, e.y);
        if (d > 260) continue;
        const l = d || 1;
        ux = (e.x - a.x) / l;
        uy = (e.y - a.y) / l;
        found = true;
        break;
      }
    }
    if (!found || m.rng() > ai.dodgeSkill * 0.3) return;
    const DUR = 0.2;
    const DIST = 130;
    e.botDodge = { vx: (ux * DIST) / DUR, vy: (uy * DIST) / DUR, until: m.t + DUR };
    e.iframeUntil = m.t + 0.3;
    ai.dodgeReadyAt = m.t + PACE.botDodgeCd * (0.8 + m.rng() * 0.6);
    e.path = [];
    m.fx.push({ k: 'afterimage', x: e.x, y: e.y, facing: e.facing, life: 0.3, max: 0.3 });
    m.sfx('botDodge', e.x, e.y, { h: e.r * 3 + 10, size: 22, color: '#9fe8ff' });
  }

  function startSpecial(m, a, t, def) {
    const sp = def.special;
    const ai = a.ai;
    if (!sp || ai.spec || ai.windup || m.t < (ai.specAt || 0) || m.t < a.st.stunUntil) return false;
    const d = dist(a.x, a.y, t.x, t.y) - t.r - a.r;
    const ang = angleTo(a.x, a.y, t.x, t.y);
    if (sp.type === 'slam') {
      if (d > sp.trigger) return false;
      const fx = { k: 'telegraph', shape: 'circle', x: a.x, y: a.y, r: sp.radius, life: sp.windup, max: sp.windup, color: '#ff2a55' };
      ai.spec = { type: 'slam', at: m.t + sp.windup, x: a.x, y: a.y, fx };
      m.fx.push(fx);
    } else if (sp.type === 'charge') {
      if (d > sp.trigger || d < sp.minRange || !m.hasLOS(a.x, a.y, t.x, t.y)) return false;
      let x2 = a.x + Math.cos(ang) * sp.length;
      let y2 = a.y + Math.sin(ang) * sp.length;
      let tmin = 1;
      for (const o of m.map.obstacles) {
        const k = segRect(a.x, a.y, x2, y2, o);
        if (k !== null && k < tmin) tmin = k;
      }
      x2 = a.x + (x2 - a.x) * tmin;
      y2 = a.y + (y2 - a.y) * tmin;
      const fx = { k: 'telegraph', shape: 'line', x1: a.x, y1: a.y, x2, y2, w: sp.width, life: sp.windup, max: sp.windup, color: '#ffb000' };
      ai.spec = { type: 'charge', at: m.t + sp.windup, ang, len: Math.hypot(x2 - a.x, y2 - a.y), fx };
      m.fx.push(fx);
    } else return false;
    a.facing = ang;
    a.path = [];
    ai.atkAt = Math.max(ai.atkAt || 0, ai.spec.at + 0.4);
    if (t.isPlayer) {
      m.sfx('warn', a.x, a.y, { h: a.r * 3 + 40, size: 34, color: '#ff2a55' });
      m.sound('telegraph', a.x, a.y);
    }
    return true;
  }

  function resolveSpecial(m, a, def) {
    const ai = a.ai;
    const sp = def.special;
    const s = ai.spec;
    ai.spec = null;
    ai.specAt = m.t + sp.cooldown * (0.85 + m.rng() * 0.3);
    const TAC = GZ.Types.TACTICS;
    const recover = (extra) => {
      a.exposedUntil = m.t + (extra || 0) + TAC.exposedSec;
      a.st.rootUntil = Math.max(a.st.rootUntil || 0, m.t + (extra || 0) + TAC.exposedSec * 0.85);
      ai.atkAt = Math.max(ai.atkAt || 0, m.t + (extra || 0) + TAC.exposedSec);
      if (m.player && dist(a.x, a.y, m.player.x, m.player.y) < 700) m.sfx('exposed', a.x, a.y, { h: a.r * 3 + 36, size: 30, color: '#ffd700' });
    };
    if (s.type === 'slam') {
      recover(0);
      m.fxRing(s.x, s.y, sp.radius, '#ff2a55', 0.5);
      m.fxRing(s.x, s.y, sp.radius * 0.55, '#ffd0a0', 0.35);
      m.sfx('slam', s.x, s.y, { h: 30, size: 44, color: '#ff2a55' });
      m.sound('slam', s.x, s.y);
      m.shakeNear(s.x, s.y, 13);
      m.burst(s.x, s.y, 12, '#ff6a3c', 30, 280);
      for (const o of m.entities) {
        if (!o.alive || o.type === 'ALIEN') continue;
        if (dist(o.x, o.y, s.x, s.y) > sp.radius + o.r) continue;
        if ((o.z || 0) > 0.9) {
          if (o.isPlayer) {
            m.sfx('nearMiss', o.x, o.y, { h: 130, size: 30, color: '#00f0ff' });
            m.stats.dodges++;
          }
          continue;
        }
        m.hurt(o, def.attack * sp.mult, a, { heavy: true });
      }
    } else if (s.type === 'charge') {
      const T = 0.22;
      recover(T);
      a.facing = s.ang;
      a.dash = { vx: (Math.cos(s.ang) * s.len) / T, vy: (Math.sin(s.ang) * s.len) / T, until: m.t + T, hit: new Set(), dmg: def.attack * sp.mult, width: sp.width };
      m.sfx('charge', a.x, a.y, { h: a.r * 3 + 10, size: 34, color: '#ff9d00' });
      m.sound('swing', a.x, a.y);
    }
  }

  function updateAlien(m, a, dt) {
    const ai = a.ai;
    const def = a.def_;
    if (a.exposedUntil > m.t && m.t >= (a.exFxAt || 0)) {
      a.exFxAt = m.t + 0.3;
      m.fxRing(a.x, a.y, a.r * 1.7, '#ffd700', 0.3);
    }
    if (ai.spec) {
      a.path = [];
      if (m.t < a.st.stunUntil) {
        ai.spec.fx.life = 0;
        ai.spec = null;
      } else if (m.t >= ai.spec.at) resolveSpecial(m, a, def);
    }
    if (m.t >= ai.nextThink && !ai.spec) {
      ai.nextThink = m.t + 0.28 + m.rng() * 0.2;
      if (a.target && (!a.target.alive || dist(a.x, a.y, a.target.x, a.target.y) > def.aggro * 1.8 || !m.canSee(a, a.target))) a.target = null;
      if (!a.target) a.target = m.nearestEnemy(a, def.aggro);
      if (m.story && m.story.cfg.huntPlayer && a.target !== m.player && m.player.alive && parseInt(a.id.slice(1), 10) % 10 < m.story.cfg.huntPlayer * 10) {
        const pl = m.player;
        if (dist(a.x, a.y, pl.x, pl.y) < def.aggro * 1.6 && m.canSee(a, pl)) a.target = pl;
      }
      if (a.target) {
        const d = dist(a.x, a.y, a.target.x, a.target.y) - a.target.r - a.r;
        if (def.special && startSpecial(m, a, a.target, def)) {
          /* 重擊前搖：停低、地面亮紅預警 */
        } else if (d > def.attackRange * 0.9 || (def.projectileSpeed && !m.hasLOS(a.x, a.y, a.target.x, a.target.y))) m.goTo(a, a.target.x, a.target.y);
        else a.path = [];
      } else if (m.t >= ai.wanderUntil) {
        const ang = m.rng() * Math.PI * 2;
        const r = 40 + m.rng() * 120;
        m.goTo(a, clamp(a.home.x + Math.cos(ang) * r, 60, m.map.width - 60), clamp(a.home.y + Math.sin(ang) * r, 60, m.map.height - 60));
        ai.wanderUntil = m.t + 3 + m.rng() * 5;
      }
    }
    const t = a.target;
    if (ai.windup && a.alive) {
      if (m.t < a.st.stunUntil) {
        ai.windup = null;
      } else if (m.t >= ai.windup.at) {
        const w = ai.windup;
        ai.windup = null;
        if (w.tgt.alive && dist(a.x, a.y, w.tgt.x, w.tgt.y) - w.tgt.r - a.r <= def.attackRange + 14) {
          m.hurt(w.tgt, def.attack, a, {});
          m.fx.push({ k: 'spark', x: w.tgt.x, y: w.tgt.y, h: 40, color: '#d4366b', life: 0.2, max: 0.2 });
          m.burst(w.tgt.x, w.tgt.y, 40, '#d4366b', 10, 180);
        } else if (w.tgt.isPlayer) {
          m.sfx('whiff', a.x, a.y, { h: a.r * 3 + 20, size: 22, color: '#9aa0b4' });
        }
      }
    }
    if (t && t.alive && !ai.spec && m.t >= ai.atkAt && m.t >= a.st.stunUntil && !ai.windup) {
      const d = dist(a.x, a.y, t.x, t.y) - t.r - a.r;
      if (d <= def.attackRange) {
        ai.atkAt = m.t + def.attackInterval / 1000;
        a.facing = angleTo(a.x, a.y, t.x, t.y);
        if (!def.projectileSpeed) {
          ai.windup = { at: m.t + 0.5, tgt: t };
          a.path = [];
          if (t.isPlayer) m.sfx('warn', a.x, a.y, { h: a.r * 3 + 30, size: 26, color: '#ff2a55' });
          return;
        }
        if (def.projectileSpeed) {
          if (m.hasLOS(a.x, a.y, t.x, t.y)) {
            m.projectiles.push({
              x: a.x,
              y: a.y,
              vx: Math.cos(a.facing) * def.projectileSpeed,
              vy: Math.sin(a.facing) * def.projectileSpeed,
              owner: a,
              kind: 'bullet',
              left: def.attackRange + 80,
              r: 6,
              z: 1.2,
              vz: 0,
              dmg: def.attack,
              color: '#d4366b',
            });
          }
        }
      }
    }
  }

  GZ.AI = { updateBot, updateAlien, reflex, findCover };
})();
