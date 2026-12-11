'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const F=require('./apps/logger/fuel-quality');
const {MhdTransport,monotonicMs}=require('./apps/logger/mhd-transport');
const {ExtendedSignals}=require('./apps/logger/extended-channels');
const {SessionRecorder}=require('./apps/logger/session-recorder');
const {TraceHistory}=require('./apps/logger/trace-history');
const {decodeCycle}=require('./apps/logger/decoder');
const {profile}=require('./apps/logger/channels');
const P=require('./apps/logger/presentation');
const {DisplayModel}=require('./apps/logger/display-model');
// Entirely synthetic fixtures: distributable without personal vehicle captures.
const {MHD}=require('./apps/logger/dme-profiles');
const svkHeader=Buffer.from('01010002000000','hex');
const identity={vin:'WBA00000000000001',svk:Buffer.concat([Buffer.from('62f101','hex'),svkHeader,Buffer.from('08'+MHD.prgid+'0d'+MHD.calid,'hex')]).toString('hex')};
const coreProfile=require('./apps/logger/decoder').profile;
const packet=g=>Buffer.concat([Buffer.from('62'+g,'hex'),Buffer.alloc(coreProfile.groups[g].data_bytes)]);
const core=Buffer.concat([packet('f300'),packet('f302').slice(1)]);
const h=Buffer.alloc(21);[12,34,56].forEach((n,i)=>h.writeUInt16BE(n,i*2));
[3,2,1,0,9].forEach((n,i)=>{h.writeUInt16BE(10000+i,6+i*3);h[8+i*3]=n;});
const reply=(did,p)=>Buffer.concat([Buffer.from('62'+did,'hex'),Buffer.from(p,'hex')]);
const payload={'5776':'80','57e3':'005a','4035':h.toString('hex')};
function rig(mode){
 let receive;const calls=[],refuse=new Set(),bad=new Set();
 const signals={proxy:async()=>({shutdown:async()=>{}}),on:async(p,n,f)=>{receive=f;},onAvailable:async(p,f)=>f(true),call:async(p,n,v)=>{
  const q=Buffer.concat([Buffer.from([v.serviceID]),v.udsData]).toString('hex');calls.push(q);let u;
  if(q==='22f190')u=Buffer.concat([Buffer.from('62f190','hex'),Buffer.from(identity.vin)]);
  else if(q==='22f101'){u=Buffer.from(identity.svk,'hex');if(mode!=='mhd')u=Buffer.from('7f2231','hex');}
  else if(q==='22f150')u=reply('f150',mode==='did'?'0f2422':'ffffff');
  else if(q.startsWith('2c'))u=Buffer.from('6c'+q.slice(2,8),'hex');
  else if(q==='22f300f302')u=core;
  else if(payload[q.slice(2)]&&!refuse.has(q.slice(2)))u=bad.has(q.slice(2))?reply(q.slice(2),'000000'):reply(q.slice(2),payload[q.slice(2)]);
  else u=Buffer.from('7f2231','hex');
  const w=Buffer.from('f0f271010f0b120000','hex');w.writeUInt16BE(u.length,7);receive({errorCode:'NO_ERROR',udsResponse:Buffer.concat([w,u])});return {TasuErrorEnum:'REQUEST_PENDING'};
 }};
 return {d:new MhdTransport(signals,{extended:true,probeDelayMs:0}),calls,refuse,bad};
}
async function setup(x){await x.d.init();await x.d.identify();await x.d.configure();return x;}
(async()=>{
 assert.strictEqual(F.decode('5776',reply('5776','00')).value,98);
 assert.strictEqual(F.decode('5776',reply('5776','80')).value,94.5);
 assert.strictEqual(F.decode('5776',reply('5776','ff')).value,91.02734375);
 assert.strictEqual(F.decode('57e3',reply('57e3','005a')).value,1.5);
 assert.strictEqual(F.decode('57e3',reply('57e3','0000')).value,0);
 const decoded=F.decode('4035',reply('4035',h));assert.deepStrictEqual(decoded.counts,{low:12,medium:34,high:56});
 assert.strictEqual(decoded.entries[0].mileageKm,80000);assert.strictEqual(decoded.entries[0].label,'High');
 assert.strictEqual(decoded.entries[3].mileageKm,null);assert.strictEqual(decoded.entries[3].status,'empty');assert.strictEqual(decoded.entries[4].status,'invalid');
 for(const r of F.READS){assert.throws(()=>F.decode(r.did,reply(r.did,Buffer.alloc(r.bytes-1))),/layout/);assert.throws(()=>F.decode(r.did,reply('f190',Buffer.alloc(r.bytes))),/layout/);}
 let time=1000;const slowCalls=[];const fake={options:{probeDelayMs:0},request:async q=>{const did=q.toString('hex').slice(2);slowCalls.push(did);return {uds:reply(did,payload[did]),receivedMs:time,requestMs:1};}};
 const slow=new F.FuelQuality(fake,()=>time);await slow.configure();assert.deepStrictEqual(slowCalls,['5776','57e3','4035']);slow.drain();
 time=5999;await slow.poll();assert.strictEqual(slowCalls.length,3);time=6000;await slow.poll();assert.strictEqual(slowCalls[3],'5776');
 time=31000;await slow.poll();await slow.poll();assert(slowCalls.includes('57e3'));assert.strictEqual(slowCalls.filter(d=>d==='4035').length,1);
 time=200000;const stale=slow.snapshot(time);assert.strictEqual(stale.estimate.value,null);assert.strictEqual(stale.history.status,'stale');assert.deepStrictEqual(stale.history.entries,[]);
 const x=await setup(rig('mhd'));const cycle=await x.d.readCycle();
 assert.strictEqual(cycle.extra[65].value,94.5);assert.strictEqual(cycle.fuelQuality.history.entries[0].mileageKm,80000);
 assert.strictEqual(cycle.fuelQualityReplies.length,3);assert.strictEqual(x.calls[x.calls.length-1],'22f300f302');
 assert(!x.calls.some(q=>q.startsWith('22f300')&&q.includes('5776')),'Slow reads never join the high-rate request');
 const n=x.calls.length;await x.d.readCycle();assert.strictEqual(x.calls.length,n+1,'Cached slow channels do not add requests each frame');
 const ext=new ExtendedSignals(null,monotonicMs);const extra=ext.snapshot(cycle.f302.receivedMs,cycle.extra),base=decodeCycle(cycle.f300.uds,cycle.f302.uds);
 assert.strictEqual(extra[65-47].value,94.5);assert.strictEqual(extra[66-47].value,1.5);
 const hist=new TraceHistory(67);hist.add(base.concat(extra),cycle.f302.receivedMs);hist.add(base.concat(extra),cycle.f302.receivedMs+100);assert.strictEqual(hist.series(65,cycle.f302.receivedMs+100).length,1);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'logger-fuel-quality-'));const rec=new SessionRecorder(dir);cycle.extraValues=extra;rec.start(identity);rec.add(cycle,base.concat(extra));
 const missing=ext.snapshot(cycle.f302.receivedMs+20000,cycle.extra);rec.add(Object.assign({},cycle,{extraValues:missing}),base.concat(missing));rec.stop('test');
 const rows=fs.readFileSync(rec.csv,'utf8').trim().split('\n').map(l=>l.slice(1,-1).split('","'));
 assert.strictEqual(rows[1][4+65],'94.5');assert.strictEqual(rows[1][4+66],'1.5');assert.strictEqual(rows[2][4+65],'');assert.strictEqual(rows[0].length,rows[1].length);
 const meta=JSON.parse(fs.readFileSync(rec.meta));assert.strictEqual(meta.channelCount,67);assert.strictEqual(meta.fuelQuality.history.entries[0].mileageKm,80000);assert.strictEqual(meta.extendedSamples[65].uniqueSamples,1);
 const raw=JSON.parse(fs.readFileSync(rec.raw,'utf8').split('\n')[0]);assert.strictEqual(raw.fuelQualityReplies[0].uds,'62577680');
 const model=new DisplayModel(path.join(dir,'gauges.json'));model.set([65,66,15]);assert.deepStrictEqual(model.visible(),[65,66,15]);assert.strictEqual(P.value(profile.channels[65],94.5).number,'94.5');assert(P.GROUPS.some(g=>g.ids.includes(65)));
 const ui=F.screenState(cycle.fuelQuality,true);assert(ui.estimate.includes('94.5 RON'));assert(ui.entries[0].includes('80000 km / High'));assert(F.screenState(cycle.fuelQuality,false).estimate.includes('Connect'));
 const partial=rig('mhd');partial.refuse.add('5776');await setup(partial);let c=await partial.d.readCycle();assert.strictEqual(c.fuelQuality.estimate.status,'unsupported');assert.strictEqual(c.extra[66].value,1.5);assert.strictEqual(c.fuelQuality.history.status,'valid');assert(!partial.d.poisoned);
 const old=partial.calls.length;await partial.d.readCycle();assert(!partial.calls.slice(old).includes('225776'));
 const malformed=rig('mhd');malformed.bad.add('4035');await setup(malformed);c=await malformed.d.readCycle();assert.strictEqual(c.fuelQuality.history.status,'invalid response');assert.strictEqual(c.extra[65].value,94.5);assert(!malformed.d.poisoned);
 const family=await setup(rig('did'));c=await family.d.readCycle();assert.strictEqual(c.mode,'did');assert.strictEqual(c.extra[65].value,94.5);assert(family.calls.every(q=>q.startsWith('22')));
 const unknown=await setup(rig('passive'));c=await unknown.d.readCycle();assert(!unknown.calls.includes('225776'));assert(!c.fuelQuality);
 await x.d.identify();assert.deepStrictEqual(x.d.fuelQuality.cache,{},'No previous-vehicle values survive identification');
 for(const a of [x,partial,malformed,family,unknown])await a.d.close();
 console.log('PASS fuel quality: decoding, zero/ff boundaries, history, independent support, stale data, slow scheduling, MHD/family/passive integration, CSV/raw/metadata, selection and connection isolation');
})().catch(e=>{console.error(e);process.exit(1);});
