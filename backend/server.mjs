import express from 'express';
import multer from 'multer';
import ffmpeg from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const app=express();
app.use((req,res,next)=>{const origin=req.headers.origin;if(origin&&(/^https:\/\/(?:all-in-one-tools-preview|all-in-one-video-studio)\.harshrathore1640\.workers\.dev$/.test(origin)||/^http:\/\/localhost:\d+$/.test(origin))){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type');}if(req.method==='OPTIONS')return res.status(204).end();next()});
const hits=new Map();
app.use('/api',(req,res,next)=>{if(req.method!=='POST')return next();const ip=req.ip||'unknown',now=Date.now(),record=hits.get(ip)||{since:now,count:0};if(now-record.since>900000){record.since=now;record.count=0}record.count++;hits.set(ip,record);if(record.count>12)return res.status(429).json({error:'Rate limit: max 12 actions per 15 minutes'});next()});
setInterval(()=>{for(const [k,v] of hits)if(Date.now()-v.since>900000)hits.delete(k)},900000).unref();
app.disable('x-powered-by');
app.use(express.json({limit:'24kb'}));
const root=path.join(os.tmpdir(),'all-in-one-video-v1');
await fsp.mkdir(root,{recursive:true});
const tasks=new Map();
let processing=false;
const MAX_SIZE=60*1024*1024, MAX_DURATION=120, TTL=25*60*1000;
const allowed=new Set(['.mp4','.webm','.mov','.m4v','.mkv','.avi']);
const upload=multer({dest:root,limits:{fileSize:MAX_SIZE,files:1},fileFilter:(req,file,cb)=>{
 const ext=path.extname(file.originalname).toLowerCase();
 cb(null,allowed.has(ext)&&file.mimetype.startsWith('video/'));
}});
const id=()=>crypto.randomBytes(12).toString('hex');
function run(binary,args,{timeout=100000}={}){
 return new Promise((resolve,reject)=>{
  const proc=spawn(binary,args,{stdio:['ignore','pipe','pipe']});
  let output='',error='',ended=false;
  const timer=setTimeout(()=>{proc.kill('SIGKILL')},timeout);
  proc.stdout.on('data',c=>output=(output+c).slice(-120000));
  proc.stderr.on('data',c=>error=(error+c).slice(-120000));
  proc.on('error',e=>{if(ended)return;ended=true;clearTimeout(timer);reject(e)});
  proc.on('close',code=>{if(ended)return;ended=true;clearTimeout(timer);if(code===0)resolve({output,error});else reject(Error('Media processing failed: '+error.slice(-400)))});
 });
}
async function probe(file){
 const r=await run(ffprobe.path,['-v','error','-show_entries','format=duration','-show_entries','stream=codec_type,width,height','-of','json',file],{timeout:12000});
 const data=JSON.parse(r.output),video=data.streams?.find(s=>s.codec_type==='video'),duration=Number(data.format?.duration);
 if(!video||!Number.isFinite(duration)||duration<=0||duration>MAX_DURATION)throw Error('Supported video duration: 1 to 120 seconds');
 if(!video.width||!video.height||video.width>3840||video.height>2160)throw Error('Unsupported video dimensions');
 return {duration:Math.round(duration*10)/10,width:video.width,height:video.height};
}
function publicJob(t){return {id:t.id,status:t.status,createdAt:t.createdAt,sourceName:t.sourceName,meta:t.meta,outputs:t.outputs.map(({file,kind,size})=>({file,kind,size})),progress:t.progress||null,error:t.error||null,analysis:t.analysis||null};}
function getTask(req,res){const t=tasks.get(req.params.id);if(!t){res.status(404).json({error:'Video session not found or expired'});return null;}return t;}
app.get('/legacy-preview',(req,res)=>res.type('html').send("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Video Studio Preview</title><style>body{margin:0;background:#f5f8ff;color:#1a2644;font:16px system-ui}main{max-width:900px;margin:35px auto;padding:20px}.card{background:white;padding:25px;border:1px solid #e0e8f8;border-radius:16px;margin:15px 0;box-shadow:0 5px 30px #dae5fa40}h1{font-size:2rem}h2{font-size:1.2rem}label{display:block;margin:15px 0;font-size:.9rem;font-weight:600}input{display:block;max-width:100%;padding:10px;margin-top:5px;border:1px solid #c4d1e5;border-radius:8px}button{background:#275ce0;color:white;border:0;border-radius:9px;padding:12px 18px;margin:5px;cursor:pointer}button:disabled{opacity:.5}video{width:100%;max-height:380px;border-radius:12px;background:#101827}pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#365076}small{color:#576982}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px}.output{display:block;padding:10px;margin-top:5px}a{color:#2359c8}</style><main><p><a href=\"https://all-in-one-tools-preview.harshrathore1640.workers.dev/\">← All-in-One Tools</a></p><h1>Video Studio <small>(preview)</small></h1><p>Free lightweight FFmpeg processing. Upload your own authorized video; files are temporarily stored and deleted after 25 minutes. Up to 60 MB and 2 minutes. Scene analysis is heuristic, not AI.</p><section class=\"card\"><h2>1 · Upload</h2><label>Video file<input id=\"file\" type=\"file\" accept=\"video/*\"></label><button id=\"upload\" onclick=\"upload()\">Upload Video</button><p id=\"message\" role=\"status\"></p><video id=\"player\" controls style=\"display:none\"></video></section><section class=\"card\"><h2>2 · Process</h2><div class=\"grid\"><label>Clip start (sec)<input id=\"start\" type=\"number\" value=\"0\" min=\"0\"></label><label>Clip end (sec)<input id=\"end\" type=\"number\" value=\"15\" min=\"1\"></label><label>Watermark X<input id=\"x\" type=\"number\" value=\"10\"></label><label>Watermark Y<input id=\"y\" type=\"number\" value=\"10\"></label><label>Width<input id=\"w\" type=\"number\" value=\"120\"></label><label>Height<input id=\"h\" type=\"number\" value=\"35\"></label></div><button onclick=\"action('clip')\">Trim MP4</button><button onclick=\"action('compress')\">Compress MP4</button><button onclick=\"action('vertical')\">Vertical 9:16</button><button onclick=\"action('watermark')\">Remove selected logo region</button><button onclick=\"action('analyze')\">Suggest scene-based clips</button><p><small>Watermark removal uses FFmpeg delogo on a manually selected rectangle. It is not automatic AI inpainting and may leave artifacts.</small></p><pre id=\"result\"></pre><div id=\"downloads\"></div></section></main><script>let id=null,outputs=new Set(),poller=null;const by=k=>document.getElementById(k);const msg=s=>by('message').textContent=s;async function request(url,opts){let r=await fetch(url,opts),d=await r.json();if(!r.ok)throw Error(d.error||'Request failed');return d}async function upload(){let f=by('file').files[0];if(!f)return msg('Select a video');if(f.size>60*1024*1024)return msg('Max 60 MB');let form=new FormData();form.append('video',f);by('upload').disabled=true;try{msg('Uploading…');let d=await request('/api/upload',{method:'POST',body:form});id=d.id;outputs=new Set();by('downloads').innerHTML='';by('player').src='/api/jobs/'+id+'/source';by('player').style.display='block';by('end').value=Math.min(d.meta.duration,15);msg('Uploaded '+d.sourceName+' · '+d.meta.duration+' seconds')}catch(e){msg(e.message)}finally{by('upload').disabled=false}}async function action(kind){if(!id)return msg('Upload a video first');let payload=kind==='clip'?{start:Number(by('start').value),end:Number(by('end').value)}:kind==='watermark'?{x:+by('x').value,y:+by('y').value,width:+by('w').value,height:+by('h').value}:{};try{msg('Processing '+kind+'…');await request('/api/jobs/'+id+'/'+kind,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});clearInterval(poller);poller=setInterval(check,1600)}catch(e){msg(e.message)}}async function check(){try{let d=await request('/api/jobs/'+id);if(d.status==='processing')return;clearInterval(poller);msg(d.error||'Processing complete');if(d.analysis)by('result').textContent=JSON.stringify(d.analysis,null,2);for(const o of d.outputs||[]){if(outputs.has(o.file))continue;outputs.add(o.file);let a=document.createElement('a');a.href='/api/jobs/'+id+'/download/'+encodeURIComponent(o.file);a.textContent='Download '+o.kind+' MP4 ('+(o.size/1048576).toFixed(1)+' MB)';a.className='output';by('downloads').append(a)}}catch(e){clearInterval(poller);msg(e.message)}}</script></html>"));
app.get('/',async(req,res)=>res.type('html').send(await fsp.readFile(new URL('./studio.html',import.meta.url),'utf8')));
app.get('/health',(req,res)=>res.json({ok:true,service:'video-processing',version:2,mode:'lightweight-ffmpeg',aiAvailable:false}));
app.get('/api/jobs/:id',(req,res)=>{const t=getTask(req,res);if(t)res.json(publicJob(t))});
app.post('/api/upload',upload.single('video'),async(req,res)=>{
 if(!req.file)return res.status(400).json({error:'Select an MP4, MOV, WebM, MKV or AVI video'});
 const file=req.file.path;
 try{
  const meta=await probe(file),jobId=id(),task={id:jobId,sourceName:path.basename(req.file.originalname).slice(0,120),source:file,sourceMime:req.file.mimetype,meta,createdAt:Date.now(),status:'ready',outputs:[]};
  tasks.set(jobId,task);
  res.status(201).json(publicJob(task));
 }catch(e){await fsp.rm(file,{force:true});res.status(400).json({error:e.message})}
});
function serveFile(req,res,file,mime){
 if(!fs.existsSync(file))return res.status(404).send('File missing');
 const size=fs.statSync(file).size,range=req.headers.range;
 res.setHeader('Accept-Ranges','bytes');
 res.setHeader('Content-Type',mime);
 res.setHeader('Cache-Control','private, no-store');
 res.setHeader('Content-Disposition',req.path.includes('/download/')?'attachment; filename="processed-video.mp4"':'inline');
 if(range){
  const m=/^bytes=(\d+)-(\d*)$/.exec(range);
  if(!m)return res.status(416).end();
  const start=Number(m[1]),end=m[2]?Math.min(size-1,Number(m[2])):size-1;
  if(start>=size||end<start)return res.status(416).end();
  res.status(206).set({'Content-Range':'bytes '+start+'-'+end+'/'+size,'Content-Length':end-start+1});
  fs.createReadStream(file,{start,end}).pipe(res);
 }else {res.setHeader('Content-Length',size);fs.createReadStream(file).pipe(res)}
}
app.get('/api/jobs/:id/source',(req,res)=>{const t=getTask(req,res);if(t)serveFile(req,res,t.source,t.sourceMime||'application/octet-stream')});
app.get('/api/jobs/:id/download/:file',(req,res)=>{
 const t=getTask(req,res);if(!t)return;
 const output=t.outputs.find(o=>o.file===req.params.file);
 if(!output)return res.status(404).json({error:'Output not found'});
 serveFile(req,res,output.path,'video/mp4');
});
function validSeconds(x,min,max){return typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max}
async function transcode(req,res,kind){
 const t=getTask(req,res);if(!t)return;
 if(processing)return res.status(429).json({error:'Processor busy. Try again after current job finishes.'});
 if(t.status==='processing')return res.status(409).json({error:'Already processing'});
 const b=req.body||{},opts=['-hide_banner','-nostdin','-y','-loglevel','error','-threads','1','-i',t.source];
 let filters=[],start=0,end=t.meta.duration;
 if(kind==='clip'){
  start=Number(b.start);end=Number(b.end);
  if(!validSeconds(start,0,t.meta.duration-1)||!validSeconds(end,start+1,t.meta.duration)||end-start>60)return res.status(400).json({error:'Choose a clip from 1 to 60 seconds within your video'});
  opts.splice(7,0,'-ss',String(start));
  opts.push('-t',String(end-start));
 }
 if(kind==='watermark'){
  const {x,y,width,height}=b;
  const n=[x,y,width,height];
  if(!n.every(Number.isInteger)||x<1||y<1||width<10||height<10||x+width>=t.meta.width||y+height>=t.meta.height)return res.status(400).json({error:'Watermark box must fit inside video with at least 1px padding'});
  filters.push('delogo=x='+x+':y='+y+':w='+width+':h='+height+':show=0');
 }
 if(kind==='vertical')filters.push('scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2');
 if(kind==='compress')filters.push('scale=trunc(min(1280\\,iw)/2)*2:trunc(ih*min(1280\\,iw)/iw/2)*2');
 if(filters.length)opts.push('-vf',filters.join(','));
 opts.push('-map','0:v:0','-map','0:a?','-c:v','libx264','-preset','ultrafast','-threads','1','-crf',kind==='compress'?'33':'25','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart');
 const output=path.join(root,t.id+'-'+kind+'-'+Date.now()+'.mp4');
 opts.push(output);
 processing=true;t.status='processing';t.progress={done:0,total:1};t.error=null;
 res.status(202).json({id:t.id,status:'processing'});
 run(ffmpeg,opts,{timeout:180000}).then(async()=>{
  let st=await fsp.stat(output);
  if(st.size>MAX_SIZE)throw Error('Output too large');
  t.outputs.push({file:path.basename(output),kind,size:st.size,path:output});
  t.status='ready';t.progress={done:1,total:1};
 }).catch(async(e)=>{t.error=e.message;t.status='failed';await fsp.rm(output,{force:true})}).finally(()=>{processing=false});
}
app.post('/api/jobs/:id/clip',(req,res)=>transcode(req,res,'clip'));
app.post('/api/jobs/:id/watermark',(req,res)=>transcode(req,res,'watermark'));
app.post('/api/jobs/:id/compress',(req,res)=>transcode(req,res,'compress'));
app.post('/api/jobs/:id/vertical',(req,res)=>transcode(req,res,'vertical'));

const allowedRatios=new Set(['original','9:16','16:9','1:1','4:5']);
function ratioFilter(ratio,quality,reframe={}){
 const zoom=Number(reframe.zoom??1),panX=Number(reframe.panX??50),panY=Number(reframe.panY??50),mode=reframe.fill==='cover'?'cover':'contain';
 if(!Number.isFinite(zoom)||zoom<1||zoom>2.5||!Number.isFinite(panX)||panX<0||panX>100||!Number.isFinite(panY)||panY<0||panY>100)throw Error('Invalid reframe parameters');
 if(ratio==='original')return quality==='480'?'scale=-2:480':quality==='720'?'scale=-2:720':'null';
 const [rw,rh]=ratio.split(':').map(Number),h=quality==='480'?480:720,w=Math.round(h*rw/rh/2)*2;
 if(mode==='contain'&&zoom===1)return 'scale='+w+':'+h+':force_original_aspect_ratio=decrease,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2';
 const scaledW=Math.round(w*zoom/2)*2,scaledH=Math.round(h*zoom/2)*2;
 return 'scale='+scaledW+':'+scaledH+':force_original_aspect_ratio=increase,crop='+w+':'+h+':(iw-ow)*'+(panX/100).toFixed(3)+':(ih-oh)*'+(panY/100).toFixed(3);
}
app.post('/api/jobs/:id/generate',async(req,res)=>{
 const t=getTask(req,res);if(!t)return;
 if(processing)return res.status(429).json({error:'Processor busy. Please retry shortly.'});
 const clips=req.body?.clips,ratio=req.body?.ratio||'9:16',quality=String(req.body?.quality||'720');
 if(!Array.isArray(clips)||!clips.length||clips.length>5||!allowedRatios.has(ratio)||!['480','720'].includes(quality))return res.status(400).json({error:'Select 1–5 clips, aspect ratio and export quality'});
 const total=clips.reduce((sum,c)=>sum+Number(c.end)-Number(c.start),0);
 const reframe=req.body?.reframe||{};let filter;
 try{filter=ratioFilter(ratio,quality,reframe)}catch(e){return res.status(400).json({error:e.message})}
 if(total>180||!clips.every(c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.start>=0&&c.end>c.start&&c.end<=t.meta.duration+.01&&c.end-c.start<=60&&c.end-c.start>=1))return res.status(400).json({error:'Clip ranges must be valid; max 60 seconds each and 180 seconds combined'});
 processing=true;t.status='processing';t.error=null;t.progress={done:0,total:clips.length};
 res.status(202).json({id:t.id,status:'processing',total:clips.length});
 try{
  for(let i=0;i<clips.length;i++){
   const {start,end}=clips[i],out=path.join(root,t.id+'-clip-'+(i+1)+'-'+Date.now()+'.mp4');
   const args=['-hide_banner','-nostdin','-y','-loglevel','error','-threads','1','-ss',String(start),'-i',t.source,'-t',String(end-start),'-vf',filter,'-map','0:v:0','-map','0:a?','-c:v','libx264','-preset','ultrafast','-threads','1','-crf','27','-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart',out];
   try{await run(ffmpeg,args,{timeout:160000});const st=await fsp.stat(out);if(st.size>MAX_SIZE)throw Error('Output too large');t.outputs.push({file:path.basename(out),kind:'clip '+(i+1),size:st.size,path:out});}
   catch(e){await fsp.rm(out,{force:true});throw e}
   t.progress={done:i+1,total:clips.length};
  }
  t.status='ready';
 }catch(e){t.status='failed';t.error=e.message}finally{processing=false}
});

app.post('/api/jobs/:id/analyze',async(req,res)=>{
 const t=getTask(req,res);if(!t)return;
 if(processing)return res.status(429).json({error:'Processor busy'});
 processing=true;t.status='processing';res.status(202).json({status:'processing',id:t.id});
 const dur=t.meta.duration;
 const want=Math.max(1,Math.min(5,Number.parseInt(req.body?.count,10)||3));const requestedLength=Math.max(10,Math.min(60,Number.parseInt(req.body?.duration,10)||30));
 run(ffmpeg,['-hide_banner','-nostdin','-i',t.source,'-vf',"fps=1,scale=240:-2,select='gt(scene,0.27)',showinfo",'-an','-f','null','-'],{timeout:75000}).then(({error})=>{
  const cutTimes=[...error.matchAll(/pts_time:([\d.]+)/g)].map(m=>Number(m[1])).filter(n=>n>0&&n<dur);
  const length=Math.min(requestedLength,dur),candidates=[];
  for(let s=0;s<=Math.max(0,dur-length);s+=Math.max(5,Math.round(length/2))){
   const score=cutTimes.filter(c=>c>=s&&c<s+length).length;
   candidates.push({start:Math.round(s),end:Math.min(dur,Math.round(s+length)),sceneChanges:score});
  }
  t.analysis={method:'scene-change heuristic (not AI)',clips:candidates.sort((a,b)=>b.sceneChanges-a.sceneChanges).filter((c,i,all)=>all.findIndex(z=>Math.abs(z.start-c.start)<length*.7)===i).slice(0,want)};
  t.status='ready';
 }).catch(e=>{t.error=e.message;t.status='failed'}).finally(()=>{processing=false});
});
setInterval(async()=>{const now=Date.now();for(const [key,t] of tasks){if(now-t.createdAt>TTL&&t.status!=='processing'){tasks.delete(key);await fsp.rm(t.source,{force:true});for(const o of t.outputs)await fsp.rm(o.path,{force:true})}}},60000).unref();
app.use((e,req,res,next)=>res.status(e?.code==='LIMIT_FILE_SIZE'?413:400).json({error:e?.code==='LIMIT_FILE_SIZE'?'Max video upload 60 MB':e.message||'Invalid request'}));
const port=Number(process.env.PORT||10000);
app.listen(port,'0.0.0.0',()=>console.log('Video backend listening on '+port));
