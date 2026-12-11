'use strict';
const assert=require('assert');
const {DiagnosticProfile}=require('./apps/logger/diagnostic-profile');
const family=require('./apps/logger/profile-dme8ff-r.json');
const {profile}=require('./apps/logger/channels');
const {TraceHistory}=require('./apps/logger/trace-history');
const P=require('./apps/logger/presentation');
(async()=>{
 let now=1000,latency=180,refValue=25600;const calls=[];
 const transport={options:{probeDelayMs:0},poisoned:false,request:async q=>{
  const did=q.toString('hex').slice(2),read=family.reads.find(r=>r.did===did);assert(read);
  calls.push(did);now+=latency;
  const uds=Buffer.alloc(3+read.bytes);Buffer.from('62'+did,'hex').copy(uds);
  const raw=did==='4201'?refValue:did==='4205'?25600:did==='4ab0'?51200:did==='4807'?6000:10;
  uds.writeUIntBE(raw,3,read.bytes);return {uds,receivedMs:now,requestMs:latency};
 }};
 const d=new DiagnosticProfile(transport,family,()=>now);await d.configure();
 const history=new TraceHistory(profile.channels.length),seen=new Set();let frames=0,stale=null;
 const start=now;
 while(d.scanMs===null){
  const c=await d.cycle(),v=c.decoded.concat(Object.keys(c.extra).map(k=>c.extra[k]));
  assert(c.requestMs<=720,'Partial scan publishes after at most one bounded reference pair beyond its budget');
  assert(c.diagnosticReplies.length>0&&c.diagnosticReplies.length<family.reads.length);
  for(const r of c.diagnosticReplies){
   seen.add(r.did);const read=family.reads.find(x=>x.did===r.did),sample=v.find(x=>x.index===read.channel);
   assert(Number.isFinite(sample.value),'New samples must reach display and recording before expiration: '+r.did);
  }
  history.add(d.values(now),now);frames++;
  stale=d.values(now).find(s=>s.status==='stale'&&Number.isFinite(s.lastValue))||stale;
  now+=100; // Normal polling limit, as in the supplied photo.
 }
 const scanMs=d.scanMs;
 assert(frames>5);assert(scanMs>3000);assert.strictEqual(seen.size,family.reads.length);
 assert(history.series(15,now).some(p=>p[1]===3000),'Slow RPM still reaches its real-time graph');
 assert(stale&&stale.value===null,'Expired measurements remain null for CSV and warnings');
 const display=P.gaugeValue(profile.channels[stale.index],stale,stale.receivedMs+2500,true);
 assert(!display.fresh);assert.strictEqual(display.ageLabel,'Last 2.5 s ago');assert.notStrictEqual(display.number,'--');
 assert.strictEqual(P.gaugeValue(profile.channels[stale.index],stale,stale.receivedMs+11000,true).number,'--');
 assert.strictEqual(P.gaugeValue(profile.channels[stale.index],stale,now,false).number,'--');
 // A newer ambient response must not alter an already measured pressure delta.
 const boost=family.reads.find(r=>r.did==='4205');await d.readWithReference(boost);
 const stamp=d.cache[2].receivedMs;assert.strictEqual(d.values(now)[2].value,1000);
 refValue=12800;await d.read(family.reads[0]);assert.strictEqual(d.values(now)[2].value,1000);assert.strictEqual(d.values(now)[2].receivedMs,stamp);
 // If even adjacent replies are too far apart, do not manufacture a delta.
 latency=300;await d.readWithReference(boost);assert.strictEqual(d.values(now)[2].value,null);assert.strictEqual(d.values(now)[2].status,'reference unavailable');
 console.log('PASS: simulated 180 ms replies, '+frames+' partial updates in a '+(scanMs/1000).toFixed(1)+' s scan, all channels captured, honest stale display, actual timestamps and paired pressure reference');
})().catch(e=>{console.error(e);process.exit(1);});
