/**
 * 連線層：Socket.io 封裝（所有請求以 ack 回傳 { ok, error?, ... }）。
 * socket.io 不可用時進入離線模式，只能訪客試玩。
 */
(function () {
  const GZ = (window.GZ = window.GZ || {});
  const S = GZ.Types.SOCKET;
  let socket = null;

  const Net = {
    online: false,
    handlers: {},

    connect() {
      return new Promise((resolve) => {
        if (typeof io === 'undefined') return resolve(false);
        socket = io({ reconnectionAttempts: 5 });
        const done = (v) => {
          Net.online = v;
          resolve(v);
        };
        socket.on('connect', () => done(true));
        socket.on('connect_error', () => done(false));
        socket.on('disconnect', () => (Net.online = false));
        socket.on(S.ROOM_UPDATE, (p) => Net.handlers.roomUpdate && Net.handlers.roomUpdate(p));
        socket.on(S.ROOM_START, (p) => Net.handlers.roomStart && Net.handlers.roomStart(p));
        socket.on(S.COOP_UPDATE, (p) => Net.handlers.coopUpdate && Net.handlers.coopUpdate(p));
        socket.on(S.COOP_START, (p) => Net.handlers.coopStart && Net.handlers.coopStart(p));
        socket.on(S.COOP_PROGRESS, (p) => Net.handlers.coopProgress && Net.handlers.coopProgress(p));
        socket.on(S.COOP_PING, (p) => Net.handlers.coopPing && Net.handlers.coopPing(p));
        socket.on(S.COOP_MEMBER, (p) => Net.handlers.coopMember && Net.handlers.coopMember(p));
        setTimeout(() => done(socket.connected), 2500);
      });
    },

    call(event, payload) {
      return new Promise((resolve, reject) => {
        if (!socket || !socket.connected) return reject(new Error('無法連線到伺服器'));
        socket.timeout(8000).emit(event, payload || {}, (err, res) => {
          if (err) return reject(new Error('伺服器無回應'));
          if (!res || !res.ok) return reject(new Error((res && res.error) || '操作失敗'));
          resolve(res);
        });
      });
    },

    newAccount: () => Net.call(S.AUTH_NEW),
    login: (code) => Net.call(S.AUTH_LOGIN, { code }),
    ensureCharacter: () => Net.call(S.ACCOUNT_ENSURE_CHAR),
    saveLoadout: (loadout) => Net.call(S.ACCOUNT_SAVE_LOADOUT, { loadout }),
    openHidden: () => Net.call(S.ACCOUNT_OPEN_HIDDEN),
    hundredChoice: (option) => Net.call(S.ACCOUNT_HUNDRED, { option }),
    joinRoom: () => Net.call(S.ROOM_JOIN),
    leaveRoom: () => Net.call(S.ROOM_LEAVE),
    settle: (token, report) => Net.call(S.MATCH_SETTLE, { token, report }),
    storyStart: (chapterId) => Net.call(S.STORY_START, { chapterId }),
    storySettle: (token, report) => Net.call(S.STORY_SETTLE, { token, report }),
    coopCreate: (chapterId) => Net.call(S.COOP_CREATE, { chapterId }),
    coopJoin: (code) => Net.call(S.COOP_JOIN, { code }),
    coopReconnect: () => Net.call(S.COOP_RECONNECT),
    coopLeave: () => Net.call(S.COOP_LEAVE),
    coopStart: () => Net.call(S.COOP_START),
    coopProgress: (payload) => Net.call(S.COOP_PROGRESS, payload),
    coopPing: (x, y) => Net.call(S.COOP_PING, { x, y }),
    coopMemberDied: () => Net.call(S.COOP_MEMBER, { died: true }),
    devGrantPoints: (points) => Net.call(S.DEV_GRANT_POINTS, { points }),
  };

  GZ.Net = Net;
})();
