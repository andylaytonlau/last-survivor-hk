(function () {
  const GZ = (window.GZ = window.GZ || {});

  function buildGrid(map, inflate) {
    const cell = map.cell || 40;
    const cols = Math.ceil(map.width / cell);
    const rows = Math.ceil(map.height / cell);
    const blocked = new Uint8Array(cols * rows);
    map.obstacles.forEach((o) => {
      if (o.kind !== 'building' && o.kind !== 'stall') {
        // 小型掩體（護欄、的士、花槽…）：只封住格心落入膨脹矩形的格，避免 40px 格網把窄縫整段堵死
        const inf = inflate + 10;
        const cx0 = Math.max(0, Math.floor((o.x - inf) / cell));
        const cx1 = Math.min(cols - 1, Math.floor((o.x + o.w + inf) / cell));
        const cy0 = Math.max(0, Math.floor((o.y - inf) / cell));
        const cy1 = Math.min(rows - 1, Math.floor((o.y + o.h + inf) / cell));
        for (let cy = cy0; cy <= cy1; cy++)
          for (let cx = cx0; cx <= cx1; cx++) {
            const mx = (cx + 0.5) * cell;
            const my = (cy + 0.5) * cell;
            if (mx > o.x - inf && mx < o.x + o.w + inf && my > o.y - inf && my < o.y + o.h + inf) blocked[cy * cols + cx] = 1;
          }
        return;
      }
      const x0 = Math.max(0, Math.floor((o.x - inflate) / cell));
      const x1 = Math.min(cols - 1, Math.floor((o.x + o.w + inflate) / cell));
      const y0 = Math.max(0, Math.floor((o.y - inflate) / cell));
      const y1 = Math.min(rows - 1, Math.floor((o.y + o.h + inflate) / cell));
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) blocked[cy * cols + cx] = 1;
    });
    return { cell, cols, rows, blocked, map };
  }

  const idx = (g, cx, cy) => cy * g.cols + cx;

  function lineClear(g, x0, y0, x1, y1) {
    const d = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.ceil(d / (g.cell * 0.5));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const cx = Math.floor((x0 + (x1 - x0) * t) / g.cell);
      const cy = Math.floor((y0 + (y1 - y0) * t) / g.cell);
      if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows || g.blocked[idx(g, cx, cy)]) return false;
    }
    return true;
  }

  function nearestFree(g, cx, cy) {
    cx = Math.max(0, Math.min(g.cols - 1, cx));
    cy = Math.max(0, Math.min(g.rows - 1, cy));
    if (!g.blocked[idx(g, cx, cy)]) return [cx, cy];
    for (let r = 1; r < 12; r++) {
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) continue;
          if (!g.blocked[idx(g, x, y)]) return [x, y];
        }
    }
    return null;
  }

  class Heap {
    constructor() {
      this.a = [];
    }
    push(n) {
      const a = this.a;
      a.push(n);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (a[p].f <= a[i].f) break;
        [a[p], a[i]] = [a[i], a[p]];
        i = p;
      }
    }
    pop() {
      const a = this.a;
      const top = a[0];
      const last = a.pop();
      if (a.length) {
        a[0] = last;
        let i = 0;
        for (;;) {
          let l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < a.length && a[l].f < a[m].f) m = l;
          if (r < a.length && a[r].f < a[m].f) m = r;
          if (m === i) break;
          [a[m], a[i]] = [a[i], a[m]];
          i = m;
        }
      }
      return top;
    }
    get size() {
      return this.a.length;
    }
  }

  const NB = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [-1, -1, 1.414],
  ];

  /** 回傳路徑點陣列 [{x,y}...]；無路徑回傳 null */
  function findPath(g, sx, sy, tx, ty) {
    if (lineClear(g, sx, sy, tx, ty)) return [{ x: tx, y: ty }];
    const s = nearestFree(g, Math.floor(sx / g.cell), Math.floor(sy / g.cell));
    const t = nearestFree(g, Math.floor(tx / g.cell), Math.floor(ty / g.cell));
    if (!s || !t) return null;
    const N = g.cols * g.rows;
    const gScore = new Float32Array(N).fill(Infinity);
    const from = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const open = new Heap();
    const si = idx(g, s[0], s[1]);
    const ti = idx(g, t[0], t[1]);
    gScore[si] = 0;
    open.push({ i: si, f: 0 });
    let found = false;
    let guard = 0;
    while (open.size && guard++ < 20000) {
      const cur = open.pop();
      if (closed[cur.i]) continue;
      closed[cur.i] = 1;
      if (cur.i === ti) {
        found = true;
        break;
      }
      const cx = cur.i % g.cols;
      const cy = (cur.i / g.cols) | 0;
      for (let k = 0; k < 8; k++) {
        const nx = cx + NB[k][0];
        const ny = cy + NB[k][1];
        if (nx < 0 || ny < 0 || nx >= g.cols || ny >= g.rows) continue;
        const ni = idx(g, nx, ny);
        if (g.blocked[ni] || closed[ni]) continue;
        if (NB[k][2] > 1 && (g.blocked[idx(g, cx + NB[k][0], cy)] || g.blocked[idx(g, cx, cy + NB[k][1])])) continue;
        const ng = gScore[cur.i] + NB[k][2];
        if (ng < gScore[ni]) {
          gScore[ni] = ng;
          from[ni] = cur.i;
          const h = Math.hypot(nx - t[0], ny - t[1]);
          open.push({ i: ni, f: ng + h });
        }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let c = ti; c !== -1; c = from[c]) cells.push(c);
    cells.reverse();
    let pts = cells.map((c) => ({
      x: (c % g.cols) * g.cell + g.cell / 2,
      y: ((c / g.cols) | 0) * g.cell + g.cell / 2,
    }));
    pts[0] = { x: sx, y: sy };
    const out = [];
    let anchor = 0;
    for (let i = 1; i < pts.length; i++) {
      if (!lineClear(g, pts[anchor].x, pts[anchor].y, pts[i].x, pts[i].y)) {
        out.push(pts[i - 1]);
        anchor = i - 1;
      }
    }
    out.push(pts[pts.length - 1]);
    if (!g.blocked[idx(g, Math.floor(tx / g.cell), Math.floor(ty / g.cell))]) out.push({ x: tx, y: ty });
    return out;
  }

  GZ.Path = { buildGrid, findPath, lineClear };
})();
