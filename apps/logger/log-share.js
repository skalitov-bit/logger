'use strict';
// Node 8, no dependencies. Read-only local export of finalized logger files.
const fs=require('fs'),path=require('path'),http=require('http'),net=require('net'),crypto=require('crypto');
const {page}=require('./share-page');
const PORT=8768,SOCKET='/dev/shm/45e-logger-share/control.sock',TTL=10*60*1000;
const BASE=/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-\d+$/;
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const network=require('./share-network');
function hotspot(){const n=network.selected();return n&&n.address||null;}
function firewall(){
 return new Promise((resolve,reject)=>{
  const socket=net.connect(SOCKET);let settled=false,buf='';
  const timer=setTimeout(()=>fail(new Error('Share helper did not respond')),6000);
  function fail(e){if(!settled){settled=true;clearTimeout(timer);socket.destroy();reject(e);}}
  socket.on('error',fail);socket.on('close',()=>fail(new Error('Share helper unavailable')));
  socket.on('connect',()=>socket.write('{"cmd":"open"}\n'));
  socket.on('data',b=>{
   buf+=b.toString();if(buf.length>2048)return fail(new Error('Invalid share helper response'));
   const end=buf.indexOf('\n');if(end<0||settled)return;
   let m;try{m=JSON.parse(buf.slice(0,end));}catch(e){return fail(e);}
   if(m.event!=='ready')return fail(new Error('Share helper could not open access'));
   settled=true;clearTimeout(timer);resolve(socket);
  });
 });
}
function regular(file){try{const s=fs.lstatSync(file);return s.isFile()&&!s.isSymbolicLink()?s:null;}catch(e){return null;}}
function listLogs(rec){
 const dir=rec.dir;if(!fs.existsSync(dir))return [];
 const d=fs.lstatSync(dir);if(!d.isDirectory()||d.isSymbolicLink())throw new Error('Invalid log folder');
 return fs.readdirSync(dir).filter(n=>n.endsWith('.json')&&BASE.test(n.slice(0,-5))).sort().reverse().reduce((out,n)=>{
  const base=n.slice(0,-5),full=path.join(dir,base);
  if(rec.active&&full===rec.base)return out;
  const meta=regular(full+'.json'),csv=regular(full+'.csv');
  if(!meta||meta.size>256*1024||!csv||!csv.size)return out;
  try{
   const m=JSON.parse(fs.readFileSync(full+'.json','utf8'));
   // A crash leaves stoppedUtc absent: never present an unfinished log as a saved one.
   if(!m.stoppedUtc||!Number.isFinite(m.rows)||m.rows<1)return out;
   const files=[{suffix:'.csv',size:csv.size},{suffix:'.json',size:meta.size}];
   const samples=regular(full+'.samples.csv');if(samples)files.push({suffix:'.samples.csv',size:samples.size});
   const raw=regular(full+'.raw.jsonl');if(raw)files.push({suffix:'.raw.jsonl',size:raw.size});
   out.push({base,startedUtc:m.startedUtc,durationMs:m.durationMs,rows:m.rows,channelCount:m.channelCount||47,complete:m.complete===true,files});
  }catch(e){/* Retain an unreadable recording on disk, but don't publish it. */}
  return out;
 },[]);
}
class LogShare {
 constructor(rec,options){
  this.rec=rec;this.o=options||{};this.getNetwork=this.o.network||network.selected;this.getAddress=this.o.address||(()=>{const n=this.getNetwork();return n&&n.address||null;});this.port=this.o.port===undefined?PORT:this.o.port;
  this.openFirewall=this.o.firewall||firewall;this.server=null;this.lease=null;this.sockets=new Set();this.epoch=0;
  this.url=null;this.status='closed';this.until=0;this.downloads=0;this.lastFile='';this.busy=false;this.error='';
 }
 logs(){return listLogs(this.rec);}
 view(){let count=0;try{if(!this.diagnosticMode)count=this.logs().length;}catch(e){this.error=e.message;}
  return {diagnostic:this.diagnosticMode,url:this.url,status:this.status,count,remaining:Math.max(0,this.until-Date.now()),downloads:this.downloads,lastFile:this.lastFile,networkMode:this.networkMode,iface:this.iface,error:this.error,demo:!!this.o.demo};}
 async start(report){
  this.close();this.diagnosticMode=!!report;this.snapshot=report?JSON.stringify(report,null,2):null;const epoch=this.epoch;this.busy=true;this.status='starting';this.error='';this.downloads=0;this.lastFile='';
  try{
   if(!this.diagnosticMode&&!this.logs().length){this.status='empty';return;}
   const selected=this.o.address?null:this.getNetwork();this.networkMode=selected&&selected.mode;this.iface=selected&&selected.iface;
   const address=selected?selected.address:this.getAddress();if(!address){this.status='wifi';return;}
   const lease=await this.openFirewall();
   if(epoch!==this.epoch){if(lease)lease.destroy();return;}
   this.lease=lease;
   if(lease){lease.on('error',()=>this.fail('helper'));lease.on('close',()=>{if(this.lease===lease)this.fail('helper');});}
   const token=crypto.randomBytes(16).toString('hex');this.token=token;
   const server=http.createServer((req,res)=>this.request(req,res));this.server=server;
   server.timeout=30000;server.maxHeadersCount=32;server.maxConnections=8;
   server.on('connection',s=>{this.sockets.add(s);s.on('close',()=>this.sockets.delete(s));});
   server.on('clientError',(e,s)=>s.destroy());
   await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(this.port,address,resolve);});
   if(epoch!==this.epoch){server.close();return;}
   server.on('error',()=>this.fail('network'));this.address=address;this.host=address+':'+server.address().port;
   this.url='http://'+this.host+'/'+token+'/';this.until=Date.now()+(this.o.ttl||TTL);this.status='ready';
   this.timer=setInterval(()=>{
    if(Date.now()>=this.until){this.close();this.status='expired';}
    else if(this.getAddress()!==address){this.close();this.status='wifi';}
   },500);
  }catch(e){if(epoch===this.epoch){this.error=e.message;this.close();this.status=/EADDRINUSE/.test(e.code||e.message)?'port':'error';}}
  finally{if(epoch===this.epoch)this.busy=false;}
 }
 fail(reason){this.close();this.status='error';this.error=reason;}
 close(){
  this.snapshot=null;this.epoch++;clearInterval(this.timer);this.timer=null;this.url=null;this.until=0;this.token=null;this.status='closed';this.busy=false;
  const lease=this.lease;this.lease=null;if(lease)lease.destroy();
  if(this.server){try{this.server.close();}catch(e){}this.server=null;}
  this.sockets.forEach(s=>s.destroy());this.sockets.clear();
 }
 request(req,res){
  const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
   'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'",'Connection':'close'};
  const send=(code,message,type)=>{res.writeHead(code,Object.assign({},headers,{'Content-Type':type||'text/plain; charset=utf-8'}));res.end(req.method==='HEAD'?undefined:message);};
  if(!this.url||Date.now()>=this.until)return send(410,'Sharing ended. Open a new QR code in Logger.');
  if(req.headers.host!==this.host)return send(421,'Wrong address');
  if(req.method!=='GET'&&req.method!=='HEAD')return send(405,'Downloads only');
  const prefix='/'+this.token+'/';if(!req.url.startsWith(prefix)||req.url.length>256)return send(404,'Not found');
  const name=req.url.slice(prefix.length);
  try{
   if(this.diagnosticMode){
    const filename='Logger-diagnostics.json';
    if(!name)return send(200,require('./diagnostic-page').page(prefix,JSON.parse(this.snapshot)),'text/html; charset=utf-8');
    if(name!==filename)return send(404,'File unavailable');
    headers['Content-Disposition']='attachment; filename="'+filename+'"';
    headers['Content-Length']=Buffer.byteLength(this.snapshot);
    if(req.method==='GET')res.on('finish',()=>{this.downloads++;this.lastFile=filename;});
    return send(200,this.snapshot,'application/json; charset=utf-8');
   }
   const logs=this.logs();
   if(!name)return send(200,page(logs,prefix,{demo:this.o.demo,active:this.rec.active,until:this.until}),'text/html; charset=utf-8');
   const log=logs.find(l=>l.files.some(f=>l.base+f.suffix===name));
   if(!log)return send(404,'Recording unavailable');
   const file=path.join(this.rec.dir,name),stat=regular(file);
   if(!stat)return send(404,'Recording unavailable');
   // Open only an allowlisted finalized file; O_NOFOLLOW protects against link replacement.
   const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
   const actual=fs.fstatSync(fd);
   if(!actual.isFile()||actual.ino!==stat.ino||actual.size!==stat.size){fs.closeSync(fd);return send(409,'Recording changed; reload the page');}
   res.writeHead(200,Object.assign({},headers,{'Content-Type':name.endsWith('.csv')?'text/csv; charset=utf-8':'application/octet-stream',
    'Content-Length':actual.size,'Content-Disposition':'attachment; filename="'+name+'"'}));
   if(req.method==='HEAD'){fs.closeSync(fd);return res.end();}
   const stream=fs.createReadStream(file,{fd,autoClose:true});
   stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());
   res.on('finish',()=>{this.downloads++;this.lastFile=name;});stream.pipe(res);
  }catch(e){if(res.headersSent)res.destroy();else send(500,'Could not read recording. Try again on the MGU.');}
 }
}
module.exports={LogShare,listLogs,hotspot,PORT,SOCKET,escape};
