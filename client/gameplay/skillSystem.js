(function () {
  const GZ = (window.GZ = window.GZ || {});
  const { dist, angleTo, normAngle, distPointSeg, segRect, clamp } = GZ.Util;

  function skillFor(m, e, slot) {
    const lo = e.loadout;
    const G = (id) => (id ? m.gear(id) : null);
    if (slot === 'Q') {
      const g = G(lo.primaryWeaponId);
      return g && g.skill ? { gear: g, skill: g.skill } : null;
    }
    if (slot === 'W') {
      const g = G(lo.secondaryWeaponId);
      if (g && g.skill) return { gear: g, skill: g.skill };
      const s = G(lo.suitId);
      if (s && s.skill) return { gear: s, skill: s.skill };
      return null;
    }
    if (slot === 'E') {
      const g = G('controller');
      return g ? { gear: g, skill: g.skill } : null;
    }
    if (slot === 'R') {
      const g = G(lo.vehicleId);
      return g && g.skill ? { gear: g, skill: g.skill } : null;
    }
    return null;
  }

  function cooldownSec(e, sk) {
    const ms = sk.skill.cooldown != null ? sk.skill.cooldown : sk.gear.cooldown || 8000;
    return (ms / 1000) * e.cdMult;
  }

  function slotInfo(m, e, slot) {
    const sk = skillFor(m, e, slot);
    if (!sk) return { slot, name: '—', total: 1, rem: 0, available: false, reason: '未裝備' };
    const rem = Math.max(0, e.cd[slot] - m.t);
    let available = true;
    let reason = '';
    if (slot === 'R' && sk.skill.oneShot && e.st.mechUsed) {
      available = false;
      reason = '本局已用';
    }
    if (slot === 'R' && e.st.vehicle) {
      available = false;
      reason = '騎乘中';
    }
    if (slot === 'W' && e.capture) {
      const prog = Math.min(1, (m.t - e.capture.started) / e.capture.duration);
      return { slot, name: sk.skill.name, total: cooldownSec(e, sk), rem, available: false, reason: '捕捉 ' + Math.round(prog * 100) + '%', capturing: true, prog };
    }
    return { slot, name: sk.skill.name, total: cooldownSec(e, sk), rem, available, reason };
  }

  function fail(m, e, text) {
    if (e.isPlayer) m.fxText(e.x, e.y, text, '#9aa0b4', 0.7, 18, 0, 90);
    return false;
  }

  function coneTarget(m, e, yaw, range, half) {
    let best = null;
    let bs = Infinity;
    for (const o of m.entities) {
      if (!o.alive || !m.isEnemy(e, o) || !m.canSee(e, o)) continue;
      const d = dist(e.x, e.y, o.x, o.y) - o.r;
      if (d > range) continue;
      const da = Math.abs(normAngle(angleTo(e.x, e.y, o.x, o.y) - yaw));
      if (da > half) continue;
      const s = da * 400 + d * 0.3;
      if (s < bs) {
        bs = s;
        best = o;
      }
    }
    return best;
  }

  function resolveTarget(m, e, aim, range) {
    let t = aim && aim.ent && aim.ent.alive && m.isEnemy(e, aim.ent) && m.canSee(e, aim.ent) ? aim.ent : null;
    if (!t && e.isPlayer && aim && aim.yaw != null) return coneTarget(m, e, aim.yaw, range + 60, 0.32);
    if (!t && aim && aim.x != null) {
      let best = null;
      let bd = 150;
      for (const o of m.entities) {
        if (!o.alive || !m.isEnemy(e, o) || !m.canSee(e, o)) continue;
        const d = dist(o.x, o.y, aim.x, aim.y);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      t = best;
    }
    if (!t) t = m.nearestEnemy(e, range);
    return t;
  }

  function addMark(m, owner, target, delay, dmg, radius) {
    target.marks.push({ owner, at: m.t + delay, dmg, radius });
    m.sfx('xlock', target.x, target.y, { h: 70 });
  }

  function explodeMark(m, mk, target) {
    m.fxRing(target.x, target.y, mk.radius, '#00f0ff', 0.45);
    m.fxRing(target.x, target.y, mk.radius * 0.6, '#ffffff', 0.3);
    m.sfx('xboom', target.x, target.y, { h: 50, size: 34, color: '#ffd700' });
    m.burst(target.x, target.y, 30, '#ffd700', 26, 260);
    m.sound('boom', target.x, target.y);
    m.shakeNear(target.x, target.y, 10);
    for (const o of m.entities) {
      if (!o.alive || !m.isEnemy(mk.owner, o)) continue;
      if (dist(o.x, o.y, target.x, target.y) <= mk.radius + o.r) m.hurt(o, mk.dmg, mk.owner, { heavy: true });
    }
  }

  function fireBeam(m, e, ang, length, width, dmg) {
    const x1 = e.x;
    const y1 = e.y;
    let x2 = x1 + Math.cos(ang) * length;
    let y2 = y1 + Math.sin(ang) * length;
    let tmin = 1;
    for (const o of m.map.obstacles) {
      if (o.low) continue;
      const t = segRect(x1, y1, x2, y2, o);
      if (t !== null && t < tmin) tmin = t;
    }
    x2 = x1 + (x2 - x1) * tmin;
    y2 = y1 + (y2 - y1) * tmin;
    m.fxBeam(x1, y1, x2, y2, width, '#00f0ff', 0.32, 28, 28);
    let hits = 0;
    for (const o of m.entities) {
      if (!o.alive || !m.isEnemy(e, o)) continue;
      if (distPointSeg(o.x, o.y, x1, y1, x2, y2) <= width / 2 + o.r) {
        m.hurt(o, dmg, e, { heavy: true });
        hits++;
      }
    }
    m.sfx('beam', x2, y2, { h: 40 });
    m.burst(x2, y2, 24, '#00f0ff', 12, 200);
    return hits;
  }

  function startVehicle(m, e, sk) {
    const s = sk.skill;
    e.st.vehicle = { id: sk.gear.id, until: m.t + s.duration / 1000, nextStomp: m.t + 0.5, nextBeam: 0 };
    if (s.oneShot) e.st.mechUsed = true;
    m.recalc(e);
    m.sfx(sk.gear.id === 'gantz_mech' ? 'mech' : 'vehicle', e.x, e.y, { h: 90, size: 34 });
    m.sound('vehicle', e.x, e.y);
    m.fxRing(e.x, e.y, 90, '#ffd700', 0.5);
    if (e.isPlayer) m.shake(sk.gear.id === 'gantz_mech' ? 14 : 5);
  }

  function endVehicle(m, e) {
    if (!e.st.vehicle) return;
    e.st.vehicle = null;
    m.recalc(e);
    m.fxRing(e.x, e.y, 60, '#9aa0b4', 0.4);
  }

  const CASTERS = {
    x_lock(m, e, sk, aim) {
      const g = sk.gear;
      const t = resolveTarget(m, e, aim, g.range);
      if (!t) return fail(m, e, '無目標');
      if (dist(e.x, e.y, t.x, t.y) > g.range + 60) return fail(m, e, '距離太遠');
      if (!m.hasLOS(e.x, e.y, t.x, t.y)) return fail(m, e, '視線被擋');
      const ang = angleTo(e.x, e.y, t.x, t.y);
      e.facing = ang;
      m.breakStealth(e);
      m.projectiles.push({
        x: e.x + Math.cos(ang) * e.r,
        y: e.y + Math.sin(ang) * e.r,
        vx: Math.cos(ang) * 1300,
        vy: Math.sin(ang) * 1300,
        owner: e,
        kind: 'xshot',
        z: 1.4,
        vz: 0,
        homing: t,
        left: g.range + 220,
        r: 9,
        dmg: 0,
        mark: { delay: sk.skill.delay / 1000, dmg: g.attack * sk.skill.mult * e.atk, radius: sk.skill.radius },
      });
      m.fxRing(e.x + Math.cos(ang) * 22, e.y + Math.sin(ang) * 22, 18, '#00f0ff', 0.25);
      return true;
    },
    x_spread(m, e, sk, aim) {
      const g = sk.gear;
      const t = resolveTarget(m, e, aim, g.range);
      const ang = t ? angleTo(e.x, e.y, t.x, t.y) : aim && aim.yaw != null ? aim.yaw : aim && aim.x != null ? angleTo(e.x, e.y, aim.x, aim.y) : e.facing;
      let n = 0;
      for (const o of m.entities) {
        if (!o.alive || !m.isEnemy(e, o) || !m.canSee(e, o)) continue;
        const d = dist(e.x, e.y, o.x, o.y);
        if (d > g.range) continue;
        if (Math.abs(normAngle(angleTo(e.x, e.y, o.x, o.y) - ang)) > sk.skill.arc) continue;
        if (!m.hasLOS(e.x, e.y, o.x, o.y)) continue;
        addMark(m, e, o, sk.skill.delay / 1000, g.attack * sk.skill.mult * e.atk, sk.skill.radius);
        m.fxBeam(e.x, e.y, o.x, o.y, 4, '#00f0ff', 0.2);
        n++;
      }
      if (!n) return fail(m, e, '無目標');
      e.facing = ang;
      m.breakStealth(e);
      return true;
    },
    sword_slash(m, e, sk, aim) {
      const t = resolveTarget(m, e, aim, 260);
      const ang = aim && aim.yaw != null ? aim.yaw : aim && aim.x != null ? angleTo(e.x, e.y, aim.x, aim.y) : t ? angleTo(e.x, e.y, t.x, t.y) : e.facing;
      e.facing = ang;
      const T = 0.18;
      e.dash = { vx: (Math.cos(ang) * sk.skill.dash) / T, vy: (Math.sin(ang) * sk.skill.dash) / T, until: m.t + T, hit: new Set(), dmg: sk.gear.attack * sk.skill.mult * e.atk, width: sk.skill.width };
      m.breakStealth(e);
      m.sfx('slash', e.x, e.y, { h: 70, size: 34 });
      m.sound('swing', e.x, e.y);
      return true;
    },
    z_gravity(m, e, sk, aim) {
      const g = sk.gear;
      let x;
      let y;
      const t = aim && aim.ent ? aim.ent : null;
      if (t) {
        x = t.x;
        y = t.y;
      } else if (aim && aim.x != null) {
        x = aim.x;
        y = aim.y;
      } else {
        const n = m.nearestEnemy(e, g.range);
        if (!n) return fail(m, e, '無目標');
        x = n.x;
        y = n.y;
      }
      const d = dist(e.x, e.y, x, y);
      if (d > g.range) {
        x = e.x + ((x - e.x) / d) * g.range;
        y = e.y + ((y - e.y) / d) * g.range;
      }
      const chargeSec = sk.skill.charge / 1000;
      const token = {};
      e.casting = { until: m.t + chargeSec, token };
      e.facing = angleTo(e.x, e.y, x, y);
      m.breakStealth(e);
      m.fx.push({ k: 'gravity', x, y, r: sk.skill.radius, life: chargeSec, max: chargeSec, charge: true });
      m.sfx('gravity', x, y, { h: sk.skill.radius * 0.5, size: 36 });
      m.schedule(chargeSec, () => {
        if (!e.alive || e.casting?.token !== token) return;
        e.casting = null;
        m.fx.push({ k: 'gravity', x, y, r: sk.skill.radius, life: 0.6, max: 0.6, charge: false });
        m.shakeNear(x, y, 16);
        m.sfx('gravity', x, y, { h: 40, size: 44, color: '#ffd700', text: '壓扁！' });
        m.sound('boom', x, y);
        for (const o of m.entities) {
          if (!o.alive || !m.isEnemy(e, o)) continue;
          if (dist(o.x, o.y, x, y) <= sk.skill.radius + o.r) {
            m.hurt(o, g.attack * sk.skill.mult * e.atk, e, { heavy: true });
            o.st.stunUntil = Math.max(o.st.stunUntil, m.t + sk.skill.stun / 1000);
          }
        }
      });
      return true;
    },
    y_capture(m, e, sk, aim) {
      if (e.capture) return fail(m, e, '捕捉中');
      const g = sk.gear;
      const t = resolveTarget(m, e, aim, g.range);
      if (!t) return fail(m, e, '無目標');
      if (dist(e.x, e.y, t.x, t.y) > g.range + 30) return fail(m, e, '距離太遠');
      if (!m.hasLOS(e.x, e.y, t.x, t.y)) return fail(m, e, '視線被擋');
      e.facing = angleTo(e.x, e.y, t.x, t.y);
      m.breakStealth(e);
      const dur = (sk.skill.duration || 2500) / 1000;
      const half = sk.skill.aimCone != null ? sk.skill.aimCone : 0.38;
      const startR = (sk.skill.ringStart != null ? sk.skill.ringStart : 78) + t.r * 0.35;
      const endR = sk.skill.ringEnd != null ? sk.skill.ringEnd : Math.max(14, t.r * 0.7);
      const fx = { k: 'ycapture', a: e, b: t, startR, endR, prog: 0, life: dur, max: dur };
      e.capture = {
        target: t,
        started: m.t,
        duration: dur,
        half,
        range: g.range + 40,
        startR,
        endR,
        fx,
        humAt: 0,
      };
      m.fx.push(fx);
      m.fxBeam(e.x, e.y, t.x, t.y, 5, '#ffd700', 0.28);
      m.sfx('ycapture', t.x, t.y, { h: 70, size: 28, color: '#ffd700', text: '捕捉鎖定' });
      m.sound('captureLock', e.x, e.y);
      return true;
    },
    beam(m, e, sk, aim) {
      const t = resolveTarget(m, e, aim, sk.skill.length);
      const ang = aim && aim.yaw != null ? aim.yaw : aim && aim.x != null ? angleTo(e.x, e.y, aim.x, aim.y) : t ? angleTo(e.x, e.y, t.x, t.y) : e.facing;
      e.facing = ang;
      m.breakStealth(e);
      fireBeam(m, e, ang, sk.skill.length, sk.skill.width, sk.gear.attack * sk.skill.mult * e.atk);
      m.shake(4);
      return true;
    },
    stealth(m, e, sk) {
      e.st.stealthUntil = m.t + sk.skill.duration / 1000;
      m.recalc(e);
      m.sfx('stealth', e.x, e.y, { h: 80 });
      m.fxRing(e.x, e.y, 50, '#00f0ff', 0.5);
      return true;
    },
    vehicle(m, e, sk) {
      if (e.st.vehicle) return fail(m, e, '騎乘中');
      if (sk.skill.oneShot && e.st.mechUsed) return fail(m, e, '本局已使用');
      startVehicle(m, e, sk);
      return true;
    },
  };

  function clearCapture(m, e, reason) {
    const c = e.capture;
    if (!c) return;
    if (c.fx) c.fx.life = 0;
    e.capture = null;
    if (e.isPlayer && reason) m.fxText(e.x, e.y, reason, '#9aa0b4', 0.7, 18, 0, 90);
    m.sound('captureBreak', e.x, e.y);
  }

  function updateCapture(m, e) {
    const c = e.capture;
    if (!c) return;
    const t = c.target;
    if (!e.alive || !t || !t.alive) return clearCapture(m, e, '目標消失');
    if (m.t < e.st.stunUntil || e.dash || e.dodge || e.casting) return clearCapture(m, e, '動作中斷');
    const d = dist(e.x, e.y, t.x, t.y);
    if (d > c.range + t.r) return clearCapture(m, e, '距離太遠');
    if (!m.hasLOS(e.x, e.y, t.x, t.y)) return clearCapture(m, e, '視線被擋');
    const ang = angleTo(e.x, e.y, t.x, t.y);
    const yaw = e.isPlayer && m.aim ? m.aim.yaw : e.facing;
    if (Math.abs(normAngle(ang - yaw)) > c.half) return clearCapture(m, e, '失去瞄準');
    e.facing = ang;
    e.attackFacing = true;
    const prog = Math.min(1, (m.t - c.started) / c.duration);
    if (c.fx) {
      c.fx.prog = prog;
      c.fx.life = Math.max(0.05, c.duration * (1 - prog));
      c.fx.max = c.duration;
    }
    if (e.isPlayer && m.t - (c.humAt || 0) > 0.42) {
      c.humAt = m.t;
      m.sound('captureHum', e.x, e.y);
    }
    if (prog >= 1) {
      if (c.fx) c.fx.life = 0;
      e.capture = null;
      m.capture(t, e);
    }
  }

  function cast(m, e, slot, aim) {
    if (!e.alive || m.t < e.cd[slot]) return false;
    if (m.t < e.st.stunUntil || e.casting) return false;
    if (e.capture) {
      if (slot === 'W') return fail(m, e, '捕捉中');
      clearCapture(m, e, '捕捉中斷');
    }
    const sk = skillFor(m, e, slot);
    if (!sk) return fail(m, e, '未裝備');
    const fn = CASTERS[sk.skill.type];
    if (!fn) return false;
    if (!fn(m, e, sk, aim || {})) return false;
    e.cd[slot] = m.t + cooldownSec(e, sk);
    return true;
  }

  function basicSpec(m, e) {
    const v = e.st.vehicle;
    if (v && v.id === 'gantz_mech') {
      const mg = m.gear('gantz_mech');
      return { type: 'beam', range: mg.mech.beamRange, interval: mg.mech.beamInterval / 1000, dmg: mg.attack * mg.mech.beamMult, width: mg.mech.beamWidth };
    }
    const suit = m.gear(e.loadout.suitId);
    if (suit && suit.basicOverride) {
      const o = suit.basicOverride;
      return { type: 'melee', range: o.range, interval: o.interval / 1000, dmg: suit.attack, arc: o.arc };
    }
    const p = m.gear(e.loadout.primaryWeaponId);
    if (p && p.basic) {
      const b = p.basic;
      const spec = Object.assign({}, b, { range: p.range, interval: b.interval / 1000, dmg: p.attack * (b.mult || 1) });
      if (b.delay != null) spec.delay = b.delay / 1000;
      return spec;
    }
    return null;
  }

  const XDELAY_KEEP = 0.42;
  const XDELAY_CANCEL_GAP = 0.12;

  function xdelaySeconds(spec) {
    const d = spec.delay != null ? spec.delay : 1;
    return d > 10 ? d / 1000 : d;
  }

  function xTargetOk(m, e, tgt, range) {
    if (!tgt || !tgt.alive || !m.isEnemy(e, tgt) || !m.canSee(e, tgt)) return false;
    if (dist(e.x, e.y, tgt.x, tgt.y) - tgt.r > range + 28) return false;
    if (!m.hasLOS(e.x, e.y, tgt.x, tgt.y)) return false;
    return true;
  }

  function xStillOn(m, e, g) {
    if (!xTargetOk(m, e, g.tgt, g.range)) return false;
    if (e.isPlayer && m.aim && !g.committed) {
      if (m.aim.ent === g.tgt) return true;
      const da = Math.abs(normAngle(angleTo(e.x, e.y, g.tgt.x, g.tgt.y) - m.aim.yaw));
      if (da > XDELAY_KEEP) return false;
    }
    return true;
  }

  function beginXDelay(m, e, tgt, spec, committed) {
    const delay = xdelaySeconds(spec);
    const ang = angleTo(e.x, e.y, tgt.x, tgt.y);
    e.facing = ang;
    e.attackFacing = true;
    e.xgun = {
      tgt,
      born: m.t,
      until: m.t + delay,
      dmg: spec.dmg * e.atk,
      range: spec.range,
      committed: !!committed,
    };
    e.atkAt = m.t + spec.interval * (e.cdMult || 1);
    m.breakStealth(e);
    m.fx.push({ k: 'muzzle', owner: e, life: 0.09, max: 0.09, big: false });
    m.fxBeam(e.x, e.y, tgt.x, tgt.y, 2.4, '#00f0ff', 0.16, 36, Math.max(28, tgt.r * 2));
    m.sfx('xgunLock', tgt.x, tgt.y, { h: tgt.r * 3 + 18, size: 22, color: '#00f0ff' });
    m.sound('xgunLock', e.x, e.y);
    const rc = spec.recoil || {};
    const FX = GZ.Types.FEEL;
    if (e.isPlayer && m.control) {
      m.control.bloom = Math.min(FX.bloom.max, m.control.bloom + (rc.bloom != null ? rc.bloom : 0.16));
      m.control.recoil = Math.max(m.control.recoil, rc.cam || 0.02);
      m.control.fovKick = Math.max(m.control.fovKick, rc.fov || 2);
      if (m.input) m.input.pitchKick = (m.input.pitchKick || 0) + (rc.kick || 0);
      if (rc.shake) m.shake(rc.shake);
    }
    e.kickAt = m.t;
    e.kickPow = rc.cam != null ? rc.cam / 0.028 : 0.7;
    return true;
  }

  function clearXDelay(m, e, g, audible) {
    e.xgun = null;
    e.atkAt = m.t + XDELAY_CANCEL_GAP;
    if (!audible || m.t - g.born < 0.05) return;
    const x = g.tgt && g.tgt.x != null ? g.tgt.x : e.x;
    const y = g.tgt && g.tgt.y != null ? g.tgt.y : e.y;
    m.sfx('xgunCancel', x, y, { h: 48, size: 18, color: '#9aa0b4' });
    m.sound('xgunCancel', e.x, e.y);
  }

  function holdXDelay(m, e, spec, aim) {
    const g = e.xgun;
    if (g) {
      if (xStillOn(m, e, g)) {
        e.attackFacing = true;
        e.facing = angleTo(e.x, e.y, g.tgt.x, g.tgt.y);
        return true;
      }
      return false;
    }
    if (m.t < e.atkAt) return false;
    let tgt = aim && aim.ent && xTargetOk(m, e, aim.ent, spec.range) ? aim.ent : null;
    if (!tgt && aim && aim.yaw != null) tgt = coneTarget(m, e, aim.yaw, spec.range, 0.22);
    if (!tgt) return false;
    return beginXDelay(m, e, tgt, spec, false);
  }

  function updateXDelay(m) {
    for (const e of m.entities) {
      const g = e.xgun;
      if (!g) continue;
      if (!e.alive || e.dodge || m.t < (e.st.stunUntil || 0)) {
        clearXDelay(m, e, g, !!(e.alive && !e.dodge && g.tgt && g.tgt.alive));
        continue;
      }
      const released = !!(e.isPlayer && m.input && !m.input.fire && !g.committed);
      if (released || !xStillOn(m, e, g)) {
        clearXDelay(m, e, g, !!(released || (g.tgt && g.tgt.alive)));
        continue;
      }
      if (m.t < g.until) continue;
      const tgt = g.tgt;
      const dmg = g.dmg;
      e.xgun = null;
      e.atkAt = Math.max(e.atkAt || 0, m.t + 0.05);
      m.fxRing(tgt.x, tgt.y, tgt.r + 26, '#00f0ff', 0.38);
      m.fxRing(tgt.x, tgt.y, Math.max(12, tgt.r * 0.7), '#ffffff', 0.24);
      m.burst(tgt.x, tgt.y, tgt.r * 2.2, '#7df9ff', 16, 210);
      m.sfx('xboom', tgt.x, tgt.y, { h: tgt.r * 3 + 10, size: 32, color: '#ffd700' });
      m.sound('xgunBoom', tgt.x, tgt.y);
      m.shakeNear(tgt.x, tgt.y, 7);
      if (tgt.alive) m.hurt(tgt, dmg, e, {});
    }
  }

  function doBasic(m, e, target, spec, extra) {
    if (spec.type === 'xdelay') {
      if (!target || !target.alive) return false;
      if (e.xgun) return true;
      return beginXDelay(m, e, target, spec, true);
    }
    const ang = angleTo(e.x, e.y, target.x, target.y);
    e.facing = ang;
    const dmg = spec.dmg * e.atk;
    m.breakStealth(e);
    if (spec.type === 'melee') {
      const half = ((spec.arc || 120) * Math.PI) / 360;
      let hit = false;
      e.swingAt = m.t;
      for (const o of m.entities) {
        if (!o.alive || !m.isEnemy(e, o) || !m.canSee(e, o)) continue;
        if (dist(e.x, e.y, o.x, o.y) > spec.range + o.r + e.r * 0.5) continue;
        if (Math.abs(normAngle(angleTo(e.x, e.y, o.x, o.y) - ang)) > half) continue;
        m.hurt(o, dmg, e, {});
        hit = true;
      }
      m.fx.push({ k: 'slash', x: e.x, y: e.y, ang, r: spec.range + e.r, arc: half * 2, life: 0.22, max: 0.22, owner: e });
      if (e.isPlayer) m.shake(hit ? 4 : 1.2);
      return true;
    }
    if (spec.type === 'beam') {
      fireBeam(m, e, ang, spec.range, spec.width, dmg);
      m.shake(5);
      return true;
    }
    const pellets = spec.pellets || 1;
    const ads = extra && extra.player && m.input && m.input.ads;
    const tdist = Math.max(40, dist(e.x, e.y, target.x, target.y));
    const z0 = 1.35 * (e.scale || 1);
    const z1 = extra && extra.aimH != null ? extra.aimH : 1.1;
    const flight = tdist / spec.speed;
    const vz = (z1 - z0) / Math.max(0.05, flight);
    const FX = GZ.Types.FEEL;
    const isPlayerShot = !!(extra && extra.player && m.control);
    const bloom = isPlayerShot ? m.control.bloom : 0;
    const bloomJit = bloom * FX.bloom.spreadRad * (ads ? FX.bloom.adsMult : 1);
    const jitter = (ads ? 0.015 : 0.06) + bloomJit;
    for (let i = 0; i < pellets; i++) {
      const a = ang + (pellets > 1 ? (i - (pellets - 1) / 2) * (spec.spread || 0.1) * (ads ? 0.6 : 1) + (m.rng() - 0.5) * bloomJit * 0.6 : (m.rng() - 0.5) * jitter);
      m.projectiles.push({
        x: e.x + Math.cos(a) * e.r,
        y: e.y + Math.sin(a) * e.r,
        vx: Math.cos(a) * spec.speed,
        vy: Math.sin(a) * spec.speed,
        owner: e,
        kind: 'bullet',
        left: spec.range + 40,
        r: spec.radius || 5,
        z: z0,
        vz: extra && extra.player ? vz : (1.1 - z0) / Math.max(0.05, flight),
        color: e.isPlayer ? '#7df9ff' : '#ff9a3c',
        dmg,
      });
    }
    const rc = spec.recoil || {};
    if (isPlayerShot) m.control.bloom = Math.min(FX.bloom.max, m.control.bloom + (rc.bloom != null ? rc.bloom : 0.15));
    e.kickAt = m.t;
    e.kickPow = rc.cam != null ? rc.cam / 0.028 : 1;
    m.fx.push({ k: 'muzzle', owner: e, life: 0.09, max: 0.09, big: pellets > 1 || (rc.cam || 0) > 0.06 });
    if (m.t - (e.shotSfxAt || -9) > 0.16 && (e.isPlayer || dist(e.x, e.y, m.player.x, m.player.y) < 520)) {
      e.shotSfxAt = m.t;
      m.sfx(pellets > 1 ? 'shotgun' : rc.cam > 0.06 ? 'cannon' : 'shot', e.x + Math.cos(ang) * 46, e.y + Math.sin(ang) * 46, { h: 40 * (e.scale || 1) + 14, size: pellets > 1 || rc.cam > 0.06 ? 26 : 18, color: '#ffe680' });
    }
    if (!e.isPlayer) m.sound('shotFar', e.x, e.y);
    return true;
  }

  function updateDash(m, e, dt) {
    const d = e.dash;
    if (!d) return;
    if (m.t >= d.until || !e.alive) {
      e.dash = null;
      return;
    }
    m.moveBy(e, d.vx * dt, d.vy * dt);
    for (const o of m.entities) {
      if (!o.alive || d.hit.has(o) || !m.isEnemy(e, o)) continue;
      if (dist(e.x, e.y, o.x, o.y) <= o.r + e.r + d.width * 0.5) {
        d.hit.add(o);
        m.hurt(o, d.dmg, e, { heavy: true });
      }
    }
    if (m.rng() < 0.6) m.fx.push({ k: 'spark', x: e.x, y: e.y, color: '#00f0ff', life: 0.2, max: 0.2 });
  }

  function update(m, dt) {
    updateXDelay(m);
    for (const e of m.entities) {
      if (!e.alive) {
        if (e.capture) clearCapture(m, e);
        continue;
      }
      updateCapture(m, e);
      updateDash(m, e, dt);
      if (e.marks.length) {
        for (let i = e.marks.length - 1; i >= 0; i--) {
          const mk = e.marks[i];
          if (m.t >= mk.at) {
            e.marks.splice(i, 1);
            explodeMark(m, mk, e);
            if (!e.alive) break;
          }
        }
      }
      const v = e.st.vehicle;
      if (v) {
        if (m.t >= v.until) {
          endVehicle(m, e);
        } else if (v.id === 'gantz_mech') {
          const mg = m.gear('gantz_mech');
          if (m.t >= v.nextStomp) {
            v.nextStomp = m.t + mg.mech.stompInterval / 1000;
            m.fxRing(e.x, e.y, mg.mech.stompRadius, '#ff2a55', 0.35);
            let hit = false;
            for (const o of m.entities) {
              if (!o.alive || !m.isEnemy(e, o)) continue;
              if (dist(e.x, e.y, o.x, o.y) <= mg.mech.stompRadius + o.r) {
                m.hurt(o, mg.attack * mg.mech.stompMult * e.atk, e, { heavy: true });
                hit = true;
              }
            }
            if (hit) m.sfx('mech', e.x, e.y, { h: 110, size: 30 });
            if (e.isPlayer) m.shake(5);
          }
        }
      }
    }
  }

  GZ.Skills = { cast, slotInfo, skillFor, update, basicSpec, doBasic, fireBeam, endVehicle, holdXDelay, clearCapture };
})();
