(function () {
  const GZ = (window.GZ = window.GZ || {});
  const { clamp, dist, angleTo, normAngle, segRect } = GZ.Util;

  /** 世界座標 1 單位（3D）= 24 px（模擬座標） */
  const UNIT = 24;
  const CAM = { boom: 5.4 * UNIT, shoulder: 0.95 * UNIT, shoulderAds: 1.25 * UNIT, pivotH: 1.62, boomAds: 3.6 * UNIT, fov: 74, fovAds: 52 };
  const PITCH_MIN = -0.62;
  const PITCH_MAX = 0.78;
  const RAY_LEN = 38 * UNIT;
  const DODGE = { dist: 150, dur: 0.2, iframe: 0.36, cd: 1.3, nearMiss: 0.16 };
  const JUMP = { v: 7.6, g: 22 };
  const FX = GZ.Types.FEEL;

  /**
   * 第三人稱 WASD 操控層：維持 2D 平面模擬（x,y），將輸入轉成移動、瞄準、閃避與連射。
   * 鏡頭射線（準星）與模擬座標對齊：yaw 為模擬平面角度，pitch 只影響鏡頭與地面技能落點。
   */
  function attach(m) {
    const input = { f: 0, r: 0, fire: false, ads: false, yaw: 0, pitch: -0.12, dodgeQueued: false, jumpQueued: false };
    const aim = {
      yaw: 0,
      pitch: -0.12,
      dx: 1,
      dy: 0,
      camX: 0,
      camY: 0,
      camH: CAM.pivotH,
      boom: CAM.boom,
      ent: null,
      x: 0,
      y: 0,
      h: 1.2,
      dist: RAY_LEN,
      hit: 'none',
    };
    m.input = input;
    m.aim = aim;
    m.combo = { n: 0, until: 0 };
    m.control = { dodgeReadyAt: 0, lastHitAt: -9, moving: false, vx: 0, vy: 0, recoil: 0, fovKick: 0, bloom: 0 };

    m.setLook = (dyaw, dpitch) => {
      input.yaw = normAngle(input.yaw + dyaw);
      input.pitch = clamp(input.pitch + dpitch, PITCH_MIN, PITCH_MAX);
    };
    m.setMove = (f, r) => {
      input.f = clamp(f, -1, 1);
      input.r = clamp(r, -1, 1);
    };
    m.setFire = (v) => (input.fire = !!v);
    m.setAds = (v) => (input.ads = !!v);
    m.cmdDodge = () => {
      input.dodgeQueued = true;
    };
    m.cmdJump = () => {
      input.jumpQueued = true;
    };

    if (m.player) {
      input.yaw = aim.yaw = m.player.facing = angleTo(m.player.x, m.player.y, m.map.zone.center.x, m.map.zone.center.y);
    }

    function boomLength(p, fx, fy, rx, ry, want) {
      const sh = input.ads ? CAM.shoulderAds : CAM.shoulder;
      let k = 1;
      const px = p.x + rx * sh * 0.4;
      const py = p.y + ry * sh * 0.4;
      const cx = p.x - fx * want + rx * sh;
      const cy = p.y - fy * want + ry * sh;
      for (const o of m.map.obstacles) {
        if (o.low) continue;
        const pad = { x: o.x - 10, y: o.y - 10, w: o.w + 20, h: o.h + 20 };
        const t = segRect(px, py, cx, cy, pad);
        if (t !== null && t < k) k = t;
      }
      return Math.max(0.22, k);
    }

    function computeAim() {
      const p = m.player;
      const cp = Math.cos(input.pitch);
      const sp = Math.sin(input.pitch);
      const fx = Math.cos(input.yaw);
      const fy = Math.sin(input.yaw);
      const rx = -fy;
      const ry = fx;
      aim.yaw = input.yaw;
      aim.pitch = input.pitch;
      aim.dx = fx;
      aim.dy = fy;
      const want = input.ads ? CAM.boomAds : CAM.boom;
      const k = boomLength(p, fx, fy, rx, ry, want * Math.max(0.35, cp));
      aim.boom = want * k;
      aim.boomK = k;
      const sh = (input.ads ? CAM.shoulderAds : CAM.shoulder) * (0.55 + 0.45 * k);
      // Spring-arm 地面夾：望天時唔好把鏡頭埋入地下，否則角色像穿地
      const CAM_FLOOR = 0.42;
      let boomU = aim.boom / UNIT;
      let camH = CAM.pivotH - sp * boomU;
      if (camH < CAM_FLOOR && sp > 0.02) {
        const maxVert = Math.max(0.05, CAM.pivotH - CAM_FLOOR);
        const shrink = clamp(maxVert / (sp * boomU), 0.28, 1);
        aim.boom *= shrink;
        aim.boomK *= shrink;
        boomU = aim.boom / UNIT;
        camH = Math.max(CAM_FLOOR, CAM.pivotH - sp * boomU);
      }
      aim.camX = p.x - fx * aim.boom * cp + rx * sh;
      aim.camY = p.y - fy * aim.boom * cp + ry * sh;
      aim.camH = Math.max(CAM_FLOOR, camH);
      aim.shoulder = sh;
      aim.jumpZ = m.player.z || 0;

      let bestT = Infinity;
      let ent = null;
      for (const o of m.entities) {
        if (!o.alive || !m.isEnemy(p, o) || !m.canSee(p, o)) continue;
        const vx = o.x - aim.camX;
        const vy = o.y - aim.camY;
        const t = vx * fx + vy * fy;
        if (t < aim.boom * 0.6 || t > RAY_LEN || t >= bestT) continue;
        const perp = Math.abs(vx * fy - vy * fx);
        const tol = o.r * 1.15 + Math.min(34, t * 0.05) + (input.ads ? 0 : 6);
        if (perp > tol) continue;
        if (!m.hasLOS(aim.camX, aim.camY, o.x, o.y) && !(m.hasLOSHigh(aim.camX, aim.camY, o.x, o.y) && m.hasLOS(p.x, p.y, o.x, o.y))) continue;
        bestT = t;
        ent = o;
      }
      let wall = RAY_LEN;
      for (const o of m.map.obstacles) {
        if (o.low) continue;
        const t = segRect(aim.camX, aim.camY, aim.camX + fx * RAY_LEN, aim.camY + fy * RAY_LEN, o);
        if (t !== null && t * RAY_LEN < wall) wall = t * RAY_LEN;
      }
      let ground = RAY_LEN;
      if (sp < -0.02) ground = Math.min(RAY_LEN, (aim.camH / -sp) * cp * UNIT);
      aim.ent = ent && bestT < wall ? ent : null;
      let d;
      if (aim.ent) {
        d = bestT;
        aim.hit = 'ent';
        aim.h = 0.5 + 0.55 * aim.ent.scale * (aim.ent.type === 'ALIEN' ? 1.2 : 1.5);
      } else if (wall < ground) {
        d = wall;
        aim.hit = 'wall';
        aim.h = clamp(aim.camH + (sp * d) / UNIT / Math.max(0.2, cp), 0.2, 8);
      } else {
        d = ground;
        aim.hit = ground < RAY_LEN ? 'ground' : 'sky';
        aim.h = ground < RAY_LEN ? 0 : clamp(aim.camH + (sp * d) / UNIT / Math.max(0.2, cp), 0.2, 12);
      }
      aim.dist = d;
      aim.x = aim.camX + fx * d;
      aim.y = aim.camY + fy * d;
    }
    m.computeAim = computeAim;

    function skillAim() {
      return { x: aim.x, y: aim.y, ent: aim.ent, yaw: aim.yaw, ground: aim.hit === 'ground' };
    }

    m.cmdSkill = (slot) => {
      const p = m.player;
      if (!p.alive || m.over || m.introLeft > 0) return false;
      const ok = GZ.Skills.cast(m, p, slot, skillAim());
      if (ok) {
        m.control.recoil = Math.max(m.control.recoil, 0.04);
        m.control.fovKick = Math.max(m.control.fovKick, 4);
        m.sound('skill', p.x, p.y);
      }
      return ok;
    };

    function dodgeStep(e) {
      if (!input.dodgeQueued) return;
      input.dodgeQueued = false;
      if (m.t < m.control.dodgeReadyAt || e.dash || e.casting || m.t < e.st.stunUntil) return;
      let dx;
      let dy;
      if (input.f || input.r) {
        dx = aim.dx * input.f - aim.dy * input.r;
        dy = aim.dy * input.f + aim.dx * input.r;
      } else {
        dx = -aim.dx;
        dy = -aim.dy;
      }
      const l = Math.hypot(dx, dy) || 1;
      dx /= l;
      dy /= l;
      const speedBoost = e.st.vehicle ? 1.15 : 1;
      e.dodge = { vx: (dx * DODGE.dist * speedBoost) / DODGE.dur, vy: (dy * DODGE.dist * speedBoost) / DODGE.dur, until: m.t + DODGE.dur, dir: Math.atan2(dy, dx) };
      e.iframeUntil = m.t + DODGE.iframe;
      m.control.dodgeReadyAt = m.t + DODGE.cd;
      m.breakStealth(e);
      m.sfx('dodge', e.x, e.y, { h: 70, size: 24, color: '#00f0ff' });
      m.fx.push({ k: 'afterimage', x: e.x, y: e.y, facing: e.facing, life: 0.35, max: 0.35 });
      m.control.fovKick = Math.max(m.control.fovKick, 9);
      m.sound('dodge', e.x, e.y);
    }

    function jumpStep(e, dt) {
      if (input.jumpQueued) {
        input.jumpQueued = false;
        const blocked = e.z > 0 || e.casting || e.dash || e.st.vehicle || m.t < e.st.stunUntil || m.t < e.st.rootUntil || m.introLeft > 0;
        if (!blocked) {
          e.vz = JUMP.v;
          e.z = 1e-4;
          m.fx.push({ k: 'spark', x: e.x, y: e.y, h: 4, color: '#ffffff', life: 0.18, max: 0.18 });
        }
      }
      if (!(e.z > 0)) {
        e.z = 0;
        e.vz = 0;
        return;
      }
      e.vz -= JUMP.g * dt;
      e.z += e.vz * dt;
      if (e.z <= 0) {
        e.z = 0;
        e.vz = 0;
        m.fx.push({ k: 'spark', x: e.x, y: e.y, h: 4, color: '#cfd8e0', life: 0.16, max: 0.16 });
        m.control.fovKick = Math.max(m.control.fovKick, 3);
      }
    }

    function fireStep(e) {
      if (e.casting || e.capture || e.dash || e.dodge || m.t < e.st.stunUntil) return;
      const spec = GZ.Skills.basicSpec(m, e);
      if (!spec) return;
      if (spec.type === 'xdelay') {
        if (input.fire) GZ.Skills.holdXDelay(m, e, spec, aim);
        return;
      }
      if (!input.fire || m.t < e.atkAt) return;
      const iv = spec.interval * e.cdMult;
      const s = spec;
      e.atkAt = m.t + iv;
      let target;
      if (spec.type === 'melee') {
        let best = null;
        let bd = Infinity;
        for (const o of m.entities) {
          if (!o.alive || !m.isEnemy(e, o) || !m.canSee(e, o)) continue;
          const d = dist(e.x, e.y, o.x, o.y) - o.r;
          if (d > spec.range + 46) continue;
          const da = Math.abs(normAngle(angleTo(e.x, e.y, o.x, o.y) - aim.yaw));
          if (da > 0.75) continue;
          const score = d + da * 90;
          if (score < bd) {
            bd = score;
            best = o;
          }
        }
        target = best ? { x: best.x, y: best.y } : { x: e.x + aim.dx * 120, y: e.y + aim.dy * 120 };
        const maxLunge = spec.lunge != null ? spec.lunge : 28;
        const lunge = best ? Math.min(maxLunge + 8, Math.max(0, dist(e.x, e.y, best.x, best.y) - best.r - e.r)) : maxLunge;
        const la = angleTo(e.x, e.y, target.x, target.y);
        m.moveBy(e, Math.cos(la) * lunge, Math.sin(la) * lunge);
        m.control.recoil = 0.06;
        m.control.fovKick = Math.max(m.control.fovKick, 7);
        m.shake(1.4);
      } else {
        const ad = dist(e.x, e.y, aim.x, aim.y);
        target = aim.ent ? { x: aim.ent.x, y: aim.ent.y } : ad > 50 ? { x: aim.x, y: aim.y } : { x: e.x + aim.dx * 100, y: e.y + aim.dy * 100 };
        const rc = spec.recoil || (spec.type === 'beam' ? { cam: 0.04, fov: 4, kick: 0 } : { cam: 0.028, fov: 3, kick: 0.012 });
        m.control.recoil = Math.max(m.control.recoil, rc.cam || 0);
        m.control.fovKick = Math.max(m.control.fovKick, rc.fov || 0);
        input.pitchKick = (input.pitchKick || 0) + (rc.kick || 0);
        if (rc.shake) m.shake(rc.shake);
      }
      e.attackFacing = true;
      GZ.Skills.doBasic(m, e, target, s, { aimH: aim.h, player: true });
      m.sound(spec.type === 'melee' ? 'swing' : spec.type === 'spread' ? 'shotgun' : spec.type === 'beam' ? 'beam' : 'shot', e.x, e.y);
    }

    m.playerStep = (e, dt) => {
      if (!e.alive) return;
      if (input.pitchKick) {
        input.pitch = clamp(input.pitch + input.pitchKick, PITCH_MIN, PITCH_MAX);
        input.kickDebt = (input.kickDebt || 0) + input.pitchKick;
        input.pitchKick = 0;
      }
      if (input.kickDebt > 0) {
        const back = Math.min(input.kickDebt, dt * 0.5);
        input.kickDebt -= back;
        input.pitch = clamp(input.pitch - back, PITCH_MIN, PITCH_MAX);
      }
      const c = m.control;
      c.recoil = Math.max(0, c.recoil - dt * 0.4);
      c.bloom = Math.max(0, c.bloom - dt * FX.bloom.decayPerSec);
      c.fovKick = Math.max(0, c.fovKick - dt * 40);
      jumpStep(e, dt);
      computeAim();
      e.attackFacing = false;
      const locked = e.casting || m.t < e.st.stunUntil || m.introLeft > 0;
      if (!locked) e.facing = aim.yaw;

      if (e.dodge) {
        const d = e.dodge;
        if (m.t >= d.until) e.dodge = null;
        else {
          m.moveBy(e, d.vx * dt, d.vy * dt);
          if (Math.random() < 0.7) m.fx.push({ k: 'spark', x: e.x, y: e.y, h: 20, color: '#00f0ff', life: 0.2, max: 0.2 });
          return;
        }
      }
      dodgeStep(e);
      if (e.dodge) return;

      let tvx = 0;
      let tvy = 0;
      const canMove = !e.dash && !locked && m.t >= e.st.rootUntil;
      if (canMove && (input.f || input.r)) {
        let dx = aim.dx * input.f - aim.dy * input.r;
        let dy = aim.dy * input.f + aim.dx * input.r;
        const l = Math.hypot(dx, dy) || 1;
        dx /= l;
        dy /= l;
        // 後退／側移減速（人體慣性）；後退再慢，避免 moonwalk 感
        const dirMult = input.f < 0 ? 0.52 : input.f === 0 ? 0.82 : 1;
        const sp = e.speed * dirMult * (input.ads ? 0.62 : 1);
        tvx = dx * sp;
        tvy = dy * sp;
      }
      // 後退加速更鈍、前進更快跟手
      const accel = tvx || tvy ? (input.f < 0 ? 7.5 : 12) : 16;
      const k = Math.min(1, dt * accel);
      c.vx += (tvx - c.vx) * k;
      c.vy += (tvy - c.vy) * k;
      if (Math.abs(c.vx) < 1) c.vx = 0;
      if (Math.abs(c.vy) < 1) c.vy = 0;
      c.moving = !!(c.vx || c.vy);
      if (c.moving) m.moveBy(e, c.vx * dt, c.vy * dt);
      e.vx = c.vx;
      e.vy = c.vy;
      fireStep(e);
    };
    computeAim();
  }

  GZ.Control = { attach, UNIT, CAM, DODGE, JUMP, PITCH_MIN, PITCH_MAX };
})();
