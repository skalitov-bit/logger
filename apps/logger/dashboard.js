'use strict';
const {profile}=require('./channels');
const P=require('./presentation');
const {WINDOW_MS}=require('./trace-history');
const {C,cornerFacets}=require('./visual-theme');
function fit(cv,text,x,y,size,color,width,opts){
 let n=size;while(n>16&&cv.textWidth(text,n,opts)>width)n--;
 cv.text(text,x,y,n,color,opts);
}
function boxes(width,height,count){
 const rows=count<=4?1:2,gap=8,margin=0,w=(width-margin*2-gap*3)/4,h=(height-36-margin*2-gap*(rows-1))/rows;
 return Array.from({length:Math.min(count,8)},(_,i)=>({x:margin+(i%4)*(w+gap),y:margin+Math.floor(i/4)*(h+gap),w,h}));
}
function settingsBoxes(width,height,count){return boxes(width,height,count).map(b=>({x:b.x+b.w-82,y:b.y+10,w:72,h:44}));}
// Keep gaps in reception. Never draw a line through missing data or fabricate older history.
function traceGeometry(points,now,box,start,minSpan,bounds,maxGapMs){
 const from=start===undefined?now-WINDOW_MS:start,span=Math.max(1000,now-from);
 const valid=points.filter(p=>Number.isFinite(p[1]));
 if(!valid.length)return {segments:[],min:null,max:null};
 let min=Infinity,max=-Infinity;valid.forEach(p=>{min=Math.min(min,p[1]);max=Math.max(max,p[1]);});
 const spanY=Math.max((max-min)*1.16,minSpan||0,max===min?Math.max(Math.abs(min)*0.02,0.02):0),middle=(min+max)/2,lo=bounds?bounds[0]:middle-spanY/2,hi=bounds?bounds[1]:middle+spanY/2;
 const segments=[];let current=[],last=null;
 for(const p of points){
  if(!Number.isFinite(p[1])){if(current.length)segments.push(current);current=[];last=null;continue;}
  if(last!==null&&p[0]-last>(maxGapMs||2000)){if(current.length)segments.push(current);current=[];}
  current.push([box.x+Math.max(0,Math.min(1,(p[0]-from)/span))*box.w,box.y+box.h-(p[1]-lo)/(hi-lo)*box.h]);last=p[0];
 }
 if(current.length)segments.push(current);
 // At most four extrema/endpoints per horizontal pixel, retaining short peaks.
 const reduced=segments.map(seg=>{
  const result=[];let bucket=[];
  function flush(){if(!bucket.length)return;let a=0,b=0;bucket.forEach((p,i)=>{if(p[1]<bucket[a][1])a=i;if(p[1]>bucket[b][1])b=i;});[0,a,b,bucket.length-1].filter((v,i,s)=>s.indexOf(v)===i).sort((a,b)=>a-b).forEach(i=>result.push(bucket[i]));bucket=[];}
  for(const p of seg){if(bucket.length&&Math.floor(p[0])!==Math.floor(bucket[0][0]))flush();bucket.push(p);}flush();return result;
 });
 return {segments:reduced,min,max};
}
// Readability floors, in decoded units, not operating limits or safety thresholds.
// Tiny sensor quantization must not expand into a full-height oscillation.
function minimumSpan(c){return ({hPa:100,bar:10,rpm:500,C:5,degree:5,'%':5,Nm:50,'g/s':5,ratio:0.1,index:1,bitmask:1,kW:5,mm:1})[c.unit]||0.1;}
function drawDashboard(cv,vm){
 cv.clear(C.bg);
 // One continuous ornament across the gauge area, at the same scale as menus.
 cornerFacets(cv,cv.w-24,0,cv.w*.56/140);
 const ids=vm.ids,bs=boxes(cv.w,cv.h,ids.length),now=vm.now||0,start=vm.history?vm.history.start(now):now;
 if(!ids.length){
  cv.text(vm.hasSelection?'No selected channels available':'Choose what you want to see',cv.w/2,240,44,C.text,{align:'center',font:'bold'});
  cv.text(vm.hasSelection?'Menu > Connection > Diagnostics / QR':'Menu > Choose gauges: select a preset or individual channels',cv.w/2,295,30,C.muted,{align:'center'});
 }
 for(let i=0;i<ids.length&&i<8;i++){
  const c=profile.channels[ids[i]],b=bs[i],x=b.x,y=b.y,w=b.w,h=b.h;
  cv.fillRect(x,y,w,h,'#201e2370');
  cv.strokeRoundRect(x,y,w,h,0,1,C.border);
  cv.fillRect(x,y+1,3,h-2,C.accent);
  const warning=vm.alerts&&vm.alerts.active[c.index],configured=vm.alerts&&vm.alerts.rules[c.index]&&vm.alerts.rules[c.index].enabled;
  if(warning)cv.strokeRoundRect(x+2,y+2,w-4,h-4,0,3,C.red);
  fit(cv,P.NAMES[c.index],x+18,y+34,25,warning?C.red:C.muted,w-(vm.showSet?110:56),{font:'bold'});
  if(vm.showSet){const b=settingsBoxes(cv.w,cv.h,ids.length)[i];cv.fillRect(b.x,b.y,b.w,b.h,warning?'#6a282a':configured?'#49321f':'#28232e');cv.strokeRoundRect(b.x,b.y,b.w,b.h,0,1,configured?C.accent:C.border);cv.text('SET',b.x+b.w/2,b.y+30,22,warning?C.red:configured?C.orange:C.text,{align:'center',font:'bold'});}
  const sample=vm.values&&vm.values[c.index];
  const d=P.gaugeValue(c,sample,now,vm.fresh,vm.mixtureUnit),fresh=d.fresh;
  const unitWidth=cv.textWidth(d.unit,24);
  fit(cv,d.number,x+18,y+108,70,fresh?C.text:C.muted,w-54-unitWidth,{font:'num'});
  cv.text(d.unit,x+w-18,y+104,24,C.muted,{align:'right'});
  const graph={x:x+18,y:y+126,w:w-36,h:h-171};
  for(let j=0;j<3;j++)cv.fillRect(graph.x,graph.y+j*graph.h/2,graph.w,1,C.border);
  const pts=vm.history?vm.history.series(c.index,now):[],t=traceGeometry(pts,now,graph,start,minimumSpan(c),null,c.traceGapMs);
  const color=fresh?C.accent:C.stale;
  for(const seg of t.segments){if(seg.length>1)cv.polyline(seg,2.2,color);else cv.circle(seg[0][0],seg[0][1],2.5,color);}
  if(t.min===null)cv.text('Waiting for data',x+w/2,graph.y+graph.h/2+8,22,C.muted,{align:'center'});
  const low=t.min===null?'--':P.value(c,t.min,vm.mixtureUnit).number,high=t.max===null?'--':P.value(c,t.max,vm.mixtureUnit).number;
  const rate=vm.rateLabel?vm.rateLabel(c.index):'',space=rate?cv.textWidth(rate,18)+16:0;
  fit(cv,d.ageLabel||'min '+low,x+18,y+h-15,21,C.muted,(w-space)/2-26);
  if(rate)cv.text(rate,x+w/2,y+h-15,18,C.accent,{align:'center'});
  fit(cv,'max '+high,x+(w+space)/2+8,y+h-15,21,C.muted,(w-space)/2-26);
 }
 cv.fillRect(0,cv.h-36,cv.w,36,C.bg);
 const state=vm.connection,accent=state.tone==='live'?C.accent:state.tone==='error'?C.red:C.orange;
 const by=cv.h-10;cv.circle(14,by-8,4,accent);cv.text(state.text,28,by,22,accent,{font:'bold'});
 const label=vm.recording?'REC  '+vm.elapsed:'Recording off';cv.text(label,390,by,22,vm.recording?C.red:C.muted,{font:'bold'});
 fit(cv,vm.notice||'History '+P.duration(now-start)+' / 5 min / auto scale',660,by,22,vm.notice?C.orange:C.muted,750);
 cv.text((vm.page+1)+' / '+vm.pages,cv.w-12,by,22,C.muted,{align:'right'});
 return cv;
}
module.exports={drawDashboard,boxes,settingsBoxes,traceGeometry,minimumSpan};
