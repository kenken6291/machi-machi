/* machi-machi フロントエンド v2.0.0 */
'use strict';

const CFG = window.APP_CONFIG || {};
const FRONT_VERSION = CFG.APP_VERSION || '2.0.1';
const LS_SESSION = 'machimachi_session';
const LS_GAS = 'machimachi_gas_url';
const LS_AI = 'machimachi_ai_pref';

// ===================== 状態 =====================
let currentUser = null;
let sessionToken = null;
let guestMode = false;
let allEvents = [];
let eventFilter = 'all';
let myContacts = [];
let currentMatches = [];
let resolvedPartners = [];
let pendingDeepLinkEvent = null;

// ===================== 設定・セッション =====================
function getGasUrl() {
  return localStorage.getItem(LS_GAS) || CFG.GAS_URL || '';
}
function loadSession() {
  try {
    const o = JSON.parse(localStorage.getItem(LS_SESSION) || 'null');
    if (o) { currentUser = o.user; sessionToken = o.sessionToken; }
  } catch (e) {}
}
function saveSession() {
  localStorage.setItem(LS_SESSION, JSON.stringify({ user: currentUser, sessionToken: sessionToken }));
}
function clearSession() {
  localStorage.removeItem(LS_SESSION);
  currentUser = null; sessionToken = null;
}

function getAiPref() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(LS_AI) || '{}'); } catch (e) {}
  return {
    aiMode: p.aiMode || CFG.DEFAULT_AI_MODE || 'helium',
    thinkingLevel: p.thinkingLevel || CFG.DEFAULT_THINKING || 'low',
    voice: p.voice || CFG.DEFAULT_TTS_VOICE || 'Kore'
  };
}
function setAiPref(upd) {
  const p = Object.assign(getAiPref(), upd);
  localStorage.setItem(LS_AI, JSON.stringify(p));
  return p;
}

// ===================== API =====================
async function callApi(action, payload) {
  const url = getGasUrl();
  if (!url) throw new Error('GAS_URL が設定されていません（config.js）');
  const body = Object.assign({}, payload || {});
  if (sessionToken) body.sessionToken = sessionToken;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({ action: action, payload: body })
  });
  const json = await res.json();
  if (json && json.authError && currentUser) {
    clearSession();
    updateAuthUI();
    showToast('ログインの有効期限が切れました。再度ログインしてください。');
    showScreen('login');
  }
  if (json && json.mustChangePassword) openChangePassword(true);
  return json;
}
function aiParams() {
  const p = getAiPref();
  return { aiMode: p.aiMode, thinkingLevel: p.thinkingLevel };
}

// ===================== 画面 =====================
const AUTH_SCREENS = ['matching', 'sharing', 'mypage', 'change-password'];

function showScreen(name) {
  if (AUTH_SCREENS.indexOf(name) >= 0 && !currentUser) name = 'login';
  if (name === 'events' && !currentUser) guestMode = true;
  if (currentUser && currentUser.mustChangePassword && name !== 'change-password' && name !== 'login') {
    openChangePassword(true);
    return;
  }
  document.querySelectorAll('.screen').forEach(function (el) { el.classList.remove('active'); });
  const t = document.getElementById('screen-' + name);
  if (t) t.classList.add('active');
  document.getElementById('bg-video').classList.toggle('hidden', !(name === 'login' && CFG.BG_VIDEO_URL));

  if (name === 'events') loadEvents();
  if (name === 'matching') { loadMyMatches(); renderContactQuickPick(); updateAiModeNote(); }
  if (name === 'sharing') { loadMyEventsForSharing(); loadContacts(true).then(renderContacts); }
  if (name === 'mypage') loadMypage();
  updateAuthUI();
  window.scrollTo(0, 0);
}
function goHome() { showScreen(currentUser || guestMode ? 'events' : 'login'); }

function updateAuthUI() {
  const logged = !!currentUser;
  document.querySelectorAll('[data-show]').forEach(function (el) {
    const m = el.getAttribute('data-show');
    el.style.display = (m === 'any' || (m === 'auth' && logged) || (m === 'guest' && !logged)) ? '' : 'none';
  });
  document.getElementById('guest-banner').classList.toggle('hidden', logged);
}
function toggleMobileMenu() { document.getElementById('mobileMenu').classList.toggle('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }
function openModal(id) { document.getElementById(id).classList.remove('hidden'); }

function togglePw(id, btn) {
  const i = document.getElementById(id);
  const show = i.type === 'password';
  i.type = show ? 'text' : 'password';
  btn.textContent = show ? '🙈' : '👁';
}
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(function () { t.classList.add('hidden'); }, 3200);
}
function setLoading(id, on) { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !on); }
function showBox(id, msg) { const el = document.getElementById(id); el.textContent = msg; el.classList.remove('hidden'); }
function hideBox(id) { document.getElementById(id).classList.add('hidden'); }
function escHtml(s) { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }
function escAttr(s) { return escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function copyText(t) {
  navigator.clipboard.writeText(t).then(function () { showToast('コピーしました'); }, function () { prompt('コピーしてください', t); });
}
function formatDate(d) {
  if (!d) return '日程未定';
  const x = new Date(d + 'T00:00:00');
  if (isNaN(x)) return d;
  return (x.getMonth() + 1) + '月' + x.getDate() + '日(' + '日月火水木金土'[x.getDay()] + ')';
}
function formatDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
}
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const p = function (n) { return ('0' + n).slice(-2); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

// ===================== バージョン・接続設定 =====================
async function showVersion() {
  const label = document.getElementById('version-label');
  label.textContent = 'Ver. ' + FRONT_VERSION + ' ／ GAS 確認中…';
  try {
    const r = await callApi('ping', {});
    label.textContent = 'Ver. ' + FRONT_VERSION + ' ／ GAS ' + (r.version || '?');
    if (r.models) window._models = r.models;
  } catch (e) {
    label.textContent = 'Ver. ' + FRONT_VERSION + ' ／ GAS 未接続';
  }
}
function openConfigModal() {
  document.getElementById('config-gas-url').value = getGasUrl();
  document.getElementById('config-status').textContent = localStorage.getItem(LS_GAS) ? 'この端末では独自のURLを使用中です' : 'config.js のURLを使用中です';
  openModal('config-modal');
}
async function testGasUrl() {
  const url = document.getElementById('config-gas-url').value.trim();
  const st = document.getElementById('config-status');
  st.textContent = '接続テスト中…';
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'ping', payload: {} }) });
    const j = await res.json();
    st.innerHTML = j.success ? '<span class="text-green-600">✓ 接続OK（GAS ' + escHtml(j.version) + '・APIキー ' + (j.models ? j.models.keyCount : '?') + '本）</span>' : '<span class="text-red-500">応答エラー</span>';
  } catch (e) {
    st.innerHTML = '<span class="text-red-500">接続できません。URLとデプロイ設定（アクセス：全員）を確認してください。</span>';
  }
}
function saveGasUrl() {
  const url = document.getElementById('config-gas-url').value.trim();
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(url)) { showToast('…/exec で終わるGASのURLを入力してください'); return; }
  localStorage.setItem(LS_GAS, url);
  closeModal('config-modal');
  showVersion();
  showToast('この端末の接続先を変更しました');
}
function resetGasUrl() {
  localStorage.removeItem(LS_GAS);
  closeModal('config-modal');
  showVersion();
  showToast('config.js の設定に戻しました');
}

// ===================== 認証 =====================
function toggleRegisterButton() {
  const all = Array.prototype.every.call(document.querySelectorAll('.agree'), function (c) { return c.checked; });
  document.getElementById('register-submit').disabled = !all;
}
function checkAllAgree() {
  const box = document.getElementById('terms-box');
  if (box.scrollTop + box.clientHeight < box.scrollHeight - 10) {
    showToast('注意書き・免責事項を最後までお読みください');
    box.scrollTop = box.scrollHeight;
    return;
  }
  document.querySelectorAll('.agree').forEach(function (c) { c.checked = true; });
  toggleRegisterButton();
}
async function register() {
  hideBox('register-error'); hideBox('register-success');
  const email = document.getElementById('register-email').value.trim();
  const nickname = document.getElementById('register-nickname').value.trim();
  const snsLink = document.getElementById('register-sns').value.trim();
  const agreements = {};
  document.querySelectorAll('.agree').forEach(function (c) { agreements[c.dataset.key] = c.checked; });
  if (!email || !nickname) { showBox('register-error', 'メールアドレスとニックネームを入力してください。'); return; }
  setLoading('register-spinner', true);
  document.getElementById('register-submit').disabled = true;
  try {
    const r = await callApi('register', { email: email, nickname: nickname, snsLink: snsLink, agreements: agreements });
    if (r.success) {
      showBox('register-success', r.message);
      document.getElementById('login-email').value = email;
      setTimeout(function () { showScreen('login'); }, 2500);
    } else showBox('register-error', r.error);
  } catch (e) { showBox('register-error', '通信エラーが発生しました。'); }
  finally { setLoading('register-spinner', false); toggleRegisterButton(); }
}
async function login() {
  hideBox('login-error');
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  if (!email || !password) { showBox('login-error', 'メールアドレスとパスワードを入力してください。'); return; }
  setLoading('login-spinner', true);
  document.getElementById('login-btn').disabled = true;
  try {
    const r = await callApi('login', { email: email, password: password });
    if (r.success) {
      currentUser = r.user; sessionToken = r.sessionToken; guestMode = false;
      saveSession();
      document.getElementById('login-password').value = '';
      if (currentUser.mustChangePassword) openChangePassword(true);
      else afterLogin();
    } else showBox('login-error', r.error);
  } catch (e) { showBox('login-error', '通信エラーが発生しました。'); }
  finally { setLoading('login-spinner', false); document.getElementById('login-btn').disabled = false; }
}
function afterLogin() {
  loadContacts(true);
  if (pendingDeepLinkEvent) { const id = pendingDeepLinkEvent; pendingDeepLinkEvent = null; openEventById(id); }
  else showScreen('events');
}
async function logout() {
  try { await callApi('logout', {}); } catch (e) {}
  clearSession(); myContacts = []; guestMode = false;
  document.getElementById('mobileMenu').classList.add('hidden');
  showScreen('login');
}
function enterGuest() { guestMode = true; showScreen('events'); }

