const SHEET_ID = config_('SHEET_ID');
const TAB_ID = Number(config_('TAB_ID'));
const ACCOUNT = config_('INSTAGRAM_USERNAME');
const DAY = 86400000;
const GRAPH = 'https://graph.instagram.com';
const FACEBOOK_GRAPH = 'https://graph.facebook.com';
const META_APP_ID = config_('META_APP_ID');
const REQUIRED_UNIFIED_SCOPES = ['instagram_basic','instagram_content_publish',
  'instagram_manage_insights','instagram_manage_comments','instagram_manage_messages'];
const HEADERS = ['Ключ','Утверждено UTC','План UTC','Состояние','Container ID',
  'Meta status','Media ID','Permalink','Опубликовано UTC','Обновлено UTC','Комментарий'];

function props_() {
  return PropertiesService.getScriptProperties();
}

function locked_(action) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return action(); } finally { lock.releaseLock(); }
}

function request_(url, options = {}) {
  let response;
  try {
    response = UrlFetchApp.fetch(url, {...options, followRedirects: false, muteHttpExceptions: true});
  } catch (_) {
    throw new Error('Ошибка соединения с API');
  }
  return response;
}

function meta_(url, options = {}) {
  const response = request_(url, options);
  let data;
  try { data = JSON.parse(response.getContentText()); } catch (_) { data = {}; }
  const status = response.getResponseCode();
  if (status !== 200 || data.error) {
    const code = Number(data.error && data.error.code) || 0;
    const subcode = Number(data.error && data.error.error_subcode) || 0;
    throw new Error('Meta HTTP ' + status + ', код ' + code + '/' + subcode);
  }
  return data;
}

function query_(values) {
  return Object.entries(values).map(([key, value]) =>
    encodeURIComponent(key) + '=' + encodeURIComponent(value)).join('&');
}

function api_(token, path, parameters, post = false, host = graphHost_()) {
  const version = props_().getProperty('GRAPH_VERSION') || 'v27.0';
  if (!/^v\d+\.0$/.test(version)) throw new Error('Проверьте GRAPH_VERSION');
  const url = host + '/' + version + '/' + path;
  const headers = {Authorization: 'Bearer ' + token};
  return post
    ? meta_(url, {method: 'post', payload: parameters, headers})
    : meta_(url + '?' + query_(parameters), {headers});
}

function graphHost_() {
  const auth = JSON.parse(props_().getProperty('IG_AUTH') || 'null');
  return auth && auth.mode === 'unified' ? FACEBOOK_GRAPH : GRAPH;
}

function unifiedProfile_(token) {
  const body = api_(token, 'me/assigned_instagram_accounts', {fields: 'id,username'}, false, FACEBOOK_GRAPH);
  const profiles = (body.data || []).filter(account =>
    id_(account.id) && String(account.username).toLowerCase() === ACCOUNT);
  if (profiles.length !== 1) throw new Error('Токен Unified Login не предоставляет доступ к @' + ACCOUNT);
  return {user_id: profiles[0].id, username: profiles[0].username};
}

function profile_(token, host = graphHost_()) {
  if (host === FACEBOOK_GRAPH) return unifiedProfile_(token);
  const body = api_(token, 'me', {fields: 'user_id,username'}, false, host);
  const result = (Array.isArray(body.data) ? body.data[0] : body) || {};
  if (String(result.username).toLowerCase() !== ACCOUNT || !id_(result.user_id)) {
    throw new Error('Авторизован другой Instagram-аккаунт или отсутствует user_id');
  }
  return result;
}

function id_(value) {
  return typeof value === 'string' && /^\d+$/.test(value);
}

function saveToken_(data, accountId) {
  if (!data.access_token || !(Number(data.expires_in) > 7 * 86400)) {
    throw new Error('Meta не вернула долгоживущий токен');
  }
  props_().setProperty('IG_AUTH', JSON.stringify({
    token: data.access_token, accountId, expires: Date.now() + Number(data.expires_in) * 1000
  }));
}

