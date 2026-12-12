'use strict';
const {Recorder}=require('./kit/record');
const {C,cornerFacets,triangle,menuBanner}=require('./visual-theme');
const {ROWS:FUEL_ROWS}=require('./fuel-labels');
const {settingsBoxes}=require('./dashboard');
const W=1836,H=720,TOP=104,BOTTOM=632;
const TILT={1:'N',2:'N',4:'E',5:'E',7:'S',8:'S',10:'W',11:'W'};
const items=s=>(s.items||[]).concat((s.buttons||[]).map(b=>['button',b[0],b[1]]));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function fit(cv,s,x,y,size,color,width,opts){s=String(s||'');while(size>18&&cv.textWidth(s,size,opts)>width)size--;if(cv.textWidth(s,size,opts)>width){while(s.length&&cv.textWidth(s+'...',size,opts)>width)s=s.slice(0,-1);s+='...';}cv.text(s,x,y,size,color,opts);}
function wrap(cv,s,width,size){const lines=[];let line='';String(s||'').split(/\s+/).forEach(word=>{if(line&&cv.textWidth(line+' '+word,size)>width){lines.push(line);line=word;}else line+=(line?' ':'')+word;});if(line)lines.push(line);return lines;}
class GpuInterface {
 constructor(ctx){
  this.ctx=ctx;this.spec=ctx.spec;this.screen='MAIN';this.states={};this.handlers={};this.images={};this.targets=[];this.layout=[];this.focus=null;this.scroll=0;this.targetScroll=0;this.maxScroll=0;this.pending=false;this.busy=false;this.sequence=0;this.paints=0;this.lastPaint=0;
  this.spec.screens.forEach(s=>items(s).forEach(i=>{this.states[i[1]]={text:i[2]||'',enabled:true,checked:false,left:i[2]||'',right:''};}));
  const ui=ctx.ui;
  ['text','enabled','checked','cells'].forEach(method=>{
   const raw=ui[method].bind(ui);ui[method]=(...args)=>{
    const s=this.states[args[0]];if(s){if(method==='cells'){s.left=args[2].Text1stCol;s.right=args[2].Text2ndCol;}else s[method==='text'?'text':method]=args[1];this.requestPaint();}
    return raw(...args);
   };
  });
  const click=ui.onClick.bind(ui);ui.onClick=(id,fn)=>{this.handlers[id]=fn;click(id,ev=>this.enabled()?this.act(id,ev):fn(ev));};
  const image=ui.image.bind(ui);ui.image=(id,r,...args)=>{
   if(r instanceof Recorder){const copy=this.images[id]||new Recorder(r.w,r.h);copy.reset().append(r);this.images[id]=copy;}
   if(this.enabled()){this.requestPaint();return Promise.resolve();}
   return image(id,r,...args);
  };
  const open=ui.open.bind(ui);ui.open=async name=>{this.enter(name);return open(name);};
  ui.backdrop=()=>false; // The complete menu now owns its background, text and controls.
  ui.onVisible((name,on)=>{if(on)this.enter(name);if(ctx.display&&ctx.display.fullUI)ctx.display._syncVisible();});
  if(ctx.display&&ctx.display.installInterface)this.host=ctx.display.installInterface(this);
  ctx.gpuInterface=this;
  ctx.app.on('shutdown',()=>{this.disposed=true;clearTimeout(this.animation);if(this.host&&this.host.dispose)this.host.dispose();});
 }
 enabled(){return !!(this.host&&this.host.enabled());}
 invalidateImages(){this.images={};this.requestPaint();}
 fallback(){this.resetInput();const s=this.spec.screens.find(s=>s.name===this.screen);if(s&&s.banner)this.ctx.ui.image(s.banner,menuBanner(new Recorder(1600,110),s.title)).catch(e=>this.ctx.log.warn(e.message));}
 resetInput(){this.down=null;this.ccuLast=null;this.focus=null;}
 enter(name){
  const screen=this.spec.screens.find(s=>s.name===name);if(!screen)return;
  if(this.screen!==name){
   this.dialogBackdrop=screen.dialog&&this.output?new Recorder(W,H).append(this.output):null;
   this.screen=name;this.sequence++;this.scroll=this.targetScroll=0;this.maxScroll=0;this.focus=null;this.down=null;
  }
  this.requestPaint();
 }
 requestPaint(){if(this.disposed||this.pending||!this.enabled())return;this.pending=true;Promise.resolve().then(()=>{this.pending=false;if(!this.disposed&&this.enabled())this.paint();}).catch(e=>this.ctx.log.warn('GPU UI: '+e.message));}
 paint(){
  if(!this.enabled()||(this.host.active&&!this.host.active()))return;
  const now=Date.now(),dt=Math.min(100,now-(this.lastPaint||now));this.lastPaint=now;
  this.scroll+=(this.targetScroll-this.scroll)*(1-Math.exp(-dt/65));if(Math.abs(this.targetScroll-this.scroll)<.5)this.scroll=this.targetScroll;
  const cv=this.output||(this.output=new Recorder(W,H));cv.reset();this.draw(cv);this.paints++;this.host.send(cv,this.snapshot());
  if(this.scroll!==this.targetScroll&&!this.animation){this.animation=setTimeout(()=>{this.animation=null;this.requestPaint();},16);}
 }
 snapshot(){return {screen:this.screen,w:W,h:H,focus:this.focus,scroll:this.scroll,maxScroll:this.maxScroll,targets:this.targets.map(t=>({id:t.id,label:t.label,x:t.x,y:t.y,w:t.w,h:t.h,enabled:t.enabled,checked:t.kind==='checkbox'?t.checked:undefined})),paints:this.paints};}
 button(cv,t){
  const s=this.states[t.id]||{},selected=!!s.checked||/\[active\]/.test(s.text||''),focus=this.focus===t.id,off=t.enabled===false;
  const bg=off?'#1a1720':focus?'#483021':selected?'#35251de6':'#242029e8';
  cv.fillRect(t.x,t.y,t.w,t.h,bg);cv.strokeRoundRect(t.x,t.y,t.w,t.h,0,focus?3:1,focus?C.accent:C.border);
  if(t.kind==='pencil'){
   const x=t.x+t.w/2,y=t.y+t.h/2;
   cv.polyline([[x-15,y+7],[x+7,y-15],[x+15,y-7],[x-7,y+15],[x-18,y+18],[x-15,y+7]],3,C.orange);
   cv.line(x+3,y-11,x+11,y-3,3,C.orange);
  }else if(t.dock){
   const ink=off?C.stale:focus||t.id==='DASH_REC'?C.orange:C.text,size=30,icon=24,gap=16;
   const labelWidth=cv.textWidth(t.label,size,{font:'bold'}),left=t.x+(t.w-labelWidth-icon-gap)/2,y=t.y+t.h/2;
   if(t.id==='DASH_REC'){if(t.label==='Stop')cv.fillRect(left,y-10,20,20,C.red);else cv.arc(left+12,y,8,11,0,360,ink);}
   else if(t.id==='DASH_VIEW'&&t.label==='Live chart')cv.polyline([[left,y+10],[left+8,y-6],[left+16,y+2],[left+24,y-12]],3,ink);
   else if(t.id==='DASH_VIEW'){for(let a=0;a<2;a++)for(let b=0;b<2;b++)cv.strokeRoundRect(left+a*14,y-12+b*14,10,10,0,2,ink);}
   else if(t.id==='DASH_MENU'){for(let i=-1;i<2;i++)cv.line(left,y+i*8,left+24,y+i*8,2,ink);}
   else cv.polyline([[left+5,y-10],[left+15,y],[left+5,y+10]],3,ink);
   cv.text(t.label,left+icon+gap,y+10,size,ink,{font:'bold'});
  }else if(t.kind==='checkbox'){
   const x=t.x+20,y=t.y+(t.h-30)/2;cv.strokeRoundRect(x,y,30,30,0,2,off?C.stale:C.muted);
   if(s.checked){cv.fillRect(x,y,30,30,C.accent);cv.polyline([[x+6,y+15],[x+13,y+23],[x+25,y+7]],3,C.bg);}
   fit(cv,t.label,t.x+66,t.y+t.h/2+12,34,off?C.stale:C.text,t.w-86,{font:'bold'});
  }else if(t.kind==='twocol'){
   fit(cv,s.left,t.x+22,t.y+32,27,off?C.stale:C.text,t.w-44);fit(cv,s.right,t.x+22,t.y+65,26,off?C.stale:C.orange,t.w-44,{font:'bold'});
  }else{
   if(!t.dock)cv.fillRect(t.x,t.y,4,t.h,C.accent);
   fit(cv,t.label,t.x+24,t.y+t.h/2+12,36,off?C.stale:selected||focus?C.orange:C.text,t.w-56,{font:'bold'});
   if(!t.dock&&!t.slot)triangle(cv,[t.x+t.w-26,t.y+12],[t.x+t.w-12,t.y+12],[t.x+t.w-12,t.y+26],off?C.stale:C.accent);
  }
 }
 draw(cv){
  cv.clear(C.bg);this.targets=[];this.layout=[];const s=this.spec.screens.find(s=>s.name===this.screen);
  if(s.fuelEditor){
   cornerFacets(cv,W-24,0,W*.56/140);
   cv.text(this.states.FUEL_SLOT.text,32,61,38,C.text,{font:'bold'});
   const add=(id,x,y,w,h,kind)=>{const v=this.states[id],t={id,label:v.text,x,y,w,h,kind,enabled:v.enabled,checked:v.checked};this.targets.push(t);this.button(cv,t);};
   cv.text(this.states.FUEL_VALUE.text,32,112,28,C.muted);
   FUEL_ROWS.forEach((row,index)=>{
    const y=154+index*136,gap=16,x=212,bw=(W-x-32-(row.values.length-1)*gap)/row.values.length;
    cv.text(row.title,32,y+61,32,C.orange,{font:'bold'});
    row.values.forEach((value,i)=>add('FUEL_'+(row.unit||row.title)+'_'+value,x+i*(bw+gap),y,bw,100,'checkbox'));
   });
   add('FUEL_CLEAR',32,562,400,58);
   cv.fillRect(0,648,W,72,C.bg);cv.fillRect(24,648,W-48,1,C.border);
   add('FUEL_BACK',24,658,(W-64)/2,52);add('FUEL_SAVE',W/2+8,658,(W-64)/2,52);
   this.layout=this.targets.slice();return;
  }
  if(s.mapSlots){
   cornerFacets(cv,W-24,0,W*.56/140);
   cv.polyline([[42,28],[22,48],[42,68]],4,C.accent);cv.text(s.title,72,61,38,C.text,{font:'bold'});
   this.targets.push({id:'__BACK',label:'Back',x:8,y:8,w:60,h:80,enabled:true,dock:true});
   cv.text(this.states.MAPS_STATUS.text,32,112,25,C.muted);cv.text(this.states.MAPS_CURRENT.text,32,150,28,C.orange);
   for(let slot=1;slot<=4;slot++){
    const y=176+(slot-1)*112,id='MAP_'+slot,edit='MAP_FUEL_'+slot,v=this.states[id],e=this.states[edit];
    const t={id,label:v.text,x:24,y,w:W-148,h:96,enabled:v.enabled,slot:true};
    const pencil={id:edit,label:e.text,x:W-124,y,w:100,h:96,enabled:e.enabled,kind:'pencil'};
    this.targets.push(t,pencil);this.button(cv,t);this.button(cv,pencil);
   }
   cv.fillRect(0,648,W,72,C.bg);cv.fillRect(24,648,W-48,1,C.border);
   const v=this.states.MAPS_BACK,t={id:'MAPS_BACK',label:v.text,x:24,y:658,w:W-48,h:52,enabled:v.enabled,dock:true};this.targets.push(t);this.button(cv,t);
   this.layout=this.targets.filter(t=>t.id!=='__BACK');return;
  }
  if(s.dialog){
   if(this.dialogBackdrop)cv.append(this.dialogBackdrop);
   cv.fillRect(0,0,W,H,'#000000b8');
   const w=1120,h=360,x=(W-w)/2,y=(H-h)/2;
   cv.fillRect(x,y,w,h,C.bg);cv.strokeRoundRect(x,y,w,h,0,2,C.border);
   cv.clip(x,y,w,h);cornerFacets(cv,x+w-2,y,w*.56/140);cv.noclip();
   cv.fillRect(x,y,5,h,C.accent);
   cv.text(s.title,x+40,y+60,30,C.orange,{font:'bold'});
   cv.text(this.states.SAVED_QUESTION.text,x+40,y+124,44,C.text,{font:'bold'});
   cv.text(this.states.SAVED_SUMMARY.text,x+40,y+176,28,C.muted);
   const bs=items(s).filter(i=>i[0]==='button'),gap=20,bw=(w-80-gap*(bs.length-1))/bs.length;
   bs.forEach((b,i)=>{const v=this.states[b[1]],t={id:b[1],label:v.text,x:x+40+i*(bw+gap),y:y+h-112,w:bw,h:72,enabled:v.enabled};this.targets.push(t);this.button(cv,t);});
   this.layout=this.targets.slice();return;
  }
  if(s.kind==='canvas'){
   const frame=this.images[s.graphic];if(frame)cv.append(frame);else cv.text('Loading...',W/2,300,36,C.muted,{align:'center'});
   if(s.gaugeSettings&&this.gaugeIds&&this.gaugeSet){settingsBoxes(W,656,this.gaugeIds.length).forEach((b,i)=>{const t=Object.assign({id:'__GAUGE_SET_'+i,label:'SET',enabled:true,dock:true},b);this.targets.push(t);if(this.focus===t.id)cv.strokeRoundRect(b.x,b.y,b.w,b.h,0,3,C.accent);});}
   cv.fillRect(0,656,W,64,C.bg);const bs=s.buttons||[],bw=(W-16-(bs.length-1)*8)/Math.max(1,bs.length);
   bs.forEach((b,i)=>{const v=this.states[b[0]],t={id:b[0],label:v.text,x:8+i*(bw+8),y:664,w:bw,h:48,enabled:v.enabled,dock:true};this.targets.push(t);this.button(cv,t);});this.layout=this.targets.slice();return;
  }
  cornerFacets(cv,W-24,0,W*.56/140);
  cv.polyline([[42,28],[22,48],[42,68]],4,C.accent);cv.text(s.title,72,61,38,C.text,{font:'bold'});
  this.targets.push({id:'__BACK',label:'Back',x:8,y:8,w:60,h:80,enabled:true,dock:true});
  let list=items(s).filter(i=>i[0]!=='graphic'),footer=list.find(i=>/(_BACK|_DONE)$/.test(i[1]));
  const extraFooter=s.name==='ALERT'?list.find(i=>i[1]==='ALERT_SAVE'):null;
  if(footer)list=list.filter(i=>i!==footer);
  if(extraFooter)list=list.filter(i=>i!==extraFooter);
  const left=24,gap=16,bw=(W-48-gap)/2;let y=TOP,col=0,rowH=0;
  const flush=()=>{if(col){y+=rowH+12;col=0;rowH=0;}};
  list.forEach(i=>{
   const [kind,id]=i,v=this.states[id],interactive=!!this.handlers[id];
   if(!interactive){flush();const lines=wrap(cv,v.text,W-64,kind==='text3'?22:25),h=Math.max(36,lines.length*30+10);this.layout.push({id,kind,lines,x:left,y,w:W-48,h,enabled:false});y+=h+4;return;}
   const full=id==='MENU_DASH',h=kind==='twocol'?104:96;if(full)flush();
   this.layout.push({id,kind,label:kind==='twocol'?v.left+' / '+v.right:v.text,x:left+col*(bw+gap),y,w:full?W-48:bw,h,enabled:v.enabled,checked:v.checked});
   if(full)y+=h+12;else {col++;rowH=Math.max(rowH,h);if(col===2)flush();}
  });flush();
  this.maxScroll=Math.max(0,y-BOTTOM);this.targetScroll=clamp(this.targetScroll,0,this.maxScroll);this.scroll=clamp(this.scroll,0,this.maxScroll);
  cv.clip(0,TOP,W,BOTTOM-TOP);
  this.layout.forEach(row=>{
   const t=Object.assign({},row,{y:row.y-this.scroll});
   if(t.y+t.h<=TOP||t.y>=BOTTOM)return;
   if(row.lines)row.lines.forEach((line,n)=>cv.text(line,t.x+8,t.y+27+n*30,row.kind==='text3'?22:25,C.muted));
   else{this.targets.push(Object.assign({},t,{y:Math.max(TOP,t.y),h:Math.min(BOTTOM,t.y+t.h)-Math.max(TOP,t.y)}));this.button(cv,t);}
  });
  cv.noclip();
  if(this.maxScroll){const h=(BOTTOM-TOP)*(BOTTOM-TOP)/(BOTTOM-TOP+this.maxScroll),y=TOP+(BOTTOM-TOP-h)*this.scroll/this.maxScroll;cv.fillRect(W-10,TOP,4,BOTTOM-TOP,C.border);cv.fillRect(W-10,y,4,h,C.accent);}
  cv.fillRect(0,648,W,72,C.bg);cv.fillRect(24,648,W-48,1,C.border);
  if(footer){const fs=extraFooter?[footer,extraFooter]:[footer];fs.forEach((f,i)=>{const v=this.states[f[1]],width=extraFooter?(W-64)/2:W-48,t={id:f[1],label:v.text,x:24+i*(width+16),y:658,w:width,h:52,enabled:v.enabled,dock:true};this.targets.push(t);this.button(cv,t);});}
  else cv.text('Logger',24,694,25,C.muted);
 }
 async act(id,ev){
  if(this.host&&this.host.active&&!this.host.active())return false;
  if(/^__GAUGE_SET_[0-7]$/.test(id)){
   const index=Number(id.slice(-1));if(this.busy||this.screen!=='MAIN'||!this.gaugeIds||this.gaugeIds[index]===undefined||!this.gaugeSet)return false;
   this.busy=true;try{await this.gaugeSet(this.gaugeIds[index]);return true;}finally{this.busy=false;this.requestPaint();}
  }
  if(id==='__BACK')return this.back();const s=this.spec.screens.find(s=>s.name===this.screen),v=this.states[id];
  if(this.busy||!v||!v.enabled||!items(s).some(i=>i[1]===id)||!this.handlers[id])return false;
  this.busy=true;try{await this.handlers[id](ev||{});return true;}catch(e){this.ctx.log.warn(e.message);return false;}finally{this.busy=false;this.requestPaint();}
 }
 back(){if(this.busy)return;const s=this.spec.screens.find(s=>s.name===this.screen),b=items(s).find(i=>/(_BACK|_DONE)$/.test(i[1])&&this.handlers[i[1]]);if(b)return this.act(b[1]);if(this.screen!=='MAIN')return this.ctx.ui.open(s.parent||'MAIN');}
 scrollBy(dy){this.targetScroll=clamp(this.targetScroll+dy,0,this.maxScroll);this.requestPaint();}
 touch(phase,x,y){
  if(!this.enabled())return;const hit=()=>this.targets.find(t=>t.enabled&&x>=t.x&&x<t.x+t.w&&y>=t.y&&y<t.y+t.h);
  if(phase===1){const t=hit();this.down={id:t&&t.id,x,y,last:y,drag:false,sequence:this.sequence,body:y>=TOP&&y<BOTTOM};if(t)this.focus=t.id;}
  else if(phase===2&&this.down){const d=this.down;if(Math.hypot(x-d.x,y-d.y)>12)d.drag=true;if(d.drag&&d.body)this.scrollBy(d.last-y);d.last=y;}
  else if(phase===3&&this.down){const d=this.down,t=hit();this.down=null;if(!d.drag&&Math.hypot(x-d.x,y-d.y)<=12&&d.sequence===this.sequence&&t&&t.id===d.id)this.act(t.id);}
  else if(phase!==2)this.down=null;this.requestPaint();
 }
 move(delta){
  const all=this.layout.filter(t=>this.handlers[t.id]&&t.enabled!==false),dock=this.targets.filter(t=>t.dock);const ring=dock.filter(t=>t.id==='__BACK').concat(all,dock.filter(t=>t.id!=='__BACK'&&!all.some(a=>a.id===t.id)));
  if(!ring.length)return;let at=ring.findIndex(t=>t.id===this.focus);at=clamp(at<0?(delta>0?0:ring.length-1):at+delta,0,ring.length-1);const t=ring[at];this.focus=t.id;
  if(!t.dock){if(t.y<this.targetScroll+TOP)this.targetScroll=clamp(t.y-TOP,0,this.maxScroll);if(t.y+t.h>this.targetScroll+BOTTOM)this.targetScroll=clamp(t.y+t.h-BOTTOM,0,this.maxScroll);}
  this.requestPaint();
 }
 key(key){if(key==='Escape'||key==='Backspace')return this.back();if(key==='Enter'||key===' ')return this.focus&&this.act(this.focus);if(['ArrowDown','ArrowRight','Tab'].includes(key))this.move(1);if(['ArrowUp','ArrowLeft'].includes(key))this.move(-1);}
 ccu(v){
  const n={k:Number(v.frontRotaryEncoderOperation),p:Number(v.frontRotaryEncoderPushButton),d:Number(v.frontRotaryEncoderDeflection)},last=this.ccuLast;this.ccuLast=n;
  if(n.p===15&&n.d===15)return;let delta=last?((n.k-last.k+32768)&65535)-32768:0;if(Math.abs(delta)>64)delta=0;
  const pressed=p=>p===1||p===2,tilt=TILT[n.d]&&(!last||TILT[last.d]!==TILT[n.d])?TILT[n.d]:null;
  if(tilt==='W')this.back();else if(tilt)this.move(tilt==='N'?-1:1);else if(delta)this.move(delta);
  if(pressed(n.p)&&(!last||!pressed(last.p))&&this.focus)this.act(this.focus);
 }
}
function installGpuInterface(ctx){return new GpuInterface(ctx);}
module.exports={GpuInterface,installGpuInterface,W,H,TOP,BOTTOM};
