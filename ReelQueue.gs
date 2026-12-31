const REEL_QUEUE_PREFIX = 'REEL_QUEUE:';
const REEL_QUEUE_LEASE = 'REEL_QUEUE_LEASE';
const REEL_MINUTE = 60000;
const REEL_DAY = 1440 * REEL_MINUTE;
const REEL_CAPACITY = 40;
const REEL_LEAD = 30 * REEL_MINUTE;
const REEL_TERMINAL = ['VERIFIED', 'FAILED', 'CANCELLED', 'PUBLISH_REVIEW'];

function reelQueueJobs_() {
  return Object.entries(store_().getProperties())
    .filter(([key]) => key.startsWith(REEL_QUEUE_PREFIX))
    .map(([, value]) => JSON.parse(value));
}

function reelQueueSave_(job) {
  job.updated = Date.now();
  const value = JSON.stringify(job);
  if (Utilities.newBlob(value).getBytes().length > 8500) prepError_('Описание слишком велико для очереди.');
  store_().setProperty(REEL_QUEUE_PREFIX + job.id, value);
}

function reelQueueAudit_(job) {
  const tab = registry_();
  const match = tab.getRange('A:A').createTextFinder(job.id).matchEntireCell(true).findNext();
  const row = match ? match.getRow() : tab.getLastRow() + 1;
  if (row > tab.getMaxRows()) tab.insertRowsAfter(tab.getMaxRows(), 100);
  const note = [job.note, job.key && 'SHA-256: ' + job.key].filter(Boolean).join(' | ');
  tab.getRange(row, 1, 1, 11).setNumberFormat('@').setValues([[
    job.id, job.approved, job.due, job.phase, job.container || '', job.status || '', job.media || '',
    job.link || '', job.published || '', new Date(job.updated).toISOString(), note
  ]]);
  SpreadsheetApp.flush();
}

function reelQueueSync_(job) {
  job.auditPending = true;
  reelQueueSave_(job);
  reelQueueAudit_(job);
  delete job.auditPending;
  reelQueueSave_(job);
}

function reelQueueHistory_(id) {
  const tab = registry_();
  const row = tab.getRange('A:A').createTextFinder(id).matchEntireCell(true).findNext()?.getRow();
  if (!row) return {state:'NOT_QUEUED'};
  const [, ,due,state,containerId,containerStatus,mediaId,link,publishedAt,,note] =
    tab.getRange(row, 1, 1, 11).getDisplayValues()[0];
  return {jobId:id, state, due, containerId, containerStatus, mediaId, permalink:state==='VERIFIED'?link:null, publishedAt, note};
}

function reelQueuePublic_(job) {
  return {jobId:job.id, state:job.phase, due:job.due, videoFile:job.videoFile, coverFile:job.coverFile,
    shareToFeed:job.shareToFeed, trial:job.trial, isAiGenerated:job.isAiGenerated, collaborators:job.collaborators, videoHash:job.key || null, containerId:job.container || null,
    containerStatus:job.status || null, mediaId:job.media || null, permalink:job.link || null,
    publishedAt:job.published || null, note:job.note || null, hosting:job.channel ? 'TEMPORARY' : 'NONE'};
}

function reelQueueDue_(value, now) {
  const time = reelTime_(value);
  const due = Date.parse(time);
  if (due <= now || due > now + 90 * REEL_DAY) prepError_('Укажи будущее время в пределах 90 дней.');
  return time;
}

function reelQueueStandby_(jobs, due, except) {
  if (jobs.some(job => job.id !== except && !REEL_TERMINAL.includes(job.phase) &&
    Math.abs(Date.parse(job.due) - Date.parse(due)) < 5 * REEL_MINUTE))
    prepError_('Между публикациями этой очереди нужно не менее пяти минут.');
}

function reelQueueOptions_(args) {
  const options = {};
  if (args.trial !== undefined && typeof args.trial !== 'boolean')
    prepError_('trial должен быть true или false.');
  if (args.trial === true) options.trial = true;
  if (args.isAiGenerated !== undefined) {
    if (typeof args.isAiGenerated !== 'boolean') prepError_('isAiGenerated должен быть true или false.');
    options.isAiGenerated = args.isAiGenerated;
  }
  if (args.collaborators !== undefined) {
    if (!Array.isArray(args.collaborators) || args.collaborators.length > 3)
      prepError_('Укажи до трёх имён пользователей Instagram.');
    const names = args.collaborators.map(value => {
      const username = typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : '';
      if (!/^[a-z0-9_][a-z0-9_.]{0,29}$/.test(username) || username.endsWith('.') ||
          username.includes('..') || username === ACCOUNT)
        prepError_('Проверь имя соавтора Instagram.');
      return username;
    });
    if (new Set(names).size !== names.length) prepError_('Каждого соавтора можно указать один раз.');
    if (names.length) options.collaborators = names;
  }
  return options;
}

