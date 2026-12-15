(function () {
  const GZ = (window.GZ = window.GZ || {});
  const T = GZ.Types;
  const { esc } = GZ.UI;

  const VEH_NAME = { gantz_bike: 'Gantz 機車', flying_bike: '飛行器', gantz_mech: '巨型機器人' };
  const fmt = (s) => {
    s = Math.max(0, Math.ceil(s));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };

  const HUD = {
    mount(el, bus, map) {
      this.el = el;
      this.bus = bus;
      this.map = map;
      this.feedItems = [];
      el.innerHTML = `
        <div class="hud-pts"><small>本局積分</small><b id="h-pts">0</b><span id="h-kills">擊殺 0</span><span id="h-caps">捕捉 0</span></div>
        <div class="mission-clock" id="h-clock"><small>任務剩餘</small><b id="h-clock-n">0:00</b></div>
        <div class="hud-top">
          <div class="hud-chip time"><small>剩餘時間</small><b id="h-time">8:00</b></div>
          <div class="hud-chip zone" id="h-zonechip"><small id="h-zonelabel">縮圈倒數</small><b id="h-zone">--</b><em id="h-zonedmg"></em></div>
          <div class="hud-chip"><small>存活獵人</small><b id="h-alive">12</b></div>
        </div>
        <div class="story-panel" id="h-story"></div>
        <div class="supply-compass" id="h-supply"><i id="h-supply-arrow"></i><span id="h-supply-t"></span></div>
        <div class="buff-row" id="h-buff"></div>
        <div class="zone-compass" id="h-compass"><i id="h-compass-arrow"></i><span id="h-compass-t"></span></div>
        <div class="zone-edge" id="h-zedge"></div>
        <div class="kill-banner" id="h-kill"></div>
        <div class="ygun-ring" id="h-ygun" aria-hidden="true"><i></i><b>Y-GUN</b><span id="h-ygun-t">捕捉中</span></div>
        <div class="loadout-chip" id="h-loadout"></div>
        <div class="hud-right"><canvas class="minimap" id="h-mini" width="168" height="168"></canvas><div class="feed" id="h-feed"></div></div>
        <div class="hud-me" id="h-me">
          <div class="name"><span id="h-name">獵人</span><span class="lv" id="h-lv">Lv.1</span></div>
          <div class="bar-label" id="h-hplb">肉身</div>
          <div class="bar hp" id="h-hpbar"><i id="h-hp"></i><span id="h-hpt"></span></div>
          <div class="bar-label" id="h-liqlb">護甲藍液</div>
          <div class="bar liq" id="h-liqbar"><i id="h-liq"></i><span id="h-liqt"></span></div>
          <div class="bar exp" style="height:9px"><i id="h-exp"></i></div>
          <div class="over" id="h-over"></div>
          <div class="breach-banner" id="h-breach" aria-live="assertive">⚠ 戰鬥服破損・藍液洩漏・傷害直達肉身</div>
        </div>
        <div class="hud-skills" id="h-skills"></div>
        <div class="hud-help" id="h-help">WASD 移動・滑鼠瞄準・左鍵射擊／揮砍・右鍵精準瞄準・Space 跳躍・Shift 閃避・Q 主武器技・E 副武器技・F 隱身・R 載具・M 靜音</div>
        <div class="vig" id="h-vig"></div>
        <div class="vig-hurt" id="h-hurt"></div>
        <div class="dmg-dirs" id="h-dirs"></div>
        <div class="threats" id="h-threats"></div>
        <div class="crosshair" id="h-cross"><i class="t"></i><i class="b"></i><i class="l"></i><i class="r"></i><i class="dot"></i><div class="hitm" id="h-hitm"><i></i><i></i><i></i><i></i></div></div>
        <div class="aim-info" id="h-aim"></div>
        <div class="combo" id="h-combo"></div>
        <div class="hud-lock" id="h-lock"><div>點擊畫面開始瞄準</div><small>戰鬥不會暫停！</small><button class="btn red small" id="h-forfeit">放棄本局</button></div>
        <button class="btn ghost small hud-quit" id="h-quit">放棄</button>
        <div class="intro-banner" id="h-intro"><h1>ドドド</h1><p>傳送中…旺角街區</p></div>`;
      this.$ = (id) => el.querySelector('#' + id);
      const sk = this.$('h-skills');
      const KEYLABEL = { Q: 'Q', W: 'E', E: 'F', R: 'R' };
      ['Q', 'W', 'E', 'R'].forEach((k) => {
        const b = document.createElement('button');
        b.className = 'skill off';
        b.dataset.slot = k;
        b.innerHTML = `<span class="key">${KEYLABEL[k]}</span><span class="nm">—</span><span class="cd"></span><span class="cdt"></span>`;
        b.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          bus.emit(T.BUS.CMD_SKILL, k);
        });
        sk.appendChild(b);
      });
      this.skillEls = {};
      sk.querySelectorAll('.skill').forEach((b) => (this.skillEls[b.dataset.slot] = b));
      const dg = document.createElement('div');
      dg.className = 'skill dodge ready';
      dg.innerHTML = '<span class="key">⇧</span><span class="nm">閃避</span><span class="cd"></span><span class="cdt"></span>';
      dg.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        bus.emit(T.BUS.CMD_DODGE);
      });
      sk.appendChild(dg);
      this.dodgeEl = dg;
      this.$('h-quit').addEventListener('click', () => bus.emit(T.BUS.CMD_QUIT));
      this.$('h-forfeit').addEventListener('click', (e) => {
        e.stopPropagation();
        bus.emit(T.BUS.CMD_QUIT);
      });
      this.hurtT = 0;
      this.shown = {};
      this.helpAt = performance.now();
      this.mini = this.$('h-mini').getContext('2d');
      this.offs = [
        bus.on(T.BUS.BATTLE_SNAPSHOT, (s) => this.update(s)),
        bus.on(T.BUS.BATTLE_FEED, (f) => this.pushFeed(f)),
        bus.on(T.BUS.BATTLE_HIT, (h) => this.onHit(h)),
      ];
    },

    setLocked(locked) {
      const l = this.$ && this.$('h-lock');
      if (l) l.style.display = locked ? 'none' : 'flex';
    },

    onHit(h) {
      const el = this.$ && this.$('h-hitm');
      if (!el) return;
      if (h.kind === 'kill' && h.byPlayer) {
        const kb = this.$('h-kill');
        kb.innerHTML = '<small>' + (h.hunter ? '獵人擊殺' : h.elite ? '精英擊殺' : '擊殺') + '</small><b>' + esc(h.name || '') + '</b><em>+' + (h.pts || 0) + '</em>';
        kb.classList.remove('show', 'capture');
        void kb.offsetWidth;
        kb.classList.add('show');
        kb.classList.toggle('hunter', !!h.hunter);
      }
      if (h.kind === 'capture' && h.byPlayer) {
        const kb = this.$('h-kill');
        kb.innerHTML = '<small>' + (h.hunter ? '獵人捕捉' : h.elite ? '精英捕捉' : '捕捉') + '</small><b>' + esc(h.name || '') + '</b><em>+' + (h.pts || 0) + '</em>';
        kb.classList.remove('show', 'hunter');
        void kb.offsetWidth;
        kb.classList.add('show', 'capture');
      }
      if (h.kind === 'dealt' || h.kind === 'kill' || h.kind === 'capture') {
        const c = this.$('h-cross');
        c.classList.remove('pop');
        void c.offsetWidth;
        c.classList.add('pop');
        el.className = 'hitm show' + (h.kill || h.kind === 'kill' ? ' kill' : h.heavy ? ' heavy' : '');
        void el.offsetWidth;
        el.className = 'hitm show' + (h.kill || h.kind === 'kill' ? ' kill' : h.heavy ? ' heavy' : '');
        clearTimeout(this.hitT);
        this.hitT = setTimeout(() => (el.className = 'hitm'), h.kill ? 320 : 140);
      } else if (h.kind === 'taken') {
        const dirs = this.$('h-dirs');
        const d = document.createElement('div');
        d.className = 'dmg-dir' + (h.heavy ? ' heavy' : '') + (h.flesh > 0 ? ' flesh' : h.armor > 0 ? ' armor' : '');
        d.style.transform = 'rotate(' + (h.bearing * 180) / Math.PI + 'deg)';
        dirs.appendChild(d);
        setTimeout(() => d.remove(), 900);
        const hu = this.$('h-hurt');
        hu.style.opacity = h.flesh > 0 || h.breached ? (h.heavy ? 0.9 : 0.65) : h.heavy ? 0.45 : 0.28;
        hu.classList.toggle('flesh', !!(h.flesh > 0 || h.breached));
        clearTimeout(this.hurtT);
        this.hurtT = setTimeout(() => {
          hu.style.opacity = 0;
          hu.classList.remove('flesh');
        }, 160);
        if (h.breached) {
          const me = this.$('h-me');
          if (me) {
            me.classList.remove('breach-flash');
            void me.offsetWidth;
            me.classList.add('breach-flash');
          }
        }
        const tip = this.$('h-liqlb');
        if (tip && (h.armor > 0 || h.flesh > 0)) {
          tip.dataset.tip = h.breached ? '破損！' : h.flesh > 0 ? '肉身 -' + h.flesh : '護甲 -' + h.armor;
          tip.classList.add('ping');
          clearTimeout(this.liqTipT);
          this.liqTipT = setTimeout(() => tip.classList.remove('ping'), 700);
        }
      } else if (h.kind === 'suit_breach') {
        const me = this.$('h-me');
        const br = this.$('h-breach');
        if (me) {
          me.classList.add('breached');
          me.classList.remove('breach-flash');
          void me.offsetWidth;
          me.classList.add('breach-flash');
        }
        if (br) {
          br.classList.add('show');
          clearTimeout(this.breachT);
          this.breachT = setTimeout(() => br.classList.add('hold'), 80);
        }
      } else if (h.kind === 'dodge') {
        const c = this.$('h-cross');
        c.classList.remove('dodged');
        void c.offsetWidth;
        c.classList.add('dodged');
      }
    },

    unmount() {
      (this.offs || []).forEach((o) => o());
      this.offs = [];
      if (this.el) this.el.innerHTML = '';
    },

    pushFeed(f) {
      const feed = this.$('h-feed');
      if (!feed) return;
      const d = document.createElement('div');
      d.textContent = f.text;
      if (f.kind === 'announce') d.className = 'announce';
      else if (f.kind === 'streak') d.className = 'streak';
      feed.appendChild(d);
      while (feed.children.length > 5) feed.firstChild.remove();
      setTimeout(() => d.remove(), 6000);
    },

    updateStory(s) {
      const box = this.$('h-story');
      const st = s.story;
      const zc = this.$('h-zonechip');
      const aliveChip = this.$('h-alive').parentNode;
      zc.style.display = st ? 'none' : '';
      aliveChip.querySelector('small').textContent = st ? '隊友' : '存活獵人';
      if (!st) {
        box.style.display = 'none';
        return;
      }
      this.$('h-alive').textContent = st.allies + '/' + st.alliesTotal;
      box.style.display = 'block';
      const lim = st.stageLeft != null ? '<em class="lim' + (st.stageLeft < 20 ? ' warn' : '') + '">限時 ' + fmt(st.stageLeft) + '</em>' : '';
      const named = (st.named || []).map((n) => '<div class="boss"><span>' + esc(n.name) + '</span><i style="width:' + Math.round(n.hp * 100) + '%"></i></div>').join('');
      const mk = st.marker ? '<div class="mk"><i style="transform:rotate(' + (st.marker.bearing * 180) / Math.PI + 'deg)"></i><span>' + Math.round(st.marker.d / 24) + 'm</span></div>' : '';
      box.innerHTML = '<small>' + esc(st.chapter) + '　' + st.stage + '/' + st.stages + '</small><b>' + esc(st.title) + '</b>' + lim +
        '<div class="obj">' + esc(st.label || st.hint) + '</div><div class="pbar"><i style="width:' + Math.round(st.progress * 100) + '%"></i></div>' + mk + named +
        (st.hint && st.label ? '<div class="hint">' + esc(st.hint) + '</div>' : '');
    },

    updateClock(s) {
      const clock = this.$('h-clock');
      const st = s.story;
      if (!clock) return;
      const on = !!(st && st.missionLeft != null && !s.intro);
      this.el.classList.toggle('story', !!st);
      clock.classList.toggle('show', on);
      if (!on) return;
      const left = st.missionLeft;
      this.$('h-clock-n').textContent = fmt(left);
      clock.classList.toggle('urgent', !!st.missionUrgent);
      clock.classList.toggle('hot', st.missionUrgent && left <= 10);
    },

    update(s) {
      const p = s.player;
      this.$('h-time').textContent = fmt(s.remaining);
      this.updateClock(s);
      this.$('h-alive').textContent = s.alive + '/' + s.total;
      this.updateStory(s);
      this.updateTactics(s);
      const zc = this.$('h-zonechip');
      this.$('h-zonelabel').textContent = s.zone.label;
      this.$('h-zone').textContent = s.zone.label === '最終安全圈' ? '堅守' : fmt(s.zone.sec);
      zc.classList.toggle('danger', s.zone.shrinking);
      zc.classList.toggle('alert', p.outside || s.zone.warn);
      this.$('h-zonedmg').textContent = s.zone.label === '最終安全圈' ? '圈外 ' + +s.zone.dmg.toFixed(2) + '%/秒' : '階段 ' + (s.zone.phase + 1) + '/' + s.zone.total + '・圈外 ' + +s.zone.dmg.toFixed(2) + '%/秒';
      const comp = this.$('h-compass');
      const needArrow = !s.story && (p.outside || s.zone.shrinking || s.zone.warn || s.zone.edge < 140 || s.zone.nextEdge < 90);
      comp.classList.toggle('show', needArrow);
      if (needArrow) {
        this.$('h-compass-arrow').style.transform = 'rotate(' + (s.zone.bearing * 180) / Math.PI + 'deg)';
        const dd = Math.max(0, Math.round(-s.zone.nextEdge / 24));
        this.$('h-compass-t').textContent = p.outside ? '回圈！' + Math.round(-s.zone.edge / 24) + 'm' : s.zone.nextEdge < 0 ? '新圈 ' + dd + 'm' : '安全';
        comp.classList.toggle('out', p.outside || s.zone.nextEdge < 0);
      }
      this.$('h-zedge').style.opacity = p.outside ? 0.75 : s.zone.warn ? 0.28 + 0.2 * Math.abs(Math.sin(s.t * 6)) : 0;
      const lo = s.loadout;
      if (lo && this.shown.lo !== lo.primary + lo.secondary + lo.suit) {
        this.shown.lo = lo.primary + lo.secondary + lo.suit;
        this.$('h-loadout').innerHTML = '<span>' + esc(lo.suit) + '</span><span>' + esc(lo.primary) + '</span><span>' + esc(lo.secondary) + '</span>' + (lo.vehicle !== '—' ? '<span>' + esc(lo.vehicle) + '</span>' : '');
      }
      if (this.helpAt && performance.now() - this.helpAt > 18000) {
        this.helpAt = 0;
        this.$('h-help') && this.$('h-help').classList.add('fade');
      }
      this.$('h-pts').textContent = p.earnedPoints;
      this.$('h-kills').textContent = '擊殺 星人 ' + (p.kills.alien + p.kills.elite) + '・獵人 ' + p.kills.hunter;
      const caps = p.captures || { alien: 0, elite: 0, hunter: 0 };
      this.$('h-caps').textContent = '捕捉 ' + (caps.alien + caps.elite + caps.hunter);
      const yg = this.$('h-ygun');
      if (s.ygun) {
        yg.classList.add('show');
        yg.style.setProperty('--prog', (s.ygun.prog * 100).toFixed(1) + '%');
        this.$('h-ygun-t').textContent = Math.round(s.ygun.prog * 100) + '%・' + (s.ygun.name || '目標');
        yg.classList.toggle('elite', !!s.ygun.elite);
        yg.classList.toggle('hunter', !!s.ygun.hunter);
      } else yg.classList.remove('show', 'elite', 'hunter');
      const loChip = this.$('h-loadout');
      if (loChip) loChip.classList.toggle('ygun-on', !!s.ygun);
      this.$('h-name').textContent = p.name;
      this.$('h-lv').textContent = 'Lv.' + p.level + (p.level >= 5 ? ' MAX' : '');
      const liqMax = Math.max(1, p.liquidMax || 1);
      const liqFrac = p.liquidMax > 0 ? p.liquid / liqMax : 0;
      const breached = !!(p.suitBreached || p.overload);
      this.$('h-hp').style.width = Math.max(0, (p.hp / p.maxHp) * 100) + '%';
      this.$('h-hpt').textContent = Math.ceil(p.hp) + ' / ' + p.maxHp;
      this.$('h-liq').style.width = Math.max(0, liqFrac * 100) + '%';
      this.$('h-liqt').textContent = breached ? '破損 0 / ' + p.liquidMax : Math.ceil(p.liquid) + ' / ' + p.liquidMax;
      const liqBar = this.$('h-liqbar');
      const me = this.$('h-me');
      if (liqBar) {
        liqBar.classList.toggle('empty', breached);
        liqBar.classList.toggle('low', !breached && liqFrac > 0 && liqFrac < 0.35);
        liqBar.classList.toggle('crit', !breached && liqFrac > 0 && liqFrac < 0.15);
      }
      if (me) me.classList.toggle('breached', breached);
      const br = this.$('h-breach');
      if (br) {
        br.classList.toggle('show', breached);
        br.classList.toggle('hold', breached);
        br.classList.toggle('pulse', breached && Math.sin(s.t * 7) > 0);
      }
      const span = Math.max(1, p.expNext - p.expPrev);
      this.$('h-exp').style.width = (p.level >= 5 ? 100 : Math.min(100, ((p.exp - p.expPrev) / span) * 100)) + '%';
      this.$('h-over').textContent = p.outside
        ? '⚠ 腦內炸彈倒數！快回安全圈'
        : breached
          ? '⚠ 戰鬥服破損：藍液已穿・傷害直達肉身（唔自動回）'
          : p.vehicle
            ? '騎乘：' + VEH_NAME[p.vehicle.id] + ' ' + Math.ceil(p.vehicle.rem) + 's'
            : p.stealth > 0
              ? '隱身中 ' + p.stealth.toFixed(1) + 's'
              : '';
      this.$('h-intro').style.display = s.intro ? 'flex' : 'none';
      const cross = this.$('h-cross');
      cross.classList.toggle('on-target', !!s.aim);
      cross.classList.toggle('ads', !!s.ads);
      cross.style.setProperty('--bloom', Math.round((s.bloom || 0) * 26) + 'px');
      const ai = this.$('h-aim');
      if (s.aim) {
        ai.style.display = 'block';
        const badge = s.aim.exposed ? '<u class="badge exp">破綻</u>' : s.aim.bounty ? '<u class="badge bty">懸賞</u>' : '';
        ai.innerHTML = '<b>' + esc(s.aim.name) + badge + '</b><span><i style="width:' + Math.round(s.aim.hp * 100) + '%"></i></span>';
        ai.className = 'aim-info' + (s.aim.hunter ? ' hunter' : s.aim.tier === 'elite' ? ' elite' : '');
      } else ai.style.display = 'none';
      const cb = this.$('h-combo');
      if (s.combo >= 2) {
        if (cb.dataset.n !== String(s.combo)) {
          cb.dataset.n = String(s.combo);
          cb.innerHTML = '<b>' + s.combo + '</b> HIT';
          cb.classList.remove('bump');
          void cb.offsetWidth;
          cb.classList.add('bump');
        }
        cb.style.opacity = 1;
      } else {
        cb.style.opacity = 0;
        cb.dataset.n = '';
      }
      const hpf = p.hp / p.maxHp;
      this.$('h-vig').style.opacity = p.outside ? 0.9 : hpf < 0.35 ? 0.35 + 0.35 * Math.abs(Math.sin(s.t * (hpf < 0.2 ? 7 : 4))) : 0;
      const th = this.$('h-threats');
      const key = s.threats.map((x) => Math.round((x.bearing * 180) / Math.PI / 8) + (x.kind || '')).join(',');
      if (th.dataset.k !== key) {
        th.dataset.k = key;
        th.innerHTML = s.threats.map((x) => '<div class="threat ' + (x.kind || '') + '" style="transform:rotate(' + (x.bearing * 180) / Math.PI + 'deg)"><i></i></div>').join('');
      }
      const dg = this.dodgeEl;
      const drem = s.dodge.rem;
      dg.classList.toggle('ready', drem <= 0);
      dg.querySelector('.cd').style.height = drem > 0 ? Math.min(100, (drem / s.dodge.total) * 100) + '%' : '0';
      dg.querySelector('.cdt').textContent = drem > 0 ? drem.toFixed(1) : '';
      if (hpf < 0.3 && p.hp > 0 && GZ.Audio) {
        const now = performance.now();
        if (now - (this.hbAt || 0) > (hpf < 0.15 ? 520 : 820)) {
          this.hbAt = now;
          GZ.Audio.play('heartbeat', 0.9);
        }
      }
      s.slots.forEach((sl) => {
        const b = this.skillEls[sl.slot];
        const ready = sl.available && sl.rem <= 0;
        b.classList.toggle('off', !sl.available);
        if (ready && !b.classList.contains('ready') && sl.available && s.t > 2) {
          b.classList.remove('flash');
          void b.offsetWidth;
          b.classList.add('flash');
        }
        b.classList.toggle('ready', ready);
        b.classList.toggle('active', (sl.slot === 'E' && p.stealth > 0) || (sl.slot === 'R' && !!p.vehicle) || (sl.slot === 'W' && !!sl.capturing));
        b.querySelector('.nm').textContent = sl.reason || sl.name;
        const cd = b.querySelector('.cd');
        cd.style.height = sl.rem > 0 ? Math.min(100, (sl.rem / sl.total) * 100) + '%' : '0';
        b.querySelector('.cdt').textContent = sl.rem > 0 ? Math.ceil(sl.rem) : '';
      });
      this.drawMini(s);
    },

    updateTactics(s) {
      const sup = this.$('h-supply');
      if (s.supply && !s.intro) {
        sup.classList.add('show');
        this.$('h-supply-arrow').style.transform = 'rotate(' + (s.supply.bearing * 180) / Math.PI + 'deg)';
        this.$('h-supply-t').textContent = '補給箱 ' + Math.round(s.supply.d / 24) + 'm・' + Math.ceil(s.supply.left) + 's';
      } else sup.classList.remove('show');
      const b = s.buff || {};
      let html = '';
      if (b.adren > 0) html += '<span class="adren">底牌 ' + b.adren.toFixed(1) + 's</span>';
      if (b.atk > 0) html += '<span class="atk">攻擊↑ ' + Math.ceil(b.atk) + 's</span>';
      const el = this.$('h-buff');
      if (el.dataset.k !== html) {
        el.dataset.k = html;
        el.innerHTML = html;
      }
    },

    drawMini(s) {
      const g = this.mini;
      const W = 168;
      const R = W / 2;
      const r = s.radar;
      const sc = R / r.range;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, W);
      const yaw = s.yaw || 0;
      g.save();
      g.beginPath();
      g.arc(R, R, R - 2, 0, Math.PI * 2);
      g.clip();
      g.fillStyle = '#05080c';
      g.fillRect(0, 0, W, W);
      g.translate(R, R);
      g.save();
      g.rotate(-Math.PI / 2 - yaw);
      g.strokeStyle = 'rgba(0,240,255,.18)';
      g.lineWidth = 1;
      [R * 0.33, R * 0.66].forEach((rr) => {
        g.beginPath();
        g.arc(0, 0, rr, 0, Math.PI * 2);
        g.stroke();
      });
      g.fillStyle = 'rgba(120,130,160,.55)';
      this.map.obstacles.forEach((o) => {
        const x = (o.x - r.px) * sc;
        const y = (o.y - r.py) * sc;
        if (x > R || y > R || x + o.w * sc < -R || y + o.h * sc < -R) return;
        g.fillRect(x, y, o.w * sc, o.h * sc);
      });
      if (r.zone) {
        g.fillStyle = 'rgba(255,42,85,.28)';
        g.beginPath();
        g.rect(-R, -R, W, W);
        g.arc((r.zone.cx - r.px) * sc, (r.zone.cy - r.py) * sc, r.zone.r * sc, 0, Math.PI * 2, true);
        g.fill('evenodd');
        g.strokeStyle = '#00f0ff';
        g.lineWidth = 2;
        g.beginPath();
        g.arc((r.zone.cx - r.px) * sc, (r.zone.cy - r.py) * sc, r.zone.r * sc, 0, Math.PI * 2);
        g.stroke();
      }
      const edge = (x, y) => {
        const dx = (x - r.px) * sc;
        const dy = (y - r.py) * sc;
        const d = Math.hypot(dx, dy);
        const lim = R - 8;
        return d > lim ? [(dx / d) * lim, (dy / d) * lim, true] : [dx, dy, false];
      };
      if (r.marker) {
        const [mx, my, far] = edge(r.marker[0], r.marker[1]);
        g.strokeStyle = '#ffd700';
        g.fillStyle = 'rgba(255,215,0,.18)';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(mx, my, far ? 5 : Math.max(5, r.marker[2] * sc), 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
      if (r.supply) {
        const [sx, sy] = edge(r.supply[0], r.supply[1]);
        g.fillStyle = '#6dff9c';
        g.fillRect(sx - 4, sy - 4, 8, 8);
        g.strokeStyle = '#000';
        g.lineWidth = 1;
        g.strokeRect(sx - 4, sy - 4, 8, 8);
      }
      r.aliens.forEach((a) => {
        g.fillStyle = a[2] ? '#ff9d00' : '#ff2a55';
        g.beginPath();
        g.arc((a[0] - r.px) * sc, (a[1] - r.py) * sc, a[2] ? 4 : 2.6, 0, Math.PI * 2);
        g.fill();
      });
      r.hunters.forEach((h) => {
        g.strokeStyle = h[2] ? '#6dff9c' : '#ffd700';
        g.lineWidth = 2;
        g.beginPath();
        g.arc((h[0] - r.px) * sc, (h[1] - r.py) * sc, 4, 0, Math.PI * 2);
        g.stroke();
      });
      g.restore();
      g.fillStyle = 'rgba(0,240,255,.16)';
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, R * 0.95, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62);
      g.closePath();
      g.fill();
      g.fillStyle = '#00f0ff';
      g.beginPath();
      g.moveTo(0, -7);
      g.lineTo(5, 5);
      g.lineTo(-5, 5);
      g.closePath();
      g.fill();
      g.restore();
    },

    /** 技巧回饋：本局技巧指標，並與上一局（同模式）比較，令進步看得見 */
    skillRows(result, mode) {
      const sk = result.skill;
      if (!sk) return '';
      const rows = [
        ['完美閃避', sk.dodges, '次'],
        ['Y 槍捕捉', sk.captures || 0, '次'],
        ['破綻追擊', sk.punishes, '次'],
        ['最高連殺', sk.maxStreak, ''],
        ['命中率', sk.accuracy, '%'],
        ['承受傷害', sk.damageTaken, ''],
      ].filter((r) => r[1] != null);
      let prev = null;
      const key = 'gz_skill_' + mode;
      try {
        prev = JSON.parse(localStorage.getItem(key) || 'null');
        localStorage.setItem(key, JSON.stringify(sk));
      } catch (e) {
        prev = null;
      }
      const cell = (r) => {
        const k = { 完美閃避: 'dodges', 破綻追擊: 'punishes', 最高連殺: 'maxStreak', 命中率: 'accuracy', 承受傷害: 'damageTaken' }[r[0]];
        let d = '';
        if (prev && prev[k] != null && r[1] != null) {
          const diff = r[1] - prev[k];
          const good = k === 'damageTaken' ? diff < 0 : diff > 0;
          if (diff !== 0) d = '<i class="' + (good ? 'up' : 'down') + '">' + (diff > 0 ? '+' : '') + diff + '</i>';
        }
        return '<div>' + r[0] + '<b>' + r[1] + r[2] + d + '</b></div>';
      };
      return '<div class="skill-grid"><h3>技巧' + (prev ? '（對比上一局）' : '') + '</h3>' + rows.map(cell).join('') + '</div>';
    },

    showResult(result, ctx) {
      const root = document.getElementById('modal-root');
      const bg = document.createElement('div');
      bg.className = 'modal-bg';
      const story = result.story;
      const win = story ? story.cleared : !result.died && result.placement === 1;
      const title = story ? (story.cleared ? '任務完成・' + story.title : result.died ? 'K.O.　任務失敗' : '時限已過・任務失敗') : win ? '食雞！最後生還者' : result.died ? 'K.O.　你已陣亡' : '時間到・存活';
      const earned = ctx.earned != null ? ctx.earned : result.earnedPoints;
      const total = ctx.totalPoints != null ? ctx.totalPoints : null;
      const P = T.POINTS;
      const k = result.kills;
      const c = result.captures || { alien: 0, elite: 0, hunter: 0 };
      const sheet = [
        ['擊殺・星人', '× ' + k.alien, k.alien * P.alien],
        ['擊殺・精英', '× ' + k.elite, k.elite * P.elite],
      ];
      if (!story) sheet.push(['擊殺・獵人', '× ' + k.hunter, k.hunter * P.hunter]);
      if (c.alien) sheet.push(['捕捉・星人', '× ' + c.alien, c.alien * P.captureAlien]);
      if (c.elite) sheet.push(['捕捉・精英', '× ' + c.elite, c.elite * P.captureElite]);
      if (!story && c.hunter) sheet.push(['捕捉・獵人', '× ' + c.hunter, c.hunter * P.captureHunter]);
      if (story) {
        if (story.cleared) sheet.push([ctx.firstClear === false ? '重玩通關（25%）' : '首次通關獎勵', story.stagesCleared + '/' + story.stages, Math.max(2, ctx.firstClear === false ? Math.floor(story.reward * 0.25) : story.reward)]);
      } else if (win) sheet.push(['最後生還者', '#1', P.chicken]);
      else if (!result.died && (result.placement === 2 || result.placement === 3)) sheet.push(['名次獎勵', '#' + result.placement, P.place2or3]);
      bg.innerHTML = `<div class="modal panel ${win ? 'cyan' : ''}">
        <h2 class="result-title ${win ? 'win' : 'dead'}">${title}</h2>
        <div class="muted">${esc(result.charName)}・第 ${ctx.generation || 1} 代・存活 ${Math.floor(result.durationSec / 60)}分${result.durationSec % 60}秒</div>
        <div class="score-sheet">
          ${sheet.map((r, i) => '<div class="srow" style="animation-delay:' + (0.25 + i * 0.28).toFixed(2) + 's"><span>' + r[0] + '</span><i>' + r[1] + '</i><b>' + (r[2] >= 0 ? '+' : '') + r[2] + '</b></div>').join('')}
          <div class="srow total" style="animation-delay:${(0.25 + sheet.length * 0.28 + 0.15).toFixed(2)}s"><span>本局得分</span><i></i><b>${earned}</b></div>
        </div>
        <div class="hundred-bar" title="累積滿 100 分即可通關"><span style="width:${Math.min(100, total == null ? 0 : total)}%"></span><em>${total == null ? '訪客不計總分' : '總積分 ' + total + ' / ' + T.MATCH.HUNDRED_COST}</em></div>
        <div class="result-grid">
          ${story ? '<div>區域<b>' + story.stagesCleared + ' / ' + story.stages + '</b></div><div>隊友<b>' + (story.allyTotal - story.allyLost) + ' / ' + story.allyTotal + ' 生還</b></div>' : '<div>名次<b>#' + result.placement + ' / ' + result.totalHunters + '</b></div><div>等級<b>Lv.' + result.level + '</b></div>'}
        </div>
        ${this.skillRows(result, story ? 'story' : 'br')}
        ${story && story.cleared && !result.died ? '<div class="perma" style="border-color:#ffd700;background:#1a1605;color:#ffe680">' + esc(story.outro || '') + '</div>' : ''}
        ${story && !story.cleared ? '<div class="perma" style="border-color:#663344;background:#1a0a10;color:#ffb0c0">' + esc(story.outro || '任務失敗。') + '</div>' : ''}
        ${result.died ? '<div class="perma">永久死亡：身上的裝備已全數消失。總積分、100 分通關次數與已解鎖神裝會保留，下一代角色將由系統重新隨機生成。' + (story && story.deathBeat ? '<br><em style="color:#ffe680;font-style:normal">' + esc(story.deathBeat) + '</em>' : '') + '</div>' : ''}
        ${ctx.canHundred ? '<div class="perma" style="border-color:#ffd700;background:#1a1605;color:#ffe680">積分已滿 100！回到黑球房間開啟「100 分選單」。</div>' : ''}
        ${ctx.error ? '<div class="perma">' + esc(ctx.error) + '</div>' : ''}
        <button class="btn big cyan" id="r-back" style="width:100%">返回黑球房間</button>
      </div>`;
      root.appendChild(bg);
      bg.querySelector('#r-back').addEventListener('click', () => {
        bg.remove();
        ctx.onBack();
      });
    },
  };

  GZ.UI.HUD = HUD;
})();
