const REELS_DRIVE_ROOT = config_('DRIVE_INPUT_FOLDER_ID');
const REELS_HOST = config_('FIREBASE_SITE');
const HOSTING_API = 'https://firebasehosting.googleapis.com/v1beta1/';
const HOSTING_SITE = 'sites/' + REELS_HOST;

class ReelPreparationError extends Error {}
function prepError_(message) { throw new ReelPreparationError(message); }

function reelTime_(value) {
  if (typeof value !== 'string') prepError_('Укажи дату и время в формате YYYY-MM-DDTHH:mm по UTC.');
  const match = value.match(/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(?::(\d\d))?(Z|[+-]\d\d:\d\d)?$/);
  if (!match) prepError_('Укажи дату и время в формате YYYY-MM-DDTHH:mm по UTC.');
  const timestamp = match[1] + 'T' + match[2] + ':' + (match[3] || '00') + (match[4] || '+00:00');
  const instant = new Date(timestamp);
  const date = new Date(match[1] + 'T00:00:00Z');
  if (!Number.isFinite(+instant) || date.toISOString().slice(0,10) !== match[1] || Number(match[2].slice(0,2)) > 23)
    prepError_('Проверь календарную дату и время.');
  return Utilities.formatDate(instant,'UTC',"yyyy-MM-dd'T'HH:mm:ssXXX");
}

function reelDriveId_(input) {
  if (typeof input !== 'string') prepError_('Укажи ссылку или ID файла Google Drive.');
  const value = input.trim();
  const id = /^[\w-]{10,100}$/.test(value) ? value :
    (value.match(/^https:\/\/drive\.google\.com\/file\/d\/([\w-]{10,100})(?:[/?#]|$)/) ||
      value.match(/^https:\/\/drive\.google\.com\/(?:open|uc)\?[^#]*?\bid=([\w-]{10,100})(?:[&#]|$)/))?.[1];
  if (!id) prepError_('Поддерживаются ID и ссылки на отдельные файлы drive.google.com.');
  return id;
}
function reelFolderAllowed_(entry) {
  const pending = [];
  const seen = new Set();
  let current = entry;
  while (current && seen.size <= 100) {
    const parents = current.getParents();
    while (parents.hasNext()) {
      const parent = parents.next();
      if (parent.getId() === REELS_DRIVE_ROOT) return true;
      if (seen.has(parent.getId())) continue;
      seen.add(parent.getId());
      pending.push(parent);
    }
    current = pending.pop();
  }
  return false;
}
function reelDriveFile_(input, type, limit) {
  const id = reelDriveId_(input);
  let file;
  try { file = DriveApp.getFileById(id); }
  catch (_) { prepError_('Drive не предоставил доступ к одному из файлов. Проверь права и ссылку.'); }
  if (file.isTrashed() || !reelFolderAllowed_(file)) prepError_('Файл должен находиться внутри папки configured input folder.');
  const size = file.getSize();
  if (file.getMimeType() !== type || size < 1 || size > limit)
    prepError_('Неверный MIME или размер файла ' + type + '. Предел ' + limit + ' байт.');
  return {file,size};
}
function reelReadAsset_(source, type) {
  const blob = source.file.getBlob();
  const bytes = blob.getBytes();
  const sample = bytes.slice(0,8);
  const valid = type === 'video/mp4' ? String.fromCharCode(...sample.slice(4,8)) === 'ftyp' :
    (sample[0]&255)===255 && (sample[1]&255)===216 && (sample[2]&255)===255;
  if (!valid || bytes.length !== source.size) prepError_('Формат или размер файла изменился при чтении Drive.');
  return {blob,size:source.size,hash:bridgeHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes))};
}

function firebaseRequest_(url, options = {}) {
  const response = UrlFetchApp.fetch(url,{...options,headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken(),'X-Goog-User-Project':REELS_HOST},
    muteHttpExceptions:true,followRedirects:false});
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) {
    let reason = '';
    try { reason = JSON.parse(response.getContentText()).error?.details?.find(info=>info.reason); reason=reason?[reason.reason,reason.metadata?.consumer].filter(Boolean).join(' '):''; } catch (_) {}
    prepError_('Firebase Hosting HTTP '+status+(reason ? ' ('+reason+')':'')+'.');
  }
  return response;
}
function firebaseApi_(route, method = 'get', body) {
  const options = {method};
  if (body !== undefined) Object.assign(options,{contentType:'application/json',payload:JSON.stringify(body)});
  return JSON.parse(firebaseRequest_(HOSTING_API+route,options).getContentText());
}
function firebaseLatest_() {
  return firebaseApi_(HOSTING_SITE+'/releases?pageSize=1').releases?.[0]?.version?.name || null;
}
function firebaseFiles_(version) {
  const files = new Map();
  if (!version) return files;
  let token = '';
  do {
    const page = firebaseApi_(version+'/files?pageSize=1000'+(token?'&pageToken='+encodeURIComponent(token):''));
    for (const row of page.files || []) {
      if (row.path && /^[a-f0-9]{64}$/.test(row.hash)) files.set('/'+row.path.replace(/^\/+/,''),row.hash);
    }
    token = page.nextPageToken || '';
  } while(token);
  return files;
}
function firebaseStage_(assets, channel, recordVersion) {
  const previous = channel ? null : firebaseLatest_();
  const files = firebaseFiles_(previous);
  const config = previous ? firebaseApi_(previous).config || {} : {};
  const headers = {glob:'/reels/**',headers:{'Cache-Control':'no-store, max-age=0','X-Robots-Tag':'noindex, nofollow, noarchive'}};
  config.headers=(config.headers||[]).filter(rule=>rule.glob!==headers.glob).concat(headers);
  const pending = new Map();
  for(const asset of assets) {
    const gzip = Utilities.gzip(asset.blob);
    const hash = bridgeHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,gzip.getBytes()));
    pending.set(hash,gzip);
    files.set(asset.path,hash);
  }
  const version = firebaseApi_(HOSTING_SITE+'/versions','post',{config}).name;
  if(typeof version!=='string'||!new RegExp('^'+HOSTING_SITE+'/versions/[a-zA-Z0-9_-]+$').test(version))
    prepError_('Firebase не подтвердил версию файлов.');
  if (recordVersion) recordVersion(version);
  const populated = firebaseApi_(version+':populateFiles','post',{files:Object.fromEntries(files)});
  const upload = 'https://upload-firebasehosting.googleapis.com/upload/'+version+'/files';
  if ((populated.uploadRequiredHashes||[]).length && populated.uploadUrl !== upload)
    prepError_('Firebase вернул неожиданный адрес загрузки.');
  for(const hash of populated.uploadRequiredHashes || []) {
    if(!pending.has(hash)) prepError_('Firebase запросил загрузку ранее размещённого файла. Выпуск остановлен.');
    firebaseRequest_(upload+'/'+hash,{method:'post',contentType:'application/octet-stream',payload:pending.get(hash)});
  }
  firebaseApi_(version+'?updateMask=status','patch',{status:'FINALIZED'});
  if(!channel && firebaseLatest_() !== previous) prepError_('Firebase изменился параллельно. Повтори подготовку.');
  firebaseApi_((channel || HOSTING_SITE)+'/releases?versionName='+encodeURIComponent(version),'post',{});
  return version;
}

