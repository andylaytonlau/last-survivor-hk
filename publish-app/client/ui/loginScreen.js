(function () {
  const GZ = (window.GZ = window.GZ || {});

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  }

  function toast(text, err) {
    const root = document.getElementById('toast-root');
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = text;
    root.appendChild(t);
    setTimeout(() => t.remove(), 2800);
  }

  function modal(html, opts) {
    const root = document.getElementById('modal-root');
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = '<div class="modal panel ' + ((opts && opts.cls) || '') + '">' + html + '</div>';
    root.appendChild(bg);
    const close = () => bg.remove();
    if (!opts || !opts.persistent) bg.addEventListener('pointerdown', (e) => e.target === bg && close());
    return { el: bg.firstChild, bg, close };
  }

  const LoginScreen = {
    mount(el, actions) {
      const offline = !GZ.Net.online;
      el.innerHTML = `
        <div class="login-wrap halftone">
          <div class="login-bg-sfx" style="left:-2%;top:2%">ドドド</div>
          <div class="login-bg-sfx" style="right:-2%;bottom:-4%">轟！</div>
          <div class="login-title">
            <div class="sub">黑 球 ・ 傳 送 ・ 狩 獵</div>
            <h1>GANTZ <em>香港</em><br>LAST SURVIVOR</h1>
            <div class="tag">旺角街區測試服 ／ MVP 原型</div>
          </div>
          <div class="panel login-card">
            <label>輸入 16 位數字密碼，登入現有角色</label>
            <input id="login-code" class="code-input" inputmode="numeric" autocomplete="off" maxlength="19" placeholder="0000 0000 0000 0000" ${offline ? 'disabled' : ''} />
            <div class="login-err" id="login-err">${offline ? '伺服器未連線：目前只能使用訪客試玩（不存檔）' : ''}</div>
            <div class="row">
              <button class="btn cyan" id="btn-login" ${offline ? 'disabled' : ''}>登入</button>
              <button class="btn red" id="btn-new" ${offline ? 'disabled' : ''}>生成新角色</button>
            </div>
            <button class="btn ghost" id="btn-guest">訪客試玩（不存檔・無 100 分選單）</button>
            <div class="muted" style="font-size:12px;line-height:1.6">角色陣亡即永久死亡，下一代將由系統隨機生成；總積分、100 分通關次數與已解鎖神裝會永久保留在你的密碼下。請務必記住密碼。</div>
          </div>
        </div>`;
      const input = el.querySelector('#login-code');
      const err = el.querySelector('#login-err');
      input.addEventListener('input', () => {
        const d = input.value.replace(/\D/g, '').slice(0, 16);
        input.value = d.replace(/(\d{4})(?=\d)/g, '$1 ');
      });
      const submit = async () => {
        err.textContent = '';
        const code = input.value.replace(/\D/g, '');
        if (code.length !== 16) {
          err.textContent = '請輸入 16 位數字密碼';
          return;
        }
        try {
          await actions.login(code);
        } catch (e) {
          err.textContent = e.message;
        }
      };
      input.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
      el.querySelector('#btn-login').addEventListener('click', submit);
      el.querySelector('#btn-new').addEventListener('click', async () => {
        err.textContent = '';
        try {
          await actions.newAccount();
        } catch (e) {
          err.textContent = e.message;
        }
      });
      el.querySelector('#btn-guest').addEventListener('click', () => actions.guest());
    },

    showNewCode(account, onContinue) {
      const code = account.accountCode;
      const pretty = code.replace(/(\d{4})(?=\d)/g, '$1 ');
      const m = modal(
        `<h1>角色生成完成</h1>
         <p>這是你的 <b style="color:#ffd700">16 位密碼</b>，之後用它登入同一個角色。請立即抄下來或複製保存。</p>
         <div class="codebox">${pretty}</div>
         <p class="muted" style="font-size:13px">角色：${esc(account.currentCharacter.name)}（第 ${account.currentCharacter.generation} 代）</p>
         <div class="row" style="margin-top:12px">
           <button class="btn small ghost" id="copy-code">複製密碼</button>
           <button class="btn cyan" id="code-ok">我已記下，進入黑球房間</button>
         </div>`,
        { persistent: true }
      );
      m.el.querySelector('#copy-code').addEventListener('click', () => {
        if (navigator.clipboard) navigator.clipboard.writeText(code).then(() => toast('已複製密碼'));
        else toast('請手動抄下密碼', true);
      });
      m.el.querySelector('#code-ok').addEventListener('click', () => {
        m.close();
        onContinue();
      });
    },
  };

  GZ.UI = GZ.UI || {};
  GZ.UI.esc = esc;
  GZ.UI.toast = toast;
  GZ.UI.modal = modal;
  GZ.UI.Login = LoginScreen;
})();
