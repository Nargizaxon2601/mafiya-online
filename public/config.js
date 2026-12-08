// MafiyaOnline sozlamalari.
// 1) Firebase konsolida web ilova qo'shing va u bergan firebaseConfig qiymatlarini shu yerga ko'chiring.
// 2) Telegram Mini App: BotFather'da /newapp orqali yaratgan bot username va ilova qisqa nomini yozing.
window.MAFIYA_CONFIG = {
  firebase: {
    apiKey: "",
    authDomain: "",
    databaseURL: "",
    projectId: "",
    appId: ""
  },
  telegram: {
    bot: "",   // masalan: "MafiyaOnlineUzBot"
    app: ""    // masalan: "play"  ->  https://t.me/MafiyaOnlineUzBot/play
  }
};
