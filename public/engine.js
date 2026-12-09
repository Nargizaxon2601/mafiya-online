// Game master. Runs only in the room host's browser: it is the only place that
// knows every role. Other players receive their own personal view.

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 25;

const DURATIONS = {
  normal: { reveal: 10, night: 35, morning: 7, day: 90, voting: 30, verdict: 7 },
  fast: { reveal: 8, night: 25, morning: 5, day: 45, voting: 20, verdict: 5 },
};
const ROLE_NAMES = { mafia: 'Mafiya', don: 'Don', doctor: 'Doktor', commissar: 'Komissar', maniac: 'Manyak', civilian: 'Tinch aholi' };
const BOT_NAMES = ['Sardor', 'Malika', 'Dilnoza', 'Javohir', 'Asad', 'Dinora', 'Humoyun', 'Aziza', 'Sevinch', 'Bekzod', 'Jasur', 'Nodira', 'Otabek', 'Zarina', 'Shoxrux', 'Madina', 'Bobur', 'Kamola', 'Rustam', 'Gulnoza', 'Ulug\'bek', 'Laylo', 'Doniyor', 'Feruza'];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// How many of each role for n players (4..25). Grows automatically as people join.
export function rolePlan(n) {
  const mafiaTeam = n <= 5 ? 1 : n <= 8 ? 2 : n <= 12 ? 3 : n <= 16 ? 4 : n <= 20 ? 5 : 6;
  const plan = { don: mafiaTeam >= 2 ? 1 : 0, mafia: mafiaTeam >= 2 ? mafiaTeam - 1 : 1, doctor: 1, commissar: 1, maniac: n >= 12 ? 1 : 0 };
  plan.civilian = Math.max(0, n - plan.don - plan.mafia - plan.doctor - plan.commissar - plan.maniac);
  return plan;
}
function rolesFor(n) {
  const plan = rolePlan(n);
  const list = [];
  for (const [role, k] of Object.entries(plan)) for (let i = 0; i < k; i++) list.push(role);
  return shuffle(list);
}
const cleanName = (name) => String(name || '').replace(/[<>]/g, '').trim().slice(0, 16);
const isMafia = (p) => !!p && (p.role === 'mafia' || p.role === 'don');

export class Engine {
  /**
   * @param {object} room  saved room state (or null for a new room)
   * @param {(engine: Engine) => void} onChange  called (debounced) when views must be republished
   */
  constructor(room, onChange) {
    this.room = room;
    this.onChange = onChange;
    this.timer = null;
    this.botTimers = [];
    this.dirty = false;
    if (room) this.resume();
  }

  static create(code, hostId, { name, isPublic, mode }) {
    const n = cleanName(name);
    const m = mode === 'fast' ? 'fast' : 'normal';
    const room = {
      code,
      name: `${n}ning xonasi`,
      isPublic: isPublic !== false,
      mode: m,
      hostId,
      phase: 'lobby',
      day: 0,
      endsAt: null,
      players: [{ id: hostId, name: n, alive: true, role: null, connected: true }],
      chat: [],
      mafiaChat: [],
      ghostChat: [],
      night: {},
      votes: {},
      ready: {},
      kicked: {},
      winner: null,
      announcement: null,
      lastTally: null,
      seq: 0,
    };
    room.chat.push({ sys: true, text: `${n} xonani yaratdi.`, t: Date.now() });
    return room;
  }

  get d() { return DURATIONS[this.room.mode] || DURATIONS.normal; }
  find(id) { return this.room.players.find((p) => p.id === id); }
  alive() { return this.room.players.filter((p) => p.alive); }
  sys(text) { this.room.chat.push({ sys: true, text, t: Date.now() }); this.trim(); }
  trim() {
    if (this.room.chat.length > 150) this.room.chat.splice(0, this.room.chat.length - 150);
    if (!this.room.ghostChat) this.room.ghostChat = [];
    if (this.room.ghostChat.length > 150) this.room.ghostChat.splice(0, this.room.ghostChat.length - 150);
    if (this.room.mafiaChat.length > 150) this.room.mafiaChat.splice(0, this.room.mafiaChat.length - 150);
  }

  changed() {
    this.room.seq = (this.room.seq || 0) + 1;
    if (this.dirty) return;
    this.dirty = true;
    queueMicrotask(() => { this.dirty = false; this.onChange(this); });
  }

  stop() {
    clearTimeout(this.timer);
    this.botTimers.forEach(clearTimeout);
    this.botTimers = [];
  }

