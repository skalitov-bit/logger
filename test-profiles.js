'use strict';
// Synthetic ECU responses only. No car, VIN capture or MHD account required.
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const P=require('./apps/logger/dme-profiles');
const family=require('./apps/logger/profile-dme8ff-r.json');
const {MhdTransport}=require('./apps/logger/mhd-transport');
const {decode}=require('./apps/logger/diagnostic-profile');
const {readState}=require('./apps/logger/adjustments');
const {SessionRecorder}=require('./apps/logger/session-recorder');
const {TraceHistory}=require('./apps/logger/trace-history');
const {LiveController}=require('./apps/logger/live-controller');
const {ExtendedSignals}=require('./apps/logger/extended-channels');
function svk(records,padding){const h=Buffer.alloc(7);h[0]=1;h[1]=1;h.writeUInt16BE(records.length,2);return Buffer.concat([Buffer.from('62f101','hex'),h,Buffer.from(padding||'','hex'),Buffer.from(records.join(''),'hex')]);}
const known=svk(['08'+P.MHD.prgid,'0d'+P.MHD.calid]);
const other=svk(['08'+P.MHD.prgid.slice(0,-2)+'06','0d'+P.MHD.calid]);
function rig(){
 let receive;const state={svk:known,index:'0f2422',unsupported:new Set(),badLength:new Set()},calls=[];
 const sig={proxy:async()=>({shutdown:async()=>{}}),on:async(p,n,f)=>{receive=f;},onAvailable:async(p,f)=>f(true),call:async(p,n,v)=>{
  const q=Buffer.concat([Buffer.from([v.serviceID]),v.udsData]).toString('hex');calls.push(q);let u;
  if(q==='22f190')u=Buffer.concat([Buffer.from('62f190','hex'),Buffer.from('WBA00000000000001')]);
  else if(q==='22f101')u=state.svk;
  else if(q==='22f150')u=Buffer.from('62f150'+state.index,'hex');
  else if(q.startsWith('2c'))u=Buffer.from('6c'+q.slice(2,8),'hex');
  else {
   const r=family.reads.find(x=>q==='22'+x.did);assert(r,'Unexpected request '+q);
   if(state.unsupported.has(r.did))u=Buffer.from('7f2231','hex');
   else {const raw={4201:25600,4205:25600,'4ab0':51200,4807:6000,5814:4096,5658:10000,'582f':5731}[r.did]||10;
    u=Buffer.alloc(3+r.bytes+(state.badLength.has(r.did)?1:0));Buffer.from('62'+r.did,'hex').copy(u);u.writeUIntBE(raw,3,r.bytes);}
  }
  const h=Buffer.from('f0f271010f0b120000','hex');h.writeUInt16BE(u.length,7);receive({errorCode:'NO_ERROR',udsResponse:Buffer.concat([h,u])});return {TasuErrorEnum:'REQUEST_PENDING'};
 }};
 return {d:new MhdTransport(sig,{timeoutMs:100,probeDelayMs:0,adjustments:true}),state,calls};
}
(async()=>{
 const parsed=P.parseSvk(known);assert.strictEqual(parsed.swfl[0].versionText,'70.130.5');assert.strictEqual(P.selectProfile(parsed,null),P.MHD);
 assert.strictEqual(P.selectProfile(P.parseSvk(other),'0F2422'),family);
 assert.strictEqual(P.selectProfile(P.parseSvk(other),'FFFFFF'),P.PASSIVE);
 assert.strictEqual(P.selectProfile(parsed,null,[P.MHD,P.MHD]),P.PASSIVE);
 assert.strictEqual(P.selectProfile(null,'0F2422',[family,family]),P.PASSIVE);
 // Matching bytes in padding or a record of the wrong process class are not a match.
 assert.strictEqual(P.selectProfile(P.parseSvk(svk(['06'+P.MHD.prgid,'0d'+P.MHD.calid],'08'+P.MHD.prgid)),null),P.PASSIVE);
 for(const b of [Buffer.from('62f1010000','hex'),svk([]),Buffer.from('62f1010101ffff000000','hex')])assert.throws(()=>P.parseSvk(b),/Invalid SVK/);
 const x=rig();await x.d.init();let identity=await x.d.identify();assert.strictEqual(identity.profileMode,'mhd');assert(!x.calls.includes('22f150'));await x.d.configure();assert(x.calls.some(q=>q.startsWith('2c')));
 x.state.svk=other;x.state.unsupported.add('5813');x.state.badLength.add('5881');const begin=x.calls.length;
 identity=await x.d.identify();assert.strictEqual(identity.profileMode,'did');assert.strictEqual(identity.prgid,P.MHD.prgid.slice(0,-2)+'06');assert.strictEqual(identity.sgbdIndex,'0F2422');
 await assert.rejects(()=>x.d.request(Buffer.from('2324807ff7500010','hex')),/allowlist/);
 await assert.rejects(()=>x.d.request(Buffer.from('2f0100','hex')),/allowlist/);
 await x.d.configure();assert.strictEqual(x.d.diagnostic.active.length,17);assert(!x.d.poisoned);
 let cycle=await x.d.readCycle();assert.strictEqual(cycle.mode,'did');assert.strictEqual(cycle.decoded[15].value,3000);assert.strictEqual(cycle.decoded[13].value,200);
 assert.strictEqual(cycle.decoded[2].value,1000);assert.strictEqual(cycle.decoded[5].value,1000);assert(Math.abs(cycle.decoded[6].value-299.96)<1e-8);
 [7,10,14,18,23,30,46].forEach(i=>assert.strictEqual(cycle.decoded[i].value,null));
 assert(x.calls.slice(begin).every(q=>q.startsWith('22')));
 const beforeControls=x.calls.length,controls=await readState(x.d);assert(Object.values(controls.features).every(c=>!c.available));assert.strictEqual(x.calls.length,beforeControls);
 const r=family.reads.find(r=>r.did==='4807');assert.strictEqual(decode(r,Buffer.from('624807fffe','hex')).value,-1);
 assert.strictEqual(decode(family.reads[0],Buffer.from('624201ffff','hex')).value,null);
 const history=new TraceHistory(65),values=Array.from({length:65},()=>({value:null}));values[15]={value:3000,receivedMs:80};history.add(values,100);history.add(values,200);assert.deepStrictEqual(history.series(15,200),[[80,3000]]);
 const out=fs.mkdtempSync(path.join(os.tmpdir(),'logger-profiles-')),rec=new SessionRecorder(out);rec.start(identity);identity.software[0].versionText='MUTATED';rec.add(cycle);rec.stop('test');
 const meta=JSON.parse(fs.readFileSync(rec.meta)),raw=JSON.parse(fs.readFileSync(rec.raw));assert.strictEqual(meta.mode,'did');assert.strictEqual(meta.profileId,family.id);assert.notStrictEqual(meta.identity.software[0].versionText,'MUTATED');assert(raw.diagnosticReplies.length);assert(!('f300' in raw));assert.strictEqual(raw.channelReceipts[15],cycle.decoded[15].receivedMs);
 // A permanently unsupported channel is not hammered on every refresh.
 x.state.unsupported.add('4807');await x.d.readCycle();const afterRefusal=x.calls.filter(q=>q==='224807').length;cycle=await x.d.readCycle();assert.strictEqual(cycle.decoded[15].value,null);assert.strictEqual(x.calls.filter(q=>q==='224807').length,afterRefusal);
 // Re-identification must clear all old profile addresses and cached measurements.
 x.state.index='ffffff';const passiveStart=x.calls.length;identity=await x.d.identify();await x.d.configure();cycle=await x.d.readCycle();assert.strictEqual(identity.profileMode,'passive');assert(cycle.decoded.every(c=>c.value===null));assert.strictEqual(x.d.diagnostic,null);assert(x.calls.slice(passiveStart).every(q=>['22f190','22f101','22f150'].includes(q)));await x.d.close();
 // Exercise the real live controller and recorder through a generic DID cycle.
 const y=rig();y.state.svk=other;const liveRec=new SessionRecorder(path.join(out,'live')),ext=new ExtendedSignals(null,()=>0);
 const ctl=new LiveController({createTransport:()=>y.d,recorder:liveRec,extendedSource:ext});await ctl.startRecording(10000);
 const deadline=Date.now()+2000;while(!liveRec.rows&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
 assert(liveRec.rows>0,ctl.state);assert.strictEqual(ctl.latest.length,67);assert.strictEqual(ctl.latest[15].value,3000);await ctl.disconnect('test');assert(liveRec.metadata.complete);
 console.log('PASS: SVK parsing, exact/family/passive selection, allowlists, support probes, scaling, timestamps, profile isolation, controls gating, metadata and live recording');
})().catch(e=>{console.error(e);process.exit(1);});
