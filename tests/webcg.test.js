const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const mapFx = fs.readFileSync(path.join(root, 'client/assets/mapFx.js'), 'utf8');
const renderer = fs.readFileSync(path.join(root, 'client/assets/renderer3d.js'), 'utf8');
const cinematic = fs.readFileSync(path.join(root, 'client/ui/cinematic.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'client/main.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'client/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'client/ui/styles.css'), 'utf8');

test('三檔有 neonBleed／wetBoost／dofApprox（高檔開重效果）', () => {
  ['neonBleed', 'wetBoost', 'dofApprox'].forEach((k) => {
    assert.ok(mapFx.includes(k + ':'), 'TIERS 應有 ' + k);
  });
  assert.ok(mapFx.includes('dofApprox: 1') || mapFx.includes('dofApprox:1'), 'high 開景深近似');
  assert.ok(mapFx.includes('dofApprox: 0') || mapFx.includes('dofApprox:0'), 'low／med 關景深近似');
  assert.ok(mapFx.includes('tier.neonBleed'), '天空 glow 乘 neonBleed');
  assert.ok(mapFx.includes('tier.wetBoost') || mapFx.includes('wetBoost ||'), '濕地 boost');
});

test('角色 runtime 材質：皮膚／橡膠／髮／ACES 夾 emissive', () => {
  assert.ok(renderer.includes('clampEmissive'), 'ACES 下夾 emissive');
  assert.ok(renderer.includes('microNormal'), 'runtime 微細節 normal');
  assert.ok(renderer.includes('userData._sss') || renderer.includes('_sss'), '皮膚假 SSS');
  assert.ok(renderer.includes('toneMappingExposure') && renderer.includes("'high'"), '高檔降曝光');
  assert.ok(renderer.includes('fillLight'), '臉部柔 fill');
  assert.ok(/envMapIntensity = battle \? 0\.2[0-9]/.test(renderer) || renderer.includes('envMapIntensity = battle ? 0.22'), '皮膚低 env');
});

test('過場骨架：cinematic.js 接入出擊序列', () => {
  assert.ok(index.includes('ui/cinematic.js'), 'index 載入 cinematic');
  assert.ok(cinematic.includes('GZ.Cinematic'), '匯出 Cinematic');
  assert.ok(cinematic.includes('chapterStart') && cinematic.includes('briefingOut'));
  assert.ok(cinematic.includes('點擊跳過') || cinematic.includes('skip'));
  assert.ok(cinematic.includes('SEQUENCES') && cinematic.includes('seq-blackroom'), '預渲染幀序列');
  assert.ok(main.includes("sequence: 'blackroom'") || main.includes('sequence: "blackroom"'), 'teleport 用黑球序列');
  assert.ok(main.includes('GZ.Cinematic'), 'teleportSequence 用靜幀');
  assert.ok(css.includes('.cine'), '過場樣式');
});

test('黑球房預渲染幀存在（或目錄已建）', () => {
  const seqDir = path.join(root, 'client/assets/cinematic/seq-blackroom');
  assert.ok(fs.existsSync(path.join(root, 'client/assets/cinematic')), 'cinematic 目錄');
  if (fs.existsSync(seqDir)) {
    const jpgs = fs.readdirSync(seqDir).filter((f) => /\.jpe?g$/i.test(f));
    assert.ok(jpgs.length >= 4, '至少 4 幀預渲染 JPEG');
  }
});

test('PMREM 角色環境有霓虹／鈉黃 bounce', () => {
  assert.ok(renderer.includes('0xff3d8a') || renderer.includes('ff3d8a'), '洋紅霓虹 panel');
  assert.ok(renderer.includes('0xff9a3c') || renderer.includes('ff9a3c'), '鈉黃 panel');
  assert.ok(renderer.includes('PMREMGenerator'));
});
