/**
 * machi-machi（マチマチ）週末・休日遊びプラン — GAS バックエンド
 * Version: 2.0.1
 *
 * 構成: GitHub Pages（フロント） + GAS（このファイル） + スプレッドシート + Google Drive
 *       + Gemini API（テキスト/画像解析/TTS）
 *
 * ■ 初回セットアップ
 *  1. データ用のスプレッドシートを作成し、URLの /d/【ここ】/edit の部分（ID）を控える
 *     Apps Script プロジェクト（単体でもスプレッドシート付属でも可）にこのコードを貼り付け
 *  2. 「プロジェクトの設定 > スクリプト プロパティ」に以下を設定
 *       SPREADSHEET_ID     … データ用スプレッドシートのID（必須）
 *       DRIVE_FOLDER_ID    … 画像保存先フォルダのID（任意・未設定なら setup で自動作成）
 *       GEMINI_API_KEY_1   … 第1優先のAPIキー（必須）
 *       GEMINI_API_KEY_2   … 第2優先（任意）
 *       GEMINI_API_KEY_3   … 第3優先（任意）
 *       PEPPER             … パスワードハッシュ用の任意の長い文字列（必須）
 *       ADMIN_EMAILS       … 管理者メール（カンマ区切り・任意）
 *       APP_URL            … https://kenken6291.github.io/machi-machi/
 *       GEMINI_MODEL_HELIUM / GEMINI_MODEL_NEON / GEMINI_MODEL_CARBON / GEMINI_TTS_MODEL（任意・モデル名の上書き）
 *  3. エディタで setup を1回実行（シートとDriveフォルダを作成・権限承認）
 *  4. 「デプロイ > 新しいデプロイ > ウェブアプリ」
 *       実行ユーザー: 自分 / アクセス: 全員
 *  5. 発行された URL をフロントの config.js の GAS_URL に貼る
 *  ※ コード変更後は「デプロイを管理 > 編集 > バージョン: 新バージョン」で再デプロイが必要
 */

const APP_VERSION = '2.0.1';
const APP_NAME = 'machi-machi';
const SESSION_DAYS = 30;
const MAX_LOGIN_FAIL = 5;
const LOCK_MINUTES = 15;

// ===== Gemini モデル（スクリプトプロパティで上書き可） =====
const DEFAULT_MODELS = {
  helium: 'gemini-flash-lite-latest', // 日々の暮らしをサポート
  neon: 'gemini-flash-latest',        // 詳細な分析
  carbon: 'gemini-pro-latest',        // コードと複雑な作業
  tts: 'gemini-2.5-flash-preview-tts'
};

// ===== シート定義 =====
const SHEETS = {
  Users: ['userId', 'memberNumber', 'email', 'nickname', 'snsLink', 'passwordHash', 'salt',
    'mustChangePassword', 'isAdmin', 'failedCount', 'lockedUntil', 'agreedAt', 'status', 'createdAt', 'updatedAt'],
  Sessions: ['token', 'userId', 'expiresAt', 'createdAt'],
  Events: ['eventId', 'organizerId', 'title', 'description', 'eventDate', 'startTime', 'location', 'budget',
    'capacity', 'deadline', 'visibility', 'allowedUserIds', 'imageFileId', 'videoUrl', 'lat', 'lng',
    'createdAt', 'updatedAt'],
  Participants: ['eventId', 'userId', 'partySize', 'joinedAt'],
  Matches: ['matchId', 'ownerId', 'memberIds', 'responses', 'plan', 'status', 'createdAt', 'updatedAt'],
  Contacts: ['contactId', 'ownerId', 'contactUserId', 'label', 'memo', 'createdAt']
};

// =====================================================================
// エントリポイント
// =====================================================================
function doGet(e) {
  return json_({ success: true, app: APP_NAME, version: APP_VERSION, time: new Date().toISOString() });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ success: false, error: 'リクエストの形式が正しくありません。' });
  }
  const action = req.action;
  const p = req.payload || {};
  try {
    const handler = ROUTES[action];
    if (!handler) return json_({ success: false, error: '不明な操作です: ' + action });
    let user = null;
    if (p.sessionToken) user = getUserBySession_(p.sessionToken);
    if (handler.auth && !user) {
      return json_({ success: false, error: 'ログインの有効期限が切れました。再度ログインしてください。', authError: true });
    }
    if (handler.auth && user && user.mustChangePassword === true && !handler.allowMustChange) {
      return json_({ success: false, error: 'パスワードを変更してください。', mustChangePassword: true });
    }
    const result = handler.fn(p, user);
    return json_(result);
  } catch (err) {
    console.error(action, err && err.stack ? err.stack : err);
    return json_({ success: false, error: 'サーバーエラー: ' + (err && err.message ? err.message : err) });
  }
}

const ROUTES = {
  ping: { fn: function () { return { success: true, version: APP_VERSION, models: getModelInfo_() }; } },
  // 認証
  register: { fn: register_ },
  login: { fn: login_ },
  logout: { fn: logout_ },
  requestPasswordReset: { fn: requestPasswordReset_ },
  changePassword: { fn: changePassword_, auth: true, allowMustChange: true },
  me: { fn: function (p, u) { return { success: true, user: publicUser_(u) }; }, auth: true, allowMustChange: true },
  changeNickname: { fn: changeNickname_, auth: true },
  changeSnsLink: { fn: changeSnsLink_, auth: true },
  // イベント
  listEvents: { fn: listEvents_ },
  getEvent: { fn: getEvent_ },
  createEvent: { fn: createEvent_, auth: true },
  updateEvent: { fn: updateEvent_, auth: true },
  deleteEvent: { fn: deleteEvent_, auth: true },
  setEventVisibility: { fn: setEventVisibility_, auth: true },
  listMyEvents: { fn: listMyEvents_, auth: true },
  getEventParticipants: { fn: getEventParticipants_ },
  joinEvent: { fn: joinEvent_, auth: true },
  leaveEvent: { fn: leaveEvent_, auth: true },
  getEventImage: { fn: getEventImage_ },
  analyzeEventImage: { fn: analyzeEventImage_, auth: true },
  uploadEventImage: { fn: uploadEventImage_, auth: true },
  geocode: { fn: geocode_, auth: true },
  // 公開相手（連絡先）
  listContacts: { fn: listContacts_, auth: true },
  addContact: { fn: addContact_, auth: true },
  updateContact: { fn: updateContact_, auth: true },
  removeContact: { fn: removeContact_, auth: true },
  // イベントマッチ
  findUsersByMemberNumbers: { fn: findUsersByMemberNumbers_, auth: true },
  generateDatePlan: { fn: generateDatePlan_, auth: true },
  createManualPlan: { fn: createManualPlan_, auth: true },
  updateManualPlan: { fn: updateManualPlan_, auth: true },
  listMyMatches: { fn: listMyMatches_, auth: true },
  respondToPlan: { fn: respondToPlan_, auth: true },
  deleteMatchPlan: { fn: deleteMatchPlan_, auth: true },
  // AI・音声
  tts: { fn: tts_ },
  aiNarration: { fn: aiNarration_, auth: true }
};