function bridgePrepareDrive_(args) {
  if (args.allowMediaHosting !== true) prepError_('Подтверди загрузку копий на Firebase для передачи Meta.');
  if ((typeof args.caption !== 'string') === (typeof args.captionFile !== 'string'))
    prepError_('Передай описание в caption или ссылку на TXT в captionFile.');
  if (args.shareToFeed !== undefined && typeof args.shareToFeed !== 'boolean') prepError_('shareToFeed должен быть true или false.');
  const time = args.publishAt === undefined ? undefined : reelTime_(args.publishAt);
  const caption = typeof args.caption === 'string' ? args.caption :
    reelDriveFile_(args.captionFile,'text/plain',24000).file.getBlob().getDataAsString('UTF-8').replace(/^\uFEFF/,'');
  if(caption.length>2200) prepError_('Описание превышает 2200 символов.');
  const video = reelReadAsset_(reelDriveFile_(args.videoFile,'video/mp4',45000000),'video/mp4');
  const cover = reelReadAsset_(reelDriveFile_(args.coverFile,'image/jpeg',8000000),'image/jpeg');
  const prefix='/reels/'+video.hash+'/';
  const videoPath=prefix+'video.mp4', coverPath=prefix+cover.hash+'.jpg';
  const base='https://'+REELS_HOST+'.web.app';
  const media = {key:video.hash,coverHash:cover.hash,videoSize:video.size,coverSize:cover.size,video:base+videoPath,cover:base+coverPath};
  return withLock_(()=>{
    const current=JSON.parse(store_().getProperty('IG_JOB')||'null');
    const duplicate=Boolean(current?.key===video.hash||registry_().getRange('A:A').createTextFinder(video.hash).matchEntireCell(true).findNext());
    if (duplicate) prepError_('Этот MP4 уже зарегистрирован в очереди или реестре.');
    let reused=true;
    try { verifyMedia_(media); }
    catch (_) {
      reused=false;
      firebaseStage_([{path:videoPath,blob:video.blob},{path:coverPath,blob:cover.blob}]);
      verifyMedia_(media);
    }
    const manifest={videoHash:video.hash,coverHash:cover.hash,videoSize:video.size,coverSize:cover.size,
      caption,shareToFeed:args.shareToFeed!==false};
    if(time!==undefined) manifest.publishAt=time;
    return {state:'PREPARED',timezone:'UTC',reused,manifest,videoUrl:media.video,coverUrl:media.cover,
      queueAvailable:!current||['VERIFIED','CONTAINER_FAILED'].includes(current.phase)};
  });
}

function verifyDriveHostingAccess() {
  console.log(JSON.stringify({drive:DriveApp.getFolderById(REELS_DRIVE_ROOT).getName(),hostingVersion:firebaseLatest_()}));
}

function bridgeReelStatus_(hash) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) prepError_('Некорректный videoHash.');
  const job=JSON.parse(store_().getProperty('IG_JOB')||'null');
  if (job?.key===hash) return {state:job.phase,due:job.due,containerId:job.container||null,
    containerStatus:job.status||null,mediaId:job.media||null,permalink:job.phase==='VERIFIED'?job.link:null,
    publishedAt:job.published||null,note:job.note||null};
  const tab=registry_();
  const row=tab.getRange('A:A').createTextFinder(hash).matchEntireCell(true).findNext()?.getRow();
  if(!row) return {state:'NOT_QUEUED'};
  const [, ,due,state,containerId,containerStatus,mediaId,link,publishedAt,,note]=tab.getRange(row,1,1,11).getDisplayValues()[0];
  return {state,due,containerId,containerStatus,mediaId,permalink:state==='VERIFIED'?link:null,publishedAt,note};
}
