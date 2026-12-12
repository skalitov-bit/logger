'use strict';
const fs=require('fs'),path=require('path');
const {SampleStats}=require('./sample-stats');
const {profile,decodeCycle}=require('./decoder');
const {profile:catalog}=require('./channels');
const {definitions}=require('./extended-channels');
const {monotonicMs}=require('./mhd-transport');
const Profiles=require('./dme-profiles');
const quote=v=>'"'+String(v===null||v===undefined?'':v).replace(/"/g,'""')+'"';
class SessionRecorder {
    constructor(dir,options){this.dir=dir;this.options=options||{};this.active=false;this.rows=0;}
    start(identity,ids){
        if(this.active)throw new Error('Recording already active');
        this.columns=catalog.channels.filter(c=>!ids||ids.includes(c.index));
        if(!this.columns.length)throw Error('Choose logging channels first');
        this.details=definitions.filter(c=>!ids||ids.includes(c.index));
        this.ioError=null;
        if(!fs.existsSync(this.dir))fs.mkdirSync(this.dir);
        const total=fs.readdirSync(this.dir).reduce((n,f)=>{const s=fs.statSync(path.join(this.dir,f));return n+(s.isFile()?s.size:0);},0);
        const totalLimit=this.options.totalLimit||180*1024*1024;
        if(total>=totalLimit)throw new Error('Log storage full; copy/remove old logs');
        this.limit=Math.min(this.options.sessionLimit||50*1024*1024,totalLimit-total);
        this.base=path.join(this.dir,new Date().toISOString().replace(/[:.]/g,'-')+'-'+process.pid);
        this.csv=this.base+'.csv';this.raw=this.base+'.raw.jsonl';this.meta=this.base+'.json';this.samples=this.base+'.samples.csv';
        const selected=identity.profileId?Profiles.byId(identity.profileId):Profiles.MHD;
        this.loggingProfile=selected.logging;
        this.metadata={schema:6,identity:JSON.parse(JSON.stringify(identity)),profile:JSON.parse(JSON.stringify(selected.logging||selected)),profileId:selected.id,channels:this.columns,channelCount:this.columns.length,recordedIds:this.columns.map(c=>c.index),rawScope:'Complete transport frames including dependencies, warning and display channels',transport:'MGU InternalTasu + passive SOME/IP',mode:selected.mode,
          startedUtc:new Date().toISOString(),timestampMeaning:'MGU receipt time; not ECU sample time',complete:false};
        this.metadata.source=this.options.source||{type:'live',transport:'MGU InternalTasu'};
        if(selected.mode==='did')this.metadata.diagnosticTiming='Rows are partial scan snapshots, not simultaneous samples. Use RAW channelReceipts and diagnosticReplies for individual channel timing. Row rate is not per-channel sample rate.';
        fs.writeFileSync(this.meta,JSON.stringify(this.metadata,null,2),{flag:'wx'});
        this.csvFd=fs.openSync(this.csv,'wx',0o600);
        try{this.rawFd=fs.openSync(this.raw,'wx',0o600);}catch(e){fs.closeSync(this.csvFd);throw e;}
        try{this.samplesFd=fs.openSync(this.samples,'wx',0o600);}catch(e){fs.closeSync(this.rawFd);fs.closeSync(this.csvFd);throw e;}
        this.bytes=0;this.rows=0;this.t0=monotonicMs();this.active=true;this.last=null;
        this.metadata.fuelQualityDefinition={estimate:'98 - 7 * raw / 256 RON (DME adaptation; approximately 91-98; not measured octane)',time:'DME minutes / 60 hours; no local extrapolation',history:'DME 4035 order, mileage raw * 8 km, quality 0 empty / 1 low / 2 medium / 3 high',vehicleValidated:false};
        this.metadata.extendedTiming='Each extension has its own received_ms, age_ms, status; CSV blank means missing/invalid/stale, not zero. RAW has no verified physical scaling.';
        this.stats=new SampleStats(this.columns);this.counts={};this.samplingModes={};
        fs.writeFileSync(this.meta,JSON.stringify(this.metadata,null,2));
        this.csvBuffer=['utc','elapsed_ms','received_ms','request_ms'].concat(this.columns.map(c=>c.name.replace(/\s*\([^)]*\)$/,'')+' ['+c.unit+']')).concat(this.details.reduce((a,c)=>a.concat([c.name+' received_ms',c.name+' age_ms',c.name+' status']),[])).concat(['VIN']).map(quote).join(',')+'\n';
        this.samplesBuffer=['received_ms'].concat(this.columns.map(c=>c.name+' ['+c.unit+']')).map(quote).join(',')+'\n';
        this.rawBuffer='';this.flush();this.lastFlush=monotonicMs();
    }
    add(cycle,decoded){
        if(!this.active)throw new Error('Recorder stopped');
        const values=decoded||(cycle.decoded||decodeCycle(cycle.f300.uds,cycle.f302.uds,this.loggingProfile)).concat(cycle.extraValues||[]);
        const extra=cycle.extraValues||[];
        const t=monotonicMs();
        const receivedMs=cycle.receivedMs===undefined?cycle.f302.receivedMs:cycle.receivedMs,requestMs=cycle.requestMs===undefined?cycle.f300.requestMs:cycle.requestMs;
        const row=[new Date().toISOString(),(t-this.t0).toFixed(3),receivedMs.toFixed(3),
          requestMs.toFixed(3)].concat(this.columns.map(c=>values[c.index]&&Number.isFinite(values[c.index].value)?values[c.index].value:null)).concat(this.details.reduce((a,c,i)=>{const v=extra[c.index-47];return a.concat(v?[v.receivedMs,v.ageMs,v.status]:[null,null,'unavailable']);},[]));
        extra.forEach(v=>{const s=this.counts[v.index]||(this.counts[v.index]={uniqueSamples:0,validRows:0,firstMs:null,lastMs:null});if(v.status==='valid'){s.validRows++;if(s.lastMs!==v.receivedMs){s.uniqueSamples++;if(s.firstMs===null)s.firstMs=v.receivedMs;s.lastMs=v.receivedMs;}}});
        this.samplingModes[cycle.minimumCycleMs||100]=true;
        if(cycle.fuelQuality)this.metadata.fuelQuality=cycle.fuelQuality;
        if(cycle.extendedStatus)this.metadata.extendedSupport=cycle.extendedStatus;
        if(cycle.extensionWarning)this.metadata.extensionWarning=cycle.extensionWarning;
        if(cycle.mode==='did')this.metadata.diagnosticScanMs=cycle.diagnosticScanMs;
        const raw=JSON.stringify({row:this.rows,mode:cycle.mode||'mhd',receivedMs,combined:!!cycle.combined,f300Ms:cycle.f300&&cycle.f300.receivedMs,
          f302Ms:cycle.f302&&cycle.f302.receivedMs,f300:cycle.f300&&cycle.f300.uds.toString('hex'),f302:cycle.f302&&cycle.f302.uds.toString('hex'),combinedUds:cycle.combinedUds,diagnosticReplies:cycle.diagnosticReplies,fuelQuality:cycle.fuelQuality,fuelQualityReplies:cycle.fuelQualityReplies,channelReceipts:values.slice(0,47).map(v=>Number.isFinite(v.receivedMs)?v.receivedMs:null),extra,minimumCycleMs:cycle.minimumCycleMs})+'\n';
        const csv=row.concat([this.metadata.identity.vin||'']).map(quote).join(',')+'\n';
        if(this.bytes+Buffer.byteLength(this.csvBuffer+this.rawBuffer+this.samplesBuffer+csv+raw)+this.columns.length*(this.columns.length+50)>this.limit)throw new Error('Log size limit reached');
        this.samplesBuffer+=this.stats.add(values,cycle);
        this.csvBuffer+=csv;this.rawBuffer+=raw;this.rows++;this.last=values;
        if(t-this.lastFlush>=1000){this.flush();this.lastFlush=t;}
        return values;
    }
    write(fd,text){const b=Buffer.from(text);let offset=0;while(offset<b.length){const n=fs.writeSync(fd,b,offset,b.length-offset);if(!n)throw new Error('Disk write stalled');offset+=n;this.bytes+=n;}}
    flush(){
        if(!this.active)return;
        // On any I/O failure recording stops; partial files are retained and
        // complete=false is never replaced with a successful completion.
        const csv=this.csvBuffer,raw=this.rawBuffer,samples=this.samplesBuffer;this.samplesBuffer='';this.csvBuffer='';this.rawBuffer='';
        try{this.write(this.csvFd,csv);this.write(this.rawFd,raw);this.write(this.samplesFd,samples);}catch(e){this.ioError=String(e);throw e;}
    }
    stop(reason){
        if(!this.active)return;
        let error=this.ioError;
        try{if(!error)this.flush();fs.fsyncSync(this.csvFd);fs.fsyncSync(this.rawFd);fs.fsyncSync(this.samplesFd);}catch(e){error=String(e);}
        for(const fd of [this.csvFd,this.rawFd,this.samplesFd])try{fs.closeSync(fd);}catch(e){error=String(e);}
        this.active=false;const durationMs=monotonicMs()-this.t0;
        Object.assign(this.metadata,this.stats.finish(),{complete:!error,reason:String(error||reason||'manual'),rows:this.rows,
          durationMs,rateHz:this.rows/(durationMs/1000),extendedSamples:this.counts,minimumCycleMsUsed:Object.keys(this.samplingModes).map(Number),stoppedUtc:new Date().toISOString()});
        fs.writeFileSync(this.meta,JSON.stringify(this.metadata,null,2));
        if(error)throw new Error(error);
    }
}
module.exports={SessionRecorder};
