const RC_FOLDER = config_('DRIVE_RENDER_FOLDER_ID');
function rcCopy_(id,video){
  const file=DriveApp.getFileById(id),p=file.getParents(),size=file.getSize();
  if(!p.hasNext()||p.next().getId()!==RC_FOLDER||file.isTrashed()||size<1||size>(video?45000000:8000000)||file.getMimeType()!==(video?'video/mp4':'image/jpeg'))prepError_('Проверь готовую копию');
  return {file,size};
}
function rcLayout_(a,preview){
  if(!['4:5','1:1','16:9','1.91:1'].includes(a.ratio)||!Array.isArray(a.items)||!a.items.length||a.items.length>20)prepError_('Проверь формат');
  if(a.kind==='photo'?a.items.length!==1||a.items[0].type!=='IMAGE':a.kind!=='carousel'||a.items.length<2)prepError_('Проверь состав');
  const folder=DriveApp.getFolderById(RC_FOLDER),db=store_(),images=[],pending=[],items=[];
  let total=0;
  for(const i of a.items){
    const {type,file,x=.5,y=.5,zoom=1,fit='crop',background='000000',footer='',slideText='',altText=''}=i;
    const video=type==='VIDEO';
    if(!['IMAGE','VIDEO'].includes(type)||![x,y,zoom].every(Number.isFinite)||x<0||y<0||x>1||y>1||zoom<1||zoom>4||!['fit','crop'].includes(fit)||fit==='fit'&&zoom!==1||!/^[a-f0-9]{6}$/i.test(background)||typeof footer!=='string'||footer.split('\n').length>3||footer.split('\n').some(l=>Array.from(l).length>32))prepError_('Проверь параметры кадра');
    const src=reelDriveFile_(file,video?'video/mp4':'image/jpeg',video?45000000:8000000);
    total+=src.size;
    const spec={v:1,id:src.file.getId(),modified:+src.file.getLastUpdated(),size:src.size,type,ratio:a.ratio,x,y,zoom,fit,background,footer};
    const key=feedHash_(spec),prop='RC_CROP_'+key;
    const out=folder.getFilesByName(key+(video?'.mp4':'.jpg')),thumb=folder.getFilesByName(key+'.preview.jpg');
    if(!out.hasNext()||!thumb.hasNext()){
      if(!preview)prepError_('Сначала повтори предпросмотр');
      pending.push({prop,spec});continue;
    }
    const copy=out.next(),small=thumb.next();
    if(out.hasNext()||thumb.hasNext()||small.getSize()>250000||small.getMimeType()!=='image/jpeg')prepError_('Проверь копии');
    items.push({file:copy.getId(),type,slideText,altText,renderKey:key});
    if(preview)images.push(Utilities.base64Encode(small.getBlob().getBytes()));
  }
  if(total>45000000)prepError_('Сумма исходников больше 45 МБ');
  if(pending.length){
    withLock_(()=>{
      const keys=db.getKeys().filter(k=>k.startsWith('RC_CROP_'));
      if(keys.length+pending.filter(p=>!keys.includes(p.prop)).length>40)prepError_('Дождись обработки кадров');
      for(const {prop,spec} of pending)if(!db.getProperty(prop))db.setProperty(prop,JSON.stringify({spec,until:Date.now()+86400000}));
    });
    return {state:'RENDERING',remaining:pending.length,schedulable:false,retry:'Повтори предпросмотр через минуту. Mac и Google Drive должны быть включены.'};
  }
  return {args:{...a,items},images};
}
function rcRenderRequest_(data){
  if(!rcVerify_(data.payload,data.signature))throw Error('Denied');
  const {ts,key,op}=JSON.parse(data.payload);
  if(!Number.isSafeInteger(ts)||Math.abs(ts-Date.now())>90000)throw Error('Expired');
  const db=store_();
  if(op==='poll'){
    const jobs=[];
    for(const prop of db.getKeys().filter(k=>/^RC_CROP_[a-f0-9]{64}$/.test(k))){
      const item=JSON.parse(db.getProperty(prop));
      if(!item)continue;
      if(item.until<Date.now()){db.deleteProperty(prop);continue;}
      jobs.push({key:prop.slice(8),...item.spec});
    }
    return {jobs};
  }
  if(!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid');
  const prop='RC_CROP_'+key,item=JSON.parse(db.getProperty(prop));
  if(!item||item.until<Date.now()||feedHash_(item.spec)!==key)throw Error('Stale');
  if(op==='done'){db.deleteProperty(prop);return {done:true};}
  if(op!=='read')throw Error('Denied');
  const s=item.spec,video=s.type==='VIDEO',mime=video?'video/mp4':'image/jpeg';
  const src=reelDriveFile_(s.id,mime,video?45000000:8000000);
  if(+src.file.getLastUpdated()!==s.modified||src.size!==s.size)throw Error('Changed');
  const asset=reelReadAsset_(src,mime);
  if(+src.file.getLastUpdated()!==s.modified)throw Error('Changed');
  return {bytes:Utilities.base64Encode(asset.blob.getBytes()),hash:asset.hash};
}
function rcVerify_(payload, signature) {
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{342}==$/.test(signature)) return false;
  const modulus = BigInt('0x'+bridgeHex_(Utilities.base64DecodeWebSafe(config_('RENDER_RSA_MODULUS')+'==')));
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