function reelQueueMediaParams_(job) {
  const params = {media_type:'REELS', video_url:job.video, cover_url:job.cover,
    caption:job.caption};
  if (job.trial) params.trial_params = JSON.stringify({graduation_strategy:'MANUAL'});
  else params.share_to_feed = String(job.shareToFeed);
  if (job.isAiGenerated !== undefined) params.is_ai_generated = String(job.isAiGenerated);
  if (job.collaborators?.length) params.collaborators = JSON.stringify(job.collaborators);
  return params;
}

function reelQueueSchedule_(args) {
  if (args.approved !== true) prepError_('Нужно явное утверждение видео, обложки, описания и времени.');
  if ((typeof args.caption === 'string') === (typeof args.captionFile === 'string'))
    prepError_('Передай caption или captionFile.');
  const due = reelQueueDue_(args.publishAt, Date.now());
  const video = reelDriveFile_(args.videoFile, 'video/mp4', 45000000);
  const cover = reelDriveFile_(args.coverFile, 'image/jpeg', 8000000);
  const caption = typeof args.caption === 'string' ? args.caption :
    reelDriveFile_(args.captionFile,'text/plain',24000).file.getBlob().getDataAsString('UTF-8').replace(/^\uFEFF/,'');
  if (caption.length > 2200) prepError_('Описание превышает 2200 символов.');
  if (args.shareToFeed !== undefined && typeof args.shareToFeed !== 'boolean') prepError_('Некорректный shareToFeed.');
  const options = reelQueueOptions_(args);
  const job = {...options,id:'reel-' + Utilities.getUuid(), videoFile:video.file.getId(), coverFile:cover.file.getId(),
    videoRevision:+video.file.getLastUpdated(), coverRevision:+cover.file.getLastUpdated(),
    videoSize:video.size, coverSize:cover.size, caption, due, shareToFeed:!options.trial && args.shareToFeed !== false,
    approved:new Date().toISOString(), phase:'SCHEDULED'};
  return withLock_(() => {
    const jobs = reelQueueJobs_();
    const same = jobs.find(item => item.videoFile === job.videoFile && !['CANCELLED','FAILED'].includes(item.phase));
    if (same && same.auditPending) reelQueueSync_(same);
    if (same && same.due === job.due && same.coverFile === job.coverFile && same.caption === job.caption &&
        same.shareToFeed === job.shareToFeed && same.trial === job.trial &&
        same.isAiGenerated === job.isAiGenerated && JSON.stringify(same.collaborators) === JSON.stringify(job.collaborators) && same.videoRevision === job.videoRevision && same.coverRevision === job.coverRevision)
      return reelQueuePublic_(same);
    if (same) prepError_('Этот файл уже в очереди. Для изменения времени используй перенос.');
    if (jobs.length >= REEL_CAPACITY)
      prepError_('Очередь заполнена.');
    reelQueueStandby_(jobs, due);
    reelQueueSync_(job);
    return reelQueuePublic_(job);
  });
}

function reelQueueChange_(args, cancel) {
  if (args.approved !== true) prepError_('Подтверди изменение конкретного задания.');
  return withLock_(() => {
    const jobs = reelQueueJobs_();
    const job = jobs.find(item => item.id === args.jobId);
    if (!job) prepError_('Задание этой очереди не найдено.');
    if (cancel && job.phase === 'CANCELLED') return reelQueuePublic_(job);
    if (['PUBLISH_PENDING','VERIFYING', ...REEL_TERMINAL].includes(job.phase))
      prepError_('Задание уже завершено или передано Meta на публикацию.');
    const lease = JSON.parse(store_().getProperty(REEL_QUEUE_LEASE) || 'null');
    if (lease?.id === job.id && lease.until > Date.now()) prepError_('Задание обрабатывается. Повтори через минуту.');
    if (cancel) job.phase = 'CANCELLED';
    else {
      const due = reelQueueDue_(args.publishAt, Date.now());
      reelQueueStandby_(jobs, due, job.id);
      job.due = due;
      job.phase = 'SCHEDULED';
      job.reset = true;
      job.attempts = 0;
      job.next = 0;
    }
    job.note = '';
    reelQueueSync_(job);
    return reelQueuePublic_(job);
  });
}

