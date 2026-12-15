import * as THREE from '/vendor/three/three.module.js';

window.THREE = THREE;
window.dispatchEvent(new Event('three-ready'));

(async () => {
  const GZ = (window.GZ = window.GZ || {});
  const AM = GZ.AssetManifest;
  if (!AM) return;
  try {
    const [{ GLTFLoader }, SkeletonUtils] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/utils/SkeletonUtils.js'),
    ]);
    AM.setAddons({ GLTFLoader, SkeletonUtils });
  } catch (err) {
    console.warn('[assets] GLTFLoader 載入失敗，沿用程式佔位模型：', err);
    AM.setAddons(null);
  }
  AM.loadGlbModels();
})();
