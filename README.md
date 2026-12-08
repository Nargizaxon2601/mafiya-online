# 🎩 MafiyaOnline

Real vaqtli onlayn **Mafiya** o'yini. Har bir o'yinchi o'z telefonidan kiradi, boshlovchi avtomatik.
Serversiz ishlaydi: sayt **GitHub Pages**'da, real vaqt aloqasi bepul **Firebase**'da. Telegram ichida **Mini App** sifatida ham ochiladi.

## Imkoniyatlar
- Xona yaratish, kod yoki havola orqali qo'shilish
- Avtomatik boshlovchi: rollarni maxfiy tarqatadi, tun/kun bosqichlarini boshqaradi
- Rollar: **Mafiya, Don, Doktor, Komissar, Manyak, Tinch aholi** (4–25 o'yinchi, soniga qarab avtomatik taqsimlanadi)
- Maxfiy rol kartasi, tungi harakatlar va ovoz berish har kimning o'z telefonida
- Komissar va Don tekshiruv natijasi faqat o'ziga ko'rinadi
- Bosqich taymerlari (Klassik / Tezkor), hamma tayyor bo'lsa erta o'tadi
- Umumiy chat (kunduzi) va maxfiy mafiya chati
- O'yin oxirida barcha rollar ochiladi; sinash uchun botlar

## Qanday ishlaydi
Xonani yaratgan o'yinchining telefoni "boshlovchi" bo'ladi: rollarni u tarqatadi va o'yinni boshqaradi.
Har bir o'yinchi Firebase'dan faqat **o'zining** ko'rinishini oladi, boshqalarning rolini o'qiy olmaydi (`database.rules.json`).
Xona egasi sahifani yangilasa, o'yin saqlangan joyidan davom etadi. U xonadan chiqsa, boshqaruv keyingi o'yinchiga o'tadi.
**Muhim:** o'yin davomida xona egasi ilovani ochiq tutishi kerak.

## 1. Firebase sozlash (bepul Spark reja)
1. [console.firebase.google.com](https://console.firebase.google.com) → **Create a project** (Analytics shart emas).
2. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable**.
3. **Build → Realtime Database → Create database** → joylashuv: *europe-west1* → **Start in locked mode**.
4. **Realtime Database → Rules** bo'limiga `database.rules.json` ichidagini to'liq ko'chirib, **Publish** bosing.
5. **Project settings (⚙️) → General → Your apps → Web (</>)** → ilova nomi → **Register app**. Chiqqan `firebaseConfig` qiymatlarini `public/config.js` ga ko'chiring (`databaseURL` ham bo'lishi shart).

## 2. GitHub Pages
**Settings → Pages → Source: Deploy from a branch → main / (root)**. Har `main`ga push'dan so'ng sayt avtomatik yangilanadi:
`https://<username>.github.io/mafiya-online/` (ildizdagi `index.html` o'yinga, ya'ni `public/` ga yo'naltiradi).

## 3. Telegram Mini App (bot server kerak emas)
1. [@BotFather](https://t.me/BotFather) → `/newbot` → nom va username.
2. `/newapp` → botni tanlang → nom, tavsif, rasm (640×360) → **Web App URL**: Pages manzili → qisqa nom (masalan `play`).
3. (Ixtiyoriy) `/mybots` → bot → **Bot Settings → Menu Button** → Pages manzili, tugma matni: `O'ynash`.
4. `public/config.js` dagi `telegram.bot` va `telegram.app` ni to'ldiring. Shunda "Ulashish" tugmasi `https://t.me/<bot>/<app>?startapp=KOD` havolasini yuboradi va do'stingiz to'g'ri xonaga tushadi.

## Lokal ishga tushirish
```bash
npm install
npm run dev            # http://localhost:8080
```
Firebase emulyatori bilan: `npx firebase emulators:start --only database,auth --project demo-mafiya` va `http://localhost:8080/?emu=1`.

`public/vendor/firebase.js` — Firebase SDK to'plami (`npm run build:firebase`).