function reelQueueList_() {
  const legacy = JSON.parse(store_().getProperty('IG_JOB') || 'null');
  return {timezone:'UTC', capacity:REEL_CAPACITY,
    jobs:reelQueueJobs_().sort((a,b)=>Date.parse(a.due)-Date.parse(b.due)).map(reelQueuePublic_),
    legacy:legacy ? {videoHash:legacy.key, due:legacy.due, state:legacy.phase, permalink:legacy.link || null} : null};
}

function reelQueueStatus_(args) {
  if (typeof args.jobId === 'string' && /^reel-[a-f0-9-]{36}$/.test(args.jobId)) {
    const job = reelQueueJobs_().find(item => item.id === args.jobId);
    return job ? reelQueuePublic_(job) : reelQueueHistory_(args.jobId);
  }
  if (typeof args.videoHash !== 'string' || !/^[a-f0-9]{64}$/.test(args.videoHash))
    prepError_('Укажи jobId или videoHash.');
  const job = reelQueueJobs_().find(item => item.key === args.videoHash && !['FAILED','CANCELLED'].includes(item.phase));
  if (job) return reelQueuePublic_(job);
  const legacy = bridgeReelStatus_(args.videoHash);
  if (legacy.state !== 'NOT_QUEUED') return legacy;
  const hit = registry_().getRange('K:K').createTextFinder('SHA-256: ' + args.videoHash).findNext();
  if (!hit) return legacy;
  return reelQueueHistory_(hit.getSheet().getRange(hit.getRow(), 1).getDisplayValue());
}

function reelQueueDuplicate_(hash, except) {
  if (reelQueueJobs_().some(job => job.id !== except && job.key === hash && !['FAILED','CANCELLED'].includes(job.phase)))
    return true;
  const previous = JSON.parse(store_().getProperty('IG_JOB') || 'null');
  if (previous?.key === hash) return true;
  const tab = registry_();
  if (tab.getRange('A:A').createTextFinder(hash).matchEntireCell(true).findNext()) return true;
  return tab.getRange('K:K').createTextFinder('SHA-256: ' + hash).findAll()
    .some(hit => ['VERIFIED','PUBLISH_REVIEW'].includes(tab.getRange(hit.getRow(), 4).getDisplayValue()));
}

function reelTemporaryRoute_(job) {
  if (!/^reel-[a-f0-9-]{36}$/.test(job.id)) throw new Error('Invalid queue job ID');
  return HOSTING_SITE + '/channels/r-' + job.id.slice(5).replace(/-/g,'').slice(0, 18);
}

function reelTemporaryApi_(route, method) {
  const response = UrlFetchApp.fetch(HOSTING_API + route, {method, headers:{
    Authorization:'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project':REELS_HOST
  }, muteHttpExceptions:true, followRedirects:false});
  const code = response.getResponseCode();
  if (code === 404) return null;
  if (code < 200 || code >= 300) prepError_('Firebase Hosting HTTP ' + code + '.');
  return response.getContentText() ? JSON.parse(response.getContentText()) : {};
}

function reelTemporaryClean_(job) {
  const channel = reelTemporaryRoute_(job);
  reelTemporaryApi_(channel, 'delete');
  if (reelTemporaryApi_(channel, 'get') !== null) throw new Error('Канал Firebase ещё существует.');
  if (job.version) {
    reelTemporaryApi_(job.version, 'delete');
    const version = reelTemporaryApi_(job.version, 'get');
    if (version && version.status !== 'DELETED')
      throw new Error('Версия Firebase ещё существует.');
  }
  delete job.channel;
  delete job.version;
  delete job.video;
  delete job.cover;
}