async function requestPasswordReset() {
  const email = document.getElementById('forgot-email').value.trim();
  if (!email) { showBox('forgot-message', 'メールアドレスを入力してください。'); return; }
  setLoading('forgot-spinner', true);
  try {
    const r = await callApi('requestPasswordReset', { email: email });
    showBox('forgot-message', r.message || r.error);
  } catch (e) { showBox('forgot-message', '通信エラーが発生しました。'); }
  finally { setLoading('forgot-spinner', false); }
}
function openChangePassword(forced) {
  ['current-password', 'new-password', 'new-password2'].forEach(function (id) { document.getElementById(id).value = ''; });
  hideBox('change-password-error');
  document.getElementById('change-password-notice').classList.toggle('hidden', !forced);
  document.getElementById('current-password-wrap').classList.toggle('hidden', !!forced);
  document.getElementById('change-password-cancel').classList.toggle('hidden', !!forced);
  document.querySelectorAll('.screen').forEach(function (el) { el.classList.remove('active'); });
  document.getElementById('screen-change-password').classList.add('active');
  updateAuthUI();
}
async function changePassword() {
  hideBox('change-password-error');
  const forced = currentUser && currentUser.mustChangePassword;
  const cur = document.getElementById('current-password').value;
  const n1 = document.getElementById('new-password').value;
  const n2 = document.getElementById('new-password2').value;
  if (!forced && !cur) { showBox('change-password-error', '現在のパスワードを入力してください。'); return; }
  if (n1.length < 8 || !/[A-Za-z]/.test(n1) || !/[0-9]/.test(n1)) { showBox('change-password-error', '8文字以上で、英字と数字を両方含めてください。'); return; }
  if (n1 !== n2) { showBox('change-password-error', '確認用のパスワードが一致しません。'); return; }
  setLoading('pw-spinner', true);
  try {
    const r = await callApi('changePassword', { currentPassword: cur, newPassword: n1 });
    if (r.success) {
      currentUser.mustChangePassword = false;
      saveSession();
      showToast('パスワードを変更しました');
      if (forced) afterLogin(); else showScreen('mypage');
    } else showBox('change-password-error', r.error);
  } catch (e) { showBox('change-password-error', '通信エラーが発生しました。'); }
  finally { setLoading('pw-spinner', false); }
}

// ===================== 公開範囲 =====================
const VIS = {
  private: { label: '🔒 非公開', short: '非公開', cls: 'bg-gray-200 text-gray-600' },
  public: { label: '🌐 全体公開', short: '全体公開', cls: 'bg-green-100 text-green-700' },
  members: { label: '👥 会員限定', short: '会員限定', cls: 'bg-blue-100 text-blue-700' },
  selected: { label: '🎯 指定会員', short: '指定会員', cls: 'bg-purple-100 text-purple-700' }
};
function visChip(v, count) {
  const x = VIS[v] || VIS.private;
  return '<span class="vis-chip ' + x.cls + '">' + x.label + (v === 'selected' && count != null ? '（' + count + '人）' : '') + '</span>';
}

async function loadContacts(force) {
  if (!currentUser) return [];
  if (myContacts.length && !force) return myContacts;
  try {
    const r = await callApi('listContacts', {});
    if (r.success) myContacts = r.contacts;
  } catch (e) {}
  return myContacts;
}

/** 公開範囲セレクタを描画 */
function renderVisSelector(optId, allowedId, vis, allowed) {
  const opt = document.getElementById(optId);
  opt.dataset.vis = vis || 'private';
  opt.dataset.allowed = JSON.stringify(allowed || []);
  opt.innerHTML = Object.keys(VIS).map(function (k) {
    const on = opt.dataset.vis === k;
    return '<button type="button" data-v="' + k + '" class="rounded-lg py-2 text-sm border ' + (on ? 'border-pink-500 bg-pink-50 font-semibold text-pink-700' : 'bg-white') + '">' + VIS[k].label + '</button>';
  }).join('');
  opt.querySelectorAll('button').forEach(function (b) {
    b.onclick = function () { renderVisSelector(optId, allowedId, b.dataset.v, getAllowed(optId)); };
  });
  const box = document.getElementById(allowedId);
  box.classList.toggle('hidden', opt.dataset.vis !== 'selected');
  if (opt.dataset.vis !== 'selected') return;
  if (!myContacts.length) {
    box.innerHTML = '<p class="text-xs text-amber-700 bg-amber-50 rounded-lg p-2">公開相手リストがまだ空です。「公開管理」→「公開相手リスト」で家族や友人の会員番号を登録してください。</p>';
    return;
  }
  const sel = getAllowed(optId);
  const labels = [];
  myContacts.forEach(function (c) { if (labels.indexOf(c.label) < 0) labels.push(c.label); });
  box.innerHTML =
    '<div class="flex flex-wrap gap-1 mb-2">' +
      labels.map(function (l) { return '<button type="button" class="text-xs px-2 py-1 rounded-full bg-pink-100 text-pink-700" data-group="' + escAttr(l) + '">' + escHtml(l) + 'を全員</button>'; }).join('') +
      '<button type="button" class="text-xs px-2 py-1 rounded-full bg-gray-100" data-group="__all">全員</button>' +
      '<button type="button" class="text-xs px-2 py-1 rounded-full bg-gray-100" data-group="__none">選択解除</button>' +
    '</div>' +
    '<div class="max-h-48 overflow-y-auto space-y-1">' +
    myContacts.map(function (c) {
      return '<label class="flex items-center gap-2 text-sm py-1 border-b"><input type="checkbox" class="allow-cb" value="' + escAttr(c.userId) + '"' + (sel.indexOf(c.userId) >= 0 ? ' checked' : '') + '>' +
        '<span class="flex-1">' + escHtml(c.nickname) + ' <span class="text-xs text-gray-400">' + escHtml(c.memberNumber) + (c.memo ? '・' + escHtml(c.memo) : '') + '</span></span>' +
        '<span class="text-xs text-gray-500">' + escHtml(c.label) + '</span></label>';
    }).join('') + '</div>';
  box.querySelectorAll('.allow-cb').forEach(function (cb) {
    cb.onchange = function () { syncAllowed(optId, allowedId); };
  });
  box.querySelectorAll('[data-group]').forEach(function (b) {
    b.onclick = function () {
      const g = b.dataset.group;
      box.querySelectorAll('.allow-cb').forEach(function (cb) {
        const c = myContacts.filter(function (x) { return x.userId === cb.value; })[0];
        if (g === '__all') cb.checked = true;
        else if (g === '__none') cb.checked = false;
        else if (c && c.label === g) cb.checked = true;
      });
      syncAllowed(optId, allowedId);
    };
  });
}
function syncAllowed(optId, allowedId) {
  const ids = [];
  document.querySelectorAll('#' + allowedId + ' .allow-cb').forEach(function (cb) { if (cb.checked) ids.push(cb.value); });
  document.getElementById(optId).dataset.allowed = JSON.stringify(ids);
}
function getAllowed(optId) { try { return JSON.parse(document.getElementById(optId).dataset.allowed || '[]'); } catch (e) { return []; } }
function getVis(optId) { return document.getElementById(optId).dataset.vis || 'private'; }

// ===================== イベント一覧 =====================
function setEventFilter(f) {
  eventFilter = f;
  document.querySelectorAll('.ev-filter').forEach(function (b) {
    b.className = 'ev-filter px-3 py-1.5 rounded-full ' + (b.dataset.f === f ? 'bg-pink-500 text-white' : 'bg-white border');
  });
  renderEventList();
}
async function loadEvents() {
  const list = document.getElementById('events-list');
  list.innerHTML = '<p class="text-sm text-gray-400">読み込み中…</p>';
  try {
    const r = await callApi('listEvents', {});
    if (!r.success) { list.innerHTML = '<p class="text-sm text-red-500">' + escHtml(r.error) + '</p>'; return; }
    allEvents = r.events;
    renderEventList();
  } catch (e) { list.innerHTML = '<p class="text-sm text-red-500">通信エラーが発生しました。</p>'; }
}
function renderEventList() {
  const list = document.getElementById('events-list');
  let evs = allEvents.slice();
  if (eventFilter === 'mine') evs = evs.filter(function (e) { return e.isOwner; });
  if (eventFilter === 'joined') evs = evs.filter(function (e) { return e.isJoined; });
  if (eventFilter === 'shared') evs = evs.filter(function (e) { return !e.isOwner && e.visibility === 'selected'; });
  if (!evs.length) {
    list.innerHTML = '<p class="text-sm text-gray-400 bg-white rounded-xl p-4">' +
      (currentUser ? (eventFilter === 'all' ? 'まだイベントがありません。最初の企画者になりましょう！' : '該当するイベントはありません。') : '現在、全体公開されているイベントはありません。') + '</p>';
    return;
  }
  list.innerHTML = evs.map(renderEventCard).join('');
}
function renderEventCard(ev) {
  const status = ev.isFull ? '<span class="vis-chip bg-gray-200 text-gray-600">募集終了</span>' : '<span class="vis-chip bg-green-100 text-green-700">募集中</span>';
  const cap = ev.capacity ? ev.joinedCount + '/' + ev.capacity + '名' : ev.joinedCount + '名';
  return '<div class="bg-white rounded-2xl shadow p-4 cursor-pointer hover:shadow-md transition" onclick="openEventById(\'' + ev.eventId + '\')">' +
    '<div class="flex justify-between items-start gap-2"><h3 class="font-bold">' + (ev.hasImage ? '🖼 ' : '') + escHtml(ev.title) + '</h3><div class="flex gap-1 flex-wrap justify-end">' + status +
    (ev.isOwner ? visChip(ev.visibility, (ev.allowedUserIds || []).length) : (ev.visibility === 'selected' ? '<span class="vis-chip bg-purple-100 text-purple-700">🎯 あなた宛て</span>' : '')) + '</div></div>' +
    '<p class="text-sm text-gray-600 mt-1 line-clamp-2">' + escHtml(ev.description || '') + '</p>' +
    '<div class="flex flex-wrap gap-3 mt-2 text-xs text-gray-500">' +
      '<span>📅 ' + formatDate(ev.eventDate) + (ev.startTime ? ' ' + escHtml(ev.startTime) : '') + '</span>' +
      '<span>📍 ' + escHtml(ev.location || '未定') + '</span><span>💰 ' + escHtml(ev.budget || '未定') + '</span><span>👥 ' + cap + '</span>' +
      (ev.isJoined ? '<span class="text-pink-600 font-semibold">✓ 参加予定</span>' : '') +
    '</div><p class="text-xs text-gray-400 mt-2">企画者: ' + escHtml(ev.organizerNickname) + '</p></div>';
}

