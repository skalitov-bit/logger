'use strict';
const assert=require('assert'),fs=require('fs'),path=require('path'),os=require('os'),http=require('http');
const {LiveController}=require('./apps/logger/live-controller');
const {Health,support}=require('./apps/logger/health');
const {DiagnosticProfile}=require('./apps/logger/diagnostic-profile');
const {SessionRecorder}=require('./apps/logger/session-recorder');
const {LogShare}=require('./apps/logger/log-share');
const {drawShare}=require('./apps/logger/share-view');
const {Canvas}=require('./dist/sergei_45e_logger/source/javascript/kit/canvas');
const family=require('./apps/logger/profile-dme8ff-r.json');
const {GaugeAlerts}=require('./apps/logger/gauge-alerts');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'logger015-'));
const get=url=>new Promise((resolve,reject)=>http.get(url,r=>{let body='';r.setEncoding('utf8');r.on('data',v=>body+=v);r.on('end',()=>resolve({code:r.statusCode,body}));}).on('error',reject));
async function exercise(mode){
 let now=1000,ids=[15,1,2,5,9,13],priority=[],batches=0;
 const t={options:{probeDelayMs:0,plan:()=>({ids,priority}),batch:mode!=='single'},allowed:new Set(),request:async q=>{
  const key=q.toString('hex'),parts=key.slice(2).match(/..../g);
  now+=140;
  if(parts.length>1){
   batches++;assert(t.allowed.has(key));assert.strictEqual(new Set(parts).size,parts.length);
   if(mode==='timeout'){t.poisoned=true;throw Error('timeout');}
   if(mode==='refused'||mode==='pair'&&parts.length>2)throw Object.assign(Error('negative'),{nrc:0x31});
  }
  const bytes=parts.map(did=>{
   const read=family.reads.find(v=>v.did===did);assert(read);
   const b=Buffer.alloc(2+read.bytes);Buffer.from(did,'hex').copy(b);
   b.writeUIntBE(did==='4807'?6000:did==='4201'?25600:did==='4205'?25600:10,2,read.bytes);return b;
  });
  const uds=Buffer.concat([Buffer.from([98])].concat(bytes));
  if(parts.length>1&&mode==='malformed')uds[uds.length-1-bytes[bytes.length-1].length+1]=255;
  return {receivedMs:now,requestMs:140,uds};
 }};
 const d=new DiagnosticProfile(t,family,()=>now);await d.configure();
 d.cache={};
 if(mode==='timeout'){await assert.rejects(d.cycle(),e=>e.batchFailure);return;}
 const start=now;
 while(!d.scanMs)await d.cycle();
 const duration=now-start;
 assert.strictEqual(d.cache[15].value,3000);assert.strictEqual(d.cache[2].value,1000);
 assert.strictEqual(t.allowed.size,0);
 assert.deepStrictEqual(Object.keys(d.cache).map(Number).sort(),[0].concat(ids).sort());
 if(mode==='confirmed'||mode==='pair')assert.strictEqual(d.batch,'confirmed');
 else {assert.strictEqual(d.batch,'single');if(mode!=='single')assert.strictEqual(batches,mode==='refused'?2:1);}
 ids=[1,4,5,7,8,9,10,12,13,15];priority=[15];
 const stamps=[];
 for(let i=0;i<10;i++){
  const c=await d.cycle();
  c.diagnosticReplies.forEach(r=>{if((r.dids||[r.did]).includes('4807'))stamps.push(r.receivedMs);});
 }
 assert(stamps.length>=6,'warning channel must still be read off page');
 return duration;
}
(async()=>{
 const {DisplayModel}=require('./apps/logger/display-model');
 const display=new DisplayModel(path.join(dir,'screen.json'));
 display.useProfile('stock');display.set([15,1]);display.useProfile('mhd');display.set([9,47]);
 display.useProfile('stock');assert.deepStrictEqual(display.selected,[15,1]);
 const isolated=new DiagnosticProfile({options:{probeDelayMs:0,skipDids:['4807']},request:async()=>{throw Error('must not request skipped DID');}},{reads:family.reads.filter(r=>r.did==='4807')},Date.now);
 await isolated.configure();assert(isolated.support['4807'].includes('timeout'));
 const single=await exercise('single'),batch=await exercise('confirmed');
 assert(batch<single);await exercise('pair');await exercise('refused');await exercise('malformed');await exercise('timeout');
 let now=1000;const h=new Health(path.join(dir,'events.json'),()=>now);
 const values=Array.from({length:47},(_,index)=>({index,value:null,receivedMs:null}));
 const cycle={mode:'did',receivedMs:now,decoded:values,requestMs:140,diagnosticReplies:[]};
 h.note(values,cycle,now);assert.strictEqual(h.live,false);
 values[15]={index:15,value:3000,receivedMs:now};
 h.note(values,cycle,now);now+=200;h.note(values,cycle,now);assert.strictEqual(h.hz(15),null);
 now+=300;values[15].receivedMs=now;h.note(values,cycle,now);assert.strictEqual(h.hz(15),2);
 const alerts=new GaugeAlerts(path.join(dir,'rules.json'));
 alerts.save(15,{enabled:true,direction:'above',threshold:2500,hysteresis:50});
 assert.deepStrictEqual(alerts.update(values,[0,1,2,3,4,5,6,7,15],now,now,true),[15]);
 now+=2100;assert.strictEqual(h.hz(15),0);assert.deepStrictEqual(alerts.update(values,[15],now,now,true),[]);
 const rec=new SessionRecorder(path.join(dir,'logs'));
 const identity={vin:'WBA00000000000001',profileId:family.id,profileMode:'did',svk:'PRIVATE-FRAME',prgid:'00005D55506406'};
 rec.start(identity,[15]);rec.add(cycle,values);rec.add(cycle,values);rec.stop('test');
 const lines=fs.readFileSync(rec.csv,'utf8').trim().split('\n');
 assert.strictEqual(lines[0].split(',').length,6);assert(lines[0].includes('RPM'));assert(lines[1].includes('3000'));
 assert.deepStrictEqual(rec.metadata.recordedIds,[15]);assert.strictEqual(rec.metadata.channelRates[15].count,1);
 assert.strictEqual(fs.readFileSync(rec.samples,'utf8').trim().split('\n').length,2);
 const {SampleStats}=require('./apps/logger/sample-stats');
 const stats=new SampleStats([{index:2},{index:5}]);
 for(const stamp of [100,150,200,600]){
  stats.add({2:{value:1,receivedMs:stamp},5:{value:1,receivedMs:stamp-20}},cycle);
 }
 const summary=stats.finish();assert.strictEqual(summary.channelRates[2].p95Ms,400);
 assert.strictEqual(summary.pairSkewMs['2-5'].meanMs,20);
 let attempts=0,received,drop;
 const ctl=new LiveController({recorder:rec,autoReconnect:true,retryMs:30,now:()=>now,minimumCycleMs:1,createTransport:()=>({
  selected:family,diagnostic:{profile:family,active:family.reads},extendedStatus:{'4807':'supported'},
  init:async()=>{if(++attempts===1)throw Error('TASU unavailable');},identify:async()=>identity,configure:async()=>{},
  readCycle:()=>new Promise((resolve,reject)=>{received=resolve;drop=reject;}),close:async()=>{}
 })});
 await assert.rejects(ctl.connect(),/TASU/);assert(ctl.retryAt);
 await sleep(70);assert(ctl.running);assert.strictEqual(attempts,2);
 received(Object.assign({},cycle,{decoded:values.map(v=>({index:v.index,value:null,receivedMs:null}))}));
 await sleep(15);assert.strictEqual(ctl.fresh(),false);assert.strictEqual(ctl.displayFresh(),false);
 values[15].receivedMs=now;received(cycle);await sleep(15);assert(ctl.fresh());
 assert.strictEqual(support(ctl,15),'supported');assert.strictEqual(support(ctl,16),'no profile entry');
 drop(Error('UDS timeout'));await sleep(15);assert(ctl.retryAt);await ctl.disconnect('manual');
 await sleep(100);assert.strictEqual(attempts,2);assert.strictEqual(ctl.retryAt,null);
 h.request('224807',2500,Error('timeout '+identity.vin));h.flush();
 const restored=new Health(h.file,()=>now);assert(restored.events.some(e=>e.reason==='timeout'));restored.flush();
 const report=h.report(ctl,{version:'0.15.0'}),share=new LogShare({dir:path.join(dir,'empty')},{port:0,address:()=> '127.0.0.1',firewall:async()=>null});
 try{
  await share.start(report);assert(share.url);assert(share.view().diagnostic);
  const cv=new Canvas(1836,656);drawShare(cv,share.view());
  const qr=require('./test-vendor/jsQR')(new Uint8ClampedArray(cv.d),cv.w,cv.h);assert(qr);assert.strictEqual(qr.data,share.url);
  const index=await get(qr.data);assert.strictEqual(index.code,200);assert(index.body.includes('Logger-diagnostics.json'));
  share.rec=rec;
  const file=await get(qr.data+'Logger-diagnostics.json');assert.strictEqual(file.code,200);
  assert(!file.body.includes(identity.vin)&&!file.body.includes(identity.svk)&&!file.body.includes('"value":'));
  assert.strictEqual(JSON.parse(file.body).channels.length,67);
  assert.strictEqual((await get(qr.data+path.basename(rec.csv))).code,404);
  assert.strictEqual((await get(qr.data+'../logs')).code,404);
  await share.start();assert(!share.view().diagnostic);
  assert.strictEqual((await get(share.url+'Logger-diagnostics.json')).code,404);
 }finally{share.close();}
 console.log('PASS 0.15.0 synthetic 6-channel scan (simulated response time only):',single,'ms single /',batch,'ms batch. QR decoded and JSON retrieved.');
})().catch(e=>{console.error(e);process.exitCode=1;});
