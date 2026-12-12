'use strict';
const fs=require('fs');
const {profile}=require('./channels');
const {diagnostics}=require('./extended-channels');
const {READS}=require('./fuel-quality');
const round=v=>Math.round(v*100)/100;
function reason(e){
 if(!e)return 'ok';
 if(e.nrc)return 'NRC '+e.nrc.toString(16);
 const msg=String(e.message||e);
 const nrc=/NRC ([a-f0-9]{2})/i.exec(msg);
 if(nrc)return 'NRC '+nrc[1];
 for(const pair of [['timeout','timeout'],['cancel','cancelled'],['unavailable|not available','unavailable'],['VIN','invalid VIN reply'],['layout|length|invalid|unexpected','invalid response'],['TASU','TASU error'],['not ready','transport not ready'],['unsupported','unsupported']])
  if(new RegExp(pair[0],'i').test(msg))return pair[1];
 return 'failed';
}
function support(ctl,id){
 const d=ctl.transport;
 if(!ctl.running||!d||!d.selected)return 'unknown';
 if(id>=52&&id<=64)return ctl.health.samples[id]?'supported':'no MGU sample';
 if(id>=65){
  const read=READS.find(r=>r.index===id);
  return d.fuelQuality&&read?d.fuelQuality.support[read.did]||'waiting':'disabled';
 }
 if(d.selected.mode==='mhd'&&id<47)return 'supported';
 const def=d.diagnostic?d.selected.reads.find(r=>r.channel===id):d.selected.mode==='mhd'&&diagnostics.find(r=>r.index===id);
 if(!def)return 'no profile entry';
 const status=(d.extendedStatus||{})[def.did];
 if(status==='supported'&&def.subtract!==undefined){
  const ref=d.selected.reads.find(r=>r.channel===def.subtract);
  if(!ref||d.extendedStatus[ref.did]!=='supported')return 'no reference';
 }
 return status==='supported'?status:status?reason(status):'disabled';
}
class Health {
 constructor(file,now){
  this.file=file;this.now=now;this.events=[];this.attempt=0;this.reset();
  if(file)try{const data=JSON.parse(fs.readFileSync(file,'utf8'));if(Array.isArray(data))this.events=data.slice(-40);}catch(e){}
  this.event('startup');
 }
 reset(){this.samples={};this.requests={};this.lastReply=null;this.lastData=null;this.live=null;this.pending=null;}
 event(stage,detail){
  this.events.push(Object.assign({utc:new Date().toISOString(),stage},detail));if(this.events.length>96)this.events.shift();
  if(this.file&&!this.timer){this.timer=setTimeout(()=>this.flush(),1500);if(this.timer.unref)this.timer.unref();}
 }
 flush(){
  clearTimeout(this.timer);this.timer=null;
  if(this.file)try{fs.writeFileSync(this.file+'.tmp',JSON.stringify(this.events),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);}catch(e){this.writeFailed=true;}
 }
 begin(){this.reset();this.event('connect',{attempt:++this.attempt});}
 request(key,ms,error){
  this.pending=null;
  if(!this.requests[key]&&Object.keys(this.requests).length>=96)key='other';
  const a=this.requests[key]||(this.requests[key]={attempts:0,ok:0,failures:0,maxMs:0,meanMs:0});
  a.meanMs=round((a.meanMs*a.attempts+ms)/++a.attempts);a.maxMs=Math.max(a.maxMs,round(ms));
  if(!error||error.nrc)this.lastReply=this.now();
  if(!error){a.ok++;return;}
  const why=reason(error);
  if(a.lastError!==why)this.event('request',{request:key,reason:why,ms:round(ms)});
  a.lastError=why;a.failures++;
 }
 note(values,cycle,now){
  let newest=null;
  values.forEach((v,id)=>{
   if(!v||!Number.isFinite(v.value))return;
   const group=cycle[profile.channels[id].group];
   const t=Number.isFinite(v.receivedMs)?v.receivedMs:group?group.receivedMs:null;
   if(!Number.isFinite(t)||t>now)return;
   if(id<52&&(this.lastData===null||t>this.lastData))this.lastData=t;
   if(newest===null||t>newest)newest=t;
   const s=this.samples[id]||(this.samples[id]={times:[],count:0});
   if(s.times.length&&s.last>=t)return;
   s.times.push(t);s.last=t;s.count++;
   if(s.times.length>32)s.times.shift();
  });
  const live=this.lastData!==null&&now-this.lastData<=2000;
  if(this.live!==live){this.live=live;this.event(live?'DME samples':'no fresh DME samples');}
  return newest;
 }
 hz(id){
  const s=this.samples[id];if(!s||s.count<2)return null;
  const age=this.now()-s.last;
  if(age>(profile.channels[id].maxAgeMs||2000))return 0;
  return round(1000*(s.times.length-1)/(s.last-s.times[0]));
 }
 label(id){const hz=this.hz(id);return hz===null?'-- Hz':(hz>=1?hz.toFixed(1):hz.toFixed(2))+' Hz';}
 report(ctl,settings){
  const d=ctl.transport||{},diag=d.diagnostic,i=ctl.identity||{},now=this.now(),age=t=>Number.isFinite(t)?round(Math.max(0,now-t)):null;
  const channels=profile.channels.map(c=>{
   const id=c.index,s=this.samples[id],v=ctl.latest&&ctl.latest[id],availability=support(ctl,id);
   const elapsed=s?age(s.last):null;
   const status=!ctl.running?'offline':elapsed!==null&&elapsed>(c.maxAgeMs||2000)?'stale':v&&Number.isFinite(v.value)?'valid':v&&v.status||'no sample';
   const def=id>=65?READS.find(r=>r.index===id):diag?diag.profile.reads.find(r=>r.channel===id):diagnostics.find(r=>r.index===id);
   return {id,name:c.name,source:id>=52&&id<=64?'MGU':id<47&&i.profileMode==='mhd'?'MHD group':'DME DID',did:def&&def.did,support:availability,status,ageMs:elapsed,validReceipts:s?s.count:0,hz:ctl.running?this.hz(id):null};
  });
  return {schema:1,createdUtc:new Date().toISOString(),settings,
   connection:{running:ctl.running,connecting:!!ctl.connecting,retryInMs:ageRetry(ctl),attempts:this.attempt,providerAvailable:!!d.available,
    pending:this.pending&&{request:this.pending.key,waitingMs:age(this.pending.started)},lastDmeResponseAgeMs:age(this.lastReply),lastValidCoreAgeMs:age(this.lastData),optionalDisabled:!!ctl.extensionWarning,
    identificationError:i.identificationError?reason(i.identificationError):null,profile:i.profileId,mode:i.profileMode,sgbd:i.sgbd,swfl:i.prgid,swfk:i.calid},
   polling:{dashboardRenderAgeMs:age(this.painted),isolatedDids:ctl.skipDids,minimumMs:ctl.minimumCycleMs,snapshotsHz:ctl.running?round(ctl.rate()):0,scanMs:ctl.diagnosticScanMs,
    batch:diag&&diag.batch,maxBatchDids:diag&&diag.batch!=='single'?diag.batchLimit:1,batchReason:diag&&diag.batchReason,plannedCoreChannels:diag&&diag.planned,
    definition:'Hz uses the last 32 distinct valid MGU receipts per channel. null = insufficient samples or offline. Zero after expiry.'},
   channels,requests:this.requests,events:this.events.slice(),eventStorageError:!!this.writeFailed};
 }
}
function ageRetry(ctl){return ctl.retryAt?Math.max(0,Math.ceil(ctl.retryAt-ctl.now())):null;}
module.exports={Health,support,reason,ageRetry};