// ===================== イベント詳細 =====================
async function openEventById(eventId) {
  let ev = allEvents.filter(function (e) { return e.eventId === eventId; })[0];
  if (!ev) {
    try {
      const r = await callApi('getEvent', { eventId: eventId });
      if (!r.success) {
        if (r.needLogin) {
          pendingDeepLinkEvent = eventId;
          showToast(r.error);
          showScreen('login');
        } else { showToast(r.error); showScreen(currentUser || guestMode ? 'events' : 'login'); }
        return;
      }
      ev = r.event;
      allEvents.push(ev);
    } catch (e) { showToast('通信エラーが発生しました。'); return; }
  }
  renderEventDetail(ev);
  document.querySelectorAll('.screen').forEach(function (el) { el.classList.remove('active'); });
  document.getElementById('screen-event-detail').classList.add('active');
  updateAuthUI();
  window.scrollTo(0, 0);
  loadEventParticipants(eventId);
  if (ev.hasImage) loadEventImage(eventId);
}

function videoEmbed(url) {
  if (!url) return '';
  let m = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,})/);
  if (m) return '<iframe class="w-full aspect-video rounded-xl" src="https://www.youtube.com/embed/' + m[1] + '?rel=0" allow="autoplay; encrypted-media" allowfullscreen></iframe>';
  m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/);
  if (m) return '<iframe class="w-full aspect-video rounded-xl" src="https://drive.google.com/file/d/' + m[1] + '/preview" allow="autoplay" allowfullscreen></iframe>';
  return '<video class="w-full rounded-xl" src="' + escAttr(url) + '" controls playsinline muted loop></video>';
}

function renderEventDetail(ev) {
  const canEdit = currentUser && (ev.isOwner || currentUser.isAdmin);
  const cap = ev.capacity ? '定員 ' + ev.joinedCount + ' / ' + ev.capacity + '名' : '参加 ' + ev.joinedCount + '名（定員なし）';
  let joinBtn = '';
  if (!currentUser) joinBtn = '<button onclick="pendingDeepLinkEvent=\'' + ev.eventId + '\';showScreen(\'login\')" class="btn-primary w-full">ログインして参加する</button>';
  else if (ev.isFull && !ev.isJoined) joinBtn = '<button disabled class="btn-primary w-full">募集を終了しました</button>';
  else joinBtn = '<button onclick="openJoinEventModal(\'' + ev.eventId + '\')" class="btn-primary w-full">' + (ev.isJoined ? '参加人数を変更' : '参加する') + '</button>' +
    (ev.isJoined ? '<button onclick="leaveEvent(\'' + ev.eventId + '\')" class="w-full border border-pink-300 text-pink-600 rounded-lg py-2 font-semibold mt-2">参加を取り消す</button>' : '');

  const hasGeo = ev.lat !== '' && ev.lat != null && !isNaN(ev.lat);
  const earth = (ev.location || hasGeo) ?
    '<div class="bg-sky-50 rounded-xl p-3 mt-4 text-sm">' +
      '<p class="font-semibold mb-2">🌍 Google Earth</p><div class="flex flex-wrap gap-2">' +
      '<a class="btn-sub text-xs" target="_blank" rel="noopener" href="' + (hasGeo ? 'https://earth.google.com/web/@' + ev.lat + ',' + ev.lng + ',300a,1500d,35y,0h,60t,0r' : 'https://earth.google.com/web/search/' + encodeURIComponent(ev.location)) + '">Google Earthで見る</a>' +
      (hasGeo ? '<button class="btn-sub text-xs" onclick="downloadKml(\'' + ev.eventId + '\')">Earth Studio用KML</button>' : '') +
      '<a class="btn-sub text-xs" target="_blank" rel="noopener" href="https://earth.google.com/studio/">Earth Studioを開く</a>' +
      '<a class="btn-sub text-xs" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(hasGeo ? ev.lat + ',' + ev.lng : ev.location) + '">地図</a>' +
      '</div>' + (hasGeo ? '' : '<p class="text-xs text-gray-400 mt-1">座標が未取得のためKMLは出せません（編集して保存すると取得します）</p>') +
    '</div>' : '';

  document.getElementById('event-detail-content').innerHTML =
    '<div id="event-detail-image" class="mb-3"></div>' +
    (ev.videoUrl ? '<div class="mb-3">' + videoEmbed(ev.videoUrl) + '</div>' : '') +
    '<div class="flex justify-between items-start mb-2 gap-2"><h2 class="text-lg font-bold">' + escHtml(ev.title) + '</h2>' +
      (ev.isFull ? '<span class="vis-chip bg-gray-200 text-gray-600">募集終了</span>' : '<span class="vis-chip bg-green-100 text-green-700">募集中</span>') + '</div>' +
    (ev.isOwner ? '<div class="flex items-center gap-2 mb-3">' + visChip(ev.visibility, (ev.allowedUserIds || []).length) +
      '<button onclick="openVisModal(\'' + ev.eventId + '\')" class="text-xs text-pink-600 hover:underline">公開範囲を変更</button></div>' : '') +
    '<div class="flex flex-wrap gap-2 mb-3">' +
      '<button onclick="openShareModal(\'' + ev.eventId + '\')" class="text-sm rounded-lg px-3 py-1.5 text-white font-semibold" style="background:#06C755">共有（LINE）</button>' +
      '<button onclick="speakEvent(\'' + ev.eventId + '\')" class="btn-sub text-sm">🔊 読み上げ</button>' +
      (currentUser ? '<button onclick="speakEventAi(\'' + ev.eventId + '\')" class="btn-sub text-sm">🎙 AIナレーション</button>' : '') +
      (canEdit ? '<button onclick="openEventForm(\'' + ev.eventId + '\')" class="btn-sub text-sm">編集</button><button onclick="deleteEvent(\'' + ev.eventId + '\')" class="btn-sub text-sm text-red-500">削除</button>' : '') +
    '</div>' +
    '<p class="text-sm text-gray-700 mb-3 whitespace-pre-wrap">' + escHtml(ev.description || '') + '</p>' +
    '<div class="text-sm text-gray-600 space-y-1 mb-4">' +
      '<p>📅 ' + formatDate(ev.eventDate) + (ev.startTime ? ' ' + escHtml(ev.startTime) + '〜' : '') + '</p>' +
      '<p>📍 ' + escHtml(ev.location || '未定') + '</p><p>💰 ' + escHtml(ev.budget || '未定') + '</p><p>👥 ' + cap + '</p>' +
      '<p>⏰ 募集期限: ' + (ev.deadline ? escHtml(formatDateTime(ev.deadline)) + ' まで' : 'なし') + '</p>' +
      '<p>企画者: ' + escHtml(ev.organizerNickname) + '</p></div>' +
    joinBtn + earth;
}

async function loadEventImage(eventId) {
  const box = document.getElementById('event-detail-image');
  box.innerHTML = '<div class="h-40 bg-gray-100 rounded-xl animate-pulse"></div>';
  try {
    const r = await callApi('getEventImage', { eventId: eventId });
    box.innerHTML = r.success ? '<img src="' + r.dataUrl + '" class="w-full max-h-80 object-contain rounded-xl bg-gray-50" alt="イベント画像">' : '';
  } catch (e) { box.innerHTML = ''; }
}

async function loadEventParticipants(eventId) {
  const list = document.getElementById('event-participants-list');
  list.innerHTML = '<p class="text-gray-400">読み込み中…</p>';
  try {
    const r = await callApi('getEventParticipants', { eventId: eventId });
    if (!r.success) { list.innerHTML = '<p class="text-red-500">' + escHtml(r.error) + '</p>'; return; }
    if (!r.participants.length) { list.innerHTML = '<p class="text-gray-400">まだ参加者がいません。</p>'; return; }
    list.innerHTML = r.participants.map(function (p) {
      const size = p.partySize > 1 ? '（' + p.partySize + '名）' : '';
      if (!currentUser) return '<div class="border-b pb-2">' + escHtml(p.nickname) + size + '</div>';
      return '<details class="border-b pb-2 group"><summary class="flex justify-between items-center cursor-pointer"><span>' + escHtml(p.nickname) + size + '</span><span class="text-gray-400 text-xs group-open:rotate-180 transition-transform">▼</span></summary>' +
        '<div class="mt-2 pl-1 text-xs text-gray-500 space-y-1"><p>会員番号: ' + escHtml(p.memberNumber) + '</p>' +
        (p.snsLink ? '<p>SNS: <a href="' + escAttr(p.snsLink) + '" target="_blank" rel="noopener" class="text-pink-600 break-all">' + escHtml(p.snsLink) + '</a></p>' : '<p>SNS: 未登録</p>') + '</div></details>';
    }).join('') + '<p class="text-xs text-gray-400 pt-2">合計参加人数: ' + r.totalJoined + '名</p>';
  } catch (e) { list.innerHTML = '<p class="text-red-500">通信エラーが発生しました。</p>'; }
}

function openJoinEventModal(eventId) {
  const ev = allEvents.filter(function (e) { return e.eventId === eventId; })[0];
  document.getElementById('join-event-id').value = eventId;
  const size = document.getElementById('join-party-size');
  size.value = 1;
  const note = document.getElementById('join-event-capacity-note');
  if (ev && ev.capacity) {
    const rem = Math.max(0, ev.capacity - ev.joinedCount);
    note.textContent = '残り受付可能人数: ' + rem + '名' + (ev.isJoined ? '（現在の登録分を含めず）' : '');
  } else note.textContent = '定員の設定はありません。';
  openModal('join-event-modal');
}
async function refreshEvent(eventId) {
  try {
    const r = await callApi('getEvent', { eventId: eventId });
    if (r.success) {
      allEvents = allEvents.filter(function (e) { return e.eventId !== eventId; }).concat([r.event]);
      openEventById(eventId);
    }
  } catch (e) {}
}
async function confirmJoinEvent() {
  const id = document.getElementById('join-event-id').value;
  const n = parseInt(document.getElementById('join-party-size').value, 10) || 1;
  try {
    const r = await callApi('joinEvent', { eventId: id, partySize: n });
    if (r.success) { showToast('参加登録しました！'); closeModal('join-event-modal'); refreshEvent(id); }
    else showToast(r.error);
  } catch (e) { showToast('通信エラーが発生しました。'); }
}
async function leaveEvent(id) {
  if (!confirm('参加を取り消しますか？')) return;
  try {
    const r = await callApi('leaveEvent', { eventId: id });
    if (r.success) { showToast('参加を取り消しました'); refreshEvent(id); } else showToast(r.error);
  } catch (e) { showToast('通信エラーが発生しました。'); }
}
async function deleteEvent(id) {
  if (!confirm('このイベントを削除しますか？参加登録や画像も削除されます。')) return;
  try {
    const r = await callApi('deleteEvent', { eventId: id });
    if (r.success) { showToast('削除しました'); allEvents = allEvents.filter(function (e) { return e.eventId !== id; }); showScreen('events'); }
    else showToast(r.error);
  } catch (e) { showToast('通信エラーが発生しました。'); }
}

