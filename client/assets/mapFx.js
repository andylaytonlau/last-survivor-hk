/**
 * 旺角夜景：地面烘焙（積水反射／霓虹光溜）、立面 shader（InstancedMesh）、招牌圖集（InstancedMesh）、
 * 分塊合併道具（掩體／攤檔／路燈）、光暈 billboard、動態燈池、程序化天空（光害／雲／天際線）、
 * 遠景低 poly 城市、濕地延伸、地平線霓虹霧帶、雨、雷暴、地標（黑球／彌敦道路口／佔領圈）。
 * 性能原則：靜態物件合併成少量 draw call、動態點光源固定上限、細節按距離顯示、品質分三檔（遠景／天空／haze 隨 ?q=）。
 */
(function () {
  const GZ = (window.GZ = window.GZ || {});
  const U = 24;
  const FONT = '"Noto Sans TC","Microsoft JhengHei","WenQuanYi Micro Hei","PingFang TC",sans-serif';
  let THREE = null;

  // ---------- 品質檔位 ----------
  // 燈預算：場景點燈總上限 = flash(1) + key/rim(低檔只 key) + pool(lights) + ball(med/high)
  // 陰影：只有月亮 DirectionalLight 投射；點燈永不投影。low 關陰影；med BasicShadowMap；high PCFSoft。
  const TIERS = {
    // farCity／skySeg／apron／haze／stars：遠景與大氣預算；低檔少 instance、簡天空、可關 haze 帶。
    // neonBleed／wetBoost／dofApprox：高檔才開重效果（對齊 Gantz:O 即時光影）。
    low: { name: 'low', pr: 1, shadow: 0, shadowType: 'none', lights: 1, ballLight: 0, charRim: 0, pointCap: 4, rain: 0, rainStorm: 260, ground: 0.34, aux: 0.24, detail: 34, atlas: 0.5, smoke: 18, aniso: 2, halo: 0.7, farCity: 42, skySegW: 20, skySegH: 12, apron: 0.55, haze: 0, stars: 90, neonBleed: 0.55, wetBoost: 0, dofApprox: 0 },
    med: { name: 'med', pr: 1.25, shadow: 1024, shadowType: 'basic', lights: 2, ballLight: 1, charRim: 1, pointCap: 6, rain: 420, rainStorm: 900, ground: 0.52, aux: 0.3, detail: 52, atlas: 0.5, smoke: 36, aniso: 4, halo: 1, farCity: 96, skySegW: 28, skySegH: 16, apron: 0.72, haze: 1, stars: 240, neonBleed: 0.9, wetBoost: 0.35, dofApprox: 0 },
    high: { name: 'high', pr: 1.5, shadow: 2048, shadowType: 'soft', lights: 3, ballLight: 1, charRim: 1, pointCap: 7, rain: 800, rainStorm: 1700, ground: 0.8, aux: 0.4, detail: 76, atlas: 1, smoke: 56, aniso: 8, halo: 1, farCity: 168, skySegW: 36, skySegH: 20, apron: 1, haze: 1, stars: 420, neonBleed: 1.35, wetBoost: 0.85, dofApprox: 1 },
  };

  // 幀率守門：中端桌面約 60、低端可玩（≥30／短時 25）。真機數字見 Library docs/perf-benchmark.md。
  // CI／swiftshader 只守燈／陰影欄位與 calls／tris 相對基準，唔當真機 FPS。
  const PERF_GATE = {
    order: ['high', 'med', 'low'],
    fps: {
      high: { sustain: 50, seek: 60 },
      med: { sustain: 38, seek: 55 },
      low: { sustain: 24, seek: 30 },
    },
    warmupMs: 4000,
    sampleMs: 500,
    badSamples: 4,
    // CI 軟渲染相對上限（calls／tris）；真機可更高或更低，唔填入真機表
    ciCaps: {
      low: { calls: 220, tris: 950000 },
      med: { calls: 280, tris: 1400000 },
      high: { calls: 360, tris: 1900000 },
    },
  };

  function forcedTierName() {
    try {
      const q = new URLSearchParams(location.search).get('q');
      if (q && TIERS[q]) return q;
    } catch (e) {
      /* 私隱模式 */
    }
    return null;
  }

  function wantAutoGate() {
    try {
      const sp = new URLSearchParams(location.search);
      if (sp.get('autogate') === '0' || sp.get('bench') === '1') return false;
      if (sp.get('autogate') === '1') return true;
      // 強制 ?q= 方便對照量度，預設唔自動降；冇強制先開守門
      return !forcedTierName();
    } catch (e) {
      return true;
    }
  }

  function persistTier(name) {
    if (!name || !TIERS[name]) return;
    try {
      localStorage.setItem('gz.q', name);
      localStorage.setItem('gz.q.auto', '1');
    } catch (e) {
      /* 私隱模式 */
    }
  }

  /** 局中軟降檔：改 pixelRatio／陰影／角色 rim·fill；幾何預算下次完整 init 才生效 */
  function softApplyQuality(renderer, tier, lights) {
    if (!renderer || !tier) return;
    try {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, tier.pr));
      renderer.shadowMap.enabled = tier.shadow > 0;
      if (tier.shadow > 0) {
        renderer.shadowMap.type = tier.shadowType === 'basic' ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
      }
      renderer.toneMappingExposure = tier.name === 'high' ? 0.98 : tier.name === 'med' ? 1.02 : 1.06;
      if (lights) {
        if (lights.rimLight) {
          lights.rimLight.visible = !!tier.charRim;
          if (!tier.charRim) lights.rimLight.intensity = 0;
        }
        if (lights.fillLight) {
          lights.fillLight.visible = tier.name !== 'low';
          if (tier.name === 'low') lights.fillLight.intensity = 0;
        }
        if (lights.moon) {
          lights.moon.castShadow = tier.shadow > 0;
          if (tier.shadow > 0) lights.moon.shadow.mapSize.set(tier.shadow, tier.shadow);
        }
      }
    } catch (e) {
      /* WebGL context lost */
    }
  }

  function nextLowerTier(name) {
    const i = PERF_GATE.order.indexOf(name);
    if (i < 0 || i >= PERF_GATE.order.length - 1) return null;
    return TIERS[PERF_GATE.order[i + 1]];
  }

  function detectTier() {
    let q = null;
    try {
      q = new URLSearchParams(location.search).get('q');
      if (!q) q = localStorage.getItem('gz.q');
    } catch (e) {
      /* 私隱模式 */
    }
    if (q && TIERS[q]) return TIERS[q];
    const ua = navigator.userAgent || '';
    const mobile = /Android|iPhone|iPad|Mobile/i.test(ua) || (window.matchMedia && matchMedia('(pointer:coarse)').matches && Math.min(innerWidth, innerHeight) < 820);
    const cores = navigator.hardwareConcurrency || 4;
    const mem = navigator.deviceMemory || 4;
    if (mobile || cores <= 2 || mem <= 2) return TIERS.low;
    if (cores <= 4 || mem <= 4) return TIERS.med;
    return TIERS.high;
  }

  // ---------- 工具 ----------
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const hash = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const canvasOf = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.round(w));
    c.height = Math.max(2, Math.round(h));
    return c;
  };
  const texOf = (c, srgb, aniso) => {
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso || 1;
    return t;
  };
  const rectsOverlap = (a, b, pad) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

  const UN = {
    uTime: { value: 0 },
    uBlack: { value: 0 },
    uStorm: { value: 0 },
  };

  // ---------- 合併幾何建構器（頂點色 + 自發光權重）----------
  const FACES = [
    { n: [1, 0, 0], v: [[0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5]] },
    { n: [-1, 0, 0], v: [[-0.5, -0.5, -0.5], [-0.5, -0.5, 0.5], [-0.5, 0.5, 0.5], [-0.5, 0.5, -0.5]] },
    { n: [0, 1, 0], v: [[-0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5]] },
    { n: [0, -1, 0], v: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, -0.5, 0.5], [-0.5, -0.5, 0.5]] },
    { n: [0, 0, 1], v: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
    { n: [0, 0, -1], v: [[0.5, -0.5, -0.5], [-0.5, -0.5, -0.5], [-0.5, 0.5, -0.5], [0.5, 0.5, -0.5]] },
  ];
  class GeoBuilder {
    constructor() {
      this.pos = [];
      this.nor = [];
      this.col = [];
      this.emi = [];
      this.idx = [];
      this.n = 0;
    }
    box(cx, cy, cz, sx, sy, sz, hex, emis, ry) {
      const c = new THREE.Color(hex);
      const cs = Math.cos(ry || 0);
      const sn = Math.sin(ry || 0);
      for (const f of FACES) {
        const nx = f.n[0] * cs + f.n[2] * sn;
        const nz = -f.n[0] * sn + f.n[2] * cs;
        const base = this.n;
        for (const v of f.v) {
          const lx = v[0] * sx;
          const lz = v[2] * sz;
          this.pos.push(cx + lx * cs + lz * sn, cy + v[1] * sy, cz - lx * sn + lz * cs);
          this.nor.push(nx, f.n[1], nz);
          const shade = f.n[1] > 0 ? 1.12 : f.n[1] < 0 ? 0.3 : v[1] < 0 ? 0.62 : 1;
          this.col.push(c.r * shade, c.g * shade, c.b * shade);
          this.emi.push(emis || 0);
          this.n++;
        }
        this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
    get empty() {
      return this.n === 0;
    }
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
      g.setAttribute('aEmis', new THREE.Float32BufferAttribute(this.emi, 1));
      g.setIndex(this.n > 65000 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      return g;
    }
  }

  // ---------- 環境貼圖（濕地反射、黑球、玻璃）----------
  function makeEnv(renderer) {
    const es = new THREE.Scene();
    const geo = new THREE.SphereGeometry(60, 32, 16);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const top = new THREE.Color(0x24305c);
    const hor = new THREE.Color(0x3a2a52);
    const bot = new THREE.Color(0x0a0a10);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i) / 60;
      if (t >= 0) tmp.copy(hor).lerp(top, Math.pow(t, 0.55));
      else tmp.copy(hor).lerp(bot, Math.min(1, -t * 1.5));
      col.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    es.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const panel = (w, h, c, k, x, y, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      es.add(m);
    };
    panel(40, 14, 0x00f0ff, 2.6, -30, 14, 30);
    panel(36, 12, 0xff2a8a, 2.8, 36, 12, 10);
    panel(30, 10, 0xffb060, 2.4, 6, 10, -42);
    panel(24, 24, 0xbcd0ff, 1.2, 0, 50, 0);
    panel(22, 8, 0x6dff9a, 1.8, -40, 8, -14);
    const pm = new THREE.PMREMGenerator(renderer);
    const rt = pm.fromScene(es, 0.04);
    pm.dispose();
    geo.dispose();
    return rt;
  }

  // ---------- 招牌圖集 ----------
  const V_SIGNS = [
    ['大排檔', '#ff3b55'],
    ['麵家', '#ffc83a'],
    ['藥房', '#5dffa0'],
    ['夜總會', '#ff4fd0'],
    ['金行', '#ffd24a'],
    ['酒吧', '#35f0ff'],
    ['電器', '#3fa8ff'],
    ['燒味', '#ff8a3a'],
  ];
  const H_SIGNS = [
    ['MONG KOK', '#35f0ff'],
    ['旺角夜市', '#ff4fa8'],
    ['HOTEL', '#ffd24a'],
    ['美食廣場', '#ff8a3a'],
    ['CAFE 88', '#5dffa0'],
    ['24H 便利店', '#3fa8ff'],
    ['手機維修', '#35f0ff'],
    ['KARAOKE', '#ff4fd0'],
    ['燒鵝飯店', '#ffc83a'],
    ['波鞋專門', '#ff3b55'],
    ['DISCO', '#b36bff'],
    ['茶餐廳', '#ffd24a'],
    ['FASHION', '#ff4fa8'],
    ['潮流百貨', '#35f0ff'],
    ['POKER', '#5dffa0'],
    ['NIGHT 旺角', '#ff3b55'],
  ];

  function bakeSigns(cfg) {
    const k = cfg.atlas;
    const AW = 2048;
    const AH = 1024;
    const c = canvasOf(AW * k, AH * k);
    const g = c.getContext('2d');
    g.scale(k, k);
    g.clearRect(0, 0, AW, AH);
    const neon = (txt, x, y, color, size, maxW, vertical) => {
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '900 ' + size + 'px ' + FONT;
      if (!vertical) {
        const w = g.measureText(txt).width;
        if (w > maxW) {
          size = Math.floor((size * maxW) / w);
          g.font = '900 ' + size + 'px ' + FONT;
        }
      }
      const draw = () => {
        if (vertical) {
          const chars = Array.from(txt);
          const gap = size * 1.02;
          const y0 = y - ((chars.length - 1) * gap) / 2;
          chars.forEach((ch, i) => g.fillText(ch, x, y0 + i * gap));
        } else g.fillText(txt, x, y);
      };
      g.save();
      g.shadowColor = color;
      g.shadowBlur = 34;
      g.fillStyle = color;
      draw();
      g.shadowBlur = 14;
      draw();
      g.shadowBlur = 0;
      g.fillStyle = '#fff6f0';
      g.globalAlpha = 0.85;
      g.font = '900 ' + Math.floor(size * 0.94) + 'px ' + FONT;
      draw();
      g.restore();
    };
    const panel = (x, y, w, h, color) => {
      g.save();
      g.fillStyle = 'rgba(10,8,16,0.94)';
      g.strokeStyle = color;
      g.lineWidth = 7;
      g.shadowColor = color;
      g.shadowBlur = 22;
      const r = 22;
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r);
      g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r);
      g.arcTo(x, y, x + w, y, r);
      g.closePath();
      g.fill();
      g.shadowBlur = 0;
      g.globalAlpha = 0.3;
      g.fillStyle = color;
      g.fill();
      g.globalAlpha = 1;
      g.shadowBlur = 22;
      g.stroke();
      g.restore();
    };
    const cells = { v: [], h: [] };
    V_SIGNS.forEach(([txt, col], i) => {
      const x = i * 256;
      panel(x + 14, 14, 228, 484, col);
      neon(txt, x + 128, 256, col, txt.length > 3 ? 100 : 128, 0, true);
      cells.v.push({ u: (x + 4) / AW, v: 1 - 508 / AH, du: 248 / AW, dv: 504 / AH, color: col });
    });
    H_SIGNS.forEach(([txt, col], i) => {
      const x = (i % 4) * 512;
      const y = 512 + Math.floor(i / 4) * 128;
      panel(x + 12, y + 10, 488, 108, col);
      neon(txt, x + 256, y + 66, col, 74, 430, false);
      cells.h.push({ u: (x + 4) / AW, v: 1 - (y + 124) / AH, du: 504 / AW, dv: 120 / AH, color: col });
    });
    return { tex: texOf(c, true, 4), cells };
  }

  // ---------- 地面烘焙 ----------
  function streetSegments(map, s, axis) {
    const cross = axis === 'v' ? map.streets.horizontal : map.streets.vertical;
    const len = axis === 'v' ? map.height : map.width;
    const out = [];
    let cur = 0;
    cross.forEach((x) => {
      const a = x.c - x.w / 2 - 56;
      const b = x.c + x.w / 2 + 56;
      if (a > cur) out.push([cur, a]);
      cur = Math.max(cur, b);
    });
    if (cur < len) out.push([cur, len]);
    return out;
  }

  function bakeGround(map, cfg, emitters, props, tier) {
    const W = map.width;
    const H = map.height;
    const mk = (s) => {
      const c = canvasOf(W * s, H * s);
      const g = c.getContext('2d');
      g.scale(c.width / W, c.height / H);
      return { c, g, k: c.width / W };
    };
    const A = mk(cfg.ground);
    const E = mk(cfg.aux);
    const R = mk(cfg.aux);
    const r = rng(20260101);
    const gA = A.g;
    const buildings = map.obstacles.filter((o) => o.kind === 'building');
    const roads = [];
    map.streets.vertical.forEach((s) => roads.push({ x: s.c - s.w / 2, y: 0, w: s.w, h: H }));
    map.streets.horizontal.forEach((s) => roads.push({ x: 0, y: s.c - s.w / 2, w: W, h: s.w }));
    const onRoad = (x, y, pad) => roads.some((q) => x > q.x - (pad || 0) && x < q.x + q.w + (pad || 0) && y > q.y - (pad || 0) && y < q.y + q.h + (pad || 0));

    // 人行道磚紋
    gA.fillStyle = '#272830';
    gA.fillRect(0, 0, W, H);
    const tile = 36;
    for (let x = 0; x < W; x += tile)
      for (let y = 0; y < H; y += tile) {
        const v = r();
        gA.fillStyle = v < 0.5 ? 'rgba(255,255,255,' + (0.01 + v * 0.05) + ')' : 'rgba(0,0,0,' + (v - 0.4) * 0.12 + ')';
        gA.fillRect(x, y, tile, tile);
      }
    gA.strokeStyle = 'rgba(0,0,0,0.32)';
    gA.lineWidth = 1.4;
    gA.beginPath();
    for (let x = 0; x <= W; x += tile) (gA.moveTo(x, 0), gA.lineTo(x, H));
    for (let y = 0; y <= H; y += tile) (gA.moveTo(0, y), gA.lineTo(W, y));
    gA.stroke();
    // 盲人導向磚（沿路邊一條黃線）
    // 路緣 + 柏油
    gA.fillStyle = '#5a5b66';
    roads.forEach((q) => gA.fillRect(q.x - 7, q.y - 7, q.w + 14, q.h + 14));
    gA.fillStyle = '#3a3b45';
    roads.forEach((q) => gA.fillRect(q.x - 3, q.y - 3, q.w + 6, q.h + 6));
    const noise = canvasOf(256, 256);
    {
      const ng = noise.getContext('2d');
      ng.fillStyle = '#16171d';
      ng.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 2600; i++) {
        const v = Math.floor(r() * 70);
        ng.fillStyle = 'rgba(' + (v + 24) + ',' + (v + 24) + ',' + (v + 30) + ',' + (0.2 + r() * 0.4) + ')';
        ng.fillRect(r() * 256, r() * 256, 1 + r() * 2, 1 + r() * 2);
      }
    }
    const pat = gA.createPattern(noise, 'repeat');
    gA.save();
    gA.fillStyle = pat;
    roads.forEach((q) => gA.fillRect(q.x, q.y, q.w, q.h));
    gA.restore();
    // 車轍
    gA.fillStyle = 'rgba(0,0,0,0.24)';
    map.streets.vertical.forEach((s) => {
      const lanes = Math.max(2, Math.round(s.w / 44));
      for (let i = 0; i < lanes; i++) {
        const cx = s.c - s.w / 2 + ((i + 0.5) * s.w) / lanes;
        gA.fillRect(cx - 17, 0, 10, H);
        gA.fillRect(cx + 7, 0, 10, H);
      }
    });
    map.streets.horizontal.forEach((s) => {
      const lanes = Math.max(2, Math.round(s.w / 44));
      for (let i = 0; i < lanes; i++) {
        const cy = s.c - s.w / 2 + ((i + 0.5) * s.w) / lanes;
        gA.fillRect(0, cy - 17, W, 10);
        gA.fillRect(0, cy + 7, W, 10);
      }
    });
    // 路面標線
    const white = 'rgba(232,232,240,0.72)';
    const yellow = 'rgba(255,205,40,0.82)';
    map.streets.vertical.forEach((s) => {
      streetSegments(map, s, 'v').forEach(([a, b]) => {
        const lanes = Math.max(2, Math.round(s.w / 44));
        gA.strokeStyle = white;
        gA.lineWidth = 3;
        gA.setLineDash([34, 44]);
        for (let i = 1; i < lanes; i++) {
          const x = s.c - s.w / 2 + (i * s.w) / lanes;
          if (i === lanes / 2) continue;
          gA.beginPath();
          gA.moveTo(x, a);
          gA.lineTo(x, b);
          gA.stroke();
        }
        gA.setLineDash([]);
        gA.strokeStyle = yellow;
        gA.lineWidth = 3.4;
        if (lanes % 2 === 0) {
          gA.beginPath();
          gA.moveTo(s.c - 4, a);
          gA.lineTo(s.c - 4, b);
          gA.moveTo(s.c + 4, a);
          gA.lineTo(s.c + 4, b);
          gA.stroke();
        } else {
          gA.setLineDash([40, 30]);
          gA.beginPath();
          gA.moveTo(s.c, a);
          gA.lineTo(s.c, b);
          gA.stroke();
          gA.setLineDash([]);
        }
        gA.strokeStyle = 'rgba(255,205,40,0.6)';
        gA.lineWidth = 4;
        gA.beginPath();
        gA.moveTo(s.c - s.w / 2 + 8, a);
        gA.lineTo(s.c - s.w / 2 + 8, b);
        gA.moveTo(s.c + s.w / 2 - 8, a);
        gA.lineTo(s.c + s.w / 2 - 8, b);
        gA.stroke();
      });
    });
    map.streets.horizontal.forEach((s) => {
      streetSegments(map, s, 'h').forEach(([a, b]) => {
        gA.strokeStyle = yellow;
        gA.lineWidth = 3.4;
        gA.beginPath();
        gA.moveTo(a, s.c - 4);
        gA.lineTo(b, s.c - 4);
        gA.moveTo(a, s.c + 4);
        gA.lineTo(b, s.c + 4);
        gA.stroke();
        gA.strokeStyle = 'rgba(255,205,40,0.55)';
        gA.lineWidth = 4;
        gA.beginPath();
        gA.moveTo(a, s.c - s.w / 2 + 8);
        gA.lineTo(b, s.c - s.w / 2 + 8);
        gA.moveTo(a, s.c + s.w / 2 - 8);
        gA.lineTo(b, s.c + s.w / 2 - 8);
        gA.stroke();
      });
    });
    // 斑馬線與停車線
    gA.fillStyle = 'rgba(236,236,244,0.78)';
    map.streets.vertical.forEach((sv) =>
      map.streets.horizontal.forEach((sh) => {
        const n = Math.floor(sv.w / 16);
        for (const side of [-1, 1]) {
          const yy = sh.c + side * (sh.w / 2 + 24);
          for (let i = 0; i < n; i++) gA.fillRect(sv.c - sv.w / 2 + 8 + i * ((sv.w - 16) / n), yy - 15, 8, 30);
        }
        const m = Math.floor(sh.w / 16);
        for (const side of [-1, 1]) {
          const xx = sv.c + side * (sv.w / 2 + 24);
          for (let i = 0; i < m; i++) gA.fillRect(xx - 15, sh.c - sh.w / 2 + 8 + i * ((sh.w - 16) / m), 30, 8);
        }
        gA.fillRect(sv.c - sv.w / 2 + 8, sh.c - sh.w / 2 - 54, sv.w / 2 - 14, 7);
        gA.fillRect(sv.c + 6, sh.c + sh.w / 2 + 47, sv.w / 2 - 14, 7);
      })
    );
    // 路面文字
    gA.save();
    gA.fillStyle = 'rgba(255,205,40,0.55)';
    gA.font = '900 38px ' + FONT;
    gA.textAlign = 'center';
    map.streets.vertical.forEach((s) => {
      if (s.w < 200) return;
      [560, 1090, 1680, 2120].forEach((y, i) => {
        gA.save();
        gA.translate(s.c + (i % 2 ? 62 : -62), y);
        gA.rotate(-Math.PI / 2);
        gA.fillText(i % 2 ? '巴士專線' : '慢 SLOW', 0, 12);
        gA.restore();
      });
    });
    gA.restore();
    // 街名（淡）
    gA.font = '900 24px ' + FONT;
    gA.fillStyle = 'rgba(255,255,255,0.16)';
    gA.textAlign = 'center';
    map.streets.vertical.forEach((s, i) => {
      gA.save();
      gA.translate(s.c + s.w / 2 - 26, 330 + i * 130);
      gA.rotate(-Math.PI / 2);
      gA.fillText(s.n, 0, 8);
      gA.restore();
    });
    map.streets.horizontal.forEach((s, i) => gA.fillText(s.n, 520 + i * 560, s.c + s.w / 2 - 22));
    // 井蓋、水渠
    const manholes = [];
    map.streets.vertical.forEach((sv) =>
      map.streets.horizontal.forEach((sh) => {
        manholes.push({ x: sv.c + sv.w * 0.22, y: sh.c - sh.w * 0.28 });
      })
    );
    manholes.forEach((mh) => {
      gA.fillStyle = '#0a0a0e';
      gA.beginPath();
      gA.arc(mh.x, mh.y, 14, 0, Math.PI * 2);
      gA.fill();
      gA.strokeStyle = 'rgba(90,92,104,0.8)';
      gA.lineWidth = 2;
      gA.beginPath();
      gA.arc(mh.x, mh.y, 11, 0, Math.PI * 2);
      gA.stroke();
      gA.beginPath();
      gA.moveTo(mh.x - 9, mh.y);
      gA.lineTo(mh.x + 9, mh.y);
      gA.moveTo(mh.x, mh.y - 9);
      gA.lineTo(mh.x, mh.y + 9);
      gA.stroke();
    });
    gA.fillStyle = 'rgba(0,0,0,0.7)';
    for (let i = 0; i < 90; i++) {
      const rd = roads[Math.floor(r() * roads.length)];
      if (rd.w > rd.h) gA.fillRect(r() * W, rd.y + (r() < 0.5 ? 3 : rd.h - 9), 22, 6);
      else gA.fillRect(rd.x + (r() < 0.5 ? 3 : rd.w - 9), r() * H, 6, 22);
    }
    // 裂縫、污漬
    gA.strokeStyle = 'rgba(0,0,0,0.35)';
    gA.lineWidth = 1.2;
    for (let i = 0; i < 160; i++) {
      let x = r() * W;
      let y = r() * H;
      gA.beginPath();
      gA.moveTo(x, y);
      for (let j = 0; j < 5; j++) {
        x += (r() - 0.5) * 36;
        y += (r() - 0.5) * 36;
        gA.lineTo(x, y);
      }
      gA.stroke();
    }

    // 積水（albedo 變暗、roughness 變鏡面、emissive 映出附近霓虹）
    const puddles = [];
    for (let i = 0; i < 150; i++) {
      const x = r() * W;
      const y = r() * H;
      const onR = onRoad(x, y, 0);
      if (!onR && r() < 0.55) continue;
      if (buildings.some((b) => x > b.x - 6 && x < b.x + b.w + 6 && y > b.y - 6 && y < b.y + b.h + 6)) continue;
      puddles.push({ x, y, rx: 16 + r() * 64, ry: 8 + r() * 30, a: r() * Math.PI });
    }
    // 沿路緣再加一排水窪
    roads.forEach((q) => {
      const horizontal = q.w > q.h;
      for (let i = 0; i < 26; i++) {
        const t = r();
        const side = r() < 0.5 ? 0 : 1;
        puddles.push({
          x: horizontal ? t * W : side ? q.x + q.w - 18 - r() * 18 : q.x + 18 + r() * 18,
          y: horizontal ? (side ? q.y + q.h - 18 - r() * 18 : q.y + 18 + r() * 18) : t * H,
          rx: 14 + r() * 42,
          ry: 7 + r() * 16,
          a: horizontal ? 0 : Math.PI / 2,
        });
      }
    });
    puddles.forEach((p) => {
      gA.save();
      gA.translate(p.x, p.y);
      gA.rotate(p.a);
      gA.scale(1, p.ry / p.rx);
      const gr = gA.createRadialGradient(0, 0, 0, 0, 0, p.rx);
      gr.addColorStop(0, 'rgba(2,3,8,0.7)');
      gr.addColorStop(0.7, 'rgba(2,3,8,0.4)');
      gr.addColorStop(1, 'rgba(2,3,8,0)');
      gA.fillStyle = gr;
      gA.beginPath();
      gA.arc(0, 0, p.rx, 0, Math.PI * 2);
      gA.fill();
      gA.restore();
    });

    // 建築接地陰影 / 道具接觸陰影（巷弄暗角）
    gA.save();
    gA.shadowColor = 'rgba(0,0,0,0.85)';
    gA.shadowBlur = 38 * A.k;
    gA.fillStyle = '#000';
    buildings.forEach((b) => gA.fillRect(b.x, b.y, b.w, b.h));
    gA.shadowBlur = 11 * A.k;
    gA.shadowColor = 'rgba(0,0,0,0.8)';
    props.forEach((o) => gA.fillRect(o.x, o.y, o.w, o.h));
    gA.restore();

    // ---- roughness ----
    const gR = R.g;
    gR.fillStyle = 'rgb(150,150,150)';
    gR.fillRect(0, 0, W, H);
    gR.fillStyle = 'rgb(88,88,88)';
    roads.forEach((q) => gR.fillRect(q.x, q.y, q.w, q.h));
    for (let i = 0; i < 220; i++) {
      const rd = roads[Math.floor(r() * roads.length)];
      gR.fillStyle = 'rgba(' + (60 + r() * 50) + ',' + (60 + r() * 50) + ',' + (60 + r() * 50) + ',0.35)';
      gR.fillRect(rd.x + r() * rd.w, rd.y + r() * rd.h, 50 + r() * 120, 30 + r() * 80);
    }
    puddles.forEach((p) => {
      gR.save();
      gR.translate(p.x, p.y);
      gR.rotate(p.a);
      gR.scale(1, p.ry / p.rx);
      const gr = gR.createRadialGradient(0, 0, 0, 0, 0, p.rx);
      gr.addColorStop(0, 'rgba(10,10,10,1)');
      gr.addColorStop(0.65, 'rgba(14,14,14,0.95)');
      gr.addColorStop(1, 'rgba(60,60,60,0)');
      gR.fillStyle = gr;
      gR.beginPath();
      gR.arc(0, 0, p.rx, 0, Math.PI * 2);
      gR.fill();
      gR.restore();
    });
    // 路面標線少少粗糙：略過

    // ---- emissive：霓虹光溜、積水倒影、路燈暖光 ----
    const gE = E.g;
    gE.fillStyle = '#000';
    gE.fillRect(0, 0, W, H);
    gE.globalCompositeOperation = 'lighter';
    const hexRGB = (hex) => {
      const c = new THREE.Color(hex);
      return [Math.round(c.r ** (1 / 2.2) * 255), Math.round(c.g ** (1 / 2.2) * 255), Math.round(c.b ** (1 / 2.2) * 255)];
    };
    emitters.forEach((e) => {
      const [cr, cg, cb] = hexRGB(e.color);
      if (e.kind === 'lamp') {
        const gr = gE.createRadialGradient(e.x, e.y, 0, e.x, e.y, 150);
        gr.addColorStop(0, 'rgba(255,170,90,0.24)');
        gr.addColorStop(0.45, 'rgba(255,140,60,0.07)');
        gr.addColorStop(1, 'rgba(255,120,40,0)');
        gE.fillStyle = gr;
        gE.fillRect(e.x - 150, e.y - 150, 300, 300);
        return;
      }
      const k = e.k || 1;
      const cx = e.x + e.nx * 60;
      const cy = e.y + e.ny * 60;
      const gr = gE.createRadialGradient(cx, cy, 0, cx, cy, 150 * k);
      gr.addColorStop(0, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + 0.42 * k + ')');
      gr.addColorStop(0.5, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + 0.14 * k + ')');
      gr.addColorStop(1, 'rgba(' + cr + ',' + cg + ',' + cb + ',0)');
      gE.fillStyle = gr;
      gE.fillRect(cx - 150 * k, cy - 150 * k, 300 * k, 300 * k);
      // 沿街方向拖長嘅倒影光柱
      if (e.kind === 'sign') {
        gE.save();
        gE.translate(e.x + e.nx * 14, e.y + e.ny * 14);
        gE.rotate(Math.atan2(e.ny, e.nx));
        const len = 170 * k;
        const lg = gE.createLinearGradient(0, 0, len, 0);
        lg.addColorStop(0, 'rgba(' + cr + ',' + cg + ',' + cb + ',0.5)');
        lg.addColorStop(1, 'rgba(' + cr + ',' + cg + ',' + cb + ',0)');
        gE.fillStyle = lg;
        gE.fillRect(0, -9 * k, len, 18 * k);
        gE.restore();
      }
    });
    // 積水反射附近霓虹
    puddles.forEach((p) => {
      let best = null;
      let bd = 260 * 260;
      for (const e of emitters) {
        if (e.kind === 'lamp') continue;
        const d = (e.x - p.x) ** 2 + (e.y - p.y) ** 2;
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      if (!best) return;
      const [cr, cg, cb] = hexRGB(best.color);
      const a = 0.5 * (1 - Math.sqrt(bd) / 260);
      gE.save();
      gE.translate(p.x, p.y);
      gE.rotate(p.a);
      gE.scale(1, p.ry / p.rx);
      const gr = gE.createRadialGradient(0, 0, 0, 0, 0, p.rx);
      gr.addColorStop(0, 'rgba(' + cr + ',' + cg + ',' + cb + ',' + a + ')');
      gr.addColorStop(1, 'rgba(' + cr + ',' + cg + ',' + cb + ',0)');
      gE.fillStyle = gr;
      gE.beginPath();
      gE.arc(0, 0, p.rx, 0, Math.PI * 2);
      gE.fill();
      gE.restore();
    });
    // 舖頭門面光
    buildings.forEach((b, i) => {
      const cols = ['255,190,120', '110,230,255', '255,110,190', '255,210,150'];
      const sides = [
        [b.x, b.y - 1, b.w, 1, 0, -1],
        [b.x, b.y + b.h, b.w, 1, 0, 1],
        [b.x - 1, b.y, 1, b.h, -1, 0],
        [b.x + b.w, b.y, 1, b.h, 1, 0],
      ];
      sides.forEach(([x, y, w, h, nx, ny], si) => {
        const rr = hash(i * 9 + si);
        if (rr < 0.35) return;
        const c = cols[Math.floor(hash(i * 17 + si * 3) * cols.length)];
        const wd = 46;
        const gx = nx === 0 ? x : nx < 0 ? x - wd : x + 1;
        const gy = ny === 0 ? y : ny < 0 ? y - wd : y + 1;
        const gw = nx === 0 ? w : wd;
        const gh = ny === 0 ? h : wd;
        const gr = gE.createLinearGradient(nx > 0 ? gx : nx < 0 ? gx + wd : 0, ny > 0 ? gy : ny < 0 ? gy + wd : 0, nx > 0 ? gx + wd : nx < 0 ? gx : 0, ny > 0 ? gy + wd : ny < 0 ? gy : 0);
        gr.addColorStop(0, 'rgba(' + c + ',0.26)');
        gr.addColorStop(1, 'rgba(' + c + ',0)');
        gE.fillStyle = gr;
        gE.fillRect(gx, gy, gw, gh);
      });
    });
    gE.globalCompositeOperation = 'source-over';

    const aniso = cfg.aniso || 4;
    return {
      albedo: texOf(A.c, true, aniso),
      rough: texOf(R.c, false, 2),
      emis: texOf(E.c, true, 2),
      manholes,
      puddles,
      bytes: A.c.width * A.c.height * 4 + R.c.width * R.c.height * 4 + E.c.width * E.c.height * 4,
    };
  }

  // ---------- 小貼圖 ----------
  function glowTex() {
    const c = canvasOf(128, 128);
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.18, 'rgba(255,255,255,0.7)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.18)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    return texOf(c, true, 1);
  }
  function softTex() {
    const c = canvasOf(64, 64);
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    return texOf(c, true, 1);
  }
  function beamTex() {
    const c = canvasOf(32, 256);
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, 'rgba(160,250,255,0.0)');
    gr.addColorStop(0.35, 'rgba(120,240,255,0.35)');
    gr.addColorStop(1, 'rgba(0,240,255,0.95)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 32, 256);
    return texOf(c, true, 1);
  }
  function curtainTex() {
    const c = canvasOf(128, 128);
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 128);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.7, 'rgba(255,255,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    g.globalCompositeOperation = 'destination-out';
    for (let x = 0; x < 128; x += 16) g.fillRect(x, 0, 7, 128);
    const t = texOf(c, true, 4);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }
  function glyphTex() {
    const c = canvasOf(512, 512);
    const g = c.getContext('2d');
    g.translate(256, 256);
    g.strokeStyle = 'rgba(0,240,255,0.95)';
    g.shadowColor = '#00f0ff';
    g.shadowBlur = 14;
    g.lineWidth = 6;
    [236, 196, 120].forEach((rr, i) => {
      g.beginPath();
      g.arc(0, 0, rr, 0, Math.PI * 2);
      g.lineWidth = i === 0 ? 8 : 3;
      g.stroke();
    });
    g.lineWidth = 4;
    for (let i = 0; i < 24; i++) {
      g.rotate(Math.PI / 12);
      g.beginPath();
      g.moveTo(196, 0);
      g.lineTo(i % 3 === 0 ? 236 : 218, 0);
      g.stroke();
    }
    g.lineWidth = 3;
    g.beginPath();
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
      g.lineTo(Math.cos(a) * 120, Math.sin(a) * 120);
    }
    g.closePath();
    g.stroke();
    return texOf(c, true, 4);
  }
  function gantryTex() {
    const c = canvasOf(1024, 256);
    const g = c.getContext('2d');
    g.fillStyle = '#0c6a46';
    g.fillRect(0, 0, 1024, 256);
    g.strokeStyle = '#e8fff4';
    g.lineWidth = 8;
    g.strokeRect(10, 10, 1004, 236);
    g.fillStyle = '#f4fff8';
    g.textAlign = 'center';
    g.font = '900 96px ' + FONT;
    g.fillText('彌敦道  Nathan Road', 512, 118);
    g.font = '700 54px ' + FONT;
    g.fillText('旺角  Mong Kok  ↑          油麻地  Yau Ma Tei  →', 512, 206);
    return texOf(c, true, 4);
  }

  // ---------- 遠景／地面延伸／大氣 ----------
  function bakeApron(tier) {
    const s = Math.round(384 * (tier.apron || 0.55));
    const c = canvasOf(s, s);
    const g = c.getContext('2d');
    const r = rng(901);
    g.fillStyle = '#0a0c14';
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      const x = r() * s;
      const y = r() * s;
      const rad = 18 + r() * 70;
      const col = r() < 0.45 ? 'rgba(255,70,140,' : r() < 0.75 ? 'rgba(40,210,255,' : 'rgba(255,160,60,';
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, col + (0.07 + r() * 0.1) + ')');
      grd.addColorStop(1, col + '0)');
      g.fillStyle = grd;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    for (let i = 0; i < 40; i++) {
      g.strokeStyle = 'rgba(255,255,255,' + (0.015 + r() * 0.03) + ')';
      g.lineWidth = 1 + r() * 2;
      g.beginPath();
      g.moveTo(r() * s, r() * s);
      g.lineTo(r() * s, r() * s);
      g.stroke();
    }
    const albedo = texOf(c, true, tier.aniso);
    albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
    albedo.repeat.set(6, 6);
    const roughC = canvasOf(64, 64);
    const rg = roughC.getContext('2d');
    rg.fillStyle = '#2a2a2a';
    rg.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 80; i++) {
      rg.fillStyle = 'rgb(' + Math.floor(20 + r() * 90) + ',' + Math.floor(20 + r() * 90) + ',' + Math.floor(20 + r() * 90) + ')';
      rg.fillRect(r() * 64, r() * 64, 2 + r() * 8, 2 + r() * 8);
    }
    const rough = texOf(roughC, false, 1);
    rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
    rough.repeat.set(14, 14);
    return { albedo, rough };
  }

  function perimeterPoint(W, H, margin, t) {
    const pw = W + margin * 2;
    const ph = H + margin * 2;
    const peri = 2 * (pw + ph);
    let d = ((t % 1) + 1) % 1 * peri;
    if (d < pw) return { x: -margin + d, z: -margin };
    d -= pw;
    if (d < ph) return { x: W + margin, z: -margin + d };
    d -= ph;
    if (d < pw) return { x: W + margin - d, z: H + margin };
    d -= pw;
    return { x: -margin, z: H + margin - d };
  }

  // ---------- 主構建 ----------
  function build(three, map, scene, opts) {
    THREE = three;
    opts = opts || {};
    const renderer = opts.renderer;
    const tier = opts.tier || detectTier();
    const T0 = performance.now();
    const W = map.width / U;
    const H = map.height / U;
    const disposables = [];
    const world = new THREE.Group();
    world.name = 'mapFx';
    const billboards = [];
    const lightCands = [];
    const emitters = [];
    const addBB = (x, y, z, size, color, a, seed) => billboards.push({ x, y, z, size, color, a: a == null ? 1 : a, seed: seed == null ? Math.random() : seed });

    const env = makeEnv(renderer);
    disposables.push(env);

    // ===== 建築（立面 shader，單一 InstancedMesh）=====
    const buildings = [];
    map.obstacles.forEach((o, i) => {
      if (o.kind === 'building') buildings.push({ o, i, hU: 7 + Math.floor(hash(i + 3) * 11) + (o.tint === 2 ? 3 : 0) });
    });
    const facadeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.02, envMap: env.texture, envMapIntensity: 0.42 });
    facadeMat.customProgramCacheKey = () => 'gz-facade-1';
    facadeMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = UN.uTime;
      sh.uniforms.uBlack = UN.uBlack;
      sh.uniforms.uStorm = UN.uStorm;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vFPos; flat varying vec3 vFN; flat varying vec3 vFDim; flat varying float vSeed;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vFDim = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vFPos = position * vFDim; vFN = normal;
          vSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);`
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vFPos; flat varying vec3 vFN; flat varying vec3 vFDim; flat varying float vSeed;
          uniform float uTime; uniform float uBlack; uniform float uStorm;
          float fh(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float fn2(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(fh(i), fh(i + vec2(1.0, 0.0)), f.x), mix(fh(i + vec2(0.0, 1.0)), fh(i + vec2(1.0, 1.0)), f.x), f.y); }`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec3 winE = vec3(0.0);
          float glassM = 0.0;
          {
            vec3 fN = normalize(vFN);
            float yy = vFPos.y + vFDim.y * 0.5;
            if (fN.y > 0.5) {
              float g = fn2(vFPos.xz * 0.9 + vSeed * 40.0);
              diffuseColor.rgb = vec3(0.05, 0.052, 0.06) * (0.7 + 0.6 * g);
            } else {
              float sideId = abs(fN.x) > 0.5 ? (fN.x > 0.0 ? 1.0 : 2.0) : (fN.z > 0.0 ? 3.0 : 4.0);
              float u = abs(fN.x) > 0.5 ? vFPos.z : vFPos.x;
              vec2 fs = vec2(vSeed * 97.0 + sideId * 13.1, sideId * 7.7);
              float grime = fn2(vec2(u * 0.7, yy * 0.12) + fs);
              float streak = fn2(vec2(u * 3.1, yy * 0.05) + fs * 1.7);
              vec3 wall = diffuseColor.rgb * (0.5 + 0.4 * grime) * (0.82 + 0.3 * streak);
              wall *= mix(0.5, 1.0, smoothstep(0.0, 5.5, yy));
              float topY = vFDim.y;
              float shopH = 4.4;
              float cw = 2.7 + 1.6 * fract(vSeed * 7.3);
              float chh = 3.3;
              if (yy < shopH) {
                float sw = 4.2 + 1.6 * fract(vSeed * 3.7);
                float su = u / sw; float sid = floor(su); float sf = fract(su);
                float rr = fh(vec2(sid, fs.x));
                float glassArea = step(0.08, sf) * step(sf, 0.92) * step(0.35, yy) * step(yy, 3.15);
                float shut = step(0.8, rr);
                vec3 shopCol = rr < 0.3 ? vec3(1.0, 0.78, 0.5) : rr < 0.55 ? vec3(0.5, 0.9, 1.0) : rr < 0.8 ? vec3(1.0, 0.42, 0.75) : vec3(0.6, 0.62, 0.68);
                float aaS = clamp(1.0 - fwidth(su) * 8.0, 0.0, 1.0);
                float mull = mix(1.0, step(0.035, abs(fract(su * 2.0) - 0.5)), aaS);
                float rib = 0.86 + 0.14 * sin(yy * 37.7);
                wall = mix(wall, wall * 0.35, glassArea);
                winE += shopCol * glassArea * (1.0 - shut) * mull * (0.5 + 0.35 * fh(vec2(sid, 3.0))) * (1.0 - uBlack * 0.92);
                wall = mix(wall, vec3(0.26, 0.28, 0.32) * rib, glassArea * shut);
                glassM = glassArea * (1.0 - shut);
                float fas = step(3.15, yy) * step(yy, 4.4);
                wall = mix(wall, wall * 0.3, fas);
                winE += shopCol * step(3.15, yy) * step(yy, 3.27) * 0.5 * (1.0 - shut) * (1.0 - uBlack);
              } else {
                vec2 c = vec2(u / cw, (yy - shopH) / chh);
                vec2 id = floor(c); vec2 f = fract(c);
                float inWin = step(0.17, f.x) * step(f.x, 0.83) * step(0.2, f.y) * step(f.y, 0.8);
                float r1 = fh(id + fs);
                float r2 = fh(id * 1.7 + fs + 5.3);
                float lit = step(r1, 0.52);
                lit *= 1.0 - step(fh(id + fs + 9.1), uBlack);
                vec3 wc = r2 < 0.55 ? vec3(1.0, 0.8, 0.5) : r2 < 0.75 ? vec3(0.6, 0.85, 1.0) : r2 < 0.88 ? vec3(1.0, 0.5, 0.75) : vec3(0.7, 1.0, 0.8);
                float aaW = clamp(1.0 - fwidth(c.x) * 5.0, 0.0, 1.0);
                float aaH = clamp(1.0 - fwidth(c.y) * 5.0, 0.0, 1.0);
                float curtain = 1.0 - 0.3 * aaW * step(0.5, fract(f.x * 6.0));
                float blinds = mix(1.0, 1.0 - 0.4 * aaH * step(0.5, fract(f.y * 7.0)), step(0.8, fh(id + fs + 2.2)));
                vec3 glass = vec3(0.035, 0.045, 0.07);
                wall = mix(wall, glass, inWin * (1.0 - lit));
                wall = mix(wall, wc * 0.18, inWin * lit);
                winE += wc * inWin * lit * curtain * blinds * (0.95 + 0.5 * fh(id + fs + 1.1));
                glassM = inWin * (1.0 - lit);
                float ac = step(0.9, fh(id + fs + 3.3)) * step(0.2, f.x) * step(f.x, 0.6) * step(0.02, f.y) * step(f.y, 0.18);
                wall = mix(wall, vec3(0.3, 0.31, 0.34), ac);
                wall *= 1.0 - 0.4 * step(f.y, 0.04);
                float par = step(topY - 0.7, yy);
                wall = mix(wall, vec3(0.05), par * 0.65);
                winE *= 1.0 - par;
              }
              diffuseColor.rgb = wall;
            }
          }`
        )
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.2, glassM);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += winE;');
    };
    const facade = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), facadeMat, buildings.length);
    const tints = ['#c9ccd6', '#d8c8b4', '#b7c8c9', '#cdb7b2', '#c0c4b0', '#d4d0c8'];
    const mtx = new THREE.Matrix4();
    buildings.forEach((b, k) => {
      const o = b.o;
      const inset = 0.08 + 0.12 * hash(b.i * 1.7 + 5);
      mtx.compose(new THREE.Vector3((o.x + o.w / 2) / U, b.hU / 2, (o.y + o.h / 2) / U), new THREE.Quaternion(), new THREE.Vector3(o.w / U - inset, b.hU, o.h / U - inset));
      facade.setMatrixAt(k, mtx);
      facade.setColorAt(k, new THREE.Color(tints[Math.floor(hash(b.i + 77) * tints.length)]));
    });
    facade.instanceMatrix.needsUpdate = true;
    if (facade.instanceColor) facade.instanceColor.needsUpdate = true;
    facade.castShadow = true;
    facade.receiveShadow = true;
    facade.computeBoundingSphere();
    world.add(facade);

    // ===== 道具（合併幾何 + 距離細節）=====
    const CH = { nx: 3, ny: 3 };
    const chunks = new Map();
    const chunkOf = (x, y) => {
      const cx = clamp(Math.floor((x / map.width) * CH.nx), 0, CH.nx - 1);
      const cy = clamp(Math.floor((y / map.height) * CH.ny), 0, CH.ny - 1);
      const key = cx + ',' + cy;
      let c = chunks.get(key);
      if (!c) {
        c = { base: new GeoBuilder(), detail: new GeoBuilder(), cx: ((cx + 0.5) * W) / CH.nx, cz: ((cy + 0.5) * H) / CH.ny };
        chunks.set(key, c);
      }
      return c;
    };
    const propRects = [];
    const solidRects = map.obstacles.map((o) => ({ x: o.x, y: o.y, w: o.w, h: o.h }));
    const cn = (cx, cz, ry) => {
      const cs = Math.cos(ry);
      const sn = Math.sin(ry);
      return (B, detail) => (lx, ly, lz, sx, sy, sz, hex, em) => B.box(cx + lx * cs + lz * sn, ly, cz - lx * sn + lz * cs, sx, sy, sz, hex, em || 0, ry);
    };
    const palette = ['#e8c34a', '#4aa8e8', '#e8554a', '#6ad48a', '#d070e0', '#f0f0f0', '#ff9a3a'];

    map.obstacles.forEach((o, i) => {
      if (o.kind === 'building') return;
      const wM = o.w / U;
      const dM = o.h / U;
      const cxM = (o.x + o.w / 2) / U;
      const czM = (o.y + o.h / 2) / U;
      const ch = chunkOf(o.x + o.w / 2, o.y + o.h / 2);
      const longX = wM > dM;
      const flip = hash(i * 5 + 1) < 0.5 ? 0 : Math.PI;
      const ry = (longX ? Math.PI / 2 : 0) + flip;
      const part = cn(cxM, czM, ry);
      const P = part(ch.base);
      const D = part(ch.detail);
      const len = Math.max(wM, dM);
      const wid = Math.min(wM, dM);
      const seed = hash(i * 13 + 7);
      if (o.kind !== 'stall') propRects.push(o);
      if (o.kind === 'stall') {
        const schemes = [['#e03a4a', '#f4f4f8'], ['#2f7de0', '#f4f4f8'], ['#e8a02a', '#2a8a4a'], ['#8a3ae0', '#f0e0ff'], ['#e8e03a', '#3a3a44']];
        const sc = schemes[Math.floor(seed * schemes.length)];
        P(0, 0.52, 0, wid, 1.04, len, '#4a3624');
        P(0, 1.07, 0, wid + 0.08, 0.06, len + 0.08, '#7b5d3c');
        [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([sx, sz]) => P(sx * (wid / 2 + 0.04), 1.3, sz * (len / 2 - 0.05), 0.07, 2.6, 0.07, '#2a2a30'));
        const strips = Math.max(4, Math.round(len / 0.42));
        for (let s = 0; s < strips; s++) {
          const zc = -len / 2 + ((s + 0.5) * len) / strips;
          P(0, 2.62, zc, wid + 0.6, 0.07, len / strips + 0.005, s % 2 ? sc[0] : sc[1], 0.14);
          P(wid / 2 + 0.28, 2.5, zc, 0.04, 0.24, len / strips + 0.005, s % 2 ? sc[0] : sc[1], 0.1);
        }
        const back = hash(i * 3 + 2) < 0.5 ? 1 : -1;
        P(back * (wid / 2 + 0.1), 1.75, 0, 0.05, 1.25, len, palette[Math.floor(seed * 5) % palette.length] === '#f0f0f0' ? '#2a2c40' : '#22232e', 0.04);
        for (const s of [-0.28, 0.28]) {
          P(0, 2.4, s * len, 0.13, 0.13, 0.13, '#ffe0b0', 2.2);
          addBB(...tw(cxM, czM, ry, 0, 2.36, s * len), 3.2, '#ffb068', 0.55, seed + s);
        }
        lightCands.push({ x: cxM, y: 2.3, z: czM, color: '#ffb068', I: 14, r: 14 });
        emitters.push({ kind: 'lamp', x: o.x + o.w / 2, y: o.y + o.h / 2, color: '#ffb068' });
        const nGoods = 7;
        for (let g = 0; g < nGoods; g++) {
          const zc = -len / 2 + 0.25 + (g * (len - 0.5)) / (nGoods - 1);
          const h = 0.12 + hash(i * 29 + g) * 0.3;
          D(((hash(i + g * 3) - 0.5) * wid) / 2, 1.1 + h / 2, zc, 0.22 + hash(g + i) * 0.15, h, 0.2, palette[Math.floor(hash(i * 7 + g) * palette.length)], 0.12);
        }
        for (let g = 0; g < 4; g++) D(-back * (wid / 2 + 0.28), 2.0, -len / 2 + 0.4 + g * (len / 4), 0.06, 0.8, 0.34, palette[Math.floor(hash(i * 11 + g) * palette.length)], 0.1);
      } else if (o.kind === 'taxi') {
        P(0, 0.52, 0, 1.8, 0.5, 4.35, '#c8202a');
        P(0, 0.9, -0.1, 1.76, 0.36, 3.7, '#b01c25');
        P(0, 1.18, -0.2, 1.5, 0.5, 2.3, '#141a28');
        P(0, 1.46, -0.2, 1.58, 0.06, 2.45, '#b9bcc4');
        P(0, 1.6, -0.1, 0.55, 0.16, 0.24, '#ffe9a8', 1.0);
        [[1, 1.35], [-1, 1.35], [1, -1.35], [-1, -1.35]].forEach(([sx, sz]) => P(sx * 0.88, 0.3, sz, 0.22, 0.6, 0.62, '#09090c'));
        [-0.6, 0.6].forEach((sx) => {
          P(sx, 0.62, 2.18, 0.34, 0.14, 0.05, '#fff6d8', 1.8);
          P(sx, 0.62, -2.18, 0.36, 0.12, 0.05, '#ff2a2a', 1.4);
        });
        addBB(...tw(cxM, czM, ry, 0, 0.7, 2.5), 1.9, '#fff0c8', 0.4, seed);
        addBB(...tw(cxM, czM, ry, 0, 0.7, -2.5), 1.5, '#ff2a2a', 0.38, seed + 0.3);
        addBB(...tw(cxM, czM, ry, 0, 1.75, -0.1), 1.2, '#ffe9a8', 0.5, seed + 0.6);
      } else if (o.kind === 'minibus') {
        P(0, 0.78, 0, 1.92, 0.56, 5.2, '#1f8a4c');
        P(0, 1.55, 0, 1.88, 1.0, 5.15, '#ecebe2');
        P(0, 1.7, 0, 1.92, 0.5, 4.5, '#0f1c26', 0.05);
        P(0, 2.15, 0, 1.92, 0.12, 5.2, '#1f8a4c');
        P(0, 2.0, 2.62, 1.2, 0.22, 0.05, '#ffb02e', 1.6);
        [[1, 1.7], [-1, 1.7], [1, -1.7], [-1, -1.7]].forEach(([sx, sz]) => P(sx * 0.9, 0.34, sz, 0.24, 0.68, 0.7, '#09090c'));
        [-0.65, 0.65].forEach((sx) => {
          P(sx, 0.72, 2.62, 0.3, 0.16, 0.05, '#fff6d8', 1.8);
          P(sx, 0.74, -2.62, 0.3, 0.16, 0.05, '#ff2a2a', 1.5);
        });
        addBB(...tw(cxM, czM, ry, 0, 2.0, 2.7), 2.8, '#ffb02e', 0.55, seed);
        addBB(...tw(cxM, czM, ry, 0, 0.8, -2.75), 1.8, '#ff2a2a', 0.4, seed + 0.4);
        addBB(...tw(cxM, czM, ry, 0, 0.8, 2.75), 2.0, '#fff0c8', 0.35, seed + 0.2);
      } else if (o.kind === 'barrier') {
        const segs = Math.max(3, Math.round(len / 1.1));
        P(0, 0.07, 0, 0.42, 0.14, len, '#4b4d55');
        for (let s = 0; s <= segs; s++) P(0, 0.58, -len / 2 + (s * len) / segs, 0.09, 1.0, 0.09, '#3a3d46');
        P(0, 1.06, 0, 0.09, 0.09, len, '#d2d6de');
        P(0, 0.66, 0, 0.05, 0.05, len, '#9a9ea8');
        for (let s = 0; s < segs; s++) P(0, 0.34, -len / 2 + ((s + 0.5) * len) / segs, 0.07, 0.42, len / segs - 0.12, s % 2 ? '#e23a3a' : '#e8e8ee', 0.28);
      } else if (o.kind === 'lowwall') {
        P(0, 0.5, 0, wid * 0.9, 1.0, len, '#6b6d75');
        P(0, 1.04, 0, wid + 0.1, 0.08, len + 0.1, '#8c8e98');
        const segs = Math.max(4, Math.round(len / 0.6));
        for (let s = 0; s < segs; s++) P(0, 0.72, -len / 2 + ((s + 0.5) * len) / segs, wid * 0.9 + 0.03, 0.14, len / segs, s % 2 ? '#101014' : '#f0b800', s % 2 ? 0 : 0.35);
      } else if (o.kind === 'planter') {
        P(0, 0.45, 0, wid, 0.9, len, '#575a63');
        P(0, 0.93, 0, wid + 0.08, 0.08, len + 0.08, '#6f727c');
        const gcol = ['#1e5a34', '#2a7a42', '#184a2b', '#33894a'];
        for (let s = 0; s < 5; s++) {
          const sz = 0.5 + hash(i * 17 + s) * 0.45;
          D((hash(i + s * 3) - 0.5) * wid * 0.7, 1.0 + sz * 0.5, (hash(i + s * 5) - 0.5) * len * 0.7, sz, sz, sz, gcol[s % 4], 0.05);
        }
      } else if (o.kind === 'bench') {
        P(0, 0.45, 0, 0.5, 0.07, len, '#7a5a3a');
        P(-0.22, 0.85, 0, 0.06, 0.5, len, '#7a5a3a');
        P(0, 0.22, len * 0.4, 0.42, 0.44, 0.08, '#2a2c33');
        P(0, 0.22, -len * 0.4, 0.42, 0.44, 0.08, '#2a2c33');
      } else if (o.kind === 'busPanel') {
        const ad = ['#5ae8ff', '#ff5ad1', '#ffd36a', '#e8f0ff'][Math.floor(seed * 4)];
        P(0, 1.15, 0, 0.18, 1.95, len, '#15161c');
        P(0.1, 1.15, 0, 0.03, 1.7, len - 0.2, ad, 1.25);
        P(-0.1, 1.15, 0, 0.03, 1.7, len - 0.2, ad, 1.25);
        P(0, 2.45, 0, 1.5, 0.07, len + 0.5, '#2b2e38');
        P(0, 2.4, 0, 0.14, 0.03, len + 0.3, '#fff1c0', 1.6);
        [-1, 1].forEach((s) => P(0, 1.1, s * (len / 2 + 0.2), 0.1, 2.2, 0.1, '#2b2e38'));
        addBB(...tw(cxM, czM, ry, 0.3, 1.2, 0), 3.0, ad, 0.6, seed);
        addBB(...tw(cxM, czM, ry, -0.3, 1.2, 0), 3.0, ad, 0.6, seed + 0.5);
        lightCands.push({ x: cxM, y: 1.6, z: czM, color: ad, I: 10, r: 11 });
        emitters.push({ kind: 'sign', x: o.x + o.w / 2, y: o.y + o.h / 2, nx: longX ? 0 : 1, ny: longX ? 1 : 0, color: ad, k: 0.7 });
      }
    });

    // 世界座標：local→world 位置（供 billboard）
    function tw(cx, cz, ry, lx, ly, lz) {
      const cs = Math.cos(ry);
      const sn = Math.sin(ry);
      return [cx + lx * cs + lz * sn, ly, cz - lx * sn + lz * cs];
    }

    // 路燈（裝飾，不阻擋）
    const lampSpots = [];
    const lampRect = (x, y) => ({ x: x - 14, y: y - 14, w: 28, h: 28 });
    const tryLamp = (x, y, dx, dz) => {
      const rc = lampRect(x, y);
      if (solidRects.some((s) => rectsOverlap(rc, s, 10))) return;
      if (lampSpots.some((l) => Math.hypot(l.x - x, l.y - y) < 150)) return;
      lampSpots.push({ x, y, dx, dz });
    };
    map.streets.vertical.forEach((s) => {
      const step = s.w > 200 ? 380 : 560;
      for (let y = 180; y < map.height - 100; y += step)
        [-1, 1].forEach((side) => {
          if (map.streets.horizontal.some((h) => Math.abs(y - h.c) < h.w / 2 + 60)) return;
          tryLamp(s.c + side * (s.w / 2 + 14), y, -side, 0);
        });
    });
    map.streets.horizontal.forEach((s) => {
      for (let x = 300; x < map.width - 100; x += 640)
        [-1, 1].forEach((side) => {
          if (map.streets.vertical.some((v) => Math.abs(x - v.c) < v.w / 2 + 60)) return;
          tryLamp(x, s.c + side * (s.w / 2 + 14), 0, -side);
        });
    });
    lampSpots.forEach((l, i) => {
      const ch = chunkOf(l.x, l.y);
      const x = l.x / U;
      const z = l.y / U;
      const B = ch.base;
      B.box(x, 0.15, z, 0.38, 0.3, 0.38, '#2b2e38', 0);
      B.box(x, 3.3, z, 0.14, 6.1, 0.14, '#3a3d46', 0);
      const hx = x + l.dx * 1.5;
      const hz = z + l.dz * 1.5;
      B.box(x + l.dx * 0.75, 6.25, z + l.dz * 0.75, l.dx ? 1.5 : 0.1, 0.1, l.dz ? 1.5 : 0.1, '#3a3d46', 0);
      B.box(hx, 6.12, hz, l.dx ? 0.7 : 0.34, 0.14, l.dz ? 0.7 : 0.34, '#e8e0d0', 2.6);
      addBB(hx, 6.0, hz, 4.4, '#ffb066', 0.62, hash(i * 3));
      emitters.push({ kind: 'lamp', x: l.x + l.dx * 36, y: l.y + l.dz * 36, color: '#ffb066' });
      lightCands.push({ x: hx, y: 5.6, z: hz, color: '#ffb066', I: 34, r: 17 });
    });

    // ===== 彌敦道路口地標（紅綠燈、龍門架路牌）=====
    const J = { x: 1600, y: 1400 };
    const jv = map.streets.vertical.find((s) => s.c === 1600) || map.streets.vertical[2];
    const jh = map.streets.horizontal.find((s) => s.c === 1400) || map.streets.horizontal[2];
    J.x = jv.c;
    J.y = jh.c;
    {
      const B = chunkOf(J.x, J.y).base;
      const D = chunkOf(J.x, J.y).detail;
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy], k) => {
        const x = (J.x + sx * (jv.w / 2 + 16)) / U;
        const z = (J.y + sy * (jh.w / 2 + 16)) / U;
        const green = (sx * sy > 0) === true;
        B.box(x, 2.25, z, 0.14, 4.5, 0.14, '#33363f', 0);
        B.box(x, 4.3, z, 0.42, 1.05, 0.34, '#101014', 0);
        const lampY = [4.6, 4.3, 4.0];
        ['#ff3b3b', '#ffb02e', '#3dff7a'].forEach((c, li) => {
          const on = li === 0 ? !green : li === 2 ? green : false;
          D.box(x, lampY[li], z, 0.22, 0.2, 0.36, c, on ? 2.4 : 0.05, 0);
          if (on) addBB(x, lampY[li], z, 1.8, c, 0.8, k * 0.3);
        });
      });
      const gz = (J.y - jh.w / 2 - 150) / U;
      const gx0 = (J.x - jv.w / 2 - 8) / U;
      const gx1 = (J.x + jv.w / 2 + 8) / U;
      B.box(gx0, 3.5, gz, 0.4, 7, 0.4, '#3a3d46', 0);
      B.box(gx1, 3.5, gz, 0.4, 7, 0.4, '#3a3d46', 0);
      B.box((gx0 + gx1) / 2, 6.7, gz, gx1 - gx0, 0.4, 0.4, '#3a3d46', 0);
      D.box((gx0 + gx1) / 2, 6.45, gz, 0.4, 0.1, 0.4, '#fff0c8', 0);
    }

    // 屋頂雜物（冷氣機、水箱、天線）
    buildings.forEach((b, k) => {
      const o = b.o;
      const ch = chunkOf(o.x + o.w / 2, o.y + o.h / 2);
      const R = rng(900 + b.i);
      const n = 2 + Math.floor(R() * 3);
      for (let j = 0; j < n; j++) {
        const x = (o.x + o.w * (0.15 + R() * 0.7)) / U;
        const z = (o.y + o.h * (0.15 + R() * 0.7)) / U;
        const s = 0.8 + R() * 1.3;
        ch.base.box(x, b.hU + s * 0.35, z, s * 1.2, s * 0.7, s, '#2a2c34', 0);
      }
      const ax = (o.x + o.w * (0.3 + R() * 0.4)) / U;
      const az = (o.y + o.h * (0.3 + R() * 0.4)) / U;
      ch.base.box(ax, b.hU + 3.2, az, 0.12, 6.4, 0.12, '#33363f', 0);
      if (b.hU >= 14) {
        ch.base.box(ax, b.hU + 6.5, az, 0.2, 0.2, 0.2, '#ff3b3b', 2.5);
        addBB(ax, b.hU + 6.5, az, 3.6, '#ff3b3b', 0.9, k * 0.173);
      }
    });

    // ===== 招牌 =====
    const atlas = bakeSigns(tier);
    disposables.push(atlas.tex);
    const signs = [];
    const bRects = buildings.map((b) => b.o);
    const freeAt = (px, py) => !bRects.some((r) => px > r.x - 4 && px < r.x + r.w + 4 && py > r.y - 4 && py < r.y + r.h + 4) && px > 20 && py > 20 && px < map.width - 20 && py < map.height - 20;
    const distJ = (o) => Math.hypot(o.x + o.w / 2 - J.x, o.y + o.h / 2 - J.y);
    const nearJ = buildings.slice().sort((a, b) => distJ(a.o) - distJ(b.o))[0];
    buildings.forEach((b) => {
      const o = b.o;
      const R = rng(4000 + b.i * 7);
      const faces = [
        { nx: 0, nz: 1, cx: o.x + o.w / 2, cy: o.y + o.h, len: o.w },
        { nx: 0, nz: -1, cx: o.x + o.w / 2, cy: o.y, len: o.w },
        { nx: 1, nz: 0, cx: o.x + o.w, cy: o.y + o.h / 2, len: o.h },
        { nx: -1, nz: 0, cx: o.x, cy: o.y + o.h / 2, len: o.h },
      ].filter((f) => freeAt(f.cx + f.nx * 120, f.cy + f.nz * 120));
      if (!faces.length) return;
      const pickFace = () => faces[Math.floor(R() * faces.length)];
      const yawOf = (f) => (f.nx > 0 ? Math.PI / 2 : f.nx < 0 ? -Math.PI / 2 : f.nz > 0 ? 0 : Math.PI);
      const addSign = (kind, f, cell, w, h, y, along, out) => {
        const tx = -f.nz;
        const tz = f.nx;
        const px = (f.cx + tx * along * U) / U + f.nx * out;
        const pz = (f.cy + tz * along * U) / U + f.nz * out;
        const yaw = kind === 'blade' ? yawOf(f) + Math.PI / 2 : yawOf(f);
        signs.push({ x: px, y, z: pz, w, h, yaw, cell, color: cell.color, f, blade: kind === 'blade' });
        addBB(px + f.nx * 0.4, y, pz + f.nz * 0.4, Math.max(w, h) * 1.7 * tier.halo, cell.color, 0.5, R());
        emitters.push({ kind: 'sign', x: f.cx + f.nx * 8 + tx * along * U, y: f.cy + f.nz * 8 + tz * along * U, nx: f.nx, ny: f.nz, color: cell.color, k: kind === 'flat' ? 1 : 0.8 });
        return { x: px + f.nx * 1.4, y, z: pz + f.nz * 1.4, color: cell.color };
      };
      const nFlat = 1 + Math.floor(R() * 2);
      let first = true;
      for (let i = 0; i < nFlat; i++) {
        const f = pickFace();
        const cell = atlas.cells.h[Math.floor(R() * atlas.cells.h.length)];
        const w = clamp(3.2 + R() * 1.6, 2.4, f.len / U - 1.2);
        if (w < 2.2) continue;
        const room = f.len / U - w - 1.0;
        const lc = addSign('flat', f, cell, w, w / 4, 4.9 + R() * 0.7, (R() - 0.5) * Math.max(0, room), 0.08);
        if (first) {
          lightCands.push({ x: lc.x, y: lc.y - 0.6, z: lc.z, color: lc.color, I: 28, r: 15 });
          first = false;
        }
      }
      const nBlade = 1 + Math.floor(R() * 2);
      for (let i = 0; i < nBlade; i++) {
        const f = pickFace();
        const cell = atlas.cells.v[Math.floor(R() * atlas.cells.v.length)];
        const h = Math.min(b.hU - 6.5, 3.2 + R() * 1.6);
        if (h < 2.2) continue;
        const room = f.len / U - 1.5;
        const lc = addSign('blade', f, cell, h / 2, h, 6.2 + h / 2 + R() * 1.2, (R() - 0.5) * Math.max(0, room), h / 4 + 0.2);
        if (R() < 0.35) lightCands.push({ x: lc.x, y: lc.y, z: lc.z, color: lc.color, I: 22, r: 14 });
      }
      if (R() < 0.45 && b.hU > 9) {
        const f = pickFace();
        const cell = atlas.cells.h[Math.floor(R() * atlas.cells.h.length)];
        const w = clamp(f.len / U * 0.7, 3, 7.5);
        addSign('roof', f, cell, w, w / 4 * 1.2, b.hU + w / 8 + 1.0, 0, 0.15);
        const ch = chunkOf(o.x + o.w / 2, o.y + o.h / 2);
        ch.base.box(f.cx / U + f.nx * 0.2, b.hU + 0.5, f.cy / U + f.nz * 0.2, 0.12, 1.0, 0.12, '#33363f', 0);
      }
    });
    if (nearJ) {
      const o = nearJ.o;
      const faces = [
        { nx: 0, nz: 1, cx: o.x + o.w / 2, cy: o.y + o.h },
        { nx: 0, nz: -1, cx: o.x + o.w / 2, cy: o.y },
        { nx: 1, nz: 0, cx: o.x + o.w, cy: o.y + o.h / 2 },
        { nx: -1, nz: 0, cx: o.x, cy: o.y + o.h / 2 },
      ];
      faces.sort((a, b) => Math.hypot(a.cx - J.x, a.cy - J.y) - Math.hypot(b.cx - J.x, b.cy - J.y));
      const f = faces[0];
      const cell = atlas.cells.v[3];
      const px = f.cx / U + f.nx * 0.8;
      const pz = f.cy / U + f.nz * 0.8;
      const yaw = (f.nx > 0 ? Math.PI / 2 : f.nx < 0 ? -Math.PI / 2 : f.nz > 0 ? 0 : Math.PI) + Math.PI / 2;
      signs.push({ x: px, y: 8.6, z: pz, w: 3.6, h: 7.2, yaw, cell, color: cell.color, f, blade: true });
      addBB(px + f.nx * 0.4, 8.6, pz + f.nz * 0.4, 12, cell.color, 0.6, 0.5);
      lightCands.push({ x: px + f.nx * 2, y: 7.5, z: pz + f.nz * 2, color: cell.color, I: 42, r: 20 });
    }

    const nFront = signs.length;
    for (let k = 0; k < nFront; k++) {
      if (signs[k].blade) signs.push(Object.assign({}, signs[k], { yaw: signs[k].yaw + Math.PI, sd: hash(k * 3.17 + 1) }));
    }
    const signGeo = new THREE.PlaneGeometry(1, 1);
    const nS = signs.length;
    signGeo.setAttribute('aUv', new THREE.InstancedBufferAttribute(new Float32Array(nS * 4), 4));
    signGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(nS), 1));
    const signMat = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.FrontSide, depthWrite: false, toneMapped: true });
    signMat.customProgramCacheKey = () => 'gz-sign-1';
    signMat.onBeforeCompile = (sh) => {
      sh.uniforms.uAtlas = { value: atlas.tex };
      sh.uniforms.uTime = UN.uTime;
      sh.uniforms.uBlack = UN.uBlack;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aUv; attribute float aSeed; varying vec2 vSUv; flat varying float vSd;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n vSUv = uv * aUv.zw + aUv.xy; vSd = aSeed;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uAtlas; uniform float uTime; uniform float uBlack; varying vec2 vSUv; flat varying float vSd;')
        .replace(
          '#include <map_fragment>',
          `vec4 sc = texture2D(uAtlas, vSUv);
          float fl = 1.0;
          float tk = floor(uTime * 9.0 + vSd * 50.0);
          if (vSd > 0.82) fl = 0.35 + 0.65 * step(0.18, fract(sin(tk * 12.9898) * 43758.5453));
          fl *= 1.0 - step(fract(vSd * 7.13), uBlack);
          diffuseColor.rgb *= sc.rgb * 1.55 * fl;
          diffuseColor.a *= sc.a;
          if (diffuseColor.a < 0.02) discard;`
        );
    };
    const signMesh = new THREE.InstancedMesh(signGeo, signMat, nS);
    const sUv = signGeo.attributes.aUv;
    const sSd = signGeo.attributes.aSeed;
    signs.forEach((s, k) => {
      mtx.compose(new THREE.Vector3(s.x, s.y, s.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, s.yaw, 0)), new THREE.Vector3(s.w, s.h, 1));
      signMesh.setMatrixAt(k, mtx);
      sUv.setXYZW(k, s.cell.u, s.cell.v, s.cell.du, s.cell.dv);
      sSd.setX(k, s.sd !== undefined ? s.sd : hash(k * 3.17 + 1));
    });
    signMesh.instanceMatrix.needsUpdate = true;
    sUv.needsUpdate = true;
    sSd.needsUpdate = true;
    signMesh.frustumCulled = false;
    signMesh.renderOrder = 2;
    world.add(signMesh);

    // ===== 路口龍門架牌 =====
    const gantryT = gantryTex();
    disposables.push(gantryT);
    const gantry = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 1.6), new THREE.MeshBasicMaterial({ map: gantryT, side: THREE.DoubleSide, toneMapped: true, color: 0xc8ffe0 }));
    gantry.position.set(J.x / U, 5.4, (J.y - jh.w / 2 - 150) / U);
    world.add(gantry);
    gantry.material.side = THREE.FrontSide;
    const gantryBack = gantry.clone();
    gantryBack.rotation.y = Math.PI;
    gantryBack.position.z += 0.02;
    world.add(gantryBack);

    // ===== 地面 =====
    const ground = bakeGround(map, tier, emitters, propRects, tier);
    disposables.push(ground.albedo, ground.rough, ground.emis);
    const wet0 = 1.05 + (tier.wetBoost || 0) * 0.35;
    const groundMat = new THREE.MeshStandardMaterial({
      map: ground.albedo,
      roughnessMap: ground.rough,
      roughness: 1,
      metalness: 0.0,
      emissiveMap: ground.emis,
      emissive: 0xffffff,
      emissiveIntensity: 1.0,
      envMap: env.texture,
      envMapIntensity: wet0,
    });
    const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H), groundMat);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.set(W / 2, 0, H / 2);
    groundMesh.receiveShadow = true;
    world.add(groundMesh);

    // ===== 道具 mesh =====
    const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.12, envMap: env.texture, envMapIntensity: 0.55 });
    propMat.customProgramCacheKey = () => 'gz-prop-1';
    propMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aEmis; varying float vEm;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vEm = aEmis;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vEm;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vColor.rgb * vEm;');
    };
    const chunkList = [];
    chunks.forEach((c) => {
      const entry = { cx: c.cx, cz: c.cz, base: null, detail: null };
      if (!c.base.empty) {
        const m = new THREE.Mesh(c.base.build(), propMat);
        m.castShadow = true;
        m.receiveShadow = true;
        world.add(m);
        entry.base = m;
      }
      if (!c.detail.empty) {
        const m = new THREE.Mesh(c.detail.build(), propMat);
        m.castShadow = false;
        m.receiveShadow = true;
        world.add(m);
        entry.detail = m;
      }
      chunkList.push(entry);
    });

    // ===== 光暈 billboard =====
    const nB = billboards.length;
    const bbGeo = new THREE.PlaneGeometry(1, 1);
    bbGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(nB * 2), 2));
    const glow = glowTex();
    disposables.push(glow);
    const bbMat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: glow }, uTime: UN.uTime, uBlack: UN.uBlack, uFogD: { value: 0.0105 } },
      vertexShader: `
        attribute vec2 aSeed; uniform float uTime; uniform float uBlack; uniform float uFogD;
        varying vec2 vUv; varying vec3 vCol; varying float vA;
        void main(){
          vUv = uv;
          vec3 c = instanceMatrix[3].xyz; float sz = instanceMatrix[0].x;
          vec4 mv = viewMatrix * modelMatrix * vec4(c, 1.0);
          float d = -mv.z;
          mv.xy += position.xy * sz;
          float fog = exp(-pow(d * uFogD, 2.0));
          float near = smoothstep(0.6, 3.5, d);
          float fl = 1.0;
          if (aSeed.y > 0.86) fl = 0.4 + 0.6 * step(0.2, fract(sin(floor(uTime * 8.0 + aSeed.y * 40.0) * 12.9898) * 43758.5453));
          fl *= 1.0 - step(fract(aSeed.y * 5.31), uBlack);
          vCol = instanceColor;
          vA = aSeed.x * fog * near * fl;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uMap; varying vec2 vUv; varying vec3 vCol; varying float vA;
        void main(){
          float a = texture2D(uMap, vUv).a * vA;
          gl_FragColor = vec4(vCol * 1.25, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const bbMesh = new THREE.InstancedMesh(bbGeo, bbMat, nB);
    billboards.forEach((b, k) => {
      mtx.compose(new THREE.Vector3(b.x, b.y, b.z), new THREE.Quaternion(), new THREE.Vector3(b.size, b.size, 1));
      bbMesh.setMatrixAt(k, mtx);
      bbMesh.setColorAt(k, new THREE.Color(b.color));
      bbGeo.attributes.aSeed.setXY(k, b.a, b.seed);
    });
    bbMesh.instanceMatrix.needsUpdate = true;
    if (bbMesh.instanceColor) bbMesh.instanceColor.needsUpdate = true;
    bbGeo.attributes.aSeed.needsUpdate = true;
    bbMesh.frustumCulled = false;
    bbMesh.renderOrder = 6;
    world.add(bbMesh);

    // ===== 地圖邊界牆、標籤 =====
    const hoard = canvasOf(128, 128);
    {
      const g = hoard.getContext('2d');
      g.fillStyle = '#161a26';
      g.fillRect(0, 0, 128, 128);
      for (let x = 0; x < 128; x += 16) {
        g.fillStyle = x % 32 ? '#1c2132' : '#131622';
        g.fillRect(x, 0, 14, 128);
        g.fillStyle = 'rgba(120,140,190,0.10)';
        g.fillRect(x + 14, 0, 2, 128);
      }
      g.fillStyle = '#0d0f18';
      g.fillRect(0, 0, 128, 14);
      g.save();
      g.beginPath();
      g.rect(0, 100, 128, 16);
      g.clip();
      g.fillStyle = '#d9b320';
      g.fillRect(0, 100, 128, 16);
      g.fillStyle = '#16161c';
      for (let x = -32; x < 160; x += 24) {
        g.beginPath();
        g.moveTo(x, 116);
        g.lineTo(x + 12, 116);
        g.lineTo(x + 28, 100);
        g.lineTo(x + 16, 100);
        g.fill();
      }
      g.restore();
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(0, 116, 128, 12);
    }
    const hoardTex = texOf(hoard, true, 4);
    hoardTex.wrapS = hoardTex.wrapT = THREE.RepeatWrapping;
    disposables.push(hoardTex);
    const stripMat = new THREE.MeshBasicMaterial({ color: 0x6a2040, transparent: true, opacity: 0.55, toneMapped: false });
    [
      [W / 2, -0.5, W + 2, 1],
      [W / 2, H + 0.5, W + 2, 1],
      [-0.5, H / 2, 1, H + 2],
      [W + 0.5, H / 2, 1, H + 2],
    ].forEach(([x, z, w, d]) => {
      const t = hoardTex.clone();
      t.needsUpdate = true;
      t.repeat.set(Math.max(w, d) / 9, 1);
      disposables.push(t);
      const wallMat = new THREE.MeshStandardMaterial({ map: t, color: 0xffffff, emissive: 0x120818, roughness: 0.88, metalness: 0.18 });
      const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 7.2, d), wallMat);
      wall.position.set(x, 3.6, z);
      world.add(wall);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.12, d + 0.1), stripMat);
      strip.position.set(x, 7.25, z);
      world.add(strip);
    });

    // ===== 地面延伸（濕地反射延續，避免地圖像浮島）=====
    const apronTex = bakeApron(tier);
    disposables.push(apronTex.albedo, apronTex.rough);
    const apronSpan = Math.max(W, H) * 2.85;
    const apronMat = new THREE.MeshStandardMaterial({
      map: apronTex.albedo,
      roughnessMap: apronTex.rough,
      roughness: 1,
      metalness: 0.04,
      envMap: env.texture,
      envMapIntensity: 0.85,
      emissive: 0x1a1020,
      emissiveIntensity: 0.35,
      color: 0x9aa0b0,
    });
    const apronMesh = new THREE.Mesh(new THREE.PlaneGeometry(apronSpan, apronSpan), apronMat);
    apronMesh.rotation.x = -Math.PI / 2;
    apronMesh.position.set(W / 2, -0.04, H / 2);
    apronMesh.receiveShadow = false;
    world.add(apronMesh);

    // ===== 遠景低 poly 城市（InstancedMesh，環繞地圖外圍）=====
    const nFar = tier.farCity | 0;
    const farGeo = new THREE.BoxGeometry(1, 1, 1);
    const farMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: UN.uTime,
        uBlack: UN.uBlack,
        uFogCol: { value: new THREE.Color('#1a1830') },
        uFogD: { value: 0.0062 },
        uGlow: { value: 1.25 },
      },
      vertexShader: `
        attribute vec3 aCol; attribute float aSeed;
        varying vec3 vWPos; varying vec3 vN; varying vec3 vCol; varying float vSeed; varying vec3 vDim;
        void main(){
          vDim = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vec4 wp = instanceMatrix * vec4(position, 1.0);
          vWPos = wp.xyz;
          vN = normalize(mat3(instanceMatrix) * normal);
          vCol = aCol; vSeed = aSeed;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        uniform float uTime; uniform float uBlack; uniform vec3 uFogCol; uniform float uFogD; uniform float uGlow;
        varying vec3 vWPos; varying vec3 vN; varying vec3 vCol; varying float vSeed; varying vec3 vDim;
        float fh(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        void main(){
          vec3 n = normalize(vN);
          float yy = vWPos.y;
          vec3 wall = vCol * (0.45 + 0.5 * clamp(yy / max(vDim.y, 1.0), 0.0, 1.0));
          float u = abs(n.x) > 0.5 ? vWPos.z : vWPos.x;
          float cw = 2.2 + 1.1 * fract(vSeed * 5.1);
          float ch = 2.8;
          vec2 c = vec2(u / cw, yy / ch);
          vec2 id = floor(c); vec2 f = fract(c);
          float side = 1.0 - step(0.45, abs(n.y));
          float inWin = step(0.16, f.x) * step(f.x, 0.84) * step(0.2, f.y) * step(f.y, 0.8) * side;
          float lit = step(fh(id + vSeed), 0.58) * (1.0 - uBlack * 0.85);
          vec3 wc = fh(id + 3.1) < 0.5 ? vec3(1.0, 0.82, 0.5) : fh(id + 7.0) < 0.5 ? vec3(0.55, 0.92, 1.0) : vec3(1.0, 0.48, 0.78);
          vec3 em = wc * inWin * lit * (0.85 + 0.55 * fh(id + 1.7)) * uGlow;
          wall = mix(wall, wc * 0.16, inWin * lit);
          wall = mix(wall, vec3(0.04, 0.05, 0.07), inWin * (1.0 - lit));
          float neon = step(0.88, fh(vec2(vSeed, floor(yy * 0.15)))) * step(abs(n.y), 0.4) * step(2.0, yy) * step(yy, vDim.y * 0.6);
          em += mix(vec3(1.0, 0.25, 0.6), vec3(0.25, 0.95, 1.0), fract(vSeed * 9.0)) * neon * 2.0 * uGlow;
          float dist = length(vWPos.xz - cameraPosition.xz);
          float fog = exp(-pow(dist * uFogD, 1.45));
          fog = max(fog, 0.18);
          vec3 col = wall + em;
          col = mix(uFogCol, col, fog);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const farMesh = new THREE.InstancedMesh(farGeo, farMat, Math.max(1, nFar));
    farMesh.count = nFar;
    farMesh.frustumCulled = false;
    farMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    {
      const cols = new Float32Array(nFar * 3);
      const seeds = new Float32Array(nFar);
      const fr = rng(4401);
      const tints = [
        [0.28, 0.3, 0.38],
        [0.34, 0.28, 0.26],
        [0.24, 0.28, 0.34],
        [0.3, 0.32, 0.28],
        [0.26, 0.26, 0.32],
      ];
      for (let i = 0; i < nFar; i++) {
        const ring = 1 + Math.floor((i / Math.max(1, nFar)) * 3);
        // 貼近圍牆外圍，令街景／高空一眼見到天際線
        const margin = 1.8 + ring * 5.5 + fr() * 4.5;
        const t = (i + fr() * 0.55) / Math.max(1, nFar);
        const p = perimeterPoint(W, H, margin, t + fr() * 0.008);
        const ox = p.x;
        const oz = p.z;
        const bw = 3.2 + fr() * 9;
        const bd = 3.2 + fr() * 9;
        const bh = 18 + fr() * 32 + (ring === 1 ? fr() * 10 : ring === 3 ? fr() * 22 : fr() * 14);
        mtx.compose(new THREE.Vector3(ox, bh / 2, oz), new THREE.Quaternion(), new THREE.Vector3(bw, bh, bd));
        farMesh.setMatrixAt(i, mtx);
        const tc = tints[Math.floor(fr() * tints.length)];
        cols[i * 3] = tc[0];
        cols[i * 3 + 1] = tc[1];
        cols[i * 3 + 2] = tc[2];
        seeds[i] = fr();
      }
      farGeo.setAttribute('aCol', new THREE.InstancedBufferAttribute(cols, 3));
      farGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
      farMesh.instanceMatrix.needsUpdate = true;
    }
    world.add(farMesh);

    // ===== 地平線霓虹霧帶（additive，中／高檔）=====
    let hazeMesh = null;
    let hazeMat = null;
    if (tier.haze) {
      const hr = Math.max(W, H) * 0.72;
      hazeMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: UN.uTime,
          uColA: { value: new THREE.Color('#ff4a8a') },
          uColB: { value: new THREE.Color('#2ad0ff') },
          uColC: { value: new THREE.Color('#ff9a40') },
          uAlpha: { value: 0.38 },
          uStorm: UN.uStorm,
        },
        vertexShader: `
          varying vec2 vUv; varying float vY;
          void main(){
            vUv = uv; vY = position.y;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform float uTime; uniform vec3 uColA; uniform vec3 uColB; uniform vec3 uColC; uniform float uAlpha; uniform float uStorm;
          varying vec2 vUv; varying float vY;
          void main(){
            float a = smoothstep(0.0, 0.28, vUv.y) * (1.0 - smoothstep(0.5, 1.0, vUv.y));
            float band = 0.5 + 0.5 * sin(vUv.x * 48.0 + uTime * 0.18);
            vec3 col = mix(uColA, uColB, band);
            col = mix(col, uColC, 0.4 + 0.35 * sin(vUv.x * 20.0 - uTime * 0.1));
            float alpha = a * uAlpha * (1.0 - uStorm * 0.18);
            gl_FragColor = vec4(col * 1.15, alpha);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      });
      hazeMesh = new THREE.Mesh(new THREE.CylinderGeometry(hr, hr * 1.08, 26, 56, 1, true), hazeMat);
      hazeMesh.position.set(W / 2, 10.5, H / 2);
      hazeMesh.renderOrder = -5;
      hazeMesh.frustumCulled = false;
      world.add(hazeMesh);
    }

    // 高檔景深近似：鏡頭空間柔 vignette（唔做真 blur，成本低）
    let dofMesh = null;
    if (tier.dofApprox) {
      const dofMat = new THREE.ShaderMaterial({
        uniforms: { uA: { value: 0.22 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader:
          'varying vec2 vUv; uniform float uA; void main(){ float r = length(vUv - 0.5); float a = smoothstep(0.35, 0.92, r) * uA; gl_FragColor = vec4(0.02, 0.03, 0.06, a); }',
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NormalBlending,
        fog: false,
      });
      dofMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), dofMat);
      dofMesh.frustumCulled = false;
      dofMesh.renderOrder = 999;
      scene.add(dofMesh);
      disposables.push(dofMat);
    }

    scene.add(world);

    // ===== 動態燈池 =====
    const K = tier.lights;
    const pool = [];
    for (let i = 0; i < K; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 18, 2);
      l.castShadow = false;
      scene.add(l);
      pool.push({ light: l, c: null, I: 0, want: false });
    }
    let poolTimer = 0;

    // ===== 天空穹頂（程序化旺角夜空：光害穹頂／雲層／天際線剪影／霓虹 bleed）=====
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(280, tier.skySegW || 28, tier.skySegH || 16),
      new THREE.ShaderMaterial({
        uniforms: {
          uTop: { value: new THREE.Color('#070b1c') },
          uMid: { value: new THREE.Color('#141c3a') },
          uHor: { value: new THREE.Color('#4a2a3a') },
          uCloudCol: { value: new THREE.Color('#1a2038') },
          uNeonA: { value: new THREE.Color('#ff3d8a') },
          uNeonB: { value: new THREE.Color('#2ad4ff') },
          uSodium: { value: new THREE.Color('#ff9a3c') },
          uTime: UN.uTime,
          uCloud: { value: 0.55 },
          uGlow: { value: 1.15 * (tier.neonBleed || 1) },
          uFlash: { value: 0 },
          uStorm: UN.uStorm,
          uMoon: { value: new THREE.Vector3(-0.5, 0.62, -0.35).normalize() },
        },
        vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `
          varying vec3 vD; uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHor; uniform vec3 uCloudCol;
          uniform vec3 uNeonA; uniform vec3 uNeonB; uniform vec3 uSodium;
          uniform float uTime; uniform float uCloud; uniform float uGlow; uniform float uFlash; uniform float uStorm; uniform vec3 uMoon;
          float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
          float n2(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
          float fbm(vec2 p){ float v = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { v += a * n2(p); p = p * 2.07 + vec2(17.1, 9.3); a *= 0.5; } return v; }
          void main(){
            vec3 vd = normalize(vD);
            float h = clamp(vd.y, -0.05, 1.0);
            float hz = max(h, 0.0);
            vec3 col = mix(uHor, uMid, smoothstep(0.0, 0.28, hz));
            col = mix(col, uTop, smoothstep(0.2, 0.92, hz));
            float az = atan(vd.z, vd.x);
            float haze = exp(-hz * 4.2);
            // 旺角光害穹頂：鈉黃＋洋紅＋青霓虹沿方位 bleed
            float bandN = 0.55 + 0.45 * sin(az * 2.0 + 0.4);
            float bandC = 0.45 + 0.55 * cos(az * 3.0 - 0.8);
            float bandS = 0.4 + 0.6 * sin(az * 1.0 + 2.2);
            col += uGlow * haze * (uNeonA * 0.75 * bandN + uNeonB * 0.55 * bandC + uSodium * 0.7 * bandS);
            col += uGlow * haze * haze * (uSodium * 0.35 + uNeonA * 0.18);
            // 低空程序雲（暴雨更厚，仍保留地平線光害）
            vec2 cp = vd.xz / (hz * 0.85 + 0.42) * 1.55 + vec2(uTime * 0.011, uTime * 0.0045);
            float c1 = fbm(cp);
            float c2 = fbm(cp * 1.7 + 3.1);
            float c = smoothstep(0.32, 0.72, c1 * 0.65 + c2 * 0.45);
            c *= uCloud * smoothstep(0.0, 0.22, hz) * (1.0 - smoothstep(0.5, 0.92, hz));
            vec3 cc = uCloudCol + uGlow * haze * (uNeonA * 0.4 + uSodium * 0.32) + vec3(0.04) * (1.0 - hz);
            col = mix(col, cc, c * (0.65 + 0.3 * uStorm));
            // 遠景天際線剪影（hash 樓宇高度帶）
            float silH = 0.03 + 0.12 * pow(h2(vec2(floor(az * 32.0), 2.7)), 1.25);
            silH += 0.04 * h2(vec2(floor(az * 13.0), 8.1));
            float sil = (1.0 - smoothstep(silH - 0.014, silH + 0.012, hz)) * smoothstep(-0.02, 0.025, hz + 0.01);
            vec3 silCol = vec3(0.03, 0.035, 0.05) + uGlow * 0.14 * (uNeonA * bandN + uNeonB * bandC) * step(0.48, h2(vec2(floor(az * 44.0), floor(hz * 90.0))));
            col = mix(col, silCol, sil * 0.95);
            // 月亮
            float md = dot(vd, uMoon);
            col += vec3(0.9, 0.94, 1.0) * smoothstep(0.9985, 0.9997, md) * (1.0 - c * 0.85) * (1.0 - uStorm * 0.7);
            col += vec3(0.12, 0.16, 0.28) * smoothstep(0.955, 1.0, md) * (1.0 - c * 0.7) * (1.0 - uStorm * 0.55);
            col += uFlash * vec3(0.55, 0.62, 0.95) * (0.22 + c * 1.15 + haze * 0.35);
            // 暴雨時壓暗天頂，但保住地平線城市光
            col = mix(col, col * vec3(0.55, 0.58, 0.7), uStorm * (0.35 + 0.45 * hz));
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      })
    );
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    scene.add(sky);

    const nStars = tier.stars | 0;
    const stars = new THREE.BufferGeometry();
    const sp = new Float32Array(Math.max(1, nStars) * 3);
    for (let i = 0; i < nStars; i++) {
      const a = hash(i) * Math.PI * 2;
      const b = 0.18 + hash(i + 700) * 1.2;
      sp[i * 3] = Math.cos(a) * Math.cos(b) * 260;
      sp[i * 3 + 1] = Math.sin(b) * 260;
      sp[i * 3 + 2] = Math.sin(a) * Math.cos(b) * 260;
    }
    stars.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    const starMat = new THREE.PointsMaterial({ color: 0xb8c8ff, size: 1.35, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.55, depthWrite: false });
    const starPts = new THREE.Points(stars, starMat);
    starPts.frustumCulled = false;
    starPts.visible = nStars > 0;
    scene.add(starPts);

    // ===== 雨 =====
    const nRainMax = Math.max(tier.rain, tier.rainStorm);
    let rain = null;
    if (nRainMax > 0) {
      const rg = new THREE.BufferGeometry();
      const seeds = new Float32Array(nRainMax * 2 * 3);
      const ends = new Float32Array(nRainMax * 2);
      const rr = rng(77);
      for (let i = 0; i < nRainMax; i++) {
        const x = rr();
        const y = rr();
        const z = rr();
        for (let e = 0; e < 2; e++) {
          seeds.set([x, y, z], (i * 2 + e) * 3);
          ends[i * 2 + e] = e;
        }
      }
      rg.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
      rg.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
      const rm = new THREE.ShaderMaterial({
        uniforms: { uCam: { value: new THREE.Vector3() }, uTime: UN.uTime, uBox: { value: new THREE.Vector3(46, 26, 46) }, uAlpha: { value: 0.3 }, uSlant: { value: 0.12 } },
        vertexShader: `
          attribute float aEnd; uniform vec3 uCam; uniform float uTime; uniform vec3 uBox; uniform float uSlant; varying float vF;
          void main(){
            vec3 s = position;
            float speed = 22.0 + s.x * 6.0;
            float y = mod(s.y * uBox.y - uTime * speed, uBox.y);
            float x = mod(s.x * uBox.x - uCam.x, uBox.x) + uCam.x - uBox.x * 0.5;
            float z = mod(s.z * uBox.z - uCam.z, uBox.z) + uCam.z - uBox.z * 0.5;
            vec3 p = vec3(x, y, z);
            p.y += aEnd * 0.9;
            p.x += aEnd * 0.9 * uSlant;
            vF = smoothstep(0.0, 1.5, y) * (1.0 - smoothstep(uBox.y - 3.0, uBox.y, y)) * (1.0 - aEnd * 0.6);
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: `
          uniform float uAlpha; varying float vF;
          void main(){
            gl_FragColor = vec4(0.62, 0.74, 1.0, uAlpha * vF);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      rain = new THREE.LineSegments(rg, rm);
      rain.frustumCulled = false;
      rain.renderOrder = 7;
      scene.add(rain);
    }

    // ===== 地標：黑球降落點 =====
    const L = { x: J.x / U, z: J.y / U, hover: 10.5 };
    const ballG = new THREE.Group();
    const ball = new THREE.Mesh(new THREE.SphereGeometry(2.5, 48, 32), new THREE.MeshStandardMaterial({ color: 0x050507, roughness: 0.16, metalness: 0.92, envMap: env.texture, envMapIntensity: 1.5 }));
    ball.castShadow = false;
    const ringA = new THREE.Mesh(new THREE.TorusGeometry(2.9, 0.045, 8, 96), new THREE.MeshBasicMaterial({ color: 0x00f0ff, fog: false }));
    const ringB = new THREE.Mesh(new THREE.TorusGeometry(3.3, 0.03, 8, 96), new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.55, fog: false }));
    ringA.rotation.x = Math.PI / 2.3;
    ringB.rotation.set(Math.PI / 1.9, 0.5, 0);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff2a55, fog: false }));
    led.position.set(0, 0, 2.5);
    ballG.add(ball, ringA, ringB, led);
    ballG.position.set(L.x, L.hover, L.z);
    scene.add(ballG);
    const bt = beamTex();
    disposables.push(bt);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 3.1, L.hover - 2.2, 32, 1, true),
      new THREE.MeshBasicMaterial({ map: bt, transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
    );
    beam.position.set(L.x, (L.hover - 2.2) / 2, L.z);
    beam.renderOrder = 5;
    scene.add(beam);
    const gt = glyphTex();
    disposables.push(gt);
    const glyph = new THREE.Mesh(new THREE.CircleGeometry(4.1, 64), new THREE.MeshBasicMaterial({ map: gt, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    glyph.rotation.x = -Math.PI / 2;
    glyph.position.set(L.x, 0.05, L.z);
    glyph.renderOrder = 4;
    scene.add(glyph);
    let ballLight = null;
    if (tier.ballLight) {
      ballLight = new THREE.PointLight(0x35f0ff, 0, 22, 2);
      ballLight.castShadow = false;
      ballLight.position.set(L.x, 3.5, L.z);
      scene.add(ballLight);
    }

    // 煙／蒸氣（井蓋、黑球腳下）
    const nSm = tier.smoke;
    const smokeG = new THREE.BufferGeometry();
    const smokeSeed = new Float32Array(nSm * 4);
    const smokeBase = new Float32Array(nSm * 3);
    const vents = [{ x: L.x, z: L.z, r: 3.2, tone: 0 }].concat(ground.manholes.slice(0, 6).map((m) => ({ x: m.x / U, z: m.y / U, r: 0.4, tone: 1 })));
    const sr = rng(555);
    for (let i = 0; i < nSm; i++) {
      const v = vents[i < nSm * 0.5 ? 0 : 1 + Math.floor(sr() * (vents.length - 1))];
      const a = sr() * Math.PI * 2;
      const rr2 = Math.sqrt(sr()) * v.r;
      smokeBase.set([v.x + Math.cos(a) * rr2, 0.1, v.z + Math.sin(a) * rr2], i * 3);
      smokeSeed.set([sr(), sr(), v.tone, 0.6 + sr() * 0.8], i * 4);
    }
    smokeG.setAttribute('position', new THREE.BufferAttribute(smokeBase, 3));
    smokeG.setAttribute('aSeed', new THREE.BufferAttribute(smokeSeed, 4));
    const soft = softTex();
    disposables.push(soft);
    const smokeMat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: soft }, uTime: UN.uTime, uScale: { value: 600 }, uFlash: { value: 0 } },
      vertexShader: `
        attribute vec4 aSeed; uniform float uTime; uniform float uScale; varying float vA; varying float vTone;
        void main(){
          float life = fract(uTime * 0.07 * aSeed.w + aSeed.x);
          vec3 p = position;
          p.y += life * (aSeed.z > 0.5 ? 3.2 : 6.5);
          p.x += sin(uTime * 0.4 + aSeed.y * 6.0) * life * 1.4 + life * 1.2;
          p.z += cos(uTime * 0.35 + aSeed.x * 6.0) * life * 1.0;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float sz = (aSeed.z > 0.5 ? 1.5 : 3.4) * (0.5 + life * 1.8);
          gl_PointSize = clamp(sz * uScale / max(0.5, -mv.z), 1.0, 220.0);
          vA = sin(life * 3.14159) * (aSeed.z > 0.5 ? 0.3 : 0.2);
          vTone = aSeed.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uMap; uniform float uFlash; varying float vA; varying float vTone;
        void main(){
          float a = texture2D(uMap, gl_PointCoord).a * vA;
          vec3 c = mix(vec3(0.12, 0.34, 0.42), vec3(0.34, 0.34, 0.42), vTone) + uFlash * 0.5;
          gl_FragColor = vec4(c, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    const smoke = new THREE.Points(smokeG, smokeMat);
    smoke.frustumCulled = false;
    smoke.renderOrder = 6;
    scene.add(smoke);

    // ===== 地標：佔領圈 =====
    const cc = new THREE.Group();
    cc.visible = false;
    const ccCol = new THREE.Color('#ffd700');
    const ringMat = new THREE.MeshBasicMaterial({ color: ccCol, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const ccRing = new THREE.Mesh(new THREE.RingGeometry(0.97, 1.0, 128), ringMat);
    ccRing.rotation.x = -Math.PI / 2;
    ccRing.position.y = 0.11;
    const ccGlowRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 128), new THREE.MeshBasicMaterial({ color: ccCol, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    ccGlowRing.rotation.x = -Math.PI / 2;
    ccGlowRing.position.y = 0.1;
    const ccPulse = new THREE.Mesh(new THREE.RingGeometry(0.985, 1.0, 128), new THREE.MeshBasicMaterial({ color: ccCol, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    ccPulse.rotation.x = -Math.PI / 2;
    ccPulse.position.y = 0.12;
    const ct = curtainTex();
    disposables.push(ct);
    const curtainMat = new THREE.MeshBasicMaterial({ map: ct, color: ccCol, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const curtain = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 3.4, 96, 1, true), curtainMat);
    curtain.position.y = 1.7;
    const ccFill = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ color: ccCol, transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    ccFill.rotation.x = -Math.PI / 2;
    ccFill.position.y = 0.09;
    const ccBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 46, 16, 1, true), new THREE.MeshBasicMaterial({ map: bt, color: ccCol, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    ccBeam.position.y = 23;
    ccBeam.scale.y = -1;
    cc.add(ccRing, ccGlowRing, ccPulse, curtain, ccFill, ccBeam);
    scene.add(cc);

    // ===== 狀態 =====
    // 章節視覺鉤：storm／haze／chase／countdown／siege（story.cfg.vfx；可用 ?vfx= 強制）
    const st = { storm: 0, haze: 0, chase: 0, countdown: 0, siege: 0, black: 0, nextBolt: 7, bolt: 0, boltT: -1, boltPhase: 0, thunderAt: -1, drizzle: 0.5, ccBeat: 0, hook: null, countPulse: 0 };
    const base = {
      hemi: opts.hemi ? opts.hemi.intensity : 1,
      moon: opts.moon ? opts.moon.intensity : 1,
    };
    const fogCalm = new THREE.Color('#1a1830');
    const fogStorm = new THREE.Color('#14101f');
    const fogHaze = new THREE.Color('#2e1830');
    const fogChase = new THREE.Color('#0e1a2e');
    const fogCount = new THREE.Color('#1a0a14');
    const fogSiege = new THREE.Color('#220810');
    const tmpC = new THREE.Color();
    const info = {
      tier: tier.name,
      buildTimeMs: Math.round(performance.now() - T0),
      signs: nS,
      billboards: nB,
      lightCands: lightCands.length,
      chunks: chunkList.length,
      groundMB: +(ground.bytes / 1048576).toFixed(1),
      lamps: lampSpots.length,
      pointCap: tier.pointCap,
      poolSize: K,
      ballLight: !!ballLight,
      shadow: tier.shadow,
      shadowType: tier.shadowType,
      farCity: nFar,
      haze: !!hazeMesh,
      apron: true,
      neonBleed: tier.neonBleed || 0,
      wetBoost: tier.wetBoost || 0,
      dofApprox: !!tier.dofApprox,
    };

    function updatePool(px, pz, dt) {
      poolTimer -= dt;
      if (poolTimer <= 0) {
        poolTimer = 0.22;
        const list = [];
        for (const c of lightCands) {
          const d2 = (c.x - px) ** 2 + (c.z - pz) ** 2;
          if (d2 < 34 * 34) list.push({ c, d2: d2 / (c.r * c.r) });
        }
        list.sort((a, b) => a.d2 - b.d2);
        const top = list.slice(0, K).map((e) => e.c);
        pool.forEach((s) => {
          s.want = !!s.c && top.includes(s.c);
        });
        top.forEach((c) => {
          if (pool.some((s) => s.c === c)) return;
          const slot = pool.find((s) => !s.c || (!s.want && s.I < 0.06));
          if (!slot) return;
          slot.c = c;
          slot.want = true;
          slot.I = 0;
          slot.light.position.set(c.x, c.y, c.z);
          slot.light.color.set(c.color);
          slot.light.distance = c.r;
        });
      }
      pool.forEach((s) => {
        if (!s.c) return;
        s.I = lerp(s.I, s.want ? 1 : 0, Math.min(1, dt * 5));
        s.light.intensity = s.I * s.c.I * (1 - st.black * 0.7);
        if (!s.want && s.I < 0.02) {
          s.c = null;
          s.light.intensity = 0;
        }
      });
    }

    function resolveVfx(m) {
      let v = m && m.story && m.story.cfg ? m.story.cfg.vfx : null;
      try {
        const q = new URLSearchParams(location.search).get('vfx');
        if (q) v = q;
      } catch (e) {
        /* 私隱模式 */
      }
      return v;
    }

    function update(m, t, dt, cam, p, flags) {
      dt = Math.min(0.1, Math.max(0, dt || 0));
      UN.uTime.value = t;
      const vfx = resolveVfx(m);
      st.hook = vfx;
      const k = Math.min(1, Math.max(0.12, dt * 1.6));
      st.storm = lerp(st.storm, vfx === 'storm' ? 1 : 0, k);
      st.haze = lerp(st.haze, vfx === 'haze' ? 1 : 0, k);
      st.chase = lerp(st.chase, vfx === 'chase' ? 1 : 0, k);
      st.countdown = lerp(st.countdown, vfx === 'countdown' ? 1 : 0, k);
      st.siege = lerp(st.siege, vfx === 'siege' ? 1 : 0, k);
      UN.uStorm.value = Math.max(st.storm, st.siege * 0.35, st.countdown * 0.25);

      // 雷暴／倒數：閃電、停電閃爍；倒數較疏、較偏紅
      if (st.storm > 0.5 || st.countdown > 0.55) {
        st.nextBolt -= dt;
        if (st.nextBolt <= 0) {
          st.nextBolt = (st.countdown > 0.5 ? 3.2 : 5) + Math.random() * (st.countdown > 0.5 ? 4 : 9);
          st.boltT = 0;
          st.thunderAt = t + 0.35 + Math.random() * 1.1;
          if (Math.random() < (st.countdown > 0.5 ? 0.7 : 0.5)) st.black = st.countdown > 0.5 ? 0.55 : 0.8;
        }
      }
      let flash = 0;
      if (st.boltT >= 0) {
        st.boltT += dt;
        const x = st.boltT;
        flash = (x < 0.07 ? 1 : x < 0.14 ? 0.2 : x < 0.22 ? 0.9 : x < 0.5 ? 0.9 * Math.exp(-(x - 0.22) * 9) : 0) * (flags && flags.noFlash ? 0.3 : 1);
        if (x > 0.8) st.boltT = -1;
      }
      if (st.thunderAt > 0 && t >= st.thunderAt) {
        st.thunderAt = -1;
        if (GZ.Audio && GZ.Audio.thunder) GZ.Audio.thunder(st.countdown > 0.4 ? 0.55 : 0.75);
      }
      st.black = Math.max(0, st.black - dt * 0.7);
      // chase：招牌輕微快閃；countdown／siege：停電權重
      let blackU = st.black > 0.05 ? st.black * (0.6 + 0.4 * Math.sin(t * 38)) : 0;
      if (st.chase > 0.4) blackU = Math.max(blackU, 0.08 + 0.1 * Math.sin(t * 11));
      UN.uBlack.value = blackU;
      st.flash = flash;
      st.countPulse = 0.5 + 0.5 * Math.sin(t * (1.2 + st.countdown * 2.4));
      if (opts.hemi) {
        opts.hemi.intensity =
          base.hemi *
          (1 + flash * 2.4) *
          (1 - st.storm * 0.18) *
          (1 - st.siege * 0.12) *
          (1 + st.chase * 0.08) *
          (1 - st.haze * 0.06);
      }
      if (opts.moon) {
        opts.moon.intensity =
          base.moon *
          (1 + flash * 3.2) *
          (1 - st.storm * 0.32) *
          (1 - st.siege * 0.22) *
          (1 + st.chase * 0.18) *
          (1 - st.countdown * 0.15 * st.countPulse);
        if (st.chase > 0.2) opts.moon.color.set('#9ad4ff').lerp(tmpC.set('#a9c0ff'), 1 - st.chase);
        else if (st.siege > 0.2) opts.moon.color.set('#ff6a4a').lerp(tmpC.set('#a9c0ff'), 1 - st.siege);
        else if (st.countdown > 0.2) opts.moon.color.set('#ff4466').lerp(tmpC.set('#a9c0ff'), 1 - st.countdown);
        else opts.moon.color.set('#a9c0ff');
      }
      const su = sky.material.uniforms;
      su.uFlash.value = flash * (1 - st.siege * 0.3) + st.countdown * 0.12 * st.countPulse;
      su.uCloud.value = lerp(0.5, 1.05, Math.max(st.storm, st.haze * 0.7, st.siege * 0.55));
      // 暴雨仍保留地平線光害，唔好把天空抹成死黑
      su.uGlow.value =
        lerp(1.15, 0.95, st.storm) * (tier.neonBleed || 1) * (1 + st.haze * 0.4) * (1 + st.siege * 0.28) * (1 - st.chase * 0.12);
      su.uTop.value.set('#070b1c').lerp(tmpC.set('#05060e'), st.storm);
      su.uTop.value.lerp(tmpC.set('#160812'), st.haze * 0.55);
      su.uTop.value.lerp(tmpC.set('#071018'), st.chase * 0.7);
      su.uTop.value.lerp(tmpC.set('#12040a'), Math.max(st.countdown, st.siege) * 0.85);
      su.uMid.value.set('#141c3a').lerp(tmpC.set('#12162a'), st.storm);
      su.uMid.value.lerp(tmpC.set('#3a2040'), st.haze * 0.6);
      su.uMid.value.lerp(tmpC.set('#123050'), st.chase * 0.65);
      su.uMid.value.lerp(tmpC.set('#401018'), Math.max(st.countdown, st.siege) * 0.7);
      su.uHor.value.set('#4a2a3a').lerp(tmpC.set('#3a2438'), st.storm);
      su.uHor.value.lerp(tmpC.set('#5a3050'), st.haze * 0.7);
      su.uHor.value.lerp(tmpC.set('#2a4a70'), st.chase * 0.6);
      su.uHor.value.lerp(tmpC.set('#6a2030'), Math.max(st.countdown * st.countPulse, st.siege) * 0.75);
      smokeMat.uniforms.uFlash.value = flash;
      const wet = tier.wetBoost || 0;
      groundMat.envMapIntensity = lerp(1.05, 1.5, st.storm) + flash * 1.5 + st.haze * 0.25 + st.siege * 0.35 + wet * (0.45 + st.storm * 0.35);
      groundMat.emissiveIntensity = lerp(1.0, 1.15, st.storm) + st.haze * 0.2 + st.siege * 0.28 + st.countdown * 0.1 * st.countPulse + wet * 0.12;
      apronMat.envMapIntensity = lerp(0.85, 1.25, st.storm) + flash * 0.8 + st.haze * 0.2 + wet * 0.4;
      apronMat.emissiveIntensity = lerp(0.35, 0.5, st.storm) + st.siege * 0.15 + wet * 0.08;
      fogCalm.set('#1a1830');
      fogCalm.lerp(fogStorm, st.storm);
      fogCalm.lerp(fogHaze, st.haze);
      fogCalm.lerp(fogChase, st.chase);
      fogCalm.lerp(fogCount, st.countdown);
      fogCalm.lerp(fogSiege, st.siege);
      farMat.uniforms.uFogCol.value.copy(fogCalm);
      farMat.uniforms.uGlow.value = su.uGlow.value;
      if (hazeMat) {
        hazeMat.uniforms.uAlpha.value = lerp(0.34, 0.48, st.haze) * (1 + st.siege * 0.18) * (1 - st.chase * 0.15) * (1 - st.storm * 0.08);
      }
      sky.position.copy(cam.position);
      starPts.position.copy(cam.position);
      starMat.opacity = 0.55 * (1 - st.storm * 0.85) * (1 - st.haze * 0.7) * (1 - st.siege * 0.85) * (1 + st.chase * 0.15);

      // 雨：storm 大雨；haze 毛毛雨；countdown 細雨；siege 灰雨
      if (rain) {
        const rainMix = Math.max(st.storm, st.haze * 0.35, st.countdown * 0.4, st.siege * 0.55);
        const n = Math.round(lerp(tier.rain * st.drizzle, tier.rainStorm, rainMix));
        rain.geometry.setDrawRange(0, n * 2);
        rain.visible = n > 4;
        rain.material.uniforms.uCam.value.copy(cam.position);
        rain.material.uniforms.uAlpha.value = lerp(0.16, 0.32, rainMix) * (1 - st.chase * 0.4);
        rain.material.uniforms.uSlant.value = lerp(0.08, 0.4, Math.max(st.storm, st.siege * 0.5));
      }

      // 細節：按距離
      const cx = cam.position.x;
      const cz = cam.position.z;
      const R2 = tier.detail * tier.detail;
      let vis = 0;
      for (const ch of chunkList) {
        if (ch.detail) {
          const dx = ch.cx - cx;
          const dz = ch.cz - cz;
          const half = (W / CH.nx) * 0.5;
          const near = dx * dx + dz * dz < R2 + half * half * 2 + 2 * half * tier.detail;
          ch.detail.visible = near;
          if (near) vis++;
        }
      }
      info.detailVisible = vis;

      // 黑球
      ballG.position.y = L.hover + Math.sin(t * 0.8) * 0.18;
      ballG.rotation.y = t * 0.12;
      ringA.rotation.z = t * 0.6;
      ringB.rotation.z = -t * 0.45;
      glyph.rotation.z = t * 0.08;
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.7);
      beam.material.opacity = 0.3 + pulse * 0.18;
      led.material.color.setRGB(1, 0.1 + 0.1 * pulse, 0.2).multiplyScalar(0.6 + pulse * 1.2);
      if (ballLight) ballLight.intensity = 26 + pulse * 18;
      const bd = p ? Math.hypot(p.x / U - L.x, p.y / U - L.z) : 99;

      // 燈池（以玩家為中心）
      if (p) updatePool(p.x / U, p.y / U, dt);

      // 佔領圈
      const mk = m && m.story && m.story.marker && !m.story.between && m.story.idx >= 0 ? m.story.marker : null;
      let ccInside = 0;
      let ccDist = 999;
      if (mk) {
        const stg = m.story.cfg.stages[m.story.idx];
        const r = mk.r / U;
        const px = mk.x / U;
        const pz = mk.y / U;
        cc.visible = true;
        cc.position.set(px, 0, pz);
        ccRing.scale.set(r, r, 1);
        ccGlowRing.scale.set(r, r, 1);
        ccFill.scale.set(r, r, 1);
        curtain.scale.set(r, 1, r);
        ccBeam.scale.set(1, -1, 1);
        ccDist = p ? Math.hypot(p.x / U - px, p.y / U - pz) - r : 999;
        const inside = p && p.alive && ccDist <= 0.5;
        ccInside = inside ? 1 : 0;
        const hold = stg && stg.type === 'hold';
        tmpC.set(inside ? '#7dffb0' : hold ? '#ffd700' : '#00f0ff');
        ccCol.lerp(tmpC, Math.min(1, dt * 6));
        st.ccBeat = (st.ccBeat + dt * (inside ? 1.2 : 0.62)) % 1;
        const k = st.ccBeat;
        ccPulse.scale.set(r * (0.15 + k * 0.85), r * (0.15 + k * 0.85), 1);
        ccPulse.material.opacity = (1 - k) * 0.55;
        curtainMat.map.offset.y = -t * 0.18;
        curtainMat.map.repeat.set(Math.max(8, r * 3.2), 1);
        curtainMat.opacity = 0.34 + (inside ? 0.18 : 0) + 0.08 * Math.sin(t * 3);
        ringMat.opacity = 0.75 + 0.2 * Math.sin(t * 4);
      } else cc.visible = false;

      if (GZ.Audio && GZ.Audio.ambient) {
        const jd = p ? Math.hypot(p.x / U - J.x / U, p.y / U - J.y / U) : 99;
        const rainAmt = rain && rain.visible ? lerp(0.22, 0.85, Math.max(st.storm, st.haze * 0.35, st.countdown * 0.4, st.siege * 0.5)) : 0;
        GZ.Audio.ambient({
          rain: rainAmt,
          ball: clamp(1 - bd / 34, 0, 1),
          junction: clamp(1 - jd / 26, 0, 1),
          cc: mk ? clamp(1 - ccDist / 16, 0, 1) : 0,
          ccInside,
          ccBeat: st.ccBeat,
          storm: Math.max(st.storm, st.siege * 0.45),
          chase: st.chase,
          countdown: st.countdown,
          siege: st.siege,
          haze: st.haze,
        });
      }
      // 霧加強幅度略收，留遠景城市可讀；暴雨仍明顯
      const fogBoost = st.storm * 0.38 + st.haze * 0.5 + st.countdown * 0.32 + st.siege * 0.45 - st.chase * 0.15;
      return { fogColor: fogCalm, storm: st.storm, flash, hook: st.hook, fogBoost: clamp(fogBoost, -0.2, 1), haze: st.haze, chase: st.chase, countdown: st.countdown, siege: st.siege };
    }

    function stats() {
      const poolActive = pool.filter((s) => s.c && s.light.intensity > 0.5).length;
      const pointActive = poolActive + (ballLight && ballLight.intensity > 0.5 ? 1 : 0);
      return Object.assign({}, info, {
        storm: +st.storm.toFixed(2),
        haze: +st.haze.toFixed(2),
        chase: +st.chase.toFixed(2),
        countdown: +st.countdown.toFixed(2),
        siege: +st.siege.toFixed(2),
        hook: st.hook,
        poolActive,
        poolSize: K,
        pointActive,
        pointCap: tier.pointCap,
      });
    }

    function dispose() {
      disposables.forEach((d) => d && d.dispose && d.dispose());
      [facadeMat, signMat, groundMat, apronMat, propMat, bbMat, farMat, sky.material, smokeMat, hazeMat, stripMat, starMat].forEach((mm) => mm && mm.dispose && mm.dispose());
      [signGeo, bbGeo, farGeo, sky.geometry, smokeG, stars].forEach((g) => g && g.dispose && g.dispose());
      if (hazeMesh && hazeMesh.geometry) hazeMesh.geometry.dispose();
      if (apronMesh && apronMesh.geometry) apronMesh.geometry.dispose();
      if (dofMesh) {
        if (dofMesh.geometry) dofMesh.geometry.dispose();
        scene.remove(dofMesh);
      }
      pool.forEach((s) => scene.remove(s.light));
      [ballG, beam, glyph, cc, rain, smoke, sky, starPts, ballLight, world].forEach((o) => o && scene.remove(o));
    }

    return { world, ball: ballG, starPts, update, stats, dispose, tier, info, landing: L, junction: J, fogColor: fogCalm, ground: groundMat, atlas: atlas.tex, signList: signs, farCity: nFar };
  }

  GZ.MapFx = {
    build,
    detectTier,
    TIERS,
    PERF_GATE,
    forcedTierName,
    wantAutoGate,
    persistTier,
    softApplyQuality,
    nextLowerTier,
  };
})();
