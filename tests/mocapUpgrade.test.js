const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

function readGlbAnims(file) {
  const buf = fs.readFileSync(file);
  assert.strictEqual(buf.toString('ascii', 0, 4), 'glTF');
  const jsonLen = buf.readUInt32LE(12);
  const js = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  const out = {};
  for (const a of js.animations || []) {
    let tmax = 0;
    for (const s of a.samplers || []) {
      const mx = (js.accessors[s.input].max || [0])[0];
      if (mx > tmax) tmax = mx;
    }
    out[a.name] = { dur: tmax, channels: (a.channels || []).length };
  }
  return out;
}

const MODELS = path.join(__dirname, '..', 'client', 'assets', 'models');
const FILES = ['CHR_gantz_player_v11.glb', 'CHR_hard_suit_v08.glb'];

// mocap-upgrade targets (seconds): Sprint run, snappy dodge/melee, breathing aim
const EXPECT = {
  Idle: { min: 1.5, max: 2.5 },
  Run: { min: 0.4, max: 0.75 }, // Sprint_Loop retarget (~0.55)
  Jump: { min: 0.9, max: 1.3 }, // air+land ~1.05
  Dodge: { min: 0.35, max: 0.6 }, // cropped roll ~0.45–0.5
  Melee: { min: 0.45, max: 0.75 }, // cropped sword ~0.58–0.63
  Hit: { min: 0.2, max: 0.4 },
  Aim: { min: 0.15, max: 0.35 }, // breathing pistol hold
  Walk: { min: 0.8, max: 1.2 }, // backpedal loco
  Knockdown: { min: 0.5, max: 1.0 },
};

for (const file of FILES) {
  test('mocap-upgrade：' + file + ' clips 節奏對齊 Gantz:O', () => {
    const p = path.join(MODELS, file);
    assert.ok(fs.existsSync(p), 'missing ' + p);
    const size = fs.statSync(p).size;
    assert.ok(size <= 1.5 * 1024 * 1024, file + ' over 1.5MB: ' + size);
    const anims = readGlbAnims(p);
    for (const name of Object.keys(EXPECT)) {
      assert.ok(anims[name], file + ' missing clip ' + name);
      assert.ok(anims[name].channels >= 19, name + ' channels ' + anims[name].channels);
      const { min, max } = EXPECT[name];
      assert.ok(anims[name].dur >= min && anims[name].dur <= max, `${file} ${name} dur ${anims[name].dur} not in [${min},${max}]`);
    }
  });
}

test('mocap-upgrade：renderer3d driveHunterAnim 對齊新 clip（源碼守門）', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'client', 'assets', 'renderer3d.js'), 'utf8');
  assert.match(src, /0\.62/); // jump air end
  assert.match(src, /meleeDur/);
  assert.match(src, /dodgeClip/);
  assert.match(src, /actWalk/);
  assert.match(src, /actDown/);
  assert.match(src, /aimK, 1\.25/);
});
