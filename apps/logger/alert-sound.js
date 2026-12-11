'use strict';
// Interface and enum names verified against the enrolled MGU service catalog.
// Repeated SINGLE requests expire naturally; never latch an INTERMITTENT gong.
const IFACE='de.bmw.infotainment.gp.gongplayer.IGPCommand';
class AlertSound {
 constructor(signals,options){this.signals=signals;this.options=options||{};this.now=this.options.now||Date.now;this.proxy=null;this.pending=null;this.available=false;this.wanted=false;this.closed=false;this.handle=0;this.identifier=76;this.next=0;this.sentAt=null;this.status='Sound not tested on MGU';this.retryAt=0;}
 async init(){
  if(this.proxy)return;if(this.pending)return this.pending;
  this.pending=(async()=>{
   const p=await this.signals.proxy(IFACE,'1');
   if(this.closed){if(p.shutdown)await p.shutdown();return;}
   this.proxy=p;
   await this.signals.onAvailable(p,on=>{this.available=on;if(!on)this.status='MGU sound service unavailable';});
   await this.signals.on(p,'gongStatusChangeAndConfirmation',v=>{
    if(!this.wanted||v.identifier!==this.identifier||v.gongHandle!==this.handle)return;
    if(v.gongStatus==='PLAYING'||v.gongStatus===2){this.status='MGU reports playing';this.playing=true;}
    else if(v.gongStatus==='ERROR'||v.gongStatus===3){this.status='MGU rejected sound';this.retryAt=this.now()+10000;this.stop();}
    else if(['NOT_PLAYING','INTERRUPTED',0,1].includes(v.gongStatus)){this.outstanding=false;this.playing=false;}
   });
   await this.signals.on(p,'reportGongAvailability',v=>{if(v.gongType==='SAMPLE_GONG'||v.gongType===16){this.gongUnavailable=!(v.gongAvailability==='AVAILABLE'||v.gongAvailability===0);if(this.gongUnavailable)this.status='Warning sound unavailable';}});
  })().catch(e=>{this.status='Sound unavailable: '+e.message;this.retryAt=this.now()+10000;const p=this.proxy;this.proxy=null;this.available=false;if(p&&p.shutdown)Promise.resolve(p.shutdown()).catch(()=>{});}).then(()=>{this.pending=null;});
  return this.pending;
 }
 update(wanted){
  this.wanted=!!wanted&&!this.closed;
  if(!this.wanted){if(this.outstanding)this.stop();return;}
  if(this.outstanding){
   if(this.now()-this.sentAt>(this.playing?8000:2500)){this.status='Sound completion not confirmed by MGU';this.retryAt=this.now()+10000;this.stop();}
   return;
  }
  if(this.busy||this.now()<this.retryAt||this.now()<this.next)return;
  this.busy=true;
  this.tick().catch(e=>{this.status='Sound unavailable: '+e.message;this.retryAt=this.now()+10000;}).then(()=>{this.busy=false;});
 }
 async tick(){
  await this.init();if(!this.wanted||this.closed||!this.proxy||!this.available||this.gongUnavailable)return;
  this.handle=this.handle%254+1;this.sentAt=this.now();this.outstanding=true;this.playing=false;this.next=this.now()+1500;this.status='Sound requested / awaiting MGU';
  await this.signals.call(this.proxy,'requestGong',{location:0,identifier:this.identifier,handle:this.handle,duration:'SINGLE',type:'SAMPLE_GONG',distance:0,angle:0},800);
  if(!this.wanted||this.closed)await this.stop();
 }
 stop(){
  const p=this.proxy;this.sentAt=null;this.outstanding=false;this.playing=false;
  if(!p)return Promise.resolve();
  return Promise.resolve(this.signals.call(p,'stopGong',{identifier:this.identifier,handle:this.handle},800)).catch(()=>{});
 }
 async close(){this.closed=true;this.wanted=false;await this.stop();if(this.pending)await this.pending;const p=this.proxy;this.proxy=null;if(p&&p.shutdown)await p.shutdown();}
}
module.exports={AlertSound,IFACE};
