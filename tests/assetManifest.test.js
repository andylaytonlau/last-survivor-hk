const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { makeGlb } = require('./helpers/makeGlb');

const root = path.join(__dirname, '..');
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(root, 'client/data', p), 'utf8'));
const NAME_RE = /^(CHR|WPN|VEH|ALN|ENV|PRP)_[a-z0-9]+(?:_[a-z0-9]+)*_v\d{2}\.glb$/;

function loadManifest(extra) {
  const win = Object.assign({}, extra);
  const ctx = vm.createContext({ window: win, console, Math, Promise, Array, Object, String, URL, JSON, fetch: win.fetch, Image: function () {}, document: { baseURI: 'http://localhost/' } });
  vm.runInContext(fs.readFileSync(path.join(root, 'client/assets/assetManifest.js'), 'utf8'), ctx, { filename: 'assetManifest.js' });
  return { win, ctx, AM: win.GZ.AssetManifest };
}

test('glb 對照表：id 必須存在於 gears.json / aliens.json，檔名符合命名規則', () => {
  const { AM } = loadManifest();
  const gears = new Set(readJson('gears.json').map((g) => g.id));
  const aliens = readJson('aliens.json');
  const alienIds = new Set((aliens.types || aliens).map((a) => a.id));
  const files = new Set();
  Object.values(AM.glbEntries).forEach((e) => {
    const pool = e.kind === 'alien' ? alienIds : gears;
    assert.ok(pool.has(e.id), e.id + ' 不在資料表');
    assert.match(e.file, NAME_RE);
    assert.ok(e.file.startsWith({ character: 'CHR_', weapon: 'WPN_', vehicle: 'VEH_', alien: 'ALN_' }[e.kind]), e.file + ' 前綴與 kind 不符');
    assert.ok(!files.has(e.file), '檔名重複 ' + e.file);
    files.add(e.file);
  });
  ['gantz_suit', 'hard_suit', 'x_gun', 'x_shotgun', 'y_gun', 'gantz_sword', 'z_gun', 'gantz_bike', 'flying_bike', 'gantz_mech'].forEach((id) => assert.ok(AM.glbEntries[id], '缺少 ' + id));
});

test('findNode：hand.R 與 three 清理後的 handR 都找得到', () => {
  const { AM } = loadManifest();
  const mk = (name, children, ud) => ({ name, userData: ud || {}, traverse(fn) { fn(this); (children || []).forEach((c) => c.traverse(fn)); } });
  const tree = mk('Hips', [mk('handR', [], { name: 'hand.R' }), mk('socket_weapon')]);
  assert.strictEqual(AM.findNode(tree, 'hand.R').name, 'handR');
  assert.strictEqual(AM.findNode(tree, 'socket_weapon').name, 'socket_weapon');
  assert.strictEqual(AM.findNode(tree, 'back'), null);
});

test('沒有 GLTFLoader（或沒有檔案）時：狀態為 done，所有 id 回退佔位模型', async () => {
  const { AM } = loadManifest({ fetch: async () => ({ ok: false }) });
  assert.strictEqual(AM.glbState(), 'idle');
  await AM.loadGlbModels();
  assert.strictEqual(AM.glbState(), 'done');
  Object.keys(AM.glbEntries).forEach((id) => {
    assert.strictEqual(AM.hasGlb(id), false);
    assert.strictEqual(AM.glbInstance(id), null);
  });
});

test('載入伺服器列出的 glb：實例獨立材質、yaw +90°、idle 動畫與 hand.R 可用；其餘 id 仍回退', async () => {
  const THREE = await import('three');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const SkeletonUtils = await import('three/addons/utils/SkeletonUtils.js');
  const buf = makeGlb({ animation: true });
  class FileLoader extends GLTFLoader {
    async loadAsync(url) {
      assert.match(url, /assets\/models\/CHR_gantz_player_v11\.glb$/);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      return new Promise((res, rej) => this.parse(ab, '', res, rej));
    }
  }
  const fetch = async (u) => ({ ok: true, json: async () => ({ files: ['CHR_gantz_player_v11.glb', 'unknown_file.glb'] }), url: u });
  const { AM } = loadManifest({ THREE, fetch });
  AM.setAddons({ GLTFLoader: FileLoader, SkeletonUtils });
  await AM.loadGlbModels();
  assert.strictEqual(AM.hasGlb('gantz_suit'), true);
  assert.strictEqual(AM.hasGlb('hard_suit'), false);

  const a = AM.glbInstance('gantz_suit');
  const b = AM.glbInstance('gantz_suit');
  assert.ok(Math.abs(a.root.rotation.y - Math.PI / 2) < 1e-9);
  assert.strictEqual(AM.glbInstance('gantz_suit', { yaw: 0 }).root.rotation.y, 0);
  assert.notStrictEqual(a.materials[0], b.materials[0]);
  assert.strictEqual(a.animations.length, 1);
  assert.match(a.animations[0].name, /idle/i);
  assert.ok(AM.findNode(a.scene, 'hand.R'), '找不到 hand.R socket');
  assert.ok(AM.findNode(a.scene, 'Hips'));
  const size = new THREE.Box3().setFromObject(a.scene).getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.y - 1.75) < 1e-6);
});

test('GET /assets/models/index.json 列出 client/assets/models 內的 .glb', async () => {
  const { createApp } = require('../server/index');
  const { AuthManager } = require('../server/authManager');
  const dir = path.join(root, 'client/assets/models');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, 'ZZZ_test_v01.glb');
  fs.writeFileSync(tmp, makeGlb());
  const { server } = createApp({ auth: new AuthManager({ persist: false }), dev: true });
  await new Promise((r) => server.listen(0, r));
  try {
    const res = await fetch('http://localhost:' + server.address().port + '/assets/models/index.json');
    const j = await res.json();
    assert.ok(Array.isArray(j.files));
    assert.ok(j.files.includes('ZZZ_test_v01.glb'));
    assert.ok(!j.files.includes('README.md'));
    const g = await fetch('http://localhost:' + server.address().port + '/assets/models/ZZZ_test_v01.glb');
    assert.strictEqual(g.status, 200);
    const addons = await fetch('http://localhost:' + server.address().port + '/vendor/three-addons/loaders/GLTFLoader.js');
    assert.strictEqual(addons.status, 200);
  } finally {
    fs.rmSync(tmp, { force: true });
    server.close();
  }
});

