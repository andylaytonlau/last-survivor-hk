(function () {
  const GZ = (window.GZ = window.GZ || {});
  const T = GZ.Types;
  const { toast, modal, esc } = GZ.UI;
  const bus = new T.EventBus();
  GZ.bus = bus;

  const $ = (id) => document.getElementById(id);
  const state = {
    account: null,
    guest: false,
    gears: [],
    actions: {},
    match: null,
    token: null,
    bench: false,
    benchDone: false,
    benchStartedAt: 0,
  };
  GZ.debug = { state, bus };

  function queryFlag(name, val) {
    try {
      return new URLSearchParams(location.search).get(name) === (val == null ? '1' : val);
    } catch (e) {
      return false;
    }
  }

  function showScreen(name) {
    ['login', 'room', 'battle'].forEach((n) => $('screen-' + n).classList.toggle('active', n === name));
    bus.emit(T.BUS.SCREEN_SHOW, name);
  }

  async function loadJSON(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error('載入失敗：' + url);
    return r.json();
  }

  const GUEST_NAMES = ['加藤', '玲香', '西丈一郎', '岸本', '稻葉', '桜井', '鈴木', '田中'];
  function newGuestCharacter(prev) {
    const gen = prev ? prev.generation + 1 : 1;
    return {
      name: GUEST_NAMES[Math.floor(Math.random() * GUEST_NAMES.length)] + '#' + gen,
      generation: gen,
      baseStats: T.rollBaseStats(Math.random),
      isAlive: true,
      inheritedStat: null,
    };
  }
  function makeGuest() {
    return {
      accountCode: '訪客',
      totalPoints: 0,
      hundredPointClears: 0,
      unlockedHighTierGear: [],
      hiddenCompartmentFound: false,
      loadout: T.defaultLoadout(),
      currentCharacter: newGuestCharacter(null),
      story: { cleared: [], clears: {} },
    };
  }

  function setAccount(acc) {
    state.account = acc;
    bus.emit(T.BUS.ACCOUNT_CHANGED, acc);
    if ($('screen-room').classList.contains('active')) GZ.UI.Room.render();
  }

  function enterRoom() {
    showScreen('room');
    GZ.UI.Room.mount($('screen-room'), state);
  }

  // ---------- 帳號動作 ----------
  state.actions = {
    async saveLoadout(lo) {
      if (state.guest) {
        const err = T.validateLoadout(lo, state.gears, state.account);
        if (err) throw new Error(err);
        state.account.loadout = lo;
        return setAccount(state.account);
      }
      const r = await GZ.Net.saveLoadout(lo);
      setAccount(r.account);
    },
    async openHidden() {
      if (state.guest) {
        state.account.hiddenCompartmentFound = true;
        return setAccount(state.account);
      }
      const r = await GZ.Net.openHidden();
      setAccount(r.account);
    },
    async hundredChoice(opt) {
      if (state.guest) throw new Error('訪客無法使用 100 分選單');
      const r = await GZ.Net.hundredChoice(opt);
      setAccount(r.account);
      return r;
    },
    sortie: () => sortie(),
    startStory: (chapterId, opts) => startStory(chapterId, opts),
    startCoopStory: (p) => startCoopStory(p),
    logout() {
      if (!state.guest) GZ.Net.leaveRoom().catch(() => {});
      state.account = null;
      state.guest = false;
      GZ.UI.Login.mount($('screen-login'), loginActions);
      showScreen('login');
    },
  };

  const loginActions = {
    async login(code) {
      const r = await GZ.Net.login(code);
      state.guest = false;
      state.account = r.account;
      if (r.regenerated) toast('你的上一個角色已陣亡，系統為你生成了新角色');
      enterRoom();
    },
    async newAccount() {
      const r = await GZ.Net.newAccount();
      state.guest = false;
      state.account = r.account;
      GZ.UI.Login.showNewCode(r.account, enterRoom);
    },
    guest() {
      state.guest = true;
      state.account = makeGuest();
      enterRoom();
    },
  };

  // ---------- 出擊 ----------
  function showMatching(text, onCancel) {
    const el = $('matching');
    el.classList.remove('hidden');
    el.innerHTML = `<div class="bigsfx" style="font-size:56px;font-weight:900;font-style:italic;color:#ff2a55;text-shadow:3px 3px 0 #000">ズズズ…</div>
      <h2 id="mt-text">${esc(text)}</h2>${onCancel ? '<button class="btn ghost" id="mt-cancel">取消</button>' : ''}`;
    if (onCancel) el.querySelector('#mt-cancel').addEventListener('click', onCancel);
  }
  function hideMatching() {
    $('matching').classList.add('hidden');
    $('matching').innerHTML = '';
  }

  function teleportSequence(done, area) {
    const ch = state.account && state.account.currentCharacter;
    const label = area || '旺角街區';
    // CI／基準：?bench=1 跳過過場，直接入戰鬥
    if (state.bench) {
      hideMatching();
      done();
      return;
    }
    // 電影級靜幀骨架 → 短傳送閃白 → 即時戰鬥（可點擊跳過，唔阻玩）
    const runFlash = (next) => {
      const el = $('matching');
      el.classList.remove('hidden');
      el.innerHTML =
        '<div class="tele"><div class="tele-beam"></div><div class="tele-lines"><b>ズズズ…</b><span>轉送開始</span><span>目標區域：' +
        esc(label) +
        '</span><span>' +
        esc(ch ? ch.name : '') +
        '　裝備確認完畢</span><small>戰鬥不會暫停・死亡即永久死亡</small></div></div>';
      if (GZ.Audio) GZ.Audio.play('teleportFlash', 0.85);
      setTimeout(() => {
        const t = el.querySelector('.tele');
        if (t) t.classList.add('flash');
      }, 420);
      setTimeout(() => {
        hideMatching();
        next();
      }, 780);
    };
    if (GZ.Cinematic && GZ.Cinematic.play) {
      GZ.Cinematic.play(
        {
          sequence: 'blackroom',
          still: /黑球|房間/.test(label) ? 'ball' : 'street',
          title: 'ズズズ…',
          lines: ['轉送開始', '目標區域：' + label, (ch ? ch.name + '　' : '') + '裝備確認完畢'],
          ms: 1600,
        },
        () => runFlash(done)
      );
    } else {
      runFlash(done);
    }
  }

  async function startStory(chapterId, opts) {
    opts = opts || {};
    const ch = GZ.Data.story.chapters.find((c) => c.id === chapterId);
    if (!ch) throw new Error('未知章節');
    if (!T.chapterUnlocked(GZ.Data.story.chapters, (state.account.story || {}).cleared, chapterId)) throw new Error('請先通關上一章');
    const mode = opts.mode || 'solo';
    const allies = opts.allies != null ? opts.allies : mode === 'ai' ? 2 : 0;
    let p = { seed: Math.floor(Math.random() * 1e6) + 1, token: null };
    if (!state.guest) {
      const r = await GZ.Net.storyStart(chapterId);
      p = { seed: r.seed, token: r.token };
      state.account = r.account;
    }
    p.botCount = allies;
    p.story = ch;
    p.storyAllies = allies;
    p.storyMode = mode;
    teleportSequence(() => startMatch(p), '第 ' + ch.no + ' 章・' + ch.area);
  }

  function startCoopStory(p) {
    const ch = GZ.Data.story.chapters.find((c) => c.id === p.chapterId);
    if (!ch) return toast('未知章節', true);
    state.coop = { code: p.code, host: true };
    teleportSequence(
      () =>
        startMatch({
          seed: p.seed,
          token: p.token,
          botCount: 0,
          story: ch,
          storyAllies: 0,
          storyMode: 'coop',
          coop: true,
          coopRoster: p.roster || [],
        }),
      '合作・第 ' + ch.no + ' 章・' + ch.area
    );
  }

  async function sortie() {
    if (state.guest) {
      const seed = state.bench ? 4242 : Math.floor(Math.random() * 1e6) + 1;
      // 基準：少 bot 減 AI 噪音，專注地圖／燈／陰影 draw cost
      const botCount = state.bench ? 3 : T.MATCH.MAX_HUNTERS - 1;
      teleportSequence(() => startMatch({ seed, botCount, token: null }));
      return;
    }
    let cancelled = false;
    const cancel = async () => {
      cancelled = true;
      GZ.Net.handlers.roomStart = null;
      hideMatching();
      GZ.Net.leaveRoom().catch(() => {});
    };
    showMatching('配對中…（不足 12 人將由 AI 獵人補滿）', cancel);
    GZ.Net.handlers.roomUpdate = (p) => {
      const t = $('mt-text');
      if (t) t.textContent = '配對中：真人 ' + p.humans + ' 人，AI 補位 ' + p.bots + ' 人';
    };
    GZ.Net.handlers.roomStart = (p) => {
      if (cancelled) return;
      teleportSequence(() => startMatch(p));
    };
    try {
      await GZ.Net.joinRoom();
    } catch (e) {
      hideMatching();
      toast(e.message, true);
    }
  }

  // ---------- 戰鬥 ----------
  let raf = 0;
  let last = 0;
  let frame = 0;
  let canvas;
  let inputCtl = null;

  function resize() {
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    void dpr;
    if (GZ.Renderer3D) GZ.Renderer3D.resize(w, h);
  }

  function whenThree(fn) {
    if (window.THREE) return fn();
    window.addEventListener('three-ready', () => fn(), { once: true });
  }

  function startMatch(p) {
    whenThree(() => startMatchReady(p));
  }

  function startMatchReady(p) {
    const ch = state.account.currentCharacter;
    canvas = $('game');
    state.token = p.token;
    showScreen('battle');
    const m = GZ.Battle.createMatch({
      data: GZ.Data,
      bus,
      seed: p.seed,
      botCount: p.botCount,
      story: p.story
        ? { chapter: p.story, allies: p.storyAllies, coop: !!p.coop, coopRoster: p.coopRoster }
        : undefined,
      player: { name: ch.name, base: ch.baseStats, loadout: Object.assign({}, state.account.loadout) },
      onEnd: (r) => onMatchEnd(r),
    });
    state.match = m;
    GZ.debug.match = m;
    GZ.Renderer3D.init(canvas, m);
    resize();
    GZ.UI.HUD.mount($('hud'), bus, GZ.Data.map);
    GZ.UI.HUD.setLocked(false);
    inputCtl = GZ.Input.bind(m, canvas, { onLockChange: (on) => GZ.UI.HUD.setLocked(on || !!(state.match && state.match.over)) });
    m.onSound = (k, v) => GZ.Audio && GZ.Audio.play(k, v);
    if (p.coop) {
      m.onStoryProgress = (payload) => {
        GZ.Net.coopProgress(payload).catch(() => {});
      };
      GZ.Net.handlers.coopProgress = (payload) => GZ.Story.applyProgress(m, payload);
      GZ.Net.handlers.coopPing = (msg) => {
        if (!msg || msg.x == null) return;
        m.fxRing(msg.x, msg.y, 70, '#00f0ff', 1.2);
        m.fxText(msg.x, msg.y, (msg.name || '隊友') + ' 標記', '#00f0ff', 1.2, 16, 0, 80);
      };
      GZ.Net.handlers.coopMember = (msg) => {
        if (m.story && msg.coopAlive != null) m.story.coopAlive = msg.coopAlive;
        if (msg && msg.alive === false) m.announce((msg.name || '隊友') + ' 永久出局', null);
      };
      if (state._coopPingKey) window.removeEventListener('keydown', state._coopPingKey);
      state._coopPingKey = (e) => {
        if (e.code === 'KeyV' && state.match && !state.match.over) {
          const pl = state.match.player;
          GZ.Net.coopPing(pl.x, pl.y).catch(() => {});
          m.fxRing(pl.x, pl.y, 60, '#9fe8f0', 0.8);
        }
      };
      window.addEventListener('keydown', state._coopPingKey);
    }
    last = performance.now();
    frame = 0;
    if (state.bench) state.benchStartedAt = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
    bus.emit(T.BUS.BATTLE_START, m);
  }

  function loop(now) {
    const m = state.match;
    if (!m) return;
    const rawDt = Math.min(0.25, (now - last) / 1000);
    last = now;
    const steps = Math.max(1, Math.ceil(rawDt / 0.034));
    const rdt = rawDt / steps;
    for (let i = 0; i < steps; i++) {
      m.realTick(rdt);
      if (inputCtl) inputCtl.tick(rdt);
      const dt = rdt * m.timeScale();
      m.update(m.over ? dt * 0.5 : dt);
    }
    GZ.Renderer3D.draw(m, now / 1000, Math.min(0.05, rawDt));
    if (frame++ % 2 === 0) bus.emit(T.BUS.BATTLE_SNAPSHOT, m.snapshot());
    // headless／軟渲染 RAF 可能 ~1fps：用時間或幀數任一達標即可
    const benchReady =
      state.bench &&
      !state.benchDone &&
      (frame >= 45 || (state.benchStartedAt && now - state.benchStartedAt >= 3500));
    if (benchReady) {
      state.benchDone = true;
      const snap = GZ.Renderer3D.perfSnapshot ? GZ.Renderer3D.perfSnapshot() : GZ.Renderer3D.stats();
      let gpu = '';
      try {
        const gl = document.createElement('canvas').getContext('webgl');
        const dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
        gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      } catch (e) {
        gpu = '';
      }
      const soft = /SwiftShader|llvmpipe|softpipe|Microsoft Basic Render/i.test(gpu);
      window.__GZ_PERF_BENCH__ = Object.assign(
        {
          ready: true,
          seed: m.seed,
          frame: frame,
          softRenderer: soft,
          gpu: gpu || null,
          ua: navigator.userAgent,
          at: new Date().toISOString(),
        },
        snap || {}
      );
    }
    raf = requestAnimationFrame(loop);
  }

  function forfeit() {
    const m = state.match;
    if (!m || m.over || state.forfeitOpen) return;
    state.forfeitOpen = true;
    if (document.pointerLockElement) document.exitPointerLock();
    const md = modal(
      `<h1>放棄本局？</h1><div class="perma">放棄等同陣亡：角色永久死亡，裝備清空，僅保留積分、100 分通關次數與已解鎖神裝。</div>
       <div class="row"><button class="btn red" id="f-yes">放棄並陣亡</button><button class="btn ghost" id="f-no">繼續戰鬥</button></div>`,
      { persistent: true }
    );
    const done = () => {
      state.forfeitOpen = false;
      md.close();
    };
    md.el.querySelector('#f-no').addEventListener('click', done);
    md.el.querySelector('#f-yes').addEventListener('click', () => {
      done();
      m.kill(m.player, null);
    });
  }
  bus.on(T.BUS.CMD_QUIT, forfeit);
  bus.on(T.BUS.CMD_DODGE, () => state.match && state.match.cmdDodge());
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.match && !state.match.over && !(inputCtl && inputCtl.isLocked())) forfeit();
  });

  async function onMatchEnd(r) {
    const m = state.match;
    GZ.UI.HUD.setLocked(true);
    if (document.pointerLockElement) document.exitPointerLock();
    const ch = state.account.currentCharacter;
    const ctx = { generation: ch.generation, onBack: () => leaveBattle(), earned: r.earnedPoints };
    setTimeout(async () => {
      if (state.guest && r.story) {
        const acc = state.account;
        acc.story = acc.story || { cleared: [], clears: {} };
        const ch = GZ.Data.story.chapters.find((c) => c.id === r.story.chapterId);
        const e = T.storyEarned(ch, { cleared: r.story.cleared, died: r.died, kills: r.kills }, acc.story.cleared);
        acc.totalPoints += e.earned;
        ctx.earned = e.earned;
        ctx.firstClear = e.first;
        ctx.totalPoints = acc.totalPoints;
        if (e.cleared) {
          if (e.first) acc.story.cleared.push(ch.id);
          acc.story.clears[ch.id] = (acc.story.clears[ch.id] || 0) + 1;
        }
        if (r.died) {
          acc.currentCharacter.isAlive = false;
          acc.loadout = T.defaultLoadout();
        }
      } else if (state.guest) {
        const acc = state.account;
        acc.totalPoints += r.earnedPoints;
        ctx.totalPoints = acc.totalPoints;
        if (r.died) {
          acc.currentCharacter.isAlive = false;
          acc.loadout = T.defaultLoadout();
        }
      } else if (r.story) {
        try {
          const rep = { chapterId: r.story.chapterId, cleared: r.story.cleared, died: r.died, kills: r.kills };
          const s = await GZ.Net.storySettle(state.token, rep);
          ctx.earned = s.earned;
          ctx.totalPoints = s.account.totalPoints;
          ctx.firstClear = s.firstClear;
          ctx.deathBeat = r.story.deathBeat;
          ctx.outro = r.story.outro;
          state.account = s.account;
          if (r.died && state.match && state.match.story && state.match.story.hostDriven) {
            GZ.Net.coopMemberDied().catch(() => {});
          }
        } catch (e) {
          ctx.error = '結算失敗：' + e.message + '（本局積分未計入）';
        }
      } else {
        try {
          const rep = { kills: r.kills, placement: r.placement, died: r.died };
          const s = await GZ.Net.settle(state.token, rep);
          ctx.earned = s.earned;
          ctx.totalPoints = s.account.totalPoints;
          ctx.canHundred = s.account.totalPoints >= T.MATCH.HUNDRED_COST;
          state.account = s.account;
        } catch (e) {
          ctx.error = '結算失敗：' + e.message + '（本局積分未計入）';
        }
      }
      GZ.UI.HUD.showResult(r, ctx);
    }, 900);
    void m;
  }

  async function leaveBattle() {
    cancelAnimationFrame(raf);
    const m = state.match;
    if (inputCtl) inputCtl.unbind();
    inputCtl = null;
    if (state._coopPingKey) {
      window.removeEventListener('keydown', state._coopPingKey);
      state._coopPingKey = null;
    }
    GZ.Net.handlers.coopProgress = null;
    GZ.Net.handlers.coopPing = null;
    GZ.Net.handlers.coopMember = null;
    if (GZ.Renderer3D) GZ.Renderer3D.dispose();
    state.match = null;
    GZ.debug.match = null;
    GZ.UI.HUD.unmount();
    state.token = null;
    state.coop = null;
    if (state.account) {
      if (state.guest) {
        if (!state.account.currentCharacter.isAlive) {
          state.account.currentCharacter = newGuestCharacter(state.account.currentCharacter);
          toast('新一代角色已生成');
        }
      } else {
        try {
          const r = await GZ.Net.ensureCharacter();
          state.account = r.account;
          if (r.regenerated) toast('系統為你生成了新一代角色');
        } catch (e) {
          toast(e.message, true);
        }
      }
    }
    enterRoom();
  }

  window.addEventListener('resize', resize);

  // ---------- 啟動 ----------
  (async function boot() {
    state.bench = queryFlag('bench');
    try {
      const [gears, aliens, maps, sfx, story] = await Promise.all([
        loadJSON('data/gears.json'),
        loadJSON('data/aliens.json'),
        loadJSON('data/maps.json'),
        loadJSON('data/sfx.json'),
        loadJSON('data/story.json'),
      ]);
      state.gears = gears;
      GZ.Data = { gears, aliens, map: maps, sfx, story };
    } catch (e) {
      document.body.innerHTML = '<pre style="color:#f55;padding:20px">' + e.message + '</pre>';
      return;
    }
    await GZ.Net.connect();
    GZ.UI.Login.mount($('screen-login'), loginActions);
    showScreen('login');
    if (state.bench) {
      window.__GZ_PERF_BENCH__ = { ready: false };
      loginActions.guest();
      setTimeout(() => {
        try {
          sortie();
        } catch (e) {
          window.__GZ_PERF_BENCH__ = { ready: true, error: String(e && e.message ? e.message : e) };
        }
      }, 120);
    }
  })();
})();
