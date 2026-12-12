'use strict';
const {Health,reason}=require('./health');
const {decodeCycle}=require('./decoder');
const {monotonicMs}=require('./mhd-transport');
const {TraceHistory}=require('./trace-history');
const {profile:channels}=require('./channels');
class LiveController {
    constructor(options){
        this.options=options;this.rec=options.recorder;this.now=options.now||monotonicMs;
        this.sleep=options.sleep||(ms=>new Promise(r=>setTimeout(r,ms)));
        this.state='Stopped';this.epoch=0;this.running=false;this.latest=null;this.lastReceived=null;
        this.transport=null;this.connecting=null;this.loop=null;this.recordDeadline=null;
        this.count=0;this.recordError='';this.identity=null;this.recordEpoch=0;
        this.job=null;this.fuelQuality=null;
        this.history=new TraceHistory(channels.channels.length);
        this.minimumCycleMs=options.minimumCycleMs||25;this.timings=[];
        this.health=new Health(options.healthFile,this.now);this.failures=0;this.retryAt=null;this.noBatch=false;this.noExtras=false;this.skipDids=[];
    }
    cancelRetry(){clearTimeout(this.retryTimer);this.retryAt=null;}
    retry(token,e,phase){
        if(token!==this.epoch)return;
        this.health.event(phase,{reason:reason(e)});
        if(!this.options.autoReconnect)return;
        if(e.batchFailure)this.noBatch=true;
        // Never reuse a timed-out transport. Isolate a failing optional DID only
        // after a fresh identification, and cap exclusions for a sleeping DME.
        if(e.timedOutDid&&this.skipDids.length<2&&!this.skipDids.includes(e.timedOutDid)){
            this.skipDids.push(e.timedOutDid);this.health.event('isolate timed-out DID',{request:'22'+e.timedOutDid});
        }
        if(e.optionalProbeFailure)this.noExtras=true;
        const delay=Math.min(30000,(this.options.retryMs||2000)*Math.pow(2,Math.min(4,this.failures++)));
        this.retryAt=this.now()+delay;this.health.event('retry',{delayMs:delay});
        this.retryTimer=setTimeout(()=>{
            if(token===this.epoch)this.connect().catch(()=>{});
        },delay);
        if(this.retryTimer.unref)this.retryTimer.unref();
    }
    async connect(){
        if(this.connecting)return this.connecting;
        if(this.running)return this.identity;
        this.cancelRetry();this.health.begin();
        const token=++this.epoch;
        this.extensionWarning=null;this.identity=null;this.fuelQuality=null;this.diagnosticScanMs=null;
        const task=(async()=>{
            if(this.transport)await this.transport.close();
            if(token!==this.epoch)throw new Error('Cancelled');
            let d=this.options.createTransport({batch:!this.noBatch,extended:!this.noExtras,skipDids:this.skipDids.slice()});this.transport=d;this.state='Checking VIN / ROM';
            let phase='MGU transport';
            try{
                await d.init();if(token!==this.epoch)throw new Error('Cancelled');
                phase='DME identification';
                let identity=await d.identify();if(token!==this.epoch)throw new Error('Cancelled');
                this.identity=identity;phase='Configure logger';
                this.health.event('identified',{mode:identity.profileMode,swfl:identity.prgid,swfk:identity.calid});
                if(this.noExtras)this.extensionWarning='Optional reads disabled after timeout';
                try{await d.configure();}
                catch(e){
                    if(!e.optionalProbeFailure||token!==this.epoch)throw e;
                    // A timed-out diagnostic cannot be reused. Fresh base-only
                    // transport keeps unsupported extra probes from blocking the proven logger.
                    this.health.event('optional probe',{reason:reason(e)});this.extensionWarning=e.message;await d.close();
                    if(token!==this.epoch)throw new Error('Cancelled');
                    d=this.options.createTransport({extended:false,batch:!this.noBatch,skipDids:this.skipDids.slice()});this.transport=d;
                    phase='MGU transport (base only)';
                    await d.init();if(token!==this.epoch)throw new Error('Cancelled');
                    phase='DME identification (base only)';
                    identity=await d.identify();if(token!==this.epoch)throw new Error('Cancelled');
                    this.identity=identity;phase='Configure logger (base only)';
                    await d.configure();
                }
                if(token!==this.epoch)throw new Error('Cancelled');
                phase='MGU signals';
                if(this.options.extendedSource)await this.options.extendedSource.start();
                if(token!==this.epoch)throw new Error('Cancelled');
                identity.channelSupport=Object.assign({},d.extendedStatus||{});
                if(this.options.onProfile)this.options.onProfile(identity);
                this.identity=identity;this.running=true;this.state='Live';this.count=0;this.started=this.now();
                this.latest=null;this.lastReceived=null;this.recordError='';this.history.clear();this.timings=[];
                this.health.event('configured');this.loop=this.poll(d,token);return identity;
            }catch(e){if(token===this.epoch){this.state='Error: '+phase+' / '+e.message;this.latest=null;}try{await d.close();if(this.options.extendedSource)await this.options.extendedSource.stop();}
                finally{if(this.transport===d)this.transport=null;this.retry(token,e,phase);}throw e;}
        })();
        this.connecting=task;
        try{return await task;}finally{if(this.connecting===task)this.connecting=null;}
    }
    async poll(d,token){
        try{
            while(this.running&&token===this.epoch){
                if(this.job){
                    const job=this.job;
                    try{job.resolve(await job.fn(d));}catch(e){job.reject(e);}
                    finally{if(this.job===job)this.job=null;}
                    if(!this.running||token!==this.epoch)break;
                }
                const start=this.now();const cycle=await d.readCycle();
                if(!this.running||token!==this.epoch)break;
                this.latest=cycle.decoded||decodeCycle(cycle.f300.uds,cycle.f302.uds,d.selected&&d.selected.logging);
                const now=this.now();this.count++;
                if(cycle.mode==='did')this.diagnosticScanMs=cycle.diagnosticScanMs;
                const receivedMs=cycle.receivedMs===undefined?cycle.f302.receivedMs:cycle.receivedMs;
                cycle.extraValues=this.options.extendedSource?this.options.extendedSource.snapshot(receivedMs,cycle.extra):[];
                this.latest=this.latest.concat(cycle.extraValues);
                const newest=this.health.note(this.latest,cycle,now);
                if(newest!==null)this.lastReceived=newest;
                if(this.health.live&&now-this.started>=5000)this.failures=0;
                this.fuelQuality=cycle.fuelQuality||{estimate:{status:this.extensionWarning?'Optional reads disabled after connection error':d.selected&&d.selected.mode==='passive'?'No compatible DME profile':'unavailable'}};
                cycle.minimumCycleMs=this.minimumCycleMs;
                cycle.extensionWarning=this.extensionWarning||null;
                this.timings.push({at:now,requestMs:cycle.requestMs===undefined?cycle.f300.requestMs:cycle.requestMs});
                while(this.timings.length>1&&this.timings[0].at<now-10000)this.timings.shift();
                this.history.add(this.latest,now);
                if(this.options.onSample)this.options.onSample();
                if(this.rec.active){
                    try{this.rec.add(cycle,this.latest);}catch(e){this.recordError=e.message;this.stopRecording('storage error: '+e.message);}
                    if(this.recordDeadline!==null&&this.now()>=this.recordDeadline)this.stopRecording('recording time limit');
                }
                await this.sleep(Math.max(1,this.minimumCycleMs-(this.now()-start)));
            }
        }catch(e){
            if(token!==this.epoch)return;
            if(this.job){this.job.reject(e);this.job=null;this.fuelQuality=null;}
            if(token===this.epoch){this.running=false;this.state='Error: Live polling / '+e.message;this.latest=null;this.lastReceived=null;this.stopRecording('transport error: '+e.message);try{await d.close();if(this.options.extendedSource)await this.options.extendedSource.stop();}catch(closeError){this.state+=' / '+closeError.message;}
                if(this.transport===d)this.transport=null;this.retry(token,e,'Live polling');
                if(this.options.onError){try{this.options.onError(this.state);}catch(ignore){/* Logging must not break cleanup. */}}
            }
        }
    }
    async startRecording(durationMs){
        const request=++this.recordEpoch;
        await this.connect();
        if(request!==this.recordEpoch)return;
        if(!this.running)throw new Error('Live connection stopped');
        if(this.rec.active)return;
        this.recordError='';
        try{this.rec.start(this.identity,this.options.recordIds?this.options.recordIds():undefined);this.recordDeadline=this.now()+durationMs;}
        catch(e){this.recordError=e.message;this.stopRecording('storage error');throw e;}
    }
    async exclusive(fn){
        await this.connect();
        if(!this.running)throw new Error('Live connection stopped');
        if(this.job)throw new Error('Adjustment in progress');
        return new Promise((resolve,reject)=>{this.job={fn,resolve,reject};});
    }
    stopRecording(reason){
        const wasActive=this.rec.active;
        this.recordEpoch++;
        this.recordDeadline=null;
        try{this.rec.stop(reason||'manual');}catch(e){this.recordError=e.message;}
        if(wasActive&&!this.recordError&&this.rec.metadata&&this.rec.metadata.complete&&this.rec.metadata.rows>0&&this.options.onRecordingSaved)
            this.options.onRecordingSaved(Object.assign({},this.rec.metadata));
    }
    async disconnect(reason){
        this.cancelRetry();this.failures=0;this.noBatch=false;this.noExtras=false;this.skipDids=[];
        this.health.event('disconnect');this.health.flush();
        this.epoch++;this.running=false;this.fuelQuality=null;this.latest=null;this.lastReceived=null;this.state='Stopped';
        if(this.job){this.job.reject(new Error('Cancelled'));this.job=null;this.fuelQuality=null;}
        this.stopRecording(reason||'disconnected');
        const d=this.transport;this.transport=null;if(d)await d.close();
        if(this.options.extendedSource)await this.options.extendedSource.stop();
    }
    fresh(){return this.running&&this.health.lastData!==null&&this.now()-this.health.lastData<=2000;}
    displayFresh(){return this.running&&this.latest!==null&&this.lastReceived!==null&&this.now()-this.lastReceived<=2000;}
    setMinimumCycleMs(ms){if(![25,100].includes(ms))throw new Error('Invalid cycle interval');this.minimumCycleMs=ms;}
    rate(){const a=this.timings;return a.length>1?(a.length-1)/Math.max(.001,(a[a.length-1].at-a[0].at)/1000):0;}
    status(){
        if(!this.running)return this.state;
        const state=this.fresh()?'LIVE '+this.rate().toFixed(1)+' Hz':this.latest?'STALE - waiting for DME':'Waiting for first sample';
        const mode=this.identity&&this.identity.profileMode;
        return state+(mode==='passive'?' | MGU SIGNALS ONLY':mode==='did'?' | DIAGNOSTIC PROFILE':'')+(this.rec.active?' | REC '+this.rec.rows:' | recording off')+(this.recordError?' | '+this.recordError:'');
    }
}
module.exports={LiveController};