// =====================================================================
// セットアップ
// =====================================================================
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SPREADSHEET_ID')) {
    throw new Error('先にスクリプトプロパティ SPREADSHEET_ID を設定してから setup を実行してください。');
  }
  const ss = getSS_();
  Object.keys(SHEETS).forEach(function (name) { getSheet_(name); });
  const def = ss.getSheetByName('シート1') || ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
  getDriveFolder_();
  if (!props.getProperty('PEPPER')) props.setProperty('PEPPER', Utilities.getUuid() + Utilities.getUuid());
  Logger.log('セットアップ完了: ' + ss.getUrl());
}

// =====================================================================
// 認証
// =====================================================================
function register_(p) {
  const email = normEmail_(p.email);
  const nickname = String(p.nickname || '').trim();
  const snsLink = String(p.snsLink || '').trim();
  const agreed = p.agreements || {};
  const need = ['notice', 'disclaimer', 'selfResponsibility', 'partiesResolve'];
  for (let i = 0; i < need.length; i++) {
    if (agreed[need[i]] !== true) return { success: false, error: 'すべての同意項目にチェックしてください。' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { success: false, error: 'メールアドレスの形式が正しくありません。' };
  if (!nickname || nickname.length > 30) return { success: false, error: 'ニックネームは1〜30文字で入力してください。' };
  if (snsLink && !/^https?:\/\//i.test(snsLink)) return { success: false, error: 'SNSはURL（https://〜）で入力してください。' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const users = readAll_('Users');
    if (users.some(function (u) { return u.email === email; })) {
      return { success: false, error: 'このメールアドレスは既に登録されています。パスワードを忘れた場合は再発行してください。' };
    }
    const maxNo = users.reduce(function (m, u) {
      const n = parseInt(String(u.memberNumber || '').replace(/\D/g, ''), 10) || 0;
      return Math.max(m, n);
    }, 0);
    const memberNumber = 'MM-' + ('000000' + (maxNo + 1)).slice(-6);
    const tempPw = genTempPassword_();
    const salt = Utilities.getUuid();
    const adminEmails = (prop_('ADMIN_EMAILS') || '').split(',').map(normEmail_);
    const now = new Date().toISOString();
    const user = {
      userId: 'U' + Utilities.getUuid().replace(/-/g, '').slice(0, 16),
      memberNumber: memberNumber, email: email, nickname: nickname, snsLink: snsLink,
      passwordHash: hash_(tempPw, salt), salt: salt, mustChangePassword: true,
      isAdmin: adminEmails.indexOf(email) >= 0, failedCount: 0, lockedUntil: '',
      agreedAt: now, status: 'active', createdAt: now, updatedAt: now
    };
    sendMail_(email, '【machi-machi】仮パスワードのお知らせ',
      nickname + ' さん\n\nmachi-machi への会員登録ありがとうございます。\n\n' +
      '会員番号: ' + memberNumber + '\n仮パスワード: ' + tempPw + '\n\n' +
      '初回ログイン時に新しいパスワードへの変更が必要です。\n' + (prop_('APP_URL') || '') +
      '\n\n※このメールに心当たりがない場合は破棄してください。');
    appendObj_('Users', user);
    return { success: true, message: '仮パスワードをメールで送信しました。メールをご確認のうえログインしてください。' };
  } finally {
    lock.releaseLock();
  }
}

function login_(p) {
  const email = normEmail_(p.email);
  const password = String(p.password || '');
  const found = findRow_('Users', 'email', email);
  if (!found) return { success: false, error: 'メールアドレスまたはパスワードが違います。' };
  const u = found.obj;
  if (u.status === 'suspended') return { success: false, error: 'このアカウントは利用停止中です。' };
  if (u.lockedUntil && new Date(u.lockedUntil) > new Date()) {
    return { success: false, error: 'ログイン失敗が続いたため一時的にロックされています。' + LOCK_MINUTES + '分ほど待つか、パスワードを再発行してください。' };
  }
  if (hash_(password, u.salt) !== u.passwordHash) {
    const cnt = (parseInt(u.failedCount, 10) || 0) + 1;
    const upd = { failedCount: cnt };
    if (cnt >= MAX_LOGIN_FAIL) {
      upd.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString();
      upd.failedCount = 0;
    }
    updateRow_('Users', found.row, upd);
    return { success: false, error: 'メールアドレスまたはパスワードが違います。' + (cnt < MAX_LOGIN_FAIL ? '（残り' + (MAX_LOGIN_FAIL - cnt) + '回でロック）' : '') };
  }
  updateRow_('Users', found.row, { failedCount: 0, lockedUntil: '' });
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  appendObj_('Sessions', { token: token, userId: u.userId, expiresAt: expiresAt, createdAt: new Date().toISOString() });
  CacheService.getScriptCache().put('S_' + token, u.userId, 21600);
  return { success: true, sessionToken: token, user: publicUser_(u) };
}

function logout_(p) {
  if (!p.sessionToken) return { success: true };
  CacheService.getScriptCache().remove('S_' + p.sessionToken);
  const f = findRow_('Sessions', 'token', p.sessionToken);
  if (f) getSheet_('Sessions').deleteRow(f.row);
  return { success: true };
}

function requestPasswordReset_(p) {
  const email = normEmail_(p.email);
  const msg = '登録されているメールアドレスであれば、仮パスワードを送信しました。メールをご確認ください。';
  const found = findRow_('Users', 'email', email);
  if (!found) return { success: true, message: msg };
  const cache = CacheService.getScriptCache();
  if (cache.get('RESET_' + email)) return { success: true, message: '少し時間をおいてから再度お試しください（1分間隔）。' };
  cache.put('RESET_' + email, '1', 60);
  const tempPw = genTempPassword_();
  const salt = Utilities.getUuid();
  updateRow_('Users', found.row, {
    passwordHash: hash_(tempPw, salt), salt: salt, mustChangePassword: true,
    failedCount: 0, lockedUntil: '', updatedAt: new Date().toISOString()
  });
  sendMail_(email, '【machi-machi】仮パスワード再発行のお知らせ',
    found.obj.nickname + ' さん\n\n仮パスワードを再発行しました。\n\n仮パスワード: ' + tempPw +
    '\n\nログイン後、新しいパスワードへの変更が必要です。\n' + (prop_('APP_URL') || '') +
    '\n\n※お心当たりがない場合は、このメールを破棄してください（以前のパスワードは使えなくなっています）。');
  return { success: true, message: msg };
}

function changePassword_(p, user) {
  const newPw = String(p.newPassword || '');
  if (newPw.length < 8) return { success: false, error: '新しいパスワードは8文字以上で入力してください。' };
  if (!/[A-Za-z]/.test(newPw) || !/[0-9]/.test(newPw)) return { success: false, error: '英字と数字を両方含めてください。' };
  const found = findRow_('Users', 'userId', user.userId);
  const u = found.obj;
  if (!(u.mustChangePassword === true)) {
    if (hash_(String(p.currentPassword || ''), u.salt) !== u.passwordHash) {
      return { success: false, error: '現在のパスワードが違います。' };
    }
  }
  if (hash_(newPw, u.salt) === u.passwordHash) return { success: false, error: '現在と同じパスワードは使えません。' };
  const salt = Utilities.getUuid();
  updateRow_('Users', found.row, {
    passwordHash: hash_(newPw, salt), salt: salt, mustChangePassword: false, updatedAt: new Date().toISOString()
  });
  return { success: true, message: 'パスワードを変更しました。' };
}

function changeNickname_(p, user) {
  const n = String(p.newNickname || '').trim();
  if (!n || n.length > 30) return { success: false, error: 'ニックネームは1〜30文字で入力してください。' };
  const f = findRow_('Users', 'userId', user.userId);
  updateRow_('Users', f.row, { nickname: n, updatedAt: new Date().toISOString() });
  return { success: true, nickname: n };
}

function changeSnsLink_(p, user) {
  const s = String(p.newSnsLink || '').trim();
  if (s && !/^https?:\/\//i.test(s)) return { success: false, error: 'SNSはURL（https://〜）で入力してください。' };
  const f = findRow_('Users', 'userId', user.userId);
  updateRow_('Users', f.row, { snsLink: s, updatedAt: new Date().toISOString() });
  return { success: true, snsLink: s, message: s ? 'SNSを保存しました。' : 'SNSの登録を削除しました。' };
}

function getUserBySession_(token) {
  const cache = CacheService.getScriptCache();
  let userId = cache.get('S_' + token);
  if (!userId) {
    const s = findRow_('Sessions', 'token', token);
    if (!s) return null;
    if (new Date(s.obj.expiresAt) < new Date()) {
      getSheet_('Sessions').deleteRow(s.row);
      return null;
    }
    userId = s.obj.userId;
    cache.put('S_' + token, userId, 21600);
  }
  const f = findRow_('Users', 'userId', userId);
  if (!f || f.obj.status === 'suspended') return null;
  return f.obj;
}

function publicUser_(u) {
  return {
    userId: u.userId, memberNumber: u.memberNumber, email: u.email, nickname: u.nickname,
    snsLink: u.snsLink || '', isAdmin: u.isAdmin === true, mustChangePassword: u.mustChangePassword === true
  };
}

// =====================================================================
// イベント
// =====================================================================
const VISIBILITIES = ['private', 'public', 'members', 'selected'];

function canView_(ev, user) {
  if (user && (user.userId === ev.organizerId || user.isAdmin === true)) return true;
  switch (ev.visibility || 'private') {
    case 'public': return true;
    case 'members': return !!user;
    case 'selected': return !!user && parseIds_(ev.allowedUserIds).indexOf(user.userId) >= 0;
    default: return false;
  }
}

function eventView_(ev, user, usersById, partsByEvent) {
  const parts = partsByEvent[ev.eventId] || [];
  const joinedCount = parts.reduce(function (s, x) { return s + (parseInt(x.partySize, 10) || 1); }, 0);
  const cap = parseInt(ev.capacity, 10) || 0;
  const deadlinePassed = ev.deadline ? new Date(ev.deadline) < new Date() : false;
  const org = usersById[ev.organizerId] || {};
  const isOwner = !!user && user.userId === ev.organizerId;
  const v = {
    eventId: ev.eventId, organizerId: ev.organizerId, organizerNickname: org.nickname || '退会済み',
    title: ev.title, description: ev.description, eventDate: toIsoDate_(ev.eventDate), startTime: ev.startTime || '',
    location: ev.location, budget: ev.budget, capacity: cap || '', deadline: ev.deadline || '',
    joinedCount: joinedCount, isFull: (cap > 0 && joinedCount >= cap) || deadlinePassed, deadlinePassed: deadlinePassed,
    hasImage: !!ev.imageFileId, videoUrl: ev.videoUrl || '',
    lat: ev.lat === '' ? '' : Number(ev.lat), lng: ev.lng === '' ? '' : Number(ev.lng),
    isOwner: isOwner, isJoined: !!user && parts.some(function (x) { return x.userId === user.userId; }),
    createdAt: ev.createdAt, updatedAt: ev.updatedAt
  };
  if (isOwner || (user && user.isAdmin === true)) {
    v.visibility = ev.visibility || 'private';
    v.allowedUserIds = parseIds_(ev.allowedUserIds);
  } else {
    v.visibility = ev.visibility === 'selected' ? 'selected' : (ev.visibility || 'private');
  }
  return v;
}

function loadEventContext_() {
  const usersById = {};
  readAll_('Users').forEach(function (u) { usersById[u.userId] = u; });
  const partsByEvent = {};
  readAll_('Participants').forEach(function (x) {
    (partsByEvent[x.eventId] = partsByEvent[x.eventId] || []).push(x);
  });
  return { usersById: usersById, partsByEvent: partsByEvent };
}

function listEvents_(p, user) {
  const ctx = loadEventContext_();
  const list = readAll_('Events')
    .filter(function (ev) { return canView_(ev, user); })
    .map(function (ev) { return eventView_(ev, user, ctx.usersById, ctx.partsByEvent); })
    .sort(function (a, b) { return String(a.eventDate || '9999').localeCompare(String(b.eventDate || '9999')); });
  return { success: true, events: list, guest: !user };
}

function listMyEvents_(p, user) {
  const ctx = loadEventContext_();
  const list = readAll_('Events')
    .filter(function (ev) { return ev.organizerId === user.userId; })
    .map(function (ev) { return eventView_(ev, user, ctx.usersById, ctx.partsByEvent); })
    .sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  return { success: true, events: list };
}

function getEvent_(p, user) {
  const f = findRow_('Events', 'eventId', p.eventId);
  if (!f) return { success: false, error: 'イベントが見つかりません（削除された可能性があります）。' };
  if (!canView_(f.obj, user)) {
    return { success: false, error: user ? 'このイベントは公開されていません。' : 'このイベントを見るにはログインが必要です。', needLogin: !user };
  }
  const ctx = loadEventContext_();
  return { success: true, event: eventView_(f.obj, user, ctx.usersById, ctx.partsByEvent) };
}

function sanitizeEventInput_(p) {
  const title = String(p.title || '').trim();
  if (!title || title.length > 100) throw new Error('タイトルは1〜100文字で入力してください。');
  const cap = p.capacity === '' || p.capacity == null ? '' : Math.max(1, parseInt(p.capacity, 10) || 1);
  const vis = VISIBILITIES.indexOf(p.visibility) >= 0 ? p.visibility : 'private';
  return {
    title: title,
    description: String(p.description || '').slice(0, 3000),
    eventDate: String(p.eventDate || '').slice(0, 10),
    startTime: String(p.startTime || '').slice(0, 5),
    location: String(p.location || '').slice(0, 200),
    budget: String(p.budget || '').slice(0, 100),
    capacity: cap,
    deadline: p.deadline ? new Date(p.deadline).toISOString() : '',
    visibility: vis,
    videoUrl: /^https?:\/\//i.test(String(p.videoUrl || '')) ? String(p.videoUrl).trim() : '',
    lat: p.lat === '' || p.lat == null || isNaN(Number(p.lat)) ? '' : Number(p.lat),
    lng: p.lng === '' || p.lng == null || isNaN(Number(p.lng)) ? '' : Number(p.lng)
  };
}

function filterAllowedIds_(ownerId, ids) {
  const mine = {};
  readAll_('Contacts').forEach(function (c) { if (c.ownerId === ownerId) mine[c.contactUserId] = true; });
  return (ids || []).filter(function (id) { return mine[id]; });
}

function createEvent_(p, user) {
  let data;
  try { data = sanitizeEventInput_(p); } catch (e) { return { success: false, error: e.message }; }
  const now = new Date().toISOString();
  data.eventId = 'E' + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  data.organizerId = user.userId;
  data.allowedUserIds = JSON.stringify(filterAllowedIds_(user.userId, p.allowedUserIds));
  data.imageFileId = p.imageFileId ? String(p.imageFileId) : '';
  data.createdAt = now;
  data.updatedAt = now;
  if (data.lat === '' && data.location) {
    const g = geocodeAddr_(data.location);
    if (g) { data.lat = g.lat; data.lng = g.lng; }
  }
  appendObj_('Events', data);
  return { success: true, eventId: data.eventId, message: 'イベントを保存しました。' };
}

function updateEvent_(p, user) {
  const f = findRow_('Events', 'eventId', p.eventId);
  if (!f) return { success: false, error: 'イベントが見つかりません。' };
  if (f.obj.organizerId !== user.userId && user.isAdmin !== true) return { success: false, error: '編集権限がありません。' };
  let data;
  try { data = sanitizeEventInput_(p); } catch (e) { return { success: false, error: e.message }; }
  data.allowedUserIds = JSON.stringify(filterAllowedIds_(f.obj.organizerId, p.allowedUserIds));
  if (p.imageFileId !== undefined) data.imageFileId = p.imageFileId ? String(p.imageFileId) : '';
  if (data.location !== f.obj.location && (data.lat === '' || data.lat === Number(f.obj.lat))) {
    const g = data.location ? geocodeAddr_(data.location) : null;
    data.lat = g ? g.lat : '';
    data.lng = g ? g.lng : '';
  }
  data.updatedAt = new Date().toISOString();
  updateRow_('Events', f.row, data);
  return { success: true, eventId: p.eventId, message: 'イベントを更新しました。' };
}

function deleteEvent_(p, user) {
  const f = findRow_('Events', 'eventId', p.eventId);
  if (!f) return { success: false, error: 'イベントが見つかりません。' };
  if (f.obj.organizerId !== user.userId && user.isAdmin !== true) return { success: false, error: '削除権限がありません。' };
  if (f.obj.imageFileId) { try { DriveApp.getFileById(f.obj.imageFileId).setTrashed(true); } catch (e) {} }
  getSheet_('Events').deleteRow(f.row);
  deleteWhere_('Participants', function (x) { return x.eventId === p.eventId; });
  return { success: true };
}

function setEventVisibility_(p, user) {
  const f = findRow_('Events', 'eventId', p.eventId);
  if (!f) return { success: false, error: 'イベントが見つかりません。' };
  if (f.obj.organizerId !== user.userId) return { success: false, error: '変更権限がありません。' };
  const vis = VISIBILITIES.indexOf(p.visibility) >= 0 ? p.visibility : 'private';
  const upd = { visibility: vis, updatedAt: new Date().toISOString() };
  if (p.allowedUserIds) upd.allowedUserIds = JSON.stringify(filterAllowedIds_(user.userId, p.allowedUserIds));
  updateRow_('Events', f.row, upd);
  return { success: true, visibility: vis, allowedUserIds: upd.allowedUserIds ? JSON.parse(upd.allowedUserIds) : parseIds_(f.obj.allowedUserIds) };
}

function getEventParticipants_(p, user) {
  const f = findRow_('Events', 'eventId', p.eventId);
  if (!f || !canView_(f.obj, user)) return { success: false, error: '参加者を表示できません。' };
  const ctx = loadEventContext_();
  const parts = (ctx.partsByEvent[p.eventId] || []).map(function (x) {
    const u = ctx.usersById[x.userId] || {};
    return {
      userId: x.userId, nickname: u.nickname || '退会済み', partySize: parseInt(x.partySize, 10) || 1,
      memberNumber: user ? (u.memberNumber || '') : '', snsLink: user ? (u.snsLink || '') : ''
    };
  });
  const total = parts.reduce(function (s, x) { return s + x.partySize; }, 0);
  return { success: true, participants: parts, totalJoined: total };
}

function joinEvent_(p, user) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const f = findRow_('Events', 'eventId', p.eventId);
    if (!f || !canView_(f.obj, user)) return { success: false, error: 'このイベントには参加できません。' };
    const ev = f.obj;
    if (ev.deadline && new Date(ev.deadline) < new Date()) return { success: false, error: '募集期限を過ぎています。' };
    const size = Math.max(1, Math.min(50, parseInt(p.partySize, 10) || 1));
    const parts = readAll_('Participants').filter(function (x) { return x.eventId === p.eventId; });
    const mine = parts.filter(function (x) { return x.userId === user.userId; })[0];
    const others = parts.filter(function (x) { return x.userId !== user.userId; })
      .reduce(function (s, x) { return s + (parseInt(x.partySize, 10) || 1); }, 0);
    const cap = parseInt(ev.capacity, 10) || 0;
    if (cap > 0 && others + size > cap) return { success: false, error: '定員を超えるため登録できません（残り' + Math.max(0, cap - others) + '名）。' };
    if (mine) {
      const r = findRowBy_('Participants', function (x) { return x.eventId === p.eventId && x.userId === user.userId; });
      updateRow_('Participants', r.row, { partySize: size });
    } else {
      appendObj_('Participants', { eventId: p.eventId, userId: user.userId, partySize: size, joinedAt: new Date().toISOString() });
    }
    return { success: true };
  } finally { lock.releaseLock(); }
}

function leaveEvent_(p, user) {
  deleteWhere_('Participants', function (x) { return x.eventId === p.eventId && x.userId === user.userId; });
  return { success: true };
}

// ===== 画像（Drive） =====
function uploadEventImage_(p, user) {
  const fileId = saveImageToDrive_(p.imageBase64, p.mimeType, user);
  return { success: true, imageFileId: fileId };
}

function saveImageToDrive_(b64, mimeType, user) {
  if (!b64) throw new Error('画像がありません。');
  const mt = /^image\/(jpeg|png|webp|gif)$/.test(mimeType) ? mimeType : 'image/jpeg';
  const bytes = Utilities.base64Decode(b64);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('画像サイズが大きすぎます（8MBまで）。');
  const blob = Utilities.newBlob(bytes, mt, 'event_' + user.userId + '_' + Date.now() + '.' + mt.split('/')[1]);
  const file = getDriveFolder_('images').createFile(blob);
  return file.getId();
}

function getEventImage_(p, user) {
  const f = findRow_('Events', 'eventId', p.eventId);
  if (!f || !f.obj.imageFileId || !canView_(f.obj, user)) return { success: false, error: '画像を表示できません。' };
  const cache = CacheService.getScriptCache();
  const key = 'IMG_' + f.obj.imageFileId;
  const cached = cache.get(key);
  if (cached) return { success: true, dataUrl: cached };
  const blob = DriveApp.getFileById(f.obj.imageFileId).getBlob();
  const dataUrl = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
  if (dataUrl.length < 95000) cache.put(key, dataUrl, 21600);
  return { success: true, dataUrl: dataUrl };
}

function analyzeEventImage_(p, user) {
  if (!p.imageBase64) return { success: false, error: '画像がありません。' };
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd(E)');
  const prompt = [
    'この画像はイベントのチラシ・ポスター・案内・写真です。内容を読み取り、イベント登録用の情報をJSONで返してください。',
    '今日の日付は ' + today + ' です。年が書かれていない日付は今日以降で最も近い日付にしてください。',
    '読み取れない項目は空文字にしてください。推測で事実を作らないでください。',
    '出力形式: {"title":"","description":"","eventDate":"YYYY-MM-DD","startTime":"HH:MM","location":"","budget":"","capacity":"","deadline":"YYYY-MM-DDTHH:MM","confidence":"high|medium|low","note":""}',
    'description には内容・持ち物・注意点などを読みやすく200〜400字でまとめてください。note には読み取りに不確かな点があれば書いてください。'
  ].join('\n');
  const res = callGemini_({
    task: 'vision',
    aiMode: p.aiMode, thinkingLevel: p.thinkingLevel,
    parts: [{ text: prompt }, { inline_data: { mime_type: p.mimeType || 'image/jpeg', data: p.imageBase64 } }],
    json: true
  });
  if (!res.ok) return { success: false, error: res.error };
  const data = safeJson_(res.text) || {};
  let imageFileId = '';
  if (p.saveImage !== false) {
    try { imageFileId = saveImageToDrive_(p.imageBase64, p.mimeType, user); } catch (e) {}
  }
  return { success: true, fields: data, imageFileId: imageFileId, model: res.model };
}

// ===== 位置（Earth Studio 用） =====
function geocode_(p) {
  const g = geocodeAddr_(String(p.address || ''));
  if (!g) return { success: false, error: '場所の座標が見つかりませんでした。地名や住所をもう少し詳しく入力してください。' };
  return { success: true, lat: g.lat, lng: g.lng, formatted: g.formatted };
}

function geocodeAddr_(addr) {
  if (!addr) return null;
  try {
    const r = Maps.newGeocoder().setLanguage('ja').setRegion('jp').geocode(addr);
    if (r.status === 'OK' && r.results.length) {
      const loc = r.results[0].geometry.location;
      return { lat: loc.lat, lng: loc.lng, formatted: r.results[0].formatted_address };
    }
  } catch (e) { console.warn('geocode', e); }
  return null;
}

// =====================================================================
// 公開相手（家族・友人など）
// =====================================================================
const CONTACT_LABELS = ['家族', '友人', '仲間', 'その他'];

function listContacts_(p, user) {
  const usersById = {};
  readAll_('Users').forEach(function (u) { usersById[u.userId] = u; });
  const list = readAll_('Contacts').filter(function (c) { return c.ownerId === user.userId; }).map(function (c) {
    const u = usersById[c.contactUserId] || {};
    return { contactId: c.contactId, userId: c.contactUserId, memberNumber: u.memberNumber || '', nickname: u.nickname || '退会済み', label: c.label, memo: c.memo };
  });
  return { success: true, contacts: list, labels: CONTACT_LABELS };
}

function addContact_(p, user) {
  const nums = String(p.memberNumbers || p.memberNumber || '').split(/[,、\s]+/).map(normMemberNo_).filter(Boolean);
  if (!nums.length) return { success: false, error: '会員番号を入力してください。' };
  const label = CONTACT_LABELS.indexOf(p.label) >= 0 ? p.label : 'その他';
  const users = readAll_('Users');
  const existing = readAll_('Contacts').filter(function (c) { return c.ownerId === user.userId; })
    .map(function (c) { return c.contactUserId; });
  const added = [], notFound = [], skipped = [];
  nums.forEach(function (no) {
    const u = users.filter(function (x) { return x.memberNumber === no; })[0];
    if (!u) { notFound.push(no); return; }
    if (u.userId === user.userId || existing.indexOf(u.userId) >= 0) { skipped.push(no); return; }
    appendObj_('Contacts', {
      contactId: 'C' + Utilities.getUuid().replace(/-/g, '').slice(0, 16), ownerId: user.userId,
      contactUserId: u.userId, label: label, memo: String(p.memo || '').slice(0, 100), createdAt: new Date().toISOString()
    });
    existing.push(u.userId);
    added.push(u.nickname + '（' + no + '）');
  });
  if (!added.length) {
    return { success: false, error: (notFound.length ? '見つからない会員番号: ' + notFound.join('、') + '。' : '') + (skipped.length ? '登録済み/自分: ' + skipped.join('、') : '') };
  }
  return { success: true, added: added, notFound: notFound, skipped: skipped };
}

function updateContact_(p, user) {
  const f = findRow_('Contacts', 'contactId', p.contactId);
  if (!f || f.obj.ownerId !== user.userId) return { success: false, error: '見つかりません。' };
  const upd = {};
  if (p.label !== undefined) upd.label = CONTACT_LABELS.indexOf(p.label) >= 0 ? p.label : 'その他';
  if (p.memo !== undefined) upd.memo = String(p.memo).slice(0, 100);
  updateRow_('Contacts', f.row, upd);
  return { success: true };
}

function removeContact_(p, user) {
  const f = findRow_('Contacts', 'contactId', p.contactId);
  if (!f || f.obj.ownerId !== user.userId) return { success: false, error: '見つかりません。' };
  const targetId = f.obj.contactUserId;
  getSheet_('Contacts').deleteRow(f.row);
  // 自分のイベントの指定公開先からも外す
  const sh = getSheet_('Events');
  const rows = readAllWithRow_('Events');
  rows.forEach(function (r) {
    if (r.obj.organizerId !== user.userId) return;
    const ids = parseIds_(r.obj.allowedUserIds);
    if (ids.indexOf(targetId) >= 0) {
      updateRow_('Events', r.row, { allowedUserIds: JSON.stringify(ids.filter(function (x) { return x !== targetId; })) });
    }
  });
  return { success: true };
}

// =====================================================================
// イベントマッチ（遊びプラン）
// =====================================================================
function findUsersByMemberNumbers_(p, user) {
  const nums = String(p.memberNumbers || '').split(/[,、\s]+/).map(normMemberNo_).filter(Boolean);
  if (!nums.length) return { success: false, error: '会員番号を入力してください。' };
  const users = readAll_('Users');
  const found = [], notFound = [];
  nums.forEach(function (no) {
    const u = users.filter(function (x) { return x.memberNumber === no && x.status !== 'suspended'; })[0];
    if (!u || u.userId === user.userId) notFound.push(no);
    else if (!found.some(function (f) { return f.userId === u.userId; })) found.push({ userId: u.userId, memberNumber: u.memberNumber, nickname: u.nickname });
  });
  if (!found.length) return { success: false, error: '該当する会員が見つかりませんでした（自分の番号は指定できません）。' };
  return { success: true, users: found, notFound: notFound };
}

function generateDatePlan_(p, user) {
  const ids = validPartnerIds_(p.partnerUserIds, user);
  if (!ids.length) return { success: false, error: 'お相手を指定してください。' };
  const pref = p.preferences || {};
  const prompt = [
    'あなたは週末・休日の遊びプランを考えるプランナーです。以下の条件で、' + (ids.length + 1) + '人で楽しめる日帰りの遊びプランを1つ作成してください。',
    'ジャンル: ' + (pref.genre || 'おまかせ'),
    '予算: ' + (pref.budget || 'おまかせ'),
    'エリア: ' + (pref.area || 'おまかせ'),
    '希望日時: ' + (pref.datetime || 'おまかせ'),
    'その他の希望: ' + (pref.note || 'なし'),
    '実在する施設名を挙げる場合は、営業時間や料金が変わる可能性がある旨を summary の最後に一言添えてください。',
    '出力はJSONのみ: {"title":"","summary":"","schedule":[{"time":"HH:MM","activity":""}],"highlights":["",""],"estimatedBudget":""}'
  ].join('\n');
  const res = callGemini_({ task: 'plan', aiMode: p.aiMode, thinkingLevel: p.thinkingLevel, parts: [{ text: prompt }], json: true });
  if (!res.ok) return { success: false, error: res.error };
  const plan = normalizePlan_(safeJson_(res.text));
  if (!plan.title) return { success: false, error: 'AIの応答を読み取れませんでした。もう一度お試しください。' };
  plan.source = 'ai';
  plan.model = res.model;
  plan.preferences = pref;
  const matchId = saveMatch_(user, ids, plan);
  return { success: true, matchId: matchId, plan: plan };
}

function createManualPlan_(p, user) {
  const ids = validPartnerIds_(p.partnerUserIds, user);
  if (!ids.length) return { success: false, error: 'お相手を指定してください。' };
  const plan = normalizePlan_(p);
  if (!plan.title) return { success: false, error: 'プランのタイトルを入力してください。' };
  plan.source = 'manual';
  return { success: true, matchId: saveMatch_(user, ids, plan) };
}

function updateManualPlan_(p, user) {
  const f = findRow_('Matches', 'matchId', p.matchId);
  if (!f || f.obj.ownerId !== user.userId) return { success: false, error: '編集権限がありません。' };
  const old = safeJson_(f.obj.plan) || {};
  const plan = normalizePlan_(p);
  if (!plan.title) return { success: false, error: 'プランのタイトルを入力してください。' };
  plan.source = old.source || 'manual';
  const resp = {};
  resp[user.userId] = 'going';
  updateRow_('Matches', f.row, { plan: JSON.stringify(plan), responses: JSON.stringify(resp), status: 'pending', updatedAt: new Date().toISOString() });
  return { success: true, message: 'プランを更新しました。参加者の回答はリセットされました。' };
}

function validPartnerIds_(ids, user) {
  const all = {};
  readAll_('Users').forEach(function (u) { all[u.userId] = true; });
  return (ids || []).filter(function (id, i, a) { return all[id] && id !== user.userId && a.indexOf(id) === i; }).slice(0, 20);
}

function normalizePlan_(src) {
  src = src || {};
  return {
    title: String(src.title || '').slice(0, 100),
    summary: String(src.summary || '').slice(0, 2000),
    schedule: (Array.isArray(src.schedule) ? src.schedule : []).slice(0, 30).map(function (s) {
      return { time: String(s.time || '').slice(0, 20), activity: String(s.activity || '').slice(0, 300) };
    }),
    highlights: (Array.isArray(src.highlights) ? src.highlights : []).slice(0, 10).map(function (h) { return String(h).slice(0, 100); }),
    estimatedBudget: String(src.estimatedBudget || '').slice(0, 100)
  };
}

function saveMatch_(user, ids, plan) {
  const now = new Date().toISOString();
  const resp = {};
  resp[user.userId] = 'going';
  const matchId = 'M' + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  appendObj_('Matches', {
    matchId: matchId, ownerId: user.userId, memberIds: JSON.stringify(ids), responses: JSON.stringify(resp),
    plan: JSON.stringify(plan), status: 'pending', createdAt: now, updatedAt: now
  });
  return matchId;
}

function listMyMatches_(p, user) {
  const usersById = {};
  readAll_('Users').forEach(function (u) { usersById[u.userId] = u; });
  const out = [];
  readAll_('Matches').forEach(function (m) {
    const memberIds = parseIds_(m.memberIds);
    if (m.ownerId !== user.userId && memberIds.indexOf(user.userId) < 0) return;
    const resp = safeJson_(m.responses) || {};
    const all = [m.ownerId].concat(memberIds);
    const members = all.map(function (id) {
      const u = usersById[id] || {};
      return { userId: id, nickname: u.nickname || '退会済み', responseStatus: resp[id] || '', isOwner: id === m.ownerId, isSelf: id === user.userId };
    });
    const responded = memberIds.filter(function (id) { return !!resp[id]; }).length;
    const owner = usersById[m.ownerId] || {};
    const isOwner = m.ownerId === user.userId;
    const myStatus = resp[user.userId] || '';
    const canSeeSns = m.status === 'matched' && (myStatus === 'going' || myStatus === 'maybe');
    out.push({
      matchId: m.matchId, plan: safeJson_(m.plan) || {}, status: m.status, isOwner: isOwner,
      ownerNickname: owner.nickname || '', ownerSnsLink: canSeeSns && !isOwner ? (owner.snsLink || '') : '',
      partnerNicknames: members.filter(function (x) { return x.userId !== user.userId; }).map(function (x) { return x.nickname; }),
      members: members, myResponseStatus: myStatus, respondedCount: responded, totalCount: memberIds.length,
      createdAt: m.createdAt
    });
  });
  out.sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
  return { success: true, matches: out };
}

function respondToPlan_(p, user) {
  if (['going', 'maybe', 'declined'].indexOf(p.responseStatus) < 0) return { success: false, error: '回答が正しくありません。' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const f = findRow_('Matches', 'matchId', p.matchId);
    if (!f) return { success: false, error: 'プランが見つかりません。' };
    const memberIds = parseIds_(f.obj.memberIds);
    if (f.obj.ownerId !== user.userId && memberIds.indexOf(user.userId) < 0) return { success: false, error: '回答権限がありません。' };
    const resp = safeJson_(f.obj.responses) || {};
    resp[user.userId] = p.responseStatus;
    const allAnswered = memberIds.every(function (id) { return !!resp[id]; });
    const anyPositive = memberIds.some(function (id) { return resp[id] === 'going' || resp[id] === 'maybe'; });
    const status = allAnswered && anyPositive ? 'matched' : (allAnswered ? 'declined' : 'pending');
    const becameMatched = status === 'matched' && f.obj.status !== 'matched';
    updateRow_('Matches', f.row, { responses: JSON.stringify(resp), status: status, updatedAt: new Date().toISOString() });
    return { success: true, matched: becameMatched, status: status };
  } finally { lock.releaseLock(); }
}

function deleteMatchPlan_(p, user) {
  const f = findRow_('Matches', 'matchId', p.matchId);
  if (!f || (f.obj.ownerId !== user.userId && user.isAdmin !== true)) return { success: false, error: '削除権限がありません。' };
  getSheet_('Matches').deleteRow(f.row);
  return { success: true };
}

// =====================================================================
// AI ナレーション・TTS
// =====================================================================
function aiNarration_(p, user) {
  const src = String(p.text || '').slice(0, 4000);
  if (!src) return { success: false, error: '元の文章がありません。' };
  const prompt = [
    '次の内容を、耳で聞いて分かりやすい自然な日本語のナレーション原稿に書き直してください。',
    '・60〜90秒程度で読める長さ',
    '・原稿本文だけを出力する。前置き、見出し、記号、「〜で読み上げてください」「ナレーション：」のような指示文や注釈は一切書かない',
    '・日付や金額は読みやすい表記にする',
    '---',
    src
  ].join('\n');
  const res = callGemini_({ task: 'text', aiMode: p.aiMode, thinkingLevel: p.thinkingLevel, parts: [{ text: prompt }] });
  if (!res.ok) return { success: false, error: res.error };
  return { success: true, narration: cleanNarration_(res.text), model: res.model };
}

/** ナレーション文から「〜で読み上げてください」等の指示文・記号を取り除く */
function cleanNarration_(t) {
  let s = String(t || '');
  s = s.replace(/```[\s\S]*?```/g, function (m) { return m.replace(/```\w*/g, ''); });
  s = s.replace(/^[ \t]*(#{1,6}|[-*・]|\d+\.)\s*/gm, '');
  s = s.replace(/[*_`#>]/g, '');
  const lines = s.split(/\n/).map(function (l) { return l.trim(); }).filter(function (l) {
    if (!l) return false;
    if (/^(ナレーション|原稿|読み上げ文?|スクリプト)\s*[:：]?\s*$/.test(l)) return false;
    if (/(で|に|のように|のトーンで|の声で|口調で)(読み上げ|読んで|朗読|ナレーション|話して|発話)[^。]*(ください|して|します)[。！!]?$/.test(l) && l.length < 60) return false;
    return true;
  });
  s = lines.join('\n');
  s = s.replace(/^(ナレーション|原稿|読み上げ)\s*[:：]\s*/, '');
  s = s.replace(/^[^。\n]{0,40}(で|に|のように)(読み上げ|朗読|ナレーション|話)[^。\n]{0,20}(ください|して)[。:：、]?\s*/, '');
  return s.trim();
}

function tts_(p, user) {
  const text = cleanNarration_(String(p.text || '')).slice(0, 3000);
  if (!text) return { success: false, error: '読み上げる文章がありません。' };
  if (!user) {
    // 非会員は短文のみ（使い方・公開イベントの読み上げ用）
    if (text.length > 1200) return { success: false, error: '長文の読み上げはログイン後にご利用ください。' };
  }
  const voice = /^[A-Za-z]+$/.test(String(p.voice || '')) ? p.voice : 'Kore';
  const model = prop_('GEMINI_TTS_MODEL') || DEFAULT_MODELS.tts;
  const body = {
    contents: [{ parts: [{ text: text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } }
    }
  };
  const r = geminiFetch_(model, body);
  if (!r.ok) return { success: false, error: r.error };
  try {
    const part = r.json.candidates[0].content.parts.filter(function (x) { return x.inlineData || x.inline_data; })[0];
    const d = part.inlineData || part.inline_data;
    return { success: true, audioBase64: d.data, mimeType: d.mimeType || d.mime_type || 'audio/L16;rate=24000' };
  } catch (e) {
    return { success: false, error: '音声データを取得できませんでした。' };
  }
}

// =====================================================================
// Gemini 共通（APIキー3段階フォールバック・モデル選択・思考レベル）
// =====================================================================
function getApiKeys_() {
  const props = PropertiesService.getScriptProperties();
  const keys = [];
  ['GEMINI_API_KEY_1', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_API_KEY'].forEach(function (k, i) {
    const v = props.getProperty(k);
    if (v && keys.map(function (x) { return x.key; }).indexOf(v) < 0) keys.push({ name: k, key: v.trim(), priority: i + 1 });
  });
  return keys;
}

function getModelInfo_() {
  return {
    helium: prop_('GEMINI_MODEL_HELIUM') || DEFAULT_MODELS.helium,
    neon: prop_('GEMINI_MODEL_NEON') || DEFAULT_MODELS.neon,
    carbon: prop_('GEMINI_MODEL_CARBON') || DEFAULT_MODELS.carbon,
    tts: prop_('GEMINI_TTS_MODEL') || DEFAULT_MODELS.tts,
    keyCount: getApiKeys_().length
  };
}

/** モード → モデルの優先リスト（使えなければ下位へ） */
function resolveModels_(aiMode, task) {
  const m = getModelInfo_();
  let mode = aiMode;
  if (!mode || mode === 'auto') {
    // 自動モード：用途に合わせて選ぶ
    mode = task === 'vision' ? 'neon' : (task === 'plan' ? 'neon' : 'helium');
  }
  const chains = {
    helium: [m.helium, m.neon],
    neon: [m.neon, m.helium],
    carbon: [m.carbon, m.neon, m.helium]
  };
  const list = chains[mode] || chains.neon;
  return list.filter(function (x, i) { return x && list.indexOf(x) === i; });
}

function callGemini_(opt) {
  const models = resolveModels_(opt.aiMode, opt.task);
  const level = ['low', 'medium', 'high'].indexOf(opt.thinkingLevel) >= 0 ? opt.thinkingLevel : 'low';
  let lastErr = '';
  for (let i = 0; i < models.length; i++) {
    const body = {
      contents: [{ role: 'user', parts: opt.parts }],
      generationConfig: { temperature: opt.json ? 0.4 : 0.8 }
    };
    if (opt.json) body.generationConfig.responseMimeType = 'application/json';
    body.generationConfig.thinkingConfig = { thinkingLevel: level };
    let r = geminiFetch_(models[i], body);
    if (!r.ok && r.code === 400 && /thinking/i.test(r.error)) {
      // 思考レベル非対応モデル → thinkingBudget で再試行 → それでも駄目なら指定なし
      body.generationConfig.thinkingConfig = { thinkingBudget: { low: 0, medium: 2048, high: 8192 }[level] };
      r = geminiFetch_(models[i], body);
      if (!r.ok && r.code === 400) {
        delete body.generationConfig.thinkingConfig;
        r = geminiFetch_(models[i], body);
      }
    }
    if (r.ok) {
      try {
        const parts = r.json.candidates[0].content.parts || [];
        const text = parts.filter(function (x) { return x.text && !x.thought; }).map(function (x) { return x.text; }).join('');
        return { ok: true, text: text, model: models[i] };
      } catch (e) {
        lastErr = 'AIの応答が空でした（安全フィルタ等）。表現を変えてお試しください。';
        continue;
      }
    }
    lastErr = r.error;
  }
  return { ok: false, error: lastErr || 'AIを利用できませんでした。' };
}

/** APIキーを優先順に試す。429/401/403/5xx は次のキーへ */
function geminiFetch_(model, body) {
  const keys = getApiKeys_();
  if (!keys.length) return { ok: false, error: 'GEMINI_API_KEY_1 が設定されていません。', code: 0 };
  const cache = CacheService.getScriptCache();
  let last = { ok: false, error: 'AIを利用できませんでした。', code: 0 };
  // クールダウン中のキーは後回し
  const ordered = keys.filter(function (k) { return !cache.get('KEYCD_' + k.name); })
    .concat(keys.filter(function (k) { return !!cache.get('KEYCD_' + k.name); }));
  for (let i = 0; i < ordered.length; i++) {
    const k = ordered[i];
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    let resp;
    try {
      resp = UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-goog-api-key': k.key },
        payload: JSON.stringify(body)
      });
    } catch (e) {
      last = { ok: false, error: '通信エラー: ' + e.message, code: 0 };
      continue;
    }
    const code = resp.getResponseCode();
    const txt = resp.getContentText();
    if (code === 200) return { ok: true, json: JSON.parse(txt), code: 200, keyName: k.name };
    let msg = txt;
    try { msg = JSON.parse(txt).error.message; } catch (e) {}
    console.warn('Gemini ' + model + ' ' + k.name + ' ' + code + ': ' + msg);
    if (code === 429 || code === 401 || code === 403 || code >= 500) {
      cache.put('KEYCD_' + k.name, '1', code === 429 ? 60 : 300);
      last = { ok: false, error: friendlyGeminiError_(code, msg), code: code };
      continue; // 次のキー
    }
    // 400 / 404 はキーを変えても同じなのでモデル側で判断
    return { ok: false, error: friendlyGeminiError_(code, msg), code: code };
  }
  return last;
}

function friendlyGeminiError_(code, msg) {
  if (code === 429) return 'AIの利用上限に達しました（全APIキー）。しばらく待ってからお試しください。';
  if (code === 401 || code === 403) return 'APIキーが無効か権限がありません。管理者に連絡してください。';
  if (code === 404) return 'AIモデルが見つかりません（' + msg + '）。';
  if (code >= 500) return 'AIサーバーが混み合っています。少し待ってからお試しください。';
  return 'AIエラー(' + code + '): ' + msg;
}

// =====================================================================
// ユーティリティ
// =====================================================================
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function normEmail_(e) { return String(e || '').trim().toLowerCase(); }
function normMemberNo_(s) {
  s = String(s || '').trim().toUpperCase().replace(/[Ａ-Ｚ０-９－]/g, function (c) {
    return c === '－' ? '-' : String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
  });
  if (!s) return '';
  const d = s.replace(/\D/g, '');
  return d ? 'MM-' + ('000000' + parseInt(d, 10)).slice(-6) : '';
}
function parseIds_(v) {
  if (Array.isArray(v)) return v;
  const j = safeJson_(v);
  return Array.isArray(j) ? j : [];
}
function safeJson_(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (e) {
    const m = String(v).match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch (e2) {} }
    return null;
  }
}
function toIsoDate_(v) {
  if (!v) return '';
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd');
  return String(v).slice(0, 10);
}
function hash_(pw, salt) {
  const pepper = prop_('PEPPER') || '';
  const raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + pw + ':' + pepper, Utilities.Charset.UTF_8);
  return raw.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
function genTempPassword_() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  while (!(/[0-9]/.test(s) && /[A-Za-z]/.test(s))) {
    s = '';
    for (let i = 0; i < 10; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return s;
}
function sendMail_(to, subject, body) {
  MailApp.sendEmail({ to: to, subject: subject, body: body, name: 'machi-machi' });
}

let _ss = null;
/** スプレッドシートはスクリプトプロパティ SPREADSHEET_ID で指定する */
function getSS_() {
  if (_ss) return _ss;
  const id = (prop_('SPREADSHEET_ID') || '').trim();
  if (!id) {
    throw new Error('スクリプトプロパティ SPREADSHEET_ID が未設定です。スプレッドシートURLの /d/ と /edit の間のIDを設定してください。');
  }
  try {
    _ss = SpreadsheetApp.openById(id);
  } catch (e) {
    throw new Error('SPREADSHEET_ID のスプレッドシートを開けません（IDの誤り、またはデプロイ実行ユーザーに編集権限がありません）: ' + id);
  }
  return _ss;
}

function getDriveFolder_(sub) {
  const props = PropertiesService.getScriptProperties();
  let rootId = props.getProperty('DRIVE_FOLDER_ID');
  let root;
  try { root = rootId ? DriveApp.getFolderById(rootId) : null; } catch (e) { root = null; }
  if (!root) {
    root = DriveApp.createFolder('machi-machi_data');
    props.setProperty('DRIVE_FOLDER_ID', root.getId());
  }
  if (!sub) return root;
  const it = root.getFoldersByName(sub);
  return it.hasNext() ? it.next() : root.createFolder(sub);
}

const _sheetCache = {};
function getSheet_(name) {
  if (_sheetCache[name]) return _sheetCache[name];
  const ss = getSS_();
  let sh = ss.getSheetByName(name);
  const headers = SHEETS[name];
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:Z').setNumberFormat('@'); // 文字列として保存（日付の自動変換を防ぐ）
  } else {
    const cur = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
    headers.forEach(function (h) {
      if (cur.indexOf(h) < 0) {
        sh.getRange(1, sh.getLastColumn() + 1).setValue(h).setFontWeight('bold');
        cur.push(h);
      }
    });
  }
  _sheetCache[name] = sh;
  return sh;
}

function headers_(sh) { return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0]; }

