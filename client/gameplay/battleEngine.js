(function () {
  const GZ = (window.GZ = window.GZ || {});
  const { mulberry32, clamp, dist, angleTo, normAngle, circleRectPush, segRect, facingDot, blocksShot } = GZ.Util;
  const T = GZ.Types;

  const BOT_NAMES = ['阿Ming', '大L', '波鞋佬', '旺角阿B', 'Mongkok_K', '女人街Mary', '豆腐花', '茶記仔', 'Hunter_七', '西洋菜Sam', '深水埗Jo', '魚蛋王'];
  const INTRO_SEC = 2.2;
  const FX = T.FEEL;
  const TAC = T.TACTICS;

  function createMatch(opts) {
    const { data, bus } = opts;
    const rng = mulberry32(opts.seed || Date.now() % 100000);
    const map = opts.story
      ? Object.assign({}, data.map, { zone: { center: { x: data.map.width / 2, y: data.map.height / 2 }, damagePctPerSec: 0, initialRadius: 99999, phases: [] } })
      : data.map;
    const gearMap = {};
    data.gears.forEach((g) => (gearMap[g.id] = g));
    const lvl = data.aliens.levels;
    const grid = GZ.Path.buildGrid(map, 22);

    const m = {
      t: 0,
      dur: T.MATCH.DURATION_SEC,
      map,
      data,
      rng,
      grid,
      entities: [],
      hunters: [],
      projectiles: [],
      shards: [],
      fx: [],
      timers: [],
      feed: [],
      over: false,
      result: null,
      introLeft: INTRO_SEC,
      camera: { shakeAmt: 0 },
      hitstop: 0,
      slowmo: 0,
      slowmoScale: 0.4,
      stats: { shotsFired: 0, hitsDealt: 0, damageDealt: 0, damageTaken: 0, dodges: 0, punishes: 0, maxStreak: 0, supplies: 0, secondWind: 0, hunterKills: 0, captures: 0 },
      supply: null,
      supplyIdx: 0,
      eliteIdx: 0,
      story: null,
      pathBudget: 8,
      idSeq: 1,
      alienTimer: 0,
      player: null,
      onEnd: opts.onEnd || (() => {}),
    };

    m.gear = (id) => gearMap[id] || null;
    m.zone = GZ.Zone.create(map, rng);

    m.isEnemy = (a, b) => a !== b && a.alive && b.alive && !(a.type === 'ALIEN' && b.type === 'ALIEN') && !(a.team && a.team === b.team);
    m.canSee = (viewer, t) => !(t.st.stealthUntil > m.t) || dist(viewer.x, viewer.y, t.x, t.y) < 95;
    m.breakStealth = (e) => {
      if (e.st.stealthUntil > m.t) {
        e.st.stealthUntil = 0;
        m.recalc(e);
      }
    };
    m.nearestEnemy = (e, range, filter) => {
      let best = null;
      let bd = range;
      for (const o of m.entities) {
        if (!o.alive || !m.isEnemy(e, o) || !m.canSee(e, o)) continue;
        if (filter && !filter(o)) continue;
        const d = dist(e.x, e.y, o.x, o.y) - o.r;
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      return best;
    };
    m.hasLOS = (x1, y1, x2, y2) => {
      for (const o of map.obstacles) if (blocksShot(o, x1, y1) && segRect(x1, y1, x2, y2, o) !== null) return false;
      return true;
    };
    m.hasLOSHigh = (x1, y1, x2, y2) => {
      for (const o of map.obstacles) if (!o.low && segRect(x1, y1, x2, y2, o) !== null) return false;
      return true;
    };
    m.schedule = (sec, fn) => m.timers.push({ at: m.t + sec, fn });
    m.aliveHunters = () => m.hunters.filter((h) => h.alive);

    // ---- 特效 ----
    m.fxText = (x, y, text, color, life, size, rot, h) => {
      m.fx.push({ k: 'text', x, y, h: h != null ? h : 60, text, color: color || '#fff', life: life || 0.9, max: life || 0.9, size: size || 18, rot: rot != null ? rot : 0, vh: 46 });
    };
    m.sfx = (kind, x, y, o) => {
      const lines = data.sfx[kind];
      if (!lines) return;
      const text = (o && o.text) || lines[Math.floor(Math.random() * lines.length)];
      m.fx.push({
        k: 'sfx',
        x,
        y,
        h: (o && o.h) != null ? o.h : 70,
        vh: 30,
        text,
        color: (o && o.color) || '#ffffff',
        size: (o && o.size) || 28,
        life: 0.85,
        max: 0.85,
        rot: (Math.random() - 0.5) * 0.7,
      });
    };
    m.fxRing = (x, y, r, color, life) => m.fx.push({ k: 'ring', x, y, r, color, life, max: life });
    m.fxBeam = (x1, y1, x2, y2, w, color, life, h1, h2) => m.fx.push({ k: 'beam', x1, y1, x2, y2, w, color, life, max: life, h1: h1 != null ? h1 : 30, h2: h2 != null ? h2 : h1 != null ? h1 : 30 });
    m.burst = (x, y, h, color, n, speed) => m.fx.push({ k: 'burst', x, y, h, color, n, speed, life: 0.05, max: 0.05 });
    m.sound = (kind, x, y) => {
      if (!m.onSound) return;
      const p = m.player;
      const d = p && x != null ? dist(x, y, p.x, p.y) : 0;
      const vol = Math.max(0, 1 - d / 900);
      if (vol > 0.03) m.onSound(kind, vol, d);
    };
    m.shake = (a) => (m.camera.shakeAmt = Math.max(m.camera.shakeAmt, a));
    m.shakeNear = (x, y, a) => {
      if (m.player && m.player.alive && dist(x, y, m.player.x, m.player.y) < 700) m.shake(a);
    };
    m.stopTime = (sec) => (m.hitstop = Math.max(m.hitstop, sec));
    m.slowTime = (sec, scale) => {
      m.slowmo = Math.max(m.slowmo, sec);
      m.slowmoScale = scale || 0.4;
    };
    m.timeScale = () => (m.hitstop > 0 ? 0.04 : m.slowmo > 0 ? m.slowmoScale : 1);
    m.realTick = (rdt) => {
      if (m.hitstop > 0) m.hitstop = Math.max(0, m.hitstop - rdt);
      else if (m.slowmo > 0) m.slowmo = Math.max(0, m.slowmo - rdt);
    };
    m.announce = (text, sfxKind) => {
      bus.emit(T.BUS.BATTLE_FEED, { text, kind: 'announce' });
      if (sfxKind && m.player) m.sfx(sfxKind, m.player.x, m.player.y, { h: 150, size: 40, color: '#ff2a55' });
    };
    m.feedMsg = (text) => bus.emit(T.BUS.BATTLE_FEED, { text, kind: 'kill' });

    // ---- 實體 ----
    function baseEntity(type, x, y, r) {
      return {
        id: type[0] + m.idSeq++,
        type,
        x,
        y,
        r,
        hp: 1,
        maxHp: 1,
        liquid: 0,
        liquidMax: 0,
        level: 1,
        exp: 0,
        alive: true,
        facing: 0,
        atk: 1,
        def: 0,
        speed: 100,
        cdMult: 1,
        scale: 1,
        cd: { Q: 0, W: 0, E: 0, R: 0 },
        st: { stealthUntil: 0, rootUntil: 0, stunUntil: 0, vehicle: null, mechUsed: false },
        marks: [],
        xgun: null,
        path: [],
        target: null,
        atkAt: 0,
        repathAt: 0,
        dash: null,
        casting: null,
        kills: { alien: 0, elite: 0, hunter: 0 },
        captures: { alien: 0, elite: 0, hunter: 0 },
        capture: null,
        earnedPoints: 0,
        lastHitBy: null,
        flash: 0,
        flashMax: 0.12,
        flinch: 0,
        flinchMax: 0.16,
        hitDir: 0,
        kickAt: -9,
        vx: 0,
        vy: 0,
        kbx: 0,
        kby: 0,
        iframeUntil: 0,
        dodge: null,
        z: 0,
        vz: 0,
        hurtAt: -9,
      };
    }

    m.recalc = (e) => {
      if (e.type === 'ALIEN') return;
      const suit = gearMap[e.loadout.suitId] || gearMap.gantz_suit;
      const v = e.st.vehicle ? gearMap[e.st.vehicle.id] : null;
      const lv = e.level - 1;
      const over = e.liquid <= 0 ? 0.7 : 1;
      const oldMax = e.maxHp;
      e.maxHp = Math.round(e.base.maxHp * (1 + lvl.hpPerLevel * lv));
      if (e.maxHp !== oldMax) e.hp += e.maxHp - oldMax;
      e.liquidMax = Math.round(e.base.suitLiquidMax * (suit.liquidMult || 1) * (1 + lvl.liquidPerLevel * lv));
      e.atk = (e.base.attack / 18) * (suit.attackMult || 1) * (1 + lvl.attackPerLevel * lv) * over;
      e.def = (e.base.defense + (suit.defense || 0)) * over;
      let sp = e.base.moveSpeed * (suit.speedMult || 1) * over;
      if (v) sp *= v.skill.speedMult;
      if (e.st.stealthUntil > m.t) sp *= gearMap.controller.skill.speedMult;
      if (e.adrenUntil > m.t) sp *= TAC.adrenSpeed;
      if (e.buffUntil > m.t) e.atk *= TAC.supplyAtk;
      e.speed = sp;
      e.cdMult = 1 - lvl.cooldownPerLevel * lv;
      e.scale = (suit.scale || 1) * (v && v.skill.scale > 1 ? v.skill.scale : 1);
      e.flying = !!(v && v.skill.ignoreObstacles);
      e.r = 16 * e.scale;
    };

    function makeHunter(o) {
      const e = baseEntity(o.isPlayer ? 'PLAYER' : 'BOT', o.x, o.y, 16);
      e.isPlayer = !!o.isPlayer;
      e.name = o.name;
      e.base = o.base;
      e.loadout = o.loadout;
      e.level = 1;
      m.recalc(e);
      e.hp = e.maxHp;
      e.liquid = e.liquidMax;
      if (!e.isPlayer) e.ai = { nextThink: m.t + rng() * 0.5, state: 'wander', wanderUntil: 0 };
      m.entities.push(e);
      m.hunters.push(e);
      return e;
    }

    function pickWeighted(list) {
      const total = list.reduce((s, a) => s + a.weight, 0);
      let r = rng() * total;
      for (const a of list) {
        r -= a.weight;
        if (r <= 0) return a;
      }
      return list[0];
    }

    function spawnAlien(tier, near, forceDef) {
      const def = forceDef || pickWeighted(data.aliens.types.filter((a) => a.tier === tier));
      let x;
      let y;
      for (let i = 0; i < 30; i++) {
        const sp = map.alienSpawns[Math.floor(rng() * map.alienSpawns.length)];
        x = sp.x + (rng() - 0.5) * 60;
        y = sp.y + (rng() - 0.5) * 60;
        if (!GZ.Zone.inside(m.zone, x, y, 80)) continue;
        let tooClose = false;
        for (const h of m.hunters) if (h.alive && dist(h.x, h.y, x, y) < (near ? 150 : 520)) tooClose = true;
        if (!tooClose) break;
      }
      const a = baseEntity('ALIEN', x, y, def.radius);
      a.def_ = def;
      a.name = def.name;
      a.tier = def.tier;
      a.hp = a.maxHp = def.hp;
      a.def = def.defense;
      a.speed = def.speed;
      a.home = { x, y };
      a.ai = { nextThink: m.t + rng(), wanderUntil: 0, atkAt: 0 };
      m.entities.push(a);
      return a;
    }
    m.spawnAlien = spawnAlien;

    // ---- 傷害與死亡 ----
    m.hurt = (target, dmg, src, o) => {
      if (!target.alive || m.over) return 0;
      o = o || {};
      if (m.introLeft > 0) return 0;
      if (target.iframeUntil > m.t && !o.zone) {
        if (target.isPlayer && src && m.t - (target.nearMissAt || -9) > 0.25) {
          target.nearMissAt = m.t;
          m.stats.dodges++;
          m.sfx('nearMiss', target.x, target.y, { h: 130, size: 30, color: '#00f0ff' });
          m.slowTime(0.28, 0.35);
          m.sound('nearMiss', target.x, target.y);
          bus.emit(T.BUS.BATTLE_HIT, { kind: 'dodge' });
        }
        return 0;
      }
      if (!o.zone) dmg = dmg * (1 - target.def / (target.def + 60));
      if (src && src.type !== 'ALIEN' && target.type !== 'ALIEN' && !o.zone) {
        dmg *= T.BALANCE.pvpMult;
        if (src.type === 'BOT' && target.isPlayer) dmg *= T.BALANCE.botVsPlayerMult;
        else if (src.type === 'BOT' && target.type === 'BOT') dmg *= T.BALANCE.botVsBotMult;
      }
      if (m.story && src && src.isAlly && target.type === 'ALIEN') dmg *= m.story.cfg.allyDmg != null ? m.story.cfg.allyDmg : 1;
      if (target.adrenUntil > m.t && !o.zone) dmg *= TAC.adrenDefMult;
      if (src && src !== target && !o.zone && target.type === 'ALIEN' && target.facing != null && src.type !== 'ALIEN') {
        const dot = facingDot(src.x, src.y, target.x, target.y, target.facing);
        if (dot <= TAC.backstabCos) {
          dmg *= TAC.backstabMult;
          o.flankKind = 'back';
          if (src.isPlayer && m.t - (target.flankTextAt || -9) > 0.45) {
            target.flankTextAt = m.t;
            m.fxText(target.x, target.y, '背擊 ×' + TAC.backstabMult, '#ff6ad5', 0.75, 18, 0, target.r * 3 + 48);
          }
        } else if (dot <= TAC.flankCos) {
          dmg *= TAC.flankMult;
          o.flankKind = 'side';
          if (src.isPlayer && m.t - (target.flankTextAt || -9) > 0.45) {
            target.flankTextAt = m.t;
            m.fxText(target.x, target.y, '側擊 ×' + TAC.flankMult, '#9fe8f0', 0.7, 17, 0, target.r * 3 + 44);
          }
        }
      }
      if (target.type === 'ALIEN' && target.exposedUntil > m.t && src && src.type !== 'ALIEN' && !o.zone) {
        dmg *= TAC.exposedMult;
        if (src.isPlayer) {
          m.stats.punishes++;
          if (m.t - (target.punishTextAt || -9) > 0.4) {
            target.punishTextAt = m.t;
            m.fxText(target.x, target.y, '破綻 ×' + TAC.exposedMult, '#ffd700', 0.8, 20, 0, target.r * 3 + 56);
          }
        }
      }
      if (src && src !== target) m.breakStealth(src);
      m.breakStealth(target);
      if (dmg <= 0) return 0;
      if (src && src.type !== 'ALIEN') target.lastHitBy = src;
      else if (src) target.lastHitBy = src;
      target.lastHitAt = m.t;
      target.flashMax = o.heavy ? FX.flash.heavy : FX.flash.light;
      target.flash = target.flashMax;
      target.flashTint = target.isPlayer ? 'red' : o.heavy ? 'gold' : 'white';
      target.hurtAt = m.t;
      const rawDmg = dmg;
      let armorAbsorbed = 0;
      let fleshDmg = 0;
      let breachedNow = false;
      // 權威：護甲藍液先吸傷 → 穿破後直達肉身（縮圈傷害除外，直達肉身）
      if (target.liquidMax > 0 && !o.zone) {
        const before = target.liquid;
        armorAbsorbed = Math.min(target.liquid, dmg);
        target.liquid -= armorAbsorbed;
        dmg -= armorAbsorbed;
        if (before > 0 && target.liquid <= 0) {
          target.liquid = 0;
          breachedNow = true;
          target.suitBreachedAt = m.t;
          target.leakUntil = m.t + 4.5;
          m.recalc(target);
          m.sfx('overload', target.x, target.y, { h: 130, size: 42, color: '#00f0ff', text: '破損！' });
          m.burst(target.x, target.y, target.r * 2.2, '#00f0ff', 28, 220);
          m.burst(target.x, target.y, target.r * 1.4, '#66f7ff', 14, 140);
          m.fxRing(target.x, target.y, 70, '#00f0ff', 0.55);
          m.fx.push({ k: 'leak', x: target.x, y: target.y, owner: target, life: 3.2, max: 3.2, h: target.r * 2.4 });
          if (target.isPlayer) {
            m.announce('戰鬥服破損！藍液洩漏，傷害直達肉身', 'overload');
            m.shake(7);
            m.slowTime(0.32, 0.42);
          }
          bus.emit(T.BUS.BATTLE_HIT, { kind: 'suit_breach', byPlayer: !!target.isPlayer, name: target.name });
        }
      }
      fleshDmg = dmg;
      target.hp -= dmg;
      const fromPlayer = src && src.isPlayer && src !== target;
      const heavy = !!o.heavy;
      const lethal = target.hp <= 0;
      if (!lethal && target.type !== 'ALIEN' && !target.secondWind && !o.zone && target.hp < target.maxHp * TAC.secondWindFrac) m.secondWind(target);
      if (src && src !== target && !o.zone && rawDmg > 0) {
        const ka = angleTo(src.x, src.y, target.x, target.y);
        const big = target.r >= 24 || (target.st.vehicle && target.st.vehicle.id === 'gantz_mech');
        const kb = (heavy ? 300 : 95) * (big ? 0.35 : 1) * (target.isPlayer ? 0.6 : 1);
        target.kbx += Math.cos(ka) * kb;
        target.kby += Math.sin(ka) * kb;
        target.hitDir = ka;
        target.flinchMax = heavy ? FX.flinch.heavy : FX.flinch.light;
        target.flinch = target.flinchMax;
        target.flashMax = heavy ? FX.flash.heavy : FX.flash.light;
        target.flash = target.flashMax;
        if (!lethal) {
          applyStagger(target, rawDmg, heavy, big);
          applyKnockdown(target, rawDmg, heavy);
        }
      }
      if (fromPlayer && !o.zone) {
        m.stats.hitsDealt++;
        m.stats.damageDealt += rawDmg;
        if (m.t > m.combo.until) m.combo.n = 0;
        m.combo.n++;
        m.combo.until = m.t + 2.4;
        const killHunter = lethal && target.type !== 'ALIEN';
        m.stopTime(lethal ? (killHunter ? FX.hitstop.killHunter : FX.hitstop.killAlien) : heavy ? FX.hitstop.heavy : FX.hitstop.light);
        m.control.fovKick = Math.max(m.control.fovKick, heavy ? FX.fovKick.heavy : FX.fovKick.light);
        m.control.bloom = Math.max(0, m.control.bloom - FX.bloom.hitPop * 0.3);
        m.shake(lethal ? FX.shake.kill : heavy ? FX.shake.heavy : FX.shake.light);
        m.sound(heavy ? 'hitHeavy' : 'hit', target.x, target.y);
        bus.emit(T.BUS.BATTLE_HIT, { kind: 'dealt', heavy, kill: lethal, combo: m.combo.n, dmg: Math.round(rawDmg) });
      }
      if (src && target.isPlayer && !o.zone) {
        m.stats.damageTaken += rawDmg;
        const ba = angleTo(target.x, target.y, src.x, src.y) - (m.aim ? m.aim.yaw : 0);
        bus.emit(T.BUS.BATTLE_HIT, {
          kind: 'taken',
          heavy,
          bearing: normAngle(ba),
          dmg: Math.round(rawDmg),
          armor: Math.round(armorAbsorbed),
          flesh: Math.round(fleshDmg),
          breached: breachedNow,
          overload: target.liquid <= 0,
          src: src.name,
        });
        m.sound(breachedNow || fleshDmg > 0 ? 'hurt' : 'hit', target.x, target.y);
        m.stopTime(heavy ? FX.hitstop.takenHeavy : FX.hitstop.taken);
      }
      if (armorAbsorbed > 0 && target.isPlayer && !breachedNow && !o.zone) {
        m.burst(target.x, target.y, target.r * 1.6, '#00f0ff', heavy ? 10 : 5, 120);
      }
      if ((src && src.isPlayer) || target.isPlayer) {
        if (!o.zone) {
          const shown = Math.max(1, Math.round(rawDmg));
          const color = target.isPlayer ? '#ff2a55' : lethal ? '#ff5a3c' : heavy ? '#ffd700' : '#ffffff';
          const size = 18 + Math.min(16, rawDmg * 0.22) + (heavy ? 8 : 0) + (lethal ? 6 : 0);
          m.fxText(target.x + (Math.random() - 0.5) * 26, target.y + (Math.random() - 0.5) * 12, shown + (lethal ? '!' : ''), color, lethal ? 0.95 : 0.78, size, (Math.random() - 0.5) * 0.25, target.r * 3 + 30 + Math.random() * 20);
          if (m.t - (target.sfxAt || -9) > FX.sfxThrottle) {
            target.sfxAt = m.t;
            m.sfx(heavy ? 'hitHeavy' : 'hit', target.x, target.y, { h: target.r * 3 + 6, size: heavy ? 38 : 26, color: heavy ? '#ffd700' : '#ffffff' });
          }
          m.burst(target.x, target.y, target.r * 1.8, target.isPlayer ? '#ff2a55' : heavy ? '#ffd700' : '#ffffff', heavy ? 16 : 7, heavy ? 240 : 150);
        }
        if (target.isPlayer) m.shake(heavy ? FX.shake.takenHeavy : FX.shake.taken);
      }
      if (target.hp <= 0) {
        target.hp = 0;
        m.kill(target, o.zone ? null : src, o);
      }
      return dmg;
    };

    /** 底牌：每條命一次，血量跌破 25% 時觸發 — 短暫無敵、加速減傷、回復藍液、重置閃避，製造翻盤窗口 */
    m.secondWind = (e) => {
      e.secondWind = true;
      e.adrenUntil = m.t + TAC.adrenSec;
      e.iframeUntil = Math.max(e.iframeUntil || 0, m.t + 0.45);
      e.liquid = Math.min(e.liquidMax, e.liquid + e.liquidMax * 0.35);
      if (e.liquid > 0) e.suitBreachedAt = null;
      m.recalc(e);
      m.schedule(TAC.adrenSec + 0.05, () => e.alive && m.recalc(e));
      m.fxRing(e.x, e.y, 90, '#ffd700', 0.7);
      m.fxRing(e.x, e.y, 45, '#ffffff', 0.45);
      m.sfx('secondWind', e.x, e.y, { h: e.r * 3 + 40, size: 40, color: '#ffd700' });
      if (e.isPlayer) {
        m.control.dodgeReadyAt = 0;
        m.stats.secondWind = 1;
        m.announce('底牌發動！' + TAC.adrenSec + ' 秒內加速、減傷，把握反擊', null);
        m.slowTime(0.35, 0.4);
        m.shake(6);
      }
    };

    function applyStagger(t, raw, heavy, big) {
      const f = FX.flinch;
      if (m.t < (t.staggerCd || 0)) return;
      if (!heavy && raw / t.maxHp < f.staggerBigFrac) return;
      const dur = (heavy ? f.staggerHeavy : f.staggerLight) * (big ? f.bigMult : 1);
      t.st.staggerUntil = Math.max(t.st.staggerUntil || 0, m.t + dur);
      t.st.stunUntil = Math.max(t.st.stunUntil || 0, m.t + dur * (t.isPlayer ? 0.55 : 0.85));
      t.staggerCd = m.t + dur + f.staggerCd;
      t.atkAt = Math.max(t.atkAt || 0, m.t + dur);
      if (t.ai) {
        t.ai.windup = null;
        if (t.ai.spec) {
          t.ai.spec.fx.life = 0;
          t.ai.spec = null;
          t.ai.specAt = m.t + 2.2;
          m.sfx('stagger', t.x, t.y, { h: t.r * 3 + 14, size: 30, color: '#ffd700' });
        }
        if (t.type === 'ALIEN') t.ai.atkAt = Math.max(t.ai.atkAt || 0, m.t + dur + 0.2);
      }
    }

    /** 重擊／大傷害倒地：玩家與敵人都適用；期間 stun＋root，視覺趴低 */
    function applyKnockdown(t, raw, heavy) {
      const k = FX.knockdown;
      if (!k || m.t < (t.knockCd || 0)) return;
      if (!heavy && raw / t.maxHp < k.frac) return;
      const dur = k.dur * (t.isPlayer ? 0.75 : 1);
      t.downAt = m.t;
      t.downUntil = m.t + dur;
      t.knockCd = m.t + dur + k.cd;
      t.st.stunUntil = Math.max(t.st.stunUntil || 0, t.downUntil);
      t.st.rootUntil = Math.max(t.st.rootUntil || 0, t.downUntil);
      t.atkAt = Math.max(t.atkAt || 0, t.downUntil);
      t.flinchMax = Math.max(t.flinchMax || 0, FX.flinch.heavy);
      t.flinch = t.flinchMax;
      if (t.ai) {
        t.ai.windup = null;
        if (t.ai.spec) {
          t.ai.spec.fx.life = 0;
          t.ai.spec = null;
        }
        t.ai.atkAt = Math.max(t.ai.atkAt || 0, t.downUntil + 0.15);
      }
      if (t.isPlayer || (m.player && dist(t.x, t.y, m.player.x, m.player.y) < 700)) {
        m.sfx('stagger', t.x, t.y, { h: t.r * 3 + 18, size: 32, color: '#ffd700' });
      }
      if (t.isPlayer) m.shake(FX.shake.takenHeavy * 0.7);
    }

    m.dropShards = (x, y, count, expEach) => {
      for (let i = 0; i < count; i++) {
        const a = rng() * Math.PI * 2;
        m.shards.push({ x: x + Math.cos(a) * (10 + rng() * 22), y: y + Math.sin(a) * (10 + rng() * 22), exp: expEach, born: m.t });
      }
    };

    m.gainExp = (e, amount) => {
      if (e.level >= 5) return;
      e.exp += amount;
      while (e.level < 5 && e.exp >= lvl.expToLevel[e.level]) {
        e.level++;
        m.recalc(e);
        e.liquid = Math.min(e.liquidMax, e.liquid + e.liquidMax * lvl.levelUpLiquidRestore);
        if (e.liquid > 0) e.suitBreachedAt = null;
        m.sfx('levelup', e.x, e.y, { h: e.r * 3 + 24, color: '#00f0ff', size: 30 });
        if (e.isPlayer) m.sound('levelup', e.x, e.y);
        m.fxRing(e.x, e.y, 70, '#00f0ff', 0.6);
        if (e.isPlayer) m.shake(4);
      }
    };

    function clearCapturesOn(target) {
      for (const h of m.hunters) {
        if (h.capture && h.capture.target === target) {
          if (h.capture.fx) h.capture.fx.life = 0;
          h.capture = null;
        }
      }
    }

    /** Y 槍捕捉：送走目標（非擊殺），積分寫入 captures，不觸發連殺／獵殺回復 */
    m.capture = (target, capturer) => {
      if (!target.alive) return;
      const isHunter = target.type !== 'ALIEN';
      let place = 0;
      if (isHunter) place = m.aliveHunters().length;
      clearCapturesOn(target);
      target.alive = false;
      target.hp = 0;
      if (target.ai && target.ai.spec) {
        target.ai.spec.fx.life = 0;
        target.ai.spec = null;
      }
      m.fxRing(target.x, target.y, target.r * 2.6, '#ffd700', 0.55);
      m.fxRing(target.x, target.y, target.r * 1.2, '#00f0ff', 0.4);
      m.fx.push({ k: 'ycaptureDone', x: target.x, y: target.y, r: target.r * 3.2, life: 0.55, max: 0.55 });
      m.sfx('teleport', target.x, target.y, { h: 70, size: 36, color: '#ffd700', text: '捕捉！' });
      m.burst(target.x, target.y, target.r * 1.4, '#ffd700', 26, 240);
      m.burst(target.x, target.y, target.r, '#00f0ff', 14, 180);
      target.deadAt = m.t;
      const pts = isHunter ? T.POINTS.captureHunter : target.tier === 'elite' ? T.POINTS.captureElite : T.POINTS.captureAlien;
      if (capturer && capturer.isPlayer) {
        m.slowTime(isHunter ? 0.4 : 0.22, 0.4);
        m.stopTime(0.055);
        m.sound('captureDone', target.x, target.y);
        bus.emit(T.BUS.BATTLE_HIT, { kind: 'capture', byPlayer: true, hunter: isHunter, name: target.name, pts, elite: target.tier === 'elite' });
      } else m.sound('captureDone', target.x, target.y);
      if (capturer && !capturer.captures) capturer.captures = { alien: 0, elite: 0, hunter: 0 };
      if (isHunter) {
        target.placement = place;
        target.diedAt = m.t;
        const hk = data.aliens.hunterKill;
        m.dropShards(target.x, target.y, Math.max(1, Math.floor(hk.shards * 0.75)), (hk.expPerShard + hk.expPerVictimLevel * target.level) * 0.75);
        if (capturer) {
          capturer.captures.hunter++;
          capturer.earnedPoints += T.POINTS.captureHunter;
          if (capturer.isPlayer) m.stats.captures = (m.stats.captures || 0) + 1;
        }
        const kn = capturer ? capturer.name : '未知';
        m.feedMsg(kn + ' 捕捉了 ' + target.name + '（剩餘 ' + (place - 1) + ' 人）');
        if (target.isPlayer) {
          m.sfx('teleport', target.x, target.y, { h: 170, size: 40, color: '#ffd700' });
          m.slowTime(1.4, 0.35);
          m.schedule(1.8, () => m.finish('dead'));
        } else if (!m.story && m.aliveHunters().length <= 1 && !m.over) {
          m.schedule(0.8, () => m.finish('last'));
        }
      } else {
        const d = target.def_;
        m.dropShards(target.x, target.y, d.shards, d.exp / d.shards);
        if (capturer) {
          if (target.tier === 'elite') {
            capturer.captures.elite++;
            capturer.earnedPoints += T.POINTS.captureElite;
          } else {
            capturer.captures.alien++;
            capturer.earnedPoints += T.POINTS.captureAlien;
          }
          if (capturer.isPlayer) m.stats.captures = (m.stats.captures || 0) + 1;
        }
      }
      if (capturer && capturer.isPlayer) m.shake(isHunter ? 7 : 4);
      if (target.st.vehicle) target.st.vehicle = null;
    };

    m.kill = (target, killer, o) => {
      if (!target.alive) return;
      o = o || {};
      const isHunter = target.type !== 'ALIEN';
      let place = 0;
      if (isHunter) place = m.aliveHunters().length;
      clearCapturesOn(target);
      target.alive = false;
      target.hp = 0;
      if (target.ai && target.ai.spec) {
        target.ai.spec.fx.life = 0;
        target.ai.spec = null;
      }
      m.fxRing(target.x, target.y, target.r * 2.2, '#ff2a55', 0.5);
      m.sfx('kill', target.x, target.y, { h: 60, color: '#ff2a55', size: 30 });
      m.burst(target.x, target.y, target.r * 1.5, target.type === 'ALIEN' ? target.def_.color : '#ff2a55', 30, 280);
      target.deadAt = m.t;
      if (killer && killer.isPlayer) {
        m.slowTime(isHunter ? 0.55 : 0.18, isHunter ? 0.25 : 0.5);
        m.stopTime(isHunter ? FX.hitstop.killHunter : FX.hitstop.killAlien);
        m.sound('kill', target.x, target.y);
        bus.emit(T.BUS.BATTLE_HIT, { kind: 'kill', byPlayer: true, hunter: isHunter, name: target.name, pts: isHunter ? T.POINTS.hunter : target.tier === 'elite' ? T.POINTS.elite : T.POINTS.alien, elite: target.tier === 'elite' });
      } else m.sound('kill', target.x, target.y);
      const alienKiller = killer && killer.type === 'ALIEN' ? killer.def_.name : null;
      if (killer && killer.type === 'ALIEN') killer = null;
      const mult = o.doubleShards ? 2 : 1;
      if (isHunter) {
        target.placement = place;
        target.diedAt = m.t;
        const hk = data.aliens.hunterKill;
        const bounty = target.streak >= 3 || target.kills.hunter >= TAC.bountyKills;
        m.dropShards(target.x, target.y, hk.shards, (hk.expPerShard + hk.expPerVictimLevel * target.level) * mult * (bounty ? TAC.bountyMult : 1));
        if (killer) {
          killer.kills.hunter++;
          killer.earnedPoints += T.POINTS.hunter;
          killer.hp = Math.min(killer.maxHp, killer.hp + killer.maxHp * TAC.huntKillHeal);
          killer.liquid = Math.min(killer.liquidMax, killer.liquid + killer.liquidMax * TAC.huntKillLiquid);
          if (killer.liquid > 0) {
            killer.suitBreachedAt = null;
            m.recalc(killer);
          }
          killer.streak = m.t - (killer.lastKillAt == null ? -99 : killer.lastKillAt) <= TAC.streakWindow ? (killer.streak || 0) + 1 : 1;
          killer.lastKillAt = m.t;
          if (killer.isPlayer) {
            m.stats.hunterKills++;
            m.stats.maxStreak = Math.max(m.stats.maxStreak, killer.streak);
            m.fxText(killer.x, killer.y, '回復 +' + Math.round(TAC.huntKillHeal * 100) + '%', '#6dff9c', 0.9, 18, 0, 110);
          }
        }
        const kn = killer ? killer.name : alienKiller || '腦內炸彈';
        m.feedMsg(kn + ' 擊殺了 ' + target.name + '（剩餘 ' + (place - 1) + ' 人）' + (bounty && killer ? '・懸賞' : ''));
        if (killer && killer.streak >= 2) {
          const tag = ['', '', '雙殺', '三連殺', '殺戮機器', '無人能擋'][Math.min(5, killer.streak)];
          bus.emit(T.BUS.BATTLE_FEED, { text: killer.name + ' ' + tag + (killer.streak >= 3 ? '！全場獵人注意' : ''), kind: 'streak' });
          if (killer.isPlayer) m.sfx('streak', killer.x, killer.y, { h: 150, size: 40 + killer.streak * 2, color: '#ffd700', text: tag });
        }
        if (target.isPlayer) {
          m.sfx('kill', target.x, target.y, { h: 170, size: 40, color: '#ff2a55' });
          m.slowTime(1.6, 0.3);
          m.pendingDeath = true;
          m.schedule(1.8, () => m.finish('dead'));
        } else if (!m.story && m.aliveHunters().length <= 1 && !m.over) {
          m.schedule(0.8, () => m.finish('last'));
        }
      } else {
        const d = target.def_;
        m.dropShards(target.x, target.y, d.shards, (d.exp / d.shards) * mult);
        if (killer) {
          if (target.tier === 'elite') {
            killer.kills.elite++;
            killer.earnedPoints += T.POINTS.elite;
          } else {
            killer.kills.alien++;
            killer.earnedPoints += T.POINTS.alien;
          }
        }
      }
      if (killer && killer.isPlayer && isHunter) m.shake(FX.shake.killHunter);
      if (target.st.vehicle) target.st.vehicle = null;
    };

    // ---- 移動 ----
    m.moveBy = (e, dx, dy) => {
      e.x += dx;
      e.y += dy;
      if (!e.flying) {
        for (let pass = 0; pass < 2; pass++) {
          for (const o of map.obstacles) {
            if (e.x < o.x - e.r - 4 || e.x > o.x + o.w + e.r + 4 || e.y < o.y - e.r - 4 || e.y > o.y + o.h + e.r + 4) continue;
            const p = circleRectPush(e.x, e.y, e.r, o);
            if (p) {
              e.x += p.x;
              e.y += p.y;
            }
          }
        }
      }
      e.x = clamp(e.x, e.r, map.width - e.r);
      e.y = clamp(e.y, e.r, map.height - e.r);
    };

    m.goTo = (e, x, y, force) => {
      if (e.flying || GZ.Path.lineClear(grid, e.x, e.y, x, y)) {
        e.path = [{ x, y }];
        return;
      }
      if (m.pathBudget <= 0 && !force) return;
      m.pathBudget--;
      const p = GZ.Path.findPath(grid, e.x, e.y, x, y);
      if (p) {
        p.shift();
        e.path = p;
      }
    };

    function stepMovement(e, dt) {
      if (e.dash || e.botDodge || m.t < e.st.stunUntil || m.t < e.st.rootUntil || e.casting) return;
      if (!e.path.length) return;
      const wp = e.path[0];
      const d = dist(e.x, e.y, wp.x, wp.y);
      const step = e.speed * dt * (m.t < (e.st.staggerUntil || 0) ? FX.flinch.slowMult : 1);
      if (d <= Math.max(4, step)) {
        e.path.shift();
        return;
      }
      if (!e.attackFacing) e.facing = angleTo(e.x, e.y, wp.x, wp.y);
      m.moveBy(e, ((wp.x - e.x) / d) * step, ((wp.y - e.y) / d) * step);
    }

    // ---- 戰鬥 ----
    function combatStep(e, dt) {
      e.attackFacing = false;
      if (!e.alive || m.t < e.st.stunUntil || e.casting || e.dash) return;
      const spec = GZ.Skills.basicSpec(m, e);
      if (!spec) return;
      let tgt = e.target && e.target.alive && m.canSee(e, e.target) ? e.target : null;
      if (!tgt) {
        e.target = null;
        if (e.isPlayer) tgt = m.nearestEnemy(e, spec.range + 6);
      }
      if (!tgt) return;
      if (e.ai && e.ai.reactUntil > m.t && tgt.type !== 'ALIEN') return;
      const d = dist(e.x, e.y, tgt.x, tgt.y) - tgt.r;
      const inRange = d <= spec.range + e.r * 0.5;
      if (e.isPlayer && e.chase && e.target === tgt) {
        if (!inRange || (spec.type !== 'melee' && !m.hasLOS(e.x, e.y, tgt.x, tgt.y))) {
          if (m.t >= e.repathAt) {
            e.repathAt = m.t + 0.35;
            m.goTo(e, tgt.x, tgt.y);
          }
        } else {
          e.path = [];
        }
      }
      if (!inRange) return;
      e.attackFacing = true;
      e.facing = angleTo(e.x, e.y, tgt.x, tgt.y);
      if (m.t < e.atkAt) return;
      if (spec.type !== 'melee' && !m.hasLOS(e.x, e.y, tgt.x, tgt.y)) return;
      e.atkAt = m.t + spec.interval * e.cdMult;
      GZ.Skills.doBasic(m, e, tgt, spec);
    }

    function updateProjectiles(dt) {
      for (let i = m.projectiles.length - 1; i >= 0; i--) {
        const p = m.projectiles[i];
        if (p.homing && p.homing.alive) {
          const sp = Math.hypot(p.vx, p.vy);
          const a = angleTo(p.x, p.y, p.homing.x, p.homing.y);
          p.vx = Math.cos(a) * sp;
          p.vy = Math.sin(a) * sp;
        }
        const nx = p.x + p.vx * dt;
        const ny = p.y + p.vy * dt;
        if (p.z != null) {
          p.z += (p.vz || 0) * dt;
          if (p.z < 0.05) p.left = 0;
        }
        let dead = false;
        const stepLen = Math.hypot(p.vx * dt, p.vy * dt);
        p.left -= stepLen;
        if (p.left <= 0) dead = true;
        if (!dead && !p.fly) {
          if (p.ox == null) {
            p.ox = p.x;
            p.oy = p.y;
          }
          for (const o of map.obstacles) {
            if (blocksShot(o, p.ox, p.oy) && segRect(p.x, p.y, nx, ny, o) !== null) {
              dead = true;
              m.burst(nx, ny, p.z != null ? Math.max(8, p.z * 24) : 30, '#ffd700', 8, 170);
              m.fx.push({ k: 'spark', x: nx, y: ny, h: p.z != null ? Math.max(8, p.z * 24) : 30, color: '#ffd700', life: 0.2, max: 0.2 });
              break;
            }
          }
        }
        if (!dead) {
          for (const o of m.entities) {
            if (!o.alive || !m.isEnemy(p.owner, o)) continue;
            if (p.owner.type === 'ALIEN' && o.type === 'ALIEN') continue;
            if (o.iframeUntil > m.t) continue;
            const hit = dist(nx, ny, o.x, o.y) <= o.r + p.r || GZ.Util.distPointSeg(o.x, o.y, p.x, p.y, nx, ny) <= o.r + p.r;
            if (!hit) continue;
            if (p.kind === 'xshot') {
              if (!m.canSee(p.owner, o) && o !== p.homing) continue;
              o.marks.push({ owner: p.owner, at: m.t + p.mark.delay, dmg: p.mark.dmg, radius: p.mark.radius });
              m.sfx('xlock', o.x, o.y, { h: o.r * 3 + 10, size: 28, color: '#00f0ff' });
            } else {
              m.hurt(o, p.dmg, p.owner, {});
              m.fx.push({ k: 'spark', x: nx, y: ny, h: 30, color: p.color || '#00f0ff', life: 0.18, max: 0.18 });
            }
            dead = true;
            break;
          }
        }
        p.x = nx;
        p.y = ny;
        if (dead) m.projectiles.splice(i, 1);
      }
    }

    function updateShards(dt) {
      for (let i = m.shards.length - 1; i >= 0; i--) {
        const s = m.shards[i];
        let taken = false;
        for (const h of m.hunters) {
          if (!h.alive) continue;
          const d = dist(h.x, h.y, s.x, s.y);
          if (d < 130 && m.t - s.born > 0.4) {
            const a = angleTo(s.x, s.y, h.x, h.y);
            s.x += Math.cos(a) * 320 * dt;
            s.y += Math.sin(a) * 320 * dt;
          }
          if (d < h.r + 14) {
            m.gainExp(h, s.exp);
            if (h.isPlayer) {
              m.fxText(h.x, h.y, '+' + Math.round(s.exp) + ' 魂片', '#00f0ff', 0.7, 16, 0, 90);
              m.sound('shard', h.x, h.y);
            }
            taken = true;
            break;
          }
        }
        if (taken) m.shards.splice(i, 1);
      }
    }

    function updateAliensSpawn(dt) {
      m.alienTimer += dt;
      if (m.alienTimer < map.alienCounts.respawnSec) return;
      m.alienTimer = 0;
      let minor = 0;
      let elite = 0;
      for (const e of m.entities) if (e.type === 'ALIEN' && e.alive) (e.tier === 'elite' ? elite++ : minor++);
      if (minor < map.alienCounts.minorMax) spawnAlien('minor');
      if (elite < map.alienCounts.eliteMax && m.rng() < 0.3) spawnAlien('elite');
    }

    // ---- 戰術事件：補給艙與精英降臨（約每 90 秒一個必爭點） ----
    m.pointFree = (x, y, margin) => {
      for (const o of map.obstacles) if (x > o.x - margin && x < o.x + o.w + margin && y > o.y - margin && y < o.y + o.h + margin) return false;
      return true;
    };

    function spawnSupply() {
      const p = m.player;
      const z = m.zone.cur;
      let best = null;
      let bs = -1e9;
      for (let i = 0; i < 28; i++) {
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * z.r * 0.72;
        const x = clamp(z.cx + Math.cos(a) * r, 120, map.width - 120);
        const y = clamp(z.cy + Math.sin(a) * r, 120, map.height - 120);
        if (!m.pointFree(x, y, 44)) continue;
        const d = dist(x, y, p.x, p.y);
        const s = -Math.abs(d - 760) / 110 + rng() * 2;
        if (s > bs) {
          bs = s;
          best = { x, y };
        }
      }
      if (!best) return;
      m.supply = { x: best.x, y: best.y, born: m.t, until: m.t + TAC.supplyLife, fxAt: 0 };
      m.announce('補給艙降落：金色光柱＝回復一半血量＋攻擊 +20%（' + TAC.supplyLife + ' 秒內）', 'supply');
    }

    function takeSupply(h) {
      const s = m.supply;
      m.supply = null;
      h.hp = Math.min(h.maxHp, h.hp + h.maxHp * TAC.supplyHeal);
      h.liquid = h.liquidMax;
      h.buffUntil = m.t + TAC.supplyBuffSec;
      m.recalc(h);
      m.schedule(TAC.supplyBuffSec + 0.05, () => h.alive && m.recalc(h));
      m.fxRing(s.x, s.y, 110, '#ffd700', 0.6);
      m.burst(s.x, s.y, 40, '#ffd700', 26, 260);
      if (h.isPlayer) {
        m.stats.supplies++;
        m.fxText(h.x, h.y, '補給！回復＋攻擊強化', '#ffd700', 1.2, 22, 0, 110);
        m.sound('levelup', h.x, h.y);
      } else m.feedMsg(h.name + ' 取得補給艙');
    }

    function updateTactics(dt) {
      while (m.supplyIdx < TAC.supplyTimes.length && m.t >= TAC.supplyTimes[m.supplyIdx]) {
        m.supplyIdx++;
        spawnSupply();
      }
      while (m.eliteIdx < TAC.eliteWaves.length && m.t >= TAC.eliteWaves[m.eliteIdx]) {
        m.eliteIdx++;
        for (let i = 0; i < 2; i++) spawnAlien('elite');
        m.announce('精英星人降臨旺角：橙色點為精英，注意地面紅圈', null);
      }
      const s = m.supply;
      if (!s) return;
      if (m.t >= s.until || !GZ.Zone.inside(m.zone, s.x, s.y, 0)) {
        m.supply = null;
        m.feedMsg('補給艙已失效');
        return;
      }
      if (m.t >= s.fxAt) {
        s.fxAt = m.t + 0.5;
        m.fxBeam(s.x, s.y, s.x, s.y, 12, '#ffd700', 0.7, 0, 330);
        m.fxRing(s.x, s.y, TAC.supplyRadius, '#ffd700', 0.55);
      }
      for (const h of m.hunters) {
        if (!h.alive) continue;
        if (dist(h.x, h.y, s.x, s.y) <= TAC.supplyRadius + h.r) {
          takeSupply(h);
          break;
        }
      }
    }

    // ---- 結算 ----
    m.finish = (reason) => {
      if (m.over) return;
      m.over = true;
      const p = m.player;
      const alive = m.aliveHunters();
      if (reason !== 'dead') {
        const ranked = alive.slice().sort((a, b) => b.earnedPoints - a.earnedPoints || b.hp - a.hp);
        ranked.forEach((h, i) => (h.placement = i + 1));
      }
      const died = !p.alive;
      const placement = p.placement || 1;
      m.result = {
        placement,
        died,
        survived: !died,
        reason,
        totalHunters: m.hunters.length,
        kills: Object.assign({}, p.kills),
        captures: Object.assign({ alien: 0, elite: 0, hunter: 0 }, p.captures),
        level: p.level,
        earnedPoints: T.computePoints(p.kills, placement, died, p.captures),
        durationSec: Math.round(m.t),
        charName: p.name,
        skill: {
          dodges: m.stats.dodges,
          punishes: m.stats.punishes,
          maxStreak: m.stats.maxStreak,
          supplies: m.stats.supplies,
          secondWind: m.stats.secondWind,
          hunterKills: m.stats.hunterKills,
          captures: m.stats.captures || 0,
          accuracy: m.stats.shotsFired ? Math.round((m.stats.hitsDealt / m.stats.shotsFired) * 100) : null,
          damageDealt: Math.round(m.stats.damageDealt),
          damageTaken: Math.round(m.stats.damageTaken),
        },
      };
      if (m.story) GZ.Story.decorateResult(m, reason, m.result);
      if (!died && placement === 1) m.sfx('win', p.x, p.y, { h: 160, size: 56, color: '#ffd700' });
      m.onEnd(m.result);
    };

    // ---- 初始化 ----
    const spawns = map.spawns.slice();
    for (let i = spawns.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [spawns[i], spawns[j]] = [spawns[j], spawns[i]];
    }
    const pl = opts.player;
    m.player = makeHunter({ isPlayer: true, name: pl.name, base: pl.base, loadout: pl.loadout, x: spawns[0].x, y: spawns[0].y });
    const botCount = Math.min(opts.botCount != null ? opts.botCount : T.MATCH.MAX_HUNTERS - 1, spawns.length - 1);
    const names = BOT_NAMES.slice().sort(() => rng() - 0.5);
    for (let i = 0; i < botCount; i++) {
      const pick = (arr) => arr[Math.floor(rng() * arr.length)];
      const primary = pick(['x_gun', 'x_gun', 'x_shotgun', 'gantz_sword', rng() < 0.1 ? 'z_gun' : 'x_gun']);
      const lo = {
        suitId: rng() < 0.07 ? 'hard_suit' : 'gantz_suit',
        primaryWeaponId: primary,
        secondaryWeaponId: pick(['y_gun', 'y_gun', null, primary === 'gantz_sword' ? 'y_gun' : 'gantz_sword']),
        vehicleId: pick([null, null, 'gantz_bike']),
      };
      makeHunter({ isPlayer: false, name: names[i % names.length], base: T.rollBaseStats(rng), loadout: lo, x: spawns[i + 1].x, y: spawns[i + 1].y });
    }
    if (!opts.story) {
      for (let i = 0; i < map.alienCounts.minor; i++) spawnAlien('minor');
      for (let i = 0; i < map.alienCounts.elite; i++) spawnAlien('elite');
    }
    GZ.Control.attach(m);
    if (opts.story) GZ.Story.attach(m, opts.story);
    m.sfx('teleportIn', m.player.x, m.player.y, { h: 150, size: 48, color: '#ffd700' });
    m.sound('teleportIn', m.player.x, m.player.y);

    // ---- 主更新 ----
    m.update = (dt) => {
      dt = Math.min(dt, 0.05);
      m.pathBudget = 8;
      updateFx(dt);
      c_decay(dt);
      if (m.over) return;
      if (m.introLeft > 0) {
        m.introLeft -= dt;
        m.computeAim();
        return;
      }
      m.t += dt;
      for (let i = m.timers.length - 1; i >= 0; i--) {
        if (m.t >= m.timers[i].at) {
          const fn = m.timers[i].fn;
          m.timers.splice(i, 1);
          fn();
        }
      }
      GZ.Zone.update(m, dt);
      if (m.combo.n && m.t > m.combo.until) m.combo.n = 0;
      for (const e of m.entities) {
        if (!e.alive) continue;
        if (e.flash > 0) e.flash -= dt;
        if (e.flinch > 0) e.flinch -= dt;
        // 藍液唔自動回（PACE.liquidRegenPerSec 預設 0）；破損期間持續洩漏 VFX
        if (e.type !== 'ALIEN' && e.liquidMax > 0 && e.liquid <= 0 && e.alive) {
          if (m.t < (e.leakUntil || 0) || (e.suitBreachedAt != null && e.liquid <= 0)) {
            e._leakAcc = (e._leakAcc || 0) + dt;
            if (e._leakAcc >= 0.12) {
              e._leakAcc = 0;
              m.fx.push({ k: 'leak', x: e.x, y: e.y, owner: e, life: 0.45, max: 0.45, h: e.r * 2.2 });
              if (Math.random() < 0.35) m.burst(e.x, e.y, e.r * 1.8, '#00f0ff', 3, 70);
            }
          }
        }
        if (T.PACE.liquidRegenPerSec > 0 && e.type !== 'ALIEN' && e.liquidMax > 0 && e.liquid < e.liquidMax && !e.outsideZone && m.t - (e.lastHitAt == null ? -99 : e.lastHitAt) > T.PACE.liquidRegenDelay) {
          const was = e.liquid;
          e.liquid = Math.min(e.liquidMax, e.liquid + T.PACE.liquidRegenPerSec * dt);
          if (was <= 0 && e.liquid > 0) {
            e.suitBreachedAt = null;
            m.recalc(e);
          }
        }
        if (e.st.stealthUntil && e.st.stealthUntil <= m.t) {
          e.st.stealthUntil = 0;
          m.recalc(e);
        }
        if (e.type === 'BOT') {
          GZ.AI.reflex(m, e);
          GZ.AI.updateBot(m, e, dt);
          if (e.botDodge) {
            if (m.t >= e.botDodge.until) e.botDodge = null;
            else m.moveBy(e, e.botDodge.vx * dt, e.botDodge.vy * dt);
          }
        } else if (e.type === 'ALIEN') GZ.AI.updateAlien(m, e, dt);
        if (e.isPlayer) m.playerStep(e, dt);
        else {
          if (e.type !== 'ALIEN') combatStep(e, dt);
          const px = e.x;
          const py = e.y;
          stepMovement(e, dt);
          e.vx = (e.x - px) / Math.max(dt, 1e-4);
          e.vy = (e.y - py) / Math.max(dt, 1e-4);
        }
        if (e.kbx || e.kby) {
          m.moveBy(e, e.kbx * dt, e.kby * dt);
          const k = Math.exp(-dt * 9);
          e.kbx *= k;
          e.kby *= k;
          if (Math.abs(e.kbx) + Math.abs(e.kby) < 4) e.kbx = e.kby = 0;
        }
      }
      GZ.Skills.update(m, dt);
      updateProjectiles(dt);
      updateShards(dt);
      if (m.story) GZ.Story.update(m, dt);
      else {
        updateAliensSpawn(dt);
        updateTactics(dt);
      }
      if (Math.floor(m.t) !== Math.floor(m.t - dt)) m.entities = m.entities.filter((e) => e.alive || e.type !== 'ALIEN' || m.t - (e.deadAt || 0) < 1.5);
      // 故事時限歸零走 Story.expire（黑球語音＋failOutro）；已通關／陣亡中唔覆蓋
      if (m.t >= m.dur && !m.over) {
        if (m.story) GZ.Story.expire(m);
        else m.finish('timeout');
      }
    };

    function updateFx(dt) {
      for (let i = m.fx.length - 1; i >= 0; i--) {
        const f = m.fx[i];
        if (f.k === 'tether') {
          if (m.t >= f.until || !f.b.alive || !f.a.alive) m.fx.splice(i, 1);
          continue;
        }
        if (f.k === 'ycapture') {
          if (!f.a || !f.a.alive || !f.a.capture || !f.b || !f.b.alive) m.fx.splice(i, 1);
          continue;
        }
        f.life -= dt;
        if (f.k === 'text' || f.k === 'sfx') f.h += (f.vh || 30) * dt;
        if (f.life <= 0) m.fx.splice(i, 1);
      }
      if (m.fx.length > 500) m.fx.splice(0, m.fx.length - 500);
    }

    function c_decay(dt) {
      const c = m.camera;
      c.shakeAmt *= Math.pow(0.001, dt);
      if (c.shakeAmt < 0.15) c.shakeAmt = 0;
    }


    function radar(p) {
      const range = gearMap.controller.radarRange;
      const aliens = [];
      const hunters = [];
      for (const e of m.entities) {
        if (!e.alive || e === p) continue;
        const d = dist(e.x, e.y, p.x, p.y);
        if (e.type === 'ALIEN') {
          if (d < range) aliens.push([e.x, e.y, e.tier === 'elite' ? 1 : 0]);
        } else if (e.team && e.team === p.team) {
          if (d < range) hunters.push([e.x, e.y, 1]);
        } else if (d < 720 && m.canSee(p, e)) hunters.push([e.x, e.y, 0]);
      }
      const mk = m.story && m.story.marker ? [m.story.marker.x, m.story.marker.y, m.story.marker.r] : null;
      return { px: p.x, py: p.y, yaw: m.aim.yaw, range, zone: m.story ? null : { cx: m.zone.cur.cx, cy: m.zone.cur.cy, r: m.zone.cur.r }, aliens, hunters, supply: m.supply ? [m.supply.x, m.supply.y] : null, marker: mk };
    }

    function threats(p) {
      const out = [];
      for (const e of m.entities) {
        if (!e.alive || e === p) continue;
        const d = dist(e.x, e.y, p.x, p.y);
        if (e.type === 'ALIEN') {
          const winding = !!(e.ai && (e.ai.windup || e.ai.spec)) && e.target === p;
          const ranged = !!e.def_.projectileSpeed && e.target === p && d < 420;
          if (!winding && !ranged && !(e.tier === 'elite' && e.target === p && d < 260)) continue;
          out.push({ bearing: normAngle(angleTo(p.x, p.y, e.x, e.y) - m.aim.yaw), d, kind: winding ? 'strike' : e.tier === 'elite' ? 'elite' : 'alien' });
          continue;
        }
        if (!m.canSee(e, p) && d > 120) continue;
        if (d > 620 || !(e.target === p || d < 260)) continue;
        out.push({ bearing: normAngle(angleTo(p.x, p.y, e.x, e.y) - m.aim.yaw), d, kind: 'hunter' });
      }
      out.sort((a, b) => a.d - b.d);
      return out.slice(0, 7);
    }

    function zoneHud(p, zn) {
      const z = m.zone;
      const nextIdx = Math.min(z.stages.length - 1, z.phaseIdx + (z.shrinking ? 1 : 2));
      const next = z.stages[nextIdx];
      const dCur = dist(p.x, p.y, z.cur.cx, z.cur.cy);
      return {
        label: zn.label,
        sec: zn.sec,
        phase: zn.phase,
        shrinking: z.shrinking,
        edge: z.cur.r - dCur,
        bearing: normAngle(angleTo(p.x, p.y, next.cx, next.cy) - m.aim.yaw),
        nextEdge: next.r - dist(p.x, p.y, next.cx, next.cy),
        total: z.phases.length,
        dmg: GZ.Zone.damagePct(m),
        warn: zn.label === '縮圈倒數' && zn.sec <= 15,
      };
    }

    function loadoutHud(p) {
      const g = (id) => (id ? gearMap[id] : null);
      const sk = (slot) => GZ.Skills.skillFor(m, p, slot);
      const prim = g(p.loadout.primaryWeaponId);
      const sec = g(p.loadout.secondaryWeaponId);
      const suit = g(p.loadout.suitId);
      const veh = g(p.loadout.vehicleId);
      return { suit: suit ? suit.name : '—', primary: prim ? prim.name : '—', secondary: sec ? sec.name : '—', vehicle: veh ? veh.name : '—', basic: GZ.Skills.basicSpec(m, p) ? GZ.Skills.basicSpec(m, p).type : null, qName: sk('Q') ? sk('Q').skill.name : '—' };
    }

    function supplyHud(p) {
      const s = m.supply;
      if (!s) return null;
      return { x: s.x, y: s.y, left: Math.max(0, s.until - m.t), d: dist(p.x, p.y, s.x, s.y), bearing: normAngle(angleTo(p.x, p.y, s.x, s.y) - m.aim.yaw) };
    }

    // ---- HUD 快照 ----
    m.snapshot = () => {
      const p = m.player;
      const exps = lvl.expToLevel;
      const slots = ['Q', 'W', 'E', 'R'].map((s) => GZ.Skills.slotInfo(m, p, s));
      const zn = GZ.Zone.nextEvent(m.zone, m.t);
      return {
        t: m.t,
        remaining: Math.max(0, m.dur - m.t),
        intro: m.introLeft > 0,
        introLeft: Math.max(0, m.introLeft),
        player: {
          hp: p.hp,
          maxHp: p.maxHp,
          liquid: p.liquid,
          liquidMax: p.liquidMax,
          liquidFrac: p.liquidMax > 0 ? p.liquid / p.liquidMax : 0,
          overload: p.liquid <= 0 && p.liquidMax > 0,
          suitBreached: p.liquid <= 0 && p.liquidMax > 0,
          suitBreachedAt: p.suitBreachedAt || null,
          leakActive: !!(p.liquidMax > 0 && p.liquid <= 0 && (p.leakUntil == null || m.t < p.leakUntil || p.suitBreachedAt != null)),
          level: p.level,
          exp: p.exp,
          expPrev: p.level > 1 ? exps[p.level - 1] : 0,
          expNext: p.level < 5 ? exps[p.level] : exps[4],
          kills: p.kills,
          captures: p.captures || { alien: 0, elite: 0, hunter: 0 },
          earnedPoints: p.earnedPoints,
          stealth: Math.max(0, p.st.stealthUntil - m.t),
          vehicle: p.st.vehicle ? { id: p.st.vehicle.id, rem: Math.max(0, p.st.vehicle.until - m.t) } : null,
          outside: !!p.outsideZone,
          name: p.name,
        },
        ygun: p.capture
          ? {
              prog: Math.min(1, (m.t - p.capture.started) / p.capture.duration),
              name: p.capture.target && p.capture.target.name,
              hunter: p.capture.target && p.capture.target.type !== 'ALIEN',
              elite: p.capture.target && p.capture.target.tier === 'elite',
            }
          : null,
        slots,
        yaw: m.aim.yaw,
        pitch: m.aim.pitch,
        ads: m.input.ads,
        bloom: m.control.bloom,
        aim: m.aim.ent ? { name: m.aim.ent.name, hp: m.aim.ent.hp / m.aim.ent.maxHp, tier: m.aim.ent.tier || 'hunter', hunter: m.aim.ent.type !== 'ALIEN', exposed: m.aim.ent.exposedUntil > m.t, bounty: !!(m.aim.ent.type !== 'ALIEN' && (m.aim.ent.streak >= 3 || m.aim.ent.kills.hunter >= TAC.bountyKills)) } : null,
        supply: supplyHud(p),
        buff: { adren: Math.max(0, (p.adrenUntil || 0) - m.t), atk: Math.max(0, (p.buffUntil || 0) - m.t), secondWindUsed: !!p.secondWind },
        story: m.story ? GZ.Story.hud(m) : null,
        combo: m.t <= m.combo.until ? m.combo.n : 0,
        dodge: { rem: Math.max(0, m.control.dodgeReadyAt - m.t), total: GZ.Control.DODGE.cd },
        jump: { z: p.z || 0, air: (p.z || 0) > 0 },
        threats: threats(p),
        stats: m.stats,
        alive: m.aliveHunters().length,
        total: m.hunters.length,
        zone: zoneHud(p, zn),
        loadout: loadoutHud(p),
        radarRange: gearMap.controller.radarRange,
        radar: radar(p),
      };
    };

    return m;
  }

  GZ.Battle = { createMatch };
})();
