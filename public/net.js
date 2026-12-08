// Realtime transport on Firebase Realtime Database.
// Exposes a tiny socket.io-like object so the UI code stays simple:
//   net.on(event, fn)  events: connect, state, rooms, kicked, checkResult, hostOffline, setupNeeded
//   net.emit(type, data, cb)
import {
  initializeApp, getAuth, signInAnonymously, onAuthStateChanged, connectAuthEmulator,
  getDatabase, connectDatabaseEmulator, ref, set, update, remove, push, get, onValue, onChildAdded, onDisconnect,
} from './vendor/firebase.js';
import { Engine } from './engine.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LOBBY_STALE_MS = 3 * 60 * 1000;
const LOBBY_GONE_MS = 30 * 1000;

const handlers = {};
const fire = (ev, ...a) => (handlers[ev] || []).forEach((fn) => fn(...a));

let db = null;
let uid = null;
let room = null;          // code of the room we are in
let unsubs = [];          // listeners for the current room
let engine = null;        // set when we are the host
let hostUnsubs = [];
let lastChecks = -1;
let hostId = null;
let presenceMap = {};
const absentTimers = {};

const cfg = window.MAFIYA_CONFIG || {};
const emu = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && /[?&]emu=1/.test(location.search);

function boot() {
  const fb = cfg.firebase || {};
  if (!emu && (!fb.apiKey || !fb.databaseURL)) {
    setTimeout(() => fire('setupNeeded'), 0);
    return;
  }
  const app = initializeApp(emu ? { apiKey: 'demo', projectId: 'demo-mafiya', databaseURL: 'http://127.0.0.1:9000?ns=demo-mafiya-default-rtdb' } : fb);
  const auth = getAuth(app);
  db = getDatabase(app);
  if (emu) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectDatabaseEmulator(db, '127.0.0.1', 9000);
  }
  onAuthStateChanged(auth, (user) => {
    if (!user) return;
    const first = !uid;
    uid = user.uid;
    if (first) {
      watchLobbies();
      onValue(ref(db, '.info/connected'), (s) => fire(s.val() ? 'connect' : 'disconnect'));
    }
  });
  signInAnonymously(auth).catch((e) => {
    console.error(e);
    fire('error', "Firebase'ga ulanib bo'lmadi: " + (e.code || e.message));
  });
}

// ------------------------------------------------------------ lobbies
function watchLobbies() {
  onValue(ref(db, 'lobbies'), (snap) => {
    const now = Date.now();
    const list = [];
    snap.forEach((c) => {
      const v = c.val() || {};
      if (now - (v.t || 0) < LOBBY_STALE_MS) list.push({ code: c.key, name: v.name, count: v.count, max: v.max, mode: v.mode });
      else if (now - (v.t || 0) > 60 * 60 * 1000) remove(c.ref).catch(() => {});
    });
    fire('rooms', list.slice(0, 20));
  });
}

// ------------------------------------------------------------ room subscription (every player)
function leaveRoomListeners() {
  unsubs.forEach((u) => u());
  unsubs = [];
  if (room && uid) remove(ref(db, `rooms/${room}/presence/${uid}`)).catch(() => {});
  room = null;
  hostId = null;
  lastChecks = -1;
}

function enterRoom(code) {
  if (room === code) return;
  leaveRoomListeners();
  room = code;
  const pres = ref(db, `rooms/${code}/presence/${uid}`);
  unsubs.push(onValue(ref(db, '.info/connected'), (s) => {
    if (!s.val()) return;
    onDisconnect(pres).remove();
    set(pres, true);
  }));
  unsubs.push(onValue(ref(db, `rooms/${code}/views/${uid}`), (snap) => {
    const v = snap.val();
    if (!v) return;
    if (v.kicked) { stopHosting(); leaveRoomListeners(); fire('kicked'); return; }
    let s;
    try { s = JSON.parse(v.json); } catch { return; }
    const checks = (s.me && s.me.checks) || [];
    if (lastChecks >= 0 && checks.length > lastChecks) fire('checkResult', checks[checks.length - 1]);
    lastChecks = checks.length;
    fire('state', s);
  }));
  unsubs.push(onValue(ref(db, `rooms/${code}/meta/hostUid`), (snap) => {
    const h = snap.val();
    hostId = h;
    if (h === uid && !engine) becomeHost(code);
    checkHostPresence();
  }));
  unsubs.push(onValue(ref(db, `rooms/${code}/presence`), (snap) => {
    presenceMap = snap.val() || {};
    checkHostPresence();
  }));
}

function checkHostPresence() {
  if (!hostId || hostId === uid) return fire('hostOffline', false);
  fire('hostOffline', !presenceMap[hostId]);
}

// ------------------------------------------------------------ hosting
async function becomeHost(code) {
  if (engine) return;
  let saved = null;
  try { saved = (await get(ref(db, `rooms/${code}/gm`))).val(); } catch (e) { console.warn(e); }
  if (!saved) return;
  const state = JSON.parse(saved);
  state.hostId = uid;
  startEngine(new Engine(state, publish));
  engine.changed();
}