// ===== Earth Studio 用 KML =====
function downloadKml(eventId) {
  const ev = allEvents.filter(function (e) { return e.eventId === eventId; })[0];
  if (!ev || ev.lat === '' || ev.lat == null) return;
  const x = function (s) { return String(s || '').replace(/[<>&'"]/g, function (c) { return { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]; }); };
  const kml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">\n<Document>\n' +
    '<name>' + x(ev.title) + '</name>\n' +
    '<LookAt><longitude>' + ev.lng + '</longitude><latitude>' + ev.lat + '</latitude><altitude>0</altitude><heading>0</heading><tilt>60</tilt><range>1500</range><altitudeMode>relativeToGround</altitudeMode></LookAt>\n' +
    '<Placemark><name>' + x(ev.title) + '</name><description>' + x((ev.eventDate || '') + ' ' + (ev.location || '')) + '</description>' +
    '<Point><coordinates>' + ev.lng + ',' + ev.lat + ',0</coordinates></Point></Placemark>\n' +
    '</Document>\n</kml>\n';
  const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'machi-machi_' + ev.eventId + '.kml';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  showToast('KMLを保存しました。Earth Studio の「Import KML」で読み込めます');
}

// ===================== イベント作成・編集 =====================
async function openEventForm(eventId) {
  if (!currentUser) { showScreen('login'); return; }
  await loadContacts();
  const ev = eventId ? allEvents.filter(function (e) { return e.eventId === eventId; })[0] : null;
  document.getElementById('event-form-id').value = eventId || '';
  document.getElementById('event-form-title').textContent = ev ? 'イベント編集' : 'イベント企画';
  const set = function (id, v) { document.getElementById(id).value = v == null ? '' : v; };
  set('event-form-title-input', ev ? ev.title : '');
  set('event-form-description', ev ? ev.description : '');
  set('event-form-date', ev ? ev.eventDate : '');
  set('event-form-time', ev ? ev.startTime : '');
  set('event-form-location', ev ? ev.location : '');
  set('event-form-budget', ev ? ev.budget : '');
  set('event-form-capacity', ev ? ev.capacity : '');
  set('event-form-deadline', ev ? toLocalInput(ev.deadline) : '');
  set('event-form-video', ev ? ev.videoUrl : '');
  set('event-form-lat', ev ? ev.lat : '');
  set('event-form-lng', ev ? ev.lng : '');
  set('event-form-image-id', '');
  document.getElementById('event-form-image-id').dataset.keep = ev && ev.hasImage ? '1' : '';
  document.getElementById('event-photo-input').value = '';
  document.getElementById('event-photo-preview').classList.add('hidden');
  document.getElementById('event-photo-remove').classList.toggle('hidden', !(ev && ev.hasImage));
  document.getElementById('event-photo-status').textContent = ev && ev.hasImage ? '画像が登録されています' : '';
  document.getElementById('event-form-geo').textContent = ev && ev.lat !== '' && ev.lat != null ? '📌 座標取得済み（' + Number(ev.lat).toFixed(4) + ', ' + Number(ev.lng).toFixed(4) + '）' : '保存時に地図の座標（Google Earth Studio 用）を自動で取得します';
  renderVisSelector('event-form-vis', 'event-form-allowed', ev ? ev.visibility : 'private', ev ? ev.allowedUserIds : []);
  openModal('event-form-modal');
}
function closeEventForm() { stopAllVoice(); closeModal('event-form-modal'); }
function clearLatLng() {
  document.getElementById('event-form-lat').value = '';
  document.getElementById('event-form-lng').value = '';
  document.getElementById('event-form-geo').textContent = '保存時に地図の座標（Google Earth Studio 用）を自動で取得します';
}
function removeEventPhoto() {
  document.getElementById('event-form-image-id').value = '';
  document.getElementById('event-form-image-id').dataset.keep = '';
  document.getElementById('event-form-image-id').dataset.removed = '1';
  document.getElementById('event-photo-preview').classList.add('hidden');
  document.getElementById('event-photo-remove').classList.add('hidden');
  document.getElementById('event-photo-status').textContent = '画像を外しました（保存で確定）';
}

/** 画像を縮小して base64 に */
function resizeImage(file, maxSide, quality) {
  return new Promise(function (resolve, reject) {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = function () {
      let w = img.width, h = img.height;
      const s = Math.min(1, maxSide / Math.max(w, h));
      w = Math.round(w * s); h = Math.round(h * s);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      const dataUrl = c.toDataURL('image/jpeg', quality);
      resolve({ dataUrl: dataUrl, base64: dataUrl.split(',')[1], mimeType: 'image/jpeg' });
    };
    img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('画像を読み込めませんでした')); };
    img.src = url;
  });
}

async function onEventPhotoSelected(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  const st = document.getElementById('event-photo-status');
  const saveBtn = document.getElementById('event-form-save');
  st.innerHTML = '<span class="spinner" style="width:12px;height:12px"></span> AIが写真を読み取っています…（10〜30秒）';
  saveBtn.disabled = true;
  try {
    const img = await resizeImage(file, 1600, 0.85);
    const prev = document.getElementById('event-photo-preview');
    prev.src = img.dataUrl; prev.classList.remove('hidden');
    const r = await callApi('analyzeEventImage', Object.assign({ imageBase64: img.base64, mimeType: img.mimeType }, aiParams()));
    if (!r.success) { st.innerHTML = '<span class="text-red-500">' + escHtml(r.error) + '</span>'; return; }
    document.getElementById('event-form-image-id').value = r.imageFileId || '';
    document.getElementById('event-form-image-id').dataset.removed = '';
    document.getElementById('event-photo-remove').classList.remove('hidden');
    const f = r.fields || {};
    const fill = function (id, v, onlyEmpty) {
      if (!v) return;
      const el = document.getElementById(id);
      if (onlyEmpty && el.value) return;
      el.value = v;
      el.classList.add('ring-2', 'ring-pink-300');
      setTimeout(function () { el.classList.remove('ring-2', 'ring-pink-300'); }, 2500);
    };
    fill('event-form-title-input', f.title);
    fill('event-form-description', f.description);
    if (/^\d{4}-\d{2}-\d{2}$/.test(f.eventDate || '')) fill('event-form-date', f.eventDate);
    if (/^\d{1,2}:\d{2}$/.test(f.startTime || '')) fill('event-form-time', ('0' + f.startTime).slice(-5));
    if (f.location) { fill('event-form-location', f.location); clearLatLng(); }
    fill('event-form-budget', f.budget);
    if (f.capacity && !isNaN(parseInt(f.capacity, 10))) fill('event-form-capacity', parseInt(f.capacity, 10));
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(f.deadline || '')) fill('event-form-deadline', f.deadline.slice(0, 16));
    st.innerHTML = '<span class="text-green-700">✓ 読み取りました。内容を確認して必要なら直してください。</span>' +
      (f.note ? '<br><span class="text-amber-700">メモ: ' + escHtml(f.note) + '</span>' : '') +
      '<br><span class="text-gray-400">使用モデル: ' + escHtml(r.model || '') + '</span>';
  } catch (e) {
    st.innerHTML = '<span class="text-red-500">読み取りに失敗しました: ' + escHtml(e.message) + '</span>';
  } finally { saveBtn.disabled = false; }
}

async function submitEventForm() {
  const eventId = document.getElementById('event-form-id').value;
  const imgEl = document.getElementById('event-form-image-id');
  const deadlineRaw = document.getElementById('event-form-deadline').value;
  const payload = {
    title: document.getElementById('event-form-title-input').value.trim(),
    description: document.getElementById('event-form-description').value.trim(),
    eventDate: document.getElementById('event-form-date').value,
    startTime: document.getElementById('event-form-time').value,
    location: document.getElementById('event-form-location').value.trim(),
    budget: document.getElementById('event-form-budget').value.trim(),
    capacity: document.getElementById('event-form-capacity').value.trim(),
    deadline: deadlineRaw ? new Date(deadlineRaw).toISOString() : '',
    videoUrl: document.getElementById('event-form-video').value.trim(),
    lat: document.getElementById('event-form-lat').value,
    lng: document.getElementById('event-form-lng').value,
    visibility: getVis('event-form-vis'),
    allowedUserIds: getAllowed('event-form-vis')
  };
  if (imgEl.value) payload.imageFileId = imgEl.value;
  else if (imgEl.dataset.removed === '1') payload.imageFileId = '';
  if (!payload.title) { showToast('タイトルを入力してください'); return; }
  if (payload.visibility === 'selected' && !payload.allowedUserIds.length) { showToast('公開する相手を1人以上選んでください'); return; }
  stopAllVoice();
  setLoading('event-form-spinner', true);
  try {
    const r = eventId ? await callApi('updateEvent', Object.assign({ eventId: eventId }, payload)) : await callApi('createEvent', payload);
    if (r.success) {
      showToast(r.message || '保存しました');
      closeModal('event-form-modal');
      imgEl.dataset.removed = '';
      await loadEvents();
      openEventById(r.eventId || eventId);
    } else showToast(r.error);
  } catch (e) { showToast('通信エラーが発生しました。'); }
  finally { setLoading('event-form-spinner', false); }
}

