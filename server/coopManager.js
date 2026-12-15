/**
 * 2–4 人合作黑球房：房間碼、進度廣播、掉線 60 秒重連、永久死亡規則說明。
 * 任務模擬仍在 client；伺服器權威：大廳、 roster、token 結算、掉線狀態。
 */
const crypto = require('crypto');
const Types = require('../shared/types');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function genCode(existing) {
  for (let t = 0; t < 40; t++) {
    let s = '';
    for (let i = 0; i < Types.COOP.CODE_LEN; i++) s += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
    if (!existing.has(s)) return s;
  }
  throw new Error('無法產生房間碼');
}

class CoopManager {
  constructor(io, tokens) {
    this.io = io;
    this.tokens = tokens; // shared Map with RoomManager.tokens
    this.rooms = new Map(); // code -> room
    this.bySocket = new Map();
    this.byAccount = new Map();
  }

  view(room) {
    return {
      code: room.code,
      host: room.host,
      chapterId: room.chapterId,
      started: room.started,
      members: [...room.members.values()].map((m) => ({
        code: m.code,
        name: m.name,
        alive: m.alive,
        connected: m.connected,
        host: m.code === room.host,
      })),
      rules: Types.COOP.RULES_ZH,
      max: Types.COOP.MAX,
    };
  }

  create(socket, accountCode, name, chapterId) {
    this.leave(socket, false);
    if (this.byAccount.has(accountCode)) throw new Error('此帳號已在合作房');
    const code = genCode(this.rooms);
    const room = {
      code,
      host: accountCode,
      chapterId: String(chapterId || 'ch1'),
      started: false,
      seed: null,
      members: new Map(),
      progress: { idx: 0 },
    };
    room.members.set(accountCode, { socket, code: accountCode, name, alive: true, connected: true, disconnectedAt: 0 });
    this.rooms.set(code, room);
    this.bySocket.set(socket.id, code);
    this.byAccount.set(accountCode, code);
    this.broadcast(room);
    return this.view(room);
  }

