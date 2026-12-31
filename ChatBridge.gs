const BRIDGE_RSA_MODULUS = config_('BRIDGE_RSA_MODULUS');

function bridgeHex_(bytes) {
  return Array.from(bytes, byte => (byte & 255).toString(16).padStart(2,'0')).join('');
}
function bridgeVerify_(payload, signature) {
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{342}==$/.test(signature)) return false;
  const modulus = BigInt('0x'+bridgeHex_(Utilities.base64DecodeWebSafe(BRIDGE_RSA_MODULUS+'==')));
  const signed = BigInt('0x'+bridgeHex_(Utilities.base64Decode(signature)));
  if (signed >= modulus) return false;
  let base=signed, result=BigInt(1);
  for(let exponent=65537;exponent;exponent >>>= 1) {
    if (exponent & 1) result=(result*base)%modulus;
    base=(base*base)%modulus;
  }
  const digest = bridgeHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,payload,Utilities.Charset.UTF_8));
  const sha256Der = '3031300d060960864801650304020105000420';
  const expected = '0001'+'ff'.repeat(202)+'00'+sha256Der+digest;
  return result.toString(16).padStart(512,'0') === expected;
}
function bridgeOutput_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
function doPost(event) {
  try {
    const raw=event?.postData?.contents;
    if (typeof raw !== 'string' || raw.length > 24000) return bridgeOutput_({ok:false,error:'Invalid request'});
    const data=JSON.parse(raw);
    if(data.renderer===true)return bridgeOutput_({ok:true,data:rcRenderRequest_(data)});
    if (typeof data.payload !== 'string' || !bridgeVerify_(data.payload,data.signature))
      return bridgeOutput_({ok:false,error:'Unauthorized'});
    const call=JSON.parse(data.payload);
    if (!Number.isSafeInteger(call.ts) || Math.abs(Date.now()-call.ts)>90000 ||
        !/^[a-f0-9-]{36}$/.test(call.nonce) || !call.args || typeof call.args !== 'object')
      return bridgeOutput_({ok:false,error:'Invalid request'});
    withLock_(()=>{
      const db=store_(), now=Date.now();
      const old=JSON.parse(db.getProperty('BRIDGE_NONCES')||'[]').filter(entry=>entry[1]>now);
      if (old.some(entry=>entry[0]===call.nonce) || old.length>=120) throw Error('Duplicate request or rate limit');
      old.push([call.nonce,now+180000]);
      db.setProperty('BRIDGE_NONCES',JSON.stringify(old));
    });
    return bridgeOutput_({ok:true,data:bridgeCall_(call.name,call.args)});
  } catch(e) {
    const message=String(e.message||'');
    return bridgeOutput_({ok:false,error:e instanceof ReelPreparationError ? e.message : /^(Meta HTTP \d{3}|Недействительный ID|Ролик уже в реестре|Предыдущий ролик ещё обрабатывается|Проверьте параметры|Нужно явное утверждение|Комментарий не найден|Неверный владелец медиа|Duplicate request or rate limit)$/.test(message)?message:'Запрос не выполнен. Проверьте журнал Apps Script.'});
  }
}
function bridgeId_(id) {
  if (typeof id!=='string' || !/^\d{1,32}$/.test(id)) throw Error('Недействительный ID');
  return id;
}
function bridgeWrite_(token,path,body) {
  const result=UrlFetchApp.fetch(graphHost_()+'/'+graphVersion_()+'/'+path,{
    method:'post',payload:body,headers:{Authorization:'Bearer '+token},followRedirects:false,muteHttpExceptions:true
  });
  if (result.getResponseCode()!==200) throw Error('Meta HTTP '+result.getResponseCode());
  return {id:bridgeId_(JSON.parse(result.getContentText()).id)};
}
function bridgeComments_(token,id) {
  const media=graph_(token,id,{fields:'id,username'});
  if (media.id!==id || String(media.username).toLowerCase()!==ACCOUNT) throw Error('Неверный владелец медиа');
  return graph_(token,id+'/comments',{fields:'id,text,username,timestamp,like_count',limit:'30'}).data||[];
}
function bridgeCall_(name,args) {
  if (writeTool_(name) && config_('PUBLISH_ENABLED') !== 'true') prepError_('Writes are disabled');
  const {token,expires}=activeAuth_();
  switch(name) {
    case 'instagram_status': {
      const quota=graph_(token,auth_().accountId+'/content_publishing_limit',{fields:'quota_usage,config'}).data;
      const job=JSON.parse(store_().getProperty('IG_JOB')||'null');
      return {account:ACCOUNT,expires,quota,job:job?{state:job.phase,due:job.due,link:job.link||null}:null};
    }
    case 'instagram_list_posts':
      return graph_(token,auth_().accountId+'/media',{fields:'id,media_type,media_product_type,caption,permalink,timestamp',limit:'15'}).data||[];
    case 'instagram_list_comments':
      return bridgeComments_(token,bridgeId_(args.media_id));
    case 'instagram_reply_to_comment': {
      if (args.approved!==true || typeof args.message!=='string' || !args.message.trim() || args.message.length>1000)
        throw Error('Нужно явное утверждение');
      const comment=bridgeId_(args.comment_id);
      const recent=bridgeComments_(token,bridgeId_(args.media_id));
      if (!recent.some(row=>row.id===comment)) throw Error('Комментарий не найден');
      return bridgeWrite_(token,comment+'/replies',{message:args.message});
    }
    case 'instagram_prepare_reel_from_drive':
      return bridgePrepareDrive_(args);
    case 'instagram_reel_status':
      return reelQueueStatus_(args);
    case 'instagram_preview_post_from_drive':
    case 'instagram_list_post_queue':
    case 'instagram_post_status':
    case 'instagram_schedule_post_from_drive':
    case 'instagram_cancel_post':
    case 'instagram_reschedule_post':
      return feedDispatch_(name,args);
    case 'instagram_list_reel_queue':
      return reelQueueList_();
    case 'instagram_schedule_reel_from_drive':
      return reelQueueSchedule_(args);
    case 'instagram_reschedule_reel':
      return reelQueueChange_(args, false);
    case 'instagram_cancel_reel':
      return reelQueueChange_(args, true);
    case 'instagram_schedule_reel':
      return bridgeSchedule_(args);
    default:
      throw Error('Unsupported action');
  }
}
function bridgeSchedule_(args) {
  if (args.approved!==true) throw Error('Нужно явное утверждение');
  const {videoHash:key,coverHash,videoSize,coverSize,caption,publishAt,shareToFeed}=args;
  if (![key,coverHash].every(value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)) ||
      !Number.isInteger(videoSize)||videoSize<1||videoSize>45000000 ||
      !Number.isInteger(coverSize)||coverSize<1||coverSize>8000000 ||
      typeof caption!=='string'||caption.length>2200||typeof shareToFeed!=='boolean'||
      typeof publishAt!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(publishAt)||!Number.isFinite(Date.parse(publishAt)))
    throw Error('Проверьте параметры');
  return withLock_(()=>{
    const state=store_();
    const pending=JSON.parse(state.getProperty('IG_JOB')||'null');
    if (pending&&!['VERIFIED','CONTAINER_FAILED'].includes(pending.phase))
      throw Error('Предыдущий ролик ещё обрабатывается');
    if (reelQueueDuplicate_(key))
      throw Error('Ролик уже в реестре');
    const host=state.getProperty('FIREBASE_SITE');
    if (host!==REELS_HOST) throw Error('Проверьте параметры');
    const root='https://'+host+'.web.app/reels/'+key+'/';
    const job={key,coverHash,videoSize,coverSize,caption,shareToFeed,videoUrl:root+'video.mp4',coverUrl:root+coverHash+'.jpg',
      approved:new Date().toISOString(),due:new Date(publishAt).toISOString(),phase:'APPROVED'};
    verifyMedia_(job);
    saveJob_(job);
    return {state:job.phase,due:job.due,videoHash:key};
  });
}
