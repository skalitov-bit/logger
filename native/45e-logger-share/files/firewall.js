'use strict';
// Fixed-purpose firewall lease for the logger's read-only Wi-Fi download server.
// No paths, ports, addresses or shell commands are accepted from an app.
const cp=require('child_process');
const TAG='45e-logger-share',IFACE='wlan_bridge',PORT=8768;
function nft(args){return new Promise((resolve,reject)=>{
 cp.execFile('nft',args,{timeout:5000,maxBuffer:1024*1024},(e,out,err)=>{
  if(e){e.absent=/No such file or directory/.test(String(err));reject(e);}else resolve(out);
 });
});}
function handles(text){return text.split('\n').filter(l=>l.includes('comment "'+TAG+'"')).map(l=>/# handle (\d+)\s*$/.exec(l)).filter(Boolean).map(m=>m[1]);}
class Firewall {
 constructor(run){this.run=run||nft;this.queue=Promise.resolve();}
 update(open){
  const task=this.queue.catch(()=>{}).then(async()=>{
   let rules;try{rules=await this.run(['-a','list','chain','ip','filter','input']);}catch(e){if(e.absent)return;throw e;}
   const own=handles(rules),lines=rules.split('\n').filter(l=>/# handle \d+\s*$/.test(l)&&!/^\s*(chain|table)\b/.test(l));
   if(open&&own.length===1&&lines[0]&&lines[0].includes('comment "'+TAG+'"'))return;
   for(const h of own)await this.run(['delete','rule','ip','filter','input','handle',h]);
   if(open)await this.run(['insert','rule','ip','filter','input','iifname','"'+IFACE+'"','tcp','dport',String(PORT),'accept','comment','"'+TAG+'"']);
  });this.queue=task;return task;
 }
}
if(require.main===module)new Firewall().update(false).then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1);});
module.exports={Firewall,handles,TAG,IFACE,PORT};
