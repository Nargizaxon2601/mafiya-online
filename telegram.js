'use strict';
// Minimal Telegram bot: gives players a button that opens the game as a Mini App.
// Env: BOT_TOKEN (from @BotFather), PUBLIC_URL (optional; Render sets RENDER_EXTERNAL_URL automatically).
const crypto = require('crypto');

const ROOM_RE = /^[A-Z0-9]{4,6}$/;

function setupTelegram(app, { roomExists } = {}) {
  const token = process.env.BOT_TOKEN;
  const publicUrl = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
  const info = { enabled: false, username: null };

  app.get('/config.js', (_req, res) => {
    res.type('application/javascript').send(`window.MAFIYA_CONFIG=${JSON.stringify({ botUsername: info.username })};`);
  });

  if (!token) {
    console.log('Telegram: BOT_TOKEN yo\'q, bot o\'chirilgan (sayt odatdagidek ishlaydi).');
    return info;
  }

  const api = async (method, body) => {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const j = await r.json();
    if (!j.ok) throw new Error(`${method}: ${j.description}`);
    return j.result;
  };

  const gameUrl = (code) => `${publicUrl}${code ? '/r/' + code : '/'}`;

  async function handle(update) {
    const msg = update.message;
    if (!msg || !msg.text) return;
    const chat = msg.chat;
    const [cmdRaw, arg] = msg.text.trim().split(/\s+/);
    const cmd = cmdRaw.split('@')[0].toLowerCase();
    const isPrivate = chat.type === 'private';
    let code = String(arg || '').toUpperCase();
    if (!ROOM_RE.test(code)) code = '';

    if (cmd === '/start' || cmd === '/play' || cmd === '/oyna') {
      const exists = code && (!roomExists || roomExists(code));
      const text = code
        ? exists
          ? `🎩 <b>${code}</b> xonasiga taklif qilindingiz!\nPastdagi tugmani bosing va o'yinga kiring.`
          : `😕 <b>${code}</b> xonasi topilmadi yoki tugagan. Yangi o'yin oching.`
        : "🎩 <b>MafiyaOnline</b>ga xush kelibsiz!\n\nDo'stlaringiz bilan onlayn Mafiya o'ynang: har kim o'z telefonidan.\nPastdagi tugmani bosib xona yarating, so'ng taklif havolasini guruhga yuboring.";
      // web_app buttons work only in private chats; in groups send a deep link to the bot.
      const button = isPrivate
        ? { text: code && exists ? "▶️ Xonaga kirish" : "▶️ O'ynash", web_app: { url: gameUrl(exists ? code : '') } }
        : { text: "▶️ O'ynash", url: `https://t.me/${info.username}?start=${exists ? code : 'play'}` };
      await api('sendMessage', {
        chat_id: chat.id,
        text,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [[button]] },
      });
    } else if (cmd === '/qoidalar' || cmd === '/help') {
      await api('sendMessage', {
        chat_id: chat.id,
        parse_mode: 'HTML',
        text:
          "<b>Qoidalar</b>\n🔫 <b>Mafiya</b> tunda bir kishini yo'q qiladi.\n🎩 <b>Don</b> mafiya boshlig'i, Komissarni qidiradi.\n💉 <b>Doktor</b> bir kishini davolaydi.\n🔍 <b>Komissar</b> bir kishini tekshiradi.\n👤 <b>Tinch aholi</b> kunduzi mafiyani ovoz berib chiqaradi.\n\nTinch aholi barcha mafiyani topsa yutadi. Mafiya soni tinch aholiga tenglashsa mafiya yutadi.",
      });
    }
  }

  (async () => {
    try {
      const me = await api('getMe');
      info.username = me.username;
      info.enabled = true;
      console.log(`Telegram: @${me.username} ulandi.`);
      await api('setMyCommands', {
        commands: [
          { command: 'start', description: "O'yinni ochish" },
          { command: 'play', description: "O'ynash tugmasi" },
          { command: 'qoidalar', description: "O'yin qoidalari" },
        ],
      });
      if (publicUrl) {
        await api('setChatMenuButton', { menu_button: { type: 'web_app', text: "O'ynash", web_app: { url: gameUrl('') } } });
        const secret = crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
        app.post(`/tg/${secret}`, require('express').json(), (req, res) => {
          res.sendStatus(200);
          handle(req.body).catch((e) => console.error('Telegram:', e.message));
        });
        await api('setWebhook', { url: `${publicUrl}/tg/${secret}`, allowed_updates: ['message'] });
        console.log('Telegram: webhook o\'rnatildi.');
      } else {
        // Local development: long polling.
        await api('deleteWebhook');
        let offset = 0;
        for (;;) {
          try {
            const updates = await api('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] });
            for (const u of updates) {
              offset = u.update_id + 1;
              handle(u).catch((e) => console.error('Telegram:', e.message));
            }
          } catch (e) {
            console.error('Telegram polling:', e.message);
            await new Promise((r) => setTimeout(r, 5000));
          }
        }
      }
    } catch (e) {
      console.error('Telegram xatosi:', e.message);
    }
  })();

  return info;
}

module.exports = { setupTelegram };
