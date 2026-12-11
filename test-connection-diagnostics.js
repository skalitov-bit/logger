'use strict';
const assert=require('assert');
const {MhdTransport}=require('./apps/logger/mhd-transport');
const {LiveController}=require('./apps/logger/live-controller');
const P=require('./apps/logger/presentation');
function transport(){
 let receive;
 const signals={proxy:async()=>({shutdown:async()=>{}}),on:async(p,n,fn)=>{receive=fn;},onAvailable:async(p,fn)=>fn(true),call:async()=>({TasuErrorEnum:'REQUEST_PENDING'})};
 return {signals,d:new MhdTransport(signals,{timeoutMs:15}),nrc:()=>receive({errorCode:'NO_ERROR',udsResponse:Buffer.from('f0f271010f0b1200037f2231','hex')})};
}
function controller(d,onError){return new LiveController({recorder:{active:false,stop(){}},createTransport:()=>d,onError});}
(async()=>{
 const timeout=transport();await timeout.d.init();
 await assert.rejects(timeout.d.request(Buffer.from('22f190','hex')),e=>e.udsRequest==='22f190'&&/timeout.*DME 0x12.*22f190/.test(e.message));
 assert(timeout.d.poisoned);await timeout.d.close();
 const refused=transport();await refused.d.init();
 refused.signals.call=async()=>{refused.nrc();return {};};
 await assert.rejects(refused.d.request(Buffer.from('22f101','hex')),e=>e.nrc===0x31&&e.udsRequest==='22f101'&&/NRC 31.*22f101/.test(e.message));
 assert(!refused.d.poisoned,'Correlated optional refusal remains nonfatal');await refused.d.close();
 const identity={profileId:'synthetic',profileMode:'did',profileTitle:'Synthetic diagnostic profile'};
 let closes=0;
 const d={init:async()=>{},identify:async()=>identity,configure:async()=>{throw Error('UDS NRC 31 [DME 0x12 / UDS 2c03f300]');},close:async()=>{closes++;}};
 const ctl=controller(d);await assert.rejects(ctl.connect(),/NRC 31/);
 assert.strictEqual(ctl.identity,identity,'Keep detected profile when configuration fails');
 assert(/Configure logger.*NRC 31.*2c03f300/.test(P.connection(ctl).detail));
 assert(!ctl.running);assert.strictEqual(closes,1);
 let failRead;const errors=[];
 d.configure=async()=>{};d.readCycle=()=>new Promise((resolve,reject)=>{failRead=reject;});
 const live=controller(d,s=>{errors.push(s);throw Error('Diagnostic sink failed');});
 await live.connect();failRead(Error('UDS timeout [DME 0x12 / UDS 225776]'));await live.loop;
 assert(!live.running);assert.strictEqual(live.latest,null);assert.strictEqual(errors.length,1);
 assert(/Live polling.*225776/.test(P.connection(live).detail));
 // Manual disconnect is not reported as a transport failure.
 const manual=controller(d,s=>errors.push(s));await manual.connect();await manual.disconnect();failRead(Error('Cancelled'));await manual.loop;
 assert.strictEqual(errors.length,1);
 console.log('PASS: request context, NRC preservation, timeout poisoning, profile after setup failure, live failure callback and manual cancellation');
})().catch(e=>{console.error(e);process.exit(1);});
