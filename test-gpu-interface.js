'use strict';
const assert=require('assert'),fs=require('fs'),path=require('path'),EventEmitter=require('events');
const root=path.join(__dirname,'dist/sergei_45e_logger/source/javascript');
const {GpuInterface,W,H}=require(root+'/gpu-interface'),{Recorder,play,OP}=require(root+'/kit/record'),{Canvas}=require(root+'/kit/canvas');
const {FullUiHost}=require(root+'/kit/full-ui-host'),{RenderClient}=require(root+'/kit/renderd-native');
const spec=require(root+'/kit/app-spec.json'),items=s=>(s.items||[]).concat((s.buttons||[]).map(b=>['button',...b]));
fs.mkdirSync(path.join(__dirname,'evidence'),{recursive:true});
const noop=()=>Promise.resolve();let state='MAIN',frames=0;
const ui={text:noop,cells:noop,enabled:noop,checked:noop,image:noop,onClick(){},onVisible(){},open:async n=>{state=n;},isVisible:n=>state===n};
const ctx={spec,ui,log:{warn:e=>{throw Error(e);}},app:new EventEmitter(),display:{installInterface(){return {enabled:()=>true,active:()=>true,send(){frames++;},dispose(){}};}}};
const g=new GpuInterface(ctx),calls={};
for(const s of spec.screens)for(const i of items(s))if(['button','checkbox'].includes(i[0])||/^ADJ_(MAPS|FLAPS|COOLING)$/.test(i[1]))ui.onClick(i[1],async()=>{calls[i[1]]=(calls[i[1]]||0)+1;});
function draw(){const r=new Recorder(W,H);g.draw(r);return r;}
(async()=>{
 let reachable=0;const screenshots=[];
 for(const s of spec.screens){
  g.enter(s.name);state=s.name;const reachableIds=new Set();draw();
  for(let offset=0;offset<=g.maxScroll+100;offset+=40){g.scroll=g.targetScroll=Math.min(offset,g.maxScroll);const r=draw();g.targets.forEach(t=>reachableIds.add(t.id));if(offset===0&&s.name!=='MAIN'&&s.name!=='SHARE'){const cv=play(r.words(),new Canvas(W,H));const f='gpu011-'+s.name.toLowerCase()+'.png';fs.writeFileSync(path.join(__dirname,'evidence',f),cv.png());screenshots.push(f);}}
  const expected=items(s).filter(i=>g.handlers[i[1]]).map(i=>i[1]);expected.forEach(id=>assert(reachableIds.has(id),'Unreachable '+s.name+'/'+id));reachable+=expected.length;
  g.targets.forEach(t=>{assert(t.x>=0&&t.y>=0&&t.x+t.w<=W&&t.y+t.h<=H,'Hit rect outside frame');});
 }
 g.enter('MAPS');state='MAPS';draw();
 const slot=g.targets.find(t=>t.id==='MAP_1'),pencil=g.targets.find(t=>t.id==='MAP_FUEL_1');
 assert(slot.x+slot.w<=pencil.x,'Pencil and map activation hit areas must not overlap');
 g.touch(1,pencil.x+50,pencil.y+48);g.touch(3,pencil.x+50,pencil.y+48);await Promise.resolve();await Promise.resolve();
 assert.strictEqual(calls.MAP_FUEL_1,1);assert.strictEqual(calls.MAP_1,undefined,'Editing fuel must not switch the engine map');
 await ui.enabled('MAP_1',false);draw();assert.strictEqual(await g.act('MAP_FUEL_1'),true,'Fuel label remains editable offline');
 g.focus='MAP_FUEL_1';g.move(1);assert.strictEqual(g.focus,'MAP_2','Pencil participates in controller focus order');
 await ui.enabled('MAP_1',true);
 g.enter('VIEW');state='VIEW';draw();const t=g.targets.find(t=>t.id==='PRESET_0');
 g.touch(1,t.x+20,t.y+20);g.touch(3,t.x+20,t.y+20);await Promise.resolve();await Promise.resolve();assert.strictEqual(calls.PRESET_0,1,'One tap one action');
 g.touch(1,t.x+20,t.y+20);g.touch(2,t.x+20,t.y+70);g.touch(3,t.x+20,t.y+70);assert.strictEqual(calls.PRESET_0,1,'Drag must not toggle checkbox');
 await ui.enabled('PRESET_0',false);assert.strictEqual(await g.act('PRESET_0'),false);assert.strictEqual(await g.act('MAP_1'),false,'Hidden actuator must not fire');await ui.enabled('PRESET_0',true);
 g.focus='PRESET_0';g.ccuLast=null;g.ccu({frontRotaryEncoderOperation:65535,frontRotaryEncoderPushButton:0,frontRotaryEncoderDeflection:0});g.ccu({frontRotaryEncoderOperation:65535,frontRotaryEncoderPushButton:1,frontRotaryEncoderDeflection:0});await Promise.resolve();await Promise.resolve();
 g.ccu({frontRotaryEncoderOperation:65535,frontRotaryEncoderPushButton:1,frontRotaryEncoderDeflection:0});assert.strictEqual(calls.PRESET_0,2,'Held knob press does not repeat');
 g.ccu({frontRotaryEncoderOperation:0,frontRotaryEncoderPushButton:0,frontRotaryEncoderDeflection:0});assert.strictEqual(g.focus,'PRESET_1','Counter rollover');
 let release;g.handlers.PRESET_0=()=>new Promise(r=>{release=r;});const pending=g.act('PRESET_0');assert.strictEqual(await g.act('PRESET_0'),false,'Concurrent duplicate action blocked');release();await pending;
 // A popup or incompatible renderer must release both input routes and show native UI.
 let shown=true,focused=true;const events=[];
 const fakeGpu={ready:true,native:true,touch:true,screen:{w:1920,h:720},info:{controller:true},place:v=>events.push(['place',v]),claim:v=>events.push(['claim',v]),grab:v=>events.push(['grab',v]),show:v=>events.push(['show',v]),frame:v=>events.push(['frame',v])};
 const d={gpu:fakeGpu,ui:{isVisible:()=>shown,hasFocus:()=>focused},_place(){events.push(['fallback']);}};
 const iface={screen:'VIEW',resetInput(){},invalidateImages(){},requestPaint(){},touch(){},ccu(){}};
 const host=new FullUiHost(d,iface);assert(host.enabled());host.sync();assert(events.some(e=>e[0]==='grab'&&e[1]===true));
 focused=false;host.sync();assert(events.some(e=>e[0]==='grab'&&e[1]===false));assert.deepStrictEqual(events[events.length-1],['show',false]);
 focused=true;host.sync();fakeGpu.info.controller=false;assert(!host.enabled());assert.strictEqual(host.sync(),false);assert(events.some(e=>e[0]==='fallback'));
 fakeGpu.info.controller=true;fakeGpu.native=false;assert(!host.enabled());fakeGpu.native=true;fakeGpu.ready=false;assert(!host.enabled());
 fakeGpu.ready=true;host.sync();assert(host.was);d.gpu=null;host.sync();assert(!host.was);assert.strictEqual(host.last,null);d.gpu=fakeGpu;host.sync();assert(host.was);host.dispose();
 // Feed real wire-format capability/touch/controller messages to the transport.
 const client=new RenderClient('test',{info(){},warn(){}},{native:true});const seen=[];client._write=()=>true;
 client.on('touch',(...v)=>seen.push(['touch',...v]));client.on('ccu',v=>seen.push(['ccu',v]));
 function packet(type,p){const b=Buffer.alloc(8+p.length);b.writeUInt32LE(type,0);b.writeUInt32LE(p.length,4);p.copy(b,8);return b;}
 const caps=Buffer.alloc(12);caps.writeUInt32LE(7,8);client._data(packet(0x4d520101,caps));const ready=Buffer.alloc(16);ready.writeUInt32LE(1920,4);ready.writeUInt32LE(720,8);ready.writeUInt32LE(1,12);client._data(packet(101,ready));assert(client.native&&client.touch&&client.info.controller);
 const touch=Buffer.alloc(12);touch.writeUInt32LE(3,0);touch.writeFloatLE(120,4);touch.writeFloatLE(230,8);client._data(packet(105,touch));assert.deepStrictEqual(seen[0],['touch',3,120,230]);
 // Smooth movement uses the same fixed samples with a new clock, not invented points.
 const {traceGeometry}=require(root+'/dashboard');const points=[[1000,1],[1250,2],[1500,1.5],[4500,4]],before=JSON.stringify(points),box={x:0,y:0,w:1200,h:300};
 const a=traceGeometry(points,60000,box,0,1,[0,5]),b=traceGeometry(points,60016,box,16,1,[0,5]);
 assert.strictEqual(a.segments.length,2);assert.strictEqual(b.segments.length,2);assert(Math.abs(a.segments[0][0][0]-b.segments[0][0][0]-.32)<1e-8);assert.strictEqual(a.segments[0][0][1],b.segments[0][0][1]);assert.strictEqual(JSON.stringify(points),before);
 const report={version:spec.version,screens:spec.screens.length,reachableControls:reachable,touch:true,controller:true,popupReleasesInput:true,capabilityFallback:true,wireProtocol:true,continuousTimeWithoutInventedSamples:true,vehicleTested:false};
 fs.writeFileSync(path.join(__dirname,'evidence/gpu011-verification.json'),JSON.stringify(report,null,2));ctx.app.emit('shutdown');console.log('PASS',report);
})().catch(e=>{ctx.app.emit('shutdown');console.error(e);process.exit(1);});
