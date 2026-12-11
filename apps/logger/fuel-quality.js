'use strict';
// Live Data useful.js + builtin/DME8FF_R.json: read-only DME8FF_R definitions.
// RON is the ECU's adapted estimate, not a sensor measurement or a map-slot label.
const READS=[
 {did:'5776',bytes:1,intervalMs:5000,maxAgeMs:15000,index:65},
 {did:'57e3',bytes:2,intervalMs:30000,maxAgeMs:90000,index:66},
 {did:'4035',bytes:21,intervalMs:60000,maxAgeMs:180000}
];
const QUALITY={0:'No entry',1:'Low',2:'Medium',3:'High'};
const definitions=[
 {index:65,name:'Fuel quality estimate',unit:'RON',maxAgeMs:15000,traceGapMs:15000},
 {index:66,name:'Time since refuelling',unit:'h',maxAgeMs:90000,traceGapMs:90000}
].map(c=>Object.assign({validation:'Live Data DME8FF_R definition; vehicle untested',source:'DME fuel quality adaptation'},c));
function decode(did,reply){
 const r=READS.find(r=>r.did===did),b=Buffer.from(reply);
 if(!r||b.length!==r.bytes+3||b.slice(0,3).toString('hex')!=='62'+did)throw Error('Invalid fuel quality layout '+did);
 const p=b.slice(3);
 // 0xff is a valid factor (255/256), not a missing-value marker in this catalog.
 if(did==='5776')return {raw:p[0],factor:p[0]/256,value:98-7*p[0]/256};
 if(did==='57e3')return {raw:p.readUInt16BE(0),value:p.readUInt16BE(0)/60};
 return {counts:{low:p.readUInt16BE(0),medium:p.readUInt16BE(2),high:p.readUInt16BE(4)},entries:Array.from({length:5},(_,i)=>{
  const at=6+i*3,quality=p[at+2],rawMileage=p.readUInt16BE(at);
  return {position:i+1,rawMileage,quality,mileageKm:quality>=1&&quality<=3?rawMileage*8:null,
   label:QUALITY[quality]||'Unknown ('+quality+')',status:quality===0?'empty':quality<=3?'valid':'invalid'};
 })};
}
class FuelQuality {
 constructor(transport,now){this.transport=transport;this.now=now;this.cache={};this.support={};this.next={};this.raw=[];}
 async read(r){
  try{
   const x=await this.transport.request(Buffer.from('22'+r.did,'hex'));
   const v=decode(r.did,x.uds);
   this.cache[r.did]=Object.assign(v,{receivedMs:x.receivedMs,source:'DME 22'+r.did});this.support[r.did]='supported';
   this.raw.push({did:r.did,uds:x.uds.toString('hex'),receivedMs:x.receivedMs,requestMs:x.requestMs});
   this.next[r.did]=this.now()+r.intervalMs;
  }catch(e){
   delete this.cache[r.did];
   this.support[r.did]=[0x11,0x12,0x31].includes(e.nrc)?'unsupported':e.nrc?'temporarily unavailable (NRC '+e.nrc.toString(16)+')':/layout/.test(e.message)?'invalid response':'connection error';
   this.next[r.did]=this.support[r.did]==='unsupported'?Infinity:this.now()+30000;
   if(this.transport.poisoned){e.optionalProbeFailure=true;throw e;}
  }
 }
 async configure(){
  for(const r of READS){await this.read(r);await new Promise(resolve=>setTimeout(resolve,this.transport.options.probeDelayMs===undefined?25:this.transport.options.probeDelayMs));}
 }
 async poll(){const due=READS.filter(r=>(this.next[r.did]||0)<=this.now()).sort((a,b)=>(this.next[a.did]||0)-(this.next[b.did]||0));if(due.length)await this.read(due[0]);}
 snapshot(now){
  const parts={};
  READS.forEach(r=>{
   const v=this.cache[r.did],age=v?now-v.receivedMs:null,valid=!!v&&age>=0&&age<=r.maxAgeMs;
   parts[r.did]=Object.assign({status:this.support[r.did]||'waiting',receivedMs:null},v||{},{ageMs:age,status:valid?'valid':v?'stale':this.support[r.did]||'waiting'});
   if(!valid){if(r.index!==undefined)parts[r.did].value=null;else {parts[r.did].entries=[];parts[r.did].counts=null;}}
  });
  return {estimate:parts['5776'],sinceRefuelling:parts['57e3'],history:parts['4035']};
 }
 values(now){const s=this.snapshot(now);return {65:Object.assign({index:65},s.estimate),66:Object.assign({index:66},s.sinceRefuelling)};}
 drain(){const r=this.raw;this.raw=[];return r;}
}
function screenState(snapshot,connected){
 const s=connected&&snapshot||{},ron=s.estimate||{status:connected?'waiting':'disconnected'},time=s.sinceRefuelling||{status:ron.status},h=s.history||{status:ron.status};
 const status=v=>({unsupported:'Not supported by DME',waiting:'Waiting for DME',disconnected:'Connect to the vehicle',stale:'Data expired','invalid response':'Unsupported response layout'})[v.status]||v.status;
 return {
  estimate:ron.status==='valid'?'Estimated fuel quality: '+ron.value.toFixed(1)+' RON':'Estimated RON: '+status(ron),
  time:time.status==='valid'?'Since refuelling: '+time.value.toFixed(1)+' h':'Since refuelling: '+status(time),
  counts:h.status==='valid'?'Refuellings counted: Low '+h.counts.low+' / Medium '+h.counts.medium+' / High '+h.counts.high:'History: '+status(h),
  entries:Array.from({length:5},(_,i)=>{const e=h.status==='valid'&&h.entries[i];return 'Refuelling '+(i+1)+' / '+(e?(e.status==='valid'?e.mileageKm+' km / '+e.label:e.label):'--');})
 };
}
module.exports={READS,definitions,decode,FuelQuality,screenState};