  // Re-arm timers after the host reloads the page.
  resume() {
    const r = this.room;
    if (r.endsAt && r.phase !== 'lobby' && r.phase !== 'ended') {
      const ms = Math.max(500, r.endsAt - Date.now());
      this.timer = setTimeout(() => this.advance(), ms);
      if (r.phase === 'night' || r.phase === 'voting') this.scheduleBots(r.phase);
    }
  }

  // ------------------------------------------------------------ views
  viewFor(me) {
    const room = this.room;
    const ended = room.phase === 'ended';
    const showRole = (p) => {
      if (ended) return p.role;
      if (!me) return null;
      if (p.id === me.id) return p.role;
      if (isMafia(me) && isMafia(p)) return p.role;
      if (!p.alive) return p.role;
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
        ready: room.phase === 'day' && p.alive ? !!(p.bot || room.ready[p.id]) : false,
      })),
      chat: room.chat.slice(-60),
      rolePlan: room.phase === 'lobby' || room.phase === 'ended' ? rolePlan(Math.max(MIN_PLAYERS, room.players.length)) : rolePlan(room.players.length),
      maxPlayers: MAX_PLAYERS,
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
        if (me.role === 'don') mine.donCheck = room.night.doncheck || null;
        if (isMafia(me)) {
          mine.mafiaVotes = Object.fromEntries(room.players.filter(isMafia).map((m) => [m.id, room.night['kill:' + m.id] || null]));
        }
      }
      if (room.phase === 'voting') mine.vote = room.votes[me.id] || null;
      if (room.phase === 'verdict') mine.voteTally = room.lastTally;
      if (isMafia(me) || ended) mine.mafiaChat = room.mafiaChat.slice(-60);
      if ((!me.alive && room.phase !== 'lobby') || ended) mine.ghostChat = (room.ghostChat || []).slice(-60);
      view.me = mine;
    }
    return view;
  }

  lobbyInfo() {
    const r = this.room;
    if (!r.isPublic || r.phase !== 'lobby' || r.players.length >= MAX_PLAYERS) return null;
    return { name: r.name, count: r.players.length, max: MAX_PLAYERS, mode: r.mode, t: Date.now() };
  }

  // ------------------------------------------------------------ phases
  setPhase(phase, seconds) {
    clearTimeout(this.timer);
    const r = this.room;
    r.phase = phase;
    r.endsAt = seconds ? Date.now() + seconds * 1000 : null;
    if (seconds) this.timer = setTimeout(() => this.advance(), seconds * 1000);
    if (phase === 'night' || phase === 'voting') this.scheduleBots(phase);
    this.changed();
  }

  startGame() {
    const r = this.room;
    const roles = rolesFor(r.players.length);
    r.players = shuffle(r.players);
    r.players.forEach((p, i) => {
      p.role = roles[i];
      p.alive = true;
      p.checks = [];
      p.lastHealed = null;
      p.selfHealUsed = false;
    });
    r.day = 0;
    r.winner = null;
    r.chat = [];
    r.mafiaChat = [];
    r.ghostChat = [];
    r.announcement = null;
    this.sys("O'yin boshlandi! Rollar maxfiy tarqatildi.");
    this.setPhase('reveal', this.d.reveal);
  }

  advance() {
    const r = this.room;
    switch (r.phase) {
      case 'reveal': return this.startNight();
      case 'night': return this.resolveNight();
      case 'morning':
        if (this.checkWin()) return;
        r.announcement = null;
        r.ready = {};
        this.sys(`${r.day}-kun: muhokama boshlandi.`);
        return this.setPhase('day', this.d.day);
      case 'day':
        r.votes = {};
        r.ready = {};
        this.sys('Ovoz berish boshlandi!');
        return this.setPhase('voting', this.d.voting);
      case 'voting': return this.resolveVoting();
      case 'verdict':
        if (this.checkWin()) return;
        r.announcement = null;
        return this.startNight();
      default:
    }
  }

  startNight() {
    const r = this.room;
    r.day += 1;
    r.night = {};
    r.announcement = null;
    this.sys(`${r.day}-tun: shahar uxlaydi. Mafiya uyg'onadi...`);
    this.setPhase('night', this.d.night);
  }

  nightDone() {
    const r = this.room;
    return this.alive().filter((p) => p.role !== 'civilian').every((p) => {
      if (isMafia(p)) {
        if (!r.night['kill:' + p.id]) return false;
        if (p.role === 'don' && !r.night.doncheck) return false;
        return true;
      }
      return !!r.night[p.id];
    });
  }

  resolveNight() {
    const r = this.room;
    const mafia = this.alive().filter(isMafia);
    const don = mafia.find((m) => m.role === 'don');
    let target = null;
    if (don && r.night['kill:' + don.id]) target = r.night['kill:' + don.id];
    else {
      const tally = {};
      for (const m of mafia) {
        const t = r.night['kill:' + m.id];
        if (t) tally[t] = (tally[t] || 0) + 1;
      }
      const max = Math.max(0, ...Object.values(tally));
      const top = Object.keys(tally).filter((k) => tally[k] === max);
      if (top.length) target = top[Math.floor(Math.random() * top.length)];
    }

    const maniac = this.alive().find((p) => p.role === 'maniac');
    const maniacTarget = maniac ? r.night[maniac.id] || null : null;

    const doctor = this.alive().find((p) => p.role === 'doctor');
    const healed = doctor ? r.night[doctor.id] : null;
    if (doctor) {
      doctor.lastHealed = healed || null;
      if (healed === doctor.id) doctor.selfHealUsed = true;
    }
    const commissar = this.alive().find((p) => p.role === 'commissar');
    if (commissar && r.night[commissar.id]) {
      const t = this.find(r.night[commissar.id]);
      if (t) commissar.checks.push({ night: r.day, id: t.id, name: t.name, mafia: isMafia(t) });
    }
    if (don && r.night.doncheck) {
      const t = this.find(r.night.doncheck);
      if (t) don.checks.push({ night: r.day, id: t.id, name: t.name, commissar: t.role === 'commissar', don: true });
    }

    const targets = [...new Set([target, maniacTarget].filter(Boolean))];
    const victims = targets.map((id) => this.find(id)).filter((v) => v && v.alive && v.id !== healed);
    const saved = targets.includes(healed);
    let text;
    if (victims.length) {
      victims.forEach((v) => { v.alive = false; });
      const names = victims.map((v) => v.name).join(' va ');
      text = `Tunda ${names} o'ldirildi.` + (saved ? ' Doktor esa kimnidir qutqarib qoldi.' : '');
      r.announcement = { type: 'killed', id: victims[0].id, name: names, text };
    } else if (saved) {
      text = "Doktor kimnidir qutqarib qoldi! Bu tun hech kim o'lmadi.";
      r.announcement = { type: 'saved', text };
    } else {
      text = "Tinch tun. Hech kim o'lmadi.";
      r.announcement = { type: 'quiet', text };
    }
    this.sys(text);
    this.setPhase('morning', this.d.morning);
  }

  resolveVoting() {
    const r = this.room;
    const tally = {};
    let skips = 0;
    for (const voter of this.alive()) {
      const v = r.votes[voter.id];
      if (!v) continue;
      if (v === 'skip') skips++;
      else tally[v] = (tally[v] || 0) + 1;
    }
    r.lastTally = { ...tally, skip: skips };
    const max = Math.max(0, ...Object.values(tally));
    const top = Object.keys(tally).filter((k) => tally[k] === max);
    let text;
    if (max > 0 && top.length === 1 && max > skips) {
      const out = this.find(top[0]);
      out.alive = false;
      text = `Shahar qarori bilan ${out.name} chiqarildi. U ${ROLE_NAMES[out.role]} edi.`;
      r.announcement = { type: 'voted', id: out.id, name: out.name, role: out.role, text };
    } else {
      text = 'Ovozlar teng yoki yetarli emas. Hech kim chiqarilmadi.';
      r.announcement = { type: 'novote', text };
    }
    this.sys(text);
    this.setPhase('verdict', this.d.verdict);
  }

  checkWin() {
    const r = this.room;
    const a = this.alive();
    const m = a.filter(isMafia).length;
    const maniacAlive = a.some((p) => p.role === 'maniac');
    let winner = null;
    if (maniacAlive && a.length <= 2) winner = 'maniac';
    else if (m === 0 && !maniacAlive) winner = 'town';
    else if (!maniacAlive && m >= a.length - m) winner = 'mafia';
    else if (a.length === 0) winner = 'town';
    if (!winner) return false;
    r.winner = winner;
    r.announcement = null;
    this.sys(winner === 'town' ? "Tinch aholi g'alaba qozondi!" : winner === 'maniac' ? "Manyak g'alaba qozondi!" : "Mafiya g'alaba qozondi!");
    this.setPhase('ended', 0);
    return true;
  }

  // ------------------------------------------------------------ bots
  scheduleBots(phase) {
    const r = this.room;
    for (const b of this.alive().filter((p) => p.bot)) {
      this.botTimers.push(setTimeout(() => {
        if (r.phase !== phase || !b.alive) return;
        const others = this.alive().filter((p) => p.id !== b.id);
        const pick = (list) => list[Math.floor(Math.random() * list.length)];
        if (phase === 'night') {
          if (isMafia(b)) {
            const humans = others.filter((p) => !isMafia(p));
            if (humans.length) this.applyNight(b, 'kill', pick(humans).id);
            if (b.role === 'don' && humans.length) this.applyNight(b, 'doncheck', pick(humans).id);
          } else if (b.role === 'doctor') {
            const opts = this.alive().filter((p) => p.id !== b.lastHealed && (p.id !== b.id || !b.selfHealUsed));
            if (opts.length) this.applyNight(b, 'heal', pick(opts).id);
          } else if (b.role === 'commissar' && others.length) {
            this.applyNight(b, 'check', pick(others).id);
          } else if (b.role === 'maniac' && others.length) {
            this.applyNight(b, 'mkill', pick(others).id);
          }
        } else if (phase === 'voting') {
          const opts = isMafia(b) ? others.filter((p) => !isMafia(p)) : others;
          this.applyVote(b, Math.random() < 0.15 || !opts.length ? 'skip' : pick(opts).id);
        }
      }, 1500 + Math.random() * 4000));
    }
  }

  // ------------------------------------------------------------ actions
  applyNight(me, kind, targetId) {
    const r = this.room;
    if (r.phase !== 'night' || !me.alive) return "Hozir harakat qilib bo'lmaydi";
    const target = this.find(targetId);
    if (!target || !target.alive) return "Noto'g'ri nishon";
    if (kind === 'kill') {
      if (!isMafia(me)) return "Ruxsat yo'q";
      r.night['kill:' + me.id] = target.id;
    } else if (kind === 'doncheck') {
      if (me.role !== 'don' || target.id === me.id) return "Ruxsat yo'q";
      r.night.doncheck = target.id;
    } else if (kind === 'heal') {
      if (me.role !== 'doctor') return "Ruxsat yo'q";
      if (target.id === me.lastHealed) return "Bir odamni ketma-ket ikki tun davolab bo'lmaydi";
      if (target.id === me.id && me.selfHealUsed) return "O'zingizni faqat bir marta davolay olasiz";
      r.night[me.id] = target.id;
    } else if (kind === 'mkill') {
      if (me.role !== 'maniac' || target.id === me.id) return "Ruxsat yo'q";
      r.night[me.id] = target.id;
    } else if (kind === 'check') {
      if (me.role !== 'commissar' || target.id === me.id) return "Ruxsat yo'q";
      if (r.night[me.id]) return 'Bu tun tekshiruv qilingan';
      r.night[me.id] = target.id;
    } else return "Noma'lum harakat";

    if (this.nightDone()) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => r.phase === 'night' && this.resolveNight(), 1200);
    }
    this.changed();
    return null;
  }

  applyVote(me, targetId) {
    const r = this.room;
    if (r.phase !== 'voting' || !me.alive) return "Hozir ovoz berib bo'lmaydi";
    if (targetId !== 'skip') {
      const t = this.find(targetId);
      if (!t || !t.alive || t.id === me.id) return "Noto'g'ri nomzod";
    }
    r.votes[me.id] = targetId;
    if (this.alive().every((p) => r.votes[p.id])) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => r.phase === 'voting' && this.resolveVoting(), 1200);
    }
    this.changed();
    return null;
  }

  removePlayer(id) {
    const r = this.room;
    const idx = r.players.findIndex((p) => p.id === id);
    if (idx === -1) return;
    r.players.splice(idx, 1);
    this.changed();
  }

  setConnected(id, connected) {
    const p = this.find(id);
    if (!p || p.bot || p.connected === connected) return;
    p.connected = connected;
    this.changed();
  }

  /** Next human who could take over as host, or null. */
  nextHost() {
    const r = this.room;
    const humans = r.players.filter((p) => !p.bot && p.id !== r.hostId);
    return (humans.find((p) => p.connected) || humans[0] || null);
  }

  // ------------------------------------------------------------ commands from players
  handle(uid, type, data = {}) {
    const r = this.room;
    const me = this.find(uid);
    const isHost = uid === r.hostId;
    const fail = (error) => ({ error });
    switch (type) {
      case 'join': {
        if (me) { me.connected = true; this.changed(); return { ok: true }; }
        if (r.kicked[uid]) return fail('Siz bu xonadan chiqarilgansiz');
        const name = cleanName(data.name);
        if (!name) return fail('Ismingizni kiriting');
        if (r.phase !== 'lobby') return fail("O'yin allaqachon boshlangan");
        if (r.players.length >= MAX_PLAYERS) return fail("Xona to'la");
        if (r.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) return fail('Bu ism band');
        r.players.push({ id: uid, name, alive: true, role: null, connected: true });
        this.sys(`${name} xonaga qo'shildi.`);
        this.changed();
        return { ok: true };
      }
      case 'leave': {
        if (!me) return { ok: true };
        if (r.phase === 'lobby' || r.phase === 'ended') {
          this.sys(`${me.name} chiqib ketdi.`);
          this.removePlayer(uid);
        } else {
          me.connected = false;
          this.changed();
        }
        return { ok: true };
      }
      case 'addBot': {
        if (!isHost || r.phase !== 'lobby') return fail("Ruxsat yo'q");
        if (r.players.length >= MAX_PLAYERS) return fail("Xona to'la");
        const used = new Set(r.players.map((p) => p.name));
        const name = BOT_NAMES.find((n) => !used.has(n)) || `Bot${r.players.length}`;
        r.players.push({ id: 'bot_' + Math.random().toString(36).slice(2), name, bot: true, alive: true, connected: true });
        this.changed();
        return { ok: true };
      }
      case 'kick': {
        if (!isHost || r.phase !== 'lobby' || data.id === uid) return fail("Ruxsat yo'q");
        const p = this.find(data.id);
        if (!p) return fail('Topilmadi');
        if (!p.bot) r.kicked[p.id] = true;
        this.sys(`${p.name} xonadan chiqarildi.`);
        this.removePlayer(p.id);
        return { ok: true };
      }
      case 'settings': {
        if (!isHost || r.phase !== 'lobby') return fail("Ruxsat yo'q");
        if (data.mode) r.mode = data.mode === 'fast' ? 'fast' : 'normal';
        if (typeof data.isPublic === 'boolean') r.isPublic = data.isPublic;
        this.changed();
        return { ok: true };
      }
      case 'start': {
        if (!isHost) return fail('Faqat xona egasi boshlay oladi');
        if (r.phase !== 'lobby' && r.phase !== 'ended') return fail("O'yin davom etmoqda");
        r.players = r.players.filter((p) => p.bot || p.connected);
        if (r.players.length < MIN_PLAYERS) { this.changed(); return fail(`Kamida ${MIN_PLAYERS} o'yinchi kerak`); }
        this.startGame();
        return { ok: true };
      }
      case 'toLobby': {
        if (!isHost || r.phase !== 'ended') return fail("Ruxsat yo'q");
        r.players = r.players.filter((p) => p.bot || p.connected);
        r.players.forEach((p) => { p.alive = true; p.role = null; p.checks = []; });
        r.winner = null;
        r.chat = [];
        r.mafiaChat = [];
        r.ghostChat = [];
        this.sys("Yangi o'yin uchun xona tayyor.");
        this.setPhase('lobby', 0);
        return { ok: true };
      }
      case 'night': {
        if (!me) return fail('Xonada emassiz');
        const err = this.applyNight(me, data.kind, data.target);
        return err ? fail(err) : { ok: true };
      }
      case 'vote': {
        if (!me) return fail('Xonada emassiz');
        const err = this.applyVote(me, data.target);
        return err ? fail(err) : { ok: true };
      }
      case 'ready': {
        if (!me || r.phase !== 'day' || !me.alive) return fail("Ruxsat yo'q");
        r.ready[uid] = true;
        if (this.alive().every((p) => p.bot || r.ready[p.id])) this.advance();
        else this.changed();
        return { ok: true };
      }
      case 'chat': {
        if (!me) return fail('Xonada emassiz');
        const text = String(data.text || '').trim().slice(0, 300);
        if (!text) return fail('Bo\'sh xabar');
        const msg = { from: me.name, id: me.id, text, t: Date.now() };
        if (data.channel === 'ghost') {
          if (me.alive || r.phase === 'lobby' || r.phase === 'ended') return fail("Bu chat faqat o'yindan chiqqanlar uchun");
          if (!r.ghostChat) r.ghostChat = [];
          r.ghostChat.push(msg);
        } else if (data.channel === 'mafia') {
          if (!isMafia(me) || !me.alive) return fail("Ruxsat yo'q");
          r.mafiaChat.push(msg);
        } else {
          const inGame = !['lobby', 'ended'].includes(r.phase);
          if (inGame && !me.alive) return fail("O'lganlar gapira olmaydi");
          if (r.phase === 'night' || r.phase === 'reveal') return fail('Tunda umumiy chat yopiq');
          r.chat.push(msg);
        }
        this.trim();
        this.changed();
        return { ok: true };
      }
      default:
        return fail("Noma'lum buyruq");
    }
  }
}
