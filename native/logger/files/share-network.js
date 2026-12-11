'use strict';
const os=require('os'),fs=require('fs');
function read(file){try{return fs.readFileSync(file,'utf8');}catch(e){return '';}}
// Select only Wi-Fi interfaces, never ENET/diagnostic Ethernet or cellular.
function candidates(interfaces,routes,wireless){
 interfaces=interfaces||os.networkInterfaces();
 if(routes===undefined)routes=read('/proc/net/route');
 if(wireless===undefined)wireless=read('/proc/net/wireless');
 const defaults={};
 routes.split('\n').forEach(line=>{const p=line.trim().split(/\s+/);if(p[1]==='00000000'&&(parseInt(p[3],16)&1))defaults[p[0]]=Number(p[6])||0;});
 const result=[];
 Object.keys(interfaces).forEach(name=>{
  if(!/^[a-zA-Z0-9_.-]{1,15}$/.test(name))return;
  if(name!=='wlan_bridge'&&!/^wlan\d+$/.test(name)&&!wireless.split('\n').some(l=>l.trim().split(':')[0]===name))return;
  (interfaces[name]||[]).forEach(a=>{
   if(a.internal||(a.family!=='IPv4'&&a.family!==4)||!/^(\d{1,3}\.){3}\d{1,3}$/.test(a.address))return;
   const bytes=a.address.split('.').map(Number);
   if(bytes.some(n=>n>255)||bytes[0]===0||bytes[0]===127||bytes[0]>=224||(bytes[0]===169&&bytes[1]===254))return;
   result.push({iface:name,address:a.address,mode:name==='wlan_bridge'?'car':'phone',rank:name==='wlan_bridge'?2:(defaults[name]!==undefined?0:1),metric:defaults[name]||0});
  });
 });
 return result.sort((a,b)=>a.rank-b.rank||a.metric-b.metric||a.iface.localeCompare(b.iface)||a.address.localeCompare(b.address));
}
function selected(){return candidates()[0]||null;}
module.exports={candidates,selected};