// ===================== 公開範囲モーダル =====================
async function openVisModal(eventId) {
  await loadContacts();
  const ev = allEvents.filter(function (e) { return e.eventId === eventId; })[0] ||
    (window._myEvents || []).filter(function (e) { return e.eventId === eventId; })[0];
  if (!ev) return;
  document.getElementById('vis-modal-event-id').value = eventId;
  document.getElementById('vis-modal-title').textContent = ev.title;
  renderVisSelector('vis-modal-options', 'vis-modal-allowed', ev.visibility, ev.allowedUserIds || []);
  openModal('vis-modal');
}
function closeVisModal() { closeModal('vis-modal'); }
async function saveVisModal() {
  const id = document.getElementById('vis-modal-event-id').value;
  const vis = getVis('vis-modal-options');
  const allowed = getAllowed('vis-modal-options');
  if (vis === 'selected' && !allowed.length) { showToast('公開する相手を1人以上選んでください'); return; }
  setLoading('vis-modal-spinner', true);
  const ok = await applyVisibility(id, vis, allowed);
  setLoading('vis-modal-spinner', false);
  if (ok) {
    closeVisModal();
    if (document.getElementById('screen-event-detail').classList.contains('active')) openEventById(id);
    if (document.getElementById('screen-sharing').classList.contains('active')) renderMyEventsForSharing();
  }
}
async function applyVisibility(eventId, vis, allowed) {
  try {
    const r = await callApi('setEventVisibility', { eventId: eventId, visibility: vis, allowedUserIds: allowed });
    if (!r.success) { showToast(r.error); return false; }
    [allEvents, window._myEvents || []].forEach(function (arr) {
      arr.forEach(function (e) { if (e.eventId === eventId) { e.visibility = r.visibility; e.allowedUserIds = r.allowedUserIds; } });
    });
    showToast('公開範囲を「' + VIS[r.visibility].short + '」にしました');
    return true;
  } catch (e) { showToast('通信エラーが発生しました。'); return false; }
}

// ===================== 公開管理画面 =====================
function switchShareTab(tab) {
  const ev = tab === 'events';
  document.getElementById('share-panel-events').classList.toggle('hidden', !ev);
  document.getElementById('share-panel-contacts').classList.toggle('hidden', ev);
  document.getElementById('share-tab-events').className = 'flex-1 py-2 text-sm font-semibold border-b-2 ' + (ev ? 'text-pink-600 border-pink-500' : 'text-gray-400 border-transparent');
  document.getElementById('share-tab-contacts').className = 'flex-1 py-2 text-sm font-semibold border-b-2 ' + (!ev ? 'text-pink-600 border-pink-500' : 'text-gray-400 border-transparent');
}
async function loadMyEventsForSharing() {
  const list = document.getElementById('my-events-list');
  list.innerHTML = '<p class="text-sm text-gray-400">読み込み中…</p>';
  try {
    const r = await callApi('listMyEvents', {});
    if (!r.success) { list.innerHTML = '<p class="text-sm text-red-500">' + escHtml(r.error) + '</p>'; return; }
    window._myEvents = r.events;
    r.events.forEach(function (e) {
      if (!allEvents.some(function (a) { return a.eventId === e.eventId; })) allEvents.push(e);
    });
    renderMyEventsForSharing();
  } catch (e) { list.innerHTML = '<p class="text-sm text-red-500">通信エラーが発生しました。</p>'; }
}
function renderMyEventsForSharing() {
  const list = document.getElementById('my-events-list');
  const evs = window._myEvents || [];
  if (!evs.length) { list.innerHTML = '<p class="text-sm text-gray-400 bg-white rounded-xl p-4">まだ企画したイベントはありません。</p>'; return; }
  const nameOf = {};
  myContacts.forEach(function (c) { nameOf[c.userId] = c.nickname; });
  list.innerHTML = evs.map(function (ev) {
    const isPrivate = ev.visibility === 'private';
    const who = ev.visibility === 'selected' ? (ev.allowedUserIds || []).map(function (id) { return nameOf[id] || '?'; }).join('、') : '';
    return '<div class="bg-white rounded-2xl shadow p-4">' +
      '<div class="flex justify-between items-start gap-2 mb-1"><button class="font-bold text-left hover:text-pink-600" onclick="openEventById(\'' + ev.eventId + '\')">' + escHtml(ev.title) + '</button>' + visChip(ev.visibility, (ev.allowedUserIds || []).length) + '</div>' +
      '<p class="text-xs text-gray-500 mb-2">📅 ' + formatDate(ev.eventDate) + '　👥 参加 ' + ev.joinedCount + '名</p>' +
      (who ? '<p class="text-xs text-purple-700 mb-2">公開先: ' + escHtml(who) + '</p>' : '') +
      '<div class="flex flex-wrap gap-2">' +
        '<button onclick="quickToggle(\'' + ev.eventId + '\')" class="text-xs rounded-lg px-3 py-1.5 font-semibold ' + (isPrivate ? 'bg-pink-500 text-white' : 'bg-gray-700 text-white') + '">' + (isPrivate ? '公開する' : '非公開にする') + '</button>' +
        '<button onclick="openVisModal(\'' + ev.eventId + '\')" class="btn-sub text-xs">公開範囲を選ぶ</button>' +
        '<button onclick="openShareModal(\'' + ev.eventId + '\')" class="text-xs rounded-lg px-3 py-1.5 text-white font-semibold" style="background:#06C755">LINE共有</button>' +
      '</div></div>';
  }).join('');
}
/** ワンタップ切替：非公開 ⇔ 前回の公開範囲（初回は指定会員→相手がいなければ会員限定） */
async function quickToggle(eventId) {
  const ev = (window._myEvents || []).filter(function (e) { return e.eventId === eventId; })[0];
  if (!ev) return;
  const lastKey = 'machimachi_lastvis_' + eventId;
  if (ev.visibility !== 'private') {
    localStorage.setItem(lastKey, ev.visibility);
    if (await applyVisibility(eventId, 'private')) renderMyEventsForSharing();
    return;
  }
  let next = localStorage.getItem(lastKey);
  if (!next) { openVisModal(eventId); return; }
  if (next === 'selected' && !(ev.allowedUserIds || []).length) { openVisModal(eventId); return; }
  if (await applyVisibility(eventId, next, ev.allowedUserIds || [])) renderMyEventsForSharing();
}

function renderContacts() {
  const list = document.getElementById('contacts-list');
  if (!myContacts.length) { list.innerHTML = '<p class="text-sm text-gray-400 bg-white rounded-xl p-4">まだ登録がありません。家族や友人の会員番号を追加してください。</p>'; return; }
  const groups = {};
  myContacts.forEach(function (c) { (groups[c.label] = groups[c.label] || []).push(c); });
  list.innerHTML = Object.keys(groups).map(function (g) {
    return '<div class="bg-white rounded-2xl shadow p-4"><p class="text-sm font-bold text-pink-600 mb-2">' + escHtml(g) + '（' + groups[g].length + '人）</p>' +
      groups[g].map(function (c) {
        return '<div class="flex items-center gap-2 py-2 border-b last:border-0 text-sm">' +
          '<div class="flex-1"><p class="font-semibold">' + escHtml(c.nickname) + '</p><p class="text-xs text-gray-400">' + escHtml(c.memberNumber) + (c.memo ? '・' + escHtml(c.memo) : '') + '</p></div>' +
          '<select class="border rounded px-1 py-1 text-xs" onchange="updateContact(\'' + c.contactId + '\', {label:this.value})">' +
            ['家族', '友人', '仲間', 'その他'].map(function (l) { return '<option' + (l === c.label ? ' selected' : '') + '>' + l + '</option>'; }).join('') + '</select>' +
          '<button onclick="editContactMemo(\'' + c.contactId + '\')" class="text-xs text-gray-500">メモ</button>' +
          '<button onclick="removeContact(\'' + c.contactId + '\')" class="text-xs text-red-500">削除</button></div>';
      }).join('') + '</div>';
  }).join('');
}
async function addContact() {
  const nums = document.getElementById('contact-add-numbers').value.trim();
  const msg = document.getElementById('contact-add-msg');
  if (!nums) { msg.innerHTML = '<span class="text-red-500">会員番号を入力してください</span>'; return; }
  setLoading('contact-add-spinner', true);
  try {
    const r = await callApi('addContact', { memberNumbers: nums, label: document.getElementById('contact-add-label').value, memo: document.getElementById('contact-add-memo').value.trim() });
    if (r.success) {
      msg.innerHTML = '<span class="text-green-700">✓ 追加: ' + escHtml(r.added.join('、')) + '</span>' + (r.notFound.length ? '<br><span class="text-amber-600">見つからない: ' + escHtml(r.notFound.join('、')) + '</span>' : '');
      document.getElementById('contact-add-numbers').value = '';
      document.getElementById('contact-add-memo').value = '';
      await loadContacts(true); renderContacts();
    } else msg.innerHTML = '<span class="text-red-500">' + escHtml(r.error) + '</span>';
  } catch (e) { msg.innerHTML = '<span class="text-red-500">通信エラーが発生しました。</span>'; }
  finally { setLoading('contact-add-spinner', false); }
}
async function updateContact(id, upd) {
  try {
    const r = await callApi('updateContact', Object.assign({ contactId: id }, upd));
    if (r.success) { await loadContacts(true); renderContacts(); showToast('更新しました'); } else showToast(r.error);
  } catch (e) { showToast('通信エラーが発生しました。'); }
}
function editContactMemo(id) {
  const c = myContacts.filter(function (x) { return x.contactId === id; })[0];
  const m = prompt('メモ（例：妹、山歩き仲間）', c ? c.memo : '');
  if (m !== null) updateContact(id, { memo: m });
}
async function removeContact(id) {
  if (!confirm('この相手を公開相手リストから削除しますか？\n指定会員として公開していたイベントからも外れます。')) return;
  try {
    const r = await callApi('removeContact', { contactId: id });
    if (r.success) { await loadContacts(true); renderContacts(); showToast('削除しました'); } else showToast(r.error);
  } catch (e) { showToast('通信エラーが発生しました。'); }
}

