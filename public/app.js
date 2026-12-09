/* MafiyaOnline client */
import { net } from './net.js';

(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id, cls = '') => `<svg class="${cls}"><use href="#${id}"/></svg>`;

  // ------------------------------------------------------------ Telegram Mini App
  const tg = window.Telegram && window.Telegram.WebApp;
  const inTg = !!(tg && tg.initData);
  const tgCfg = (window.MAFIYA_CONFIG || {}).telegram || {};
  const tgBot = String(tgCfg.bot || '').replace(/^@/, '');
  const tgApp = String(tgCfg.app || '');
  let tgStartCode = null;
  if (inTg) {
    tg.ready();
    tg.expand();
    try { tg.setHeaderColor('#0b0707'); tg.setBackgroundColor('#0b0707'); } catch {}
    document.documentElement.classList.add('tg');
    const sp = String(tg.initDataUnsafe.start_param || '').toUpperCase();
    if (/^[A-Z0-9]{4,6}$/.test(sp)) tgStartCode = sp;
  }
  const haptic = (type) => { try { if (inTg) tg.HapticFeedback.notificationOccurred(type); else if (navigator.vibrate) navigator.vibrate(60); } catch {} };
  const askConfirm = (text) => new Promise((resolve) => {
    if (inTg && tg.showConfirm) { try { return tg.showConfirm(text, (ok) => resolve(!!ok)); } catch {} }
    resolve(confirm(text));
  });

  const EMU_Q = /[?&]emu=1/.test(location.search) ? '&emu=1' : '';

  // ------------------------------------------------------------ identity & stats
  const store = {
    get(k, d) { try { const v = localStorage.getItem('mafiya.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('mafiya.' + k, JSON.stringify(v)); } catch {} },
  };
  let playerId = null; // Firebase anonymous user id, set on connect

  if (inTg && !store.get('name', '')) {
    const u = tg.initDataUnsafe.user || {};
    const n = [u.first_name, u.last_name].filter(Boolean).join(' ').replace(/[<>]/g, '').trim().slice(0, 16);
    if (n) store.set('name', n);
  }

  const ROLE = {
    mafia: { name: 'Mafiya', cls: 'mafia', emoji: '🔫', icon: 'i-target', desc: "Siz mafiyasiz. Kechasi jamoangiz bilan bir o'yinchini yo'q qiling. Kunduzi o'zingizni oshkor qilmang." },
    don: { name: 'Don', cls: 'mafia', emoji: '🎩', icon: 'i-hat', desc: "Siz mafiya boshlig'isiz. Kechasi kimni yo'q qilishni siz hal qilasiz va Komissarni qidirasiz." },
    doctor: { name: 'Doktor', cls: 'doctor', emoji: '💉', icon: 'i-cross', desc: "Kechasi bir o'yinchini himoya qiling. Bir kishini ketma-ket ikki tun, o'zingizni esa faqat bir marta davolay olasiz." },
    commissar: { name: 'Komissar', cls: 'commissar', emoji: '🔍', icon: 'i-search', desc: "Kechasi bir o'yinchini tekshiring. Natijani faqat siz ko'rasiz. Mafiyani toping!" },
    maniac: { name: 'Manyak', cls: 'maniac', emoji: '🔪', icon: 'i-target', desc: "Siz yolg'iz qotilsiz. Har tun bir kishini o'ldirasiz. Oxirgi ikki kishi ichida qolsangiz, yutasiz." },
    civilian: { name: 'Tinch aholi', cls: 'civilian', emoji: '👤', icon: 'i-users', desc: "Siz oddiy fuqarosiz. Kunduzi muhokama qiling va mafiyani ovoz berib chiqaring." },
  };
  const PHASE = {
    lobby: { t: 'Kutish', ic: 'i-users', sub: '' },
    reveal: { t: 'Rollar tarqatildi', ic: 'i-eye', sub: "Rolingiz bilan tanishing. Uni hech kimga ko'rsatmang!" },
    night: { t: 'Kecha: Maxfiy harakatlar vaqti', ic: 'i-moon', sub: "Barcha o'yinchilar o'z rollariga ko'ra maxfiy harakatni amalga oshirmoqda..." },
    morning: { t: 'Tong otdi', ic: 'i-sun', sub: 'Shahar uyg\'ondi. Tunda nima bo\'lganini bilib oling.' },
    day: { t: 'Kunduz: Muhokama', ic: 'i-sun', sub: 'Gaplashing, shubhalaning va mafiyani toping.' },
    voting: { t: 'Ovoz berish', ic: 'i-vote', sub: "Kimni shahardan chiqarish kerak? Har kim o'z telefonida ovoz beradi." },
    verdict: { t: 'Natija', ic: 'i-flag', sub: 'Shahar qaror qabul qildi.' },
    ended: { t: "O'yin tugadi", ic: 'i-trophy', sub: '' },
  };
  const STEP_OF = { reveal: 'night', night: 'night', morning: 'day', day: 'day', voting: 'voting', verdict: 'verdict' };
  const COLORS = ['#8b1d24', '#7c2d12', '#4c1d95', '#1e3a8a', '#065f46', '#7f1d1d', '#713f12', '#831843', '#3f3f46', '#134e4a', '#581c87', '#9a3412'];
  const colorOf = (name) => { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; };
  const initials = (n) => String(n || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const avatar = (name, cls = '') => `<div class="avatar ${cls}" style="background:${colorOf(name)}">${esc(initials(name))}</div>`;

  function toast(text, ms = 2600) {
    const t = $('#toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), ms);
  }

  // ------------------------------------------------------------ profile
  function stats() { return store.get('stats', { games: 0, wins: 0, xp: 0, mafiaWins: 0, townWins: 0 }); }
  function renderProfile() {
    const name = store.get('name', '') || 'Mehmon';
    const s = stats();
    const level = Math.floor(s.xp / 100) + 1;
    const xpIn = s.xp % 100;
    $('#meName').textContent = name;
    $('#meLevel').textContent = `${level}-daraja`;
    $('#profName').textContent = name;
    $('#profLevel').textContent = `${level}-daraja`;
    $('#profXp').textContent = `XP: ${xpIn} / 100`;
    $('#profBar').style.width = xpIn + '%';
    for (const el of ['#meAvatar', '#profAvatar']) { $(el).textContent = initials(name); $(el).style.background = colorOf(name); }
    $('#stGames').textContent = s.games;
    $('#stWins').textContent = s.wins;
    $('#stRate').textContent = s.games ? ((s.wins / s.games) * 100).toFixed(1) + '%' : '0%';
    $('#badges').innerHTML = [
      ['b1', '👑', "Birinchi g'alaba", s.wins >= 1],
      ['b2', '🛡️', "10 ta o'yin", s.games >= 10],
      ['b3', '🔥', "Mafiya bo'lib yutish", s.mafiaWins >= 1],
    ].map(([c, e, t, on]) => `<div class="badge ${c} ${on ? 'on' : ''}" title="${t}">${e}</div>`).join('');
  }

  // ------------------------------------------------------------ socket
  const socket = net;
  let everConnected = false;
  let state = null;
  let clockOffset = 0;
  let roomsCache = [];
  let roomFilter = 'all';
  let chatChannel = 'public';
  let ghostAutoSwitched = false;
  let sel = {};          // local selections per action
  let selKey = '';       // phase key the selections belong to
  let lastRevealKey = store.get('revealKey', '');
  let lastEndKey = store.get('endKey', '');
  let gameKey = '';

  function emit(ev, data) {
    return new Promise((resolve) => socket.emit(ev, data || {}, (res) => {
      if (res && res.error) toast(res.error);
      resolve(res || {});
    }));
  }

  socket.on('connect', () => {
    playerId = net.id;
    everConnected = true;
    $('#netBanner').hidden = true;
    const code = store.get('room', null);
    if (code) emit('join', { code, playerId, name: store.get('name', '') }).then((r) => { if (r.error) { store.set('room', null); show('home'); } });
  });
  socket.on('disconnect', () => { if (everConnected) { $('#netBanner').textContent = 'Aloqa uzildi. Qayta ulanmoqda...'; $('#netBanner').hidden = false; } });
  socket.on('hostOffline', (off) => {
    if (!everConnected) return;
    $('#netBanner').textContent = "Xona egasi aloqada emas. U qaytguncha o'yin to'xtab turadi.";
    $('#netBanner').hidden = !off || !state;
  });
  socket.on('error', (msg) => toast(msg, 5000));
  socket.on('setupNeeded', () => {
    $('#setupNote').hidden = false;
    ['#createBtn', '#joinBtn'].forEach((b) => ($(b).disabled = true));
  });
  socket.on('rooms', (list) => { roomsCache = list; renderRooms(); });
  socket.on('kicked', () => { store.set('room', null); state = null; $('#netBanner').hidden = true; show('home'); toast('Siz xonadan chiqarildingiz'); });
  socket.on('checkResult', (r) => showCheck(r));
  socket.on('state', (s) => {
    clockOffset = s.serverNow - Date.now();
    const prev = state;
    state = s;
    store.set('room', s.code);
    if (!inTg && location.search !== '?room=' + s.code + EMU_Q) history.replaceState(null, '', location.pathname + '?room=' + s.code + EMU_Q);
    onState(prev, s);
  });

  // ------------------------------------------------------------ screens
  function show(name) {
    $$('.screen').forEach((el) => el.classList.toggle('active', el.id === 'screen-' + name));
    if (name === 'home') {
      ['#roleOverlay', '#checkOverlay', '#endOverlay'].forEach((o) => ($(o).hidden = true));
      if (location.search !== (EMU_Q ? '?emu=1' : '')) history.replaceState(null, '', location.pathname + (EMU_Q ? '?emu=1' : ''));
      renderProfile();
    }
    window.scrollTo({ top: 0 });
  }

  function onState(prev, s) {
    if (s.phase === 'lobby') {
      show('lobby');
      renderLobby(s);
      $('#endOverlay').hidden = true;
      return;
    }
    if (!$('#screen-game').classList.contains('active')) show('game');
    const pkey = s.code + ':' + s.day + ':' + s.phase;
    if (pkey !== selKey) { sel = {}; selKey = pkey; }
    if (s.phase === 'reveal') {
      gameKey = s.code + ':' + s.players.map((p) => p.id).join(',') + ':' + Math.floor(s.endsAt / 10000);
      if (lastRevealKey !== gameKey) { lastRevealKey = gameKey; store.set('revealKey', gameKey); openRole(true); }
    }
    if (s.phase === 'ended') onEnded(s);
    else $('#endOverlay').hidden = true;
    renderGame(s);
  }

  // ------------------------------------------------------------ home
  function renderRooms() {
    const list = roomsCache.filter((r) => roomFilter === 'all' || r.mode === roomFilter);
    $('#roomList').innerHTML = list.length
      ? list.map((r) => `<li data-code="${esc(r.code)}">
          ${avatar(r.name, 'sm')}
          <span class="grow">${esc(r.name)}</span>
          ${r.mode === 'fast' ? '<span class="tag fast">Tezkor</span>' : ''}
          <span class="cnt">${icon('i-users')}${r.count}/${r.max}</span>
          <span class="go">${icon('i-play')}</span></li>`).join('')
      : `<li class="empty"><span style="font-size:30px">🕵️</span>Hozircha ochiq xona yo'q.<br>O'zingiz yarating va do'stlaringizni chaqiring!</li>`;
  }

  function needName() {
    const name = $('#nameInput').value.trim();
    if (!name) { toast('Avval ismingizni kiriting'); $('#nameInput').focus(); return null; }
    store.set('name', name);
    renderProfile();
    return name;
  }

  async function join(code) {
    const name = needName();
    if (!name) return;
    code = String(code || '').toUpperCase().trim();
    if (code.length < 4) return toast('Xona kodini kiriting');
    return emit('join', { code, name, playerId });
  }

  $('#createBtn').onclick = async () => {
    const name = needName();
    if (!name) return;
    await emit('create', { name, playerId, isPublic: $('#publicCheck').checked });
  };
  $('#joinBtn').onclick = () => join($('#codeInput').value);
  $('#codeInput').addEventListener('keydown', (e) => e.key === 'Enter' && join($('#codeInput').value));
  $('#roomList').addEventListener('click', (e) => { const li = e.target.closest('li[data-code]'); if (li) join(li.dataset.code); });
  $('#roomTabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab'); if (!b) return;
    roomFilter = b.dataset.filter;
    $$('#roomTabs .tab').forEach((t) => t.classList.toggle('active', t === b));
    renderRooms();
  });

  // ------------------------------------------------------------ lobby
  const webLink = () => `${location.origin}${location.pathname}?room=${state.code}`;
  const roomLink = () => (tgBot && tgApp ? `https://t.me/${tgBot}/${tgApp}?startapp=${state.code}` : webLink());
  function renderLobby(s) {
    const isHost = s.hostId === playerId;
    $('#lobbyName').textContent = s.name;
    $('#lobbyCode').textContent = s.code;
    $('#lobbyMode').textContent = s.mode === 'fast' ? 'Tezkor' : 'Klassik';
    $('#lobbyCount').textContent = `${s.players.length}/${s.maxPlayers || 25}`;
    const plan = s.rolePlan || {};
    const order = ['don', 'mafia', 'maniac', 'doctor', 'commissar', 'civilian'];
    $('#rolePlan').innerHTML = `<small class="muted">${s.players.length < 4 ? '4 kishi uchun' : s.players.length + ' kishi uchun'} rollar (odam qo'shilgan sari avtomatik o'zgaradi):</small><div class="plan">` +
      order.filter((r) => plan[r]).map((r) => `<span class="plan-chip ${ROLE[r].cls}">${ROLE[r].emoji} ${ROLE[r].name}${plan[r] > 1 ? ' ×' + plan[r] : ''}</span>`).join('') + '</div>';
    $('#hostTools').hidden = !isHost;
    $('#waitHint').hidden = isHost;
    $$('#modeTabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === s.mode));
    const enough = s.players.length >= 4;
    $('#startBtn').disabled = !enough;
    $('#startHint').textContent = enough ? `${s.players.length} o'yinchi bilan boshlash mumkin` : `Kamida 4 o'yinchi kerak (yana ${4 - s.players.length})`;
    $('#lobbyPlayers').innerHTML = s.players.map((p) => `<li class="${p.connected ? '' : 'offline'}">
      ${avatar(p.name, 'sm')}
      <span class="grow">${esc(p.name)} ${p.id === playerId ? '<span class="muted">(siz)</span>' : ''} ${p.bot ? '<span class="tag">bot</span>' : ''}</span>
      ${p.id === s.hostId ? '<span class="crown">👑 Egasi</span>' : ''}
      ${isHost && p.id !== playerId ? `<button class="kick" data-kick="${esc(p.id)}" title="Chiqarish">${icon('i-x')}</button>` : ''}
    </li>`).join('');
    renderChat($('#lobbyChat'), s.chat);
  }
  $('#lobbyPlayers').addEventListener('click', (e) => { const b = e.target.closest('[data-kick]'); if (b) emit('kick', { id: b.dataset.kick }); });
  $('#modeTabs').addEventListener('click', (e) => { const b = e.target.closest('.tab'); if (b) emit('settings', { mode: b.dataset.mode }); });
  $('#addBotBtn').onclick = () => emit('addBot');
  $('#startBtn').onclick = () => emit('start');
  $('#copyLinkBtn').onclick = async () => {
    try { await navigator.clipboard.writeText(roomLink()); toast('Havola nusxalandi!'); }
    catch { prompt('Havolani nusxalang:', roomLink()); }
  };
  $('#shareBtn').onclick = async () => {
    const data = { title: 'MafiyaOnline', text: `Mafiya o'yiniga qo'shiling! Kod: ${state.code}`, url: roomLink() };
    if (inTg) { tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(data.url)}&text=${encodeURIComponent(data.text)}`); return; }
    if (navigator.share) { try { await navigator.share(data); } catch {} }
    else $('#copyLinkBtn').click();
  };

  // ------------------------------------------------------------ chat
  function renderChat(el, msgs) {
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    el.innerHTML = (msgs || []).map((m) => m.sys
      ? `<div class="msg sys">${esc(m.text)}</div>`
      : `<div class="msg ${m.id === playerId ? 'mine' : ''}"><b>${esc(m.from)}</b>${esc(m.text)}</div>`).join('');
    if (atBottom || !renderChat.init) el.scrollTop = el.scrollHeight;
    renderChat.init = true;
  }
  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('.chat-form'); if (!f) return;
    e.preventDefault();
    const inp = f.querySelector('input');
    const text = inp.value.trim();
    if (!text) return;
    const channel = f.id === 'gameChatForm' ? chatChannel : 'public';
    const res = await emit('chat', { text, channel });
    if (res.ok) inp.value = '';
  });
  $('#chatTabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab'); if (!b) return;
    chatChannel = b.dataset.chan;
    if (state) renderGameChat(state);
  });
  function renderGameChat(s) {
    const me = s.me;
    const canMafia = me && (me.role === 'mafia' || me.role === 'don');
    const canGhost = me && (s.phase === 'ended' || (!me.alive && s.phase !== 'lobby'));
    $('#chatTabs .mafia-tab').hidden = !canMafia;
    $('#chatTabs .ghost-tab').hidden = !canGhost;
    if (chatChannel === 'mafia' && !canMafia) chatChannel = 'public';
    if (chatChannel === 'ghost' && !canGhost) chatChannel = 'public';
    if (me && !me.alive && s.phase !== 'ended' && !ghostAutoSwitched) { ghostAutoSwitched = true; chatChannel = 'ghost'; }
    if (me && me.alive) ghostAutoSwitched = false;
    $$('#chatTabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.chan === chatChannel));
    const card = $('.game-chat');
    card.classList.toggle('mafia-mode', chatChannel === 'mafia');
    card.classList.toggle('ghost-mode', chatChannel === 'ghost');
    renderChat($('#gameChat'), chatChannel === 'mafia' ? me.mafiaChat : chatChannel === 'ghost' ? me.ghostChat : s.chat);
    const form = $('#gameChatForm');
    const input = form.querySelector('input');
    let disabled = false; let ph = 'Xabar yozing...';
    if (chatChannel === 'ghost') { disabled = s.phase === 'ended'; ph = s.phase === 'ended' ? "O'yin tugadi" : "Faqat o'yindan chiqqanlar ko'radi 👻"; }
    else if (me && !me.alive && s.phase !== 'ended') { disabled = true; ph = "Siz o'yindan chiqdingiz. Arvohlar chatida yozing 👻"; }
    else if (chatChannel === 'public' && (s.phase === 'night' || s.phase === 'reveal')) { disabled = true; ph = 'Tunda umumiy chat yopiq 🌙'; }
    else if (chatChannel === 'mafia') ph = 'Faqat mafiya ko\'radi...';
    form.classList.toggle('disabled', disabled);
    input.placeholder = ph;
  }

  // ------------------------------------------------------------ game
  function renderGame(s) {
    const me = s.me || {};
    const ph = PHASE[s.phase] || PHASE.night;
    document.body.classList.toggle('is-day', ['morning', 'day', 'voting', 'verdict'].includes(s.phase));
    $('#phaseTitle').textContent = s.phase === 'night' ? `${s.day}-tun: Maxfiy harakatlar` : s.phase === 'day' ? `${s.day}-kun: Muhokama` : ph.t;
    $('#phaseIcon').innerHTML = `<use href="#${ph.ic}"/>`;
    $('#phaseSub').textContent = ph.sub;
    $('#dayLabel').textContent = s.phase === 'night' || s.phase === 'reveal' ? `${Math.max(1, s.day)}-tun` : `${s.day}-kun`;
    $$('#stepper .step').forEach((el) => el.classList.toggle('active', el.dataset.step === STEP_OF[s.phase]));

    const r = ROLE[me.role];
    $('#myRoleMini').innerHTML = r
      ? `<div class="r-ic">${r.emoji}</div><div><small>Sizning rolingiz</small><b>${r.name}</b>${me.alive ? '' : ' <small class="red">(chiqdingiz)</small>'}</div>`
      : '<div><small>Kuzatuvchi</small></div>';

    const a = s.announcement;
    const ann = $('#announce');
    if (a && ['morning', 'verdict', 'day'].includes(s.phase)) {
      ann.hidden = false;
      ann.className = 'announce ' + a.type;
      ann.textContent = (a.type === 'killed' ? '🩸 ' : a.type === 'voted' ? '⚖️ ' : '🌅 ') + a.text;
    } else ann.hidden = true;

    renderTable(s);
    renderAction(s);
    renderGameChat(s);

    const checks = me.checks || [];
    $('#checksCard').hidden = !checks.length;
    $('#checksList').innerHTML = checks.map((c) => {
      const bad = c.don ? c.commissar : c.mafia;
      const label = c.don ? (c.commissar ? 'Komissar!' : 'Komissar emas') : (c.mafia ? 'Mafiya' : 'Tinch aholi');
      return `<li>${avatar(c.name, 'sm')}<span>${c.night}-tun · ${esc(c.name)} — <span class="${bad ? 'bad' : 'good'}">${label}</span></span></li>`;
    }).join('');
    tick();
  }

  function seatPositions(n, mobile) {
    const rx = mobile ? 40 : 41;
    const ry = mobile ? 41 : 40;
    return Array.from({ length: n }, (_, i) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      return { x: 50 + rx * Math.cos(ang), y: 50 + ry * Math.sin(ang) };
    });
  }

  function currentPickKind(s) {
    const me = s.me || {};
    if (!me.alive) return null;
    if (s.phase === 'night') {
      if (me.role === 'mafia' || me.role === 'don') return 'kill';
      if (me.role === 'doctor') return 'heal';
      if (me.role === 'commissar') return me.nightAction ? null : 'check';
      if (me.role === 'maniac') return 'mkill';
    }
    if (s.phase === 'voting') return 'vote';
    return null;
  }

  function renderTable(s) {
    const table = $('#table');
    table.querySelectorAll('.seat').forEach((el) => el.remove());
    const mobile = window.innerWidth < 640;
    const n = s.players.length;
    const gridMode = n > 16 || (n > 12 && window.innerWidth < 900);
    table.classList.toggle('grid', gridMode);
    const pos = seatPositions(n, mobile);
    const kind = currentPickKind(s);
    const tally = (s.phase === 'verdict' && s.me && s.me.voteTally) || {};
    const myMafia = s.me && (s.me.role === 'mafia' || s.me.role === 'don');
    const mafiaVotes = (s.me && s.me.mafiaVotes) || {};
    const mafiaTargets = {};
    Object.entries(mafiaVotes).forEach(([mid, t]) => { if (t) (mafiaTargets[t] = mafiaTargets[t] || []).push(mid); });
    s.players.forEach((p, i) => {
      const b = document.createElement('button');
      const pickable = kind && p.alive && canPick(s, kind, p);
      b.className = `seat ${p.alive ? '' : 'dead'} ${p.connected ? '' : 'offline'} ${p.id === playerId ? 'me' : ''} ${pickable ? 'pickable' : ''} ${sel[kind] === p.id ? 'picked' : ''}`;
      if (!gridMode) { b.style.left = pos[i].x + '%'; b.style.top = pos[i].y + '%'; }
      const role = p.role ? ROLE[p.role] : null;
      b.innerHTML = `<div class="avatar" style="background:${colorOf(p.name)}">${esc(initials(p.name))}
          <span class="num">${p.seat}</span>
          ${tally[p.id] ? `<span class="votes">${tally[p.id]}</span>` : ''}
          ${p.voted || p.ready ? `<span class="vchk">${icon('i-check')}</span>` : ''}
          ${myMafia && mafiaTargets[p.id] ? '<span class="mafmark">🎯</span>' : ''}
        </div>
        <span class="nm">${esc(p.name)}</span>
        ${role && (p.id !== playerId || !p.alive) ? `<span class="rl">${role.name}</span>` : ''}`;
      if (pickable) b.onclick = () => { sel[kind] = p.id; renderTable(s); renderAction(s); };
      else b.tabIndex = -1;
      table.appendChild(b);
    });
  }

  function canPick(s, kind, p) {
    const me = s.me;
    if (kind === 'kill') return !(p.role === 'mafia' || p.role === 'don');
    if (kind === 'doncheck') return p.id !== playerId && !(p.role === 'mafia' || p.role === 'don');
    if (kind === 'heal') return p.id !== me.lastHealed && (p.id !== playerId || !me.selfHealUsed);
    if (kind === 'check') return p.id !== playerId && !(me.checks || []).some((c) => c.id === p.id);
    if (kind === 'vote') return p.id !== playerId;
    if (kind === 'mkill') return p.id !== playerId;
    return false;
  }

  function pickGrid(s, kind, extra = {}) {
    const list = s.players.filter((p) => p.alive);
    return `<div class="pick-grid">${list.map((p) => {
      const ok = canPick(s, kind, p);
      return `<button class="pick ${sel[kind] === p.id ? 'sel' : ''}" data-kind="${kind}" data-id="${esc(p.id)}" ${ok ? '' : 'disabled'}>
        ${avatar(p.name)}<span>${esc(p.name)}</span>${extra[p.id] ? `<span class="mv">${extra[p.id]}</span>` : ''}<span class="radio"></span></button>`;
    }).join('')}</div>`;
  }

  function roleHead(role, title, sub) {
    const r = ROLE[role];
    const c = r.cls === 'mafia' || r.cls === 'maniac' ? 'r-mafia' : 'r-' + r.cls;
    return `<div class="role-head"><div class="r-ic ${c}">${icon(r.icon)}</div><div><h2 class="${r.cls}">${title}</h2><p class="sub">${sub}</p></div></div>`;
  }

  const doneNote = (t) => `<div class="done-note">${icon('i-check')}<span>${t}</span></div>`;

  function renderAction(s) {
    const me = s.me || {};
    const el = $('#actionCard');
    const nameOf = (id) => (s.players.find((p) => p.id === id) || {}).name || '';
    let h = '';
    if (!s.me) h = `<div class="sleep"><span class="big-ic">👀</span>Siz kuzatuvchisiz.</div>`;
    else if (!me.alive && s.phase !== 'ended') h = `<div class="sleep"><span class="big-ic">👻</span><b>Siz o'yindan chiqdingiz.</b><br>O'yinni kuzatishingiz mumkin. Tiriklar bilan gaplasha olmaysiz, lekin <b>Arvohlar chati</b>da boshqa chiqqanlar bilan suhbatlashishingiz mumkin.</div>`;
    else if (s.phase === 'reveal') h = `<div class="sleep"><span class="big-ic">🎭</span>Rollar tarqatildi. Tez orada birinchi tun boshlanadi...<br><br><button class="btn outline" data-open-role>${icon('i-eye')}Rolni ko'rish</button></div>`;
    else if (s.phase === 'night') {
      h = `<h3 class="row gap">${icon('i-lock', 'red')} Maxfiy harakatlar <small class="muted">(rolga qarab ko'rinadi)</small></h3>`;
      if (me.role === 'mafia' || me.role === 'don') {
        const mv = {};
        Object.entries(me.mafiaVotes || {}).forEach(([mid, t]) => { if (t) mv[t] = (mv[t] ? mv[t] + ', ' : '') + nameOf(mid); });
        const mine = (me.mafiaVotes || {})[playerId];
        h += roleHead(me.role, me.role === 'don' ? 'Don uchun' : 'Mafiya uchun', "Jamoangiz bilan bu kecha yo'q qilinadigan o'yinchini tanlang." + (me.role === 'don' ? ' Yakuniy qaror sizniki.' : ' Don tanlovi ustun turadi.'));
        h += pickGrid(s, 'kill', mv);
        h += `<button class="btn outline big" data-act="kill" ${sel.kill ? '' : 'disabled'}>${icon('i-target')}Tanlash</button>`;
        if (mine) h += doneNote(`Tanlovingiz: <b>${esc(nameOf(mine))}</b>. O'zgartirishingiz mumkin.`);
        if (me.role === 'don') {
          h += `<div class="subhead">${icon('i-search')} Komissarni qidirish</div>`;
          if (me.donCheck) h += doneNote(`<b>${esc(nameOf(me.donCheck))}</b> tekshirilmoqda. Natija tong otganda chiqadi.`);
          else {
            h += pickGrid(s, 'doncheck');
            h += `<button class="btn blue big" data-act="doncheck" ${sel.doncheck ? '' : 'disabled'}>${icon('i-search')}Tekshirish</button>`;
          }
        }
      } else if (me.role === 'doctor') {
        h += roleHead('doctor', 'Doktor uchun', "Bu kecha himoya qilmoqchi bo'lgan o'yinchini tanlang.");
        h += pickGrid(s, 'heal');
        h += `<button class="btn green big" data-act="heal" ${sel.heal ? '' : 'disabled'}>${icon('i-shield')}Himoya qilish</button>`;
        if (me.nightAction) h += doneNote(`Himoyangiz ostida: <b>${esc(nameOf(me.nightAction))}</b>`);
      } else if (me.role === 'maniac') {
        h += roleHead('maniac', 'Manyak uchun', "Bu kecha o'ldirmoqchi bo'lgan o'yinchini tanlang. Siz hech kimga bog'liq emassiz.");
        h += pickGrid(s, 'mkill');
        h += `<button class="btn outline big" data-act="mkill" ${sel.mkill ? '' : 'disabled'}>${icon('i-target')}Tanlash</button>`;
        if (me.nightAction) h += doneNote(`Tanlovingiz: <b>${esc(nameOf(me.nightAction))}</b>. O'zgartirishingiz mumkin.`);
      } else if (me.role === 'commissar') {
        h += roleHead('commissar', 'Komissar uchun', "Tekshirmoqchi bo'lgan o'yinchini tanlang.");
        if (me.nightAction) h += doneNote(`<b>${esc(nameOf(me.nightAction))}</b> tekshirilmoqda. Natija tong otganda chiqadi.`);
        else {
          h += pickGrid(s, 'check');
          h += `<button class="btn blue big" data-act="check" ${sel.check ? '' : 'disabled'}>${icon('i-search')}Tekshirish</button>`;
        }
      } else {
        h += `<div class="sleep"><span class="big-ic">😴</span><b>Shahar uxlamoqda...</b><br>Siz tinch aholisiz. Tong otishini kuting.</div>`;
      }
    } else if (s.phase === 'morning') {
      h = `<div class="sleep"><span class="big-ic">🌅</span>${esc(s.announcement ? s.announcement.text : '')}<br><br>Tez orada muhokama boshlanadi.</div>`;
    } else if (s.phase === 'day') {
      const meReady = (s.players.find((p) => p.id === playerId) || {}).ready;
      const readyN = s.players.filter((p) => p.alive && p.ready).length;
      const aliveN = s.players.filter((p) => p.alive).length;
      h = `<h2>${icon('i-chat')} Muhokama</h2><p class="sub">Chatda yoki ovozli suhbatda kim mafiya ekanini muhokama qiling. Hamma tayyor bo'lsa ovoz berish erta boshlanadi.</p>
        <button class="btn outline big" data-act="ready" ${meReady ? 'disabled' : ''}>${icon('i-check')}${meReady ? 'Tayyorsiz' : 'Ovoz berishga tayyorman'}</button>
        <p class="muted center small">${readyN}/${aliveN} tayyor</p>`;
    } else if (s.phase === 'voting') {
      const votedN = s.players.filter((p) => p.alive && p.voted).length;
      const aliveN = s.players.filter((p) => p.alive).length;
      h = `<h2>${icon('i-vote')} Ovoz berish</h2><p class="sub">Kim mafiya deb o'ylaysiz? Bitta o'yinchini tanlang.</p>`;
      h += pickGrid(s, 'vote');
      h += `<div class="row gap"><button class="btn ghost" data-act="skip">O'tkazish</button><button class="btn primary grow" data-act="vote" ${sel.vote ? '' : 'disabled'}>${icon('i-vote')}Ovoz berish</button></div>`;
      if (me.vote) h += doneNote(me.vote === 'skip' ? "Siz ovoz berishni o'tkazdingiz." : `Ovozingiz: <b>${esc(nameOf(me.vote))}</b>. O'zgartirishingiz mumkin.`);
      h += `<p class="muted center small">${votedN}/${aliveN} ovoz berdi</p>`;
    } else if (s.phase === 'verdict') {
      const t = me.voteTally || {};
      const rows = Object.entries(t).filter(([k, v]) => k !== 'skip' && v).sort((a, b) => b[1] - a[1]);
      h = `<h2>${icon('i-flag')} Ovoz natijalari</h2><p class="sub">${esc(s.announcement ? s.announcement.text : '')}</p>
        <ul class="checks">${rows.map(([id, v]) => `<li>${avatar(nameOf(id), 'sm')}${esc(nameOf(id))} — ${v} ovoz</li>`).join('')}${t.skip ? `<li>O'tkazildi — ${t.skip}</li>` : ''}</ul>`;
    } else if (s.phase === 'ended') {
      h = `<div class="sleep"><span class="big-ic">🏆</span>${s.winner === 'town' ? "Tinch aholi g'alaba qozondi!" : s.winner === 'maniac' ? "Manyak g'alaba qozondi!" : "Mafiya g'alaba qozondi!"}<br><br><button class="btn primary" data-open-end>Natijalarni ko'rish</button></div>`;
    }
    el.innerHTML = h;
  }

  $('#actionCard').addEventListener('click', async (e) => {
    const p = e.target.closest('.pick');
    if (p && !p.disabled) { sel[p.dataset.kind] = p.dataset.id; renderTable(state); renderAction(state); return; }
    if (e.target.closest('[data-open-role]')) return openRole(false);
    if (e.target.closest('[data-open-end]')) { $('#endOverlay').hidden = false; return; }
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    if (act === 'ready') return emit('ready');
    if (act === 'vote') return emit('vote', { target: sel.vote });
    if (act === 'skip') { sel.vote = null; return emit('vote', { target: 'skip' }); }
    const res = await emit('night', { kind: act, target: sel[act] });
    if (res.ok) {
      toast(act === 'kill' || act === 'mkill' ? 'Tanlov qabul qilindi 🎯' : act === 'heal' ? 'Himoya qilindi 🛡️' : 'Tekshirilmoqda 🔍');
    }
  });
  $('#myRoleMini').onclick = () => state && state.me && openRole(false);

  // ------------------------------------------------------------ timer
  function tick() {
    if (!state || !state.endsAt) { $('#phaseTimer').textContent = ''; return; }
    const left = Math.max(0, Math.ceil((state.endsAt - (Date.now() + clockOffset)) / 1000));
    const mm = String(Math.floor(left / 60)).padStart(2, '0');
    const ss = String(left % 60).padStart(2, '0');
    $('#phaseTimer').textContent = `${mm}:${ss}`;
    $('#phaseTimer').classList.toggle('low', left <= 5 && left > 0);
  }
  setInterval(tick, 250);

  // ------------------------------------------------------------ role reveal overlay
  let roleTimer = null;
  function openRole(auto) {
    const me = state && state.me;
    if (!me || !me.role) return;
    const r = ROLE[me.role];
    $('#roleName').textContent = r.name;
    $('#roleDesc').textContent = r.desc;
    $('#roleArt').className = 'role-art ' + r.cls;
    const mates = (me.role === 'mafia' || me.role === 'don')
      ? state.players.filter((p) => p.id !== playerId && (p.role === 'mafia' || p.role === 'don')).map((p) => `${p.name} (${ROLE[p.role].name})`)
      : [];
    $('#roleTeam').textContent = mates.length ? 'Jamoangiz: ' + mates.join(', ') : '';
    $('#roleFlip').classList.remove('flipped');
    $('#roleAuto').innerHTML = '';
    $('#roleBar').style.width = '100%';
    $('#roleOverlay').hidden = false;
    clearInterval(roleTimer);
    haptic('warning');
  }
  function closeRole() { clearInterval(roleTimer); $('#roleOverlay').hidden = true; }
  $('#revealBtn').onclick = () => {
    $('#roleFlip').classList.add('flipped');
    let left = 5;
    const upd = () => {
      $('#roleAuto').innerHTML = `${icon('i-info', 'ic')} ${left} soniyadan so'ng avtomatik yopiladi`;
      $('#roleBar').style.width = (left / 5) * 100 + '%';
    };
    upd();
    clearInterval(roleTimer);
    roleTimer = setInterval(() => { left--; upd(); if (left <= 0) closeRole(); }, 1000);
  };
  $('#hideRoleBtn').onclick = closeRole;

  // ------------------------------------------------------------ check overlay
  function showCheck(r) {
    $('#checkTitle').textContent = r.don ? 'Don tekshiruvi' : 'Komissar natijasi';
    const a = $('#checkAvatar');
    a.textContent = initials(r.name);
    a.style.background = colorOf(r.name);
    const bad = r.don ? r.commissar : r.mafia;
    const label = r.don ? (r.commissar ? `${r.name} — Komissar!` : `${r.name} — Komissar emas`) : (r.mafia ? `${r.name} — Mafiya!` : `${r.name} — Tinch aholi`);
    $('#checkResult').className = 'check-result ' + (bad ? 'bad' : 'good');
    $('#checkResult').innerHTML = `<span class="dot">${icon(bad ? 'i-x' : 'i-check')}</span>${esc(label)}`;
    $('#checkOverlay').hidden = false;
    haptic('success');
  }
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-close]');
    if (c) $('#' + c.dataset.close).hidden = true;
  });

  // ------------------------------------------------------------ end
  function onEnded(s) {
    const me = s.me || {};
    const myTeam = me.role === 'mafia' || me.role === 'don' ? 'mafia' : me.role === 'maniac' ? 'maniac' : 'town';
    const won = me.role && myTeam === s.winner;
    $('#endTitle').textContent = s.winner === 'town' ? "Tinch aholi g'alaba qozondi!" : s.winner === 'maniac' ? "Manyak g'alaba qozondi!" : "Mafiya g'alaba qozondi!";
    $('#endMine').textContent = me.role ? (won ? "🎉 Siz yutdingiz! +50 XP" : "Bu safar yutqazdingiz. +15 XP") : '';
    $('#endRoles').innerHTML = s.players.map((p) => {
      const r = ROLE[p.role] || ROLE.civilian;
      return `<li class="${p.alive ? '' : 'dead'}">${avatar(p.name)}<div><b>${esc(p.name)}</b><small class="${r.cls}">${r.emoji} ${r.name}${p.alive ? '' : ' · chiqdi'}</small></div></li>`;
    }).join('');
    const isHost = s.hostId === playerId;
    $('#againBtn').hidden = !isHost;
    $('#againHint').textContent = isHost ? '' : "Xona egasi yangi o'yinni boshlashini kuting.";
    const key = s.code + ':' + s.players.map((p) => p.id + p.role).join(',');
    if (key !== lastEndKey) {
      lastEndKey = key;
      store.set('endKey', key);
      $('#endOverlay').hidden = false;
      $('#roleOverlay').hidden = true;
      if (me.role) {
        const st = stats();
        st.games++;
        if (won) { st.wins++; st.xp += 50; if (myTeam === 'mafia') st.mafiaWins++; else st.townWins++; } else st.xp += 15;
        store.set('stats', st);
      }
    }
  }
  $('#againBtn').onclick = () => emit('toLobby');

  // ------------------------------------------------------------ nav
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]'); if (!a) return;
    e.preventDefault();
    const act = a.dataset.action;
    if (act === 'leave') {
      const inGame = state && !['lobby', 'ended'].includes(state.phase) && state.me && state.me.alive;
      const go = () => { socket.emit('leave'); store.set('room', null); state = null; $('#netBanner').hidden = true; show('home'); };
      if (inGame) askConfirm("O'yin davom etmoqda. Rostdan chiqmoqchimisiz?").then((ok) => ok && go());
      else go();
    } else if (act === 'home') {
      if (state) { const el = $('#screen-' + (state.phase === 'lobby' ? 'lobby' : 'game')); if (el.classList.contains('active')) return; }
      show('home');
    } else if (act === 'scroll') {
      if (!$('#screen-home').classList.contains('active')) { if (state) return toast("Avval xonadan chiqing"); show('home'); }
      document.getElementById(a.dataset.target).scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  window.addEventListener('resize', () => state && state.phase !== 'lobby' && renderTable(state));

  if (/[?&]emu=1/.test(location.search)) window.__mafiya = { net, get state() { return state; } };

  // ------------------------------------------------------------ nickname prompt (joining by link)
  function openNick(code) {
    $('#nickCode').textContent = code;
    $('#nickInput').value = store.get('name', '') || $('#nameInput').value || '';
    $('#nickOverlay').hidden = false;
    setTimeout(() => $('#nickInput').focus(), 100);
  }
  async function nickJoin() {
    const name = $('#nickInput').value.trim();
    if (!name) { toast('Nik kiriting'); return $('#nickInput').focus(); }
    if (!playerId) { toast('Ulanmoqda, biroz kuting...'); return; }
    $('#nameInput').value = name;
    $('#nickJoinBtn').disabled = true;
    const res = await join($('#nickCode').textContent);
    $('#nickJoinBtn').disabled = false;
    if (res && res.ok) $('#nickOverlay').hidden = true;
  }
  $('#nickJoinBtn').onclick = nickJoin;
  $('#nickInput').addEventListener('keydown', (e) => e.key === 'Enter' && nickJoin());
  $('#nickCancelBtn').onclick = () => { $('#nickOverlay').hidden = true; };

  // ------------------------------------------------------------ init
  $('#nameInput').value = store.get('name', '');
  renderProfile();
  const m = (tgStartCode && [null, tgStartCode]) || location.pathname.match(/^\/r\/([A-Za-z0-9]{4,6})/) || location.search.match(/[?&]room=([A-Za-z0-9]{4,6})/);
  if (m) {
    const code = m[1].toUpperCase();
    $('#codeInput').value = code;
    if (store.get('room', null) !== code) openNick(code);
  }
})();
