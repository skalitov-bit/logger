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
 constructor(transport,profile,now){this.transport=transport;this.profile=profile;this.now=now;this.cache={};this.support={};this.active=[];this.retryAt={};}
 async read(read){
  const r=await this.transport.request(Buffer.from('22'+read.did,'hex'));
  const v=decode(read,r.uds);
  this.cache[read.channel]={index:read.channel,value:v.value,raw:v.raw,rawHex:r.uds.slice(3).toString('hex'),receivedMs:r.receivedMs,source:'DME 22'+read.did};
  return {did:read.did,uds:r.uds.toString('hex'),receivedMs:r.receivedMs,requestMs:r.requestMs};
 }
 async configure(){
  for(const read of this.profile.reads){
   try{await this.read(read);this.active.push(read);this.support[read.did]='supported';}
   catch(e){if(this.transport.poisoned)throw e;this.support[read.did]=e.message;delete this.cache[read.channel];}
   await sleep(this.transport.options.probeDelayMs===undefined?25:this.transport.options.probeDelayMs);
  }
 }
 values(now){
  const values=channels.channels.map(c=>({index:c.index,name:c.name,unit:c.unit,value:null,receivedMs:null,status:'unavailable'}));
  this.profile.reads.forEach(read=>{const s=this.cache[read.channel];if(!s)return;const age=now-s.receivedMs;
   values[read.channel]=Object.assign({},values[read.channel],s,{ageMs:age,value:age>=0&&age<=2000?s.value:null,status:age>2000?'stale':s.value===null?'invalid':'valid'});
  });
  this.profile.reads.filter(r=>r.subtract!==undefined).forEach(read=>{const v=values[read.channel],ref=values[read.subtract];
   if(Number.isFinite(v.value)&&Number.isFinite(ref.value)&&Math.abs(v.receivedMs-ref.receivedMs)<=250)v.value-=ref.value;
   else {v.value=null;v.status='reference unavailable';}
  });
  return values;
 }
 async cycle(){
  const started=this.now(),raw=[];
  for(const read of this.active){
   if(this.retryAt[read.did]>this.now())continue;
   try{raw.push(await this.read(read));this.support[read.did]='supported';}
   catch(e){if(this.transport.poisoned)throw e;delete this.cache[read.channel];this.support[read.did]=e.message;this.retryAt[read.did]=[0x11,0x12,0x31].includes(e.nrc)||!e.nrc?Infinity:this.now()+30000;}
   await sleep(this.transport.options.probeDelayMs===undefined?25:this.transport.options.probeDelayMs);
  }
  if(!this.active.length)await sleep(100);
  const now=this.now(),values=this.values(now),extra={};values.slice(47,52).forEach(v=>{if(v.receivedMs!==null)extra[v.index]=v;});
  return {mode:'did',receivedMs:now,requestMs:now-started,decoded:values.slice(0,47),extra,diagnosticReplies:raw,extendedStatus:this.support};
 }
}
module.exports={DiagnosticProfile,decode};
