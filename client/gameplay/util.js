(function () {
  const GZ = (window.GZ = window.GZ || {});

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
  const angleTo = (ax, ay, bx, by) => Math.atan2(by - ay, bx - ax);
  const lerp = (a, b, t) => a + (b - a) * t;
  const normAngle = (a) => {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  };

  function circleRectPush(cx, cy, r, o) {
    const nx = clamp(cx, o.x, o.x + o.w);
    const ny = clamp(cy, o.y, o.y + o.h);
    let dx = cx - nx;
    let dy = cy - ny;
    const d2 = dx * dx + dy * dy;
    if (d2 > r * r) return null;
    if (d2 === 0) {
      const l = cx - o.x;
      const rr = o.x + o.w - cx;
      const t = cy - o.y;
      const b = o.y + o.h - cy;
      const m = Math.min(l, rr, t, b);
      if (m === l) return { x: -(l + r), y: 0 };
      if (m === rr) return { x: rr + r, y: 0 };
      if (m === t) return { x: 0, y: -(t + r) };
      return { x: 0, y: b + r };
    }
    const d = Math.sqrt(d2);
    return { x: (dx / d) * (r - d), y: (dy / d) * (r - d) };
  }

  function segRect(x1, y1, x2, y2, o) {
    let t0 = 0;
    let t1 = 1;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const p = [-dx, dx, -dy, dy];
    const q = [x1 - o.x, o.x + o.w - x1, y1 - o.y, o.y + o.h - y1];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) {
        if (q[i] < 0) return null;
      } else {
        const t = q[i] / p[i];
        if (p[i] < 0) {
          if (t > t1) return null;
          if (t > t0) t0 = t;
        } else {
          if (t < t0) return null;
          if (t < t1) t1 = t;
        }
      }
    }
    return t0;
  }

  /** 矮掩體：站得近（探身）可越牆射擊；遠處射來的子彈／視線會被擋 */
  const LEAN = 56;
  function distPointRect(px, py, o) {
    return Math.hypot(px - clamp(px, o.x, o.x + o.w), py - clamp(py, o.y, o.y + o.h));
  }
  function blocksShot(o, ox, oy) {
    return !o.low || distPointRect(ox, oy, o) > LEAN;
  }

  function distPointSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    let t = l2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / l2;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  /** 攻擊者相對目標 facing 的前後關係：1＝正前方、−1＝正背後（用 cos） */
  function facingDot(attackerX, attackerY, targetX, targetY, targetFacing) {
    const dx = attackerX - targetX;
    const dy = attackerY - targetY;
    const len = Math.hypot(dx, dy) || 1;
    return (Math.cos(targetFacing) * dx + Math.sin(targetFacing) * dy) / len;
  }

  GZ.Util = { mulberry32, clamp, dist, angleTo, lerp, normAngle, circleRectPush, segRect, distPointSeg, distPointRect, blocksShot, LEAN, facingDot };
})();
