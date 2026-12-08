# 🎩 MafiyaOnline

Real vaqtli onlayn **Mafiya** o'yini. Har bir o'yinchi o'z telefonidan kiradi, boshlovchi avtomatik.

## Imkoniyatlar
- Xona yaratish, kod yoki havola orqali qo'shilish (`/r/KOD`)
- Avtomatik boshlovchi: rollarni maxfiy tarqatadi, tun/kun bosqichlarini boshqaradi
- Rollar: **Mafiya, Don, Doktor, Komissar, Tinch aholi** (4–12 o'yinchi)
- Har bir telefonda maxfiy rol kartasi, tungi harakatlar va ovoz berish
- Komissar va Don tekshiruv natijasi faqat o'ziga ko'rinadi
- Bosqich taymerlari (Klassik / Tezkor rejim), hamma tayyor bo'lsa erta o'tadi
- Umumiy chat (kunduzi) va maxfiy mafiya chati
- O'yin oxirida barcha rollar ochiladi
- Sinab ko'rish uchun botlar qo'shish
- Profil statistikasi (brauzerda saqlanadi)

## Rollar taqsimoti
| O'yinchilar | Mafiya jamoasi | Doktor | Komissar |
|---|---|---|---|
| 4–5 | 1 Mafiya | 1 | 1 |
| 6–8 | Don + 1 Mafiya | 1 | 1 |
| 9–12 | Don + 2 Mafiya | 1 | 1 |

## Lokal ishga tushirish
```bash
npm install
npm start
# http://localhost:3000
```

## Internetga joylash (Render, bepul)
1. [render.com](https://render.com) ga GitHub orqali kiring.
2. **New → Blueprint** ni tanlang va shu `mafiya-online` repozitoriyasini ulang.
3. `render.yaml` avtomatik o'qiladi, **Apply** ni bosing.
4. Bir necha daqiqadan so'ng `https://mafiya-online-xxxx.onrender.com` havolasi tayyor bo'ladi.

> Bepul rejada server 15 daqiqa ishlatilmasa uxlaydi; birinchi ochilishda ~30 soniya kutish mumkin.

## Telegram Mini App
O'yin Telegram ichida ham ochiladi (oddiy brauzerda ham ishlashda davom etadi).

1. Telegram'da [@BotFather](https://t.me/BotFather) ga `/newbot` yozing, botga nom va username bering. U bergan **token**ni saqlang.
2. Render'da xizmatning **Environment** bo'limiga `BOT_TOKEN` = token qo'shing va saqlang (xizmat qayta ishga tushadi).
3. Tamom: server o'zi webhook, menyu tugmasi ("O'ynash") va buyruqlarni sozlaydi.

Ishlashi:
- Botga `/start` yozilsa, o'yinni ochadigan tugma keladi. Pastki menyuda ham "O'ynash" tugmasi bor.
- O'yinchi ismi Telegram profilidan olinadi.
- Xonadagi **Ulashish** tugmasi `https://t.me/<bot>?start=KOD` taklif havolasini Telegram chatlariga yuboradi. Do'st uni bossa, bot to'g'ridan-to'g'ri shu xonaga kirish tugmasini beradi.
- Guruhda `/play` yozilsa, bot o'ynash tugmasini yuboradi.

`PUBLIC_URL` ixtiyoriy: Render'da manzil avtomatik aniqlanadi (`RENDER_EXTERNAL_URL`). Lokal ishga tushirishda bot long polling bilan ishlaydi.

## Texnologiyalar
Node.js, Express, Socket.io, oddiy HTML/CSS/JS (freymvorksiz).
