/**
 * 素材對照表：控制每個視覺元素使用「MVP 幾何佔位」或「正式素材」。
 *
 * mode 可為：
 *   'placeholder'  Three.js 幾何佔位（預設）
 *   'sprite'       以 PNG 取代：角色 / 星人 / 魂片 為「面向鏡頭的 Billboard」，map_ground 為地面貼圖，building 為建築外牆貼圖
 *   'model'        以 3D 模型取代：先呼叫 GZ.AssetManifest.registerModel(key, () => THREE.Object3D)；
 *                  模型朝向 +X、單位為公尺（人形約 1.8 高），渲染器會自動縮放到實體大小
 *
 * 把圖檔放進 client/assets/sprites/ 後，把對應 key 的 mode 改成 'sprite' 即可（不需改渲染器）。
 */
(function () {
  const GZ = (window.GZ = window.GZ || {});

  const entries = {
    player: { mode: 'placeholder', src: 'assets/sprites/gantz_suit.png', h: 2.0 },
    bot: { mode: 'placeholder', src: 'assets/sprites/hunter_bot.png', h: 2.0 },
    hard_suit: { mode: 'placeholder', src: 'assets/sprites/hard_suit.png', h: 2.6 },
    gantz_mech: { mode: 'placeholder', src: 'assets/sprites/gantz_mech.png', h: 4.5 },
    gantz_bike: { mode: 'placeholder', src: 'assets/sprites/gantz_bike.png', h: 1.4 },
    flying_bike: { mode: 'placeholder', src: 'assets/sprites/flying_bike.png', h: 1.4 },
    alien_minor_oni: { mode: 'placeholder', src: 'assets/sprites/alien_minor_oni.png', h: 1.7 },
    alien_zheng: { mode: 'placeholder', src: 'assets/sprites/alien_zheng.png', h: 1.7 },
    alien_qiongqi: { mode: 'placeholder', src: 'assets/sprites/alien_qiongqi.png', h: 2.8 },
    alien_taotie: { mode: 'placeholder', src: 'assets/sprites/alien_taotie.png', h: 3.6 },
    x_gun: { mode: 'placeholder', src: 'assets/sprites/x_gun.png' },
    soul_shard: { mode: 'placeholder', src: 'assets/sprites/soul_shard.png', h: 0.7 },
    map_ground: { mode: 'placeholder', src: 'assets/sprites/map_ground.png' },
    building: { mode: 'placeholder', src: 'assets/sprites/building.png' },
    gantz_ball: { mode: 'placeholder', src: 'assets/sprites/gantz_ball.png' },
  };

  const cache = {};
  const models = {};

  /** 取得已載入的貼圖（HTMLImageElement）；尚未載入或 mode 不是 sprite 時回傳 null */
  function image(key) {
    const e = entries[key];
    if (!e || e.mode !== 'sprite') return null;
    let c = cache[key];
    if (!c) {
      c = cache[key] = { img: new Image(), ready: false, failed: false };
      c.img.onload = () => (c.ready = true);
      c.img.onerror = () => (c.failed = true);
      c.img.src = e.src;
    }
    return c.ready ? c.img : null;
  }

  function registerModel(key, factory) {
    models[key] = factory;
  }

  /** mode === 'model' 且已註冊工廠時，回傳新的 Object3D；否則 null（呼叫端改用佔位幾何） */
  function model(key) {
    const e = entries[key];
    if (!e || e.mode !== 'model' || !models[key]) return null;
    return models[key]();
  }

  /**
   * glTF 2.0 (.glb) 對照表：key = gears.json / aliens.json 的 id。
   * kind: character（套在人形 human 群組）／weapon（接 hand.R socket）／vehicle／alien
   * size：預期包圍盒最長邊（公尺，僅用於載入時的尺寸警告，不會自動縮放）
   * yaw：glTF +Z（Blender -Y）轉到遊戲前方 +X 所需旋轉；預設 +90°
   * 檔案不存在或載入失敗 → 該 id 自動沿用程式生成的佔位模型。規格見 docs/asset-spec.md。
   */
  const MODELS_DIR = 'assets/models/';
  const glbEntries = {
    gantz_suit: { kind: 'character', file: 'CHR_gantz_player_v11.glb', size: 1.75 },
    hard_suit: { kind: 'character', file: 'CHR_hard_suit_v08.glb', size: 1.75 },
    x_gun: { kind: 'weapon', file: 'WPN_xgun_v01.glb', size: 0.7 },
    x_shotgun: { kind: 'weapon', file: 'WPN_xshotgun_v01.glb', size: 1.1 },
    y_gun: { kind: 'weapon', file: 'WPN_ygun_v01.glb', size: 0.5 },
    gantz_sword: { kind: 'weapon', file: 'WPN_gantz_sword_v01.glb', size: 1.6 },
    z_gun: { kind: 'weapon', file: 'WPN_zgun_v01.glb', size: 1.1 },
    gantz_bike: { kind: 'vehicle', file: 'VEH_gantz_bike_v01.glb', size: 1.9 },
    flying_bike: { kind: 'vehicle', file: 'VEH_flying_bike_v01.glb', size: 2.0 },
    gantz_mech: { kind: 'vehicle', file: 'VEH_gantz_mech_v01.glb', size: 3.4 },
    minor_oni: { kind: 'alien', file: 'ALN_minor_oni_v01.glb', size: 1.7 },
    zheng: { kind: 'alien', file: 'ALN_zheng_v01.glb', size: 1.8 },
    qiongqi: { kind: 'alien', file: 'ALN_qiongqi_v01.glb', size: 2.8 },
    taotie: { kind: 'alien', file: 'ALN_taotie_v01.glb', size: 3.6 },
  };
  Object.keys(glbEntries).forEach((id) => {
    const e = glbEntries[id];
    e.id = id;
    e.path = MODELS_DIR + e.file;
    if (e.yaw == null) e.yaw = Math.PI / 2;
  });

  const glb = { status: 'idle', addons: null, promise: null, loaded: {}, available: [], failed: {} };

  const normName = (s) => String(s || '').replace(/[.\s_\-]/g, '').toLowerCase();

  /** 以名稱找節點：同時比對 glTF 原名（userData.name）與 three 清理後的名稱（hand.R → handR），忽略大小寫與 . _ - */
  function findNode(root, name) {
    const want = normName(name);
    let hit = null;
    root.traverse((o) => {
      if (hit) return;
      if (normName(o.name) === want || normName(o.userData && o.userData.name) === want) hit = o;
    });
    return hit;
  }

  function setAddons(addons) {
    glb.addons = addons && addons.GLTFLoader ? addons : null;
  }

  async function fetchAvailable() {
    try {
      const res = await fetch(new URL(MODELS_DIR + 'index.json', document.baseURI).href, { cache: 'no-cache' });
      if (!res.ok) return [];
      const j = await res.json();
      return Array.isArray(j.files) ? j.files : [];
    } catch (e) {
      return [];
    }
  }

  /** 讀取伺服器列出的 .glb 並解析；永不 reject。完成後 glbState() === 'done' */
  function loadGlbModels() {
    if (glb.promise) return glb.promise;
    glb.status = 'loading';
    glb.promise = (async () => {
      try {
        if (!glb.addons) return;
        glb.available = await fetchAvailable();
        const loader = new glb.addons.GLTFLoader();
        const jobs = Object.values(glbEntries)
          .filter((e) => glb.available.indexOf(e.file) >= 0)
          .map(async (e) => {
            try {
              const g = await loader.loadAsync(e.path);
              glb.loaded[e.id] = g;
              warnIfWrongSize(e, g.scene);
            } catch (err) {
              glb.failed[e.id] = String((err && err.message) || err);
              console.warn('[assets] ' + e.file + ' 載入失敗，改用佔位模型：', glb.failed[e.id]);
            }
          });
        await Promise.all(jobs);
      } catch (err) {
        console.warn('[assets] glb 管線停用：', err);
      } finally {
        glb.status = 'done';
      }
    })();
    return glb.promise;
  }

  function warnIfWrongSize(e, scene) {
    const THREE = window.THREE;
    if (!THREE || !e.size) return;
    scene.updateMatrixWorld(true);
    const sz = new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3());
    const longest = Math.max(sz.x, sz.y, sz.z);
    if (longest < e.size * 0.4 || longest > e.size * 2.5) {
      console.warn('[assets] ' + e.file + ' 最長邊 ' + longest.toFixed(2) + 'm，預期約 ' + e.size + 'm（請確認 scale = 1、單位為公尺）');
    }
  }

  function glbState() {
    return glb.status;
  }

  function hasGlb(id) {
    return !!glb.loaded[id];
  }

  /**
   * 取得 glb 的獨立實例（含獨立材質，可各自閃白／淡出）；沒有則回傳 null。
   * opts.yaw 覆寫朝向旋轉（武器掛到角色 socket 時傳 0，因為朝向由 socket 決定）
   * 回傳 { root, scene, animations, materials, entry }；root 為已轉向的外層 Group。
   */
  function glbInstance(id, opts) {
    const g = glb.loaded[id];
    const THREE = window.THREE;
    if (!g || !THREE || !glb.addons) return null;
    const entry = glbEntries[id];
    const scene = glb.addons.SkeletonUtils ? glb.addons.SkeletonUtils.clone(g.scene) : g.scene.clone(true);
    const materials = [];
    scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      if (o.isSkinnedMesh) o.frustumCulled = false;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      const cloned = list.map((m) => {
        const c = m.clone();
        materials.push(c);
        return c;
      });
      o.material = Array.isArray(o.material) ? cloned : cloned[0];
    });
    const root = new THREE.Group();
    root.rotation.y = opts && opts.yaw != null ? opts.yaw : entry.yaw;
    root.add(scene);
    return { root, scene, animations: g.animations || [], materials, entry };
  }

  GZ.AssetManifest = {
    entries,
    image,
    model,
    registerModel,
    glbEntries,
    setAddons,
    loadGlbModels,
    glbState,
    hasGlb,
    glbInstance,
    findNode,
  };
})();
