(function () {
  const GZ = (window.GZ = window.GZ || {});
  const U = 24;
  const FONT = '"Impact","Noto Sans TC","Microsoft JhengHei","WenQuanYi Micro Hei",sans-serif';
  const AM = () => GZ.AssetManifest;
  const NEON = { cyan: '#00F0FF', red: '#FF2A55', gold: '#FFD700' };
  let THREE = null;
  let S = null;

  // ---------- 工具 ----------
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const hash = (n) => {
    let x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const colorOf = (c) => new THREE.Color(c);

  function canvasTex(w, h, draw, srgb) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    if (srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  function glowTexture() {
    return canvasTex(64, 64, (g, w, h) => {
      const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      r.addColorStop(0, 'rgba(255,255,255,1)');
      r.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, w, h);
    });
  }

  const textCache = new Map();
  function textSprite(text, color, italic, px) {
    const key = text + '|' + color + '|' + italic + '|' + px;
    let hit = textCache.get(key);
    if (hit) return hit;
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    const font = (italic ? 'italic 900 ' : '800 ') + px + 'px ' + FONT;
    g.font = font;
    const w = Math.ceil(g.measureText(text).width + px * 0.8);
    const h = Math.ceil(px * 1.5);
    c.width = w;
    c.height = h;
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(4, px * 0.2);
    g.strokeStyle = '#000';
    g.strokeText(text, w / 2, h / 2);
    g.fillStyle = color;
    g.fillText(text, w / 2, h / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    hit = { tex, aspect: w / h };
    if (textCache.size > 260) {
      const first = textCache.keys().next().value;
      textCache.get(first).tex.dispose();
      textCache.delete(first);
    }
    textCache.set(key, hit);
    return hit;
  }

  function starTexture() {
    return canvasTex(128, 128, (g, w, h) => {
      g.translate(w / 2, h / 2);
      for (let i = 0; i < 4; i++) {
        g.rotate(Math.PI / 4);
        const gr = g.createLinearGradient(0, 0, w / 2, 0);
        gr.addColorStop(0, 'rgba(255,255,255,1)');
        gr.addColorStop(1, 'rgba(255,200,80,0)');
        g.fillStyle = gr;
        g.beginPath();
        g.moveTo(0, -5);
        g.lineTo(w / 2, 0);
        g.lineTo(0, 5);
        g.lineTo(-w / 2, 0);
        g.closePath();
        g.fill();
      }
    });
  }

  const FLASH_TINT = { white: [1.5, 1.5, 1.5], gold: [1.7, 1.35, 0.5], red: [1.6, 0.35, 0.35], cyan: [0.35, 1.45, 1.6] };

  /** 受擊反應：向後仰、壓扁、沿受擊方向位移 */
  function hitReact(e, root, baseScale) {
    const k = e.flinch > 0 ? clamp(e.flinch / (e.flinchMax || 0.16), 0, 1) : 0;
    if (!k) return;
    const rel = (e.hitDir || 0) - e.facing;
    const lean = -Math.cos(rel) * k * 0.5;
    root.rotation.z += lean;
    const sq = Math.sin(k * Math.PI);
    root.scale.set(baseScale * (1 + 0.1 * sq), baseScale * (1 - 0.14 * sq), baseScale * (1 + 0.1 * sq));
    const push = k * 0.22;
    root.position.x += Math.cos(e.hitDir || 0) * push;
    root.position.z += Math.sin(e.hitDir || 0) * push;
  }

  const basic = (color, opts) => new THREE.MeshBasicMaterial(Object.assign({ color: colorOf(color) }, opts || {}));
  const glowMat = (color, opacity) => new THREE.MeshBasicMaterial({ color: colorOf(color), transparent: true, opacity: opacity == null ? 1 : opacity, blending: THREE.AdditiveBlending, depthWrite: false });
  const box = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);

  // ---------- 世界 ----------
  function addLabels(map, world) {
    map.labels.forEach((l) => {
      const sp = textSprite(l.text, '#ffd700', false, 56);
      const mat = new THREE.SpriteMaterial({ map: sp.tex, transparent: true, depthWrite: false, fog: false });
      const spr = new THREE.Sprite(mat);
      const hh = 2.4;
      spr.scale.set(hh * sp.aspect, hh, 1);
      let top = 14;
      for (let i = 0; i < map.obstacles.length; i++) {
        const o = map.obstacles[i];
        if (l.x >= o.x && l.x <= o.x + o.w && l.y >= o.y && l.y <= o.y + o.h) {
          top = 7 + Math.floor(hash(i + 3) * 11) + (o.tint === 2 ? 3 : 0) + 2.2;
          break;
        }
      }
      spr.position.set(l.x / U, top, l.y / U);
      world.add(spr);
    });
  }

  // ---------- 人形與載具 ----------
  const SUIT_MAT = () => new THREE.MeshStandardMaterial({ color: 0x15161f, roughness: 0.42, metalness: 0.3, emissive: 0x07080d });

  function weaponModel(id, glow) {
    const g = new THREE.Group();
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a1a22, roughness: 0.4, metalness: 0.6 });
    const tip = basic(glow);
    if (id === 'gantz_sword') {
      g.add(box(0.5, 0.1, 0.1, dark));
      const blade = box(1.5, 0.05, 0.16, basic('#dff7ff'));
      blade.position.x = 1.0;
      g.add(blade);
      g.userData.blade = blade;
    } else if (id === 'x_shotgun') {
      const b = box(0.95, 0.16, 0.2, dark);
      b.position.x = 0.35;
      const b2 = box(0.55, 0.08, 0.2, tip);
      b2.position.set(0.85, 0, 0);
      g.add(b, b2);
    } else if (id === 'z_gun') {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 1.1, 10), dark);
      b.rotation.z = Math.PI / 2;
      b.position.x = 0.4;
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.04, 6, 14), basic('#ffd700'));
      r.rotation.y = Math.PI / 2;
      r.position.x = 0.95;
      g.add(b, r);
    } else {
      const b = box(0.7, 0.13, 0.12, dark);
      b.position.x = 0.3;
      const t = box(0.14, 0.09, 0.09, tip);
      t.position.x = 0.7;
      g.add(b, t);
    }
    return g;
  }

  // ---------- 可選 glTF 模型：檔案存在才套用，否則沿用下方程式生成的佔位幾何 ----------
  const glbReady = () => !!(AM() && AM().glbState && AM().glbState() === 'done');
  const glbHas = (id) => !!(AM() && AM().hasGlb && AM().hasGlb(id));
  const glbGet = (id) => (glbHas(id) ? AM().glbInstance(id) : null);

  function flashList(inst) {
    return inst.materials.filter((m) => m.emissive).map((m) => ({ m, base: m.emissive.clone() }));
  }

  function applyFlash(list, r, g, b) {
    for (const x of list) x.m.emissive.setRGB(x.base.r + r, x.base.g + g, x.base.b + b);
  }

  function setupMixer(v, inst) {
    const pick = (re) => inst.animations.find((c) => re.test(c.name));
    const idle = pick(/idle/i);
    const run = pick(/run|walk/i);
    if (!idle && !run) return;
    v.mixer = new THREE.AnimationMixer(inst.scene);
    v.actIdle = idle ? v.mixer.clipAction(idle).play() : null;
    v.actRun = run ? v.mixer.clipAction(run).play() : null;
    const manual = (clip, only) => {
      if (!clip) return null;
      const c = only ? clip.clone() : clip;
      if (only) c.tracks = c.tracks.filter((t) => only.test(t.name));
      const a = v.mixer.clipAction(c);
      a.play();
      a.paused = true;
      a.setEffectiveWeight(0);
      return a;
    };
    v.actJump = manual(pick(/^jump/i));
    v.actDodge = manual(pick(/^dodge/i));
    v.actSwing = manual(pick(/^melee/i), UPPER_BONE);
    v.actHit = manual(pick(/^hit/i), UPPER_BONE);
    v.actAim = manual(pick(/^aim/i), ARM_BONE);
    v.actWalk = manual(pick(/^walk/i));
    v.actDown = manual(pick(/^knockdown/i));
    v.hasMotion = !!(v.actJump || v.actDodge || v.actSwing);
    v.anim = { hipYaw: 0, aimK: 0, back: false, air: false, landT: -9, dodgeT0: -9, swingPh: 1, swingAt: -9, swingW: 0, hitT0: -9, hitSeen: -9, kick: 0, bones: null };
  }

  const UPPER_BONE = /^(Spine|Chest|Neck|Head|shoulder|upperArm|lowerArm|hand)/i;
  const ARM_BONE = /^(shoulder|upperArm|lowerArm|hand)/i;
  const smoothT = (dt, rate) => 1 - Math.exp(-rate * dt);

  function collectBones(inst) {
    const out = {};
    inst.scene.traverse((o) => {
      if (!o.isBone && o.type !== 'Bone') return;
      out[o.name.replace(/[._]/g, '')] = o;
    });
    return {
      hips: out.Hips,
      spine: out.Spine,
      chest: out.Chest,
      neck: out.Neck,
      head: out.Head,
      upR: out.upperArmR,
      upL: out.upperArmL,
      loR: out.lowerArmR,
      loL: out.lowerArmL,
    };
  }

  // PropertyMixer 只在動畫值改變時才回寫骨頭；疊加姿態前先存下乾淨值，下一幀更新前還原，避免常數軌道被重複疊加
  let savedPush = null;
  let _q1 = null;
  let _q2 = null;
  let _q3 = null;
  let _v1 = null;

  /** 在人形局部座標（前 +X、上 +Y、側 +Z）的軸上，把額外旋轉疊在骨頭動畫結果之後。 */
  function bonePush(human, bone, ax, ay, az, ang) {
    if (!bone || Math.abs(ang) < 1e-4) return;
    if (savedPush && !savedPush.some((s) => s.bone === bone)) savedPush.push({ bone, q: bone.quaternion.clone() });
    if (!_q1) {
      _q1 = new THREE.Quaternion();
      _q2 = new THREE.Quaternion();
      _q3 = new THREE.Quaternion();
      _v1 = new THREE.Vector3();
    }
    human.getWorldQuaternion(_q1);
    _v1.set(ax, ay, az).applyQuaternion(_q1).normalize();
    bone.parent.getWorldQuaternion(_q2);
    _q1.setFromAxisAngle(_v1, ang);
    _q3.copy(_q2).invert().multiply(_q1).multiply(_q2);
    bone.quaternion.premultiply(_q3).normalize();
  }

  /**
   * 獵人動作層：Idle/Run 依速度混合；Jump/Dodge 為全身動作（由實際空中進度/閃避時間驅動）；
   * Melee/Hit 只覆蓋上半身，不影響跑步腿；之後在骨架上疊程序化姿態（瞄準俯仰、持槍高低、下半身朝向移動方向、後座力）。
   */
  function driveHunterAnim(v, e, m, dt, sp, ctx) {
    const a = v.anim;
    if (!v.mixer || !a) return false;
    const cl = (act, tt) => {
      if (act) act.time = clamp(tt, 0, act.getClip().duration - 0.001);
    };
    const t = m.t;
    const k = clamp(sp / 130, 0, 1);

    let rel = 0;
    if (sp > 12) rel = Math.atan2(e.vy || 0, e.vx || 0) - e.facing;
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    if (Math.abs(rel) > 2.0) a.back = true;
    else if (Math.abs(rel) < 1.25) a.back = false;
    // 後退時下半身朝移動方向（唔好倒放 Sprint = moonwalk）
    const h = a.back ? (rel > 0 ? rel - Math.PI : rel + Math.PI) : rel;
    const spm = sp / U;
    const down = e.downUntil && m.t < e.downUntil;

    // 全身動作：跳躍（clip：air 0–0.62 / land 0.62–1.05，對齊 JUMP 拋物線）
    const air = (e.z || 0) > 0 && e.alive;
    let jw = 0;
    let jt = 0;
    if (air) {
      a.air = true;
      const p = clamp((7.6 - (e.vz || 0)) / 15.2, 0, 1);
      jt = p * 0.62;
      jw = 1;
    } else {
      if (a.air) {
        a.air = false;
        a.landT = t;
      }
      const lt = t - a.landT;
      if (lt >= 0 && lt < 0.43) {
        jt = 0.62 + Math.min(lt, 0.42) * (0.43 / 0.42);
        jw = clamp(1 - (lt - 0.14) / 0.29, 0, 1);
      }
    }
    // 全身動作：閃避（翻滾）— clip ≈0.45s，對齊 iframe／衝刺窗
    let dw = 0;
    let dt0 = -1;
    const dodgeClip = v.actDodge ? v.actDodge.getClip().duration : 0.45;
    if (e.dodge && a.dodgeT0 < t - 0.9) a.dodgeT0 = t - 0.001;
    if (a.dodgeT0 > t - 0.9) dt0 = t - a.dodgeT0;
    if (dt0 >= 0 && dt0 < dodgeClip + 0.08) {
      dw = e.dodge ? clamp(dt0 / 0.04, 0, 1) : clamp(1 - (dt0 - dodgeClip * 0.55) / (dodgeClip * 0.45), 0, 1);
    }
    let dodgeRoll = dt0 >= 0 && dt0 < 0.18 ? dt0 / 0.18 : dt0 >= 0.18 ? 1 : 0;
    if (!e.dodge && dt0 >= dodgeClip) a.dodgeT0 = -9;
    jw *= 1 - dw;
    const full = clamp(jw + dw, 0, 1);
    if (v.actJump) {
      v.actJump.setEffectiveWeight(jw);
      cl(v.actJump, jt);
    }
    if (v.actDodge) {
      v.actDodge.setEffectiveWeight(dw);
      cl(v.actDodge, Math.min(Math.max(dt0, 0), dodgeClip - 0.001));
    }

    // 下半身：Idle/Run／Walk；後退用 Walk 正播（唔倒放 Sprint = moonwalk）
    const walkW = down ? 0 : 1 - full;
    const useWalk = !!(a.back && v.actWalk && k > 0.08);
    const locoK = useWalk ? clamp(k * 1.15, 0, 1) : k;
    if (v.actIdle) v.actIdle.setEffectiveWeight((v.actRun || v.actWalk ? 1 - locoK : 1) * walkW * (useWalk ? 0.35 : 1));
    if (v.actWalk) {
      v.actWalk.setEffectiveWeight(useWalk ? locoK * walkW : 0);
      if (useWalk) v.actWalk.timeScale = clamp(0.7 + spm / 8, 0.65, 1.1);
    }
    if (v.actRun) {
      v.actRun.setEffectiveWeight(useWalk ? 0 : (v.actIdle ? locoK : 1) * walkW);
      v.actRun.timeScale = clamp(0.88 + spm / 7.2, 0.88, 1.45);
    }
    if (v.actDown) {
      if (down) {
        const total = Math.max(0.25, (e.downUntil || t) - (e.downAt || t));
        const ph = clamp((t - (e.downAt || t)) / total, 0, 0.92);
        v.actDown.setEffectiveWeight(12);
        cl(v.actDown, ph * v.actDown.getClip().duration);
        if (v.actIdle) v.actIdle.setEffectiveWeight(0);
        if (v.actRun) v.actRun.setEffectiveWeight(0);
        if (v.actWalk) v.actWalk.setEffectiveWeight(0);
      } else {
        v.actDown.setEffectiveWeight(0);
      }
    }

    // 上半身：近戰揮砍與受擊（Melee clip ≈0.58s，唔再壓縮成 0.42）
    const meleeDur = v.actSwing ? Math.max(0.42, v.actSwing.getClip().duration) : 0.58;
    if (v.actSwing) {
      if (e.swingAt != null && e.swingAt > a.swingAt && e.swingAt >= t - 0.05) {
        a.swingAt = e.swingAt;
        a.swingPh = 0;
      }
      if (a.swingPh < 1) a.swingPh = Math.min(1, a.swingPh + dt / meleeDur);
      const want = !down && a.swingPh < 1 ? 1 : 0;
      a.swingW = lerp(a.swingW, want, smoothT(dt, 26));
      v.actSwing.setEffectiveWeight(a.swingW * 12);
      cl(v.actSwing, a.swingPh * v.actSwing.getClip().duration * 0.97);
    }
    let hw = 0;
    if (v.actHit) {
      if (e.hurtAt != null && e.hurtAt > a.hitSeen) {
        a.hitSeen = e.hurtAt;
        a.hitT0 = t;
      }
      const ht = t - a.hitT0;
      const hitDur = v.actHit.getClip().duration || 0.28;
      if (down) {
        // 倒地：Hit clip 定格喺受擊中段，直至起身
        const hold = Math.min(hitDur * 0.72, hitDur - 0.001);
        hw = 1;
        v.actHit.setEffectiveWeight(14);
        cl(v.actHit, hold);
      } else if (ht >= 0 && ht < hitDur + 0.05) {
        hw = clamp(Math.min(ht / 0.035, (hitDur + 0.05 - ht) / 0.09), 0, 1);
        v.actHit.setEffectiveWeight(hw * 12 * (1 - a.swingW * 0.7));
        cl(v.actHit, Math.min(ht, hitDur - 0.001));
      } else {
        v.actHit.setEffectiveWeight(0);
      }
    }

    // 持槍瞄準：僅手臂疊加 Aim（呼吸持槍循環）；曲線略平，ADS 更快貼槍
    if (v.actAim) {
      const aw = ctx.melee ? 0 : Math.pow(a.aimK, 1.25) * (1 - full) * (1 - a.swingW);
      v.actAim.setEffectiveWeight(aw * 12);
      v.actAim.paused = aw < 0.02;
      v.actAim.timeScale = aw >= 0.02 ? 0.9 : 0;
    }

    const fz = e.isPlayer && S.animForce;
    if (fz) {
      const zero = [v.actIdle, v.actRun, v.actJump, v.actDodge, v.actSwing, v.actHit, v.actAim];
      zero.forEach((x) => x && x.setEffectiveWeight(0));
      const pick = { Idle: v.actIdle, Run: v.actRun, Jump: v.actJump, Dodge: v.actDodge, Melee: v.actSwing, Hit: v.actHit, Aim: v.actAim }[fz.name];
      if (pick) {
        if (fz.name === 'Melee' || fz.name === 'Hit' || fz.name === 'Aim') {
          v.actIdle.setEffectiveWeight(1);
          pick.setEffectiveWeight(12);
        } else pick.setEffectiveWeight(1);
        if (fz.name === 'Run') pick.paused = true;
        pick.paused = true;
        cl(pick, fz.t);
      }
      if (fz.name === 'Dodge') {
        dodgeRoll = clamp(fz.t / 0.4, 0, 1);
        dw = 1;
      }
    }

    if (a.saved) for (const s of a.saved) s.bone.quaternion.copy(s.q);
    v.mixer.update(dt);
    a.saved = savedPush = [];

    const bn = a.bones || (a.bones = collectBones(v.glbSuit || v.glbBody));
    const human = v.human;
    // 持槍高低：戰鬥中舉槍，行進/無目標時槍口下垂
    const kk = clamp(1 - (t - (e.kickAt || -9)) / 0.13, 0, 1) * (e.kickPow || 1);
    const tgtAim = ctx.melee ? (ctx.hasTarget ? 0.75 : 0.2) : ctx.aimed || kk > 0 ? 1 : 0;
    a.aimK = lerp(a.aimK, tgtAim, smoothT(dt, tgtAim > a.aimK ? 14 : 3.2));
    const low = (1 - a.aimK) * (1 - full) * 0.62;
    bonePush(human, bn.upR, 0, 0, 1, -low);
    bonePush(human, bn.upL, 0, 0, 1, -low * 0.9);
    bonePush(human, bn.loR, 0, 0, 1, -low * 0.35);

    // 下半身朝向移動方向；後退時加大 yaw，腿跟移動、槍口仍朝準星
    const yawAmp = a.back ? 1.35 : 0.95;
    const yawT = clamp(h, -yawAmp, yawAmp) * clamp(sp / 55, 0, 1) * (1 - full) * (down ? 0 : 1);
    a.hipYaw = lerp(a.hipYaw, yawT, smoothT(dt, a.back ? 8 : 12));
    bonePush(human, bn.hips, 0, 1, 0, -a.hipYaw);
    bonePush(human, bn.spine, 0, 1, 0, a.hipYaw * 0.5);
    bonePush(human, bn.chest, 0, 1, 0, a.hipYaw * 0.35);
    bonePush(human, bn.head, 0, 1, 0, a.hipYaw * 0.15);

    // 瞄準俯仰（玩家）：胸/脊柱帶動槍口上下，頭部反向補償保持視線
    const pit = clamp(ctx.aimUp || 0, -0.7, 0.7) * (1 - full);
    bonePush(human, bn.spine, 0, 0, 1, pit * 0.22);
    bonePush(human, bn.chest, 0, 0, 1, pit * 0.5);
    bonePush(human, bn.head, 0, 0, 1, -pit * 0.3);

    // 射擊後座：槍口上跳 + 軀幹後仰 + 手臂回彈
    if (kk > 0 && !ctx.melee) {
      const q = kk * Math.min(1.6, e.kickPow || 1);
      bonePush(human, bn.upR, 0, 0, 1, q * 0.16);
      bonePush(human, bn.upL, 0, 0, 1, q * 0.12);
      bonePush(human, bn.chest, 0, 0, 1, q * 0.07);
      bonePush(human, bn.spine, 0, 0, 1, q * 0.03);
      bonePush(human, bn.head, 0, 0, 1, -q * 0.05);
    }
    savedPush = null;
    return { dodgeRoll, full, dw };
  }

  function driveMixer(v, dt, k) {
    if (!v.mixer) return;
    if (v.actIdle) v.actIdle.setEffectiveWeight(v.actRun ? 1 - k : 1);
    if (v.actRun) {
      v.actRun.setEffectiveWeight(v.actIdle ? k : 1);
      if (!v.actIdle) v.actRun.timeScale = k;
    }
    v.mixer.update(dt);
  }

  // 程序化 PMREM：夜空＋霓虹／鈉黃 bounce，只套 glb 人形，對齊 Gantz:O 側光輪廓
  function makeSuitEnv(renderer) {
    const es = new THREE.Scene();
    const geo = new THREE.SphereGeometry(40, 48, 24);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const top = new THREE.Color(0x5a6ea8);
    const hor = new THREE.Color(0x2a2438);
    const bot = new THREE.Color(0x06060a);
    const tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i) / 40;
      if (t >= 0) tmp.copy(hor).lerp(top, Math.pow(t, 0.55));
      else tmp.copy(hor).lerp(bot, Math.min(1, -t * 1.6));
      col.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    es.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const panel = (w, h, c, k, x, y, z) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      es.add(m);
    };
    // 暖 key／冷 rim／霓虹 spill／頭頂柔箱（壓低峰值避免 ACES 爆白）
    panel(22, 12, 0xffc090, 2.4, -16, 18, 22);
    panel(14, 20, 0x8ec8ff, 1.6, 28, 10, -8);
    panel(20, 6, 0x2ad4ff, 1.8, 0, 5, -32);
    panel(18, 8, 0xff3d8a, 1.5, -28, 8, -10);
    panel(16, 6, 0xff9a3c, 1.3, 22, 6, 18);
    panel(28, 28, 0xe8eef8, 0.55, 0, 34, 0);
    const pm = new THREE.PMREMGenerator(renderer);
    const rt = pm.fromScene(es, 0.045);
    pm.dispose();
    geo.dispose();
    return rt;
  }

  // 微細節 normal（runtime）：橡膠顆粒／皮膚毛孔近似，唔改 glb 預算
  let microNrm = null;
  function microNormal() {
    if (microNrm) return microNrm;
    microNrm = canvasTex(
      128,
      128,
      (g, w, h) => {
        const img = g.createImageData(w, h);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const n = hash(x * 12.9898 + y * 78.233);
            const n2 = hash(x * 39.17 + y * 11.3);
            const nx = (n - 0.5) * 0.55;
            const ny = (n2 - 0.5) * 0.55;
            const i = (y * w + x) * 4;
            img.data[i] = Math.floor((nx * 0.5 + 0.5) * 255);
            img.data[i + 1] = Math.floor((ny * 0.5 + 0.5) * 255);
            img.data[i + 2] = 255;
            img.data[i + 3] = 255;
          }
        }
        g.putImageData(img, 0, 0);
      },
      false
    );
    microNrm.wrapS = microNrm.wrapT = THREE.RepeatWrapping;
    microNrm.repeat.set(6, 6);
    return microNrm;
  }

  // 啞黑橡膠偏黑不偏藍；皮膚暖 tint＋假 SSS；髮片幾乎不吃環境；ACES 下夾 emissive
  let msaaOn = true;
  function probeMSAA(renderer) {
    const gl = renderer.getContext();
    msaaOn = (gl.getParameter(gl.SAMPLES) || 0) > 0;
  }
  function clampEmissive(m, peak) {
    if (!m.emissive) return;
    const maxC = Math.max(m.emissive.r, m.emissive.g, m.emissive.b);
    const lim = peak != null ? peak : 0.48;
    if (maxC > lim) m.emissive.multiplyScalar(lim / maxC);
    if (m.emissiveIntensity != null && m.emissiveIntensity > 1) m.emissiveIntensity = 1;
  }
  function tuneHunterMat(m, envTex, skinRGB, opts) {
    if (!m.isMeshStandardMaterial) return;
    opts = opts || {};
    const battle = !opts.preview;
    m.envMap = envTex;
    const name = m.name || '';
    const isSkin = /_skin$/.test(name);
    const isHair = /_hair$/.test(name);
    const isMetal = /_metal$/.test(name) || m.metalness > 0.55;
    const isSuit = /_suit$/.test(name) || (!isSkin && !isHair && !isMetal);

    if (isSkin) {
      m.color.setRGB(...(skinRGB || (battle ? [1.85, 1.28, 0.96] : [1.48, 1.2, 1.04])));
      m.envMapIntensity = battle ? 0.22 : 0.26;
      m.roughness = Math.min(0.72, Math.max(0.48, m.roughness || 0.58));
      m.metalness = 0;
      // 假 SSS：極弱暖 emissive，ACES 下唔爆
      if (!m.userData._sss) {
        m.userData._sss = true;
        const e = m.emissive ? m.emissive.clone() : new THREE.Color(0, 0, 0);
        m.emissive = e;
        m.emissive.setRGB(e.r + 0.045, e.g + 0.022, e.b + 0.012);
      }
      // v11 bake：MetaHuman-inspired 亞洲男青年 OC 臉＋利落短髮；皮膚 Normal 可讀；假 SSS 仍受 clampEmissive
      if (m.normalMap) m.normalScale.set(1.28, 1.28);
      else {
        m.normalMap = microNormal();
        m.normalScale.set(0.28, 0.28);
      }
    } else if (isHair) {
      m.envMapIntensity = 0.02;
      if (msaaOn) m.alphaToCoverage = true;
      else {
        m.transparent = true;
        m.alphaTest = 0.24;
        m.depthWrite = true;
      }
      m.color.setRGB(0.92, 0.86, 0.8);
      m.roughness = 0.95;
      m.metalness = 0;
      m.side = THREE.DoubleSide;
    } else if (isMetal) {
      m.envMapIntensity = battle ? 0.72 : 0.85;
      m.roughness = Math.min(0.55, Math.max(0.28, m.roughness || 0.4));
      m.metalness = Math.max(0.7, m.metalness || 0.75);
      if (m.normalMap) m.normalScale.set(1.05, 1.05);
    } else if (isSuit) {
      // 啞光橡膠：低 env、高 roughness、近黑
      m.envMapIntensity = battle ? 0.28 : 0.32;
      m.roughness = Math.max(0.78, m.roughness || 0.82);
      m.metalness = Math.min(0.08, m.metalness || 0);
      m.color.multiplyScalar(0.92);
      // v08：啞光橡膠 ORM＋強化 micro/wrinkle Normal
      if (m.normalMap) m.normalScale.set(1.35, 1.35);
      else {
        m.normalMap = microNormal();
        m.normalScale.set(0.45, 0.45);
      }
    } else {
      m.envMapIntensity = m.metalness > 0.5 ? 0.75 : 0.32;
    }
    clampEmissive(m, 0.45);
    m.needsUpdate = true;
  }

  function upgradeHunter(v, e) {
    const A = AM();
    if (!A || !A.hasGlb) return;
    const lo = e.loadout;
    if (!v.glbSuit && glbHas(lo.suitId)) {
      const inst = glbGet(lo.suitId);
      v.glbSuit = inst;
      [v.torso, v.legL, v.legR, v.armL].forEach((o) => (o.visible = false));
      v.armR.children.forEach((c) => {
        if (c !== v.wpn) c.visible = false;
      });
      v.human.add(inst.root);
      inst.materials.forEach((m) => {
        v.fadeMats.push(m);
        if (S.suitEnv) tuneHunterMat(m, S.suitEnv.texture);
      });
      v.glbFlash = flashList(inst);
      setupMixer(v, inst);
      v.socket = A.findNode(inst.scene, 'socket_weapon') || A.findNode(inst.scene, 'hand.R');
    }
    if (!v.glbWpn && glbHas(lo.primaryWeaponId)) {
      const inst = glbGet(lo.primaryWeaponId);
      v.glbWpn = inst;
      v.wpn.children.forEach((c) => (c.visible = false));
      v.wpn.userData.blade = null;
      v.wpn.add(inst.root);
    }
    if (v.socket && !v.wpnOnSocket) {
      v.socket.add(v.wpn);
      v.wpn.position.set(0, 0, 0);
      v.wpnOnSocket = true;
    }
    if (v.wpnOnSocket) {
      v.wpn.rotation.set(0, v.glbWpn ? 0 : -Math.PI / 2, 0);
      if (v.glbWpn) v.glbWpn.root.rotation.y = 0;
    }
    if (!v.glbVeh) v.glbVeh = {};
    [['gantz_bike', v.bike], ['flying_bike', v.fly], ['gantz_mech', v.mech]].forEach(([id, grp]) => {
      if (v.glbVeh[id] || !glbHas(id)) return;
      const inst = glbGet(id);
      v.glbVeh[id] = inst;
      grp.children.forEach((c) => (c.visible = false));
      grp.add(inst.root);
      if (id === 'gantz_mech') grp.userData.legs = [new THREE.Object3D(), new THREE.Object3D()];
    });
  }

  function upgradeAlien(v, a) {
    const id = a.def_.id;
    if (v.glbBody || !glbHas(id)) return;
    const inst = glbGet(id);
    v.glbBody = inst;
    inst.root.scale.setScalar(1 / v.scale);
    v.body.children.forEach((c) => (c.visible = false));
    v.body.add(inst.root);
    v.glbFlash = flashList(inst);
    setupMixer(v, inst);
  }

  function buildHunter(e) {
    const isP = e.isPlayer;
    const glow = isP ? NEON.cyan : '#ff3b55';
    const root = new THREE.Group();
    const human = new THREE.Group();
    const flashMats = [];
    const suit = () => {
      const m = SUIT_MAT();
      m.transparent = true;
      flashMats.push(m);
      return m;
    };
    const hard = e.loadout.suitId === 'hard_suit';
    const sMat = suit();
    const trim = basic(glow, { transparent: true });
    const gold = basic('#ffd700', { transparent: true });
    const fadeMats = [sMat, trim, gold];

    const torso = new THREE.Group();
    const chest = box(0.62, 0.78, 0.4, sMat);
    chest.position.y = 1.28;
    chest.castShadow = true;
    const hips = box(0.5, 0.3, 0.34, sMat);
    hips.position.y = 0.92;
    const stripe = box(0.04, 0.7, 0.42, trim);
    stripe.position.set(0.31, 1.28, 0);
    const chev = box(0.04, 0.34, 0.1, trim);
    chev.position.set(0.31, 1.42, 0.12);
    chev.rotation.x = 0.5;
    const chev2 = chev.clone();
    chev2.position.z = -0.12;
    chev2.rotation.x = -0.5;
    const belt = box(0.52, 0.06, 0.36, trim);
    belt.position.y = 1.0;
    const backStripe = box(0.04, 0.7, 0.14, trim);
    backStripe.position.set(-0.31, 1.28, 0);
    const shL = box(0.2, 0.05, 0.12, trim);
    shL.position.set(-0.05, 1.68, -0.38);
    const shR = shL.clone();
    shR.position.z = 0.38;
    torso.add(chest, hips, stripe, chev, chev2, belt, backStripe, shL, shR);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 10), sMat);
    head.position.set(0.02, 1.9, 0);
    const visor = box(0.1, 0.07, 0.3, trim);
    visor.position.set(0.17, 1.92, 0);
    torso.add(head, visor);
    if (hard) {
      [-1, 1].forEach((s) => {
        const pad = box(0.34, 0.2, 0.28, gold);
        pad.position.set(0, 1.62, s * 0.46);
        torso.add(pad);
      });
    }
    human.add(torso);

    const mkLimb = (len, w, z, y) => {
      const g = new THREE.Group();
      g.position.set(0, y, z);
      const seg = box(w, len, w, sMat);
      seg.position.y = -len / 2;
      seg.castShadow = true;
      g.add(seg);
      return g;
    };
    const legL = mkLimb(0.9, 0.2, -0.14, 0.9);
    const legR = mkLimb(0.9, 0.2, 0.14, 0.9);
    const armL = mkLimb(0.7, 0.15, -0.4, 1.58);
    const armR = mkLimb(0.7, 0.15, 0.4, 1.58);
    const wpn = weaponModel(e.loadout.primaryWeaponId, glow);
    wpn.position.set(0, -0.68, 0);
    wpn.rotation.z = -Math.PI / 2;
    armR.add(wpn);
    human.add(legL, legR, armL, armR);
    root.add(human);

    const mech = buildMech(fadeMats);
    mech.visible = false;
    root.add(mech);

    const bike = new THREE.Group();
    const wheelMat = basic('#00f0ff');
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.12, 8, 20), new THREE.MeshStandardMaterial({ color: 0x111118, emissive: 0x003a44 }));
    wheel.position.y = 0.46;
    const hub = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.03, 6, 20), wheelMat);
    hub.position.y = 0.46;
    const frame = box(1.4, 0.18, 0.3, new THREE.MeshStandardMaterial({ color: 0x15151c, metalness: 0.5, roughness: 0.4 }));
    frame.position.y = 0.72;
    bike.add(wheel, hub, frame);
    bike.visible = false;
    root.add(bike);

    const fly = new THREE.Group();
    const fbody = box(1.9, 0.24, 0.9, new THREE.MeshStandardMaterial({ color: 0x16161f, metalness: 0.5, roughness: 0.4, emissive: 0x2a2200 }));
    fbody.position.y = 0.55;
    const th1 = box(0.4, 0.22, 0.22, glowMat('#ffd700', 0.9));
    th1.position.set(-1.0, 0.5, -0.4);
    const th2 = th1.clone();
    th2.position.z = 0.4;
    fly.add(fbody, th1, th2);
    fly.visible = false;
    root.add(fly);

    const label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: true, fog: false }));
    label.center.set(0.5, 0);
    label.visible = !isP;
    const cv = document.createElement('canvas');
    cv.width = 192;
    cv.height = 56;
    label.userData = { cv, tex: new THREE.CanvasTexture(cv), key: '' };
    label.userData.tex.colorSpace = THREE.SRGBColorSpace;
    label.material.map = label.userData.tex;
    label.scale.set(2.4, 0.7, 1);
    S.scene.add(label);

    const marks = new THREE.Group();
    const mx1 = box(1.1, 0.12, 0.12, basic('#ff2a55'));
    const mx2 = box(0.12, 0.12, 1.1, basic('#ff2a55'));
    const mring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 32), new THREE.MeshBasicMaterial({ color: colorOf('#ffd700'), side: THREE.DoubleSide, transparent: true }));
    mring.rotation.x = -Math.PI / 2;
    marks.add(mx1, mx2);
    marks.visible = false;
    S.scene.add(marks);
    S.scene.add(mring);
    mring.visible = false;

    const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.7, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;
    S.scene.add(shadow);

    S.scene.add(root);
    const view = { kind: 'hunter', root, human, mech, bike, fly, torso, head, legL, legR, armL, armR, wpn, flashMats, fadeMats, label, marks, mring, shadow, phase: 0, glow, cur: null };
    upgradeHunter(view, e);
    return view;
  }

  function buildMech(fadeMats) {
    const g = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({ color: 0x15151d, metalness: 0.7, roughness: 0.35, emissive: 0x050509 });
    const red = basic('#ff2a55');
    const gold = basic('#ffd700');
    const legs = [-0.5, 0.5].map((z) => {
      const l = box(0.55, 1.5, 0.55, body);
      l.position.set(0, 0.75, z);
      l.castShadow = true;
      g.add(l);
      return l;
    });
    const torso = box(1.5, 1.2, 1.7, body);
    torso.position.y = 2.1;
    torso.castShadow = true;
    const cock = box(0.5, 0.45, 0.9, glowMat('#00f0ff', 0.9));
    cock.position.set(0.75, 2.3, 0);
    const stripe = box(1.52, 0.1, 1.72, red);
    stripe.position.y = 2.1;
    g.add(torso, cock, stripe);
    [-1, 1].forEach((s) => {
      const arm = box(0.5, 1.3, 0.5, body);
      arm.position.set(0.1, 2.0, s * 1.15);
      const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.5, 10), body);
      cannon.rotation.z = Math.PI / 2;
      cannon.position.set(0.9, 1.7, s * 1.15);
      const cap = box(0.1, 0.34, 0.34, gold);
      cap.position.set(1.65, 1.7, s * 1.15);
      g.add(arm, cannon, cap);
    });
    const head = box(0.5, 0.4, 0.6, body);
    head.position.set(0.3, 2.95, 0);
    g.add(head);
    g.userData.legs = legs;
    return g;
  }

  function buildAlien(a) {
    const d = a.def_;
    const root = new THREE.Group();
    const col = colorOf(d.color);
    const mat = new THREE.MeshStandardMaterial({ color: col, flatShading: true, roughness: 0.6, emissive: col.clone().multiplyScalar(0.35) });
    const eye = basic('#ffe14d');
    const scale = d.radius / 16;
    const body = new THREE.Group();
    const flashMats = [mat];
    if (d.id === 'minor_oni') {
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.6, 0), mat);
      core.position.y = 0.85;
      core.castShadow = true;
      const hornG = new THREE.ConeGeometry(0.14, 0.58, 6);
      [-0.28, 0.28].forEach((z) => {
        const h = new THREE.Mesh(hornG, basic('#f4e9d0'));
        h.position.set(0.22, 1.58, z);
        h.rotation.x = z > 0 ? -0.35 : 0.35;
        body.add(h);
        const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), eye);
        e1.position.set(0.52, 0.98, z * 0.8);
        body.add(e1);
      });
      [-0.3, 0.3].forEach((z) => {
        const l = box(0.2, 0.45, 0.2, mat);
        l.position.set(0, 0.22, z);
        body.add(l);
      });
      // 爪：近戰 swarm 可辨識
      [-0.35, 0.35].forEach((z) => {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.35, 5), basic('#ffe14d'));
        claw.position.set(0.45, 0.55, z);
        claw.rotation.z = Math.PI / 2;
        body.add(claw);
      });
      body.add(core);
    } else if (d.id === 'zheng') {
      const b = box(1.5, 0.6, 0.75, mat);
      b.position.y = 0.75;
      b.castShadow = true;
      const h = box(0.55, 0.5, 0.55, mat);
      h.position.set(0.95, 0.95, 0);
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.55, 6), basic('#f4e9d0'));
      horn.position.set(1.0, 1.4, 0);
      const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), basic('#ff2a55'));
      e1.position.set(1.25, 1.0, 0);
      body.add(b, h, horn, e1);
      [[-0.5, -0.3], [-0.5, 0.3], [0.5, -0.3], [0.5, 0.3]].forEach(([x, z]) => {
        const l = box(0.18, 0.5, 0.18, mat);
        l.position.set(x, 0.25, z);
        body.add(l);
      });
      const tail = box(0.9, 0.12, 0.12, mat);
      tail.position.set(-1.1, 0.95, 0);
      tail.rotation.z = 0.4;
      body.add(tail);
    } else if (d.id === 'qiongqi') {
      const core = new THREE.Mesh(new THREE.DodecahedronGeometry(0.62, 0), mat);
      core.position.y = 0.95;
      core.scale.set(1.3, 1, 1);
      core.castShadow = true;
      body.add(core);
      [-1, 1].forEach((s) => {
        const w = box(0.1, 0.9, 1.1, mat);
        w.position.set(-0.2, 1.3, s * 0.85);
        w.rotation.x = -s * 0.5;
        body.add(w);
        const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), eye);
        e1.position.set(0.7, 1.1, s * 0.25);
        body.add(e1);
        const fang = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.4, 6), basic('#fff'));
        fang.position.set(0.75, 0.65, s * 0.22);
        fang.rotation.z = Math.PI;
        body.add(fang);
      });
      [[-0.4, -0.4], [-0.4, 0.4], [0.4, -0.4], [0.4, 0.4]].forEach(([x, z]) => {
        const l = box(0.18, 0.6, 0.18, mat);
        l.position.set(x, 0.3, z);
        body.add(l);
      });
    } else {
      const core = new THREE.Mesh(new THREE.DodecahedronGeometry(0.75, 0), mat);
      core.position.y = 1.0;
      core.scale.set(1.1, 1.05, 1.2);
      core.castShadow = true;
      body.add(core);
      const mouth = box(0.2, 0.34, 0.9, basic('#ff2a55'));
      mouth.position.set(0.78, 0.8, 0);
      body.add(mouth);
      [-1, 1].forEach((s) => {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.9, 6), basic('#f4e9d0'));
        horn.position.set(0.1, 1.9, s * 0.5);
        horn.rotation.x = -s * 0.4;
        body.add(horn);
        const e1 = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), eye);
        e1.position.set(0.7, 1.25, s * 0.38);
        body.add(e1);
        const leg = box(0.3, 0.7, 0.3, mat);
        leg.position.set(0, 0.35, s * 0.55);
        body.add(leg);
      });
    }
    root.add(body);
    root.scale.setScalar(scale);
    if (a.tier === 'elite') {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.05, 32), new THREE.MeshBasicMaterial({ color: colorOf('#ffd700'), side: THREE.DoubleSide, transparent: true, opacity: 0.8 }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      ring.scale.setScalar(a.r / U / scale + 0.15);
      root.add(ring);
    }
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.8, 18), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.03;
    shadow.scale.setScalar(a.r / U * 1.3);
    S.scene.add(shadow);

    const label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false }));
    label.center.set(0.5, 0);
    const cv = document.createElement('canvas');
    cv.width = 192;
    cv.height = 56;
    label.userData = { cv, tex: new THREE.CanvasTexture(cv), key: '' };
    label.userData.tex.colorSpace = THREE.SRGBColorSpace;
    label.material.map = label.userData.tex;
    label.scale.set(2.0, 0.58, 1);
    S.scene.add(label);

    const bang = textSprite('！', '#ff2a55', true, 90);
    const warn = new THREE.Sprite(new THREE.SpriteMaterial({ map: bang.tex, transparent: true, depthTest: false, fog: false }));
    warn.scale.set(1.4 * bang.aspect, 1.4, 1);
    warn.visible = false;
    warn.renderOrder = 9;
    S.scene.add(warn);
    const warnRing = new THREE.Mesh(new THREE.RingGeometry(0.88, 1, 40), new THREE.MeshBasicMaterial({ color: colorOf('#ff2a55'), side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    warnRing.rotation.x = -Math.PI / 2;
    warnRing.position.y = 0.07;
    warnRing.visible = false;
    S.scene.add(warnRing);

    const marks = new THREE.Group();
    marks.add(box(1.1, 0.12, 0.12, basic('#ff2a55')), box(0.12, 0.12, 1.1, basic('#ff2a55')));
    marks.visible = false;
    S.scene.add(marks);
    S.scene.add(root);
    const view = { kind: 'alien', root, body, flashMats, shadow, label, warn, warnRing, marks, scale, phase: Math.random() * 6 };
    upgradeAlien(view, a);
    return view;
  }

  function drawLabel(view, e, m, name) {
    const ud = view.label.userData;
    const hpQ = Math.round((e.hp / e.maxHp) * 24);
    const lq = e.liquidMax > 0 ? Math.round((e.liquid / e.liquidMax) * 12) : -1;
    const key = name + '|' + hpQ + '|' + lq + '|' + e.level;
    if (ud.key === key) return;
    ud.key = key;
    const g = ud.cv.getContext('2d');
    const w = ud.cv.width;
    const h = ud.cv.height;
    g.clearRect(0, 0, w, h);
    g.font = '800 20px ' + FONT;
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.lineWidth = 5;
    g.strokeStyle = '#000';
    g.strokeText(name, w / 2, 20);
    g.fillStyle = e.type === 'ALIEN' ? (e.tier === 'elite' ? '#ffd700' : '#ffb3c0') : '#ffb3c0';
    g.fillText(name, w / 2, 20);
    const bw = 150;
    const bx = (w - bw) / 2;
    g.fillStyle = '#000';
    g.fillRect(bx - 3, 26, bw + 6, lq >= 0 ? 24 : 16);
    g.fillStyle = '#3a0a14';
    g.fillRect(bx, 29, bw, 10);
    g.fillStyle = '#ff2a55';
    g.fillRect(bx, 29, (bw * hpQ) / 24, 10);
    if (lq >= 0) {
      g.fillStyle = '#05303a';
      g.fillRect(bx, 41, bw, 6);
      g.fillStyle = '#00f0ff';
      g.fillRect(bx, 41, (bw * lq) / 12, 6);
    }
    ud.tex.needsUpdate = true;
  }

  // ---------- 粒子 ----------
  function buildParticles() {
    const N = 900;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3);
    const col = new Float32Array(N * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.34, map: S.glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false }));
    pts.frustumCulled = false;
    S.scene.add(pts);
    const list = [];
    for (let i = 0; i < N; i++) list.push({ life: 0, max: 1, x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, r: 0, g: 0, b: 0 });
    return { N, geo, pos, col, list, cursor: 0 };
  }

  function emit(x, y, z, color, n, speed) {
    const P = S.particles;
    const c = colorOf(color);
    for (let i = 0; i < n; i++) {
      const p = P.list[P.cursor++ % P.N];
      const a = Math.random() * Math.PI * 2;
      const up = Math.random() * 0.9 - 0.15;
      const sp = (speed / U) * (0.35 + Math.random() * 0.75);
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.cos(a) * sp * (1 - Math.abs(up) * 0.4);
      p.vz = Math.sin(a) * sp * (1 - Math.abs(up) * 0.4);
      p.vy = up * sp * 1.1 + 2;
      p.max = p.life = 0.3 + Math.random() * 0.5;
      p.r = c.r;
      p.g = c.g;
      p.b = c.b;
    }
  }

  function updateParticles(dt) {
    const P = S.particles;
    for (let i = 0; i < P.N; i++) {
      const p = P.list[i];
      if (p.life > 0) {
        p.life -= dt;
        p.vy -= 12 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.y < 0.05) {
          p.y = 0.05;
          p.vy *= -0.3;
          p.vx *= 0.6;
          p.vz *= 0.6;
        }
        const k = Math.max(0, p.life / p.max);
        P.pos[i * 3] = p.x;
        P.pos[i * 3 + 1] = p.y;
        P.pos[i * 3 + 2] = p.z;
        P.col[i * 3] = p.r * k;
        P.col[i * 3 + 1] = p.g * k;
        P.col[i * 3 + 2] = p.b * k;
      } else {
        P.pos[i * 3 + 1] = -999;
      }
    }
    P.geo.attributes.position.needsUpdate = true;
    P.geo.attributes.color.needsUpdate = true;
  }

  // ---------- 初始化 ----------
  function init(canvas, m) {
    THREE = window.THREE;
    if (!THREE) throw new Error('Three.js 尚未載入');
    dispose();
    const tier = GZ.MapFx.detectTier();
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: tier.name !== 'low', powerPreference: 'high-performance' });
    probeMSAA(renderer);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, tier.pr));
    renderer.shadowMap.enabled = tier.shadow > 0;
    // 陰影策略：只有月亮投影；點燈永不投影。low 關；med Basic；high PCFSoft。
    renderer.shadowMap.type = tier.shadowType === 'basic' ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // 高檔略降曝光，避免霓虹／螢幕 ACES 爆白；低檔略抬以保可讀
    renderer.toneMappingExposure = tier.name === 'high' ? 0.98 : tier.name === 'med' ? 1.02 : 1.06;
    const scene = new THREE.Scene();
    const FOG = colorOf('#1a1830');
    scene.background = FOG.clone();
    // 略降基礎密度，遠景城市／地平線霓虹可讀；暴雨仍由 mapFx fogBoost 拉高
    scene.fog = new THREE.FogExp2(FOG.getHex(), 0.0088);
    const camera = new THREE.PerspectiveCamera(GZ.Control.CAM.fov, 1, 0.1, 480);
    const hemi = new THREE.HemisphereLight(0x6f84c8, 0x3a2830, 1.35);
    const moon = new THREE.DirectionalLight(0xa9c0ff, 1.9);
    moon.castShadow = tier.shadow > 0;
    if (tier.shadow > 0) moon.shadow.mapSize.set(tier.shadow, tier.shadow);
    const sc = moon.shadow.camera;
    sc.left = sc.bottom = -42;
    sc.right = sc.top = 42;
    sc.near = 1;
    sc.far = 140;
    moon.shadow.bias = -0.0006;
    moon.shadow.normalBias = 0.04;
    scene.add(hemi, moon, moon.target);
    const flashLight = new THREE.PointLight(0x7df9ff, 0, 18, 2);
    flashLight.castShadow = false;
    scene.add(flashLight);
    const keyLight = new THREE.PointLight(0xffc592, 0, 9, 2);
    keyLight.castShadow = false;
    const rimLight = new THREE.PointLight(0x8fd4ff, 0, 8, 2);
    rimLight.castShadow = false;
    // 臉部柔 fill：極弱暖光，抬皮膚可讀、唔抬橡膠爆亮
    const fillLight = new THREE.PointLight(0xffd8b8, 0, 6, 2.2);
    fillLight.castShadow = false;
    scene.add(keyLight);
    // 低檔省一盞角色 rim，用半球光補冷邊
    if (tier.charRim) scene.add(rimLight);
    if (tier.name !== 'low') scene.add(fillLight);

    S = {
      renderer,
      scene,
      camera,
      tier,
      hemi,
      moon,
      flashLight,
      keyLight,
      rimLight,
      fillLight,
      glowTex: glowTexture(),
      suitEnv: makeSuitEnv(renderer),
      views: new Map(),
      projViews: new Map(),
      shardViews: new Map(),
      fxViews: new Map(),
      seenFx: new WeakSet(),
      fog: FOG,
      m,
      camState: { fov: GZ.Control.CAM.fov, shake: 0 },
      lastPos: new Map(),
      w: 1,
      h: 1,
    };
    S.particles = buildParticles();
    S.fx = GZ.MapFx.build(THREE, m.map, scene, { renderer, tier, hemi, moon });
    S.world = { world: S.fx.world, ball: S.fx.ball, starPts: S.fx.starPts };
    resetPerfGate(tier.name);
    addLabels(m.map, S.fx.world);

    const zmat = new THREE.MeshBasicMaterial({
      map: canvasTex(64, 256, (g, ww, hh) => {
        const gr = g.createLinearGradient(0, 0, 0, hh);
        gr.addColorStop(0, 'rgba(0,240,255,0)');
        gr.addColorStop(0.55, 'rgba(0,240,255,0.05)');
        gr.addColorStop(0.9, 'rgba(0,240,255,0.55)');
        gr.addColorStop(1, 'rgba(120,255,255,0.95)');
        g.fillStyle = gr;
        g.fillRect(0, 0, ww, hh);
        g.globalCompositeOperation = 'destination-out';
        for (let x = 0; x < ww; x += 16) {
          g.fillStyle = 'rgba(0,0,0,0.55)';
          g.fillRect(x, 0, 11, hh);
        }
      }),
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    zmat.map.wrapS = THREE.RepeatWrapping;
    zmat.map.wrapT = THREE.RepeatWrapping;
    const zwall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 30, 128, 1, true), zmat);
    zwall.position.y = 15;
    zwall.frustumCulled = false;
    scene.add(zwall);
    const zout = new THREE.Mesh(
      new THREE.RingGeometry(1, 4, 128),
      new THREE.MeshBasicMaterial({ color: colorOf('#ff1a44'), transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false, fog: false })
    );
    zout.rotation.x = -Math.PI / 2;
    zout.position.y = 0.09;
    zout.frustumCulled = false;
    scene.add(zout);
    const znext = new THREE.Mesh(new THREE.RingGeometry(0.985, 1, 128), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false, fog: false }));
    znext.rotation.x = -Math.PI / 2;
    znext.position.y = 0.12;
    znext.frustumCulled = false;
    scene.add(znext);
    S.zone = { zwall, zout, znext, zmat };

    const lock = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 32), new THREE.MeshBasicMaterial({ color: colorOf('#ff2a55'), transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, depthTest: false }));
    lock.rotation.x = -Math.PI / 2;
    lock.visible = false;
    lock.renderOrder = 8;
    scene.add(lock);
    S.lock = lock;
    const dot = new THREE.Mesh(new THREE.RingGeometry(0.6, 1, 24), new THREE.MeshBasicMaterial({ color: colorOf('#00f0ff'), transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, depthTest: false }));
    dot.rotation.x = -Math.PI / 2;
    dot.visible = false;
    dot.renderOrder = 8;
    scene.add(dot);
    S.dot = dot;

    S.bulletGeo = new THREE.CylinderGeometry(1, 1, 1, 6).rotateZ(Math.PI / 2);
    S.tailGeo = new THREE.CylinderGeometry(0, 1, 1, 8, 1, true).rotateZ(Math.PI / 2);
    S.starTex = starTexture();
    resize(window.innerWidth, window.innerHeight);
  }

  function resize(w, h) {
    if (!S) return;
    S.w = w;
    S.h = h;
    S.renderer.setSize(w, h, false);
    S.renderer.domElement.style.width = w + 'px';
    S.renderer.domElement.style.height = h + 'px';
    S.camera.aspect = w / h;
    S.camera.updateProjectionMatrix();
  }

  // ---------- 每幀同步 ----------
  const P3 = (x, h, y) => [x / U, h, y / U];

  function syncHunter(e, m, t, dt) {
    let v = S.views.get(e);
    if (!v) {
      v = buildHunter(e);
      S.views.set(e, v);
    }
    v.seen = true;
    if (!v.glbSettled) {
      upgradeHunter(v, e);
      if (glbReady()) v.glbSettled = true;
    }
    const root = v.root;
    const vh = e.st.vehicle;
    const mechOn = !!(vh && vh.id === 'gantz_mech');
    const bikeOn = !!(vh && vh.id === 'gantz_bike');
    const flyOn = !!(vh && vh.id === 'flying_bike');
    const alive = e.alive;
    const dead = !alive ? m.t - (e.diedAt != null ? e.diedAt : m.t) : 0;
    const vis = alive || dead < 4;
    root.visible = vis;
    v.shadow.visible = alive;
    v.marks.visible = false;
    v.mring.visible = false;
    if (!vis) {
      v.label.visible = false;
      return;
    }
    let alpha = 1;
    if (e.st.stealthUntil > m.t) alpha = e.isPlayer ? 0.32 : m.canSee(m.player, e) ? 0.4 : 0.0;
    if (e.isPlayer && S.m && S.m.aim) alpha *= clamp(((S.m.aim.boomK || 1) - 0.3) / 0.35, 0.1, 1);
    v.fadeMats.forEach((mt) => {
      mt.opacity = alpha;
      mt.transparent = alpha < 1;
    });
    root.visible = vis && (alpha > 0.02 || e.isPlayer);

    const sc = mechOn ? e.scale * 0.95 : e.scale;
    root.scale.setScalar(sc);
    const hover = flyOn ? 1.1 + Math.sin(t * 3 + e.x) * 0.12 : 0;
    const jz = e.alive ? e.z || 0 : 0;
    root.position.set(e.x / U, hover + jz, e.y / U);
    root.rotation.y = -e.facing;
    v.shadow.position.set(e.x / U, 0.03, e.y / U);
    v.shadow.scale.setScalar(e.r / U * 1.5 * (flyOn ? 1.3 : 1) * (1 - clamp(jz * 0.12, 0, 0.35)));

    v.human.visible = !mechOn;
    v.mech.visible = mechOn;
    v.bike.visible = bikeOn;
    v.fly.visible = flyOn;

    const sp = Math.hypot(e.vx || 0, e.vy || 0);
    v.phase += dt * (3 + sp / 28);
    const swing = Math.sin(v.phase) * clamp(sp / 150, 0, 1) * 0.9;
    const bob = v.mixer ? 0 : Math.abs(Math.sin(v.phase)) * clamp(sp / 200, 0, 1) * 0.07;
    const seated = bikeOn || flyOn;
    v.human.position.y = bob + (seated ? 0.45 : 0);
    if (seated) {
      v.legL.rotation.z = 1.25;
      v.legR.rotation.z = 1.25;
    } else {
      v.legL.rotation.z = swing;
      v.legR.rotation.z = -swing;
    }
    const aimUp = e.isPlayer ? S.m.aim.pitch : 0;
    const spec = e.loadout.primaryWeaponId;
    const melee = spec === 'gantz_sword' || e.loadout.suitId === 'hard_suit';
    const hasTarget = e.isPlayer ? S.m.input.fire || e.attackFacing : !!e.target && e.target.alive;
    const armUp = melee ? (hasTarget ? 1.9 + Math.sin(t * 22) * 0.5 * (e.attackFacing ? 1 : 0) : 0.3) : hasTarget || e.isPlayer ? Math.PI / 2 + aimUp * 0.9 : 0.25 + swing * 0.3;
    v.armR.rotation.z = armUp;
    v.armL.rotation.z = melee ? (hasTarget ? 0.4 : -swing * 0.8) : hasTarget || e.isPlayer ? Math.PI / 2 - 0.15 + aimUp * 0.9 : -swing * 0.8;
    v.armL.rotation.y = hasTarget || e.isPlayer ? 0.35 : 0;
    v.torso.rotation.z = -clamp(sp / 300, 0, 0.3) * 0.5 - (e.attackFacing ? 0.08 : 0);
    v.torso.rotation.x = 0;
    v.head.rotation.z = e.isPlayer ? -aimUp * 0.5 : 0;
    let mo = null;
    if (alive) {
      if (v.hasMotion) {
        const aimed = e.isPlayer ? !!(S.m.input.fire || S.m.input.ads || S.m.aim.ent) : hasTarget;
        mo = driveHunterAnim(v, e, m, dt, sp, { melee, hasTarget, aimed, aimUp });
      } else driveMixer(v, dt, clamp(sp / 150, 0, 1));
    }
    if (v.wpn.userData.blade) {
      const swinging = e.attackFacing || e.dash;
      v.wpn.userData.blade.scale.x = lerp(v.wpn.userData.blade.scale.x, swinging ? 1 : 0.55, 0.3);
    }
    if (mechOn) {
      const legs = v.mech.userData.legs;
      legs[0].rotation.z = swing * 0.6;
      legs[1].rotation.z = -swing * 0.6;
      v.mech.position.y = Math.abs(Math.sin(v.phase)) * 0.12 * clamp(sp / 150, 0, 1);
    }
    if (flyOn) root.rotation.z = clamp(sp / 400, 0, 0.35) * -1;
    else root.rotation.z = 0;
    const hq = v.human.quaternion;
    if (mo && (mo.dw > 0.01 || e.dodge)) {
      if (e.dodge) v.dodgeDir = e.dodge.dir;
      const rel = (v.dodgeDir || 0) - e.facing;
      const p = clamp(mo.dodgeRoll, 0, 1);
      const eased = p * p * (3 - 2 * p);
      if (!v.rollAxis) {
        v.rollAxis = new THREE.Vector3();
        v.rollPivot = new THREE.Vector3(0, 0.85, 0);
      }
      v.rollAxis.set(Math.sin(rel), 0, -Math.cos(rel));
      hq.setFromAxisAngle(v.rollAxis, Math.PI * 2 * eased);
      v.human.position.x = 0;
      v.human.position.z = 0;
      v.rollPivot.set(0, 0.85, 0).applyQuaternion(hq);
      v.human.position.y += 0.85 - v.rollPivot.y - 0.2 * Math.sin(Math.PI * p);
      v.human.position.x -= v.rollPivot.x;
      v.human.position.z -= v.rollPivot.z;
      v.rollActive = true;
    } else if (v.rollActive) {
      hq.identity();
      v.human.position.x = 0;
      v.human.position.z = 0;
      v.rollActive = false;
    } else if (e.dodge && !v.hasMotion) {
      root.rotation.z = -0.6;
      v.human.position.y = -0.25;
    }

    if (!alive) {
      const k = clamp(dead / 0.5, 0, 1);
      root.rotation.z = -Math.PI / 2 * k;
      root.position.y = -0.05 * k;
      v.fadeMats.forEach((mt) => {
        mt.transparent = true;
        mt.opacity = clamp(1 - (dead - 2.5) / 1.5, 0, 1);
      });
    }

    if (alive) {
      // 倒地：整個人向前／受擊方向趴低，起身時彈返
      if (e.downUntil && m.t < e.downUntil) {
        const total = Math.max(0.2, (e.downUntil - (e.downAt || e.downUntil - 0.9)));
        const elapsed = m.t - (e.downAt || m.t);
        const getup = 0.35;
        let pose = 1;
        if (elapsed < 0.12) pose = clamp(elapsed / 0.12, 0, 1);
        else if (e.downUntil - m.t < getup) pose = clamp((e.downUntil - m.t) / getup, 0, 1);
        const tip = -Math.PI / 2 * 0.92 * pose;
        root.rotation.z += tip * Math.cos((e.hitDir || 0) - e.facing);
        root.rotation.x += tip * 0.15;
        root.position.y = Math.min(root.position.y, 0.08 + 0.12 * (1 - pose));
      }
      hitReact(e, root, sc);
      const kk = clamp(1 - (m.t - (e.kickAt || -9)) / 0.13, 0, 1) * (e.kickPow || 1);
      if (v.wpnOnSocket && v.glbWpn) {
        // 刀握持：刃略前傾、貼手；揮砍時沿 socket 滾轉，唔係亂甩
        if (melee) {
          v.wpn.position.set(0.02, 0.01, 0.04);
          const swing = e.attackFacing || e.dash ? Math.sin(t * 20) * 0.85 : 0;
          v.wpn.rotation.set(-0.35 + swing * 0.15, 0.15, 0.55 + swing);
        } else {
          v.wpn.position.set(0, 0, -kk * 0.1);
          v.wpn.rotation.x = -kk * 0.12;
        }
        if (kk > 0 && !melee) {
          v.torso.rotation.z -= kk * 0.1;
        }
      } else if (kk > 0 && !melee) {
        v.wpn.position.y = (v.wpnOnSocket ? 0 : -0.68) + kk * 0.2;
        v.armR.rotation.z += kk * 0.22;
        v.armL.rotation.z += kk * 0.16;
        v.torso.rotation.z -= kk * 0.1;
      } else v.wpn.position.y = v.wpnOnSocket ? 0 : -0.68;
    }
    const f = clamp(e.flash / (e.flashMax || 0.12), 0, 1);
    const ft = FLASH_TINT[e.flashTint] || FLASH_TINT.white;
    v.flashMats.forEach((mt) => mt.emissive.setRGB(f * ft[0], f * ft[1], f * ft[2]));
    if (v.glbFlash) applyFlash(v.glbFlash, f * ft[0], f * ft[1], f * ft[2]);

    const labelVis = alive && !e.isPlayer && alpha > 0.1 && dist3(e) < 62;
    v.label.visible = labelVis;
    if (labelVis) {
      drawLabel(v, e, m, 'Lv' + e.level + ' ' + e.name);
      v.label.position.set(e.x / U, (mechOn ? 5.8 : 2.45) * (e.scale > 1 && !mechOn ? e.scale : 1) + hover, e.y / U);
    }
    if (e.marks.length && alive) {
      v.marks.visible = true;
      v.mring.visible = true;
      v.marks.position.set(e.x / U, 2.9 * sc, e.y / U);
      v.marks.rotation.y = t * 3;
      const left = Math.max(0, e.marks[0].at - m.t);
      v.mring.position.set(e.x / U, 0.1, e.y / U);
      v.mring.scale.setScalar((e.r / U + 0.3) * (0.7 + left));
      v.mring.material.opacity = 0.9;
    }
    if (e.st.rootUntil > m.t && alive) {
      emitMaybe(e, '#ffd700');
    }
    // 破損後持續藍液滴漏（低畫質仍可見，機率略降）
    if (alive && e.liquidMax > 0 && e.liquid <= 0) {
      const rate = S.tier && S.tier.name === 'low' ? 0.22 : 0.4;
      if (Math.random() < rate) {
        const side = (Math.random() - 0.5) * 0.45;
        emit(e.x / U + side, 1.15 + Math.random() * 0.55, e.y / U + side * 0.4, '#00f0ff', S.tier && S.tier.name === 'low' ? 1 : 2, 45);
      }
      if (e.isPlayer && e.flashTint !== 'cyan' && Math.random() < 0.08) {
        e.flashTint = 'cyan';
        e.flashMax = 0.08;
        e.flash = 0.08;
      }
    }
  }

  function dist3(e) {
    const p = S.m.player;
    return Math.hypot(e.x - p.x, e.y - p.y) / U;
  }

  function emitMaybe(e, color) {
    if (Math.random() < 0.15) emit(e.x / U, 1.6, e.y / U, color, 1, 60);
  }

  function syncAlien(a, m, t, dt) {
    let v = S.views.get(a);
    if (!v) {
      v = buildAlien(a);
      S.views.set(a, v);
    }
    v.seen = true;
    if (!v.glbSettled) {
      upgradeAlien(v, a);
      if (glbReady()) v.glbSettled = true;
    }
    const alive = a.alive;
    const dead = !alive ? m.t - (a.deadAt || m.t) : 0;
    const vis = alive || dead < 0.5;
    v.root.visible = vis;
    v.shadow.visible = alive;
    v.warn.visible = false;
    v.warnRing.visible = false;
    v.marks.visible = false;
    if (!vis) {
      v.label.visible = false;
      return;
    }
    const sp = Math.hypot(a.vx || 0, a.vy || 0);
    v.phase += dt * (4 + sp / 25);
    const wob = Math.sin(v.phase) * 0.06;
    const wind = a.ai && a.ai.windup ? clamp(1 - (a.ai.windup.at - m.t) / 0.5, 0, 1) : 0;
    v.root.position.set(a.x / U, Math.abs(Math.sin(v.phase)) * 0.08 * clamp(sp / 80, 0, 1), a.y / U);
    v.root.rotation.y = -a.facing;
    v.root.rotation.z = alive ? wob - wind * 0.35 : -Math.PI / 2 * clamp(dead / 0.3, 0, 1);
    const s = v.scale * (alive ? 1 + wind * 0.12 : Math.max(0.01, 1 - dead * 2));
    v.root.scale.setScalar(s);
    v.shadow.position.set(a.x / U, 0.03, a.y / U);
    if (alive) hitReact(a, v.root, s);
    const f = clamp(a.flash / (a.flashMax || 0.12), 0, 1);
    const ft = FLASH_TINT[a.flashTint] || FLASH_TINT.white;
    const wf = Math.max(f, wind * 0.6);
    const fr = Math.max(f * ft[0], wf);
    const fg = Math.max(f * ft[1], wf * (1 - wind * 0.7));
    const fb = Math.max(f * ft[2], wf * (1 - wind * 0.7));
    v.flashMats.forEach((mt) => mt.emissive.setRGB(fr, fg, fb));
    if (v.glbFlash) applyFlash(v.glbFlash, fr, fg, fb);
    if (alive) driveMixer(v, dt, clamp(sp / 80, 0, 1));
    const near = dist3(a) < 40;
    v.label.visible = alive && a.hp < a.maxHp && near;
    if (v.label.visible) {
      drawLabel(v, a, m, a.name);
      v.label.position.set(a.x / U, a.r / U * 3.4 + 0.6, a.y / U);
    }
    if (wind > 0 && alive) {
      v.warn.visible = true;
      v.warn.position.set(a.x / U, a.r / U * 3.2 + 1.2, a.y / U);
      v.warnRing.visible = true;
      v.warnRing.position.set(a.x / U, 0.07, a.y / U);
      const rr = (a.def_.attackRange + a.r) / U + 0.4;
      v.warnRing.scale.setScalar(rr * (0.5 + wind * 0.6));
      v.warnRing.material.opacity = 0.35 + wind * 0.55;
    }
    if (a.marks.length && alive) {
      v.marks.visible = true;
      v.marks.position.set(a.x / U, a.r / U * 3 + 0.8, a.y / U);
      v.marks.rotation.y = t * 3;
    }
    if (a.st.rootUntil > m.t && alive) emitMaybe(a, '#ffd700');
  }

  function syncProjectiles(m) {
    const seen = new Set();
    for (const p of m.projectiles) {
      let v = S.projViews.get(p);
      if (!v) {
        v = new THREE.Group();
        if (p.kind === 'xshot') {
          const a = box(1.0, 0.1, 0.1, basic('#00f0ff'));
          const b = box(0.1, 0.1, 1.0, basic('#00f0ff'));
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: S.glowTex, color: 0x00f0ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
          halo.scale.set(1.8, 1.8, 1);
          v.add(a, b, halo);
          v.userData.spin = [a, b];
        } else {
          const col = p.color || '#7df9ff';
          const core = new THREE.Mesh(S.bulletGeo, basic('#ffffff'));
          core.scale.set(0.7, 0.07, 0.07);
          const halo = new THREE.Mesh(S.bulletGeo, glowMat(col, 0.65));
          halo.scale.set(0.95, 0.2, 0.2);
          const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: S.glowTex, color: colorOf(col), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
          head.scale.set(1.0 + p.r * 0.05, 1.0 + p.r * 0.05, 1);
          head.position.x = 0.7;
          const tl = clamp((Math.hypot(p.vx, p.vy) / U) * GZ.Types.FEEL.trail.len, GZ.Types.FEEL.trail.minLen, GZ.Types.FEEL.trail.maxLen);
          const tail = new THREE.Mesh(S.tailGeo, glowMat(col, 0.55));
          const tw = 0.1 + p.r * 0.014;
          tail.scale.set(tl, tw, tw);
          tail.position.x = -tl / 2 + 0.25;
          const tailCore = new THREE.Mesh(S.tailGeo, glowMat('#ffffff', 0.7));
          tailCore.scale.set(tl * 0.7, tw * 0.35, tw * 0.35);
          tailCore.position.x = -tl * 0.35 + 0.25;
          v.add(core, halo, head, tail, tailCore);
        }
        v.rotation.order = 'YZX';
        S.scene.add(v);
        S.projViews.set(p, v);
      }
      seen.add(p);
      const hs = Math.hypot(p.vx, p.vy) || 1;
      v.position.set(p.x / U, p.z != null ? p.z : 1.2, p.y / U);
      v.rotation.y = -Math.atan2(p.vy, p.vx);
      v.rotation.z = p.vz != null ? Math.atan2(p.vz, hs / U) : 0;
      if (v.userData.spin) v.rotation.x += 0.4;
    }
    for (const [p, v] of S.projViews) {
      if (!seen.has(p)) {
        S.scene.remove(v);
        v.traverse((o) => {
          if (o.material && o.material.dispose) o.material.dispose();
        });
        S.projViews.delete(p);
      }
    }
  }

  function syncShards(m, t) {
    const seen = new Set();
    for (const s of m.shards) {
      let v = S.shardViews.get(s);
      if (!v) {
        v = new THREE.Group();
        const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.28), basic('#00f0ff'));
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: S.glowTex, color: 0x00f0ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
        halo.scale.set(1.3, 1.3, 1);
        v.add(gem, halo);
        v.userData.gem = gem;
        S.scene.add(v);
        S.shardViews.set(s, v);
      }
      seen.add(s);
      v.position.set(s.x / U, 0.75 + Math.sin(t * 4 + s.x) * 0.12, s.y / U);
      v.userData.gem.rotation.y = t * 3 + s.x;
    }
    for (const [s, v] of S.shardViews) {
      if (!seen.has(s)) {
        S.scene.remove(v);
        S.shardViews.delete(s);
      }
    }
  }

  function makeFx(f, m) {
    const g = new THREE.Group();
    const add = (o) => {
      g.add(o);
      return o;
    };
    if (f.k === 'ring') {
      const mt = glowMat(f.color, 1);
      mt.side = THREE.DoubleSide;
      const r = add(new THREE.Mesh(new THREE.RingGeometry(0.88, 1, 48), mt));
      r.rotation.x = -Math.PI / 2;
      g.position.set(f.x / U, 0.1, f.y / U);
    } else if (f.k === 'beam') {
      const len = Math.hypot(f.x2 - f.x1, f.y2 - f.y1) / U;
      const a = new THREE.Vector3(f.x1 / U, (f.h1 || 30) / U, f.y1 / U);
      const b = new THREE.Vector3(f.x2 / U, (f.h2 || 30) / U, f.y2 / U);
      const L = a.distanceTo(b);
      const cg = new THREE.CylinderGeometry(1, 1, 1, 8).rotateX(Math.PI / 2);
      const halo = add(new THREE.Mesh(cg, glowMat(f.color, 0.7)));
      const core = add(new THREE.Mesh(cg, basic('#ffffff')));
      const rad = Math.max(0.07, f.w / U / 2);
      halo.scale.set(rad * 1.6, rad * 1.6, L);
      core.scale.set(rad * 0.5, rad * 0.5, L);
      g.position.copy(a).lerp(b, 0.5);
      g.lookAt(b);
      g.userData = { rad, len };
      emit(b.x, b.y, b.z, f.color, 8, 160);
    } else if (f.k === 'slash') {
      const arc = f.arc || 2;
      const R = f.r / U;
      const geo = new THREE.RingGeometry(R * 0.35, R, 28, 1, -arc / 2, arc);
      const mt = glowMat('#e8f6ff', 0.9);
      mt.side = THREE.DoubleSide;
      const sl = add(new THREE.Mesh(geo, mt));
      sl.rotation.x = -Math.PI / 2;
      const mt2 = glowMat('#ffffff', 1);
      mt2.side = THREE.DoubleSide;
      const edge = add(new THREE.Mesh(new THREE.RingGeometry(R * 0.93, R * 1.02, 28, 1, -arc / 2, arc), mt2));
      edge.rotation.x = -Math.PI / 2;
      g.userData = { R };
    } else if (f.k === 'gravity') {
      const R = f.r / U;
      const mt = glowMat(f.charge ? '#ffd700' : '#9a3cff', 0.5);
      mt.side = THREE.DoubleSide;
      const disc = add(new THREE.Mesh(new THREE.CircleGeometry(1, 48), mt));
      disc.rotation.x = -Math.PI / 2;
      const ring = add(new THREE.Mesh(new THREE.RingGeometry(0.95, 1, 48), glowMat('#ffd700', 1)));
      ring.rotation.x = -Math.PI / 2;
      ring.material.side = THREE.DoubleSide;
      const slab = add(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.6, 32), glowMat('#c58bff', 0.6)));
      g.position.set(f.x / U, 0.1, f.y / U);
      g.userData = { disc, ring, slab, R };
    } else if (f.k === 'telegraph') {
      const warn = f.color || '#ff2a2a';
      if (f.shape === 'circle') {
        const R = f.r / U;
        const fill = add(new THREE.Mesh(new THREE.CircleGeometry(1, 40), glowMat(warn, 0.35)));
        const edge = add(new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 40), glowMat(warn, 0.95)));
        fill.rotation.x = edge.rotation.x = -Math.PI / 2;
        fill.material.side = edge.material.side = THREE.DoubleSide;
        edge.scale.setScalar(R);
        g.position.set(f.x / U, 0.12, f.y / U);
        g.userData = { fill, edge, R };
      } else {
        const len = Math.hypot(f.x2 - f.x1, f.y2 - f.y1) / U;
        const w = f.w / U;
        const box = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
        const fill = add(new THREE.Mesh(box, glowMat(warn, 0.4)));
        const edge = add(new THREE.Mesh(box, glowMat(warn, 0.9)));
        fill.material.side = edge.material.side = THREE.DoubleSide;
        edge.scale.set(w, 1, len);
        g.position.set((f.x1 + f.x2) / 2 / U, 0.12, (f.y1 + f.y2) / 2 / U);
        g.rotation.y = -Math.atan2(f.y2 - f.y1, f.x2 - f.x1) + Math.PI / 2;
        g.userData = { fill, edge, len, w };
      }
    } else if (f.k === 'tether') {
      const cg = new THREE.CylinderGeometry(0.05, 0.05, 1, 6).rotateX(Math.PI / 2);
      add(new THREE.Mesh(cg, glowMat('#ffd700', 0.9)));
    } else if (f.k === 'ycapture') {
      const beam = add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1, 6).rotateX(Math.PI / 2), glowMat('#ffd700', 0.95)));
      const ringMt = glowMat('#ffd700', 0.9);
      ringMt.side = THREE.DoubleSide;
      const ring = add(new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), ringMt));
      ring.rotation.x = -Math.PI / 2;
      const coreMt = glowMat('#ffffff', 0.85);
      coreMt.side = THREE.DoubleSide;
      const core = add(new THREE.Mesh(new THREE.RingGeometry(0.55, 0.7, 32), coreMt));
      core.rotation.x = -Math.PI / 2;
      g.userData = { beam, ring, core };
    } else if (f.k === 'ycaptureDone') {
      const mt = glowMat('#ffd700', 1);
      mt.side = THREE.DoubleSide;
      const ring = add(new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 48), mt));
      ring.rotation.x = -Math.PI / 2;
      const pillar = add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.55, 1, 12), glowMat('#00f0ff', 0.8)));
      g.position.set(f.x / U, 0.12, f.y / U);
      g.userData = { ring, pillar, R: (f.r || 80) / U };
      emit(f.x / U, 1.2, f.y / U, '#ffd700', 18, 220);
    } else if (f.k === 'text' || f.k === 'sfx') {
      const italic = f.k === 'sfx';
      const px = italic ? 72 : 54;
      const ts = textSprite(f.text, f.color, italic, px);
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: ts.tex, transparent: true, depthTest: false, depthWrite: false, fog: false, rotation: f.rot || 0 }));
      spr.renderOrder = 10;
      add(spr);
      const hw = italic ? f.size * 0.05 : f.size * 0.062;
      g.userData = { spr, aspect: ts.aspect, hw };
    } else if (f.k === 'spark') {
      const spr = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: S.glowTex, color: colorOf(f.color), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })));
      g.userData = { spr };
      g.position.set(f.x / U, (f.h != null ? f.h : 30) / U, f.y / U);
      emit(f.x / U, (f.h != null ? f.h : 30) / U, f.y / U, f.color, 6, 150);
    } else if (f.k === 'burst') {
      emit(f.x / U, f.h / U, f.y / U, f.color, f.n, f.speed);
      return null;
    } else if (f.k === 'leak') {
      // 藍液洩漏：向下滴落粒子；?q=low 仍用同一粒子池，數量保守
      const ox = (f.owner && f.owner.x != null ? f.owner.x : f.x) / U;
      const oz = (f.owner && f.owner.y != null ? f.owner.y : f.y) / U;
      const hy = ((f.h != null ? f.h : 40) / U) * 0.55 + 0.9;
      const n = S.tier && S.tier.name === 'low' ? 4 : 8;
      const c = colorOf('#00f0ff');
      for (let i = 0; i < n; i++) {
        const p = S.particles.list[S.particles.cursor++ % S.particles.N];
        const a = Math.random() * Math.PI * 2;
        const rad = 0.08 + Math.random() * 0.28;
        p.life = p.max = 0.35 + Math.random() * 0.45;
        p.x = ox + Math.cos(a) * rad;
        p.y = hy + Math.random() * 0.35;
        p.z = oz + Math.sin(a) * rad;
        p.vx = (Math.random() - 0.5) * 0.35;
        p.vy = -1.2 - Math.random() * 1.6;
        p.vz = (Math.random() - 0.5) * 0.35;
        p.r = c.r;
        p.g = c.g;
        p.b = c.b;
      }
      return null;
    } else if (f.k === 'afterimage') {
      const mt = glowMat('#00f0ff', 0.45);
      const bd = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.1, 4, 8), mt));
      bd.position.y = 1.0;
      g.position.set(f.x / U, 0, f.y / U);
      g.rotation.y = -f.facing;
    } else if (f.k === 'muzzle') {
      const spr = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: S.glowTex, color: 0xfff1b0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })));
      spr.scale.set(1.8, 1.8, 1);
      const star = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: S.starTex, color: 0xffd36a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, rotation: Math.random() * 3 })));
      g.userData = { spr, star, big: f.big ? 1.45 : 1 };
    } else {
      return null;
    }
    S.scene.add(g);
    return g;
  }

  function updateFx(f, g, m) {
    const k = f.life !== undefined ? Math.max(0, f.life / f.max) : 1;
    const ud = g.userData;
    switch (f.k) {
      case 'ring': {
        const r = (f.r / U) * (1.2 - k * 0.55) + 0.2;
        g.scale.setScalar(r);
        g.children[0].material.opacity = k;
        break;
      }
      case 'beam':
        g.children.forEach((c) => (c.material.opacity = c.material.transparent ? k * 0.7 : 1));
        g.children[1].visible = k > 0.15;
        g.children[0].scale.x = g.children[0].scale.y = ud.rad * 1.6 * (0.4 + k);
        break;
      case 'slash': {
        const o = f.owner;
        if (o) g.position.set(o.x / U, 1.15, o.y / U);
        else g.position.set(f.x / U, 1.15, f.y / U);
        g.rotation.y = -f.ang;
        g.scale.setScalar(0.8 + (1 - k) * 0.35);
        g.children.forEach((c) => (c.material.opacity = k));
        break;
      }
      case 'gravity': {
        const prog = 1 - k;
        const { disc, ring, slab, R } = ud;
        if (f.charge) {
          disc.scale.setScalar(R * prog);
          disc.material.opacity = 0.2 + prog * 0.3;
          ring.scale.setScalar(R);
          slab.position.y = 14 * k + 0.4;
          slab.scale.set(R * 0.9, 1, R * 0.9);
          slab.material.opacity = 0.25 + prog * 0.3;
        } else {
          disc.scale.setScalar(R * (1 - 0.1 * prog));
          disc.material.opacity = k * 0.8;
          ring.scale.setScalar(R * (1 + prog * 0.25));
          ring.material.opacity = k;
          slab.position.y = 0.3 + 5 * prog;
          slab.scale.set(R, 1, R);
          slab.material.opacity = k * 0.4;
        }
        break;
      }
      case 'telegraph': {
        const prog = 1 - k;
        const pulse = 0.7 + 0.3 * Math.sin(prog * 38);
        ud.edge.material.opacity = pulse;
        if (f.shape === 'circle') {
          ud.fill.scale.setScalar(ud.R * Math.max(0.05, prog));
          ud.fill.material.opacity = 0.2 + prog * 0.5;
        } else {
          ud.fill.scale.set(ud.w, 1, ud.len * Math.max(0.05, prog));
          ud.fill.position.z = -ud.len / 2 * (1 - Math.max(0.05, prog));
          ud.fill.material.opacity = 0.25 + prog * 0.5;
        }
        break;
      }
      case 'tether': {
        const a = new THREE.Vector3(f.a.x / U, 1.2, f.a.y / U);
        const b = new THREE.Vector3(f.b.x / U, 1.0, f.b.y / U);
        g.position.copy(a).lerp(b, 0.5);
        g.lookAt(b);
        g.children[0].scale.set(1, 1, a.distanceTo(b));
        break;
      }
      case 'ycapture': {
        const aEnt = f.a;
        const bEnt = f.b;
        if (!aEnt || !bEnt) break;
        const a = new THREE.Vector3(aEnt.x / U, 1.35, aEnt.y / U);
        const b = new THREE.Vector3(bEnt.x / U, Math.max(0.9, 1.05 * (bEnt.scale || 1)), bEnt.y / U);
        const prog = f.prog != null ? f.prog : 1 - k;
        const rad = ((f.startR || 78) * (1 - prog) + (f.endR || 16) * prog) / U;
        g.position.set(0, 0, 0);
        ud.beam.position.copy(a).lerp(b, 0.5);
        ud.beam.scale.set(1, 1, Math.max(0.05, a.distanceTo(b)));
        ud.beam.lookAt(b);
        ud.beam.material.opacity = 0.35 + prog * 0.55;
        ud.ring.position.set(b.x, 0.08, b.z);
        ud.ring.scale.setScalar(Math.max(0.12, rad));
        ud.ring.material.opacity = 0.45 + prog * 0.5;
        ud.ring.rotation.z = prog * Math.PI * 2;
        ud.core.position.set(b.x, 0.1, b.z);
        ud.core.scale.setScalar(Math.max(0.08, rad * 0.55));
        ud.core.material.opacity = 0.3 + prog * 0.6;
        break;
      }
      case 'ycaptureDone': {
        const age = 1 - k;
        ud.ring.scale.setScalar(ud.R * (0.35 + age * 1.1));
        ud.ring.material.opacity = k;
        ud.pillar.position.y = 0.4 + age * 3.2;
        ud.pillar.scale.set(1 - age * 0.4, 2.2 + age * 4, 1 - age * 0.4);
        ud.pillar.material.opacity = k * 0.85;
        break;
      }
      case 'text':
      case 'sfx': {
        const age = 1 - k;
        const pop = f.k === 'sfx' ? 1 + Math.max(0, 0.5 - age * 5) * 0.9 : 1 + Math.max(0, 0.25 - age * 3) * 1.2;
        const hh = ud.hw * pop;
        ud.spr.scale.set(hh * ud.aspect, hh, 1);
        ud.spr.material.opacity = Math.min(1, k * 2.2);
        g.position.set(f.x / U, f.h / U, f.y / U);
        break;
      }
      case 'spark': {
        const s = 0.5 + (1 - k) * 1.3;
        ud.spr.scale.set(s, s, 1);
        ud.spr.material.opacity = k;
        break;
      }
      case 'afterimage':
        g.children[0].material.opacity = k * 0.45;
        break;
      case 'muzzle': {
        const o = f.owner;
        const fx = Math.cos(o.facing);
        const fy = Math.sin(o.facing);
        g.position.set((o.x + fx * 26) / U, 1.45 * (o.scale || 1), (o.y + fy * 26) / U + 0.0);
        ud.spr.material.opacity = k;
        const s = (1.1 + (1 - k) * 1.2) * ud.big;
        ud.spr.scale.set(s, s, 1);
        const ss = (1.5 + (1 - k) * 1.1) * ud.big;
        ud.star.scale.set(ss * 1.6, ss * 1.6, 1);
        ud.star.material.opacity = Math.min(1, k * 1.6);
        S.flashLight.position.copy(g.position);
        S.flashLight.intensity = (o.isPlayer ? 30 : 12) * k * ud.big;
        S.flashLightOn = true;
        break;
      }
    }
  }

  function disposeFx(g) {
    S.scene.remove(g);
    g.traverse((o) => {
      if (o.geometry && o.geometry.dispose && o.type !== 'Sprite') o.geometry.dispose();
      if (o.material && o.material.dispose) o.material.dispose();
    });
  }

  function syncFx(m) {
    S.flashLightOn = false;
    const live = new Set();
    for (const f of m.fx) {
      if (f.k === 'burst' || f.k === 'spark') {
        if (!S.seenFx.has(f)) {
          S.seenFx.add(f);
          const g = makeFx(f, m);
          if (g) S.fxViews.set(f, g);
          else continue;
        }
      } else if (!S.fxViews.has(f)) {
        const g = makeFx(f, m);
        if (g) S.fxViews.set(f, g);
        else continue;
      }
      live.add(f);
      const g = S.fxViews.get(f);
      if (g) updateFx(f, g, m);
    }
    for (const [f, g] of S.fxViews) {
      if (!live.has(f)) {
        disposeFx(g);
        S.fxViews.delete(f);
      }
    }
    if (!S.flashLightOn) S.flashLight.intensity = 0;
  }

  function syncZone(m, t) {
    if (m.story) {
      S.zone.zwall.visible = S.zone.zout.visible = S.zone.znext.visible = false;
      return;
    }
    const z = m.zone.cur;
    const r = z.r / U;
    const Z = S.zone;
    Z.zwall.position.x = z.cx / U;
    Z.zwall.position.z = z.cy / U;
    Z.zwall.scale.set(r, 1, r);
    Z.zmat.map.repeat.set(Math.max(4, r * 0.35), 1);
    Z.zmat.map.offset.x = t * 0.015;
    Z.zmat.color.set(m.zone.shrinking ? 0xff4466 : 0x00f0ff);
    Z.zout.position.x = z.cx / U;
    Z.zout.position.z = z.cy / U;
    Z.zout.scale.set(r, r, 1);
    const stages = m.zone.stages;
    const nxt = stages[Math.min(stages.length - 1, m.zone.phaseIdx + 2)];
    const showNext = nxt && !(m.zone.phaseIdx >= m.zone.phases.length - 1 && !m.zone.shrinking);
    Z.znext.visible = !!showNext;
    if (showNext) {
      Z.znext.position.x = nxt.cx / U;
      Z.znext.position.z = nxt.cy / U;
      Z.znext.scale.set(nxt.r / U, nxt.r / U, 1);
    }
  }

  function makeXFrame() {
    const root = new THREE.Group();
    const frame = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color: 0x3ee7ff,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    const laserMat = mat.clone();
    laserMat.color.setHex(0x9af6ff);
    const arm = 0.42;
    const th = 0.07;
    const hw = 0.58;
    const hh = 0.82;
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy]) => {
      const hbar = new THREE.Mesh(new THREE.BoxGeometry(arm, th, th), mat);
      const vbar = new THREE.Mesh(new THREE.BoxGeometry(th, arm, th), mat);
      hbar.position.set(sx * (hw - arm / 2), sy * hh, 0);
      vbar.position.set(sx * hw, sy * (hh - arm / 2), 0);
      frame.add(hbar, vbar);
    });
    const laser = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1, 6), laserMat);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.86, 40), mat);
    ring.rotation.x = -Math.PI / 2;
    laser.frustumCulled = false;
    frame.frustumCulled = false;
    ring.frustumCulled = false;
    root.frustumCulled = false;
    root.add(frame, laser, ring);
    root.visible = false;
    root.userData = { frame, laser, ring, mat, laserMat };
    S.scene.add(root);
    return root;
  }

  function syncXgun(m, t) {
    if (!S.xframes) S.xframes = [];
    const locks = [];
    for (const e of m.entities) {
      if (e.alive && e.xgun && e.xgun.tgt && e.xgun.tgt.alive) locks.push(e);
    }
    while (S.xframes.length < locks.length) S.xframes.push(makeXFrame());
    const va = S._xgA || (S._xgA = new THREE.Vector3());
    const vb = S._xgB || (S._xgB = new THREE.Vector3());
    const vd = S._xgD || (S._xgD = new THREE.Vector3());
    const up = S._xgY || (S._xgY = new THREE.Vector3(0, 1, 0));
    for (let i = 0; i < S.xframes.length; i++) {
      const g = S.xframes[i];
      const e = locks[i];
      if (!e) {
        g.visible = false;
        continue;
      }
      const tgt = e.xgun.tgt;
      const span = Math.max(0.05, e.xgun.until - e.xgun.born);
      const left = clamp((e.xgun.until - m.t) / span, 0, 1);
      const sc = Math.max(1.6, (tgt.r / U) * 2.4 + 0.9);
      const hy = (tgt.type === 'ALIEN' ? tgt.r / U * 1.15 : 1.25) * (tgt.scale || 1);
      g.visible = true;
      g.position.set(0, 0, 0);
      g.quaternion.identity();
      g.scale.set(1, 1, 1);
      const frame = g.userData.frame;
      const ring = g.userData.ring;
      frame.position.set(tgt.x / U, hy, tgt.y / U);
      ring.position.set(tgt.x / U, 0.16, tgt.y / U);
      ring.scale.setScalar(sc * 1.35);
      frame.quaternion.copy(S.camera.quaternion);
      frame.scale.setScalar(sc * (0.86 + left * 0.22) * (1 + Math.sin(t * 16) * 0.035));
      const hot = left < 0.18;
      g.userData.mat.color.setHex(hot ? 0xfff2b0 : 0x3ee7ff);
      g.userData.mat.opacity = hot ? 1 : 0.72 + (1 - left) * 0.25;
      const fx = Math.cos(e.facing);
      const fz = Math.sin(e.facing);
      va.set((e.x + fx * 22) / U, 1.4 * (e.scale || 1), (e.y + fz * 22) / U);
      vb.set(tgt.x / U, hy, tgt.y / U);
      vd.copy(vb).sub(va);
      const len = Math.max(0.05, vd.length());
      const laser = g.userData.laser;
      laser.visible = len > 0.2;
      laser.position.copy(va).add(vb).multiplyScalar(0.5);
      laser.scale.set(1, len, 1);
      if (len > 0.2) laser.quaternion.setFromUnitVectors(up, vd.multiplyScalar(1 / len));
      g.userData.laserMat.opacity = 0.45 + (1 - left) * 0.4;
    }
  }

  function updateCamera(m, t, rdt) {
    const cam = S.camera;
    const CAM = GZ.Control.CAM;
    const A = m.aim;
    const p = m.player;
    const st = S.camState;
    const targetFov = (m.input.ads ? CAM.fovAds : CAM.fov) + m.control.fovKick + (p.st.vehicle ? 6 : 0) + clamp(Math.hypot(m.control.vx, m.control.vy) / 320, 0, 1) * 3;
    st.fov = lerp(st.fov, targetFov, Math.min(1, rdt * 14));
    cam.fov = st.fov;
    cam.updateProjectionMatrix();

    const cp = Math.cos(A.pitch);
    const sp = Math.sin(A.pitch);
    let px = A.camX / U;
    let py = Math.max(0.4, A.camH + (A.jumpZ || 0) * 0.6);
    let pz = A.camY / U;
    const fx = A.dx * cp;
    const fy = sp;
    const fz = A.dy * cp;
    let lx = px + fx * 20;
    let ly = py + fy * 20;
    let lz = pz + fz * 20;
    const head = new THREE.Vector3(p.x / U, 1.5 * Math.min(2, p.scale) + (p.alive ? (A.jumpZ || 0) * 0.6 : 0), p.y / U);

    if (!p.alive) {
      const dead = m.t - (p.diedAt || m.t);
      const ang = A.yaw + Math.PI + dead * 0.35;
      const R = 3.4 + Math.min(dead, 4) * 1.1;
      px = head.x + Math.cos(ang) * R;
      pz = head.z + Math.sin(ang) * R;
      py = 1.7 + Math.min(dead, 4) * 0.7;
      lx = head.x;
      ly = 1.35;
      lz = head.z;
    } else if (m.introLeft > 0) {
      const u = clamp(m.introLeft / 2.2, 0, 1);
      const e = u * u;
      const ang = A.yaw + Math.PI + u * 2.2;
      px = lerp(px, head.x + Math.cos(ang) * 4.2, e);
      pz = lerp(pz, head.z + Math.sin(ang) * 4.2, e);
      py = lerp(py, 1.95, e);
      lx = lerp(lx, head.x, e);
      ly = lerp(ly, 1.45, e);
      lz = lerp(lz, head.z, e);
    }
    const shk = (m.camera.shakeAmt / U) * 0.35;
    cam.position.set(px + (Math.random() - 0.5) * shk, py + (Math.random() - 0.5) * shk, pz + (Math.random() - 0.5) * shk);
    cam.lookAt(lx, ly, lz);
    const dc = S.debugCam;
    if (dc) {
      const a = A.yaw + dc.ang;
      cam.position.set(head.x + Math.cos(a) * dc.dist, dc.h, head.z + Math.sin(a) * dc.dist);
      cam.lookAt(head.x, dc.ty != null ? dc.ty : 1.0, head.z);
      return;
    }
    if (m.control.recoil > 0) cam.rotateX(m.control.recoil * 0.5);
    cam.rotateZ((Math.random() - 0.5) * shk * 0.05);
  }

  function draw(m, t, rdt) {
    if (!S) return;
    S.m = m;
    const dt = Math.min(0.05, rdt || 0.016) * m.timeScale();
    updateCamera(m, t, rdt || 0.016);
    const p = m.player;
    S.moon.position.set(p.x / U - 30, 46, p.y / U + 22);
    S.moon.target.position.set(p.x / U, 0, p.y / U);
    {
      const hx = p.x / U, hz = p.y / U, hy = 1.45 * Math.min(2, p.scale);
      const cx = S.camera.position.x - hx, cz = S.camera.position.z - hz;
      const cl = Math.max(0.001, Math.hypot(cx, cz));
      const nx = cx / cl, nz = cz / cl;
      const near = clamp(1.25 - cl / 9, 0.55, 1);
      S.keyLight.position.set(hx + nx * 2.1 - nz * 1.2, hy + 0.9, hz + nz * 2.1 + nx * 1.2);
      S.keyLight.intensity = (S.tier.charRim ? 8.6 : 10.5) * near;
      if (S.tier.charRim) {
        S.rimLight.position.set(hx - nx * 1.9 + nz * 1.1, hy + 0.7, hz - nz * 1.9 - nx * 1.1);
        S.rimLight.intensity = 9.5 * near;
      } else S.rimLight.intensity = 0;
      if (S.fillLight) {
        S.fillLight.position.set(hx + nx * 0.4, hy + 0.35, hz + nz * 0.4);
        S.fillLight.intensity = (S.tier.name === 'high' ? 2.8 : 2.1) * near;
      }
    }
    for (const v of S.views.values()) v.seen = false;
    for (const e of m.entities) {
      if (e.type === 'ALIEN') syncAlien(e, m, t, dt);
      else syncHunter(e, m, t, dt);
    }
    for (const [e, v] of S.views) {
      if (!v.seen) {
        S.scene.remove(v.root, v.shadow, v.label, v.marks);
        if (v.mring) S.scene.remove(v.mring);
        if (v.warn) S.scene.remove(v.warn, v.warnRing);
        v.label.userData.tex.dispose();
        S.views.delete(e);
      }
    }
    syncProjectiles(m);
    syncShards(m, t);
    syncFx(m);
    syncZone(m, t);
    updateParticles(dt);

    const A = m.aim;
    if (A.ent && p.alive) {
      S.lock.visible = true;
      S.lock.position.set(A.ent.x / U, 0.12, A.ent.y / U);
      S.lock.scale.setScalar(A.ent.r / U + 0.5 + Math.sin(t * 8) * 0.06);
    } else S.lock.visible = false;
    syncXgun(m, t);
    S.dot.visible = false;

    const fxo = S.fx.update(m, t, dt, S.camera, p);
    const out = !!p.outsideZone && p.alive;
    if (out) S.fog.set('#2a0a12');
    else S.fog.copy(fxo.fogColor);
    S.scene.background.copy(S.fog);
    S.scene.fog.color.copy(S.fog);
    const fogK = clamp((fxo.fogBoost != null ? fxo.fogBoost : fxo.storm) || 0, 0, 1);
    S.scene.fog.density = lerp(0.0088, 0.0145, fogK);
    S.renderer.render(S.scene, S.camera);
    tickPerfOverlay(m, fxo);
  }

  function dispose() {
    if (!S) return;
    S.scene.traverse((o) => {
      if (o.geometry && o.geometry.dispose) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      mats.forEach((mt) => {
        if (mt.map) mt.map.dispose();
        mt.dispose();
      });
    });
    if (S.fx) S.fx.dispose();
    textCache.forEach((v) => v.tex.dispose());
    textCache.clear();
    if (S.suitEnv) S.suitEnv.dispose();
    S.renderer.dispose();
    S = null;
    if (perfEl && perfEl.parentNode) perfEl.parentNode.removeChild(perfEl);
    perfEl = null;
    gate.bootAt = 0;
    gate.drops = [];
  }

  // ---------- 黑球房間 3D 角色預覽（獨立 renderer，不影響戰鬥場景）----------
  function createPreview(host) {
    THREE = window.THREE;
    const A = AM();
    if (!THREE || !A || !A.hasGlb) return null;
    const canvas = document.createElement('canvas');
    canvas.className = 'room-preview-canvas';
    host.appendChild(canvas);
    const dragPad = document.createElement('div');
    dragPad.className = 'rp-drag';
    host.appendChild(dragPad);
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch (err) {
      canvas.remove();
      return null;
    }
    probeMSAA(renderer);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 40);
    scene.add(new THREE.HemisphereLight(0x8a9bd8, 0x1b1b26, 1.35));
    const key = new THREE.PointLight(0xffc592, 7.5, 12, 2);
    key.position.set(1.8, 2.0, 3.0);
    const rim = new THREE.PointLight(0x8fd4ff, 12, 10, 2);
    rim.position.set(-2.1, 1.7, -1.6);
    const fill = new THREE.PointLight(0xffd8b8, 2.4, 8, 2);
    fill.position.set(0.2, 1.55, 2.2);
    scene.add(key, rim, fill);
    const env = makeSuitEnv(renderer);
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(0.75, 40),
      new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.12, depthWrite: false })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.005;
    scene.add(floor);
    const pivot = new THREE.Group();
    scene.add(pivot);

    const P = {
      suit: null,
      suitId: null,
      wpn: null,
      wpnId: null,
      mixer: null,
      view: 'full',
      hand: 'primary',
      spin: true,
      yaw: 0,
      drag: null,
      loadout: null,
      disposed: false,
      cam: { px: 0, py: 1.12, pz: 5.0, ty: 0.92 },
      t0: performance.now(),
      last: performance.now(),
    };

    const dropInst = (inst) => {
      if (!inst) return;
      pivot.remove(inst.root);
      if (inst.root.parent) inst.root.parent.remove(inst.root);
      inst.materials.forEach((m) => m.dispose());
    };

    function rebuild() {
      const lo = P.loadout;
      if (!lo) return;
      const suitId = A.hasGlb(lo.suitId) ? lo.suitId : 'gantz_suit';
      if (suitId !== P.suitId && A.hasGlb(suitId)) {
        dropInst(P.wpn);
        P.wpn = null;
        P.wpnId = null;
        dropInst(P.suit);
        const inst = A.glbInstance(suitId);
        inst.materials.forEach((m) => tuneHunterMat(m, env.texture, [1.48, 1.2, 1.04], { preview: true }));
        pivot.add(inst.root);
        const idle = inst.animations.find((c) => /idle/i.test(c.name));
        P.mixer = idle ? new THREE.AnimationMixer(inst.scene) : null;
        if (P.mixer) P.mixer.clipAction(idle).play();
        P.suit = inst;
        P.suitId = suitId;
      }
      if (!P.suit) return;
      let wid = P.hand === 'secondary' && lo.secondaryWeaponId ? lo.secondaryWeaponId : lo.primaryWeaponId;
      if (!A.hasGlb(wid)) wid = null;
      if (wid !== P.wpnId) {
        dropInst(P.wpn);
        P.wpn = null;
        P.wpnId = wid;
        if (wid) {
          const w = A.glbInstance(wid, { yaw: 0 });
          const socket = A.findNode(P.suit.scene, 'socket_weapon') || A.findNode(P.suit.scene, 'hand.R');
          if (w && socket) {
            w.materials.forEach((m) => {
              if (m.isMeshStandardMaterial && m.metalness > 0.5) {
                m.envMap = env.texture;
                m.envMapIntensity = 0.9;
              }
            });
            socket.add(w.root);
            P.wpn = w;
          }
        }
      }
    }

    function setLoadout(lo) {
      P.loadout = lo;
      rebuild();
    }
    function setView(v) {
      P.view = v;
    }
    function setHand(h) {
      P.hand = h;
      rebuild();
    }
    function setSpin(on) {
      P.spin = !!on;
    }

    const onDown = (ev) => {
      P.drag = { x: ev.clientX, yaw: P.yaw };
      dragPad.setPointerCapture && dragPad.setPointerCapture(ev.pointerId);
    };
    const onMove = (ev) => {
      if (P.drag) P.yaw = P.drag.yaw + (ev.clientX - P.drag.x) * 0.012;
    };
    const onUp = () => (P.drag = null);
    dragPad.addEventListener('pointerdown', onDown);
    dragPad.addEventListener('pointermove', onMove);
    dragPad.addEventListener('pointerup', onUp);
    dragPad.addEventListener('pointercancel', onUp);

    function dispose() {
      if (P.disposed) return;
      P.disposed = true;
      dropInst(P.wpn);
      dropInst(P.suit);
      env.dispose();
      renderer.dispose();
      canvas.remove();
      dragPad.remove();
    }

    function frame() {
      if (P.disposed) return;
      if (!host.isConnected || host.offsetParent === null) {
        dispose();
        return;
      }
      requestAnimationFrame(frame);
      const now = performance.now();
      const dt = Math.min(0.05, (now - P.last) / 1000);
      P.last = now;
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.setViewOffset(w, h, -w * (w < 700 ? 0.12 : 0.15), 0, w, h);
      }
      if (P.mixer) P.mixer.update(dt);
      const t = (now - P.t0) / 1000;
      if (P.view === 'face') {
        if (!P.drag) P.yaw += (Math.sin(t * 0.7) * 0.55 - P.yaw) * Math.min(1, dt * 3);
      } else if (P.spin && !P.drag) P.yaw += dt * 0.55;
      pivot.rotation.y = P.yaw - Math.PI / 2;
      const goal = P.view === 'face' ? { py: 1.64, pz: 1.55, ty: 1.64, fov: 22 } : { py: 1.12, pz: 5.0, ty: 0.92, fov: 26 };
      const k = Math.min(1, dt * 4);
      P.cam.py += (goal.py - P.cam.py) * k;
      P.cam.pz += (goal.pz - P.cam.pz) * k;
      P.cam.ty += (goal.ty - P.cam.ty) * k;
      camera.fov += (goal.fov - camera.fov) * k;
      camera.updateProjectionMatrix();
      camera.position.set(0, P.cam.py, P.cam.pz);
      camera.lookAt(0, P.cam.ty, 0);
      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
    return { setLoadout, setView, setHand, setSpin, dispose, get disposed() { return P.disposed; }, get view() { return P.view; }, get hand() { return P.hand; }, get spin() { return P.spin; } };
  }

  function stats() {
    if (!S) return null;
    const i = S.renderer.info;
    const lights = S.scene.children.filter((o) => o.isLight);
    const points = lights.filter((o) => o.isPointLight);
    return {
      tier: S.tier.name,
      calls: i.render.calls,
      triangles: i.render.triangles,
      geometries: i.memory.geometries,
      textures: i.memory.textures,
      programs: i.programs ? i.programs.length : 0,
      lights: lights.length,
      pointLights: points.length,
      pointCap: S.tier.pointCap,
      shadow: S.renderer.shadowMap.enabled,
      shadowType: S.tier.shadowType,
      fx: S.fx ? S.fx.stats() : null,
    };
  }

  // ---------- FPS／性能 overlay（?fps=1 或 ?perf=1 或 localStorage gz.fps=1）----------
  let perfEl = null;
  let perfOn = null;
  let perfFrames = 0;
  let perfT0 = 0;
  let perfFps = 0;
  let perfMin = 999;
  let perfAvgAcc = 0;
  let perfAvgN = 0;
  const gate = {
    bootAt: 0,
    enabled: false,
    buildTier: null,
    liveTier: null,
    bad: 0,
    drops: [],
    note: '',
  };

  function wantPerf() {
    if (perfOn != null) return perfOn;
    try {
      const q = new URLSearchParams(location.search);
      perfOn =
        q.get('fps') === '1' ||
        q.get('perf') === '1' ||
        q.get('bench') === '1' ||
        localStorage.getItem('gz.fps') === '1';
    } catch (e) {
      perfOn = false;
    }
    return perfOn;
  }

  function resetPerfGate(tierName) {
    gate.bootAt = performance.now();
    gate.enabled = !!(GZ.MapFx && GZ.MapFx.wantAutoGate && GZ.MapFx.wantAutoGate());
    gate.buildTier = tierName;
    gate.liveTier = tierName;
    gate.bad = 0;
    gate.drops = [];
    gate.note = gate.enabled ? 'auto' : GZ.MapFx && GZ.MapFx.forcedTierName && GZ.MapFx.forcedTierName() ? 'forced' : 'off';
    perfFrames = 0;
    perfT0 = 0;
    perfFps = 0;
    perfMin = 999;
    perfAvgAcc = 0;
    perfAvgN = 0;
  }

  function tickPerfGate(now) {
    if (!S || !GZ.MapFx || !GZ.MapFx.PERF_GATE) return;
    const PG = GZ.MapFx.PERF_GATE;
    const live = gate.liveTier || S.tier.name;
    const target = PG.fps[live];
    if (!target) return;
    if (perfFps > 0 && perfFps < perfMin) perfMin = perfFps;
    if (perfFps > 0) {
      perfAvgAcc += perfFps;
      perfAvgN++;
    }
    if (!gate.enabled || live === 'low') return;
    if (now - gate.bootAt < PG.warmupMs) return;
    if (now - (gate._lastDropAt || 0) < 2500) return;
    if (perfFps > 0 && perfFps < target.sustain) gate.bad++;
    else gate.bad = 0;
    if (gate.bad < PG.badSamples) return;
    const next = GZ.MapFx.nextLowerTier(live);
    if (!next) return;
    GZ.MapFx.softApplyQuality(S.renderer, next, {
      moon: S.moon,
      rimLight: S.rimLight,
      fillLight: S.fillLight,
    });
    S.tier = next;
    gate.liveTier = next.name;
    gate.bad = 0;
    gate._lastDropAt = now;
    gate.drops.push({ at: Math.round(now - gate.bootAt), from: live, to: next.name, fps: +perfFps.toFixed(1) });
    gate.note = 'soft↓' + next.name;
    GZ.MapFx.persistTier(next.name);
  }

  function tickPerfOverlay(m, fxo) {
    if (!S) return;
    const now = performance.now();
    if (!perfT0) perfT0 = now;
    perfFrames++;
    const sampleMs = (GZ.MapFx && GZ.MapFx.PERF_GATE && GZ.MapFx.PERF_GATE.sampleMs) || 500;
    if (now - perfT0 >= sampleMs) {
      perfFps = (perfFrames * 1000) / (now - perfT0);
      perfFrames = 0;
      perfT0 = now;
      tickPerfGate(now);
    }
    if (!wantPerf()) return;
    if (!perfEl) {
      perfEl = document.createElement('div');
      perfEl.id = 'gz-perf';
      perfEl.style.cssText =
        'position:fixed;left:8px;bottom:8px;z-index:99998;font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#d7ffe8;background:rgba(0,0,0,.62);padding:6px 8px;border:1px solid rgba(0,240,255,.35);border-radius:4px;pointer-events:none;white-space:pre';
      document.body.appendChild(perfEl);
    }
    const i = S.renderer.info;
    const fx = S.fx ? S.fx.stats() : {};
    const pts = S.scene.children.filter((o) => o.isPointLight).length;
    const seek = GZ.MapFx.PERF_GATE && GZ.MapFx.PERF_GATE.fps[gate.liveTier || S.tier.name];
    const qLabel =
      gate.buildTier && gate.liveTier && gate.buildTier !== gate.liveTier
        ? gate.buildTier + '→' + gate.liveTier
        : S.tier.name;
    perfEl.textContent =
      'FPS ' +
      perfFps.toFixed(1) +
      (perfMin < 900 ? '  min ' + perfMin.toFixed(0) : '') +
      (seek ? '  seek ' + seek.seek : '') +
      '  q=' +
      qLabel +
      '  shadow=' +
      S.tier.shadowType +
      '\ncalls ' +
      i.render.calls +
      '  tris ' +
      i.render.triangles +
      '\nlights ' +
      S.scene.children.filter((o) => o.isLight).length +
      '  points ' +
      pts +
      '/' +
      S.tier.pointCap +
      '  pool ' +
      (fx.poolActive || 0) +
      '/' +
      (fx.poolSize || 0) +
      '\nhook ' +
      (fxo && fxo.hook ? fxo.hook : '-') +
      '  gate ' +
      (gate.note || '-') +
      (gate.drops.length ? ' ×' + gate.drops.length : '');
  }

  function perfSnapshot() {
    if (!S) return null;
    const st = stats();
    return {
      tier: S.tier.name,
      buildTier: gate.buildTier,
      liveTier: gate.liveTier,
      fps: +perfFps.toFixed(2),
      fpsMin: perfMin < 900 ? +perfMin.toFixed(2) : null,
      fpsAvg: perfAvgN ? +(perfAvgAcc / perfAvgN).toFixed(2) : null,
      gate: gate.note,
      drops: gate.drops.slice(),
      soft: !!(gate.buildTier && gate.liveTier && gate.buildTier !== gate.liveTier),
      calls: st.calls,
      triangles: st.triangles,
      pointLights: st.pointLights,
      pointCap: st.pointCap,
      shadowType: st.shadowType,
      fx: st.fx,
    };
  }

  GZ.Renderer3D = {
    init,
    resize,
    draw,
    dispose,
    createPreview,
    stats,
    perfSnapshot,
    isReady: () => !!window.THREE,
    get state() {
      return S;
    },
  };
})();
