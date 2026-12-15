(function () {
  const GZ = (window.GZ = window.GZ || {});
  let ctx = null;
  let master = null;
  let busAmb = null;
  let busSfx = null;
  let busUi = null;
  let compressor = null;
  let muted = false;
  let whiteBuf = null;
  let pinkBuf = null;
  let brownBuf = null;
  let duckUntil = 0;
  const MASTER_GAIN = 0.26;

  function unlock() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();

    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_GAIN;

    compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 12;
    compressor.ratio.value = 3.2;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.22;

    busAmb = ctx.createGain();
    busSfx = ctx.createGain();
    busUi = ctx.createGain();
    busAmb.gain.value = 1;
    busSfx.gain.value = 1;
    busUi.gain.value = 1;

    busAmb.connect(compressor);
    busSfx.connect(compressor);
    busUi.connect(compressor);
    compressor.connect(master);
    master.connect(ctx.destination);

    whiteBuf = makeNoise(1, (i, n) => Math.random() * 2 - 1);
    pinkBuf = makePink(1);
    brownBuf = makeBrown(1);
  }

  function makeNoise(sec, fn) {
    const n = Math.max(1, Math.floor(ctx.sampleRate * sec));
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = fn(i, n);
    return buf;
  }

  function makePink(sec) {
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0;
    return makeNoise(sec, () => {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      const p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
      b6 = w * 0.115926;
      return p * 0.11;
    });
  }

  function makeBrown(sec) {
    let last = 0;
    return makeNoise(sec, () => {
      const w = Math.random() * 2 - 1;
      last = (last + w * 0.02) * 0.996;
      return Math.max(-1, Math.min(1, last * 3.5));
    });
  }

  function duckAmb(amount, hold) {
    if (!busAmb || muted) return;
    const t = ctx.currentTime;
    const a = Math.max(0.15, Math.min(0.85, amount || 0.45));
    const h = hold || 0.12;
    duckUntil = Math.max(duckUntil, t + h + 0.18);
    busAmb.gain.cancelScheduledValues(t);
    busAmb.gain.setTargetAtTime(1 - a, t, 0.02);
    busAmb.gain.setTargetAtTime(1, t + h, 0.18);
  }

  function envGain(g, t0, attack, peak, dur, release) {
    const a = Math.max(0.004, attack || 0.02);
    const r = Math.max(0.02, release || dur * 0.55);
    const p = Math.max(0.001, peak);
    g.gain.setValueAtTime(0.0008, t0);
    g.gain.exponentialRampToValueAtTime(p, t0 + a);
    const hold = Math.max(a + 0.01, dur - r);
    g.gain.setValueAtTime(p, t0 + hold);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
  }

  function tone(type, f0, f1, dur, vol, delay, bus) {
    const t0 = ctx.currentTime + (delay || 0);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    envGain(g, t0, 0.012, vol, dur, dur * 0.6);
    o.connect(g).connect(bus || busSfx);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
  }

  function noiseBurst(buf, dur, vol, filterType, f0, f1, delay, q, bus) {
    const t0 = ctx.currentTime + (delay || 0);
    const s = ctx.createBufferSource();
    s.buffer = buf || whiteBuf;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.Q.value = q == null ? 0.7 : q;
    f.frequency.setValueAtTime(f0, t0);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t0 + dur);
    const g = ctx.createGain();
    envGain(g, t0, 0.01, vol, dur, dur * 0.55);
    s.connect(f).connect(g).connect(bus || busSfx);
    s.start(t0);
    s.stop(t0 + dur + 0.03);
  }

  function noise(dur, vol, filterType, f0, f1, delay) {
    noiseBurst(pinkBuf || whiteBuf, dur, vol, filterType, f0, f1, delay, 0.8, busSfx);
  }

  function metallicRing(f0, dur, vol, delay) {
    const t0 = ctx.currentTime + (delay || 0);
    [0, 1.01, 1.997].forEach((mul, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f0 * mul, t0);
      o.frequency.exponentialRampToValueAtTime(Math.max(40, f0 * mul * 0.72), t0 + dur);
      const peak = vol * (i === 0 ? 1 : i === 1 ? 0.45 : 0.22);
      envGain(g, t0, 0.004, peak, dur, dur * 0.7);
      o.connect(g).connect(busSfx);
      o.start(t0);
      o.stop(t0 + dur + 0.02);
    });
  }

  function hitLayer(v, heavy) {
    const k = v == null ? 1 : v;
    duckAmb(heavy ? 0.55 : 0.35, heavy ? 0.16 : 0.09);
    // 瞬態層
    noiseBurst(whiteBuf, heavy ? 0.05 : 0.028, (heavy ? 0.38 : 0.28) * k, 'highpass', 4200, 1800, 0, 0.6);
    // 身體層
    tone('triangle', heavy ? 180 : 320, heavy ? 48 : 90, heavy ? 0.18 : 0.07, (heavy ? 0.34 : 0.22) * k);
    tone('sine', heavy ? 72 : 110, heavy ? 28 : 55, heavy ? 0.22 : 0.09, (heavy ? 0.4 : 0.18) * k, 0.01);
    // 金屬／橡膠回響層
    metallicRing(heavy ? 620 : 980, heavy ? 0.22 : 0.11, (heavy ? 0.12 : 0.1) * k, 0.008);
    if (heavy) noiseBurst(brownBuf, 0.2, 0.32 * k, 'lowpass', 900, 90, 0.02, 0.5);
  }

  const SND = {
    shot: (v) => {
      duckAmb(0.28, 0.06);
      noiseBurst(whiteBuf, 0.05, 0.34 * v, 'highpass', 3200, 900, 0, 0.7);
      noiseBurst(pinkBuf, 0.09, 0.22 * v, 'bandpass', 1400, 600, 0.01, 1.1);
      tone('square', 680, 110, 0.08, 0.12 * v);
    },
    shotFar: (v) => {
      noiseBurst(pinkBuf, 0.12, 0.16 * v, 'lowpass', 1200, 280, 0, 0.6);
      tone('sine', 260, 70, 0.12, 0.07 * v);
    },
    shotgun: (v) => {
      duckAmb(0.45, 0.12);
      noiseBurst(whiteBuf, 0.08, 0.42 * v, 'highpass', 2800, 500, 0, 0.5);
      noiseBurst(brownBuf, 0.28, 0.4 * v, 'lowpass', 1600, 120, 0.02, 0.5);
      tone('sawtooth', 180, 42, 0.22, 0.2 * v);
    },
    beam: (v) => {
      tone('sawtooth', 220, 980, 0.28, 0.14 * v);
      noiseBurst(pinkBuf, 0.28, 0.14 * v, 'bandpass', 700, 2600, 0, 1.4);
      metallicRing(1400, 0.2, 0.06 * v, 0.04);
    },
    swing: (v) => noiseBurst(pinkBuf, 0.16, 0.3 * v, 'bandpass', 450, 3400, 0, 0.9),
    hit: (v) => hitLayer(v, false),
    hitHeavy: (v) => hitLayer(v, true),
    hurt: (v) => {
      duckAmb(0.5, 0.14);
      tone('sawtooth', 140, 40, 0.24, 0.32 * v);
      noiseBurst(pinkBuf, 0.14, 0.24 * v, 'lowpass', 800, 120, 0, 0.6);
      tone('sine', 55, 28, 0.28, 0.22 * v, 0.02);
    },
    kill: (v) => {
      duckAmb(0.5, 0.18);
      tone('square', 560, 140, 0.2, 0.18 * v);
      tone('triangle', 420, 80, 0.28, 0.16 * v, 0.06);
      noiseBurst(pinkBuf, 0.32, 0.22 * v, 'lowpass', 1400, 90, 0.04, 0.55);
      metallicRing(880, 0.26, 0.08 * v, 0.05);
    },
    dodge: (v) => {
      noiseBurst(pinkBuf, 0.18, 0.26 * v, 'bandpass', 380, 4600, 0, 0.85);
      tone('sine', 900, 1600, 0.1, 0.08 * v);
    },
    nearMiss: (v) => {
      tone('sine', 1500, 2100, 0.2, 0.16 * v);
      tone('sine', 2300, 2800, 0.16, 0.1 * v, 0.04);
      noiseBurst(whiteBuf, 0.12, 0.08 * v, 'highpass', 5000, 2200, 0, 0.5);
    },
    boom: (v) => {
      duckAmb(0.6, 0.22);
      noiseBurst(brownBuf, 0.55, 0.48 * v, 'lowpass', 1100, 55, 0, 0.45);
      tone('sine', 95, 26, 0.5, 0.42 * v);
      noiseBurst(whiteBuf, 0.08, 0.2 * v, 'highpass', 2400, 600, 0, 0.5);
    },
    xgunLock: (v) => {
      duckAmb(0.22, 0.05);
      tone('square', 1480, 2360, 0.07, 0.09 * v);
      tone('sine', 820, 1640, 0.14, 0.07 * v, 0.03);
      noiseBurst(whiteBuf, 0.05, 0.07 * v, 'highpass', 5200, 1800, 0, 0.45);
    },
    xgunCancel: (v) => {
      tone('sine', 980, 210, 0.08, 0.07 * v);
      noiseBurst(whiteBuf, 0.03, 0.04 * v, 'highpass', 3000, 900, 0.01, 0.5);
    },
    xgunBoom: (v) => {
      duckAmb(0.55, 0.16);
      noiseBurst(whiteBuf, 0.045, 0.26 * v, 'highpass', 3400, 700, 0, 0.5);
      noiseBurst(brownBuf, 0.4, 0.4 * v, 'lowpass', 880, 48, 0.02, 0.45);
      tone('sine', 150, 34, 0.34, 0.32 * v);
      metallicRing(740, 0.16, 0.06 * v, 0.03);
    },
    skill: (v) => {
      tone('sawtooth', 280, 880, 0.16, 0.12 * v);
      metallicRing(1200, 0.14, 0.06 * v, 0.02);
    },
    vehicle: (v) => {
      tone('sawtooth', 62, 170, 0.55, 0.22 * v);
      noiseBurst(brownBuf, 0.45, 0.2 * v, 'lowpass', 420, 140, 0, 0.5);
    },
    levelup: (v) => [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f * 1.02, 0.14, 0.16 * v, i * 0.07, busUi)),
    shard: (v) => tone('sine', 1180, 1880, 0.07, 0.1 * v, 0, busUi),
    zone: (v) => (tone('sine', 210, 210, 0.2, 0.16 * v, 0, busUi), tone('sine', 210, 210, 0.2, 0.16 * v, 0.3, busUi)),
    zoneWarn: (v) => [0, 0.22, 0.44].forEach((d) => tone('square', 820, 820, 0.1, 0.1 * v, d, busUi)),
    telegraph: (v) => {
      tone('sawtooth', 80, 240, 0.65, 0.18 * v);
      noiseBurst(pinkBuf, 0.55, 0.12 * v, 'bandpass', 280, 1500, 0, 1.0);
    },
    slam: (v) => {
      duckAmb(0.55, 0.2);
      noiseBurst(brownBuf, 0.5, 0.55 * v, 'lowpass', 800, 45, 0, 0.4);
      tone('sine', 78, 24, 0.55, 0.48 * v);
      noiseBurst(whiteBuf, 0.06, 0.22 * v, 'highpass', 2000, 500, 0, 0.5);
    },
    spot: (v) => tone('square', 1260, 1680, 0.08, 0.1 * v, 0, busUi),
    heartbeat: (v) => {
      tone('sine', 58, 34, 0.15, 0.48 * v, 0, busUi);
      tone('sine', 52, 30, 0.17, 0.34 * v, 0.16, busUi);
    },
    // 任務倒數：短電子嘀（最後 10 秒較尖）；歸零一聲下墜
    countdown: (v) => {
      tone('square', 880, 620, 0.06, 0.14 * v, 0, busUi);
      tone('sine', 1760, 880, 0.04, 0.05 * v, 0, busUi);
    },
    countdownHot: (v) => {
      tone('square', 1480, 420, 0.09, 0.2 * v, 0, busUi);
      tone('sine', 2200, 880, 0.06, 0.07 * v, 0.015, busUi);
    },
    countdownEnd: (v) => {
      [0, 0.11, 0.22].forEach((d, i) => tone('square', 980 - i * 240, 160, 0.14, 0.18 * v, d, busUi));
      tone('sine', 90, 28, 0.5, 0.26 * v, 0.18, busUi);
    },
    // 瞬移閃：上升 whoosh + 裂閃 + 低沉落地
    teleport: (v) => teleportFlash(v),
    teleportIn: (v) => teleportFlash(v),
    teleportFlash: (v) => teleportFlash(v),
    // Y 槍捕捉：鎖定啁啾 → 環收縮嗡鳴 → 完成傳送／中斷
    captureLock: (v) => {
      tone('square', 980, 1460, 0.08, 0.12 * v, 0, busUi);
      tone('triangle', 620, 980, 0.1, 0.08 * v, 0.04, busUi);
      metallicRing(1500, 0.12, 0.05 * v, 0.02);
    },
    captureHum: (v) => {
      tone('sine', 180, 240, 0.28, 0.07 * v);
      tone('triangle', 420, 520, 0.22, 0.04 * v, 0.02);
      metallicRing(900, 0.16, 0.03 * v, 0);
    },
    captureBreak: (v) => {
      tone('sawtooth', 420, 90, 0.14, 0.1 * v);
      noiseBurst(pinkBuf, 0.12, 0.12 * v, 'bandpass', 500, 1800, 0, 0.8);
    },
    captureDone: (v) => {
      duckAmb(0.55, 0.24);
      tone('sawtooth', 120, 760, 0.32, 0.14 * v);
      noiseBurst(pinkBuf, 0.36, 0.22 * v, 'bandpass', 320, 3800, 0, 0.9);
      metallicRing(1280, 0.22, 0.1 * v, 0.08);
      tone('sine', 64, 28, 0.4, 0.28 * v, 0.18);
      noiseBurst(whiteBuf, 0.06, 0.28 * v, 'highpass', 4800, 1200, 0.22, 0.55);
    },
  };

  function teleportFlash(v) {
    const k = (v == null ? 1 : v) * 0.95;
    duckAmb(0.65, 0.28);
    // 上升 whoosh
    noiseBurst(pinkBuf, 0.42, 0.28 * k, 'bandpass', 280, 4200, 0, 0.9);
    tone('sawtooth', 90, 880, 0.38, 0.14 * k);
    // 裂閃
    noiseBurst(whiteBuf, 0.07, 0.4 * k, 'highpass', 5200, 1400, 0.28, 0.55);
    metallicRing(1600, 0.18, 0.12 * k, 0.28);
    // 落地 sub
    tone('sine', 70, 28, 0.45, 0.32 * k, 0.3);
    noiseBurst(brownBuf, 0.35, 0.22 * k, 'lowpass', 500, 60, 0.32, 0.45);
  }

  let amb = null;

  function loopNoise(buf, filterType, freq, q, bus) {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    f.Q.value = q || 0.7;
    const g = ctx.createGain();
    g.gain.value = 0;
    s.connect(f).connect(g).connect(bus || busAmb);
    s.start();
    return { gain: g, filter: f, src: s };
  }

  function buildAmbient() {
    // —— 黑球嗡鳴＋語音床（formant 噪聲，唔假扮 ACE）——
    const hum = ctx.createGain();
    hum.gain.value = 0;
    const humLp = ctx.createBiquadFilter();
    humLp.type = 'lowpass';
    humLp.frequency.value = 480;
    humLp.Q.value = 0.45;
    hum.connect(humLp).connect(busAmb);

    [48, 72.5, 96.8, 145].forEach((fr, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = fr;
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 0.11 + i * 0.07;
      lg.gain.value = 1.1 + i * 0.15;
      lfo.connect(lg).connect(o.detune);
      lfo.start();
      const og = ctx.createGain();
      og.gain.value = i === 0 ? 0.42 : i === 3 ? 0.1 : 0.28;
      o.connect(og).connect(hum);
      o.start();
    });

    // 語音床：三個 formant 帶通粉紅噪聲＋極慢 AM
    const voice = ctx.createGain();
    voice.gain.value = 0;
    const voiceMix = ctx.createGain();
    voiceMix.gain.value = 1;
    voice.connect(busAmb);
    [
      [420, 3.2, 0.22],
      [980, 4.5, 0.14],
      [1680, 3.8, 0.08],
    ].forEach(([freq, q, lvl], i) => {
      const layer = loopNoise(pinkBuf, 'bandpass', freq, q, voiceMix);
      layer.gain.gain.value = lvl;
      const am = ctx.createOscillator();
      const amg = ctx.createGain();
      am.frequency.value = 0.18 + i * 0.09;
      amg.gain.value = lvl * 0.45;
      // 把 AM 加喺 layer gain：用 constant + lfo
      const base = ctx.createConstantSource();
      base.offset.value = lvl;
      base.start();
      layer.gain.gain.value = 0;
      base.connect(layer.gain.gain);
      am.connect(amg).connect(layer.gain.gain);
      am.start();
    });
    voiceMix.connect(voice);

    // 旺角夜雨：高細雨＋中 splash
    const rainHi = loopNoise(pinkBuf, 'bandpass', 2800, 0.45);
    const rainMid = loopNoise(pinkBuf, 'bandpass', 1100, 0.55);
    // 交通床：遠車低鳴＋濕地輪胎
    const traffic = loopNoise(brownBuf, 'lowpass', 160, 0.5);
    const wetRoad = loopNoise(pinkBuf, 'bandpass', 520, 0.8);
    const rumble = loopNoise(brownBuf, 'lowpass', 110, 0.55);

    return {
      rainHi,
      rainMid,
      traffic,
      wetRoad,
      rumble,
      hum,
      voice,
      nextTick: 0,
      nextTraffic: 0,
      lastBeat: 0,
    };
  }

  function trafficPass(intensity) {
    const k = Math.max(0.15, intensity || 0.4);
    const t0 = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = pinkBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(280, t0);
    f.frequency.exponentialRampToValueAtTime(900, t0 + 0.55);
    f.frequency.exponentialRampToValueAtTime(220, t0 + 1.35);
    const g = ctx.createGain();
    envGain(g, t0, 0.12, 0.07 * k, 1.35, 0.55);
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) {
      p.pan.setValueAtTime(Math.random() > 0.5 ? -0.7 : 0.7, t0);
      p.pan.linearRampToValueAtTime(Math.random() > 0.5 ? 0.65 : -0.65, t0 + 1.3);
      s.connect(f).connect(g).connect(p).connect(busAmb);
    } else {
      s.connect(f).connect(g).connect(busAmb);
    }
    s.start(t0);
    s.stop(t0 + 1.4);
    // 偶發遠喇叭
    if (Math.random() < 0.28) {
      tone('sine', 420 + Math.random() * 80, 380, 0.18, 0.035 * k, 0.4 + Math.random() * 0.3, busAmb);
      tone('sine', 510 + Math.random() * 60, 460, 0.14, 0.025 * k, 0.55, busAmb);
    }
  }

  function ambient(a) {
    if (!ctx || muted || ctx.state !== 'running' || !a) return;
    if (!amb) amb = buildAmbient();
    const t = ctx.currentTime;
    const rain = a.rain || 0;
    const storm = a.storm || 0;
    const siege = a.siege || 0;
    const chase = a.chase || 0;
    const haze = a.haze || 0;
    const ball = a.ball || 0;
    const junction = a.junction || 0;

    amb.rainHi.gain.gain.setTargetAtTime(0.045 * rain * (0.7 + storm * 0.5), t, 0.55);
    amb.rainMid.gain.gain.setTargetAtTime(0.07 * rain * (0.55 + storm * 0.6 + haze * 0.2), t, 0.6);
    amb.traffic.gain.gain.setTargetAtTime(0.09 * (0.25 + junction * 0.55 + chase * 0.45) * (1 - storm * 0.15), t, 0.7);
    amb.wetRoad.gain.gain.setTargetAtTime(0.035 * (rain * 0.7 + junction * 0.4 + haze * 0.25), t, 0.65);
    amb.rumble.gain.gain.setTargetAtTime(0.1 * storm + 0.045 * siege + 0.03 * chase, t, 0.7);
    amb.hum.gain.setTargetAtTime(0.075 * Math.pow(ball, 1.55), t, 0.4);
    amb.voice.gain.setTargetAtTime(0.055 * Math.pow(ball, 1.35), t, 0.5);

    if (junction > 0.08 && t >= amb.nextTick) {
      amb.nextTick = t + 1.6 + Math.random() * 0.9;
      // 路口滴答／遠信號感
      tone('sine', 580, 460, 0.07, 0.028 * junction, 0, busAmb);
      tone('sine', 820, 680, 0.05, 0.016 * junction, 0.045, busAmb);
      if (rain > 0.2 && Math.random() < 0.4) {
        noiseBurst(pinkBuf, 0.06, 0.02 * rain, 'bandpass', 2400, 1600, 0.1 + Math.random() * 0.2, 1.2, busAmb);
      }
    }

    const trafficDrive = junction * 0.55 + chase * 0.7 + (1 - storm) * 0.15;
    if (trafficDrive > 0.12 && t >= amb.nextTraffic) {
      amb.nextTraffic = t + 2.8 + Math.random() * 4.5 - chase * 1.2;
      trafficPass(trafficDrive);
    }

    if (a.cc > 0.05) {
      if (a.ccBeat < amb.lastBeat) {
        const inside = !!a.ccInside;
        tone('sine', inside ? 128 : 96, 42, 0.32, (inside ? 0.22 : 0.12) * a.cc, 0, busAmb);
      }
    }
    amb.lastBeat = a.ccBeat || 0;
  }

  function thunder(v) {
    if (!ctx || muted || ctx.state !== 'running') return;
    const k = (v == null ? 1 : v) * 0.78;
    duckAmb(0.7, 0.45);
    // 裂閃
    noiseBurst(whiteBuf, 0.09, 0.32 * k, 'highpass', 3600, 900, 0, 0.55);
    noiseBurst(pinkBuf, 0.16, 0.28 * k, 'bandpass', 1100, 420, 0.04, 0.9);
    // 滾雷
    noiseBurst(brownBuf, 2.1, 0.42 * k, 'lowpass', 380, 42, 0.08, 0.4);
    tone('sine', 52, 20, 1.7, 0.34 * k, 0.06);
    // 遠回響
    noiseBurst(brownBuf, 1.4, 0.18 * k, 'lowpass', 220, 55, 0.55, 0.45);
  }

  GZ.Audio = {
    unlock,
    ambient,
    thunder,
    play(kind, vol) {
      if (!ctx || muted || !SND[kind] || ctx.state !== 'running') return;
      try {
        SND[kind](vol == null ? 1 : vol);
      } catch (e) {
        /* 音效失敗不影響戰鬥 */
      }
    },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : MASTER_GAIN;
      return muted;
    },
  };
})();
