/**
 * 主系統部：大逃殺房間配對與 AI Bot 補位。
 * 階段一（client 模擬權威）：伺服器負責配對、發送種子與 token、補位 Bot 數量，並在結算時驗證 token。
 * 階段三將在此加入 server 權威的狀態同步。
 */
const crypto = require('crypto');
const Types = require('../shared/types');

class RoomManager {
  constructor(io, opts) {
    this.io = io;
    this.fillWaitMs = (opts && opts.fillWaitMs) || Types.MATCH.FILL_WAIT_MS;
    this.rooms = new Map();
    this.tokens = new Map();
    this.byAccount = new Map();
  }

  waitingRoom(code) {
    for (const r of this.rooms.values()) {
      if (!r.started && r.members.size < Types.MATCH.MAX_HUNTERS && !r.codes.has(code)) return r;
    }
    return null;
  }

  join(socket, code, name) {
    this.leave(socket);
    if (this.byAccount.has(code)) throw new Error('此帳號已在配對中');
    let room = this.waitingRoom(code);
    if (!room) {
      room = {
        id: 'room_' + crypto.randomBytes(3).toString('hex'),
        members: new Map(),
        codes: new Set(),
        started: false,
        startsAt: Date.now() + this.fillWaitMs,
        timer: null,
      };
      room.timer = setTimeout(() => this.start(room), this.fillWaitMs);
      this.rooms.set(room.id, room);
    }
    room.members.set(socket.id, { socket, code, name });
    room.codes.add(code);
    this.byAccount.set(code, room.id);
    this.broadcast(room);
    return { roomId: room.id, startsAt: room.startsAt, humans: room.members.size };
  }

  broadcast(room) {
    const payload = { roomId: room.id, startsAt: room.startsAt, humans: room.members.size, bots: Types.MATCH.MAX_HUNTERS - room.members.size };
    room.members.forEach((m) => m.socket.emit(Types.SOCKET.ROOM_UPDATE, payload));
  }

  start(room) {
    if (room.started) return;
    room.started = true;
    clearTimeout(room.timer);
    const humans = room.members.size;
    const seed = crypto.randomInt(1, 2 ** 30);
    room.members.forEach((m) => {
      const token = crypto.randomBytes(12).toString('hex');
      this.tokens.set(token, { code: m.code, roomId: room.id, startedAt: Date.now(), used: false });
      m.socket.emit(Types.SOCKET.ROOM_START, {
        roomId: room.id,
        token,
        seed,
        // 階段一：其他真人尚未同步，各 client 以 11 名 AI 補滿 12 人（階段三改為真人同步後才扣除）
        botCount: Types.MATCH.MAX_HUNTERS - 1,
        humans,
      });
      this.byAccount.delete(m.code);
    });
    this.rooms.delete(room.id);
  }

  leave(socket) {
    for (const room of this.rooms.values()) {
      const m = room.members.get(socket.id);
      if (!m) continue;
      room.members.delete(socket.id);
      room.codes.delete(m.code);
      this.byAccount.delete(m.code);
      if (room.members.size === 0) {
        clearTimeout(room.timer);
        this.rooms.delete(room.id);
      } else this.broadcast(room);
    }
  }

  /** 單人故事任務：直接發出結算憑證（不經配對），憑證記錄章節以防跨章冒領 */
  issueStoryToken(code, chapterId) {
    const token = crypto.randomBytes(12).toString('hex');
    this.tokens.set(token, { code, roomId: 'story:' + chapterId, chapterId, startedAt: Date.now(), used: false });
    return { token, seed: crypto.randomInt(1, 2 ** 30) };
  }

  /** 驗證並消耗結算 token */
  consumeToken(token, code, minElapsedMs) {
    const t = this.tokens.get(token);
    if (!t || t.used || t.code !== code) throw new Error('無效或已使用的對局憑證');
    const elapsed = Date.now() - t.startedAt;
    if (elapsed < (minElapsedMs != null ? minElapsedMs : 3000)) throw new Error('結算過快，已拒絕');
    if (elapsed > 60 * 60 * 1000) throw new Error('對局憑證已過期');
    t.used = true;
    this.tokens.delete(token);
    return t;
  }
}

module.exports = { RoomManager };