function connectInstagram() {
  return locked_(() => {
    const store = props_();
    const input = store.getProperty('BOOTSTRAP_TOKEN');
    const secret = store.getProperty('INSTAGRAM_APP_SECRET');
    if (!input) throw new Error('Добавьте BOOTSTRAP_TOKEN в Script Properties');
    let data;
    if (secret) {
      data = meta_(GRAPH + '/access_token?' + query_({
        grant_type: 'ig_exchange_token', client_secret: secret, access_token: input
      }));
    } else {
      // The dashboard issues fresh 60-day tokens. Allow a five-day margin.
      data = {access_token: input, expires_in: 55 * 86400};
    }
    const profile = profile_(data.access_token, GRAPH);
    api_(data.access_token, profile.user_id + '/content_publishing_limit', {fields: 'quota_usage,config'}, false, GRAPH);
    saveToken_(data, profile.user_id);
    store.deleteProperty('BOOTSTRAP_TOKEN');
    store.deleteProperty('INSTAGRAM_APP_SECRET');
    console.log('Подключён @' + ACCOUNT);
  });
}

function connectUnifiedInstagram() {
  return locked_(() => {
    const store = props_();
    const token = store.getProperty('UNIFIED_BOOTSTRAP_TOKEN');
    const secret = store.getProperty('META_APP_SECRET');
    if (!token || !secret) throw new Error('Нужны UNIFIED_BOOTSTRAP_TOKEN и META_APP_SECRET');
    const result = api_(META_APP_ID + '|' + secret, 'debug_token',
      {input_token: token}, false, FACEBOOK_GRAPH);
    const info = result.data || {};
    if (!info.is_valid || String(info.app_id) !== META_APP_ID) {
      throw new Error('Токен недействителен или выпущен другим приложением Meta');
    }
    const granted = new Set(info.scopes || []);
    const missing = REQUIRED_UNIFIED_SCOPES.filter(scope => !granted.has(scope));
    if (missing.length) throw new Error('Meta не выдала разрешения: ' + missing.join(', '));

    const deadlines = [info.expires_at, info.data_access_expires_at];
    if (typeof info.expires_at !== 'number' ||
        deadlines.some(value => value !== undefined && (!Number.isInteger(value) || value < 0))) {
      throw new Error('Meta не подтвердила срок действия токена Unified Login');
    }
    const expiration = deadlines.filter(value => value > 0).sort((a, b) => a - b)[0];
    const expires = expiration ? expiration * 1000 : null;
    if (expires !== null && expires <= Date.now()) throw new Error('Доступ Unified Login просрочен');

    const profile = unifiedProfile_(token);
    api_(token, profile.user_id + '/content_publishing_limit', {fields: 'quota_usage,config'}, false, FACEBOOK_GRAPH);
    store.setProperty('IG_AUTH', JSON.stringify({mode: 'unified', token, accountId: profile.user_id, expires}));
    store.deleteProperty('UNIFIED_BOOTSTRAP_TOKEN');
    store.deleteProperty('META_APP_SECRET');
    console.log('Unified Login подключён для @' + ACCOUNT);
  });
}

function auth_() {
  const auth = JSON.parse(props_().getProperty('IG_AUTH') || 'null');
  if (!auth || (auth.expires !== null && auth.expires <= Date.now())) throw new Error('Нужна авторизация @' + ACCOUNT);
  return auth;
}

function refreshInstagram() {
  return locked_(() => {
    const auth = auth_();
    if (auth.mode === 'unified') {
      if (unifiedProfile_(auth.token).user_id !== auth.accountId) throw new Error('Изменился Instagram account ID');
      if (auth.expires !== null && auth.expires - Date.now() <= 30 * DAY) {
        throw new Error('Unified Login истекает в течение 30 дней. Проверьте срок конфигурации в Meta.');
      }
      return;
    }
    if (auth.expires - Date.now() > 30 * DAY) {
      if (profile_(auth.token).user_id !== auth.accountId) throw new Error('Изменился Instagram user_id');
      return;
    }
    const data = meta_(GRAPH + '/refresh_access_token?' + query_({
      grant_type: 'ig_refresh_token', access_token: auth.token
    }));
    saveToken_(data, auth.accountId);
  });
}

function checkConnection() {
  const auth = auth_();
  const profile = profile_(auth.token);
  if (profile.user_id !== auth.accountId) throw new Error('Изменился Instagram user_id');
  const limit = api_(auth.token, auth.accountId + '/content_publishing_limit',
    {fields: 'quota_usage,config'});
  console.log(JSON.stringify({
    username: profile.username, expiresUtc: auth.expires === null ? null : new Date(auth.expires).toISOString(), publishingLimit: limit.data
  }));
}

function registry_() {
  const sheet = SpreadsheetApp.openById(SHEET_ID).getSheets().find(tab => tab.getSheetId() === TAB_ID);
  if (!sheet || JSON.stringify(sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0]) !== JSON.stringify(HEADERS)) {
    throw new Error('Проверьте заголовки вкладки Instagram API');
  }
  return sheet;
}

