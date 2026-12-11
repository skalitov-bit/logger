'use strict';
const fs=require('fs');
const {profile}=require('./channels');
function scale(c,unit){return c.unit==='hPa'?0.001:c.unit==='lambda'&&unit==='afr'?14.7:1;}
function step(c,unit){return c.unit==='lambda'?(unit==='afr'?0.1:0.01):c.unit==='hPa'?0.1:['rpm','Nm'].includes(c.unit)?100:['bar','RON','h'].includes(c.unit)?0.1:1;}
function validRule(r){return r&&typeof r.enabled==='boolean'&&['above','below'].includes(r.direction)&&Number.isFinite(r.threshold)&&Math.abs(r.threshold)<=1e9&&Number.isFinite(r.hysteresis)&&r.hysteresis>=0&&r.hysteresis<=1e9;}
function freshSample(c,s,now,lastReceived){
 const t=s&&Number.isFinite(s.receivedMs)?s.receivedMs:c.index<47?lastReceived:null;
 return !!s&&Number.isFinite(s.value)&&Number.isFinite(t)&&now>=t&&now-t<=(c.maxAgeMs||2000)&&(!s.status||s.status==='valid');
}
class GaugeAlerts {
 constructor(file){this.file=file;this.rules={};this.active={};this.muted={};try{const v=JSON.parse(fs.readFileSync(file,'utf8'));if(v.schema===1)Object.keys(v.rules||{}).forEach(id=>{if(Number.isInteger(Number(id))&&String(Number(id))===id&&profile.channels[id]&&validRule(v.rules[id]))this.rules[id]=v.rules[id];});}catch(e){}}
 get(id){return this.rules[id]||null;}
 save(id,rule){if(!profile.channels[id]||!validRule(rule))throw Error('Invalid warning threshold');const rules=Object.assign({},this.rules,{[id]:Object.assign({},rule)});fs.writeFileSync(this.file+'.tmp',JSON.stringify({schema:1,rules}));fs.renameSync(this.file+'.tmp',this.file);this.rules=rules;delete this.active[id];delete this.muted[id];}
 update(values,selected,now,lastReceived,connected){
  const active={};
  Object.keys(this.rules).forEach(key=>{
   const id=Number(key),r=this.rules[id],c=profile.channels[id],s=values&&values[id];
   if(!r.enabled||!selected.includes(id)){delete this.muted[id];return;}
   // A missing/stale sample never represents a return to the normal range.
   if(!connected||!freshSample(c,s,now,lastReceived))return;
   const held=this.active[id]||this.muted[id];
   const trip=r.direction==='above'?s.value>=r.threshold:s.value<=r.threshold;
   const hold=r.direction==='above'?s.value>r.threshold-r.hysteresis:s.value<r.threshold+r.hysteresis;
   if(trip||(held&&hold))active[id]=true;else delete this.muted[id];
  });
  this.active=active;return Object.keys(active).map(Number);
 }
 silence(id){Object.keys(this.active).filter(key=>id===undefined||Number(key)===id).forEach(key=>{this.muted[key]=true;});}
 audible(){return Object.keys(this.active).some(id=>!this.muted[id]);}
 reset(){this.active={};this.muted={};}
}
module.exports={GaugeAlerts,scale,step,freshSample};