// ===================== 共有（LINE など） =====================
let shareData = null;
function eventShareUrl(eventId) {
  return location.origin + location.pathname.replace(/index\.html$/, '') + '?event=' + encodeURIComponent(eventId);
}
function openShareModal(eventId) {
  const ev = allEvents.filter(function (e) { return e.eventId === eventId; })[0];
  if (!ev) return;
  const url = eventShareUrl(eventId);
  const text = '【machi-machi】' + ev.title + '\n📅 ' + formatDate(ev.eventDate) + (ev.startTime ? ' ' + ev.startTime : '') + '\n📍 ' + (ev.location || '未定') + '\n' + url;
  openShareSheet(text, url, ev.title);
  const warn = document.getElementById('share-warning');
  let w = '';
  if (ev.isOwner) {
    if (ev.visibility === 'private') w = '⚠ このイベントは「非公開」です。送った相手は見られません。<button class="underline font-semibold" onclick="closeShareModal();openVisModal(\'' + eventId + '\')">公開範囲を変更</button>';
    else if (ev.visibility === 'members') w = '相手が会員でログインすると見られます。';
    else if (ev.visibility === 'selected') w = '公開相手リストで選んだ人だけが、ログインすると見られます。';
    else w = '全体公開：リンクを知っている人は誰でも見られます。';
  }
  warn.innerHTML = w;
  warn.classList.toggle('hidden', !w);
}
function openShareSheet(text, url, title) {
  shareData = { text: text, url: url, title: title };
  document.getElementById('share-preview').textContent = text;
  document.getElementById('share-line').href = 'https://line.me/R/msg/text/?' + encodeURIComponent(text);
  document.getElementById('share-native').classList.toggle('hidden', !navigator.share);
  document.getElementById('share-warning').classList.add('hidden');
  openModal('share-modal');
}
function closeShareModal() { closeModal('share-modal'); }
function copyShareText() { if (shareData) copyText(shareData.text); }
function nativeShare() {
  if (!shareData || !navigator.share) return;
  navigator.share({ title: shareData.title, text: shareData.text }).catch(function () {});
}
function shareMemberNumber() {
  const appUrl = location.origin + location.pathname.replace(/index\.html$/, '');
  openShareSheet('machi-machi の会員番号は ' + currentUser.memberNumber + ' です。公開相手リストに追加してね。\n' + appUrl, appUrl, 'machi-machi 会員番号');
}

// ===================== イベントマッチ =====================
function renderContactQuickPick() {
  const box = document.getElementById('contact-quick-pick');
  loadContacts().then(function () {
    if (!myContacts.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<span class="text-xs text-gray-400 mr-1">公開相手から:</span>' + myContacts.map(function (c) {
      return '<button type="button" class="text-xs px-2 py-0.5 rounded-full bg-pink-100 text-pink-700" onclick="addPartnerNo(\'' + escAttr(c.memberNumber) + '\')">' + escHtml(c.nickname) + '</button>';
    }).join('');
  });
}
function addPartnerNo(no) {
  const el = document.getElementById('match-partner-membernumber');
  const list = el.value.split(/[,、\s]+/).filter(Boolean);
  if (list.indexOf(no) < 0) list.push(no);
  el.value = list.join(', ');
  resetPartnerLookup();
}
function resetPartnerLookup() {
  resolvedPartners = [];
  document.getElementById('partner-lookup-result').innerHTML = '';
  document.getElementById('generate-plan-btn').disabled = true;
  document.getElementById('manual-create-btn').disabled = true;
}
function updateAiModeNote() {
  const p = getAiPref();
  const m = AI_MODES.filter(function (x) { return x.key === p.aiMode; })[0] || AI_MODES[0];
  const t = THINKING.filter(function (x) { return x.key === p.thinkingLevel; })[0] || THINKING[0];
  document.getElementById('ai-mode-note').textContent = 'AI: ' + m.label + '／思考レベル: ' + t.label + '（マイページで変更）';
}
function switchPlanTab(tab) {
  const ai = tab === 'ai';
  document.getElementById('plan-panel-ai').classList.toggle('hidden', !ai);
  document.getElementById('plan-panel-manual').classList.toggle('hidden', ai);
  document.getElementById('plan-tab-ai').className = 'flex-1 py-2 text-sm font-semibold border-b-2 ' + (ai ? 'text-pink-600 border-pink-500' : 'text-gray-400 border-transparent');
  document.getElementById('plan-tab-manual').className = 'flex-1 py-2 text-sm font-semibold border-b-2 ' + (!ai ? 'text-pink-600 border-pink-500' : 'text-gray-400 border-transparent');
  if (!ai && !document.getElementById('manual-schedule-list').children.length) addScheduleRow('manual-schedule-list');
}
function addScheduleRow(listId, time, activity) {
  const row = document.createElement('div');
  row.className = 'flex gap-2';
  row.innerHTML = '<input class="inp !w-24 text-sm sch-time" placeholder="10:00" value="' + escAttr(time || '') + '">' +
    '<input class="inp flex-1 text-sm sch-act" placeholder="内容" value="' + escAttr(activity || '') + '">' +
    '<button type="button" onclick="this.parentElement.remove()" class="text-gray-400 hover:text-red-500 px-1">✕</button>';
  document.getElementById(listId).appendChild(row);
}
function collectSchedule(listId) {
  const out = [];
  document.querySelectorAll('#' + listId + ' > div').forEach(function (r) {
    const t = r.querySelector('.sch-time').value.trim(), a = r.querySelector('.sch-act').value.trim();
    if (t || a) out.push({ time: t, activity: a });
  });
  return out;
}
function splitHighlights(s) { return s ? s.split(/[,、]/).map(function (x) { return x.trim(); }).filter(Boolean) : []; }