function reelTemporaryStage_(job, persist) {
  const video = reelDriveFile_(job.videoFile, 'video/mp4', 45000000);
  const cover = reelDriveFile_(job.coverFile, 'image/jpeg', 8000000);
  if (+video.file.getLastUpdated() !== job.videoRevision || +cover.file.getLastUpdated() !== job.coverRevision ||
      video.size !== job.videoSize || cover.size !== job.coverSize) prepError_('Файл изменился после утверждения.');
  const mp4 = reelReadAsset_(video, 'video/mp4');
  const jpeg = reelReadAsset_(cover, 'image/jpeg');
  if (+video.file.getLastUpdated() !== job.videoRevision || +cover.file.getLastUpdated() !== job.coverRevision)
    prepError_('Файл изменился после утверждения.');
  if (persist) {
    withLock_(() => {
      if (reelQueueDuplicate_(mp4.hash, job.id)) prepError_('Видео с таким SHA-256 уже зарегистрировано.');
      job.key = mp4.hash;
      job.coverHash = jpeg.hash;
      reelQueueSave_(job);
    });
  } else Object.assign(job,{key:mp4.hash, coverHash:jpeg.hash});
  const route = reelTemporaryRoute_(job);
  const channel = reelTemporaryApi_(route, 'get') || firebaseApi_(
    HOSTING_SITE + '/channels?channelId=' + route.split('/').pop(), 'post', {ttl:'86400s', retainedReleaseCount:1}
  );
  if (channel.name !== route || !new RegExp('^https://' + REELS_HOST + '--[a-z0-9-]+[.]web[.]app$').test(channel.url))
    prepError_('Неожиданный URL временного канала Firebase.');
  Object.assign(job,{channel:route, video:channel.url+'/reels/video.mp4', cover:channel.url+'/reels/cover.jpg'});
  if (persist) reelQueueSave_(job);
  if (!channel.release?.version) {
    if (job.version) reelTemporaryApi_(job.version, 'delete');
    firebaseStage_([{path:'/reels/video.mp4',blob:mp4.blob},{path:'/reels/cover.jpg',blob:jpeg.blob}],
      route, version => {job.version = version; if (persist) reelQueueSave_(job);});
  } else job.version = channel.release.version.name;
  verifyMedia_(job);
}

function reelQueueEligible_(job, now) {
  if ((job.next || 0) > now) return false;
  if (REEL_TERMINAL.includes(job.phase))
    return !!(job.auditPending || job.channel || job.version) || job.updated < now - 5 * REEL_MINUTE;
  if (job.reset || job.auditPending) return true;
  if (job.phase === 'READY') return now >= Date.parse(job.due);
  if (job.phase === 'SCHEDULED') return now >= Date.parse(job.due) - REEL_LEAD;
  return true;
}

function reelQueueAdvance_(job, now, effects) {
  if (job.reset) {
    if (job.channel || job.version) effects.clean(job);
    for (const key of ['container','status','started','key','coverHash','reset']) delete job[key];
    return;
  }
  if (job.phase === 'SCHEDULED') {
    effects.stage(job);
    job.phase = 'STAGED';
    return;
  }
  if (job.phase === 'STAGED') {
    job.container = effects.create(job);
    job.started = now;
    job.phase = 'PROCESSING';
    return;
  }
  if (job.phase === 'PROCESSING') {
    job.status = effects.container(job);
    if (job.status === 'FINISHED') job.phase = 'READY';
    else if (['ERROR','EXPIRED'].includes(job.status) || now - job.started > 20 * REEL_MINUTE) job.phase = 'STAGED';
    else if (job.status === 'PUBLISHED') job.phase = 'PUBLISH_REVIEW';
    else if (job.status !== 'IN_PROGRESS') throw new Error('Неизвестное состояние контейнера.');
    if (job.phase === 'STAGED') throw new Error('Контейнер требует повторной подготовки.');
    return;
  }
  if (job.phase === 'PUBLISH_PENDING') {
    job.phase = 'PUBLISH_REVIEW';
    job.note = 'Meta не подтвердила ответ на отправку. Проверь профиль перед любым повтором.';
    return;
  }
  if (job.phase === 'READY' && now >= Date.parse(job.due)) {
    job.phase = 'PUBLISH_PENDING';
    effects.persist(job);
    job.media = effects.publish(job);
    job.phase = 'VERIFYING';
    effects.persist(job);
  }
  if (job.phase === 'VERIFYING') {
    const result = effects.verify(job);
    Object.assign(job,{phase:'VERIFIED', link:result.permalink, published:new Date(result.timestamp).toISOString(), note:''});
  }
}

