'use strict';
// Synthetic identifiers only; no vehicle capture or personal VIN is required.
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {MhdTransport}=require('./apps/sergei_45e_logger/mhd-transport');
const {SessionRecorder}=require('./apps/sergei_45e_logger/session-recorder');
const {profile}=require('./apps/sergei_45e_logger/channels');
const spec=require('./apps/sergei_45e_logger/app.json');
function rig(vin){
 let receive;const state={vin,rom:true},calls=[];
 const sig={proxy:async()=>({shutdown:async()=>{}}),on:async(p,n,f)=>{receive=f;},onAvailable:async(p,f)=>f(true),call:async(p,n,v)=>{
  const q=Buffer.concat([Buffer.from([v.serviceID]),v.udsData]).toString('hex');calls.push(q);let u;
  if(q==='22f190')u=Buffer.concat([Buffer.from('62f190','hex'),Buffer.isBuffer(state.vin)?state.vin:Buffer.from(state.vin)]);
  else if(q==='22f101')u=Buffer.from('62f101'+(state.rom?'08'+spec.config.prgid+'0d'+spec.config.calid:'0000'),'hex');
  else throw Error('Unexpected request '+q);
  const h=Buffer.from('f0f271010f0b120000','hex');h.writeUInt16BE(u.length,7);receive({errorCode:'NO_ERROR',udsResponse:Buffer.concat([h,u])});return {TasuErrorEnum:'REQUEST_PENDING'};
 }};
 return {d:new MhdTransport(sig,{timeoutMs:100}),state,calls};
}
(async()=>{
 assert(!Object.prototype.hasOwnProperty.call(spec.config,'expectedVin'));
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'logger-vin-')),ids=['WBA00000000000001','WBA00000000000002'];
 for(let i=0;i<ids.length;i++){
  const x=rig(ids[i]);await x.d.init();const identity=await x.d.identify();assert.strictEqual(identity.vin,ids[i]);assert(identity.vinSource.includes('22F190'));
  const rec=new SessionRecorder(path.join(dir,String(i)));rec.start(identity);identity.vin='CHANGED_AFTER_START';
  rec.add({f300:{uds:Buffer.from('62f300','hex'),receivedMs:10,requestMs:1},f302:{uds:Buffer.from('62f302','hex'),receivedMs:10,requestMs:1}},profile.channels.map(c=>({index:c.index,value:0})));
  rec.stop('test');const meta=JSON.parse(fs.readFileSync(rec.meta,'utf8')),rows=fs.readFileSync(rec.csv,'utf8').trim().split('\n');
  assert.strictEqual(meta.schema,4);assert.strictEqual(meta.identity.vin,ids[i]);assert(rows[0].endsWith(',"VIN"'));assert(rows[1].endsWith(',"'+ids[i]+'"'));assert.strictEqual(rows[1].split(',').length,124);
  x.state.rom=false;await assert.rejects(()=>x.d.identify(),/software mismatch/);assert.strictEqual(x.d.identified,false);await assert.rejects(()=>x.d.configure(),/Identify ROM/);await x.d.close();
 }
 for(const vin of ['',ids[0].slice(1),ids[0]+'0','WBA0000000000000I','00000000000000000',Buffer.alloc(17,0xc1)]){
  const x=rig(vin);await x.d.init();await assert.rejects(()=>x.d.identify(),/Invalid vehicle VIN/);assert.deepStrictEqual(x.calls,['22f190']);assert.strictEqual(x.d.identified,false);await x.d.close();
 }
 console.log('PASS: two detected VINs, JSON/CSV session identity, invalid replies rejected, no fixed VIN, ROM gate retained');
})().catch(e=>{console.error(e);process.exit(1);});
