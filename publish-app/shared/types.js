/**
 * 共用契約：事件名稱、積分表、資料型別與純函式規則（前後端共用，UMD）
 * Node:    const Types = require('../shared/types');
 * Browser: window.GZ.Types
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.GZ = root.GZ || {};
    root.GZ.Types = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const SOCKET = {
    AUTH_NEW: 'auth:new',
    AUTH_LOGIN: 'auth:login',
    ACCOUNT_ENSURE_CHAR: 'account:ensureCharacter',
    ACCOUNT_SAVE_LOADOUT: 'account:saveLoadout',
    ACCOUNT_OPEN_HIDDEN: 'account:openHidden',
    ACCOUNT_HUNDRED: 'account:hundredChoice',
    ROOM_JOIN: 'room:join',
    ROOM_LEAVE: 'room:leave',
    ROOM_UPDATE: 'room:update',
    ROOM_START: 'room:start',
    MATCH_SETTLE: 'match:settle',
    STORY_START: 'story:start',
    STORY_SETTLE: 'story:settle',
    COOP_CREATE: 'coop:create',
    COOP_JOIN: 'coop:join',
    COOP_LEAVE: 'coop:leave',
    COOP_UPDATE: 'coop:update',
    COOP_START: 'coop:start',
    COOP_PROGRESS: 'coop:progress',
    COOP_PING: 'coop:ping',
    COOP_MEMBER: 'coop:member',
    COOP_RECONNECT: 'coop:reconnect',
    DEV_GRANT_POINTS: 'dev:grantPoints',
  };

  const BUS = {
    SCREEN_SHOW: 'screen:show',
    BATTLE_START: 'battle:start',
    BATTLE_SNAPSHOT: 'battle:snapshot',
    BATTLE_END: 'battle:end',
    BATTLE_FEED: 'battle:feed',
    BATTLE_HIT: 'battle:hit',
    CMD_SKILL: 'battle:cmd:skill',
    CMD_QUIT: 'battle:cmd:quit',
    CMD_DODGE: 'battle:cmd:dodge',
    ACCOUNT_CHANGED: 'account:changed',
    TOAST: 'ui:toast',
  };

  /** 擊殺與捕捉分欄計分；捕捉分值與擊殺同級，但不計入 kills／連殺 */
  const POINTS = {
    alien: 2,
    elite: 5,
    hunter: 10,
    captureAlien: 2,
    captureElite: 5,
    captureHunter: 10,
    chicken: 30,
    place2or3: 15,
  };

  const MATCH = { MAX_HUNTERS: 12, DURATION_SEC: 480, FILL_WAIT_MS: 3000, HUNDRED_COST: 100 };

  /**
   * 打擊感常數（秒／模擬單位）。全部集中喺呢度，方便調手感。
   * hitstop 目標區間 40–80ms：輕擊 45、重擊／擊殺 70–80。
   */
  const FEEL = {
    hitstop: { light: 0.05, heavy: 0.08, killAlien: 0.075, killHunter: 0.08, taken: 0.05, takenHeavy: 0.075 },
    shake: { light: 2.8, heavy: 7.5, kill: 8, killHunter: 10, taken: 5.5, takenHeavy: 11, muzzle: 0.85 },
    fovKick: { light: 3.2, heavy: 9 },
    bloom: { decayPerSec: 1.7, spreadRad: 0.15, adsMult: 0.35, max: 1, hitPop: 0.5 },
    flinch: { light: 0.2, heavy: 0.4, staggerHeavy: 0.38, staggerBigFrac: 0.1, staggerLight: 0.22, staggerCd: 0.65, bigMult: 0.5, slowMult: 0.22 },
    /** 倒地：重擊或單發傷害 ≥ maxHp×frac；玩家／敵人都適用 */
    knockdown: { frac: 0.16, dur: 0.9, getup: 0.35, cd: 1.4 },
    flash: { light: 0.18, heavy: 0.32 },
    trail: { len: 0.11, minLen: 1.6, maxLen: 6 },
    sfxThrottle: 0.12,
  };

  /**
   * 戰鬥平衡（單一事實來源，gears.json 內每件武器的 _balance 欄位記錄角色定位）。
   *
   * TTK 目標：標準獵人（基礎屬性 120HP／100 藍液／防 8／Gantz 強化服；Lv1 攻擊 18）
   * 喺武器最佳交戰距離、持續命中＋開場放一次特殊技，真實時間 1.5–2.5 秒擊殺。
   * 近戰風險高 → 偏低（快）；遠程／延遲爆發 → 偏高（慢）。
   *
   *   武器       定位         最佳距離 TTK    DPS(raw) 射程 bloom/發 特殊（raw 爆發）
   *   X 槍       中距延時     260      2.3s   84       380  0.16     基本：瞄準鎖定 1.0s 後引爆，收火取消（×2）；Q 技 1.5s 範圍引爆（202）
   *   X 霰彈槍   近中扇形     170      1.9s   160(全中) 520  0.42     雙扳機扇形鎖定（86）；>1.25x 距離 TTK≈3.5s
   *   Gantz 刀   近戰爆發     60       2.0s   120      90   —        居合斬 dash（187）
   *   Z 槍       重擊慢速     300      2.4s   120      400  0.70     蓄力重力場＋暈 1.2s（216）
   *   強化服     近戰重擊     55       1.9s   112      85   —        肘部光束炮（148）
   *
   * 量度方法見 tests/helpers/ttk.js（真實時間，包含 hitstop）；數值細節見 gears.json 各武器 _balance。
   * 無特殊技 TTK：X 槍 ≈4.5s（要維持鎖定先引爆）、霰彈槍 ≈2.6s、刀 ≈3.4s、Z 槍 ≈3.2s、強化服 ≈3.2s。
   */
  const BALANCE = {
    ttkTarget: { min: 1.5, max: 2.5 },
    /** 機器獵人（BOT）對玩家嘅傷害倍率：令 BOT 打你嘅 TTK 約為玩家打 BOT 嘅 2 倍，唔會單方面秒殺 */
    botVsPlayerMult: 0.5,
    /** BOT 互打倍率：拉長 BOT 之間嘅交火，避免開場數秒內互相清場 */
    botVsBotMult: 0.5,
    /** 玩家／BOT 互打共通倍率（TTK 已經由 gears.json 數值決定，故 =1） */
    pvpMult: 1,
    /** 標準獵人（TTK 量度對象） */
    standardHunter: { maxHp: 120, suitLiquidMax: 100, attack: 18, defense: 8, moveSpeed: 220 },
  };

  /**
   * 節奏與 BOT 行為常數。目標（12 人、480 秒）：60s 仍有 ≥10 人、120s ≥8、240s ≥5、360s ≥3，
   * 並由縮圈逼出最後決戰；開場唔會出現「全體同一秒開火」。
   */
  const PACE = {
    /** BOT 最早主動搵獵人交戰嘅時間（秒）及每個 BOT 嘅額外隨機延遲 */
    engageFrom: 32,
    engageSpread: 55,
    /** 呢個時間後（約第 3 階段縮圈）BOT 更主動搵人，確保決賽圈有衝突 */
    lateGameSec: 330,
    /** BOT 性格：range 為索敵範圍倍率，initiative 為每次遭遇主動開戰機率 */
    styles: {
      passive: { range: 0.7, initiative: 0.05 },
      balanced: { range: 1, initiative: 0.15 },
      hunter: { range: 1.35, initiative: 0.38 },
    },
    /** 發現獵人後到開火前嘅反應時間（秒）；期間頭頂出現警示 */
    reactSec: 0.58,
    /** BOT 閃避（無敵幀）冷卻 */
    botDodgeCd: 3.2,
    /**
     * 原著對齊：戰鬥服藍液唔自動回；只靠升級／擊殺／底牌／補給等主動回復。
     * 保留欄位兼容舊測／調參，預設 0。
     */
    liquidRegenDelay: 99999,
    liquidRegenPerSec: 0,
  };

  /**
   * 戰術層常數：破綻追擊、底牌（絕地反擊）、補給艙、連殺與懸賞。
   * 設計目標：精英放大招之後有「懲罰窗口」，殘血有一次翻盤機會，每 ~90 秒有一個必爭點，擊殺有即時回報。
   */
  const TACTICS = {
    exposedSec: 1.4,
    exposedMult: 1.45,
    /** 側擊／背擊：相對目標 facing 的夾角（弧度）；鼓勵走位繞後 */
    flankCos: 0.35,
    flankMult: 1.2,
    backstabCos: -0.55,
    backstabMult: 1.4,
    secondWindFrac: 0.25,
    adrenSec: 3.5,
    adrenSpeed: 1.18,
    adrenDefMult: 0.7,
    huntKillHeal: 0.22,
    huntKillLiquid: 0.4,
    streakWindow: 18,
    bountyKills: 2,
    bountyMult: 1.5,
    supplyTimes: [50, 125, 210, 300],
    supplyLife: 42,
    supplyRadius: 52,
    supplyHeal: 0.5,
    supplyBuffSec: 14,
    supplyAtk: 1.2,
    eliteWaves: [80, 200, 300],
  };

  /** 2–4 人合作黑球房：房間碼、掉線保護、永久死亡規則（任務內死亡＝角色永久死亡；掉線 60 秒內可重連） */
  const COOP = {
    MIN: 2,
    MAX: 4,
    CODE_LEN: 6,
    RECONNECT_MS: 60000,
    START_WAIT_MS: 0,
    RULES_ZH:
      '合作規則：2–4 人同一任務；隊友永久死亡＝該角色出局（裝備清空），其餘繼續；掉線 60 秒內可重連，逾時視為本任務出局（角色仍存活，除非已陣亡）。進度以伺服器／房主同步為準。',
  };

  const STORY = { REWARD_CAP: 60, MAX_KILLS: 160, DEFAULT_ALLIES: 0 };

  const LOADOUT_FIELDS = ['suitId', 'primaryWeaponId', 'secondaryWeaponId', 'vehicleId'];
  const SLOT_OF_FIELD = {
    suitId: 'suit',
    primaryWeaponId: 'primary',
    secondaryWeaponId: 'secondary',
    vehicleId: 'vehicle',
  };

  const HIGH_TIER_ORDER = ['z_gun', 'hard_suit', 'flying_bike', 'gantz_mech'];

  const STAT_KEYS = ['maxHp', 'suitLiquidMax', 'attack', 'defense', 'moveSpeed'];
  const STAT_RANGES = {
    maxHp: [100, 140],
    suitLiquidMax: [80, 120],
    attack: [14, 22],
    defense: [5, 11],
    moveSpeed: [200, 240],
  };
  const STAT_BASELINE = { maxHp: 120, suitLiquidMax: 100, attack: 18, defense: 8, moveSpeed: 220 };
  const STAT_LABELS = {
    maxHp: '生命',
    suitLiquidMax: '藍色液體',
    attack: '攻擊',
    defense: '防禦',
    moveSpeed: '移速',
  };

  const DEFAULT_LOADOUT = {
    suitId: 'gantz_suit',
    primaryWeaponId: 'x_gun',
    secondaryWeaponId: 'y_gun',
    vehicleId: null,
  };

  function defaultLoadout() {
    return Object.assign({}, DEFAULT_LOADOUT);
  }

  function randInt(rng, lo, hi) {
    return lo + Math.floor(rng() * (hi - lo + 1));
  }

  function rollBaseStats(rng) {
    const s = {};
    STAT_KEYS.forEach((k) => {
      s[k] = randInt(rng, STAT_RANGES[k][0], STAT_RANGES[k][1]);
    });
    return s;
  }

  function highestStatKey(stats) {
    let best = STAT_KEYS[0];
    let bestRatio = -Infinity;
    STAT_KEYS.forEach((k) => {
      const ratio = stats[k] / STAT_BASELINE[k];
      if (ratio > bestRatio) {
        bestRatio = ratio;
        best = k;
      }
    });
    return best;
  }

  /** 傳回擊殺＋捕捉與名次所對應的總積分（captures 可選） */
  function computePoints(kills, placement, died, captures) {
    const k = kills || {};
    const c = captures || {};
    let pts =
      (k.alien || 0) * POINTS.alien +
      (k.elite || 0) * POINTS.elite +
      (k.hunter || 0) * POINTS.hunter +
      (c.alien || 0) * POINTS.captureAlien +
      (c.elite || 0) * POINTS.captureElite +
      (c.hunter || 0) * POINTS.captureHunter;
    if (placement === 1 && !died) pts += POINTS.chicken;
    else if (placement === 2 || placement === 3) pts += POINTS.place2or3;
    return pts;
  }

  /** 故事結算（前後端共用，訪客本地結算亦用同一條公式）：擊殺／捕捉受章節上限約束，首次通關全額獎勵，重玩 25% */
  function storyEarned(chapter, report, clearedList) {
    const r = report || {};
    const int = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)));
    const cap = chapter.killCap || { alien: 40, elite: 6 };
    const kills = { alien: int(r.kills && r.kills.alien, 0, cap.alien), elite: int(r.kills && r.kills.elite, 0, cap.elite), hunter: 0 };
    const captures = {
      alien: int(r.captures && r.captures.alien, 0, cap.alien),
      elite: int(r.captures && r.captures.elite, 0, cap.elite),
      hunter: 0,
    };
    const died = !!r.died;
    const cleared = !!r.cleared && !died;
    const first = cleared && (clearedList || []).indexOf(chapter.id) === -1;
    let earned =
      kills.alien * POINTS.alien +
      kills.elite * POINTS.elite +
      captures.alien * POINTS.captureAlien +
      captures.elite * POINTS.captureElite;
    if (cleared) earned += first ? chapter.reward : Math.max(2, Math.floor(chapter.reward * 0.25));
    return { earned: Math.min(earned, STORY.REWARD_CAP), kills, captures, died, cleared, first };
  }

  function chapterUnlocked(chapters, clearedList, chapterId) {
    const i = chapters.findIndex((c) => c.id === chapterId);
    if (i < 0) return false;
    return i === 0 || (clearedList || []).indexOf(chapters[i - 1].id) !== -1;
  }

  function isGearAvailable(gear, account) {
    if (!gear) return false;
    const src = gear.unlockSource || 'BASE';
    if (src === 'BASE') return true;
    if (src === 'HIDDEN_COMPARTMENT') return !!account.hiddenCompartmentFound;
    return (account.unlockedHighTierGear || []).indexOf(gear.id) !== -1;
  }

  /** 驗證 loadout：每個欄位的裝備必須存在、可放入該欄、且帳號已取得。回傳錯誤字串或 null */
  function validateLoadout(loadout, gearList, account) {
    if (!loadout || typeof loadout !== 'object') return '無效的裝備設定';
    const byId = {};
    gearList.forEach((g) => (byId[g.id] = g));
    for (const field of LOADOUT_FIELDS) {
      const id = loadout[field];
      if (id === null || id === undefined) {
        if (field === 'suitId' || field === 'primaryWeaponId') return '戰鬥服與主武器不可為空';
        continue;
      }
      const g = byId[id];
      if (!g) return '未知裝備：' + id;
      if (!g.slots || g.slots.indexOf(SLOT_OF_FIELD[field]) === -1) return '裝備無法放入此欄位：' + id;
      if (!isGearAvailable(g, account)) return '尚未取得裝備：' + id;
    }
    return null;
  }

  class EventBus {
    constructor() {
      this.h = {};
    }
    on(name, fn) {
      (this.h[name] = this.h[name] || []).push(fn);
      return () => this.off(name, fn);
    }
    off(name, fn) {
      this.h[name] = (this.h[name] || []).filter((f) => f !== fn);
    }
    emit(name, payload) {
      (this.h[name] || []).slice().forEach((fn) => {
        try {
          fn(payload);
        } catch (e) {
          if (typeof console !== 'undefined') console.error('[EventBus]', name, e);
        }
      });
    }
  }

  return {
    SOCKET,
    BUS,
    POINTS,
    MATCH,
    FEEL,
    BALANCE,
    PACE,
    TACTICS,
    COOP,
    STORY,
    LOADOUT_FIELDS,
    SLOT_OF_FIELD,
    HIGH_TIER_ORDER,
    STAT_KEYS,
    STAT_RANGES,
    STAT_BASELINE,
    STAT_LABELS,
    DEFAULT_LOADOUT,
    defaultLoadout,
    rollBaseStats,
    highestStatKey,
    computePoints,
    storyEarned,
    chapterUnlocked,
    isGearAvailable,
    validateLoadout,
    randInt,
    EventBus,
  };
});
