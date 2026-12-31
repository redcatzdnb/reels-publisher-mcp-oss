import {sign,createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,copyFileSync,existsSync,constants,statSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const home=fileURLToPath(new URL('.',import.meta.url));
const root=process.env.RENDER_OUTPUT_DIR;
const url=process.env.GAS_URL;
if (!root || !/^https:\/\/script[.]google[.]com\/macros\/s\/[\w-]+\/exec$/.test(url || '')) throw Error('Configure GAS_URL and RENDER_OUTPUT_DIR');
async function request(op,key){
 const payload=JSON.stringify({ts:Date.now(),nonce:randomUUID(),op,key});
 const signature=sign('sha256',Buffer.from(payload),readFileSync(process.env.RENDER_KEY_FILE)).toString('base64');
 let r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({payload,signature,renderer:true}),redirect:'manual',signal:AbortSignal.timeout(180000)});
 if([302,303].includes(r.status)){
  const u=new URL(r.headers.get('location'));
  if(u.origin!=='https://script.googleusercontent.com'||u.pathname!=='/macros/echo')throw Error('Redirect');
  r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(180000)});
 }
 if(!r.ok)throw Error('HTTP '+r.status);
 const result=await r.json();
 if(!result.ok)throw Error('Request rejected');
 return result.data;
}
async function processJob(j){
 const {key,type,ratio,x,y,zoom,fit,background,footer}=j;
 if(!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid ID');
 const ext=type==='VIDEO'?'.mp4':'.jpg';
 const out=join(root,key+ext),preview=join(root,key+'.preview.jpg');
 if(!existsSync(out)||!existsSync(preview)){
 const tmp=mkdtempSync(join(tmpdir(),'rc-feed-auto-'));
 try{
 const {bytes,hash}=await request('read',key);
 const buf=Buffer.from(bytes,'base64');
 if(buf.length!==j.size||createHash('sha256').update(buf).digest('hex')!==hash)throw Error('Hash');
 const file=join(tmp,'original'+ext);
 writeFileSync(file,buf);
 writeFileSync(join(tmp,'job.json'),JSON.stringify({ratio,items:[{file,x,y,zoom,fit,background,footer}]}));
 execFileSync(process.execPath,[join(home,'feed-render.mjs'),join(tmp,'job.json'),join(tmp,'result')],{timeout:300000,env:{...process.env,TMPDIR:tmp}});
 const media=join(tmp,'result/01'+ext),thumb=join(tmp,'thumb.jpg');
 if(statSync(media).size>(type==='VIDEO'?45000000:8000000))throw Error('Output size');
 execFileSync('ffmpeg',['-nostdin','-loglevel','error','-i',media,'-frames:v','1','-vf',type==='VIDEO'?'scale=480:-2,thumbnail=60':'scale=480:-2','-q:v','4',thumb]);
 if(!existsSync(out))copyFileSync(media,out,constants.COPYFILE_EXCL);
 if(!existsSync(preview))copyFileSync(thumb,preview,constants.COPYFILE_EXCL);
 console.log(type,statSync(media).size,statSync(thumb).size);
 }finally{rmSync(tmp,{recursive:true,force:true});}
 }
 await request('done',key);
}
try{
 const {jobs}=await request('poll');
 if(jobs.length)console.log('pending',jobs.length);
 for(const j of jobs)try{await processJob(j)}catch(e){console.error('render failed',e.code||e.message.slice(0,40));process.exitCode=1}
}catch(e){console.error('poll failed',e.cause?.code||e.message.slice(0,45));process.exitCode=1}
