(function () {
  const GZ = (window.GZ = window.GZ || {});
  const SKILL_KEYS = { q: 'Q', e: 'W', f: 'E', r: 'R' };
  const SENS = 0.0023;

  /**
   * 第三人稱輸入：WASD 移動、滑鼠（Pointer Lock）轉鏡頭／瞄準、左鍵射擊、右鍵精準瞄準、Space 跳躍、Shift 閃避。
   * Q 主武器技、E 副武器技（原 W 槽）、F 隱身、R 載具。
   * 若瀏覽器拒絕 Pointer Lock，退回「滑鼠位置偏離畫面中心 = 轉向」的備援模式。
   */
  function bind(m, canvas, ui) {
    ui = ui || {};
    const keys = {};
    const fb = { active: false, x: 0, y: 0 };
    let locked = false;

    const refreshMove = () => {
      const f = (keys.w || keys.arrowup ? 1 : 0) - (keys.s || keys.arrowdown ? 1 : 0);
      const r = (keys.d || keys.arrowright ? 1 : 0) - (keys.a || keys.arrowleft ? 1 : 0);
      m.setMove(f, r);
    };
    const keydown = (ev) => {
      if (ev.target && /INPUT|TEXTAREA/.test(ev.target.tagName)) return;
      const k = ev.key.toLowerCase();
      if (k === ' ' || k === 'spacebar') {
        ev.preventDefault();
        if (!ev.repeat) m.cmdJump();
        return;
      }
      if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight' || k === 'shift') {
        ev.preventDefault();
        if (!ev.repeat) m.cmdDodge();
        return;
      }
      if (ev.repeat) return;
      if (SKILL_KEYS[k]) {
        m.cmdSkill(SKILL_KEYS[k]);
        return;
      }
      if (k === 'm' && GZ.Audio) GZ.Audio.toggleMute();
      if ('wasd'.indexOf(k) !== -1 || k.indexOf('arrow') === 0) {
        keys[k] = true;
        ev.preventDefault();
        refreshMove();
      }
    };
    const keyup = (ev) => {
      const k = ev.key.toLowerCase();
      if (keys[k]) {
        keys[k] = false;
        refreshMove();
      }
    };
    const mousemove = (ev) => {
      if (locked) {
        const s = SENS * (m.input.ads ? 0.62 : 1);
        m.setLook(ev.movementX * s, -ev.movementY * s);
      } else {
        fb.x = ev.clientX;
        fb.y = ev.clientY;
      }
    };
    const mousedown = (ev) => {
      if (GZ.Audio) GZ.Audio.unlock();
      if (!locked && !fb.active && canvas.requestPointerLock) {
        try {
          const p = canvas.requestPointerLock();
          if (p && p.catch) p.catch(() => enableFallback());
        } catch (e) {
          enableFallback();
        }
      }
      if (ev.button === 0) m.setFire(true);
      if (ev.button === 2) m.setAds(true);
      ev.preventDefault();
    };
    const mouseup = (ev) => {
      if (ev.button === 0) m.setFire(false);
      if (ev.button === 2) m.setAds(false);
    };
    const ctxmenu = (ev) => ev.preventDefault();
    const lockChange = () => {
      locked = document.pointerLockElement === canvas;
      if (ui.onLockChange) ui.onLockChange(locked || fb.active);
    };
    const lockError = () => enableFallback();
    const enableFallback = () => {
      if (fb.active) return;
      fb.active = true;
      fb.x = window.innerWidth / 2;
      fb.y = window.innerHeight / 2;
      if (ui.onLockChange) ui.onLockChange(true);
      if (ui.onFallback) ui.onFallback();
    };
    const blur = () => {
      Object.keys(keys).forEach((k) => (keys[k] = false));
      refreshMove();
      m.setFire(false);
      m.setAds(false);
    };

    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', blur);
    window.addEventListener('mousemove', mousemove);
    canvas.addEventListener('mousedown', mousedown);
    window.addEventListener('mouseup', mouseup);
    canvas.addEventListener('contextmenu', ctxmenu);
    document.addEventListener('pointerlockchange', lockChange);
    document.addEventListener('pointerlockerror', lockError);

    return {
      tick(dt) {
        if (!fb.active || locked) return;
        const dx = (fb.x - window.innerWidth / 2) / (window.innerWidth / 2);
        const dy = (fb.y - window.innerHeight / 2) / (window.innerHeight / 2);
        const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v - Math.sign(v) * 0.12);
        m.setLook(dz(dx) * 3.0 * dt, -dz(dy) * 1.6 * dt);
      },
      isLocked: () => locked || fb.active,
      requestLock() {
        if (canvas.requestPointerLock) canvas.requestPointerLock();
      },
      unbind() {
        window.removeEventListener('keydown', keydown);
        window.removeEventListener('keyup', keyup);
        window.removeEventListener('blur', blur);
        window.removeEventListener('mousemove', mousemove);
        canvas.removeEventListener('mousedown', mousedown);
        window.removeEventListener('mouseup', mouseup);
        canvas.removeEventListener('contextmenu', ctxmenu);
        document.removeEventListener('pointerlockchange', lockChange);
        document.removeEventListener('pointerlockerror', lockError);
        if (document.pointerLockElement === canvas) document.exitPointerLock();
      },
    };
  }

  GZ.Input = { bind };
})();
