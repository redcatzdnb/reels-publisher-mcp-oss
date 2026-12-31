import {execFileSync as run} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
const [manifest,target]=process.argv.slice(2);
const {ratio='4:5',items}=JSON.parse(readFileSync(manifest));
const size={'4:5':[1080,1350],'1:1':[1080,1080],'16:9':[1024,576],'1.91:1':[1080,566]}[ratio];
if(!size||!items.length||items.length>20)throw Error('Invalid layout');
const [w,h]=size;
mkdirSync(target);
const dir=mkdtempSync(join(tmpdir(),'rc-feed-'));
for(const [index,item] of items.entries()){
 const {file,x=.5,y=.5,zoom=1,fit='crop',footer='',background='000000'}=item;
 if(![x,y,zoom].every(Number.isFinite)||x<0||x>1||y<0||y>1||zoom<1||zoom>4||!['fit','crop'].includes(fit)||!/^\w{6}$/.test(background)||!/^[0-9a-f]{6}$/i.test(background)||typeof footer!=='string'||footer.split('\n').some(l=>Array.from(l).length>32)||footer.split('\n').length>3)throw Error('Invalid frame');
 const video=/\.mp4$/i.test(file);
 if(!video&&!/\.jpe?g$/i.test(file))throw Error('JPEG or MP4');
 const v=h-(footer?144:0);
 let f=fit==='fit'?'scale='+w+':'+v+':force_original_aspect_ratio=decrease:force_divisible_by=2,pad='+w+':'+v+':(ow-iw)*'+x+':(oh-ih)*'+y+':0x'+background:
 'scale='+2*Math.ceil(w*zoom/2)+':'+2*Math.ceil(v*zoom/2)+':force_original_aspect_ratio=increase:force_divisible_by=2,crop='+w+':'+v+':(iw-ow)*'+x+':(ih-oh)*'+y;
 if(footer){
   writeFileSync(join(dir,'text.txt'),footer);
   f+=',pad='+w+':'+h+':0:0:black,drawtext=textfile=text.txt:expansion=none:fontcolor=white:fontsize=28:line_spacing=6:x=(w-text_w)/2:y='+v+'+(144-text_h)/2';
 }
 const out=resolve(target,String(index+1).padStart(2,'0'));
 const render=(input,args)=>run('ffmpeg',['-nostdin','-n','-loglevel','error','-i',input,...args],{cwd:dir,stdio:'inherit'});
 render(resolve(file),['-vf',f+',setsar=1','-map_metadata','-1',...video?['-map','0:v:0','-map','0:a:0?','-c:v','libx264','-pix_fmt','yuv420p','-c:a','copy','-movflags','+faststart',out+'.mp4']:['-frames:v','1','-q:v','2',out+'.jpg']]);
 if(video)render(out+'.mp4',['-frames:v','1',out+'-preview.jpg']);
}
