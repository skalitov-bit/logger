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
 constructor(transport,profile,now){this.transport=transport;this.profile=profile;this.now=now;this.cache={};this.support={};this.active=[];this.retryAt={};this.cursor=0;this.scanStart=null;this.scanMs=null;}
 async read(read){
  const r=await this.transport.request(Buffer.from('22'+read.did,'hex'));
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
   if(ref&&this.support[ref.did]==='supported'&&!(this.retryAt[ref.did]>this.now())){
    try{raw.push(await this.read(ref));}
    catch(e){if(this.transport.poisoned)throw e;this.refused(ref,e);}
   }
  }
  raw.push(await this.read(read));return raw;
 }
 refused(read,error){delete this.cache[read.channel];this.support[read.did]=error.message;this.retryAt[read.did]=[0x11,0x12,0x31].includes(error.nrc)||!error.nrc?Infinity:this.now()+30000;}
 async configure(){
  for(const read of this.profile.reads){
   try{await this.readWithReference(read);this.active.push(read);this.support[read.did]='supported';}
   catch(e){if(this.transport.poisoned)throw e;this.support[read.did]=e.message;delete this.cache[read.channel];}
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
  if(this.scanStart===null)this.scanStart=started;
  // Publish a bounded portion of a slow scan instead of withholding all values
  // until the first replies have already expired. No concurrent ECU requests.
  while(visited<this.active.length){
   const read=this.active[this.cursor];this.cursor=(this.cursor+1)%this.active.length;visited++;
   if(!(this.retryAt[read.did]>this.now())){
    try{await this.readWithReference(read,raw);this.support[read.did]='supported';}
    catch(e){if(this.transport.poisoned)throw e;this.refused(read,e);}
   }
   if(this.cursor===0){this.scanMs=this.now()-this.scanStart;this.scanStart=this.now();}
   await sleep(this.transport.options.probeDelayMs===undefined?25:this.transport.options.probeDelayMs);
   if(this.now()-started>=250)break;
  }
  if(!this.active.length)await sleep(100);
  const now=this.now(),values=this.values(now),extra={};values.slice(47,52).forEach(v=>{if(v.receivedMs!==null)extra[v.index]=v;});
  return {mode:'did',receivedMs:now,requestMs:now-started,diagnosticScanMs:this.scanMs,decoded:values.slice(0,47),extra,diagnosticReplies:raw,extendedStatus:this.support};
 }
}
module.exports={DiagnosticProfile,decode};
