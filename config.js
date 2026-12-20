/**
 * machi-machi 設定ファイル
 * GAS を再デプロイしてURLが変わったら、ここだけ書き換えてください。
 * （ログイン画面の「⚙ 接続設定」から、この端末だけ一時的に別のURLへ切り替えることもできます）
 */
window.APP_CONFIG = {
  APP_NAME: 'machi-machi',
  APP_VERSION: '2.0.1',

  // デプロイ済み GAS ウェブアプリの URL（…/exec）
  GAS_URL: 'https://script.google.com/macros/s/AKfycbwwuTWJmr2pGDZiomThNFEXkMxTKMvvrXWfetFSJOfqdc77eD4SNZzlXFXm-ONhsu1eiA/exec',

  // Google Earth Studio で書き出した背景動画（mp4）。リポジトリに置くなら 'bg.mp4' など。空欄なら非表示
  BG_VIDEO_URL: '',

  // AI の初期設定（マイページで利用者ごとに変更可）
  DEFAULT_AI_MODE: 'helium',      // auto / helium / neon / carbon
  DEFAULT_THINKING: 'low',        // low / medium / high
  DEFAULT_TTS_VOICE: 'Kore'       // Gemini TTS の声
};
