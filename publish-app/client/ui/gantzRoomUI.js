(function () {
  const GZ = (window.GZ = window.GZ || {});
  const T = GZ.Types;
  const { esc, toast, modal } = GZ.UI;

  const SLOT_LABEL = { suitId: '戰鬥服', primaryWeaponId: '主武器', secondaryWeaponId: '副武器', vehicleId: '載具' };
  const ICON = { gantz_suit: '服', hard_suit: '甲', x_gun: 'X', x_shotgun: 'XX', y_gun: 'Y', gantz_sword: '刀', z_gun: 'Z', gantz_bike: '車', flying_bike: '飛', gantz_mech: '機' };

  function unlockLabel(g) {
    const s = g.unlockSource || 'BASE';
    if (s === 'BASE') return '基礎標配';
    if (s === 'HIDDEN_COMPARTMENT') return '隱藏隔間';
    const n = /_(\d+)$/.exec(s);
    return '第 ' + (n ? n[1] : '?') + ' 次 100 分解鎖';
  }

  const Room = {
    mount(el, ctx) {
      this.el = el;
      this.ctx = ctx;
      this.selected = null;
      this.render();
    },

    gearById(id) {
      return this.ctx.gears.find((g) => g.id === id) || null;
    },

    render() {
      const { account, guest, gears, actions } = this.ctx;
      const ch = account.currentCharacter;
      const top = T.highestStatKey(ch.baseStats);
      const pct = Math.min(100, (account.totalPoints / T.MATCH.HUNDRED_COST) * 100);
      const canHundred = !guest && account.totalPoints >= T.MATCH.HUNDRED_COST;
      const found = !!account.hiddenCompartmentFound;
      const seam = GZ.Data.map.gantzRoom.hiddenCompartment;

      const slotsHtml = T.LOADOUT_FIELDS.map((f) => {
        const g = this.gearById(account.loadout[f]);
        return `<button class="slot ${this.selected === f ? 'sel' : ''}" data-slot="${f}">
          <small>${SLOT_LABEL[f]}</small><strong>${g ? esc(g.name) : '（空）'}</strong>
          <em>${g ? esc(g.rarity || '') : '點擊選擇'}</em></button>`;
      }).join('');

      let listHtml = '';
      if (this.selected) {
        const slotName = T.SLOT_OF_FIELD[this.selected];
        const opts = gears.filter((g) => g.slots && g.slots.indexOf(slotName) !== -1);
        const emptyOk = this.selected === 'secondaryWeaponId' || this.selected === 'vehicleId';
        const cur = account.loadout[this.selected];
        listHtml =
          '<div class="gear-list">' +
          (emptyOk ? `<button class="gear-opt ${cur ? '' : 'cur'}" data-pick="">（空）<p>不裝備此欄位</p></button>` : '') +
          opts
            .map((g) => {
              const ok = T.isGearAvailable(g, account);
              return `<button class="gear-opt ${g.id === cur ? 'cur' : ''} ${ok ? '' : 'locked'}" data-pick="${g.id}" ${ok ? '' : 'data-locked="1"'}>
                <b>${esc(g.name)}</b><span class="rar">${ok ? esc(g.rarity || '') : '🔒 ' + unlockLabel(g)}</span>
                <p>${esc(g.description || '')}</p>${g.tradeoff ? `<p class="tradeoff">${esc(g.tradeoff)}</p>` : ''}</button>`;
            })
            .join('') +
          '</div>';
      }

      this.el.innerHTML = `
      <div class="room-layout halftone">
        <div class="room-scene">
          <div class="room-wall-label">GANTZ ROOM ／ 黑球房間</div>
          <div class="gantz-ball"><span class="led"></span></div>
          <div class="ball-lines"><b>「各位，你們的生命已經結束了。」</b><br>整裝完畢後，傳送至旺角街區狩獵星人。<br>${found ? '隱藏隔間已開啟。' : '黑球旁的牆面似乎有一道縫隙…'}</div>
          <button class="hidden-seam ${found ? 'found' : ''}" id="seam" style="left:${seam.xPct}%;top:${seam.yPct}%" title="隱藏隔間">
            <span class="q">${found ? '隔間' : '？'}</span></button>
          <div class="room-sfx">ゴゴゴ</div>
          <div id="room-preview-slot"></div>
        </div>
        <div class="room-panel">
          <div class="panel cyan">
            <div class="acc-line">
              <span>${guest ? '訪客模式（不存檔）' : '密碼 <span class="acc-code">' + account.accountCode.replace(/(\d{4})(?=\d)/g, '$1 ') + '</span>'}</span>
              <span><button class="btn small ghost" id="btn-logout">${guest ? '返回' : '登出'}</button></span>
            </div>
            <div class="char-head"><span class="char-name">${esc(ch.name)}</span><span class="gen-tag">第 ${ch.generation} 代${ch.inheritedStat ? '・繼承 ' + T.STAT_LABELS[ch.inheritedStat] + ' +5%' : ''}</span></div>
            <div class="stats-grid">${T.STAT_KEYS.map(
              (k) => `<div class="stat ${k === top ? 'top' : ''}"><b>${ch.baseStats[k]}</b><span>${T.STAT_LABELS[k]}</span></div>`
            ).join('')}</div>
          </div>
          <div class="panel">
            <h2>積分 ／ 100 分</h2>
            <div style="display:flex;justify-content:space-between;align-items:baseline">
              <span class="pts-big">${account.totalPoints}<small class="muted" style="font-size:14px"> 分</small></span>
              <span class="muted" style="font-size:13px">100 分通關 ${account.hundredPointClears} 次・神裝 ${account.unlockedHighTierGear.length}/4</span>
            </div>
            <div class="bar pts" style="margin:6px 0 10px"><i style="width:${pct}%"></i><span>${Math.min(account.totalPoints, 100)} / 100</span></div>
            <button class="btn ${canHundred ? 'red' : ''}" id="btn-hundred" style="width:100%" ${canHundred ? '' : 'disabled'}>${guest ? '登入後才能使用 100 分選單' : canHundred ? '開啟 100 分選單！' : '累積滿 100 分解鎖選單'}</button>
          </div>
          <div class="panel">
            <h2>出擊裝備（四欄）</h2>
            <div class="slots">${slotsHtml}</div>${listHtml}
          </div>
          <div class="sortie-row"><button class="btn big red" id="btn-sortie">傳送至旺角街區（大逃殺）</button><button class="btn big cyan" id="btn-story">黑球任務（故事模式）</button></div>
          <div class="muted" style="font-size:12px;text-align:center;line-height:1.7">WASD 移動・滑鼠瞄準・左鍵攻擊・Space 跳躍・Shift 閃避<br>Q／E 武器技・F 隱身・R 載具・12 人混戰 8 分鐘・縮圈逼近<br><span style="color:#ff8aa0">死亡即永久死亡：裝備全失，只留積分</span></div>
        </div>
      </div>`;

      this.el.querySelectorAll('.slot').forEach((b) =>
        b.addEventListener('click', () => {
          this.selected = this.selected === b.dataset.slot ? null : b.dataset.slot;
          if (this.selected === 'primaryWeaponId' || this.selected === 'secondaryWeaponId') this.hand = this.selected === 'secondaryWeaponId' ? 'secondary' : 'primary';
          this.hover = null;
          this.render();
        })
      );
      this.el.querySelectorAll('[data-pick]').forEach((b) => {
        b.addEventListener('mouseenter', () => this.hoverGear(b.dataset.pick, b.dataset.locked));
        b.addEventListener('mouseleave', () => this.hoverGear(null));
      });
      this.attachPreview();
      this.el.querySelectorAll('[data-pick]').forEach((b) =>
        b.addEventListener('click', async () => {
          if (b.dataset.locked) return toast('尚未取得：' + (this.gearById(b.dataset.pick) ? unlockLabel(this.gearById(b.dataset.pick)) : ''), true);
          const lo = Object.assign({}, account.loadout);
          lo[this.selected] = b.dataset.pick || null;
          try {
            await actions.saveLoadout(lo);
          } catch (e) {
            toast(e.message, true);
          }
        })
      );
      this.el.querySelector('#seam').addEventListener('click', () => this.openHidden());
      this.el.querySelector('#btn-hundred').addEventListener('click', () => this.openHundred());
      this.el.querySelector('#btn-sortie').addEventListener('click', () => actions.sortie());
      this.el.querySelector('#btn-story').addEventListener('click', () => this.openStory());
      this.el.querySelector('#btn-logout').addEventListener('click', () => actions.logout());
    },

    /** 黑球任務：模式（純單人／AI／連線）→ 章節 → 簡報 → 傳送 */
    openStory() {
      const S = GZ.Data.story;
      const modes = S.modes || {
        solo: { label: '純單人', allies: 0, desc: '預設。沒有 AI 隊友。' },
        ai: { label: '有 AI 隊友', allies: 2, desc: '可選。' },
        coop: { label: '連線合作', allies: 0, desc: '2–4 人房間碼。' },
      };
      const m = modal(
        `<h1>${esc(S.title)}</h1>
         <p class="muted">預設<strong style="color:#ffe680">純單人</strong>可通關。AI 隊友可選、預設關閉。操作：WASD・滑鼠・Shift 閃避。<br><span style="color:#ff8aa0">死亡即永久死亡：裝備清空，只留積分與通關紀錄。</span></p>
         <div class="story-modes">${Object.keys(modes)
           .map((k) => `<button class="story-mode" data-mode="${k}"><b>${esc(modes[k].label)}</b><span>${esc(modes[k].desc)}</span></button>`)
           .join('')}</div>
         <button class="btn ghost" id="st-close">關閉</button>`
      );
      m.el.querySelector('#st-close').addEventListener('click', m.close);
      m.el.querySelectorAll('[data-mode]').forEach((b) =>
        b.addEventListener('click', () => {
          const mode = b.dataset.mode;
          if (mode === 'coop') this.openCoop(m);
          else this.openChapterList(m, mode);
        })
      );
    },

    openChapterList(m, mode) {
      const S = GZ.Data.story;
      const { account } = this.ctx;
      const cleared = (account.story && account.story.cleared) || [];
      const rows = S.chapters
        .map((c) => {
          const ok = T.chapterUnlocked(S.chapters, cleared, c.id);
          const done = cleared.indexOf(c.id) !== -1;
          return `<button class="story-ch ${ok ? '' : 'locked'} ${done ? 'done' : ''}" data-ch="${c.id}" ${ok ? '' : 'disabled'}>
            <span class="no">第 ${c.no} 章</span><b>${esc(c.title)}</b><em>${esc(c.area)}</em>
            <span class="tag">${done ? '已通關' : ok ? '可挑戰' : '🔒 先通關上一章'}</span></button>`;
        })
        .join('');
      const modeLabel = (S.modes && S.modes[mode] && S.modes[mode].label) || mode;
      m.el.innerHTML = `<h1>${esc(S.title)}</h1>
         <p class="muted">模式：${esc(modeLabel)}</p>
         <div class="story-list">${rows}</div>
         <button class="btn ghost" id="st-back">返回</button>`;
      m.el.querySelector('#st-back').addEventListener('click', () => {
        m.close();
        this.openStory();
      });
      m.el.querySelectorAll('[data-ch]').forEach((b) =>
        b.addEventListener('click', () => this.briefing(m, S.chapters.find((c) => c.id === b.dataset.ch), mode))
      );
    },

    openCoop(m) {
      const S = GZ.Data.story;
      const { account, guest } = this.ctx;
      if (guest) {
        toast('連線合作需登入帳號（訪客無法開房）', true);
        return;
      }
      const cleared = (account.story && account.story.cleared) || [];
      const chOpts = S.chapters
        .map((c) => {
          const ok = T.chapterUnlocked(S.chapters, cleared, c.id);
          return `<option value="${c.id}" ${ok ? '' : 'disabled'}>第 ${c.no} 章 ${esc(c.title)}${ok ? '' : '（未解鎖）'}</option>`;
        })
        .join('');
      m.el.innerHTML = `<h1>連線合作・黑球房</h1>
        <p class="muted" style="font-size:12px;line-height:1.6">${esc(T.COOP.RULES_ZH)}</p>
        <div class="row" style="gap:8px;flex-wrap:wrap;margin:10px 0">
          <select id="coop-ch">${chOpts}</select>
          <button class="btn red" id="coop-create">建立房間</button>
        </div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <input id="coop-code" class="code-input" maxlength="8" placeholder="房間碼" style="width:140px;letter-spacing:2px;text-transform:uppercase" />
          <button class="btn cyan" id="coop-join">加入</button>
          <button class="btn ghost" id="coop-re">嘗試重連</button>
        </div>
        <div id="coop-lobby" class="muted" style="margin-top:12px;font-size:13px"></div>
        <button class="btn ghost" id="st-back" style="margin-top:10px">返回</button>`;
      const lobby = m.el.querySelector('#coop-lobby');
      const renderLobby = (v) => {
        if (!v) return;
        lobby.innerHTML =
          `<b>房間 ${esc(v.code)}</b>　章節 ${esc(v.chapterId)}　${v.members.length}/${v.max} 人<br>` +
          v.members.map((x) => `${x.host ? '★' : '・'}${esc(x.name)}${x.connected ? '' : '（掉線）'}${x.alive ? '' : '（出局）'}`).join('<br>') +
          (v.members.some((x) => x.host && x.code === account.accountCode)
            ? `<div style="margin-top:8px"><button class="btn red" id="coop-go">開始任務（需 ≥${T.COOP.MIN} 人）</button></div>`
            : '<div class="muted" style="margin-top:8px">等待房主開始…</div>');
        const go = lobby.querySelector('#coop-go');
        if (go)
          go.addEventListener('click', async () => {
            try {
              await GZ.Net.coopStart();
            } catch (e) {
              toast(e.message, true);
            }
          });
      };
      GZ.Net.handlers.coopUpdate = (p) => renderLobby(p);
      GZ.Net.handlers.coopStart = (p) => {
        m.close();
        this.ctx.actions.startCoopStory(p);
      };
      m.el.querySelector('#st-back').addEventListener('click', async () => {
        try {
          await GZ.Net.coopLeave();
        } catch (e) {}
        m.close();
        this.openStory();
      });
      m.el.querySelector('#coop-create').addEventListener('click', async () => {
        try {
          const ch = m.el.querySelector('#coop-ch').value;
          const v = await GZ.Net.coopCreate(ch);
          renderLobby(v);
        } catch (e) {
          toast(e.message, true);
        }
      });
      m.el.querySelector('#coop-join').addEventListener('click', async () => {
        try {
          const v = await GZ.Net.coopJoin(m.el.querySelector('#coop-code').value);
          renderLobby(v);
        } catch (e) {
          toast(e.message, true);
        }
      });
      m.el.querySelector('#coop-re').addEventListener('click', async () => {
        try {
          const v = await GZ.Net.coopReconnect();
          renderLobby(v);
          if (v.started) {
            m.close();
            this.ctx.actions.startCoopStory(v);
          }
        } catch (e) {
          toast(e.message, true);
        }
      });
    },

    briefing(m, ch, mode) {
      const S = GZ.Data.story;
      const unknown = !!ch.unknownFirst;
      const dossier = ch.targets
        .map((id) => {
          const d = S.dossier[id];
          if (!d) return '';
          if (unknown) {
            return `<div class="dossier unknown"><b>${esc(d.code || '???')}</b><span>危險等級：${esc(d.danger || '?')}　外形：${esc(d.silhouette || '未知')}</span><em>詳細資料不足——現場學習。</em></div>`;
          }
          return `<div class="dossier"><b>${esc(d.name)}</b><span>${esc(d.trait)}</span><em>對策：${esc(d.tip)}</em></div>`;
        })
        .join('');
      const modes = S.modes || {};
      const allies = mode === 'ai' ? (modes.ai && modes.ai.allies) || 2 : 0;
      const modeLabel = (modes[mode] && modes[mode].label) || '純單人';
      m.el.innerHTML = `<h1>${esc(ch.title)}</h1>
        <div class="story-area">${esc(ch.area)}<small>${esc(ch.setPiece)}</small></div>
        <div class="ball-brief" id="st-brief"></div>
        <div class="dossier-list" id="st-dossier" style="visibility:hidden">${dossier}
          <div class="muted" style="font-size:12px">模式 ${esc(modeLabel)}・AI 隊友 ${allies}・限時 ${Math.round(ch.timeLimit / 60)} 分鐘・首次通關 +${ch.reward} 分（重玩 25%）</div></div>
        <div class="row"><button class="btn red" id="st-go">出擊</button><button class="btn ghost" id="st-back">返回</button></div>`;
      const box = m.el.querySelector('#st-brief');
      let i = 0;
      let alive = true;
      const lines = ch.briefing;
      const type = () => {
        if (!alive || !box.isConnected) return;
        if (i >= lines.length) {
          m.el.querySelector('#st-dossier').style.visibility = 'visible';
          return;
        }
        const p = document.createElement('p');
        box.appendChild(p);
        const line = lines[i++];
        let k = 0;
        const tick = () => {
          if (!alive || !p.isConnected) return;
          p.textContent = line.slice(0, ++k);
          if (k < line.length) setTimeout(tick, 22);
          else setTimeout(type, 260);
        };
        tick();
      };
      type();
      const stop = () => {
        alive = false;
      };
      m.el.querySelector('#st-back').addEventListener('click', () => {
        stop();
        this.openChapterList(m, mode || 'solo');
      });
      m.el.querySelector('#st-go').addEventListener('click', async () => {
        stop();
        try {
          await this.ctx.actions.startStory(ch.id, { mode: mode || 'solo', allies });
          m.close();
        } catch (e) {
          toast(e.message, true);
        }
      });
    },

    previewLoadout() {
      return Object.assign({}, this.ctx.account.loadout, this.hover || {});
    },

    hoverGear(id) {
      if (!this.selected || !id) this.hover = null;
      else this.hover = { [this.selected]: id };
      if (this.preview && !this.preview.disposed) {
        if (this.hover && (this.selected === 'primaryWeaponId' || this.selected === 'secondaryWeaponId')) {
          this.hand = this.selected === 'secondaryWeaponId' ? 'secondary' : 'primary';
          this.preview.setHand(this.hand);
        }
        this.preview.setLoadout(this.previewLoadout());
      }
    },

    attachPreview() {
      const slot = this.el.querySelector('#room-preview-slot');
      if (!slot) return;
      if (!this.previewHost) {
        const host = document.createElement('div');
        host.className = 'room-preview';
        host.innerHTML =
          '<div class="rp-ctl"><button data-rp="view-full" class="on">全身</button><button data-rp="view-face">面部</button><button data-rp="spin" class="on">自轉</button>' +
          '<button data-rp="hand-primary" class="on">主武器</button><button data-rp="hand-secondary">副武器</button></div><div class="rp-hint">拖曳旋轉・懸停裝備即預覽</div>';
        host.addEventListener('click', (ev) => {
          const b = ev.target.closest && ev.target.closest('[data-rp]');
          if (!b || !this.preview || this.preview.disposed) return;
          const k = b.dataset.rp;
          if (k === 'view-full' || k === 'view-face') this.preview.setView(k === 'view-face' ? 'face' : 'full');
          else if (k === 'spin') this.preview.setSpin(!this.preview.spin);
          else {
            this.hand = k === 'hand-secondary' ? 'secondary' : 'primary';
            this.preview.setHand(this.hand);
          }
          this.syncPreviewButtons();
        });
        this.previewHost = host;
      }
      slot.appendChild(this.previewHost);
      this.hover = null;
      const start = () => {
        if (!this.previewHost.isConnected) return true;
        if (this.preview && !this.preview.disposed) {
          this.preview.setLoadout(this.previewLoadout());
          return true;
        }
        const R = GZ.Renderer3D;
        const AM = GZ.AssetManifest;
        if (!R || !R.createPreview || !window.THREE || !AM || AM.glbState() !== 'done') return false;
        if (!AM.hasGlb('gantz_suit') && !AM.hasGlb('hard_suit')) return true;
        this.preview = R.createPreview(this.previewHost);
        if (!this.preview) return true;
        this.preview.setHand(this.hand || 'primary');
        this.preview.setLoadout(this.previewLoadout());
        this.syncPreviewButtons();
        return true;
      };
      clearInterval(this.previewTimer);
      if (!start()) {
        let n = 0;
        this.previewTimer = setInterval(() => {
          if (start() || ++n > 60) clearInterval(this.previewTimer);
        }, 500);
      }
    },

    syncPreviewButtons() {
      if (!this.previewHost || !this.preview) return;
      const on = { 'view-full': this.preview.view === 'full', 'view-face': this.preview.view === 'face', spin: this.preview.spin, 'hand-primary': this.preview.hand === 'primary', 'hand-secondary': this.preview.hand === 'secondary' };
      this.previewHost.querySelectorAll('[data-rp]').forEach((b) => b.classList.toggle('on', !!on[b.dataset.rp]));
    },

    async openHidden() {
      const { actions } = this.ctx;
      try {
        if (!this.ctx.account.hiddenCompartmentFound) {
          await actions.openHidden();
          toast('發現隱藏隔間！');
        }
      } catch (e) {
        return toast(e.message, true);
      }
      const make = (id, field) => {
        const g = this.gearById(id);
        return `<div class="gear-card got"><div class="ico">${ICON[id] || '?'}</div><div><b>${esc(g.name)}</b><p>${esc(g.description)}</p></div>
          <button class="btn small cyan" data-equip="${field}:${id}">裝備</button></div>`;
      };
      const m = modal(
        `<h1>隱藏隔間</h1><p class="muted">牆面滑開，裡面整齊地放著進階武裝。已加入你的可用裝備，死亡後仍可在此重新領取。</p>
         ${make('gantz_sword', 'secondaryWeaponId')}${make('gantz_bike', 'vehicleId')}
         <button class="btn ghost" id="hid-close" style="margin-top:8px">關閉</button>`
      );
      m.el.querySelector('#hid-close').addEventListener('click', m.close);
      m.el.querySelectorAll('[data-equip]').forEach((b) =>
        b.addEventListener('click', async () => {
          const [field, id] = b.dataset.equip.split(':');
          const lo = Object.assign({}, this.ctx.account.loadout);
          lo[field] = id;
          try {
            await actions.saveLoadout(lo);
            toast('已裝備：' + this.gearById(id).name);
          } catch (e) {
            toast(e.message, true);
          }
        })
      );
    },

    openHundred() {
      const { account, actions } = this.ctx;
      const ch = account.currentCharacter;
      const stat = T.highestStatKey(ch.baseStats);
      const maxIdx = Math.min(account.hundredPointClears, T.HIGH_TIER_ORDER.length - 1);
      let nextGear = null;
      for (let i = 0; i <= maxIdx; i++) if (account.unlockedHighTierGear.indexOf(T.HIGH_TIER_ORDER[i]) === -1) { nextGear = this.gearById(T.HIGH_TIER_ORDER[i]); break; }
      const m = modal(
        `<h1>100 分選單</h1>
         <p>黑球：「你已累積 <b style="color:#ffd700">${account.totalPoints}</b> 分。請從下列選項擇一（消耗 100 分）。」</p>
         <button class="menu-opt" data-opt="1"><b>① 解放自由</b><p>重置角色並由系統生成下一代（裝備清空），下一代繼承本代最高屬性【${T.STAT_LABELS[stat]} ${ch.baseStats[stat]}】並再 +5%（→ ${Math.round(ch.baseStats[stat] * 1.05)}）。</p></button>
         <button class="menu-opt" data-opt="2" ${nextGear ? '' : 'disabled'}><b>② 獲得更強的武器</b><p>${nextGear ? '依通關次數永久解鎖：<b style="color:#00f0ff">' + esc(nextGear.name) + '</b>（死亡後仍可重新領取）。' : '目前可解鎖的神裝已全數取得。'}</p></button>
         <button class="menu-opt" data-opt="3" disabled><b>③ 復活同伴</b><p>即將開放。</p></button>
         <button class="btn ghost" id="h-close">取消</button>`
      );
      m.el.querySelector('#h-close').addEventListener('click', m.close);
      m.el.querySelectorAll('.menu-opt').forEach((b) =>
        b.addEventListener('click', () => {
          const opt = Number(b.dataset.opt);
          if (opt === 1) {
            m.el.innerHTML = `<h1>確認解放自由？</h1><div class="perma">此舉會立即結束目前角色「${esc(ch.name)}」（第 ${ch.generation} 代），清空所有已裝備的裝備；總積分扣除 100，已解鎖神裝保留。下一代獲得繼承加成。</div>
              <div class="row"><button class="btn red" id="h-yes">確認解放</button><button class="btn ghost" id="h-no">返回</button></div>`;
            m.el.querySelector('#h-no').addEventListener('click', () => {
              m.close();
              this.openHundred();
            });
            m.el.querySelector('#h-yes').addEventListener('click', () => this.doHundred(m, 1));
          } else this.doHundred(m, opt);
        })
      );
    },

    async doHundred(m, opt) {
      try {
        const res = await this.ctx.actions.hundredChoice(opt);
        const r = res.result;
        if (r.option === 1) {
          const nc = this.ctx.account.currentCharacter;
          m.el.innerHTML = `<h1>你解放了自由</h1><p>新生命誕生：<b style="color:#00f0ff">${esc(nc.name)}</b>（第 ${nc.generation} 代）</p>
            <div class="perma" style="border-color:#ffd700;background:#1a1605;color:#ffe680">繼承【${T.STAT_LABELS[r.stat]}】${r.from} → ${r.value}（+5%）</div>
            <button class="btn cyan" id="h-ok">進入黑球房間</button>`;
        } else {
          const g = this.gearById(r.gearId);
          m.el.innerHTML = `<h1>獲得更強的武器！</h1><div class="gear-card got"><div class="ico">${ICON[g.id] || '?'}</div><div><b>${esc(g.name)}</b><p>${esc(g.description)}</p></div></div>
            <p class="muted">已永久解鎖，可在裝備欄選用。</p><button class="btn cyan" id="h-ok">太棒了</button>`;
        }
        m.el.querySelector('#h-ok').addEventListener('click', m.close);
      } catch (e) {
        toast(e.message, true);
      }
    },
  };

  GZ.UI.Room = Room;
})();
