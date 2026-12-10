'use strict';
const {profile, dataFromReply, setupSequence} = require('./decoder');
const {diagnostics,decodeDiagnostic}=require('./extended-channels');
const IFACE = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const monotonicMs = () => { const t = process.hrtime(); return t[0]*1000+t[1]/1e6; };
class MhdTransport {
    constructor(signals, options) {
        this.signals=signals; this.options=options||{}; this.timeoutMs=this.options.timeoutMs||2500;
        this.pending=null;this.available=false;this.closed=false;this.poisoned=false;
        this.identified=false;this.configured=false;
        this.mhdVerified=false;
        this.extended=[];this.extraCache={};this.extendedStatus={};this.batchRequest=null;
        this.fallbackAt=0;this.fallbackIndex=0;
        this.allowed=new Set(['22f190','22f101','22f300','22f302','22f300f302'].concat(
            setupSequence(profile.rom_prgid,profile.calid).map(b=>b.toString('hex'))));
        if(this.options.extended)diagnostics.forEach(c=>this.allowed.add('22'+c.did));
        if(this.options.adjustments){
            ['2324807ff7500010','2324b00060fd0001','2324b00060fb0001','2324b00060e50001','2324b00060f30001',
             '2f0100','2f0101','2f0102','2f0103','2f0200','2f0201','2f0202','2f0300','2f0301'].forEach(h=>this.allowed.add(h));
        }
    }
    trace(event) { if(this.options.trace)this.options.trace(Object.assign({ms:monotonicMs()},event)); }
    async init() {
        this.p=await this.signals.proxy(IFACE,'SystemFunctionsInternalTasuInst1');
        await this.signals.on(this.p,'sendTasuResponse',v=>this.receive(v));
        await this.signals.onAvailable(this.p,a=>{
            this.available=a;
            if(!a&&this.pending)this.pending.finish(new Error('TASU unavailable'));
        });
        const until=monotonicMs()+5000;
        while(!this.available&&!this.closed&&monotonicMs()<until)await new Promise(r=>setTimeout(r,25));
        if(!this.available)throw new Error('TASU provider not available');
    }
    receive(v) {
        const p=this.pending;if(!p)return;
        if(v.errorCode!==undefined&&v.errorCode!==0&&v.errorCode!=='NO_ERROR') {
            p.finish(new Error('TASU '+String(v.errorCode)));return;
        }
        const raw=v.udsResponse, b=Buffer.from(raw&&raw.data?raw.data:raw||[]);
        this.trace({event:'response',wrapper:b.toString('hex')});
        if(b.length<11||b[0]!==0xf0||b[1]!==0xf2||b[2]!==0x71||b[6]!==0x12)return;
        if(b.readUInt16BE(7)!==b.length-9)return;
        const u=b.slice(9);
        if(u[0]===0x7f&&u[1]===p.request[0]) {
            if(u.length!==3){p.finish(new Error('Invalid negative response'));return;}
            if(u[2]===0x78)return;
            const error=new Error('UDS NRC '+u[2].toString(16));error.nrc=u[2];
            p.finish(error);return;
        }
        const echo=p.request[0]===0x23?1:p.request[0]===0x2c?4:3;
        if(u[0]!==p.request[0]+0x40||!u.slice(1,echo).equals(p.request.slice(1,echo)))return;
        if(p.request[0]===0x23&&u.length!==1+p.request.readUInt16BE(6)){p.finish(new Error('Invalid memory read length'));return;}
        if(p.request[0]===0x2f&&u.length!==p.request.length){p.finish(new Error('Invalid adjustment echo'));return;}
        p.finish(null,{uds:u,receivedMs:monotonicMs(),requestMs:monotonicMs()-p.started});
    }
    request(bytes) {
        const q=Buffer.from(bytes), h=q.toString('hex');
        if(!this.allowed.has(h))return Promise.reject(new Error('Request outside logging allowlist'));
        if(this.pending)return Promise.reject(new Error('Concurrent request refused'));
        if(this.closed||this.poisoned||!this.available)return Promise.reject(new Error('Transport not ready; reconnect required'));
        if(!['22f190','22f101'].includes(h)&&!this.identified)return Promise.reject(new Error('Identify ROM first'));
        if(q[0]===0x2f&&!this.mhdVerified)return Promise.reject(new Error('Verify MHD marker first'));
        if(['22f300','22f302','22f300f302'].includes(h)&&!this.configured)return Promise.reject(new Error('Configure groups first'));
        return new Promise((resolve,reject)=>{
            let done=false,timer;
            const finish=(error,result)=>{
                if(done)return;done=true;clearTimeout(timer);this.pending=null;
                const optional=this.options.extended&&(diagnostics.some(c=>h==='22'+c.did)||h===this.batchRequest);
                // A complete, correlated refusal of one optional adjustment is not a
                // broken transport. Timeouts and malformed replies still poison it.
                const adjustment=this.options.adjustments&&((q[0]===0x23&&h!=='2324807ff7500010')||q[0]===0x2f);
                const refused=error&&((optional&&[0x11,0x12,0x22,0x31].includes(error.nrc))||
                    (adjustment&&[0x11,0x12,0x21,0x22,0x31,0x33,0x7e,0x7f].includes(error.nrc)));
                if(error){if(!refused){this.poisoned=true;this.configured=false;}reject(error);}else resolve(result);
            };
            this.pending={request:q,started:monotonicMs(),finish};
            timer=setTimeout(()=>finish(new Error('UDS timeout; reconnect required')),this.timeoutMs);
            this.trace({event:'request',uds:h});
            this.signals.call(this.p,'sendTasuRequest',{
                sourceAddress:0xf2,targetAddress:0x12,serviceID:q[0],subroutineID:0,
                udsDataLength:q.length-1,udsData:q.slice(1),deadlockTime:0
            },this.timeoutMs).then(r=>{
                const verdict=r&&r.TasuErrorEnum;
                if(verdict!==undefined&&!['NO_ERROR','REQUEST_PENDING','0','1'].includes(String(verdict)))finish(new Error('TASU '+verdict));
            },e=>finish(e));
        });
    }
    async identify() {
        this.identified=false;this.configured=false;this.mhdVerified=false;
        const vinReply=await this.request(Buffer.from('22f190','hex'));
        const vinBytes=vinReply.uds.slice(3),vin=vinBytes.toString('utf8');
        if(vinBytes.length!==17||!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)||/^(.)\1{16}$/.test(vin))throw new Error('Invalid vehicle VIN response');
        const svk=await this.request(Buffer.from('22f101','hex'));
        const profileMatched=svk.uds.indexOf(Buffer.from('08'+profile.rom_prgid,'hex'))>=0&&
           svk.uds.indexOf(Buffer.from('0d'+profile.calid,'hex'))>=0;
        this.identified=true;
        return {vin,vinSource:'DME UDS 22F190 via MGU InternalTasu',
            prgid:profileMatched?profile.rom_prgid:null,calid:profileMatched?profile.calid:null,
            profilePrgid:profile.rom_prgid,profileCalid:profile.calid,profileMatched,
            compatibilityWarning:profileMatched?null:'Unverified DME software / test profile',
            svk:svk.uds.toString('hex')};
    }
    async configure() {
        if(!this.identified)throw new Error('Identify ROM first');
        for(const q of setupSequence(profile.rom_prgid,profile.calid)) {
            const r=await this.request(q);
            if(r.uds.length!==4)throw new Error('Unexpected dynamic DID acknowledgement');
        }
        this.configured=true;
        if(this.options.extended){
            // Learn support and exact lengths before adding identifiers to the fast request.
            for(const c of diagnostics){
                try{
                    const r=await this.request(Buffer.from('22'+c.did,'hex'));
                    this.extraCache[c.index]=decodeDiagnostic(c,r.uds,r.receivedMs);
                    this.extended.push(c);this.extendedStatus[c.did]='supported';
                }catch(e){if(this.poisoned){e.optionalProbeFailure=true;throw e;}this.extendedStatus[c.did]='unavailable: '+e.message;}
            }
            if(this.extended.length){this.batchRequest='22f300f302'+this.extended.map(c=>c.did).join('');this.allowed.add(this.batchRequest);}
        }
    }
    async verifyMhd(){
        this.mhdVerified=false;
        const r=await this.request(Buffer.from('2324807ff7500010','hex'));
        if(r.uds.slice(1,5).toString('ascii')!=='MHD2')throw new Error('MHD marker mismatch');
        this.mhdVerified=true;return r.uds.toString('hex');
    }
    async readCycle() {
        if(this.options.combined!==false) {
            const batch=this.batchRequest;
            let r;
            try{r=await this.request(Buffer.from(batch||'22f300f302','hex'));}
            catch(e){
                if(!batch||this.poisoned)throw e;
                this.batchRequest=null;this.extendedStatus.batch='single-DID fallback: '+e.message;
                r=await this.request(Buffer.from('22f300f302','hex'));
            }
            const included=batch&&this.batchRequest?this.extended:[];
            const expected=96+included.reduce((n,c)=>n+2+c.bytes,0);
            if(r.uds.length!==expected||r.uds.slice(52,54).toString('hex')!=='f302')throw new Error('Invalid combined UDS response');
            let offset=96;
            for(const c of included){
                const u=Buffer.concat([Buffer.from([0x62]),r.uds.slice(offset,offset+2+c.bytes)]);
                this.extraCache[c.index]=decodeDiagnostic(c,u,r.receivedMs);offset+=2+c.bytes;
            }
            const first=Object.assign({},r,{uds:r.uds.slice(0,52)});
            const second=Object.assign({},r,{uds:Buffer.concat([Buffer.from([0x62]),r.uds.slice(52,96)])});
            dataFromReply('f300',first.uds);dataFromReply('f302',second.uds);
            const extraSnapshot=Object.assign({},this.extraCache);
            // On ECUs refusing multi-DID reads, one supplementary read per 500 ms;
            // keep its own receipt time. Never overlap it with the core request.
            if(!this.batchRequest&&this.extended.length&&monotonicMs()>=this.fallbackAt){
                const c=this.extended[this.fallbackIndex++%this.extended.length];
                try{const x=await this.request(Buffer.from('22'+c.did,'hex'));this.extraCache[c.index]=decodeDiagnostic(c,x.uds,x.receivedMs);}
                catch(e){if(this.poisoned)throw e;delete this.extraCache[c.index];this.extendedStatus[c.did]=e.message;}
                this.fallbackAt=monotonicMs()+500;
            }
            return {f300:first,f302:second,combined:true,extra:extraSnapshot,extendedStatus:this.extendedStatus,combinedUds:r.uds.toString('hex')};
        }
        const first=await this.request(Buffer.from('22f300','hex'));
        dataFromReply('f300',first.uds);
        const second=await this.request(Buffer.from('22f302','hex'));
        dataFromReply('f302',second.uds);
        return {f300:first,f302:second};
    }
    close() {
        this.closed=true;this.configured=false;this.mhdVerified=false;
        if(this.pending)this.pending.finish(new Error('Cancelled'));
        if(this.p&&this.p.shutdown)return this.p.shutdown();
        return Promise.resolve();
    }
}
module.exports={MhdTransport,monotonicMs};
