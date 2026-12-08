'use strict';
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { setupTelegram } = require('./telegram');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.send('ok'));
app.get('/r/:code', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ---------------------------------------------------------------- constants
const MIN_PLAYERS = 4;
const MAX_PLAYERS = 12;

const DURATIONS = {
  normal: { reveal: 10, night: 35, morning: 7, day: 90, voting: 30, verdict: 7 },
  fast: { reveal: 8, night: 25, morning: 5, day: 45, voting: 20, verdict: 5 },
};

const ROLES = {
  mafia: { name: 'Mafiya', team: 'mafia' },
  don: { name: 'Don', team: 'mafia' },
  doctor: { name: 'Doktor', team: 'town' },
  commissar: { name: 'Komissar', team: 'town' },
  civilian: { name: 'Tinch aholi', team: 'town' },
};

const BOT_NAMES = ['Sardor', 'Malika', 'Dilnoza', 'Javohir', 'Asad', 'Dinora', 'Humoyun', 'Aziza', 'Sevinch', 'Bekzod', 'Jasur', 'Nodira'];

// ---------------------------------------------------------------- helpers
const rooms = new Map(); // code -> room

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function rolesFor(n) {
  const list = [];
  if (n <= 5) list.push('mafia');
  else if (n <= 8) list.push('don', 'mafia');
  else list.push('don', 'mafia', 'mafia');
  list.push('doctor', 'commissar');
  while (list.length < n) list.push('civilian');
  return shuffle(list);
}

function cleanName(name) {
  return String(name || '').replace(/[<>]/g, '').trim().slice(0, 16);
}

function isMafia(p) {
  return p && (p.role === 'mafia' || p.role === 'don');
}

function alive(room) {
  return room.players.filter((p) => p.alive);
}

function findPlayer(room, id) {
  return room.players.find((p) => p.id === id);
}

// ---------------------------------------------------------------- state views
function publicRoomList() {
  return [...rooms.values()]
    .filter((r) => r.isPublic && r.phase === 'lobby' && r.players.length < MAX_PLAYERS)
    .map((r) => ({ code: r.code, name: r.name, count: r.players.length, max: MAX_PLAYERS, mode: r.mode }))
    .slice(0, 20);
}

function broadcastRoomList() {
  io.to('home').emit('rooms', publicRoomList());
}

function viewFor(room, me) {
  const ended = room.phase === 'ended';
  const showRole = (p) => {
    if (ended) return p.role;
    if (!me) return null;
    if (p.id === me.id) return p.role;
    if (isMafia(me) && isMafia(p)) return p.role;
    if (!p.alive && room.revealDead) return p.role;
    return null;
  };
  const view = {
    code: room.code,
    name: room.name,
    mode: room.mode,
    hostId: room.hostId,
    phase: room.phase,
    day: room.day,
    endsAt: room.endsAt,
    serverNow: Date.now(),
    winner: room.winner,
    announcement: room.announcement,
    players: room.players.map((p, i) => ({
      id: p.id,
      seat: i + 1,
      name: p.name,
      alive: p.alive,
      connected: p.bot || p.connected,
      bot: !!p.bot,
      role: showRole(p),
      voted: room.phase === 'voting' ? !!room.votes[p.id] : false,
      ready: room.phase === 'day' && p.alive ? !!(p.bot || (room.ready && room.ready[p.id])) : false,
    })),
    chat: room.chat.slice(-60),
    me: null,
  };
  if (me) {
    const mine = {
      id: me.id,
      role: me.role,
      alive: me.alive,
      checks: me.checks || [],
      lastHealed: me.lastHealed || null,
      selfHealUsed: !!me.selfHealUsed,
    };
    if (room.phase === 'night' && me.alive) {
      mine.nightAction = room.night[me.id] || null;
      if (me.role === 'don') mine.donCheck = room.night['doncheck'] || null;
      if (isMafia(me)) {
        mine.mafiaVotes = Object.fromEntries(
          room.players.filter(isMafia).map((m) => [m.id, room.night['kill:' + m.id] || null])
        );
      }
    }
    if (room.phase === 'voting') mine.vote = room.votes[me.id] || null;
    if (room.phase === 'verdict' || room.phase === 'voting') {
      mine.voteTally = room.phase === 'verdict' ? room.lastTally : null;
    }
    if (isMafia(me) || ended) mine.mafiaChat = room.mafiaChat.slice(-60);
    view.me = mine;
  }
  return view;
}

function sync(room) {
  for (const p of room.players) {
    if (p.socketId) io.to(p.socketId).emit('state', viewFor(room, p));
  }
  for (const sid of room.spectators) io.to(sid).emit('state', viewFor(room, null));
}

function sysMsg(room, text) {
  room.chat.push({ sys: true, text, t: Date.now() });
}

// ---------------------------------------------------------------- phases
function setPhase(room, phase, seconds) {
  clearTimeout(room.timer);
  room.phase = phase;
  room.endsAt = seconds ? Date.now() + seconds * 1000 : null;
  if (seconds) room.timer = setTimeout(() => advance(room), seconds * 1000);
  if (phase === 'night') scheduleBots(room, 'night');
  if (phase === 'voting') scheduleBots(room, 'voting');
  sync(room);
  broadcastRoomList();
}

function startGame(room) {
  const roles = rolesFor(room.players.length);
  room.players = shuffle(room.players);
  room.players.forEach((p, i) => {
    p.role = roles[i];
    p.alive = true;
    p.checks = [];
    p.lastHealed = null;
    p.selfHealUsed = false;
  });
  room.day = 0;
  room.winner = null;
  room.chat = [];
  room.mafiaChat = [];
  room.announcement = null;
  sysMsg(room, "O'yin boshlandi! Rollar maxfiy tarqatildi.");
  setPhase(room, 'reveal', room.d.reveal);
}

function advance(room) {
  switch (room.phase) {
    case 'reveal':
      return startNight(room);
    case 'night':
      return resolveNight(room);
    case 'morning':
      if (checkWin(room)) return;
      room.announcement = null;
      room.ready = {};
      sysMsg(room, `${room.day}-kun: muhokama boshlandi.`);
      return setPhase(room, 'day', room.d.day);
    case 'day':
      room.votes = {};
      room.ready = {};
      sysMsg(room, 'Ovoz berish boshlandi!');
      return setPhase(room, 'voting', room.d.voting);
    case 'voting':
      return resolveVoting(room);
    case 'verdict':
      if (checkWin(room)) return;
      room.announcement = null;
      return startNight(room);
    default:
  }
}

function startNight(room) {
  room.day += 1;
  room.night = {};
  room.announcement = null;
  sysMsg(room, `${room.day}-tun: shahar uxlaydi. Mafiya uyg'onadi...`);
  setPhase(room, 'night', room.d.night);
}

function nightActors(room) {
  return alive(room).filter((p) => p.role !== 'civilian');
}

function nightDone(room) {
  return nightActors(room).every((p) => {
    if (isMafia(p)) {
      if (!room.night['kill:' + p.id]) return false;
      if (p.role === 'don' && !room.night['doncheck']) return false;
      return true;
    }
    return !!room.night[p.id];
  });
}

function resolveNight(room) {
  // Mafia kill target: Don's choice wins, else majority, ties random.
  const mafia = alive(room).filter(isMafia);
  const don = mafia.find((m) => m.role === 'don');
  let target = null;
  if (don && room.night['kill:' + don.id]) target = room.night['kill:' + don.id];
  else {
    const tally = {};
    for (const m of mafia) {
      const t = room.night['kill:' + m.id];
      if (t) tally[t] = (tally[t] || 0) + 1;
    }
    const max = Math.max(0, ...Object.values(tally));
    const top = Object.keys(tally).filter((k) => tally[k] === max);
    if (top.length) target = top[Math.floor(Math.random() * top.length)];
  }

  const doctor = alive(room).find((p) => p.role === 'doctor');
  const healed = doctor ? room.night[doctor.id] : null;
  if (doctor) {
    doctor.lastHealed = healed || null;
    if (healed === doctor.id) doctor.selfHealUsed = true;
  }

  const commissar = alive(room).find((p) => p.role === 'commissar');
  if (commissar && room.night[commissar.id]) {
    const t = findPlayer(room, room.night[commissar.id]);
    if (t) {
      const result = { night: room.day, id: t.id, name: t.name, mafia: isMafia(t) };
      commissar.checks.push(result);
      if (commissar.socketId) io.to(commissar.socketId).emit('checkResult', result);
    }
  }
  if (don && room.night['doncheck']) {
    const t = findPlayer(room, room.night['doncheck']);
    if (t) {
      const result = { night: room.day, id: t.id, name: t.name, commissar: t.role === 'commissar', don: true };
      don.checks.push(result);
      if (don.socketId) io.to(don.socketId).emit('checkResult', result);
    }
  }

  let text;
  const victim = target && findPlayer(room, target);
  if (victim && victim.alive && target !== healed) {
    victim.alive = false;
    text = `Tunda ${victim.name} o'ldirildi.`;
    room.announcement = { type: 'killed', id: victim.id, name: victim.name, text };
  } else if (victim && target === healed) {
    text = "Doktor kimnidir qutqarib qoldi! Bu tun hech kim o'lmadi.";
    room.announcement = { type: 'saved', text };
  } else {
    text = "Tinch tun. Hech kim o'lmadi.";
    room.announcement = { type: 'quiet', text };
  }
  sysMsg(room, text);
  setPhase(room, 'morning', room.d.morning);
}

function resolveVoting(room) {
  const tally = {};
  let skips = 0;
  for (const voter of alive(room)) {
    const v = room.votes[voter.id];
    if (!v) continue;
    if (v === 'skip') skips++;
    else tally[v] = (tally[v] || 0) + 1;
  }
  room.lastTally = { ...tally, skip: skips };
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter((k) => tally[k] === max);
  let text;
  if (max > 0 && top.length === 1 && max > skips) {
    const out = findPlayer(room, top[0]);
    out.alive = false;
    text = `Shahar qarori bilan ${out.name} chiqarildi. U ${ROLES[out.role].name} edi.`;
    room.announcement = { type: 'voted', id: out.id, name: out.name, role: out.role, text };
  } else {
    text = "Ovozlar teng yoki yetarli emas. Hech kim chiqarilmadi.";
    room.announcement = { type: 'novote', text };
  }
  sysMsg(room, text);
  setPhase(room, 'verdict', room.d.verdict);
}

function checkWin(room) {
  const a = alive(room);
  const m = a.filter(isMafia).length;
  const t = a.length - m;
  let winner = null;
  if (m === 0) winner = 'town';
  else if (m >= t) winner = 'mafia';
  if (!winner) return false;
  room.winner = winner;
  room.announcement = null;
  sysMsg(room, winner === 'town' ? "Tinch aholi g'alaba qozondi!" : "Mafiya g'alaba qozondi!");
  setPhase(room, 'ended', 0);
  return true;
}

// ---------------------------------------------------------------- bots
function scheduleBots(room, phase) {
  const bots = alive(room).filter((p) => p.bot);
  for (const b of bots) {
    setTimeout(() => {
      if (room.phase !== phase || !b.alive || !rooms.has(room.code)) return;
      const others = alive(room).filter((p) => p.id !== b.id);
      const pick = (list) => list[Math.floor(Math.random() * list.length)];
      if (phase === 'night') {
        if (isMafia(b)) {
          const humans = others.filter((p) => !isMafia(p));
          if (humans.length) applyNight(room, b, 'kill', pick(humans).id);
          if (b.role === 'don' && humans.length) applyNight(room, b, 'doncheck', pick(humans).id);
        } else if (b.role === 'doctor') {
          const opts = alive(room).filter((p) => p.id !== b.lastHealed && (p.id !== b.id || !b.selfHealUsed));
          if (opts.length) applyNight(room, b, 'heal', pick(opts).id);
        } else if (b.role === 'commissar' && others.length) {
          applyNight(room, b, 'check', pick(others).id);
        }
      } else if (phase === 'voting') {
        const opts = isMafia(b) ? others.filter((p) => !isMafia(p)) : others;
        applyVote(room, b, Math.random() < 0.15 || !opts.length ? 'skip' : pick(opts).id);
      }
    }, 1500 + Math.random() * 4000);
  }
}

// ---------------------------------------------------------------- actions
function applyNight(room, me, kind, targetId) {
  if (room.phase !== 'night' || !me.alive) return 'Hozir harakat qilib bo\'lmaydi';
  const target = findPlayer(room, targetId);
  if (!target || !target.alive) return "Noto'g'ri nishon";
  if (kind === 'kill') {
    if (!isMafia(me)) return "Ruxsat yo'q";
    room.night['kill:' + me.id] = target.id;
  } else if (kind === 'doncheck') {
    if (me.role !== 'don' || target.id === me.id) return "Ruxsat yo'q";
    room.night['doncheck'] = target.id;
  } else if (kind === 'heal') {
    if (me.role !== 'doctor') return "Ruxsat yo'q";
    if (target.id === me.lastHealed) return 'Bir odamni ketma-ket ikki tun davolab bo\'lmaydi';
    if (target.id === me.id && me.selfHealUsed) return "O'zingizni faqat bir marta davolay olasiz";
    room.night[me.id] = target.id;
  } else if (kind === 'check') {
    if (me.role !== 'commissar' || target.id === me.id) return "Ruxsat yo'q";
    if (room.night[me.id]) return 'Bu tun tekshiruv qilingan';
    room.night[me.id] = target.id;
  } else return "Noma'lum harakat";

  if (nightDone(room)) {
    clearTimeout(room.timer);
    room.timer = setTimeout(() => room.phase === 'night' && resolveNight(room), 1200);
  }
  sync(room);
  return null;
}

function applyVote(room, me, targetId) {
  if (room.phase !== 'voting' || !me.alive) return "Hozir ovoz berib bo'lmaydi";
  if (targetId !== 'skip') {
    const t = findPlayer(room, targetId);
    if (!t || !t.alive || t.id === me.id) return "Noto'g'ri nomzod";
  }
  room.votes[me.id] = targetId;
  if (alive(room).every((p) => room.votes[p.id])) {
    clearTimeout(room.timer);
    room.timer = setTimeout(() => room.phase === 'voting' && resolveVoting(room), 1200);
  }
  sync(room);
  return null;
}

function removePlayer(room, playerId) {
  const idx = room.players.findIndex((p) => p.id === playerId);
  if (idx === -1) return;
  room.players.splice(idx, 1);
  if (room.hostId === playerId) {
    const next = room.players.find((p) => !p.bot);
    room.hostId = next ? next.id : null;
  }
  if (!room.players.some((p) => !p.bot)) {
    clearTimeout(room.timer);
    rooms.delete(room.code);
  } else sync(room);
  broadcastRoomList();
}

// ---------------------------------------------------------------- sockets
io.on('connection', (socket) => {
  let room = null;
  let me = null;

  const fail = (cb, msg) => typeof cb === 'function' && cb({ error: msg });
  const ok = (cb, data) => typeof cb === 'function' && cb({ ok: true, ...data });

  socket.join('home');
  socket.emit('rooms', publicRoomList());

  function attach(r, p) {
    room = r;
    me = p;
    p.socketId = socket.id;
    p.connected = true;
    socket.leave('home');
    sync(r);
  }

  socket.on('create', ({ name, playerId, isPublic, roomName, mode } = {}, cb) => {
    name = cleanName(name);
    if (!name) return fail(cb, 'Ismingizni kiriting');
    if (!playerId) return fail(cb, 'Xatolik');
    const code = makeCode();
    const r = {
      code,
      name: cleanName(roomName) || `${name}ning xonasi`,
      isPublic: isPublic !== false,
      mode: mode === 'fast' ? 'fast' : 'normal',
      d: DURATIONS[mode === 'fast' ? 'fast' : 'normal'],
      revealDead: true,
      hostId: playerId,
      phase: 'lobby',
      day: 0,
      players: [],
      spectators: new Set(),
      chat: [],
      mafiaChat: [],
      night: {},
      votes: {},
      ready: {},
      timer: null,
    };
    rooms.set(code, r);
    const p = { id: playerId, name, alive: true, role: null, connected: true };
    r.players.push(p);
    sysMsg(r, `${name} xonani yaratdi.`);
    attach(r, p);
    broadcastRoomList();
    ok(cb, { code });
  });

  socket.on('join', ({ code, name, playerId } = {}, cb) => {
    code = String(code || '').toUpperCase().trim();
    const r = rooms.get(code);
    if (!r) return fail(cb, 'Xona topilmadi');
    const existing = playerId && findPlayer(r, playerId);
    if (existing) {
      attach(r, existing);
      return ok(cb, { code });
    }
    name = cleanName(name);
    if (!name) return fail(cb, 'Ismingizni kiriting');
    if (r.phase !== 'lobby') return fail(cb, "O'yin allaqachon boshlangan");
    if (r.players.length >= MAX_PLAYERS) return fail(cb, "Xona to'la");
    if (r.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) return fail(cb, 'Bu ism band');
    const p = { id: playerId, name, alive: true, role: null, connected: true };
    r.players.push(p);
    sysMsg(r, `${name} xonaga qo'shildi.`);
    attach(r, p);
    broadcastRoomList();
    ok(cb, { code });
  });

  socket.on('leave', () => {
    if (!room || !me) return;
    const r = room;
    if (r.phase === 'lobby' || r.phase === 'ended') {
      sysMsg(r, `${me.name} chiqib ketdi.`);
      removePlayer(r, me.id);
    } else {
      me.connected = false;
      me.socketId = null;
      sync(r);
    }
    room = null;
    me = null;
    socket.join('home');
    socket.emit('rooms', publicRoomList());
  });

  socket.on('addBot', (_d, cb) => {
    if (!room || room.hostId !== me.id || room.phase !== 'lobby') return fail(cb, "Ruxsat yo'q");
    if (room.players.length >= MAX_PLAYERS) return fail(cb, "Xona to'la");
    const used = new Set(room.players.map((p) => p.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || `Bot${room.players.length}`;
    room.players.push({ id: 'bot_' + Math.random().toString(36).slice(2), name, bot: true, alive: true, connected: true });
    sync(room);
    broadcastRoomList();
    ok(cb);
  });

  socket.on('kick', ({ id } = {}, cb) => {
    if (!room || room.hostId !== me.id || room.phase !== 'lobby' || id === me.id) return fail(cb, "Ruxsat yo'q");
    const p = findPlayer(room, id);
    if (!p) return fail(cb, 'Topilmadi');
    if (p.socketId) io.to(p.socketId).emit('kicked');
    removePlayer(room, id);
    ok(cb);
  });

  socket.on('settings', ({ mode, isPublic } = {}, cb) => {
    if (!room || room.hostId !== me.id || room.phase !== 'lobby') return fail(cb, "Ruxsat yo'q");
    if (mode) {
      room.mode = mode === 'fast' ? 'fast' : 'normal';
      room.d = DURATIONS[room.mode];
    }
    if (typeof isPublic === 'boolean') room.isPublic = isPublic;
    sync(room);
    broadcastRoomList();
    ok(cb);
  });

  socket.on('start', (_d, cb) => {
    if (!room || room.hostId !== me.id) return fail(cb, "Faqat xona egasi boshlay oladi");
    if (room.phase !== 'lobby' && room.phase !== 'ended') return fail(cb, "O'yin davom etmoqda");
    room.players = room.players.filter((p) => p.bot || p.connected);
    if (room.players.length < MIN_PLAYERS) return fail(cb, `Kamida ${MIN_PLAYERS} o'yinchi kerak`);
    startGame(room);
    ok(cb);
  });

  socket.on('toLobby', (_d, cb) => {
    if (!room || room.hostId !== me.id || room.phase !== 'ended') return fail(cb, "Ruxsat yo'q");
    room.players = room.players.filter((p) => p.bot || p.connected);
    room.players.forEach((p) => {
      p.alive = true;
      p.role = null;
    });
    room.winner = null;
    room.chat = [];
    room.mafiaChat = [];
    sysMsg(room, "Yangi o'yin uchun xona tayyor.");
    setPhase(room, 'lobby', 0);
    ok(cb);
  });

  socket.on('night', ({ kind, target } = {}, cb) => {
    if (!room || !me) return fail(cb, 'Xonada emassiz');
    const err = applyNight(room, me, kind, target);
    err ? fail(cb, err) : ok(cb);
  });

  socket.on('ready', (_d, cb) => {
    if (!room || !me || room.phase !== 'day' || !me.alive) return fail(cb, "Ruxsat yo'q");
    room.ready[me.id] = true;
    const all = alive(room).every((p) => p.bot || room.ready[p.id]);
    if (all) advance(room);
    else sync(room);
    ok(cb);
  });

  socket.on('vote', ({ target } = {}, cb) => {
    if (!room || !me) return fail(cb, 'Xonada emassiz');
    const err = applyVote(room, me, target);
    err ? fail(cb, err) : ok(cb);
  });

  socket.on('chat', ({ text, channel } = {}, cb) => {
    if (!room || !me) return;
    text = String(text || '').trim().slice(0, 300);
    if (!text) return;
    const msg = { from: me.name, id: me.id, text, t: Date.now() };
    if (channel === 'mafia') {
      if (!isMafia(me) || !me.alive) return fail(cb, "Ruxsat yo'q");
      room.mafiaChat.push(msg);
      if (room.mafiaChat.length > 200) room.mafiaChat.shift();
    } else {
      const inGame = !['lobby', 'ended'].includes(room.phase);
      if (inGame && !me.alive) return fail(cb, "O'lganlar gapira olmaydi");
      if (room.phase === 'night' || room.phase === 'reveal') return fail(cb, 'Tunda umumiy chat yopiq');
      room.chat.push(msg);
      if (room.chat.length > 200) room.chat.shift();
    }
    sync(room);
    ok(cb);
  });

  socket.on('disconnect', () => {
    if (!room || !me || me.socketId !== socket.id) return;
    me.connected = false;
    me.socketId = null;
    const r = room;
    const pid = me.id;
    if (r.phase === 'lobby') {
      // give them a moment to reconnect (page reload) before removing
      setTimeout(() => {
        const p = findPlayer(r, pid);
        if (p && !p.connected && r.phase === 'lobby') {
          sysMsg(r, `${p.name} chiqib ketdi.`);
          removePlayer(r, pid);
        }
      }, 30000);
    }
    sync(r);
    // drop rooms where no humans are connected for 10 minutes
    setTimeout(() => {
      if (rooms.get(r.code) === r && !r.players.some((p) => !p.bot && p.connected)) {
        clearTimeout(r.timer);
        rooms.delete(r.code);
        broadcastRoomList();
      }
    }, 10 * 60 * 1000);
  });
});

setupTelegram(app, { roomExists: (code) => rooms.has(code) });

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`MafiyaOnline http://localhost:${PORT}`));