function audit_(job) {
  const sheet = registry_();
  const matches = sheet.getRange('A:A').createTextFinder(job.key).matchEntireCell(true).findAll();
  if (matches.length > 1) throw new Error('В реестре дублируется ключ');
  const row = matches.length ? matches[0].getRow() : sheet.getLastRow() + 1;
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
  sheet.getRange(row, 1, 1, HEADERS.length).setNumberFormat('@').setValues([[
    job.key, job.approved, job.due, job.phase, job.container || '', job.metaStatus || '',
    job.media || '', job.link || '', job.published || '', new Date().toISOString(), job.note || ''
  ]]);
  SpreadsheetApp.flush();
}

function saveJob_(job) {
  props_().setProperty('IG_JOB', JSON.stringify(job));
  audit_(job);
}

function mediaBytes_(url, mime, limit) {
  const response = request_(url, {headers: {Range: 'bytes=0-' + limit}});
  const status = response.getResponseCode();
  const type = Object.entries(response.getAllHeaders()).find(([name]) =>
    name.toLowerCase() === 'content-type');
  if (![200, 206].includes(status) || String(type && type[1]).split(';')[0].toLowerCase() !== mime) {
    throw new Error('Хостинг должен вернуть ' + mime + ' напрямую');
  }
  return response.getContent();
}

function verifyMedia_(job) {
  // Read the complete assets so changing any byte invalidates the approval.
  const video = mediaBytes_(job.videoUrl, 'video/mp4', 45000000);
  const cover = mediaBytes_(job.coverUrl, 'image/jpeg', 8000000);
  if (video.length !== job.videoSize || cover.length !== job.coverSize ||
      String.fromCharCode(...video.slice(4, 8)) !== 'ftyp' ||
      (cover[0] & 255) !== 255 || (cover[1] & 255) !== 216 || (cover[2] & 255) !== 255) {
    throw new Error('Размер или формат опубликованных файлов расходится с манифестом');
  }
  if (digestBytes_(video) !== job.key || digestBytes_(cover) !== job.coverHash) {
    throw new Error('Файлы по ссылкам отличаются от утверждённых');
  }
}

function digestBytes_(bytes) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    bytes)
    .map(byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}

function approveReel() {
  return locked_(() => {
    const store = props_();
    const current = JSON.parse(store.getProperty('IG_JOB') || 'null');
    if (current) {
      audit_(current);
      if (!['VERIFIED', 'CONTAINER_FAILED'].includes(current.phase)) {
        throw new Error('Сначала завершите проверку активного ролика');
      }
    }
    const manifest = JSON.parse(store.getProperty('APPROVE_REEL_JSON') || 'null');
    if (!manifest) throw new Error('Нужен манифест явно утверждённого ролика');
    const host = store.getProperty('FIREBASE_SITE');
    if (!host || !/^[a-z0-9][a-z0-9-]*$/.test(host)) throw new Error('Укажите FIREBASE_SITE');
    const {videoHash, coverHash, videoSize, coverSize, caption, publishAt, shareToFeed} = manifest;
    if (![videoHash, coverHash].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash)) ||
        !Number.isInteger(videoSize) || videoSize <= 0 || videoSize > 45000000 ||
        !Number.isInteger(coverSize) || coverSize <= 0 || coverSize > 8000000 ||
        typeof caption !== 'string' || caption.length > 2200 || typeof shareToFeed !== 'boolean' ||
        typeof publishAt !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(publishAt) ||
        !Number.isFinite(Date.parse(publishAt))) throw new Error('Проверьте поля манифеста');
    const key = videoHash;
    if ((current && key === current.key) ||
        registry_().getRange('A:A').createTextFinder(key).matchEntireCell(true).findNext()) {
      throw new Error('Этот MP4 уже зарегистрирован');
    }
    const base = 'https://' + host + '.web.app/reels/' + key + '/';
    const job = {key, coverHash, videoSize, coverSize, caption, shareToFeed,
      videoUrl: base + 'video.mp4', coverUrl: base + coverHash + '.jpg',
      approved: new Date().toISOString(), due: new Date(publishAt).toISOString(), phase: 'APPROVED'};
    verifyMedia_(job);
    saveJob_(job);
    store.deleteProperty('APPROVE_REEL_JSON');
  });
}

