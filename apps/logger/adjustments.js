'use strict';
// RAM addresses and controls are only available through an exact software profile.
const READS={map:'2324b00060fd0001',mapLimit:'2324b00060fb0001',flap:'2324b00060e50001',cooling:'2324b00060f30001'};
const FLAPS=['OEM','Force Open','Force Closed'];
function command(feature,value){
    const limits={map:[1,4,1],flap:[0,2,2],cooling:[0,1,3]},x=limits[feature];
    if(!x||!Number.isInteger(value)||value<x[0]||value>x[1])throw new Error('Invalid adjustment');
    return Buffer.from([0x2f,x[2],feature==='map'?value-1:value]);
}
const FEATURES=['map','flap','cooling'];
const capability=(status,message)=>({status,message,available:status==='available'});
function refusal(e){
    if([0x11,0x12,0x31].includes(e.nrc))return capability('unsupported','Not supported by this tune');
    if([0x22,0x7e,0x7f].includes(e.nrc))return capability('conditions','Unavailable in current vehicle conditions');
    if(e.nrc===0x21)return capability('busy','DME busy / try again');
    if(e.nrc===0x33)return capability('denied','DME access denied');
    return null;
}
async function readState(d){
    const state={map:null,mapLimit:null,flap:null,cooling:null,features:{}};
    if(d.selected&&!d.selected.controls){FEATURES.forEach(k=>{state.features[k]=capability('unsupported','No MHD controls profile for this DME');});return state;}
    if(!d.mhdVerified)await d.verifyMhd();
    const reads=d.selected?d.selected.controls.reads:READS;
    async function read(key){
        const r=await d.request(Buffer.from(reads[key],'hex'));
        if(r.uds.length!==2||r.uds[0]!==0x63)throw new Error('Invalid MHD state reply');
        return r.uds[1];
    }
    for(const key of FEATURES){
        try{
            if(key==='map'){
                state.mapLimit=await read('mapLimit');
                if(state.mapLimit!==3){state.features.map=capability('configuration','Multimap not confirmed for this configuration');continue;}
            }
            const value=await read(key),max=key==='map'?3:key==='flap'?2:1;
            if(value>max){state.features[key]=capability('configuration','Unsupported '+({map:'map',flap:'exhaust flap',cooling:'cooling'})[key]+' state');continue;}
            state[key]=key==='map'?value+1:value;
            state.features[key]=capability('available','Available');
        }catch(e){const status=refusal(e);if(!status||d.poisoned)throw e;state.features[key]=status;}
    }
    return state;
}
class Adjustments{
    constructor(live,options){
        this.live=live;this.options=options||{};this.now=this.options.now||Date.now;
        this.state=null;this.at=0;this.busy=false;this.note='Open to read current MHD settings';this.lastRefresh=0;this.lastError=null;
        this.generation=0;this.connectionEpoch=null;this.applying=false;this.refreshTask=null;
    }
    fresh(){return this.live.running&&this.connectionEpoch===this.live.epoch&&this.state!==null&&this.now()-this.at<6000;}
    refresh(){
        if(this.refreshTask)return this.refreshTask;
        if(this.busy)return Promise.resolve();
        const job=this._refresh();this.refreshTask=job;
        const clear=()=>{if(this.refreshTask===job)this.refreshTask=null;};
        job.then(clear,clear);return job;
    }
    async _refresh(){
        this.busy=true;this.lastRefresh=this.now();
        try{
            const s=await this.live.exclusive(d=>readState(d));
            this.state=s;this.at=this.now();this.connectionEpoch=this.live.epoch;this.lastError=null;
            this.note='Settings read from DME';return s;
        }catch(e){this.state=null;this.lastError=e;this.note=e.message;throw e;}
        finally{this.busy=false;}
    }
    async apply(feature,value){
        const q=command(feature,value);
        if(this.refreshTask)await this.refreshTask;
        if(this.busy)throw new Error('Adjustment in progress');
        if(!this.fresh())throw new Error('Refresh MHD settings first');
        if(!this.status(feature).available)throw new Error(this.status(feature).message);
        if(feature==='cooling'&&value===1&&(!this.live.fresh()||this.live.latest[15].value<=500))throw new Error('Start engine before Max Cooling');
        this.busy=true;this.applying=true;this.note='Applying...';
        const epoch=this.live.epoch;
        try{
            const result=await this.live.exclusive(async d=>{
                if(epoch!==this.live.epoch)throw new Error('Connection changed; refresh first');
                const before=await readState(d);
                this.state=before;this.at=this.now();this.connectionEpoch=this.live.epoch;
                if(!before.features[feature].available)throw new Error(before.features[feature].message);
                if(before[feature]===value)return {state:before,unchanged:true};
                const r=await d.request(q);
                if(r.uds.toString('hex')!=='6f'+q.slice(1).toString('hex'))throw new Error('Unexpected adjustment acknowledgement');
                return {state:await readState(d),unchanged:false};
            });
            this.state=result.state;this.at=this.now();this.connectionEpoch=this.live.epoch;this.lastError=null;
            if(this.state[feature]===value)this.note=result.unchanged?'Already selected in DME':'Confirmed by DME readback';
            else this.note='Command accepted; requested state NOT confirmed';
            if(this.options.audit)this.options.audit({feature,value,request:q.toString('hex'),state:this.state,note:this.note,time:new Date().toISOString()});
            return this.state;
        }catch(e){
            const status=refusal(e),d=this.live.transport;
            if(status&&d&&!d.poisoned&&this.state){this.state.features[feature]=status;this.state[feature]=null;}
            else if(!(this.state&&this.state.features[feature]&&!this.state.features[feature].available)) {this.state=null;this.lastError=e;}
            this.note=e.message;throw e;
        }
        finally{this.busy=false;this.applying=false;this.lastRefresh=this.now();}
    }
    view(){return this.fresh()?this.state:null;}
    status(feature){
        const state=this.view();if(state)return state.features[feature];
        if(this.busy||this.live.connecting)return capability('checking','Checking availability...');
        const message=this.lastError&&this.lastError.message||this.live.state||'';
        if(/software mismatch|marker mismatch/.test(message))return capability('unsupported','MHD controls unavailable for this tune');
        if(/timeout|Transport not ready|TASU|closed|transport|Invalid .*reply|Invalid memory/i.test(message))return capability('connection','Connection error / reconnect to check');
        if(!this.live.running)return capability('connection','No vehicle connection');
        return capability('stale','Refresh to check availability');
    }
}
module.exports={Adjustments,readState,command,READS,FLAPS};
