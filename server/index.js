/**
 * 主系統部：Express + Socket.io 伺服器入口
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const Types = require('../shared/types');
const { AuthManager, CODE_RE } = require('./authManager');
const { RoomManager } = require('./roomManager');
const { CoopManager } = require('./coopManager');

function createApp(opts) {
  opts = opts || {};
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  const auth = opts.auth || new AuthManager();
  const rooms = new RoomManager(io, { fillWaitMs: opts.fillWaitMs });
  const coop = new CoopManager(io, rooms.tokens);
  const dev = opts.dev != null ? opts.dev : process.env.GANTZ_DEV === '1';

  const noCache = (res) => res.setHeader('Cache-Control', 'no-cache');
  app.use('/shared', express.static(path.join(__dirname, '../shared'), { setHeaders: noCache }));
  app.use('/vendor/three', express.static(path.join(__dirname, '../node_modules/three/build'), { setHeaders: noCache }));
  app.use('/vendor/three-addons', express.static(path.join(__dirname, '../node_modules/three/examples/jsm'), { setHeaders: noCache }));
  const modelsDir = path.join(__dirname, '../client/assets/models');
  app.get('/assets/models/index.json', (req, res) => {
    noCache(res);
    let files = [];
    try {
      files = fs.readdirSync(modelsDir).filter((f) => /\.glb$/i.test(f)).sort();
    } catch (e) {
      files = [];
    }
    res.json({ files });
  });
  app.use(express.static(path.join(__dirname, '../client'), { setHeaders: noCache }));
  app.get('/api/health', (req, res) => res.json({ ok: true, name: 'gantz-hk-last-survivor', dev }));

  const S = Types.SOCKET;
  io.on('connection', (socket) => {
    let code = null;
    const fails = [];

    const on = (event, fn, needAuth) => {
      socket.on(event, (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          if (needAuth !== false && !code) throw new Error('尚未登入');
          reply(Object.assign({ ok: true }, fn(payload || {})));
        } catch (e) {
          reply({ ok: false, error: e.message });
        }
      });
    };

    on(S.AUTH_NEW, () => {
      const acc = auth.createAccount();
      code = acc.accountCode;
      return { account: acc, isNew: true };
    }, false);

    on(S.AUTH_LOGIN, (p) => {
      const now = Date.now();
      while (fails.length && now - fails[0] > 60000) fails.shift();
      if (fails.length >= 8) throw new Error('嘗試次數過多，請稍後再試');
      const c = String(p.code || '').replace(/\s|-/g, '');
      if (!CODE_RE.test(c)) {
        fails.push(now);
        throw new Error('請輸入 16 位數字密碼');
      }
      try {
        const r = auth.login(c);
        code = c;
        return r;
      } catch (e) {
        fails.push(now);
        throw e;
      }
    }, false);

    on(S.ACCOUNT_ENSURE_CHAR, () => auth.ensureCharacter(code));
    on(S.ACCOUNT_SAVE_LOADOUT, (p) => auth.saveLoadout(code, p.loadout));
    on(S.ACCOUNT_OPEN_HIDDEN, () => auth.openHidden(code));
    on(S.ACCOUNT_HUNDRED, (p) => auth.hundredChoice(code, Number(p.option)));

    on(S.ROOM_JOIN, () => {
      const r = auth.ensureCharacter(code);
      return rooms.join(socket, code, r.account.currentCharacter.name);
    });
    on(S.ROOM_LEAVE, () => {
      rooms.leave(socket);
      return {};
    });

    on(S.MATCH_SETTLE, (p) => {
      rooms.consumeToken(String(p.token || ''), code);
      return auth.settle(code, p.report);
    });

    on(S.STORY_START, (p) => {
      const chapterId = String(p.chapterId || '');
      const r = auth.storyStart(code, chapterId);
      return Object.assign({ account: r.account, chapterId }, rooms.issueStoryToken(code, chapterId));
    });
    on(S.STORY_SETTLE, (p) => {
      const rep = p.report || {};
      const t = rooms.consumeToken(String(p.token || ''), code, rep.cleared ? 15000 : 3000);
      if (!t.chapterId || t.chapterId !== String(rep.chapterId || '')) throw new Error('章節憑證不符');
      const r = auth.storySettle(code, t.chapterId, rep);
      if (t.coop && rep.died) coop.markDead(socket, code);
      return r;
    });

    on(S.COOP_CREATE, (p) => {
      const r = auth.ensureCharacter(code);
      return coop.create(socket, code, r.account.currentCharacter.name, p.chapterId);
    });
    on(S.COOP_JOIN, (p) => {
      const r = auth.ensureCharacter(code);
      return coop.join(socket, code, r.account.currentCharacter.name, p.code);
    });
    on(S.COOP_RECONNECT, () => {
      const r = auth.ensureCharacter(code);
      return coop.reconnect(socket, code, r.account.currentCharacter.name);
    });
    on(S.COOP_LEAVE, () => {
      coop.leave(socket);
      return {};
    });
    on(S.COOP_START, () => coop.start(socket, code));
    on(S.COOP_PROGRESS, (p) => coop.progress(socket, code, p));
    on(S.COOP_PING, (p) => coop.ping(socket, code, p));
    on(S.COOP_MEMBER, (p) => {
      if (p && p.died) return coop.markDead(socket, code);
      return {};
    });

    if (dev) on(S.DEV_GRANT_POINTS, (p) => auth.devGrantPoints(code, p.points || 100));

    socket.on('disconnect', () => {
      rooms.leave(socket);
      coop.leave(socket);
    });
  });

  return { app, server, io, auth, rooms, coop };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { server, auth } = createApp();
  server.listen(port, () => console.log('GANTZ 香港 Last Survivor 已啟動： http://localhost:' + port));
  const bye = () => {
    auth.flush();
    process.exit(0);
  };
  process.on('SIGINT', bye);
  process.on('SIGTERM', bye);
}

module.exports = { createApp };
