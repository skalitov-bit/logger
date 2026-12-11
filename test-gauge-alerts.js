'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),EventEmitter=require('events');
const {GaugeAlerts,scale,freshSample}=require('./apps/logger/gauge-alerts');
const {AlertSound}=require('./apps/logger/alert-sound');
const {installAlertEditor}=require('./apps/logger/alert-editor');
const {profile}=require('./apps/logger/channels');
const {DisplayModel}=require('./apps/logger/display-model');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'logger-alerts-')),file=path.join(dir,'warnings.json');
const a=new GaugeAlerts(file),values=Array.from({length:67},()=>({value:null}));let now=1000;
function read(v,connected=true){values[15]={value:v};return a.update(values,[15,9,65],now,now,connected);}
const rule={enabled:true,direction:'above',threshold:6000,hysteresis:200};
a.save(15,rule);assert.deepStrictEqual(read(5999),[]);assert.deepStrictEqual(read(6000),[15]);assert(a.audible());assert.deepStrictEqual(read(5900),[15]);assert.deepStrictEqual(read(5800),[]);
read(6100);a.silence();assert(!a.audible());read(6200);assert(!a.audible());read(null);assert.deepStrictEqual(Object.keys(a.active),[]);read(6100);assert(!a.audible(),'Missing sample must not rearm a muted alert');read(5700);read(6100);assert(a.audible());read(6100,false);assert(!a.audible());
assert.deepStrictEqual(new GaugeAlerts(file).get(15),rule);assert.throws(()=>a.save(15,Object.assign({},rule,{threshold:NaN})),/Invalid/);
values[15]={value:6100,receivedMs:1};a.update(values,[15],5000,5000,true);assert(!a.audible(),'Individual stale receipt beats fresh cycle');
a.save(65,{enabled:true,direction:'below',threshold:95,hysteresis:1});values[65]={value:94,receivedMs:1000,status:'valid'};
a.update(values,[65],12000,12000,true);assert(a.active[65]);values[65].value=95.5;a.update(values,[65],12000,12000,true);assert(a.active[65]);values[65].value=96;a.update(values,[65],12000,12000,true);assert(!a.active[65]);values[65].value=90;a.update(values,[65],18000,18000,true);assert(!a.active[65]);
a.update(values,[],12000,12000,true);assert(!a.audible(),'Unselected gauges cannot sound');
assert.strictEqual(scale(profile.channels[9],'afr'),14.7);assert.strictEqual(scale(profile.channels[2],'lambda'),.001);assert(!freshSample(profile.channels[65],{value:96,receivedMs:1001},1000,1000));
const settle=()=>new Promise(r=>setImmediate(r));
(async()=>{
 const calls=[],events={};let available;const proxy={shutdown:async()=>calls.push(['shutdown'])};
 const signals={proxy:async(iface,instance)=>{assert(iface.endsWith('IGPCommand'));assert.strictEqual(instance,'1');return proxy;},onAvailable:async(p,cb)=>{available=cb;cb(true);},on:async(p,n,cb)=>{events[n]=cb;},call:async(p,n,v)=>{calls.push([n,v]);return {};}};
 const sound=new AlertSound(signals,{now:()=>now});sound.update(true);await settle();assert.strictEqual(calls[0][0],'requestGong');assert.strictEqual(calls[0][1].duration,'SINGLE');
 events.gongStatusChangeAndConfirmation({identifier:76,gongHandle:sound.handle,gongStatus:'PLAYING'});assert.strictEqual(sound.status,'MGU reports playing');
 now+=1000;sound.update(true);await settle();assert.strictEqual(calls.filter(x=>x[0]==='requestGong').length,1);now+=500;sound.update(true);await settle();assert.strictEqual(calls.filter(x=>x[0]==='requestGong').length,1,'Never queue over an unfinished gong');
 events.gongStatusChangeAndConfirmation({identifier:76,gongHandle:sound.handle,gongStatus:'NOT_PLAYING'});sound.update(true);await settle();assert.strictEqual(calls.filter(x=>x[0]==='requestGong').length,2);
 sound.update(false);await settle();assert.strictEqual(calls[calls.length-1][0],'stopGong');now+=2000;sound.update(false);await settle();assert.strictEqual(calls.filter(x=>x[0]==='requestGong').length,2);
 available(false);sound.update(true);await settle();assert.strictEqual(calls.filter(x=>x[0]==='requestGong').length,2);await sound.close();
 let resolveInit;const lateCalls=[];const late=new AlertSound(Object.assign({},signals,{proxy:()=>new Promise(r=>{resolveInit=r;}),call:async(p,n)=>lateCalls.push(n)}));late.update(true);late.update(false);resolveInit(proxy);await settle();assert(!lateCalls.includes('requestGong'),'A cancelled init must not play late');await late.close();
 const fail=new AlertSound({proxy:async()=>{throw Error('missing');}},{now:()=>now});fail.update(true);await settle();assert(fail.status.includes('unavailable'));assert(fail.retryAt>now);await fail.close();
 // Real editor: working copy, correct AFR/bar conversions, save/cancel and persistence.
 const model=new DisplayModel(path.join(dir,'gauges.json')),handlers={},states={},ui={onClick:(id,fn)=>handlers[id]=fn,text:async(id,v)=>states[id]=v,enabled:async()=>{},checked:async(id,v)=>states[id]=v,open:async id=>states.screen=id};
 const ctl={latest:values,lastReceived:now,fresh:()=>true};let testing=false;
 const editor=installAlertEditor({ui,loop(){}},model,a,ctl,{status:'Test driver',update(){}},{now:()=>now,dashboard:async()=>{},failure:e=>{throw e;},test:v=>testing=v,testing:()=>testing});
 model.mixtureUnit='afr';values[9]={value:1};await editor.open(9);assert(states.ALERT_VALUE.includes('14.7 AFR'));await handlers.ALERT_ENABLED();await handlers.ALERT_PLUS();await handlers.ALERT_SAVE();assert(Math.abs(a.get(9).threshold-14.8/14.7)<1e-10);assert(a.get(9).enabled);
 model.mixtureUnit='lambda';await editor.open(9);const saved=a.get(9).threshold;await handlers.ALERT_PLUS();await handlers.ALERT_BACK();assert.strictEqual(a.get(9).threshold,saved);assert(!testing);
 values[2]={value:1000};await editor.open(2);assert(states.ALERT_VALUE.includes('1 bar'));await handlers.ALERT_PLUS();await handlers.ALERT_SAVE();assert.strictEqual(a.get(2).threshold,1100);
 // Real GPU target routing: SET hits are disjoint, follow the current channel IDs,
 // participate in controller focus, and disappear in chart mode.
 const root='./dist/sergei_45e_logger/source/javascript';const {GpuInterface,W,H}=require(root+'/gpu-interface'),{Recorder,play}=require(root+'/kit/record'),{Canvas}=require(root+'/kit/canvas'),{drawDashboard}=require(root+'/dashboard');
 const spec=require(root+'/kit/app-spec.json'),ctx={spec,ui:{text:async()=>{},enabled:async()=>{},checked:async()=>{},cells:async()=>{},onClick(){},image:async()=>{},open:async()=>{},onVisible(){}},app:new EventEmitter(),log:{warn:e=>{throw Error(e);}},display:{installInterface:()=>({enabled:()=>true,active:()=>true,send(){},dispose(){}})}};
 const gpu=new GpuInterface(ctx);let chosen=null;gpu.gaugeIds=[15,2,5,9,8,13,16,1];gpu.gaugeSet=async id=>{chosen=id;};
 const frame=new Recorder(W,656);drawDashboard(frame,{ids:gpu.gaugeIds,values,fresh:true,now,lastReceived:now,page:0,pages:1,connection:{text:'Preview / synthetic data',tone:'pending'},showSet:true,alerts:a});gpu.images.DASH_GFX=frame;
 let cv=new Recorder(W,H);gpu.draw(cv);const buttons=gpu.targets.filter(t=>t.id.startsWith('__GAUGE_SET_'));assert.strictEqual(buttons.length,8);
 buttons.forEach((b,i)=>buttons.forEach((c,j)=>{if(i!==j)assert(b.x+b.w<=c.x||c.x+c.w<=b.x||b.y+b.h<=c.y||c.y+c.h<=b.y);}));
 await gpu.act('__GAUGE_SET_3');assert.strictEqual(chosen,9);gpu.gaugeIds=[65];await gpu.act('__GAUGE_SET_0');assert.strictEqual(chosen,65);gpu.gaugeIds=null;gpu.draw(new Recorder(W,H));assert(!gpu.targets.some(t=>t.id.startsWith('__GAUGE_SET_')));assert.strictEqual(await gpu.act('__GAUGE_SET_0'),false);
 fs.writeFileSync('evidence/gauge-alerts-tiles.png',play(cv.words(),new Canvas(W,H)).png());
 Object.keys(handlers).forEach(id=>ctx.ui.onClick(id,handlers[id]));
 Object.keys(states).forEach(id=>{if(gpu.states[id]){if(typeof states[id]==='boolean')gpu.states[id].checked=states[id];else gpu.states[id].text=states[id];}});
 gpu.enter('ALERT');cv=new Recorder(W,H);gpu.draw(cv);fs.writeFileSync('evidence/gauge-alerts-settings.png',play(cv.words(),new Canvas(W,H)).png());ctx.app.emit('shutdown');
 console.log('PASS gauge warnings: thresholds, hysteresis, mute/rearm, stale and missing data, persistence, units, editor, GPU SET routing, repeated SINGLE sounds, cancellation and unavailable service');
})().catch(e=>{console.error(e);process.exit(1);});
