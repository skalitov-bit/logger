'use strict';
const {profile, dataFromReply, setupSequence} = require('./decoder');
const {diagnostics,decodeDiagnostic}=require('./extended-channels');
const Profiles=require('./dme-profiles');
const {FuelQuality,READS:FUEL_READS}=require('./fuel-quality');
const {DiagnosticProfile}=require('./diagnostic-profile');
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
        this.selected=null;this.identity=null;this.diagnostic=null;this.fuelQuality=null;
        this.allowed=new Set(['22f190','22f101','22f150']);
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
        if(!['22f190','22f101','22f150'].includes(h)&&!this.identified)return Promise.reject(new Error('Identify ROM first'));
        if(q[0]===0x2f&&!this.mhdVerified)return Promise.reject(new Error('Verify MHD marker first'));
        if(['22f300','22f302','22f300f302'].includes(h)&&!this.configured)return Promise.reject(new Error('Configure groups first'));
        return new Promise((resolve,reject)=>{
            let done=false,timer;
            const finish=(error,result)=>{
                if(done)return;done=true;clearTimeout(timer);
                const elapsed=monotonicMs()-this.pending.started;this.pending=null;
                if(this.options.onRequest)this.options.onRequest(q[0]===0x22?h:h.slice(0,2),elapsed,error);
                const optional=(this.fuelQuality&&FUEL_READS.some(r=>h==='22'+r.did))||['22f101','22f150'].includes(h)||(this.selected&&this.selected.mode==='did'&&q[0]===0x22)||this.options.extended&&(diagnostics.some(c=>h==='22'+c.did)||h===this.batchRequest);
                // A complete, correlated refusal of one optional adjustment is not a
                // broken transport. Timeouts and malformed replies still poison it.
                const marker=this.selected&&this.selected.controls&&this.selected.controls.marker;
                const adjustment=this.options.adjustments&&((q[0]===0x23&&h!==marker)||q[0]===0x2f);
                const refused=error&&((this.selected&&this.selected.mode==='did'&&q[0]===0x22&&q.length>3&&error.nrc===0x13)||(optional&&[0x11,0x12,0x21,0x22,0x31,0x33,0x7e,0x7f].includes(error.nrc))||
                    (adjustment&&[0x11,0x12,0x21,0x22,0x31,0x33,0x7e,0x7f].includes(error.nrc)));
                if(error){
                    error.udsRequest=h;
                    // Bound display length: group definitions may contain many addresses.
                    error.message+=' [DME 0x12 / UDS '+(h.length>32?h.slice(0,32)+'...':h)+']';
                    if(!refused){this.poisoned=true;this.configured=false;}reject(error);
                }else resolve(result);
            };
            this.pending={request:q,started:monotonicMs(),finish};
            if(this.options.onPending)this.options.onPending(q[0]===0x22?h:h.slice(0,2),this.pending.started);
            timer=setTimeout(()=>finish(new Error('UDS timeout; reconnect required')),this.timeoutMs);
            this.trace({event:'request',uds:h});
            Promise.resolve().then(()=>{if(done)return;return this.signals.call(this.p,'sendTasuRequest',{
                sourceAddress:0xf2,targetAddress:0x12,serviceID:q[0],subroutineID:0,
                udsDataLength:q.length-1,udsData:q.slice(1),deadlockTime:0
            },this.timeoutMs);}).then(r=>{
                const verdict=r&&r.TasuErrorEnum;
                if(verdict!==undefined&&!['NO_ERROR','REQUEST_PENDING','0','1'].includes(String(verdict)))finish(new Error('TASU '+verdict));
            },e=>finish(e));
        });
    }
    async identify() {
        this.identified=false;this.configured=false;this.mhdVerified=false;
        this.selected=null;this.identity=null;this.diagnostic=null;this.fuelQuality=null;this.extended=[];this.extraCache={};this.extendedStatus={};this.batchRequest=null;
        this.allowed=new Set(['22f190','22f101','22f150']);
        const vinReply=await this.request(Buffer.from('22f190','hex'));
        const vinBytes=vinReply.uds.slice(3),vin=vinBytes.toString('utf8');
        if(vinBytes.length!==17||!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)||/^(.)\1{16}$/.test(vin))throw new Error('Invalid vehicle VIN response');
        let svk=null,parsed=null,index=null,identificationError=null;
        try{svk=await this.request(Buffer.from('22f101','hex'));parsed=Profiles.parseSvk(svk.uds);}
        catch(e){if(this.poisoned)throw e;identificationError=e.message;}
        let selected=Profiles.selectProfile(parsed,null);
        if(selected.mode!=='mhd'){
            try{const r=await this.request(Buffer.from('22f150','hex'));if(r.uds.length!==6)throw Error('Invalid SGBD index length');index=r.uds.slice(3).toString('hex').toUpperCase();}
            catch(e){if(this.poisoned)throw e;identificationError=(identificationError?identificationError+' / ':'')+e.message;}
            selected=Profiles.selectProfile(parsed,index);
        }
        this.selected=selected;
        if(selected.mode==='mhd'){
            const p=selected.logging;
            ['22f300','22f302','22f300f302'].concat(setupSequence(p.rom_prgid,p.calid,p).map(b=>b.toString('hex'))).forEach(h=>this.allowed.add(h));
            if(this.options.extended)diagnostics.forEach(c=>this.allowed.add('22'+c.did));
            if(this.options.adjustments&&selected.controls)[selected.controls.marker].concat(Object.values(selected.controls.reads),selected.controls.commands).forEach(h=>this.allowed.add(h));
        }else if(selected.mode==='did')selected.reads.forEach(r=>this.allowed.add('22'+r.did));
        if(this.options.extended&&(selected.mode==='mhd'||selected.sgbd==='DME8FF_R')){
            this.fuelQuality=new FuelQuality(this,monotonicMs);FUEL_READS.forEach(r=>this.allowed.add('22'+r.did));
        }
        this.identified=true;
        const swfl=parsed?parsed.swfl:[],swfk=parsed?parsed.swfk:[];
        this.identity={vin,vinSource:'DME UDS 22F190 via MGU InternalTasu',prgid:swfl.length===1?swfl[0].key:null,calid:swfk.length===1?swfk[0].key:null,
            software:parsed?parsed.entries:[],sgbdIndex:index,sgbd:selected.sgbd||null,identificationError,
            profileId:selected.id,profileTitle:selected.title,profileMode:selected.mode,profileMatched:selected.mode==='mhd',
            profilePrgid:selected.prgid||null,profileCalid:selected.calid||null,profileValidation:selected.validation,
            compatibilityWarning:selected.mode==='mhd'?null:selected.mode==='did'?'Family catalog / vehicle validation pending':'No DME profile / MGU signals only',
            svk:svk?svk.uds.toString('hex'):null};return this.identity;
    }
    async configure() {
        await this.configureCore();
        if(this.fuelQuality)await this.fuelQuality.configure();
    }
    async configureCore() {
        if(!this.identified)throw new Error('Identify ROM first');
        if(this.selected.mode!=='mhd'){
            if(this.selected.mode==='did'){this.diagnostic=new DiagnosticProfile(this,this.selected,monotonicMs);await this.diagnostic.configure();this.extendedStatus=this.diagnostic.support;}
            this.configured=true;return;
        }
        const profile=this.selected.logging;
        for(const q of setupSequence(profile.rom_prgid,profile.calid,profile)) {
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
        if(!this.identified)throw Error('Identify ROM first');
        if(!this.selected||!this.selected.controls)throw Error('MHD controls unavailable for selected profile');
        const r=await this.request(Buffer.from(this.selected.controls.marker,'hex'));
        if(r.uds.slice(1,5).toString('ascii')!=='MHD2')throw new Error('MHD marker mismatch');
        this.mhdVerified=true;return r.uds.toString('hex');
    }
    async readCycle() {
        if(!this.configured||!this.selected)throw Error('Configure groups first');
        if(this.fuelQuality)await this.fuelQuality.poll();
        const cycle=await this.readCoreCycle();
        if(this.fuelQuality){
            const now=cycle.receivedMs===undefined?cycle.f302.receivedMs:cycle.receivedMs;
            cycle.extra=Object.assign({},cycle.extra,this.fuelQuality.values(now));
            cycle.fuelQuality=this.fuelQuality.snapshot(now);cycle.fuelQualityReplies=this.fuelQuality.drain();
            cycle.extendedStatus=Object.assign({},cycle.extendedStatus,this.fuelQuality.support);
        }
        return cycle;
    }
    async readCoreCycle() {
        if(!this.configured||!this.selected)throw Error('Configure groups first');
        if(this.selected.mode==='did')return this.diagnostic.cycle();
        if(this.selected.mode==='passive'){
            await new Promise(r=>setTimeout(r,100));
            return {mode:'passive',receivedMs:monotonicMs(),requestMs:0,decoded:profile.channels.map(c=>({index:c.index,name:c.name,unit:c.unit,value:null,status:'unavailable'})),extra:{}};
        }
        const selected=this.selected.logging;
        if(this.options.combined!==false) {
            const batch=this.batchRequest;
            let r;
            try{r=await this.request(Buffer.from(batch||'22f300f302','hex'));}
            catch(e){
                if(batch&&this.poisoned)e.optionalProbeFailure=true;
                if(!batch||this.poisoned)throw e;
                this.batchRequest=null;this.extendedStatus.batch='single-DID fallback: '+e.message;
                r=await this.request(Buffer.from('22f300f302','hex'));
            }
            const included=batch&&this.batchRequest?this.extended:[];
            const firstEnd=3+selected.groups.f300.data_bytes,baseEnd=firstEnd+2+selected.groups.f302.data_bytes;
            const expected=baseEnd+included.reduce((n,c)=>n+2+c.bytes,0);
            if(r.uds.length!==expected||r.uds.slice(firstEnd,firstEnd+2).toString('hex')!=='f302')throw new Error('Invalid combined UDS response');
            let offset=baseEnd;
            for(const c of included){
                const u=Buffer.concat([Buffer.from([0x62]),r.uds.slice(offset,offset+2+c.bytes)]);
                this.extraCache[c.index]=decodeDiagnostic(c,u,r.receivedMs);offset+=2+c.bytes;
            }
            const first=Object.assign({},r,{uds:r.uds.slice(0,firstEnd)});
            const second=Object.assign({},r,{uds:Buffer.concat([Buffer.from([0x62]),r.uds.slice(firstEnd,baseEnd)])});
            dataFromReply('f300',first.uds,selected);dataFromReply('f302',second.uds,selected);
            const extraSnapshot=Object.assign({},this.extraCache);
            // On ECUs refusing multi-DID reads, one supplementary read per 500 ms;
            // keep its own receipt time. Never overlap it with the core request.
            if(!this.batchRequest&&this.extended.length&&monotonicMs()>=this.fallbackAt){
                const c=this.extended[this.fallbackIndex++%this.extended.length];
                try{const x=await this.request(Buffer.from('22'+c.did,'hex'));this.extraCache[c.index]=decodeDiagnostic(c,x.uds,x.receivedMs);}
                catch(e){if(this.poisoned){e.optionalProbeFailure=true;throw e;}delete this.extraCache[c.index];this.extendedStatus[c.did]=e.message;}
                this.fallbackAt=monotonicMs()+500;
            }
            return {f300:first,f302:second,combined:true,extra:extraSnapshot,extendedStatus:this.extendedStatus,combinedUds:r.uds.toString('hex')};
        }
        const first=await this.request(Buffer.from('22f300','hex'));
        dataFromReply('f300',first.uds,selected);
        const second=await this.request(Buffer.from('22f302','hex'));
        dataFromReply('f302',second.uds,selected);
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
