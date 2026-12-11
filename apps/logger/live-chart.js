'use strict';
const {profile}=require('./channels'),P=require('./presentation'),{C}=require('./visual-theme');
const {traceGeometry,minimumSpan}=require('./dashboard');
const COLORS=['#ff971a','#54dcff','#ed7bff','#e4de56','#b990ee','#ff655c','#98cfc3','#f4acb5','#9aace6','#d2ba92','#70ed71','#ffffff'];
// Display domains, not targets or operating/safety limits. Shared source units share a scale.
const DOMAINS={RON:[91,98],rpm:[0,8000],hPa:[-500,3000],bar:[0,400],C:[0,150],lambda:[0.6,1.4],degree:[-15,45],'%':[-25,100],Nm:[-100,800],'g/s':[0,500],kW:[-100,250]};
function color(id){return id===15?'#70ed71':COLORS[id%COLORS.length];}
function shorten(cv,s,width,size){while(s.length>3&&cv.textWidth(s,size)>width)s=s.slice(0,-2);return s;}
function chartData(vm){
 const now=vm.now||0,windowMs=vm.windowMs||60000,from=now-windowMs;
 const groups={},lines=vm.ids.slice(0,12).map(id=>{
  const c=profile.channels[id],key=c.unit,points=(vm.history?vm.history.series(id,now):[]).filter(p=>p[0]>=from&&p[0]<=now);
  const g=groups[key]||(groups[key]={min:Infinity,max:-Infinity,c});
  points.forEach(p=>{if(Number.isFinite(p[1])){g.min=Math.min(g.min,p[1]);g.max=Math.max(g.max,p[1]);}});
  return {id,c,key,points};
 });
 Object.keys(groups).forEach(key=>{
  const g=groups[key],base=DOMAINS[key];
  let lo=base?base[0]:Number.isFinite(g.min)?g.min:0,hi=base?base[1]:Number.isFinite(g.max)?g.max:1;
  if(Number.isFinite(g.min)){lo=Math.min(lo,g.min);hi=Math.max(hi,g.max);}
  const span=Math.max(hi-lo,minimumSpan(g.c)),step=Math.pow(10,Math.floor(Math.log10(span)))/2;
  if(hi-lo<span){const mid=(hi+lo)/2;lo=mid-span/2;hi=mid+span/2;}
  g.bounds=[Math.floor(lo/step)*step,Math.ceil(hi/step)*step];
 });
 // A channel keeps its colour across pages; resolve collisions within this page.
 const used=new Set();lines.filter(l=>l.id===15).concat(lines.filter(l=>l.id!==15)).forEach(l=>{let ink=color(l.id);if(used.has(ink))ink=COLORS.find(c=>!used.has(c))||ink;l.color=ink;used.add(ink);l.bounds=groups[l.key].bounds;});
 return {now,from,windowMs,lines};
}
function drawLiveChart(cv,vm){
 cv.clear(C.bg);const data=chartData(vm),count=data.lines.length,rows=Math.ceil(count/6);
 cv.text('Live chart',20,32,28,C.text,{font:'bold'});
 cv.text('Shared time / scales shown per unit / '+data.windowMs/1000+' s',cv.w-20,31,22,C.muted,{align:'right'});
 const legendW=(cv.w-40)/6;
 data.lines.forEach((l,i)=>{
  const x=20+(i%6)*legendW,y=52+Math.floor(i/6)*78,p=vm.values&&vm.values[l.id];
  const fresh=vm.fresh&&p&&Number.isFinite(p.value)&&(l.id<47||Number.isFinite(p.receivedMs)&&data.now-p.receivedMs<=l.c.maxAgeMs);
  const v=P.value(l.c,fresh?p.value:NaN,vm.mixtureUnit),low=P.value(l.c,l.bounds[0],vm.mixtureUnit),high=P.value(l.c,l.bounds[1],vm.mixtureUnit);
  cv.fillRect(x,y+5,16,3,l.color);
  cv.text(shorten(cv,P.NAMES[l.id],legendW-40,20),x+25,y+15,20,l.color,{font:'bold'});
  cv.text(v.number+' '+v.unit,x+25,y+42,24,fresh?C.text:C.muted,{font:'bold'});
  cv.text(low.number+' .. '+high.number+' '+(high.unit||l.c.unit),x+25,y+64,17,C.muted);
 });
 const graph={x:76,y:68+rows*78,w:cv.w-175,h:cv.h-160-rows*78};
 cv.fillRect(graph.x,graph.y,graph.w,graph.h,'#100e14');
 for(let i=0;i<=4;i++){
  const y=graph.y+graph.h*(1-i/4);cv.fillRect(graph.x,y,graph.w,1,C.border);
  cv.text(i*25+'%',graph.x-12,y+7,20,C.muted,{align:'right'});
 }
 cv.text('Scale',12,graph.y-12,18,C.muted);
 for(let i=0;i<=6;i++){
  const x=graph.x+graph.w*i/6;cv.fillRect(x,graph.y,1,graph.h,C.border);
  cv.text(i===6?'now':String(Math.round((i/6-1)*data.windowMs/1000))+'s',x,graph.y+graph.h+30,20,C.muted,{align:'center'});
 }
 const rpm=data.lines.find(l=>l.id===15);
 if(rpm){cv.text('rpm',graph.x+graph.w+18,graph.y-12,18,rpm.color);for(let i=0;i<=4;i++)cv.text(String(Math.round(rpm.bounds[0]+(rpm.bounds[1]-rpm.bounds[0])*i/4)),graph.x+graph.w+18,graph.y+graph.h*(1-i/4)+7,20,rpm.color);}
 let points=0;
 data.lines.forEach(l=>{
  const t=traceGeometry(l.points,data.now,graph,data.from,minimumSpan(l.c),l.bounds,l.c.traceGapMs);
  t.segments.forEach(seg=>{points+=seg.length;if(seg.length>1)cv.polyline(seg,l.id===15?2.8:2.2,l.color);else cv.circle(seg[0][0],seg[0][1],2.5,l.color);});
 });
 if(!points)cv.text(count?'Waiting for selected channels':'Menu > Choose gauges: select channels',cv.w/2,graph.y+graph.h/2,32,C.muted,{align:'center'});
 const y=cv.h-12,state=vm.connection;
 cv.circle(18,y-8,4,state.tone==='error'?C.red:C.accent);cv.text(state.text,32,y,22,C.orange,{font:'bold'});
 cv.text(vm.recording?'REC  '+vm.elapsed:'Recording off',340,y,22,vm.recording?C.red:C.muted,{font:'bold'});
 cv.text(vm.notice||'Y = position in each range above; gaps = missing data',620,y,20,C.muted);
 cv.text((vm.page+1)+' / '+vm.pages,cv.w-14,y,22,C.muted,{align:'right'});
 return cv;
}
module.exports={drawLiveChart,chartData,DOMAINS};
