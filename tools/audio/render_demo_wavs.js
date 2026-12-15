#!/usr/bin/env node
/**
 * Offline demo renders approximating the WebAudio layered beds/SFX.
 * Not ACE-Step — documents the procedural stack for review / X posts.
 */
const fs = require('fs');
const path = require('path');

const SR = 44100;
const outDir = process.argv[2] || path.join(__dirname, '../../media-audio-demo');

function clamp(x) {
  return Math.max(-1, Math.min(1, x));
}

function writeWav(file, samples) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = clamp(samples[i]);
    buf.writeInt16LE((v * 32767) | 0, 44 + i * 2);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
}

function env(i, n, a, r) {
  const at = Math.floor(a * SR);
  const rt = Math.floor(r * SR);
  if (i < at) return (i + 1) / (at + 1);
  if (i > n - rt) return Math.max(0, (n - i) / (rt + 1));
  return 1;
}

function pinkNoise(n) {
  const out = new Float64Array(n);
  let b0 = 0,
    b1 = 0,
    b2 = 0,
    b3 = 0,
    b4 = 0,
    b5 = 0,
    b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const p = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
    out[i] = p * 0.11;
  }
  return out;
}

function brownNoise(n) {
  const out = new Float64Array(n);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + w * 0.02) * 0.996;
    out[i] = clamp(last * 3.5);
  }
  return out;
}

function biquadBP(input, freq, q) {
  const out = new Float64Array(input.length);
  const w0 = (2 * Math.PI * freq) / SR;
  const alpha = Math.sin(w0) / (2 * q);
  const b0 = alpha;
  const b1 = 0;
  const b2 = -alpha;
  const a0 = 1 + alpha;
  const a1 = -2 * Math.cos(w0);
  const a2 = 1 - alpha;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = (b0 / a0) * x0 + (b1 / a0) * x1 + (b2 / a0) * x2 - (a1 / a0) * y1 - (a2 / a0) * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

function biquadLP(input, freq) {
  const out = new Float64Array(input.length);
  const w0 = (2 * Math.PI * freq) / SR;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * 0.707);
  const b0 = (1 - cos) / 2;
  const b1 = 1 - cos;
  const b2 = (1 - cos) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = (b0 / a0) * x0 + (b1 / a0) * x1 + (b2 / a0) * x2 - (a1 / a0) * y1 - (a2 / a0) * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

function renderBallBed(sec) {
  const n = Math.floor(SR * sec);
  const out = new Float64Array(n);
  const pink = pinkNoise(n);
  const f1 = biquadBP(pink, 420, 3.2);
  const f2 = biquadBP(pink, 980, 4.5);
  const f3 = biquadBP(pink, 1680, 3.8);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let s = 0;
    s += 0.42 * Math.sin(2 * Math.PI * 48 * t + 0.3 * Math.sin(0.11 * 2 * Math.PI * t));
    s += 0.28 * Math.sin(2 * Math.PI * 72.5 * t);
    s += 0.22 * Math.sin(2 * Math.PI * 96.8 * t);
    s += 0.1 * Math.sin(2 * Math.PI * 145 * t);
    const am = 0.7 + 0.3 * Math.sin(2 * Math.PI * 0.2 * t);
    s = s * 0.22 + (f1[i] * 0.22 + f2[i] * 0.14 + f3[i] * 0.08) * am;
    out[i] = s * env(i, n, 0.4, 0.6) * 0.85;
  }
  return out;
}

function renderRainTraffic(sec) {
  const n = Math.floor(SR * sec);
  const pink = pinkNoise(n);
  const brown = brownNoise(n);
  const rainHi = biquadBP(pink, 2800, 0.45);
  const rainMid = biquadBP(pink, 1100, 0.55);
  const traffic = biquadLP(brown, 160);
  const wet = biquadBP(pink, 520, 0.8);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let s = rainHi[i] * 0.045 + rainMid[i] * 0.07 + traffic[i] * 0.09 + wet[i] * 0.035;
    // 過車
    if (t > 2.2 && t < 3.6) {
      const u = (t - 2.2) / 1.4;
      const f = 280 * Math.pow(900 / 280, Math.min(1, u * 1.2)) * Math.pow(220 / 900, Math.max(0, u - 0.4));
      const whoosh = Math.sin(2 * Math.PI * f * 0.002) * pink[i] * 0.12 * Math.sin(Math.PI * u);
      s += whoosh;
    }
    if (t > 4.1 && t < 4.35) s += 0.04 * Math.sin(2 * Math.PI * 440 * t) * env(i - Math.floor(4.1 * SR), Math.floor(0.25 * SR), 0.02, 0.12);
    out[i] = s * env(i, n, 0.3, 0.5) * 1.6;
  }
  return out;
}

