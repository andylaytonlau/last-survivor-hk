const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const mapFx = fs.readFileSync(path.join(__dirname, '..', 'client/assets/mapFx.js'), 'utf8');
const main = fs.readFileSync(path.join(__dirname, '..', 'client/main.js'), 'utf8');
const baseline = fs.readFileSync(path.join(__dirname, '..', 'tools/perf_baseline.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));

test('PERF_GATE.ciCaps 三檔遞增且可解析', () => {
  const block = mapFx.match(/ciCaps:\s*\{([\s\S]*?)\n\s*\},/);
  assert.ok(block, 'ciCaps block');
  ['low', 'med', 'high'].forEach((t) => {
    assert.ok(block[1].includes(t + ':'), 'ciCaps.' + t);
  });
  const calls = [...block[1].matchAll(/calls:\s*(\d+)/g)].map((m) => +m[1]);
  const tris = [...block[1].matchAll(/tris:\s*(\d+)/g)].map((m) => +m[1]);
  assert.strictEqual(calls.length, 3);
  assert.ok(calls[0] < calls[1] && calls[1] < calls[2], 'calls caps 遞增');
  assert.ok(tris[0] < tris[1] && tris[1] < tris[2], 'tris caps 遞增');
});

test('?bench=1 自動訪客出擊並寫 __GZ_PERF_BENCH__', () => {
  assert.ok(main.includes("queryFlag('bench')") || main.includes('bench'));
  assert.ok(main.includes('__GZ_PERF_BENCH__'));
  assert.ok(main.includes('state.bench'));
  assert.ok(main.includes('state.bench ? 4242'));
});

test('npm run perf:baseline 已掛', () => {
  assert.ok(pkg.scripts && pkg.scripts['perf:baseline']);
  assert.ok(baseline.includes('__GZ_PERF_BENCH__'));
  assert.ok(baseline.includes('ci-soft-baseline'));
  assert.ok(baseline.includes('remote-debugging-port'));
});
