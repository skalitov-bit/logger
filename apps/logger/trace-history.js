'use strict';
const WINDOW_MS=300000,CAPACITY=12002;
// Five minutes at up to 40 Hz, bounded allocation. Extra signals keep their own receipt time.
class TraceHistory {
 constructor(channels){this.channels=channels;this.times=new Float64Array(CAPACITY);this.data=new Float64Array(CAPACITY*channels);this.receipts=new Float64Array(CAPACITY*Math.max(0,channels-47));this.clear();}
 clear(){this.count=0;this.next=0;this.last=null;}
 start(now){return this.count?Math.max(now-WINDOW_MS,this.times[(this.next-this.count+CAPACITY)%CAPACITY]):now;}
 add(values,time){
  if(!Number.isFinite(time)||this.last!==null&&time<=this.last)return;
  const at=this.next;this.times[at]=time;
  for(let id=0;id<this.channels;id++){const p=values[id];this.data[at*this.channels+id]=p&&Number.isFinite(p.value)?p.value:NaN;if(id>=47)this.receipts[at*(this.channels-47)+id-47]=p&&Number.isFinite(p.receivedMs)?p.receivedMs:NaN;}
  this.next=(at+1)%CAPACITY;this.count=Math.min(CAPACITY,this.count+1);this.last=time;
 }
 series(id,now){
  const pts=[];if(id<0||id>=this.channels)return pts;
  let lastReceipt=null;
  for(let i=0;i<this.count;i++){
   const at=(this.next-this.count+i+CAPACITY)%CAPACITY,t=this.times[at];
   if(t>=now-WINDOW_MS&&t<=now){
    const v=this.data[at*this.channels+id],receipt=id>=47?this.receipts[at*(this.channels-47)+id-47]:t;
    if(Number.isFinite(v)&&Number.isFinite(receipt)){if(receipt!==lastReceipt&&receipt>=now-WINDOW_MS&&receipt<=now)pts.push([receipt,v]);lastReceipt=receipt;}
    else {pts.push([t,NaN]);lastReceipt=null;}
   }
  }
  return pts;
 }
}
module.exports={TraceHistory,WINDOW_MS,CAPACITY};