async function lookupPartner() {
  const nums = document.getElementById('match-partner-membernumber').value.trim();
  const box = document.getElementById('partner-lookup-result');
  box.innerHTML = '';
  if (!nums) { showToast('相手の会員番号を入力してください'); return; }
  setLoading('lookup-spinner', true);
  try {
    const r = await callApi('findUsersByMemberNumbers', { memberNumbers: nums });
    if (r.success) {
      resolvedPartners = r.users;
      let h = '<span class="text-green-700">✓ ' + r.users.map(function (u) { return escHtml(u.nickname) + '（' + escHtml(u.memberNumber) + '）'; }).join('、') + ' さんが見つかりました</span>';
      if (r.notFound && r.notFound.length) h += '<br><span class="text-amber-600">※見つかりませんでした: ' + r.notFound.map(escHtml).join('、') + '</span>';
      box.innerHTML = h;
      document.getElementById('generate-plan-btn').disabled = false;
      document.getElementById('manual-create-btn').disabled = false;
    } else { box.innerHTML = '<span class="text-red-500">' + escHtml(r.error) + '</span>'; }
  } catch (e) { box.innerHTML = '<span class="text-red-500">通信エラーが発生しました。</span>'; }
  finally { setLoading('lookup-spinner', false); }
}
async function generateDatePlan() {
  hideBox('generate-plan-error');
  if (!resolvedPartners.length) { showToast('先に相手の会員番号を確認してください'); return; }
  stopAllVoice();
  const pref = {
    genre: document.getElementById('match-genre').value.trim(),
    budget: document.getElementById('match-budget').value.trim(),
    area: document.getElementById('match-area').value.trim(),
    datetime: document.getElementById('match-datetime').value.trim(),
    note: document.getElementById('match-note').value.trim()
  };
  setLoading('generate-spinner', true);
  document.getElementById('generate-plan-btn').disabled = true;
  try {
    const r = await callApi('generateDatePlan', Object.assign({ partnerUserIds: resolvedPartners.map(function (p) { return p.userId; }), preferences: pref }, aiParams()));
    if (r.success) {
      showToast('プランを作成して打診しました！');
      document.getElementById('match-partner-membernumber').value = '';
      resetPartnerLookup();
      loadMyMatches();
    } else showBox('generate-plan-error', r.error);
  } catch (e) { showBox('generate-plan-error', '通信エラーが発生しました。電波状況をご確認のうえ再度お試しください。'); }
  finally { setLoading('generate-spinner', false); if (resolvedPartners.length) document.getElementById('generate-plan-btn').disabled = false; }
}
async function createManualPlan() {
  hideBox('manual-create-error');
  if (!resolvedPartners.length) { showToast('先に相手の会員番号を確認してください'); return; }
  const title = document.getElementById('manual-title').value.trim();
  if (!title) { showBox('manual-create-error', 'プランのタイトルを入力してください。'); return; }
  setLoading('manual-create-spinner', true);
  try {
    const r = await callApi('createManualPlan', {
      partnerUserIds: resolvedPartners.map(function (p) { return p.userId; }), title: title,
      summary: document.getElementById('manual-summary').value.trim(),
      estimatedBudget: document.getElementById('manual-budget').value.trim(),
      highlights: splitHighlights(document.getElementById('manual-highlights').value.trim()),
      schedule: collectSchedule('manual-schedule-list')
    });
    if (r.success) {
      showToast('プランを打診しました！');
      ['match-partner-membernumber', 'manual-title', 'manual-summary', 'manual-budget', 'manual-highlights'].forEach(function (id) { document.getElementById(id).value = ''; });
      document.getElementById('manual-schedule-list').innerHTML = '';
      addScheduleRow('manual-schedule-list');
      resetPartnerLookup();
      loadMyMatches();
    } else showBox('manual-create-error', r.error);
  } catch (e) { showBox('manual-create-error', '通信エラーが発生しました。'); }
  finally { setLoading('manual-create-spinner', false); }
}
async function loadMyMatches() {
  const list = document.getElementById('matches-list');
  list.innerHTML = '<p class="text-sm text-gray-400">読み込み中…</p>';
  try {
    const r = await callApi('listMyMatches', {});
    if (!r.success) { list.innerHTML = '<p class="text-sm text-red-500">' + escHtml(r.error) + '</p>'; return; }
    currentMatches = r.matches;
    list.innerHTML = currentMatches.length ? currentMatches.map(renderMatchCard).join('') : '<p class="text-sm text-gray-400">まだ提案されたプランはありません。</p>';
  } catch (e) { list.innerHTML = '<p class="text-sm text-red-500">通信エラーが発生しました。</p>'; }
}
function renderMatchCard(m) {
  const plan = m.plan || {};
  const L = { going: '参加', maybe: '検討中', declined: '不参加' };
  const C = { going: 'bg-pink-100 text-pink-600', maybe: 'bg-amber-100 text-amber-700', declined: 'bg-gray-200 text-gray-500' };
  const badge = m.status === 'matched' ? '<span class="vis-chip bg-green-100 text-green-700">マッチ成立</span>' :
    (m.status === 'declined' ? '<span class="vis-chip bg-gray-200 text-gray-500">不成立</span>' : '<span class="vis-chip bg-gray-100 text-gray-500">回答待ち（' + m.respondedCount + '/' + m.totalCount + '）</span>');
  const sch = (plan.schedule || []).map(function (s) { return '<li>' + escHtml(s.time) + '　' + escHtml(s.activity) + '</li>'; }).join('');
  const hl = (plan.highlights || []).map(function (h) { return '<li>' + escHtml(h) + '</li>'; }).join('');
  const btn = function (k, on) { return '<button onclick="respondToPlan(\'' + m.matchId + '\',\'' + k + '\')" class="rounded-lg py-2 text-sm font-semibold ' + (m.myResponseStatus === k ? on : 'bg-gray-100 text-gray-600') + '">' + L[k] + '</button>'; };
  const sns = m.ownerSnsLink ? '<a href="' + escAttr(m.ownerSnsLink) + '" target="_blank" rel="noopener" class="block text-center btn-primary text-sm my-3">主催者（' + escHtml(m.ownerNickname) + 'さん）に連絡する</a>' :
    (m.status === 'matched' && !m.isOwner && (m.myResponseStatus === 'going' || m.myResponseStatus === 'maybe') ? '<p class="text-xs text-gray-400 text-center my-3">主催者はSNS未登録です</p>' : '');
  const members = m.members.map(function (x) {
    return '<div class="flex justify-between items-center py-1 text-sm"><span>' + escHtml(x.nickname) + (x.isSelf ? '（自分）' : '') + (x.isOwner ? '<span class="text-xs text-gray-400">（主催）</span>' : '') + '</span>' +
      '<span class="vis-chip ' + (C[x.responseStatus] || 'bg-gray-100 text-gray-400') + '">' + (L[x.responseStatus] || '未回答') + '</span></div>';
  }).join('');
  const narr = [plan.title, plan.summary].concat((plan.schedule || []).map(function (s) { return s.time + '、' + s.activity; })).join('。');
  return '<details class="bg-white rounded-2xl shadow p-4 group"><summary class="cursor-pointer">' +
    '<div class="flex justify-between items-start gap-2"><h3 class="font-bold">' + escHtml(plan.title || '遊びプラン') +
    (plan.source === 'manual' ? ' <span class="vis-chip bg-blue-50 text-blue-600">手動</span>' : ' <span class="vis-chip bg-pink-50 text-pink-600">AI</span>') + '</h3>' + badge + '</div>' +
    '<p class="text-xs text-gray-400 mt-1">お相手: ' + m.partnerNicknames.map(escHtml).join('、') + (m.isOwner ? '（あなたが提案）' : '') + '</p></summary>' +
    '<div class="mt-3 pt-3 border-t">' +
      '<p class="text-sm text-gray-700 mb-2 whitespace-pre-wrap">' + escHtml(plan.summary || '') + '</p>' +
      (sch ? '<ul class="text-xs text-gray-600 list-disc list-inside mb-2 space-y-0.5">' + sch + '</ul>' : '') +
      (hl ? '<ul class="text-xs text-pink-600 list-disc list-inside mb-2">' + hl + '</ul>' : '') +
      '<p class="text-xs text-gray-400 mb-2">予算目安: ' + escHtml(plan.estimatedBudget || '未定') + '</p>' +
      '<button onclick="speak(' + escAttr(JSON.stringify(narr)) + ')" class="text-xs text-pink-600 mb-3">🔊 プランを読み上げ</button>' +
      (m.isOwner ? '' : '<p class="text-xs text-gray-500 mb-1">あなたの回答：<b>' + (L[m.myResponseStatus] || '未回答') + '</b></p><div class="grid grid-cols-3 gap-2">' + btn('going', 'bg-pink-500 text-white') + btn('maybe', 'bg-amber-400 text-white') + btn('declined', 'bg-gray-500 text-white') + '</div>') +
      sns +
      '<details class="mt-3"><summary class="text-xs text-gray-500 cursor-pointer">▸ 回答状況（' + m.respondedCount + '/' + m.totalCount + '）</summary><div class="mt-2">' + members + '</div></details>' +
      (m.isOwner ? '<div class="flex gap-3 text-xs mt-3"><button onclick="openEditPlanModal(\'' + m.matchId + '\')" class="text-pink-600 hover:underline">プランを編集</button><button onclick="deleteMatchPlan(\'' + m.matchId + '\')" class="text-red-500 hover:underline">プランを削除</button></div>' : '') +
    '</div></details>';
}
async function respondToPlan(id, st) {
  try {
    const r = await callApi('respondToPlan', { matchId: id, responseStatus: st });
    if (r.success) { if (r.matched) openModal('match-success-modal'); else showToast('回答を送信しました'); loadMyMatches(); }
    else showToast(r.error);
  } catch (e) { showToast('通信エラーが発生しました。'); }
}
async function deleteMatchPlan(id) {
  if (!confirm('このプランを削除しますか？参加者全員から見えなくなります。')) return;
  try {
    const r = await callApi('deleteMatchPlan', { matchId: id });
    if (r.success) { showToast('削除しました'); loadMyMatches(); } else showToast(r.error);
  } catch (e) { showToast('通信エラーが発生しました。'); }
}
function openEditPlanModal(id) {
  const m = currentMatches.filter(function (x) { return x.matchId === id; })[0];
  if (!m) return;
  const p = m.plan || {};
  document.getElementById('edit-plan-match-id').value = id;
  document.getElementById('edit-plan-title').value = p.title || '';
  document.getElementById('edit-plan-summary').value = p.summary || '';
  document.getElementById('edit-plan-highlights').value = (p.highlights || []).join(', ');
  document.getElementById('edit-plan-budget').value = p.estimatedBudget || '';
  hideBox('edit-plan-error');
  const l = document.getElementById('edit-plan-schedule-list');
  l.innerHTML = '';
  (p.schedule && p.schedule.length ? p.schedule : [{}]).forEach(function (s) { addScheduleRow('edit-plan-schedule-list', s.time, s.activity); });
  openModal('edit-plan-modal');
}
async function submitEditPlan() {
  const title = document.getElementById('edit-plan-title').value.trim();
  if (!title) { showBox('edit-plan-error', 'プランのタイトルを入力してください。'); return; }
  setLoading('edit-plan-spinner', true);
  try {
    const r = await callApi('updateManualPlan', {
      matchId: document.getElementById('edit-plan-match-id').value, title: title,
      summary: document.getElementById('edit-plan-summary').value.trim(),
      estimatedBudget: document.getElementById('edit-plan-budget').value.trim(),
      highlights: splitHighlights(document.getElementById('edit-plan-highlights').value.trim()),
      schedule: collectSchedule('edit-plan-schedule-list')
    });
    if (r.success) { showToast(r.message); closeModal('edit-plan-modal'); loadMyMatches(); } else showBox('edit-plan-error', r.error);
  } catch (e) { showBox('edit-plan-error', '通信エラーが発生しました。'); }
  finally { setLoading('edit-plan-spinner', false); }
}

// ===================== マイページ・AI設定 =====================
const AI_MODES = [
  { key: 'auto', label: '自動モード', desc: 'ユーザーのニーズに適応' },
  { key: 'helium', label: '日々の暮らしをサポート', tag: 'New', code: 'ヘリウム', desc: '速くて軽い。ふだん使いに' },
  { key: 'neon', label: '詳細な分析', code: 'Neon', desc: 'ていねいに分析。写真の読み取りにも' },
  { key: 'carbon', label: 'コードと複雑な作業', code: 'Carbon', lock: true, desc: '難しい作業向け（時間・利用枠を多く使います）' }
];
const THINKING = [
  { key: 'low', label: '低', desc: '高速かつ効率的' },
  { key: 'medium', label: '標準', desc: 'バランスを取って詳しく' },
  { key: 'high', label: '高', desc: '徹底的に詳しく' }
];
function renderAiSettings() {
  const p = getAiPref();
  document.getElementById('ai-mode-list').innerHTML = AI_MODES.map(function (m) {
    const on = p.aiMode === m.key;
    return '<button onclick="setAiPref({aiMode:\'' + m.key + '\'});renderAiSettings()" class="w-full text-left border rounded-xl p-3 ' + (on ? 'border-pink-500 bg-pink-50' : 'bg-white') + '">' +
      '<div class="flex items-center gap-2"><span class="font-semibold text-sm">' + (m.lock ? '🔒 ' : '') + m.label + '</span>' +
      (m.tag ? '<span class="vis-chip bg-pink-500 text-white">' + m.tag + '</span>' : '') +
      (m.code ? '<span class="text-xs text-gray-400">' + m.code + '</span>' : '') +
      (on ? '<span class="ml-auto text-pink-600 text-xs font-semibold">選択中</span>' : '') + '</div>' +
      '<p class="text-xs text-gray-500 mt-0.5">' + m.desc + '</p></button>';
  }).join('');
  document.getElementById('thinking-list').innerHTML = THINKING.map(function (t) {
    const on = p.thinkingLevel === t.key;
    return '<button onclick="setAiPref({thinkingLevel:\'' + t.key + '\'});renderAiSettings()" class="border rounded-xl p-2 text-center ' + (on ? 'border-pink-500 bg-pink-50' : 'bg-white') + '">' +
      '<p class="font-semibold text-sm">' + t.label + (on ? ' ✓' : '') + '</p><p class="text-[11px] text-gray-500 leading-tight">' + t.desc + '</p></button>';
  }).join('');
  document.getElementById('tts-voice').value = p.voice;
  const md = window._models;
  document.getElementById('model-info').textContent = md ? '使用モデル: 暮らし=' + md.helium + ' / 分析=' + md.neon + ' / 複雑=' + md.carbon + ' / 読み上げ=' + md.tts + '（APIキー' + md.keyCount + '本を優先順に切替）' : '';
}
function saveAiPref() { setAiPref({ voice: document.getElementById('tts-voice').value }); showToast('読み上げの声を変更しました'); }

