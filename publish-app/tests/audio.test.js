const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const audio = fs.readFileSync(path.join(__dirname, '..', 'client/input/audio.js'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, '..', 'client/main.js'), 'utf8');
const battle = fs.readFileSync(path.join(__dirname, '..', 'client/gameplay/battleEngine.js'), 'utf8');

test('音效匯流排：amb／sfx／ui＋壓縮器＋閃避環境', () => {
  assert.ok(audio.includes('busAmb') && audio.includes('busSfx') && audio.includes('busUi'), '三分軌');
  assert.ok(audio.includes('createDynamicsCompressor'), 'DynamicsCompressor');
  assert.ok(audio.includes('duckAmb'), 'SFX 觸發時 duck 環境');
  assert.ok(!/ACE-Step|ace-step|ACE Step/.test(audio), '唔假扮成 ACE-Step');
});

test('黑球語音床＋旺角夜雨交通層', () => {
  assert.ok(audio.includes('voice') && audio.includes('formant'), '黑球語音床／formant');
  assert.ok(audio.includes('pinkBuf') && audio.includes('brownBuf'), '粉紅／棕噪聲床');
  assert.ok(audio.includes('traffic') && audio.includes('trafficPass'), '交通床＋過車');
  assert.ok(audio.includes('wetRoad'), '濕地輪胎層');
  assert.ok(audio.includes('rainHi') && audio.includes('rainMid'), '雨分層');
});

test('擊中層＋雷＋瞬移閃', () => {
  assert.ok(audio.includes('hitLayer') && audio.includes('metallicRing'), '擊中分層');
  assert.ok(audio.includes('function thunder'), '雷聲');
  assert.ok(audio.includes('teleportFlash'), '瞬移閃 API');
  assert.ok(audio.includes("teleport:") && audio.includes('teleportIn:'), 'teleport 別名');
});

test('出擊／入戰接瞬移音', () => {
  assert.ok(main.includes("play('teleportFlash'") || main.includes('play("teleportFlash"'), 'teleportSequence 用 teleportFlash');
  assert.ok(battle.includes("sound('teleportIn'") || battle.includes('sound("teleportIn"'), '入戰 teleportIn 有聲');
});
