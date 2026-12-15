/**
 * 電影級過場：黑球房／章節出擊用預渲染靜幀序列（或單張靜幀／程序仍幀），可跳過，再入即時戰鬥。
 * 唔阻玩：預設 ≤1.8s。
 */
(function () {
  const GZ = (window.GZ = window.GZ || {});

  const STILLS = {
    room: { src: 'assets/cinematic/still-room.jpg', fallback: 'room' },
    street: { src: 'assets/cinematic/still-street.jpg', fallback: 'street' },
    ball: { src: 'assets/cinematic/still-ball.jpg', fallback: 'ball' },
    face: { src: 'assets/cinematic/still-face.jpg', fallback: 'face' },
  };

  /** 預渲染短序列（黑球房推鏡 → 臉），缺幀時自動退回單張 still */
  const SEQUENCES = {
    blackroom: {
      frames: [
        'assets/cinematic/seq-blackroom/f01.jpg',
        'assets/cinematic/seq-blackroom/f02.jpg',
        'assets/cinematic/seq-blackroom/f03.jpg',
        'assets/cinematic/seq-blackroom/f04.jpg',
        'assets/cinematic/seq-blackroom/f05.jpg',
        'assets/cinematic/seq-blackroom/f06.jpg',
        'assets/cinematic/seq-blackroom/f07.jpg',
        'assets/cinematic/seq-blackroom/f08.jpg',
      ],
      still: 'ball',
      fps: 6,
    },
  };

  function paintFallback(canvas, kind) {
    const w = (canvas.width = 1280);
    const h = (canvas.height = 720);
    const g = canvas.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    if (kind === 'street') {
      const sky = g.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#070b1c');
      sky.addColorStop(0.45, '#1a1830');
      sky.addColorStop(0.72, '#3a2238');
      sky.addColorStop(1, '#0a0a10');
      g.fillStyle = sky;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 28; i++) {
        const x = ((i * 97) % w) - 40;
        const bw = 40 + (i % 5) * 18;
        const bh = 120 + (i % 7) * 40;
        g.fillStyle = i % 3 ? '#12141f' : '#181a28';
        g.fillRect(x, h * 0.42 - bh, bw, bh);
        g.fillStyle = 'rgba(255,80,160,' + (0.15 + (i % 4) * 0.08) + ')';
        g.fillRect(x + 6, h * 0.42 - bh + 20, 8, bh * 0.35);
        g.fillStyle = 'rgba(0,220,255,' + (0.12 + (i % 3) * 0.07) + ')';
        g.fillRect(x + bw - 16, h * 0.42 - bh + 40, 6, bh * 0.28);
      }
      g.fillStyle = 'rgba(20,22,32,0.95)';
      g.fillRect(0, h * 0.72, w, h * 0.28);
      for (let i = 0; i < 40; i++) {
        const x = (i * 53) % w;
        const col = i % 2 ? 'rgba(0,240,255,0.18)' : 'rgba(255,45,120,0.16)';
        g.fillStyle = col;
        g.fillRect(x, h * 0.74 + (i % 5) * 8, 80, 3);
      }
    } else if (kind === 'face' || kind === 'room') {
      g.fillStyle = '#050508';
      g.fillRect(0, 0, w, h);
      const glow = g.createRadialGradient(w * 0.62, h * 0.42, 20, w * 0.62, h * 0.42, 280);
      glow.addColorStop(0, 'rgba(255,180,120,0.35)');
      glow.addColorStop(0.45, 'rgba(100,140,200,0.12)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = glow;
      g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(0,240,255,0.35)';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(w * 0.28, h * 0.55, 90, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = '#0a0a0e';
      g.beginPath();
      g.arc(w * 0.28, h * 0.55, 86, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(0,240,255,0.5)';
      g.fillRect(w * 0.28 - 4, h * 0.55 - 70, 8, 12);
    } else {
      g.fillStyle = '#000';
      g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 4) {
        g.fillStyle = 'rgba(0,240,255,' + (0.015 + (y % 12) * 0.001) + ')';
        g.fillRect(0, y, w, 1);
      }
      const rg = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, 160);
      rg.addColorStop(0, '#1a1a22');
      rg.addColorStop(0.7, '#050507');
      rg.addColorStop(1, '#000');
      g.fillStyle = rg;
      g.beginPath();
      g.arc(w / 2, h / 2, 150, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(0,240,255,0.75)';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(w / 2, h / 2, 165, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(0,240,255,0.35)';
      g.beginPath();
      g.arc(w / 2, h / 2, 185, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, h - 120, w, 120);
  }

  function ensureHost() {
    let el = document.getElementById('matching');
    if (!el) {
      el = document.createElement('div');
      el.id = 'matching';
      el.className = 'overlay hidden';
      document.body.appendChild(el);
    }
    return el;
  }

  function loadImage(src) {
    return new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = src;
    });
  }

  /**
   * @param {object} opts
   * @param {string} [opts.still] room|street|ball|face
   * @param {string} [opts.sequence] SEQUENCES key（優先於 still）
   * @param {string} [opts.title]
   * @param {string[]} [opts.lines]
   * @param {number} [opts.ms] 預設 1600；有序列時至少蓋住幀播放
   * @param {function} done
   */
  function play(opts, done) {
    opts = opts || {};
    const host = ensureHost();
    const seqKey = opts.sequence && SEQUENCES[opts.sequence] ? opts.sequence : null;
    const seq = seqKey ? SEQUENCES[seqKey] : null;
    const stillKey = opts.still && STILLS[opts.still] ? opts.still : seq && seq.still ? seq.still : 'ball';
    const meta = STILLS[stillKey];
    const fps = (seq && seq.fps) || 6;
    const frameMs = Math.round(1000 / fps);
    const seqMs = seq ? seq.frames.length * frameMs : 0;
    const ms = Math.max(opts.ms != null ? opts.ms : 1600, seqMs || 0);
    let finished = false;
    let seqTimer = null;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (seqTimer) clearInterval(seqTimer);
      host.classList.add('hidden');
      host.innerHTML = '';
      host.onclick = null;
      if (typeof done === 'function') done();
    };

    host.classList.remove('hidden');
    host.innerHTML =
      '<div class="cine">' +
      '<canvas class="cine-canvas" aria-hidden="true"></canvas>' +
      '<img class="cine-img hidden" alt="" />' +
      '<div class="cine-vignette"></div>' +
      '<div class="cine-copy">' +
      (opts.title ? '<b>' + String(opts.title) + '</b>' : '') +
      (opts.lines || []).map((l) => '<span>' + String(l) + '</span>').join('') +
      '<small>點擊跳過・即將進入戰鬥</small>' +
      '</div></div>';

    const canvas = host.querySelector('.cine-canvas');
    const img = host.querySelector('.cine-img');
    paintFallback(canvas, meta.fallback);

    let loaded = false;
    const showImg = (el) => {
      if (!el) return;
      img.src = el.src;
      img.classList.remove('hidden');
      canvas.classList.add('hidden');
      loaded = true;
    };

    if (seq) {
      Promise.all(seq.frames.map(loadImage)).then((frames) => {
        const ok = frames.filter(Boolean);
        if (!ok.length || finished) {
          // 退回單張 still
          img.onload = () => showImg(img);
          img.onerror = () => {
            img.classList.add('hidden');
            canvas.classList.remove('hidden');
          };
          img.src = meta.src;
          return;
        }
        let i = 0;
        showImg(ok[0]);
        seqTimer = setInterval(() => {
          if (finished) return;
          i = Math.min(i + 1, ok.length - 1);
          showImg(ok[i]);
          if (i >= ok.length - 1 && seqTimer) {
            clearInterval(seqTimer);
            seqTimer = null;
          }
        }, frameMs);
      });
    } else {
      img.onload = () => showImg(img);
      img.onerror = () => {
        img.classList.add('hidden');
        canvas.classList.remove('hidden');
      };
      img.src = meta.src;
    }

    host.onclick = finish;
    setTimeout(() => {
      const root = host.querySelector('.cine');
      if (root) root.classList.add('cine-out');
    }, Math.max(200, ms - 280));
    setTimeout(finish, ms);
    return { skip: finish, get loaded() { return loaded; } };
  }

  /** 章節出擊：黑球房預渲染序列 → 即時戰鬥 */
  function chapterStart(ch, done) {
    const area = (ch && ch.area) || '旺角街區';
    const title = ch && ch.title ? ch.title : '任務開始';
    return play(
      {
        sequence: 'blackroom',
        still: 'street',
        title: title,
        lines: ['目標區域：' + area, '裝備確認完畢', '戰鬥不會暫停・死亡即永久死亡'],
        ms: 1600,
      },
      done
    );
  }

  /** 黑球簡報尾／出擊前 */
  function briefingOut(done) {
    return play(
      {
        sequence: 'blackroom',
        still: 'ball',
        title: 'ズズズ…',
        lines: ['黑球轉送序列', '讀取獵人資料'],
        ms: 1400,
      },
      done
    );
  }

  GZ.Cinematic = { play, chapterStart, briefingOut, STILLS, SEQUENCES };
})();
