/**
 * 產生最小的 glTF 2.0 .glb（測試／驗證管線用）：
 *   Hips（根）→ Body（1.75m 高方盒）、hand.R（空節點，武器 socket）；可選 idle 動畫（Hips 繞 Y 轉動）。
 * Y-up、公尺、scale 1，與 docs/asset-spec.md 一致。
 */
function makeGlb(opts) {
  opts = opts || {};
  const w = opts.w || 0.5;
  const h = opts.h || 1.75;
  const d = opts.d || 0.3;
  const color = opts.color || [0.1, 0.9, 1.0, 1];
  const hx = w / 2;
  const hz = d / 2;
  const P = [
    [-hx, 0, -hz], [hx, 0, -hz], [hx, h, -hz], [-hx, h, -hz],
    [-hx, 0, hz], [hx, 0, hz], [hx, h, hz], [-hx, h, hz],
  ];
  const I = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5, 3, 7, 6, 3, 6, 2, 0, 1, 5, 0, 5, 4];

  const posBuf = Buffer.alloc(P.length * 12);
  P.forEach((p, i) => p.forEach((v, j) => posBuf.writeFloatLE(v, i * 12 + j * 4)));
  const idxBuf = Buffer.alloc(I.length * 2);
  I.forEach((v, i) => idxBuf.writeUInt16LE(v, i * 2));
  const pad = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);

  const chunks = [pad(posBuf), pad(idxBuf)];
  const views = [
    { buffer: 0, byteOffset: 0, byteLength: posBuf.length, target: 34962 },
    { buffer: 0, byteOffset: chunks[0].length, byteLength: idxBuf.length, target: 34963 },
  ];
  const accessors = [
    { bufferView: 0, componentType: 5126, count: P.length, type: 'VEC3', min: [-hx, 0, -hz], max: [hx, h, hz] },
    { bufferView: 1, componentType: 5123, count: I.length, type: 'SCALAR' },
  ];
  const nodes = [
    { name: 'Hips', children: [1, 2] },
    { name: 'Body', mesh: 0 },
    { name: 'hand.R', translation: [-0.6, 1.3, 0.1] },
  ];
  const json = {
    asset: { version: '2.0', generator: 'gantz-test-makeGlb' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    meshes: [{ name: 'Body', primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ name: 'mat', pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: 0.2, roughnessFactor: 0.6 } }],
    accessors,
    bufferViews: views,
  };

  if (opts.animation) {
    const t = Buffer.alloc(8);
    t.writeFloatLE(0, 0);
    t.writeFloatLE(1, 4);
    const q = Buffer.alloc(32);
    const quat = (a) => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
    [quat(0), quat(0.3)].forEach((qq, i) => qq.forEach((v, j) => q.writeFloatLE(v, i * 16 + j * 4)));
    const off = chunks.reduce((n, c) => n + c.length, 0);
    chunks.push(t, q);
    views.push({ buffer: 0, byteOffset: off, byteLength: 8 }, { buffer: 0, byteOffset: off + 8, byteLength: 32 });
    accessors.push(
      { bufferView: 2, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 3, componentType: 5126, count: 2, type: 'VEC4' }
    );
    json.animations = [
      { name: 'Idle', samplers: [{ input: 2, output: 3, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }] },
    ];
  }

  const bin = pad(Buffer.concat(chunks));
  json.buffers = [{ byteLength: bin.length }];
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const total = 12 + 8 + js.length + 8 + bin.length;
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(total, 8);
  const ch = (len, type) => {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(len, 0);
    b.writeUInt32LE(type, 4);
    return b;
  };
  return Buffer.concat([head, ch(js.length, 0x4e4f534a), js, ch(bin.length, 0x004e4942), bin]);
}

module.exports = { makeGlb };