function rowToObj_(h, r) {
  const o = {};
  h.forEach(function (k, i) {
    let v = r[i];
    if (v === 'TRUE' || v === 'true') v = true;
    else if (v === 'FALSE' || v === 'false') v = false;
    o[k] = v;
  });
  return o;
}

function readAllWithRow_(name) {
  const sh = getSheet_(name);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const h = headers_(sh);
  return sh.getRange(2, 1, last - 1, h.length).getValues().map(function (r, i) {
    return { row: i + 2, obj: rowToObj_(h, r) };
  });
}
function readAll_(name) { return readAllWithRow_(name).map(function (x) { return x.obj; }); }
function findRow_(name, key, val) {
  if (val == null || val === '') return null;
  return findRowBy_(name, function (o) { return String(o[key]) === String(val); });
}
function findRowBy_(name, pred) {
  const all = readAllWithRow_(name);
  for (let i = 0; i < all.length; i++) if (pred(all[i].obj)) return all[i];
  return null;
}
function toCell_(v) {
  if (v === true) return 'TRUE';
  if (v === false) return 'FALSE';
  if (v == null) return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}
function appendObj_(name, obj) {
  const sh = getSheet_(name);
  const h = headers_(sh);
  sh.appendRow(h.map(function (k) { return toCell_(obj[k]); }));
}
function updateRow_(name, row, upd) {
  const sh = getSheet_(name);
  const h = headers_(sh);
  Object.keys(upd).forEach(function (k) {
    const c = h.indexOf(k);
    if (c >= 0) sh.getRange(row, c + 1).setValue(toCell_(upd[k]));
  });
}
function deleteWhere_(name, pred) {
  const rows = readAllWithRow_(name).filter(function (x) { return pred(x.obj); }).map(function (x) { return x.row; });
  const sh = getSheet_(name);
  rows.sort(function (a, b) { return b - a; }).forEach(function (r) { sh.deleteRow(r); });
}

/** 期限切れセッションの掃除（任意：時間主導トリガーで1日1回） */
function cleanupSessions() {
  deleteWhere_('Sessions', function (s) { return new Date(s.expiresAt) < new Date(); });
}