function loadMypage() {
  if (!currentUser) return;
  document.getElementById('mypage-nickname').textContent = currentUser.nickname;
  document.getElementById('mypage-sns').textContent = currentUser.snsLink || '未登録';
  document.getElementById('mypage-membernumber').textContent = currentUser.memberNumber;
  document.getElementById('mypage-email').textContent = currentUser.email;
  cancelNicknameEdit(); cancelSnsEdit();
  renderAiSettings();
}
function openNicknameEdit() {
  document.getElementById('mypage-nickname-input').value = currentUser.nickname;
  hideBox('mypage-nickname-error');
  document.getElementById('mypage-nickname-view').classList.add('hidden');
  document.getElementById('mypage-nickname-edit').classList.remove('hidden');
}
function cancelNicknameEdit() {
  document.getElementById('mypage-nickname-view').classList.remove('hidden');
  document.getElementById('mypage-nickname-edit').classList.add('hidden');
}
async function saveNickname() {
  const n = document.getElementById('mypage-nickname-input').value.trim();
  if (!n) { showBox('mypage-nickname-error', 'ニックネームを入力してください。'); return; }
  setLoading('nickname-save-spinner', true);
  try {
    const r = await callApi('changeNickname', { newNickname: n });
    if (r.success) { currentUser.nickname = r.nickname; saveSession(); loadMypage(); showToast('ニックネームを変更しました'); }
    else showBox('mypage-nickname-error', r.error);
  } catch (e) { showBox('mypage-nickname-error', '通信エラーが発生しました。'); }
  finally { setLoading('nickname-save-spinner', false); }
}
function openSnsEdit() {
  document.getElementById('mypage-sns-input').value = currentUser.snsLink || '';
  hideBox('mypage-sns-error');
  document.getElementById('mypage-sns-view').classList.add('hidden');
  document.getElementById('mypage-sns-edit').classList.remove('hidden');
}
function cancelSnsEdit() {
  document.getElementById('mypage-sns-view').classList.remove('hidden');
  document.getElementById('mypage-sns-edit').classList.add('hidden');
}
async function applySns(v) {
  setLoading('sns-save-spinner', true);
  try {
    const r = await callApi('changeSnsLink', { newSnsLink: v });
    if (r.success) { currentUser.snsLink = r.snsLink; saveSession(); loadMypage(); showToast(r.message); }
    else showBox('mypage-sns-error', r.error);
  } catch (e) { showBox('mypage-sns-error', '通信エラーが発生しました。'); }
  finally { setLoading('sns-save-spinner', false); }
}
function saveSnsLink() { applySns(document.getElementById('mypage-sns-input').value.trim()); }
function deleteSnsLink() { if (confirm('SNSの登録を削除しますか？')) applySns(''); }

// ===================== 音声入力（間が空いても聞き続ける） =====================
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const voiceSessions = {};

function setupVoiceButtons() {
  document.querySelectorAll('[data-voice]').forEach(function (btn) {
    btn.type = 'button';
    if (!SR) { btn.style.display = 'none'; return; }
    btn.title = '音声入力（もう一度押すと停止）';
    btn.addEventListener('click', function () { toggleVoice(btn.dataset.voice, btn); });
  });
}
function toggleVoice(targetId, btn) {
  if (voiceSessions[targetId]) { stopVoice(targetId); return; }
  stopAllVoice();
  const el = document.getElementById(targetId);
  const rec = new SR();
  rec.lang = 'ja-JP';
  rec.continuous = true;      // 話し終わっても止めない
  rec.interimResults = true;
  const s = { rec: rec, btn: btn, active: true, base: el.value, finalText: '', restarts: 0, lastActivity: Date.now() };
  voiceSessions[targetId] = s;
  btn.classList.add('rec'); btn.textContent = '⏹';

  rec.onresult = function (e) {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) s.finalText += t;
      else interim += t;
    }
    s.lastActivity = Date.now();
    const sep = s.base && !/[\s、。\n]$/.test(s.base) ? (el.tagName === 'TEXTAREA' ? '\n' : ' ') : '';
    el.value = s.base + sep + s.finalText + interim;
  };
  rec.onerror = function (e) {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      showToast('マイクの使用が許可されていません。ブラウザの設定を確認してください。');
      s.active = false;
    }
    // no-speech / aborted / network は onend で自動再開
  };
  rec.onend = function () {
    // 無音で自動停止しても、ユーザーが止めるまで再開する
    if (s.active && s.restarts < 200) {
      s.restarts++;
      // 確定済みテキストを土台に引き継ぐ
      const sep = s.base && s.finalText && !/[\s、。\n]$/.test(s.base) ? (el.tagName === 'TEXTAREA' ? '\n' : ' ') : '';
      s.base = s.base + sep + s.finalText;
      s.finalText = '';
      setTimeout(function () { try { rec.start(); } catch (err) { endVoiceUi(targetId); } }, 250);
    } else endVoiceUi(targetId);
  };
  try { rec.start(); showToast('🎤 聞き取り中…（終わったら⏹を押してください）'); }
  catch (err) { endVoiceUi(targetId); showToast('音声入力を開始できませんでした'); }
}
function stopVoice(targetId) {
  const s = voiceSessions[targetId];
  if (!s) return;
  s.active = false;
  try { s.rec.stop(); } catch (e) {}
  endVoiceUi(targetId);
}
function endVoiceUi(targetId) {
  const s = voiceSessions[targetId];
  if (!s) return;
  s.btn.classList.remove('rec'); s.btn.textContent = '🎤';
  delete voiceSessions[targetId];
}
function stopAllVoice() { Object.keys(voiceSessions).forEach(stopVoice); }

// ===================== 読み上げ（Gemini TTS） =====================
let ttsAudio = null;
let ttsToken = 0;

/** 指示文（〜で読み上げてください 等）を除去 */
function cleanForSpeech(t) {
  return String(t || '')
    .replace(/^[^。\n]{0,40}(で|に|のように)(読み上げ|朗読|ナレーション|話)[^。\n]{0,20}(ください|して)[。:：、]?\s*/, '')
    .replace(/^(ナレーション|原稿|読み上げ)\s*[:：]\s*/gm, '')
    .replace(/[#*_`>|]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/📅|📍|💰|👥|⏰|🔊|🎙|🌍/g, '')
    .trim();
}
function pcmToWav(b64, sampleRate) {
  const bin = atob(b64);
  const len = bin.length;
  const buf = new ArrayBuffer(44 + len);
  const v = new DataView(buf);
  const ws = function (o, s) { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, 36 + len, true); ws(8, 'WAVE'); ws(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); ws(36, 'data'); v.setUint32(40, len, true);
  const u8 = new Uint8Array(buf, 44);
  for (let i = 0; i < len; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([buf], { type: 'audio/wav' });
}
async function speak(text) {
  const t = cleanForSpeech(text);
  if (!t) return;
  stopSpeak();
  const my = ++ttsToken;
  const bar = document.getElementById('tts-bar');
  document.getElementById('tts-status').textContent = '🔊 音声を作成中…';
  bar.classList.remove('hidden');
  try {
    const r = await callApi('tts', { text: t, voice: getAiPref().voice });
    if (my !== ttsToken) return;
    if (!r.success) { showToast(r.error); bar.classList.add('hidden'); return fallbackSpeak(t); }
    const rate = parseInt(((r.mimeType || '').match(/rate=(\d+)/) || [])[1], 10) || 24000;
    const blob = /wav|mpeg|mp3|ogg/.test(r.mimeType) ? new Blob([Uint8Array.from(atob(r.audioBase64), function (c) { return c.charCodeAt(0); })], { type: r.mimeType }) : pcmToWav(r.audioBase64, rate);
    ttsAudio = new Audio(URL.createObjectURL(blob));
    ttsAudio.onended = function () { bar.classList.add('hidden'); };
    document.getElementById('tts-status').textContent = '🔊 読み上げ中…';
    await ttsAudio.play();
  } catch (e) {
    if (my === ttsToken) { bar.classList.add('hidden'); fallbackSpeak(t); }
  }
}
function fallbackSpeak(t) {
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(t);
  u.lang = 'ja-JP';
  const bar = document.getElementById('tts-bar');
  document.getElementById('tts-status').textContent = '🔊 端末の音声で読み上げ中…';
  bar.classList.remove('hidden');
  u.onend = function () { bar.classList.add('hidden'); };
  speechSynthesis.speak(u);
}
function stopSpeak() {
  ttsToken++;
  if (ttsAudio) { ttsAudio.pause(); ttsAudio = null; }
  if (window.speechSynthesis) speechSynthesis.cancel();
  document.getElementById('tts-bar').classList.add('hidden');
}
function eventNarrationText(ev) {
  return [
    ev.title + '。',
    '開催日は' + formatDate(ev.eventDate).replace(/\((.)\)/, '、$1曜日') + (ev.startTime ? '、' + ev.startTime + 'から' : '') + '。',
    ev.location ? '場所は' + ev.location + '。' : '',
    ev.budget ? '予算は' + ev.budget + '。' : '',
    ev.description || ''
  ].join('');
}
function speakEvent(id) {
  const ev = allEvents.filter(function (e) { return e.eventId === id; })[0];
  if (ev) speak(eventNarrationText(ev));
}
async function speakEventAi(id) {
  const ev = allEvents.filter(function (e) { return e.eventId === id; })[0];
  if (!ev) return;
  document.getElementById('tts-status').textContent = '🎙 AIがナレーション原稿を作成中…';
  document.getElementById('tts-bar').classList.remove('hidden');
  try {
    const r = await callApi('aiNarration', Object.assign({ text: eventNarrationText(ev) }, aiParams()));
    if (r.success) speak(r.narration); else { showToast(r.error); stopSpeak(); }
  } catch (e) { showToast('通信エラーが発生しました。'); stopSpeak(); }
}
function speakHelp() {
  const parts = [];
  document.querySelectorAll('#help-body > div').forEach(function (d) {
    parts.push(d.querySelector('h3').textContent.replace(/^[①-⑧]\s*/, '') + '。' + d.querySelector('p').textContent);
  });
  speak(parts.slice(0, 4).join('\n'));
}
function openHelpModal() { openModal('help-modal'); }
function closeHelpModal() { stopSpeak(); closeModal('help-modal'); }

// ===================== 初期化 =====================
window.addEventListener('DOMContentLoaded', function () {
  if (CFG.BG_VIDEO_URL) document.getElementById('bg-video').src = CFG.BG_VIDEO_URL;
  setupVoiceButtons();
  loadSession();
  showVersion();
  const params = new URLSearchParams(location.search);
  const deepEvent = params.get('event');
  if (deepEvent) history.replaceState(null, '', location.pathname);

  if (currentUser && sessionToken) {
    // セッション確認
    callApi('me', {}).then(function (r) {
      if (r && r.success) {
        currentUser = r.user; saveSession();
        if (currentUser.mustChangePassword) { if (deepEvent) pendingDeepLinkEvent = deepEvent; openChangePassword(true); return; }
        loadContacts(true);
      }
    }).catch(function () {});
    if (deepEvent) openEventById(deepEvent); else showScreen('events');
  } else if (deepEvent) {
    guestMode = true;
    updateAuthUI();
    openEventById(deepEvent);
  } else {
    showScreen('login');
  }
});
