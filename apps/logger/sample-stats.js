'use strict';
const pairs=[[2,5],[9,47],[13,48],[10,11]];
const round=n=>Math.round(n*100)/100;
function stamp(c,v,cycle){
 const group=cycle[c.group];
 return Number.isFinite(v.receivedMs)?v.receivedMs:group&&group.receivedMs;
}
class SampleStats{
 constructor(columns){
  this.columns=columns;this.rates={};this.bins={};this.pairs={};
  columns.forEach(c=>{this.rates[c.index]={firstMs:null,lastMs:null,count:0,hz:null,maxGapMs:null,p95Ms:null,missing:{}};this.bins[c.index]={};});
 }
 add(values,cycle){
  const fresh={},rows={};
  for(const c of this.columns){
   const id=c.index,v=values[id],rate=this.rates[id],t=v&&stamp(c,v,cycle);
   if(!v||!Number.isFinite(v.value)||!Number.isFinite(t)){
    const why=v&&v.status||'unavailable';rate.missing[why]=(rate.missing[why]||0)+1;continue;
   }
   if(rate.lastMs!==null&&t<=rate.lastMs)continue;
   if(rate.lastMs===null)rate.firstMs=t;
   else{
    const gap=t-rate.lastMs,bin=Math.ceil(gap/(gap>1000?100:1))*(gap>1000?100:1);
    const hist=this.bins[id];hist[bin]=(hist[bin]||0)+1;
    rate.maxGapMs=Math.max(rate.maxGapMs||0,round(gap));
   }
   rate.lastMs=t;rate.count++;fresh[id]=true;
   if(rate.count>1)rate.hz=round(1000*(rate.count-1)/(t-rate.firstMs));
   const row=rows[t]||(rows[t]={});row[id]=v.value;
  }
  for(const [a,b] of pairs){
   if(!(fresh[a]||fresh[b])||!this.rates[a]||!this.rates[b]||![a,b].every(id=>values[id]&&Number.isFinite(values[id].value)&&this.rates[id].lastMs!==null))continue;
   const dt=round(Math.abs(this.rates[a].lastMs-this.rates[b].lastMs));
   const p=this.pairs[a+'-'+b]||(this.pairs[a+'-'+b]={count:0,maxMs:0,totalMs:0});
   p.count++;p.maxMs=Math.max(p.maxMs,dt);p.totalMs+=dt;p.meanMs=round(p.totalMs/p.count);
  }
  return Object.keys(rows).sort((a,b)=>a-b).map(t=>Number(t).toFixed(3)+','+this.columns.map(c=>rows[t][c.index]).join(',')+'\n').join('');
 }
 finish(){
  for(const c of this.columns){
   const r=this.rates[c.index],hist=this.bins[c.index];
   let remain=Math.ceil(.95*(r.count-1));
   for(const gap of Object.keys(hist).map(Number).sort((a,b)=>a-b)){
    remain-=hist[gap];if(remain<=0){r.p95Ms=Math.min(gap,r.maxGapMs);break;}
   }
  }
  return {channelRates:this.rates,pairSkewMs:this.pairs,statistics:'Unique valid receipt times. P95 interval upper bounds in 1 ms bins through 1 s, then 100 ms bins. Missing counts are snapshot rows. Pair keys actual-target channel IDs, absolute receipt difference for fresh pairs.'};
 }
}
module.exports={SampleStats};
