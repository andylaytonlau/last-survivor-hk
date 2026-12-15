const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const story = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'client/data/story.json'), 'utf8'));
const mapFx = fs.readFileSync(path.join(__dirname, '..', 'client/assets/mapFx.js'), 'utf8');
const renderer = fs.readFileSync(path.join(__dirname, '..', 'client/assets/renderer3d.js'), 'utf8');
const audio = fs.readFileSync(path.join(__dirname, '..', 'client/input/audio.js'), 'utf8');

test('第 1–5 章各有可切換視覺鉤 vfx', () => {
  const expect = { ch1: 'storm', ch2: 'haze', ch3: 'chase', ch4: 'countdown', ch5: 'siege' };
  story.chapters.forEach((c) => {
    assert.strictEqual(c.vfx, expect[c.id], c.id + ' 應有 vfx=' + expect[c.id]);
  });
  ['storm', 'haze', 'chase', 'countdown', 'siege'].forEach((h) => {
    assert.ok(mapFx.includes("vfx === '" + h + "'") || mapFx.includes('"' + h + '"'), 'mapFx 應處理 ' + h);
  });
  assert.ok(mapFx.includes('resolveVfx'), '支援 ?vfx= 強制切換');
});

test('三檔畫質有燈數上限與陰影策略欄位', () => {
  ['pointCap', 'ballLight', 'charRim', 'shadowType'].forEach((k) => {
    assert.ok(mapFx.includes(k + ':'), 'TIERS 應有 ' + k);
  });
  assert.ok(mapFx.includes("shadowType: 'none'") || mapFx.includes('shadowType: "none"'));
  assert.ok(mapFx.includes("shadowType: 'basic'") || mapFx.includes('shadowType: "basic"'));
  assert.ok(mapFx.includes("shadowType: 'soft'") || mapFx.includes('shadowType: "soft"'));
  assert.ok(renderer.includes('BasicShadowMap'), 'med 用 BasicShadowMap');
  assert.ok(renderer.includes('tier.charRim'), '低檔可關角色 rim');
  assert.ok(renderer.includes('castShadow = false'), '點燈永不投影');
});

test('背景真實化：遠景城市／程序天空／地面延伸／haze 隨三檔', () => {
  ['farCity', 'skySegW', 'apron', 'haze', 'stars'].forEach((k) => {
    assert.ok(mapFx.includes(k + ':'), 'TIERS 應有背景預算 ' + k);
  });
  assert.ok(mapFx.includes('bakeApron'), '濕地延伸烘焙');
  assert.ok(mapFx.includes('perimeterPoint'), '遠景沿地圖外圍佈局');
  assert.ok(mapFx.includes('uNeonA') && mapFx.includes('uSodium'), '天空有霓虹／鈉黃光害');
  assert.ok(mapFx.includes('天際線') || mapFx.includes('silH'), '天空有天際線剪影');
  assert.ok(mapFx.includes('farCity') && mapFx.includes('InstancedMesh'), '遠景 InstancedMesh');
  assert.ok(renderer.includes('0.0088'), '基礎霧密度略降以露出遠景');
  assert.ok(renderer.includes('0.1, 480') || renderer.includes('0.1,480'), '相機 far 拉遠');
});

test('FPS overlay 可由 ?fps=1／?perf=1 開啟', () => {
  assert.ok(renderer.includes('gz-perf'));
  assert.ok(renderer.includes('tickPerfOverlay'));
  assert.ok(renderer.includes('wantPerf'));
  assert.ok(renderer.includes("get('fps')") || renderer.includes('fps=1'));
});

test('三檔畫質預算與幀率守門常數對齊', () => {
  const parseTier = (name) => {
    const re = new RegExp(name + ':\\s*\\{([^}]+)\\}');
    const m = mapFx.match(re);
    assert.ok(m, 'TIERS.' + name);
    const body = m[1];
    const num = (k) => {
      const mm = body.match(new RegExp(k + ':\\s*([0-9.]+)'));
      assert.ok(mm, name + '.' + k);
      return +mm[1];
    };
    const str = (k) => {
      const mm = body.match(new RegExp(k + ":\\s*'([^']+)'"));
      assert.ok(mm, name + '.' + k);
      return mm[1];
    };
    return {
      pr: num('pr'),
      shadow: num('shadow'),
      shadowType: str('shadowType'),
      pointCap: num('pointCap'),
      ballLight: num('ballLight'),
      charRim: num('charRim'),
      lights: num('lights'),
    };
  };
  const low = parseTier('low');
  const med = parseTier('med');
  const high = parseTier('high');
  assert.strictEqual(low.pr, 1);
  assert.strictEqual(low.shadow, 0);
  assert.strictEqual(low.shadowType, 'none');
  assert.strictEqual(low.pointCap, 4);
  assert.strictEqual(low.ballLight, 0);
  assert.strictEqual(low.charRim, 0);
  assert.strictEqual(med.pr, 1.25);
  assert.strictEqual(med.shadow, 1024);
  assert.strictEqual(med.shadowType, 'basic');
  assert.strictEqual(med.pointCap, 6);
  assert.strictEqual(high.pr, 1.5);
  assert.strictEqual(high.shadow, 2048);
  assert.strictEqual(high.shadowType, 'soft');
  assert.strictEqual(high.pointCap, 7);
  assert.ok(low.pointCap < med.pointCap && med.pointCap < high.pointCap);
  assert.ok(low.lights <= med.lights && med.lights <= high.lights);
});

test('自動降檔守門：PERF_GATE＋softApply＋overlay gate', () => {
  assert.ok(mapFx.includes('PERF_GATE'));
  assert.ok(mapFx.includes('softApplyQuality'));
  assert.ok(mapFx.includes('wantAutoGate'));
  assert.ok(mapFx.includes('nextLowerTier'));
  assert.ok(mapFx.includes('sustain: 50') && mapFx.includes('seek: 60'), 'high 目標約 60');
  assert.ok(mapFx.includes('sustain: 24') && mapFx.includes('seek: 30'), 'low 可玩約 30');
  assert.ok(renderer.includes('tickPerfGate'));
  assert.ok(renderer.includes('perfSnapshot'));
  assert.ok(renderer.includes('gate '));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'tools/perf_baseline.js')), 'CI 基準腳本');
});

test('環境音混音：主音量、分層雨、黑球低通', () => {
  assert.ok(audio.includes('0.26') || audio.includes('MASTER_GAIN = 0.26'), '主音量約 0.26');
  assert.ok(audio.includes('rainHi') && audio.includes('rainMid'), '夜雨分高／中層');
  assert.ok(audio.includes('humLp') || audio.includes("humLp.type = 'lowpass'"), '黑球嗡鳴有低通');
  assert.ok(audio.includes('DynamicsCompressor') || audio.includes('createDynamicsCompressor'), '主鏈壓縮器');
});
