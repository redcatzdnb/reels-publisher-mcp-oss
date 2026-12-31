// Independent feed queue. No writes to IG_JOB or ReelQueue.
function feedHash_(v) {
  return bridgeHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(v),Utilities.Charset.UTF_8));
}
function feedAsset_(i) {
  const video=i.type==='VIDEO';
  if(!video&&i.type!=='IMAGE') prepError_('IMAGE или VIDEO');
  const mime=video?'video/mp4':'image/jpeg';
  const src=i.renderKey?rcCopy_(i.file,video):reelDriveFile_(i.file,mime,video?45000000:8000000);
  const asset=reelReadAsset_(src,mime);
  if(i.hash && i.hash!==asset.hash) prepError_('Материал изменился');
  return {asset,file:src.file.getId()};
}
function feedPreview_(a,preview=false) {
  let layout;
  if(a.ratio){
    layout=rcLayout_(a,preview);
    if(!layout.args)return layout;
    a=layout.args;
  }
  if(!Array.isArray(a.items)||!(a.kind==='photo'?a.items.length===1&&a.items[0].type==='IMAGE':
    a.kind==='carousel'&&a.items.length>=2&&a.items.length<=20)) prepError_('Проверь формат и число слайдов');
  const mode=a.captionMode||'single';
  if(!['single','numbered','native'].includes(mode)) prepError_('Режим подписи недоступен');
  let caption=a.caption||'';
  if(typeof caption!=='string') prepError_('Проверь описание');
  const items=a.items.map((i,n)=>{
    if(Object.keys(i).some(k=>!(layout&&k==='renderKey')&&!['type','file','slideText','altText'].includes(k))) prepError_('Требуется предварительная обработка');
    const text=i.slideText||'',alt=i.altText||'';
    if(typeof text!=='string'||typeof alt!=='string'||text.length>2200||alt.length>1000||alt&&i.type!=='IMAGE') prepError_('Проверь текст слайда');
    if(text&&mode==='single') prepError_('Выбери режим подписи');
    if(text&&mode==='numbered') caption+=(caption?'\n\n':'')+(n+1)+'. '+text;
    const {asset,file}=feedAsset_(i);
    return {...(layout?{renderKey:i.renderKey}:{}),file,type:i.type,hash:asset.hash,size:asset.size,altText:alt,slideText:text};
  });
  if(caption.length>2200||new Set(items.map(i=>i.hash)).size!==items.length) prepError_('Повтор или длинное описание');
  const draft={kind:a.kind,items,caption,mode};
  return {...(layout&&preview?{images:layout.images}:{}),...draft,revision:feedHash_(draft),schedulable:mode!=='native'&&items.reduce((s,i)=>s+i.size,0)<=45000000};
}
function feedRows_(create) {
  const book=SpreadsheetApp.openById(SHEET_ID);
  let sheet=book.getSheetByName('RC_Feed_v1');
  if(!sheet&&create) {
    sheet=book.insertSheet('RC_Feed_v1');
    sheet.appendRow(['ID','Due UTC','State','Permalink','JSON']);
  }
  const rows=!sheet||sheet.getLastRow()<2?[]:sheet.getRange(2,5,sheet.getLastRow()-1,1).getValues().map(r=>JSON.parse(r[0]));
  return {rows,save(j){
    const data=JSON.stringify(j);
    if(data.length>48000) prepError_('Слишком большой черновик');
    const i=rows.findIndex(r=>r.id===j.id);
    sheet.getRange(i<0?rows.length+2:i+2,1,1,5).setValues([[j.id,j.due,j.state,j.link||'',data]]);
    SpreadsheetApp.flush();
  }};
}
function feedView_(j) {
  return {jobId:j.id,kind:j.kind,state:j.state,due:j.due,revision:j.revision,count:j.items.length,permalink:j.link||null};
}
function feedDispatch_(name,a) {
  if(name==='instagram_preview_post_from_drive') return feedPreview_(a,true);
  if(name==='instagram_list_post_queue') return {reels:reelQueueList_(),feed:feedRows_(false).rows.map(feedView_)};
  if(name==='instagram_post_status') {
    const j=feedRows_(false).rows.find(j=>j.id===a.jobId);
    if(!j) prepError_('Задание не найдено');
    return feedView_(j);
  }
  if(a.approved!==true) prepError_('Требуется утверждение');
  const schedule=name==='instagram_schedule_post_from_drive';
  if(schedule&&store_().getProperty('FEED_ENABLED')==='no') prepError_('Планировщик фото на проверке');
  const d=schedule?feedPreview_(a):null;
  if(schedule&&(!d.schedulable||d.revision!==a.revision||!/^[-a-zA-Z0-9_]{8,80}$/.test(a.requestId||''))) prepError_('Проверь версию, режим и размер');
  const cancel=name==='instagram_cancel_post';
  const due=cancel?null:new Date(reelTime_(a.publishAt)).toISOString();
  if(due&&Date.parse(due)<=Date.now()) prepError_('Укажи будущее время');
  return withLock_(()=>{
    const db=feedRows_(schedule);
    let j=db.rows.find(j=>j.id===a.jobId);
    if(schedule) {
      const key=feedHash_(d.items.map(i=>i.hash));
      const prev=db.rows.find(r=>r.requestId===a.requestId);
      if(prev) {
        if(prev.originalDue!==due||prev.originalRevision!==a.revision) prepError_('Конфликт requestId');
        return feedView_(prev);
      }
      if(db.rows.some(r=>r.key===key&&r.state!=='CANCELLED')) prepError_('Дубликат');
      j={...d,key,id:'feed-'+Utilities.getUuid(),requestId:a.requestId,originalDue:due,originalRevision:a.revision,due,state:'QUEUED'};
    } else {
      if(!j||j.state!=='QUEUED'||j.revision!==a.revision||(!cancel&&name!=='instagram_reschedule_post')) prepError_('Задание недоступно');
      if(cancel) j.state='CANCELLED'; else j.due=due;
      j.revision=feedHash_([j.revision,j.state,j.due]);
    }
    if(schedule&&!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==='tickFeedPosts'))
      ScriptApp.newTrigger('tickFeedPosts').timeBased().everyMinutes(1).create();
    db.save(j);
    return feedView_(j);
  });
}
function feedAdvance_(j,now,io) {
  if(j.state==='QUEUED'&&now>=Date.parse(j.due)-1800000) {
    j.state='STAGING'; io.save(j);
    j.base=io.stage(j); j.children=[]; j.state='BUILDING'; io.save(j);
  }
  if(j.state==='BUILDING') {
    for(let n=j.children.length;n<j.items.length;n++){
      const i=j.items[n],p=i.type==='VIDEO'?{media_type:'VIDEO',video_url:j.base+i.path}:{image_url:j.base+i.path};
      if(i.altText) p.alt_text=i.altText;
      if(j.kind==='photo') p.caption=j.caption; else p.is_carousel_item='true';
      j.children.push(io.create(p)); io.save(j);
    }
    if(!j.children.every(io.ready)) return;
    j.parent=j.kind==='photo'?j.children[0]:io.create({media_type:'CAROUSEL',caption:j.caption,children:j.children.join(',')});
    j.state='READY';io.save(j);
  }
  if(j.state==='READY'&&now>=Date.parse(j.due)&&io.ready(j.parent)){
    j.state='PUBLISH_REVIEW';io.save(j);
    j.media=io.publish(j.parent);j.state='VERIFYING';io.save(j);
  }
  if(j.state==='VERIFYING'){
    const m=io.verify(j.media);
    if(m.id!==j.media||m.username!==ACCOUNT||!/^https:\/\/www\.instagram\.com\//.test(m.permalink)||!(Date.parse(m.timestamp)>=Date.parse(j.due)-60000)) return;
    if(j.kind==='photo'?m.media_type!=='IMAGE':m.media_type!=='CAROUSEL_ALBUM'||m.children?.data?.length!==j.items.length||!j.items.every((v,i)=>m.children.data[i].media_type===v.type)) return;
    j.link=m.permalink;j.state='VERIFIED';io.save(j);
  }
}
function tickFeedPosts() {
  if (config_('PUBLISH_ENABLED') !== 'true') return;
  if(store_().getProperty('FEED_ENABLED')==='no') return;
  const now=Date.now();
  const j=withLock_(()=>{
    const db=feedRows_(false);
    const next=db.rows.filter(r=>!(r.lease>now)&&(
      (r.state==='VERIFIED'&&r.channel)||
      (['QUEUED','BUILDING','READY','VERIFYING'].includes(r.state)&&Date.parse(r.due)<=now+(r.state==='READY'?0:1800000))
    )).sort((a,b)=>Date.parse(a.due)-Date.parse(b.due))[0];
    if(next){next.lease=now+420000;db.save(next);}
    return next;
  });
  if(!j)return;
  const save=()=>withLock_(()=>feedRows_(false).save(j));
  try {
    if(!/^feed-[a-f0-9-]{36}$/.test(j.id))throw Error('ID');
    const route=HOSTING_SITE+'/channels/f-'+j.id.slice(5).replace(/-/g,'').slice(0,18);
    if(j.state==='VERIFIED'){
      if(j.channel!==route)throw Error('Channel');
      reelTemporaryApi_(route,'delete');
      if(reelTemporaryApi_(route,'get'))throw Error('Cleanup');
      if(j.version&&j.version.startsWith(HOSTING_SITE+'/versions/')) {
        reelTemporaryApi_(j.version,'delete');
        const v=reelTemporaryApi_(j.version,'get');
        if(v&&v.status!=='DELETED')throw Error('Version');
      }
      delete j.channel;return;
    }
    if(now>Date.parse(j.due)+1800000&&j.state!=='VERIFYING'){j.state='EXPIRED';return;}
    const token=activeAuth_().token;
    feedAdvance_(j,now,{
      save,
      stage(){
        const assets=j.items.map((i,n)=>{
          i.path='/reels/'+n+(i.type==='VIDEO'?'.mp4':'.jpg');
          return {path:i.path,blob:feedAsset_(i).asset.blob};
        });
        const c=firebaseApi_(HOSTING_SITE+'/channels?channelId='+route.split('/').pop(),'post',{ttl:'86400s',retainedReleaseCount:1});
        if(c.name!==route||!new RegExp('^https://' + REELS_HOST + '--[a-z0-9-]+[.]web[.]app$').test(c.url))throw Error('Hosting');
        j.channel=route;save();
        firebaseStage_(assets,route,v=>{j.version=v;save();});
        return c.url;
      },
      create:p=>graphWrite_(token,'media',p),
      ready:id=>{
        const s=graph_(token,id,{fields:'status_code'}).status_code;
        if(['ERROR','EXPIRED'].includes(s))j.state='REVIEW';
        return s==='FINISHED';
      },
      publish:id=>graphWrite_(token,'media_publish',{creation_id:id}),
      verify:id=>graph_(token,id,{fields:'id,username,media_type,permalink,timestamp'+(j.kind==='carousel'?',children.limit(20){media_type}':'')})
    });
  }catch(e){
    j.errors=(j.errors||0)+1;
    if(j.state==='STAGING'||j.errors>=4&&['BUILDING','READY','VERIFYING'].includes(j.state)) j.state='REVIEW';
  }finally{j.lease=0;save();}
}

function checkFeedIsolation() {
  const sizes=[1,2,10,20];
  for(const n of sizes){
    const j={kind:n===1?'photo':'carousel',state:'QUEUED',due:new Date(3600000).toISOString(),items:Array.from({length:n},(_,k)=>({type:k%2?'VIDEO':'IMAGE',path:'/test'+k}))};
    let count=0;
    feedAdvance_(j,3500000,{save:()=>{},stage:()=>'',create:()=>String(++count),ready:()=>true,publish:()=>{throw Error('unexpected publish')}});
    if(j.state!=='READY'||count!==(n===1?1:n+1)) throw Error('Invalid test');
  }
  console.log('Feed isolated OK 1,2,10,20');
}
