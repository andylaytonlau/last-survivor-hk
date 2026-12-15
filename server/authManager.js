/**
 * 主系統部：16 位密碼帳號、永久死亡、積分與 100 分兌換。
 * MVP 以 JSON 檔存檔（data/accounts.json），日後可換資料庫。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Types = require('../shared/types');

const GEARS = JSON.parse(fs.readFileSync(path.join(__dirname, '../client/data/gears.json'), 'utf8'));
const STORY = JSON.parse(fs.readFileSync(path.join(__dirname, '../client/data/story.json'), 'utf8'));
const CODE_RE = /^\d{16}$/;
const NAME_POOL = ['阿龍', '阿豪', '小雪', '阿明', '大強', '阿欣', '志偉', '嘉敏', '家輝', '詠琪', '子傑', '美玲', '天佑', '凱倫'];

class AuthManager {
  constructor(opts) {
    opts = opts || {};
    this.file = opts.file || path.join(__dirname, '../data/accounts.json');
    this.rng = opts.rng || (() => crypto.randomInt(0, 1e9) / 1e9);
    this.accounts = {};
    this.timer = null;
    this.persist = opts.persist !== false;
    this.load();
  }

  load() {
    if (!this.persist) return;
    try {
      this.accounts = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      this.accounts = {};
    }
  }

  save() {
    if (!this.persist) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 200);
  }

  flush() {
    if (!this.persist) return;
    clearTimeout(this.timer);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.accounts, null, 1));
    fs.renameSync(tmp, this.file);
  }

  genCode() {
    for (let tries = 0; tries < 50; tries++) {
      let s = String(1 + crypto.randomInt(0, 9));
      for (let i = 1; i < 16; i++) s += crypto.randomInt(0, 10);
      if (!this.accounts[s]) return s;
    }
    throw new Error('無法生成密碼，請重試');
  }

  newCharacter(prev, inherit) {
    const stats = Types.rollBaseStats(this.rng);
    if (inherit) stats[inherit.stat] = inherit.value;
    const gen = prev ? (prev.generation || 1) + 1 : 1;
    return {
      charId: 'char_' + crypto.randomBytes(3).toString('hex'),
      name: NAME_POOL[Math.floor(this.rng() * NAME_POOL.length)] + '_' + String(Math.floor(this.rng() * 900) + 100),
      generation: gen,
      isAlive: true,
      baseStats: stats,
      inheritedStat: inherit ? inherit.stat : null,
    };
  }

  createAccount() {
    const code = this.genCode();
    const acc = {
      accountCode: code,
      totalPoints: 0,
      hundredPointClears: 0,
      unlockedHighTierGear: [],
      hiddenCompartmentFound: false,
      loadout: Types.defaultLoadout(),
      currentCharacter: null,
      stats: { matches: 0, wins: 0, deaths: 0 },
      story: { cleared: [], clears: {} },
      createdAt: Date.now(),
    };
    acc.currentCharacter = this.newCharacter(null);
    this.accounts[code] = acc;
    this.save();
    return this.view(acc);
  }

  view(acc) {
    return JSON.parse(JSON.stringify(acc));
  }

  get(code) {
    const acc = typeof code === 'string' && CODE_RE.test(code) ? this.accounts[code] : null;
    if (!acc) throw new Error('找不到此帳號密碼');
    if (!acc.story) acc.story = { cleared: [], clears: {} };
    return acc;
  }

  ensureAlive(acc) {
    if (!acc.currentCharacter || !acc.currentCharacter.isAlive) {
      acc.currentCharacter = this.newCharacter(acc.currentCharacter);
      acc.loadout = Types.defaultLoadout();
      return true;
    }
    return false;
  }

  login(code) {
    const acc = this.get(code);
    const regenerated = this.ensureAlive(acc);
    this.save();
    return { account: this.view(acc), regenerated };
  }

  ensureCharacter(code) {
    const acc = this.get(code);
    const regenerated = this.ensureAlive(acc);
    this.save();
    return { account: this.view(acc), regenerated };
  }

  saveLoadout(code, loadout) {
    const acc = this.get(code);
    const clean = {};
    Types.LOADOUT_FIELDS.forEach((f) => (clean[f] = loadout && loadout[f] !== undefined ? loadout[f] : null));
    const err = Types.validateLoadout(clean, GEARS, acc);
    if (err) throw new Error(err);
    acc.loadout = clean;
    this.save();
    return { account: this.view(acc) };
  }

  openHidden(code) {
    const acc = this.get(code);
    const first = !acc.hiddenCompartmentFound;
    acc.hiddenCompartmentFound = true;
    this.save();
    return { account: this.view(acc), first };
  }

  hundredChoice(code, option) {
    const acc = this.get(code);
    const cost = Types.MATCH.HUNDRED_COST;
    if (acc.totalPoints < cost) throw new Error('積分不足 100 分');
    if (option === 1) {
      const prev = acc.currentCharacter;
      const stat = Types.highestStatKey(prev.baseStats);
      const from = prev.baseStats[stat];
      const value = Math.round(from * 1.05);
      acc.totalPoints -= cost;
      acc.hundredPointClears += 1;
      acc.currentCharacter = this.newCharacter(prev, { stat, value });
      acc.loadout = Types.defaultLoadout();
      this.save();
      return { account: this.view(acc), result: { option: 1, stat, from, value } };
    }
    if (option === 2) {
      const maxIdx = Math.min(acc.hundredPointClears, Types.HIGH_TIER_ORDER.length - 1);
      let gearId = null;
      for (let i = 0; i <= maxIdx; i++) {
        const id = Types.HIGH_TIER_ORDER[i];
        if (acc.unlockedHighTierGear.indexOf(id) === -1) {
          gearId = id;
          break;
        }
      }
      if (!gearId) throw new Error('目前可解鎖的神裝已全數取得，請選擇「解放自由」或繼續累積通關次數');
      acc.totalPoints -= cost;
      acc.hundredPointClears += 1;
      acc.unlockedHighTierGear.push(gearId);
      this.save();
      return { account: this.view(acc), result: { option: 2, gearId } };
    }
    if (option === 3) throw new Error('「復活同伴」尚未開放');
    throw new Error('無效的選項');
  }

  /** 結算：伺服器依回報的擊殺／名次重新計算積分（client 模擬權威階段的合理性驗證） */
  settle(code, report) {
    const acc = this.get(code);
    const r = report || {};
    const int = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)));
    const kills = {
      alien: int(r.kills && r.kills.alien, 0, 120),
      elite: int(r.kills && r.kills.elite, 0, 40),
      hunter: int(r.kills && r.kills.hunter, 0, Types.MATCH.MAX_HUNTERS - 1),
    };
    const placement = int(r.placement, 1, Types.MATCH.MAX_HUNTERS) || 1;
    const died = !!r.died;
    const earned = Types.computePoints(kills, placement, died);
    acc.totalPoints += earned;
    acc.stats = acc.stats || { matches: 0, wins: 0, deaths: 0 };
    acc.stats.matches += 1;
    if (!died && placement === 1) acc.stats.wins += 1;
    if (died) {
      acc.stats.deaths += 1;
      acc.currentCharacter.isAlive = false;
      acc.loadout = Types.defaultLoadout();
    }
    this.save();
    return { account: this.view(acc), earned, died, placement, kills };
  }

  /** 故事章節是否已解鎖：第 1 章永遠開放，之後須通關上一章 */
  chapterUnlocked(acc, chapterId) {
    if (!STORY.chapters.some((c) => c.id === chapterId)) throw new Error('未知章節');
    return Types.chapterUnlocked(STORY.chapters, acc.story.cleared, chapterId);
  }

  storyStart(code, chapterId) {
    const acc = this.get(code);
    this.ensureAlive(acc);
    if (!this.chapterUnlocked(acc, chapterId)) throw new Error('請先通關上一章');
    this.save();
    return { account: this.view(acc), chapterId };
  }

  /** 故事結算：擊殺數受章節上限約束；通關首次拿全額獎勵，重玩只拿 25%；陣亡同樣永久死亡 */
  storySettle(code, chapterId, report) {
    const acc = this.get(code);
    const ch = STORY.chapters.find((c) => c.id === chapterId);
    if (!ch) throw new Error('未知章節');
    const { earned, kills, died, cleared, first } = Types.storyEarned(ch, report, acc.story.cleared);
    acc.totalPoints += earned;
    acc.stats = acc.stats || { matches: 0, wins: 0, deaths: 0 };
    acc.stats.matches += 1;
    if (cleared) {
      if (first) acc.story.cleared.push(ch.id);
      acc.story.clears[ch.id] = (acc.story.clears[ch.id] || 0) + 1;
    }
    if (died) {
      acc.stats.deaths += 1;
      acc.currentCharacter.isAlive = false;
      acc.loadout = Types.defaultLoadout();
    }
    this.save();
    return { account: this.view(acc), earned, died, cleared, firstClear: first, kills, chapterId: ch.id };
  }

  devGrantPoints(code, n) {
    const acc = this.get(code);
    acc.totalPoints += Math.max(0, Math.floor(n) || 0);
    this.save();
    return { account: this.view(acc) };
  }
}

module.exports = { AuthManager, CODE_RE, GEARS, STORY };