  join(socket, accountCode, name, roomCode) {
    this.leave(socket, false);
    const code = String(roomCode || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const room = this.rooms.get(code);
    if (!room) throw new Error('找不到房間碼');
    if (room.started) throw new Error('任務已開始，請用重連');
    if (room.members.size >= Types.COOP.MAX) throw new Error('房間已滿（最多 ' + Types.COOP.MAX + ' 人）');
    if (this.byAccount.has(accountCode)) throw new Error('此帳號已在合作房');
    room.members.set(accountCode, { socket, code: accountCode, name, alive: true, connected: true, disconnectedAt: 0 });
    this.bySocket.set(socket.id, code);
    this.byAccount.set(accountCode, code);
    this.broadcast(room);
    return this.view(room);
  }

  reconnect(socket, accountCode, name) {
    const roomCode = this.byAccount.get(accountCode);
    if (!roomCode) throw new Error('沒有可重連的合作房');
    const room = this.rooms.get(roomCode);
    if (!room) {
      this.byAccount.delete(accountCode);
      throw new Error('房間已結束');
    }
    const m = room.members.get(accountCode);
    if (!m) throw new Error('不在此房間名單');
    if (!m.alive) throw new Error('你已永久出局（陣亡）');
    if (!m.connected && m.disconnectedAt && Date.now() - m.disconnectedAt > Types.COOP.RECONNECT_MS) {
      m.alive = false;
      this.broadcast(room);
      throw new Error('重連逾時（60 秒），本任務出局');
    }
    m.socket = socket;
    m.connected = true;
    m.disconnectedAt = 0;
    m.name = name || m.name;
    this.bySocket.set(socket.id, room.code);
    this.broadcast(room);
    const token = room.started ? this.issueToken(accountCode, room) : null;
    return Object.assign(this.view(room), {
      token: token && token.token,
      seed: room.seed,
      started: room.started,
      chapterId: room.chapterId,
      progress: room.progress,
    });
  }

  start(socket, accountCode) {
    const room = this.roomOf(socket);
    if (!room) throw new Error('不在合作房');
    if (room.host !== accountCode) throw new Error('只有房主可以開始');
    if (room.started) throw new Error('已開始');
    if (room.members.size < Types.COOP.MIN) throw new Error('至少需要 ' + Types.COOP.MIN + ' 人');
    room.started = true;
    room.seed = crypto.randomInt(1, 2 ** 30);
    room.progress = { idx: 0 };
    const roster = [...room.members.values()].map((m) => ({ code: m.code, name: m.name, alive: m.alive }));
    room.members.forEach((m) => {
      if (!m.connected || !m.alive) return;
      const { token } = this.issueToken(m.code, room);
      m.socket.emit(Types.SOCKET.COOP_START, {
        code: room.code,
        token,
        seed: room.seed,
        chapterId: room.chapterId,
        botCount: 0,
        roster,
        rules: Types.COOP.RULES_ZH,
      });
    });
    this.broadcast(room);
    return this.view(room);
  }

  issueToken(code, room) {
    const token = crypto.randomBytes(12).toString('hex');
    this.tokens.set(token, {
      code,
      roomId: 'coop:' + room.code,
      chapterId: room.chapterId,
      startedAt: Date.now(),
      used: false,
      coop: true,
    });
    return { token };
  }

  progress(socket, accountCode, payload) {
    const room = this.roomOf(socket);
    if (!room || !room.started) return {};
    if (room.host !== accountCode) return {}; // 只有房主推進度
    room.progress = Object.assign({}, room.progress, payload || {});
    room.members.forEach((m) => {
      if (m.code === accountCode || !m.connected) return;
      m.socket.emit(Types.SOCKET.COOP_PROGRESS, room.progress);
    });
    return { progress: room.progress };
  }

  ping(socket, accountCode, payload) {
    const room = this.roomOf(socket);
    if (!room || !room.started) return {};
    const msg = { from: accountCode, name: (room.members.get(accountCode) || {}).name, x: payload.x, y: payload.y, t: Date.now() };
    room.members.forEach((m) => {
      if (!m.connected) return;
      m.socket.emit(Types.SOCKET.COOP_PING, msg);
    });
    return {};
  }

  /** 任務內陣亡：標記成員永久出局（角色死亡由 storySettle 處理） */
  markDead(socket, accountCode) {
    const room = this.roomOf(socket);
    if (!room) return {};
    const m = room.members.get(accountCode);
    if (m) m.alive = false;
    const alive = [...room.members.values()].filter((x) => x.alive).length;
    room.members.forEach((x) => {
      if (x.connected) x.socket.emit(Types.SOCKET.COOP_MEMBER, { code: accountCode, alive: false, coopAlive: alive });
    });
    return { coopAlive: alive };
  }

  roomOf(socket) {
    const code = this.bySocket.get(socket.id);
    return code ? this.rooms.get(code) : null;
  }

  broadcast(room) {
    const payload = this.view(room);
    room.members.forEach((m) => {
      if (m.connected) m.socket.emit(Types.SOCKET.COOP_UPDATE, payload);
    });
  }

  leave(socket, announce) {
    const code = this.bySocket.get(socket.id);
    if (!code) return;
    this.bySocket.delete(socket.id);
    const room = this.rooms.get(code);
    if (!room) return;
    let member = null;
    for (const m of room.members.values()) {
      if (m.socket && m.socket.id === socket.id) {
        member = m;
        break;
      }
    }
    if (!member) return;
    if (room.started && member.alive) {
      // 掉線保護：60 秒內可重連
      member.connected = false;
      member.disconnectedAt = Date.now();
      this.broadcast(room);
      setTimeout(() => {
        if (!member.connected && member.alive && Date.now() - member.disconnectedAt >= Types.COOP.RECONNECT_MS - 50) {
          member.alive = false;
          this.broadcast(room);
        }
      }, Types.COOP.RECONNECT_MS);
      return;
    }
    room.members.delete(member.code);
    this.byAccount.delete(member.code);
    if (room.members.size === 0) {
      this.rooms.delete(code);
      return;
    }
    if (room.host === member.code) {
      room.host = [...room.members.keys()][0];
    }
    if (announce !== false) this.broadcast(room);
  }
}

module.exports = { CoopManager };