function reelQueueRetry_(job, now, error) {
  job.attempts = (job.attempts || 0) + 1;
  job.note = String(error.message || error).slice(0, 220);
  job.next = now + Math.min(job.attempts, 6) * REEL_MINUTE;
  if (job.phase === 'PUBLISH_PENDING') {
    job.phase = 'PUBLISH_REVIEW';
    job.note = 'Результат отправки неизвестен. Повторная публикация заблокирована.';
  } else if ((job.attempts >= 4 || job.note === 'Окно публикации истекло.') && !REEL_TERMINAL.includes(job.phase)) {
    job.phase = job.phase === 'VERIFYING' ? 'PUBLISH_REVIEW' : 'FAILED';
  }
}

function tickDriveReelQueue() {
  if (config_('PUBLISH_ENABLED') !== 'true') return;
  const started = Date.now();
  const processed = new Set();
  while (processed.size < 4 && Date.now() - started < 140000) {
    const id = runDriveReelQueueJob_(processed);
    if (!id) return;
    processed.add(id);
  }
}

function runDriveReelQueueJob_(processed) {
  const now = Date.now();
  const claim = withLock_(() => {
    const store = store_();
    const lease = JSON.parse(store.getProperty(REEL_QUEUE_LEASE) || 'null');
    if (lease?.until > now) return null;
    const job = reelQueueJobs_().filter(item => !processed.has(item.id) && reelQueueEligible_(item, now))
      .sort((a,b) => Number(REEL_TERMINAL.includes(a.phase)) - Number(REEL_TERMINAL.includes(b.phase)) ||
        Date.parse(a.due) - Date.parse(b.due))[0];
    if (!job) return null;
    store.setProperty(REEL_QUEUE_LEASE, JSON.stringify({id:job.id,until:now + 7 * REEL_MINUTE}));
    return job;
  });
  if (!claim) return;
  const job = claim;
  try {
    if (REEL_TERMINAL.includes(job.phase)) {
      if (job.channel || job.version) reelTemporaryClean_(job);
      else if (!job.auditPending && job.updated < now - 5 * REEL_MINUTE) {
        store_().deleteProperty(REEL_QUEUE_PREFIX + job.id);
        return;
      }
    } else if (!job.auditPending || reelQueueEligible_({...job,auditPending:false}, now)) {
      if (!['VERIFYING','PUBLISH_PENDING'].includes(job.phase) && now > Date.parse(job.due) + 30 * REEL_MINUTE) {
        throw new ReelPreparationError('Окно публикации истекло.');
      }
      const meta = () => activeAuth_().token;
      reelQueueAdvance_(job, now, {
        stage:item=>reelTemporaryStage_(item, true), clean:reelTemporaryClean_, persist:reelQueueSave_,
        create:item=>graphWrite_(meta(),'media',reelQueueMediaParams_(item)),
        container:item=>graph_(meta(),item.container,{fields:'status_code'}).status_code,
        publish:item=>graphWrite_(meta(),'media_publish',{creation_id:item.container}),
        verify:item=>{
          const media = graph_(meta(),item.media,{fields:'id,username,media_product_type,media_type,permalink,timestamp'});
          if (media.id !== item.media || String(media.username).toLowerCase() !== ACCOUNT ||
              media.media_product_type !== 'REELS' || media.media_type !== 'VIDEO' ||
              !/^https:\/\/(www\.)?instagram\.com\/reel\/[\w-]+\/?$/.test(media.permalink) ||
              !Number.isFinite(Date.parse(media.timestamp))) throw new Error('Meta ещё не подтвердила Reel.');
          return media;
        }
      });
    }
    job.next = 0;
    if (['READY','VERIFIED'].includes(job.phase)) job.attempts = 0;
    if (!REEL_TERMINAL.includes(job.phase)) job.note = '';
  } catch (error) {
    reelQueueRetry_(job, now, error);
  } finally {
    withLock_(() => {
      try {
        if (!store_().getProperty(REEL_QUEUE_PREFIX + job.id)) return;
        reelQueueSync_(job);
      } finally { store_().deleteProperty(REEL_QUEUE_LEASE); }
    });
  }
  return job.id;
}

function installDriveReelQueue() {
  registry_();
  if (!ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === 'tickDriveReelQueue'))
    ScriptApp.newTrigger('tickDriveReelQueue').timeBased().everyMinutes(5).create();
}