function tickReels() {
  if (config_('PUBLISH_ENABLED') !== 'true') return;
  return locked_(() => {
    const store = props_();
    const job = JSON.parse(store.getProperty('IG_JOB') || 'null');
    if (!job) return;
    audit_(job);
    if (['VERIFIED', 'CONTAINER_FAILED', 'CREATE_PENDING', 'PUBLISH_REVIEW', 'PROCESSING_REVIEW'].includes(job.phase) ||
        Date.now() < Date.parse(job.due)) return;
    const {token, accountId} = auth_();
    if (profile_(token).user_id !== accountId) throw new Error('Изменился Instagram user_id');

    if (job.phase === 'APPROVED') {
      verifyMedia_(job);
      job.phase = 'CREATE_PENDING';
      saveJob_(job);
      const result = api_(token, accountId + '/media', {
        media_type: 'REELS', video_url: job.videoUrl, cover_url: job.coverUrl,
        caption: job.caption, share_to_feed: String(job.shareToFeed)
      }, true);
      if (!id_(result.id)) throw new Error('Meta не вернула Container ID');
      Object.assign(job, {container: result.id, created: Date.now(), phase: 'PROCESSING'});
      saveJob_(job);
      return;
    }

    if (job.phase === 'PROCESSING' || job.phase === 'PUBLISH_PENDING') {
      const result = api_(token, job.container, {fields: 'status_code'});
      if (!['IN_PROGRESS','FINISHED','PUBLISHED','ERROR','EXPIRED'].includes(result.status_code)) {
        throw new Error('Неизвестное состояние контейнера');
      }
      job.metaStatus = result.status_code;
      if (job.phase === 'PUBLISH_PENDING' || result.status_code === 'PUBLISHED') {
        job.phase = 'PUBLISH_REVIEW';
        job.note = 'Проверить результат вручную. Повторная публикация заблокирована.';
        saveJob_(job);
        return;
      }
      if (['ERROR', 'EXPIRED'].includes(result.status_code)) {
        job.phase = 'CONTAINER_FAILED';
      } else if (result.status_code === 'IN_PROGRESS' && Date.now() - job.created > 5 * 60000) {
        job.phase = 'PROCESSING_REVIEW';
        job.note = 'Обработка длится дольше пяти минут. Проверьте контейнер вручную.';
      }
      saveJob_(job);
      if (result.status_code !== 'FINISHED') return;

      job.phase = 'PUBLISH_PENDING';
      saveJob_(job);
      const published = api_(token, accountId + '/media_publish', {creation_id: job.container}, true);
      if (!id_(published.id)) throw new Error('Meta не вернула Media ID');
      Object.assign(job, {media: published.id, phase: 'VERIFYING'});
      saveJob_(job);
    }

    if (job.phase === 'VERIFYING') verifyPublished_(token, job);
  });
}

function checkPendingContainer() {
  return locked_(() => {
    const job = JSON.parse(props_().getProperty('IG_JOB') || 'null');
    if (!job || !job.container) throw new Error('Нет контейнера для проверки');
    const result = api_(auth_().token, job.container, {fields: 'status_code'});
    console.log('Container ID ' + job.container + ', status ' + result.status_code);
    if (job.phase === 'PROCESSING_REVIEW' && ['FINISHED','ERROR','EXPIRED'].includes(result.status_code)) {
      Object.assign(job, {phase: 'PROCESSING', metaStatus: result.status_code, note: ''});
      saveJob_(job);
    }
  });
}

function verifyPublished_(token, job) {
  const media = api_(token, job.media, {
    fields: 'id,username,media_product_type,media_type,permalink,timestamp'
  });
  if (media.id !== job.media || String(media.username).toLowerCase() !== ACCOUNT ||
      media.media_product_type !== 'REELS' || media.media_type !== 'VIDEO' ||
      !/^https:\/\/(www\.)?instagram\.com\/reel\/[\w-]+\/?$/.test(media.permalink) ||
      !Number.isFinite(Date.parse(media.timestamp))) throw new Error('Meta ещё не подтвердила опубликованный Reel');
  Object.assign(job, {phase: 'VERIFIED', link: media.permalink,
    published: new Date(media.timestamp).toISOString(), note: ''});
  saveJob_(job);
}

function installTriggers() {
  checkConnection();
  registry_();
  const triggers = ScriptApp.getProjectTriggers();
  if (!triggers.some(trigger => trigger.getHandlerFunction() === 'tickReels')) {
    ScriptApp.newTrigger('tickReels').timeBased().everyMinutes(5).create();
  }
  if (!triggers.some(trigger => trigger.getHandlerFunction() === 'refreshInstagram')) {
    ScriptApp.newTrigger('refreshInstagram').timeBased().everyDays(1).create();
  }
}
