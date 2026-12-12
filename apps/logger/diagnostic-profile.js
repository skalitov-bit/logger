'use strict';
const {profile:channels}=require('./channels');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function decode(read,reply){
 const b=Buffer.from(reply);
 if(b.length!==3+read.bytes||b.slice(0,3).toString('hex')!=='62'+read.did)throw Error('Unsupported DID layout '+read.did);
 const raw=read.signed?b.readIntBE(3,read.bytes):b.readUIntBE(3,read.bytes);
 // All-ones unsigned data is unavailable, not a physical measurement.
 return {raw,value:!read.signed&&raw===Math.pow(256,read.bytes)-1?null:raw*read.factor+read.offset};
}
class DiagnosticProfile {
 constructor(transport,profile,now){this.transport=transport;this.profile=profile;this.now=now;this.cache={};this.support={};this.active=[];this.retryAt={};this.cursor=0;this.scanStart=null;this.scanMs=null;
  this.batchLimit=4;this.batch=transport.options.batch?'testing':'single';this.planKey=null;this.priorityTurn=false;this.priorityCursor=0;
 } 
 plan(){
  const get=this.transport.options.plan;
  if(!get)return {reads:this.active,priority:[]};
  const p=get(),eligible=this.active.filter(r=>!(this.retryAt[r.did]>this.now()));
  const reads=eligible.filter(r=>p.ids.includes(r.channel)||this.retryAt[r.did]!==undefined);
  if(!reads.length&&eligible.length)reads.push(eligible.find(r=>r.channel===15)||eligible[0]);
  const priority=reads.filter(r=>p.priority.includes(r.channel));
  const key=reads.map(r=>r.did).join()+':'+priority.map(r=>r.did).join();
  if(key!==this.planKey){
   this.planKey=key;this.cursor=0;this.priorityCursor=0;this.priorityTurn=false;this.scanStart=null;this.scanMs=null;
  }
  this.planned=reads.map(r=>r.channel);
  return {reads,priority};
 }
 async group(reads,raw){
  const list=[];
  for(const r of reads){
   const ref=this.active.find(t=>t.channel===r.subtract);
   if(ref&&!list.includes(ref)&&!(this.retryAt[ref.did]>this.now()))list.push(ref);
   if(!list.includes(r))list.push(r);
  }
  if(list.length<2||this.batch==='single'||list.some(r=>this.support[r.did]!=='supported'))return false;
  // Only previously probed fixed-width DIDs. Validate the entire frame before publishing any value.
  const key='22'+list.map(r=>r.did).join('');
  const allowed=this.transport.allowed;
  if(allowed)allowed.add(key);
  try{
   const r=await this.transport.request(Buffer.from(key,'hex')),parts=[];
   let offset=1;
   if(r.uds[0]!==0x62)throw Error('Invalid batch service');
   for(const item of list){
    const uds=Buffer.concat([Buffer.from([0x62]),r.uds.slice(offset,offset+2+item.bytes)]);
    decode(item,uds);parts.push(uds);offset+=2+item.bytes;
   }
   if(offset!==r.uds.length)throw Error('Invalid batch length');
   list.forEach((item,i)=>this.store(item,{uds:parts[i],receivedMs:r.receivedMs,requestMs:r.requestMs}));
   list.forEach(item=>{this.support[item.did]='supported';delete this.retryAt[item.did];});
   raw.push({dids:list.map(t=>t.did),uds:r.uds.toString('hex'),receivedMs:r.receivedMs,requestMs:r.requestMs});
   this.batch='confirmed';return true;
  }catch(e){
   if(e.nrc&&list.length>2&&!this.transport.poisoned){this.batchLimit=2;this.batch='testing';}
   else this.batch='single';
   this.batchReason=e.nrc?'NRC '+e.nrc.toString(16):this.transport.poisoned?'transport failure':'invalid layout';
   if(this.transport.poisoned){e.batchFailure=true;throw e;}
   return false;
  }finally{if(allowed)allowed.delete(key);}}
 async read(read){
  let r;
  try{r=await this.transport.request(Buffer.from('22'+read.did,'hex'));}
  catch(e){if(this.transport.poisoned&&/timeout/i.test(e.message))e.timedOutDid=read.did;throw e;}
  return this.store(read,r);
 }
 store(read,r){
  const v=decode(read,r.uds);
  const sample={index:read.channel,value:v.value,raw:v.raw,rawHex:r.uds.slice(3).toString('hex'),receivedMs:r.receivedMs,source:'DME 22'+read.did};
  if(read.subtract!==undefined){
   const ref=this.cache[read.subtract];
   sample.referenceReceivedMs=ref?ref.receivedMs:null;
   if(Number.isFinite(v.value)&&ref&&Number.isFinite(ref.value)&&r.receivedMs>=ref.receivedMs&&r.receivedMs-ref.receivedMs<=250)sample.value-=ref.value;
   else {sample.value=null;sample.status='reference unavailable';}
  }
  this.cache[read.channel]=sample;
  return {did:read.did,uds:r.uds.toString('hex'),receivedMs:r.receivedMs,requestMs:r.requestMs};
 }
 async readWithReference(read,replies){
  const raw=replies||[];
  if(read.subtract!==undefined){
   const ref=this.profile.reads.find(r=>r.channel===read.subtract);
   if(ref&&this.active.includes(ref)&&!(this.retryAt[ref.did]>this.now())){
    try{raw.push(await this.read(ref));}
    catch(e){if(this.transport.poisoned)throw e;this.refused(ref,e);}
   }
  }
  raw.push(await this.read(read));return raw;
 }
 refused(read,error){delete this.cache[read.channel];this.support[read.did]=error.message;this.retryAt[read.did]=[0x11,0x12,0x31].includes(error.nrc)||!error.nrc?Infinity:this.now()+30000;}
 async configure(){
  for(const read of this.profile.reads){
   if((this.transport.options.skipDids||[]).includes(read.did)){
    this.support[read.did]='timeout / isolated';continue;
   }
   try{await this.readWithReference(read);this.active.push(read);this.support[read.did]='supported';}
   catch(e){if(this.transport.poisoned)throw e;this.refused(read,e);if(this.retryAt[read.did]!==Infinity)this.active.push(read);}
   await sleep(this.transport.options.probeDelayMs===undefined?25:this.transport.options.probeDelayMs);
  }
 }
 values(now){
  const values=channels.channels.map(c=>({index:c.index,name:c.name,unit:c.unit,value:null,receivedMs:null,status:'unavailable'}));
  this.profile.reads.forEach(read=>{const s=this.cache[read.channel];if(!s)return;const age=now-s.receivedMs;
   values[read.channel]=Object.assign({},values[read.channel],s,{ageMs:age,lastValue:s.value,value:age>=0&&age<=2000?s.value:null,status:age<0?'invalid':age>2000?'stale':s.status|| (s.value===null?'invalid':'valid')});
  });
  return values;
 }
 async cycle(){
  const started=this.now(),raw=[];let visited=0;
  const plan=this.plan(),reads=plan.reads,priority=plan.priority;
  if(this.scanStart===null)this.scanStart=started;
  // Publish a bounded portion of a slow scan instead of withholding all values
  // until the first replies have already expired. No concurrent ECU requests.
  while(visited<reads.length){
   // During long recordings reserve alternate requests for off-page warnings.
   const urgent=this.priorityTurn&&priority.length&&priority.length<reads.length;
   const source=urgent?priority:reads,start=urgent?this.priorityCursor:this.cursor;
   let count=Math.min(this.batch==='single'?1:Math.min(3,this.batchLimit),source.length-start);
   if(this.batchLimit===2&&count===2){
    const pair=source.slice(start,start+2);
    if(pair.some(r=>r.subtract!==undefined&&!pair.some(t=>t.channel===r.subtract)))count=1;
   }
   const group=source.slice(start,start+count).filter(r=>!(this.retryAt[r.did]>this.now()));
   const batched=await this.group(group,raw);
   const step=batched||!group.length?count:1;
   if(urgent)this.priorityCursor=(start+step)%priority.length;
   else {this.cursor=(start+step)%reads.length;visited+=step;}
   this.priorityTurn=!urgent;
   if(!batched&&group.length&&group[0]===source[start]){
    const read=group[0];
    try{await this.readWithReference(read,raw);this.support[read.did]='supported';delete this.retryAt[read.did];}
    catch(e){if(this.transport.poisoned)throw e;this.refused(read,e);}
   }
   if(!urgent&&this.cursor===0){this.scanMs=this.now()-this.scanStart;this.scanStart=this.now();}
   await sleep(this.transport.options.probeDelayMs===undefined?25:this.transport.options.probeDelayMs);
   if(this.now()-started>=250)break;
  }
  if(!reads.length)await sleep(100);
  const now=this.now(),values=this.values(now),extra={};values.slice(47,52).forEach(v=>{if(v.receivedMs!==null)extra[v.index]=v;});
  return {mode:'did',receivedMs:now,requestMs:now-started,diagnosticScanMs:this.scanMs,decoded:values.slice(0,47),extra,diagnosticReplies:raw,extendedStatus:this.support};
 }
}
module.exports={DiagnosticProfile,decode};