function renderHit() {
  const n = Math.floor(SR * 0.35);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const click = (Math.random() * 2 - 1) * Math.exp(-t * 80) * 0.35;
    const body = Math.sin(2 * Math.PI * (320 - t * 1800) * t) * Math.exp(-t * 28) * 0.28;
    const sub = Math.sin(2 * Math.PI * (110 - t * 500) * t) * Math.exp(-t * 18) * 0.2;
    const metal = Math.sin(2 * Math.PI * 980 * t) * Math.exp(-t * 22) * 0.1 + Math.sin(2 * Math.PI * 990 * t) * Math.exp(-t * 24) * 0.05;
    out[i] = click + body + sub + metal;
  }
  return out;
}

function renderThunder() {
  const n = Math.floor(SR * 2.4);
  const pink = pinkNoise(n);
  const brown = brownNoise(n);
  const crack = biquadBP(pink, 1100, 0.9);
  const roll = biquadLP(brown, 220);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const crackE = t < 0.12 ? Math.exp(-t * 40) : 0;
    const rollE = t > 0.05 ? Math.exp(-(t - 0.05) * 1.1) : 0;
    const sub = Math.sin(2 * Math.PI * (52 - t * 12) * t) * Math.exp(-t * 0.9) * 0.35;
    out[i] = crack[i] * 0.35 * crackE + roll[i] * 0.55 * rollE + sub + (t < 0.08 ? (Math.random() * 2 - 1) * 0.25 * Math.exp(-t * 60) : 0);
  }
  return out;
}

function renderTeleport() {
  const n = Math.floor(SR * 0.95);
  const pink = pinkNoise(n);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const whoosh = pink[i] * (0.05 + 0.25 * Math.min(1, t / 0.35)) * Math.exp(-Math.max(0, t - 0.35) * 6);
    const rise = Math.sin(2 * Math.PI * (90 + t * 1800) * t) * 0.12 * Math.exp(-Math.max(0, t - 0.3) * 8);
    const flash = t > 0.28 && t < 0.4 ? (Math.random() * 2 - 1) * 0.4 * Math.exp(-(t - 0.28) * 50) : 0;
    const metal = t > 0.28 ? Math.sin(2 * Math.PI * 1600 * t) * Math.exp(-(t - 0.28) * 18) * 0.12 : 0;
    const sub = t > 0.3 ? Math.sin(2 * Math.PI * (70 - (t - 0.3) * 80) * t) * Math.exp(-(t - 0.3) * 6) * 0.3 : 0;
    out[i] = whoosh + rise + flash + metal + sub;
  }
  return out;
}

function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const files = {
    'audio-ball-voicebed.wav': renderBallBed(4),
    'audio-mk-rain-traffic.wav': renderRainTraffic(6),
    'audio-hit-layers.wav': renderHit(),
    'audio-thunder.wav': renderThunder(),
    'audio-teleport-flash.wav': renderTeleport(),
  };
  Object.entries(files).forEach(([name, samples]) => {
    const fp = path.join(outDir, name);
    writeWav(fp, samples);
    console.log('wrote', fp, samples.length);
  });
  fs.writeFileSync(
    path.join(outDir, 'audio-readme.md'),
    [
      '# Audio ACE layers (WebAudio procedural demos)',
      '',
      'Environment had no ACE-Step 1.5; these WAVs approximate the in-game WebAudio stack:',
      '- `audio-ball-voicebed.wav` — black-ball hum + formant voice bed',
      '- `audio-mk-rain-traffic.wav` — Mong Kok night rain + traffic pass',
      '- `audio-hit-layers.wav` — hit transient / body / metal',
      '- `audio-thunder.wav` — crack + roll + sub',
      '- `audio-teleport-flash.wav` — whoosh + flash + land',
      '',
      'Source: `client/input/audio.js` (busAmb/busSfx/busUi + DynamicsCompressor + duckAmb).',
      '',
    ].join('\n')
  );
}

main();