function startEngine(e) {
  engine = e;
  const code = e.room.code;
  hostUnsubs.push(onChildAdded(ref(db, `rooms/${code}/inbox`), (snap) => {
    const m = snap.val();
    remove(snap.ref).catch(() => {});
    if (!m || !m.uid || !engine) return;
    let data = {};
    try { data = JSON.parse(m.data || '{}'); } catch {}
    const res = engine.handle(m.uid, m.type, data);
    if (m.req) set(ref(db, `rooms/${code}/acks/${m.uid}/${m.req}`), { json: JSON.stringify(res) }).catch(() => {});
  }));
  hostUnsubs.push(onValue(ref(db, `rooms/${code}/presence`), (snap) => {
    const p = snap.val() || {};
    if (!engine) return;
    for (const pl of engine.room.players) {
      if (pl.bot || pl.id === uid) continue;
      const here = !!p[pl.id];
      engine.setConnected(pl.id, here);
      clearTimeout(absentTimers[pl.id]);
      if (!here && engine.room.phase === 'lobby') {
        absentTimers[pl.id] = setTimeout(() => {
          if (engine && engine.room.phase === 'lobby' && !engine.find(pl.id)?.connected) engine.handle(pl.id, 'leave');
        }, LOBBY_GONE_MS);
      }
    }
  }));
  const hb = setInterval(() => engine && engine.lobbyInfo() && publish(engine), 60 * 1000);
  hostUnsubs.push(() => clearInterval(hb));
}

function stopHosting() {
  hostUnsubs.forEach((u) => u());
  hostUnsubs = [];
  if (engine) engine.stop();
  engine = null;
}

function publish(e) {
  const r = e.room;
  const code = r.code;
  const upd = {};
  upd[`rooms/${code}/gm`] = JSON.stringify(r);
  for (const p of r.players) {
    if (!p.bot) upd[`rooms/${code}/views/${p.id}`] = { json: JSON.stringify(e.viewFor(p)) };
  }
  for (const k of Object.keys(r.kicked || {})) upd[`rooms/${code}/views/${k}`] = { kicked: true };
  const lobby = e.lobbyInfo();
  upd[`lobbies/${code}`] = lobby ? { ...lobby, hostUid: uid } : null;
  return update(ref(db), upd).catch((err) => console.error('publish', err));
}

// ------------------------------------------------------------ commands
function sendToHost(code, type, data) {
  return new Promise((resolve) => {
    const req = Math.random().toString(36).slice(2, 10);
    const ackRef = ref(db, `rooms/${code}/acks/${uid}/${req}`);
    let done = false;
    const stop = onValue(ackRef, (s) => {
      const v = s.val();
      if (!v || done) return;
      done = true;
      stop();
      remove(ackRef).catch(() => {});
      try { resolve(JSON.parse(v.json)); } catch { resolve({ ok: true }); }
    });
    setTimeout(() => {
      if (done) return;
      done = true;
      stop();
      resolve({ error: "Xona egasi javob bermayapti. U o'yinni ochiq tutishi kerak." });
    }, 15000);
    push(ref(db, `rooms/${code}/inbox`), { uid, type, data: JSON.stringify(data || {}), req, t: Date.now() })
      .catch(() => { if (!done) { done = true; stop(); resolve({ error: 'Xabar yuborilmadi' }); } });
  });
}

async function createRoom(data) {
  for (let i = 0; i < 6; i++) {
    const code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    try {
      await set(ref(db, `rooms/${code}/meta`), { hostUid: uid, t: Date.now() });
    } catch { continue; } // taken
    stopHosting();
    startEngine(new Engine(Engine.create(code, uid, data), publish));
    await publish(engine);
    enterRoom(code);
    return { ok: true, code };
  }
  return { error: 'Xona yaratib bo\'lmadi, qayta urinib ko\'ring' };
}

async function joinRoom({ code, name }) {
  code = String(code || '').toUpperCase().trim();
  let meta;
  try { meta = (await get(ref(db, `rooms/${code}/meta`))).val(); } catch { meta = null; }
  if (!meta) return { error: 'Xona topilmadi' };
  if (meta.hostUid === uid) {
    await becomeHost(code);
    if (!engine) return { error: 'Xona topilmadi' };
    enterRoom(code);
    return engine.handle(uid, 'join', { name });
  }
  enterRoom(code);
  const res = await sendToHost(code, 'join', { name });
  if (res.error) leaveRoomListeners();
  return res;
}

async function leaveRoom() {
  const code = room;
  if (!code) return;
  if (engine && engine.room.code === code) {
    engine.handle(uid, 'leave');
    const next = engine.nextHost();
    if (next && engine.room.players.some((p) => !p.bot)) {
      engine.room.hostId = next.id;
      await publish(engine);
      await set(ref(db, `rooms/${code}/meta`), { hostUid: next.id, t: Date.now() }).catch(() => {});
    } else {
      await remove(ref(db, `lobbies/${code}`)).catch(() => {});
      await remove(ref(db, `rooms/${code}`)).catch(() => {});
    }
    stopHosting();
  } else {
    sendToHost(code, 'leave', {});
  }
  leaveRoomListeners();
}

export const net = {
  get id() { return uid; },
  on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); },
  once(ev, fn) { const w = (...a) => { handlers[ev] = handlers[ev].filter((f) => f !== w); fn(...a); }; net.on(ev, w); },
  async emit(type, data, cb) {
    let res;
    if (!db || !uid) res = { error: "Serverga ulanilmagan" };
    else if (type === 'create') res = await createRoom(data || {});
    else if (type === 'join') res = await joinRoom(data || {});
    else if (type === 'leave') { await leaveRoom(); res = { ok: true }; }
    else if (!room) res = { error: 'Xonada emassiz' };
    else if (engine && engine.room.code === room) res = engine.handle(uid, type, data || {});
    else res = await sendToHost(room, type, data);
    if (typeof cb === 'function') cb(res || {});
    return res;
  },
};

boot();
