'use strict';
const fs=require('fs');
const {profile}=require('./channels');
const {GROUPS}=require('./presentation');
const DEFAULT=[15,2,5,9,8,13,16,1];
class DisplayModel {
    constructor(file,defaults){
        this.baseFile=file;this.file=file;this.selected=(defaults||DEFAULT).slice();this.page=0;this.pickerPage=0;this.group=0;this.mode='tiles';this.windowMs=60000;this.mixtureUnit='lambda';
        try{const v=JSON.parse(fs.readFileSync(file,'utf8'));if(v.schema===1&&Array.isArray(v.selected)){this.selected=this.clean(v.selected);this.mixtureUnit=v.mixtureUnit==='afr'?'afr':'lambda';this.mode=v.mode==='chart'?'chart':'tiles';if([30000,60000,180000,300000].includes(v.windowMs))this.windowMs=v.windowMs;}}catch(e){}
    }
    useProfile(key,defaults){
        const file=this.baseFile.replace(/\.json$/,'.'+key.replace(/[^a-zA-Z0-9_-]/g,'_')+'.json');
        if(file===this.file)return;
        const saved=new DisplayModel(fs.existsSync(file)?file:this.baseFile,defaults);
        this.file=file;this.selected=saved.selected;this.mode=saved.mode;this.mixtureUnit=saved.mixtureUnit;
        this.windowMs=saved.windowMs;this.page=0;this.pickerPage=0;
    }
    clean(ids){return ids.filter((id,i)=>Number.isInteger(id)&&id>=0&&id<profile.channels.length&&ids.indexOf(id)===i);}
    set(ids){
        const selected=this.clean(ids);
        fs.writeFileSync(this.file+'.tmp',JSON.stringify({schema:1,selected,mode:this.mode,windowMs:this.windowMs,mixtureUnit:this.mixtureUnit}));
        fs.renameSync(this.file+'.tmp',this.file);
        this.selected=selected;this.page=Math.min(this.page,this.pages()-1);
    }
    toggle(id){this.set(this.selected.includes(id)?this.selected.filter(n=>n!==id):this.selected.concat(id));}
    moveSelected(id,delta){
        const from=this.selected.indexOf(id),to=from+delta;
        if(from<0||!Number.isInteger(delta)||Math.abs(delta)!==1||to<0||to>=this.selected.length)return false;
        const next=this.selected.slice();next.splice(from,1);next.splice(to,0,id);
        this.set(next);return true;
    }
    toggleSet(ids){
        const group=this.clean(ids),all=group.length>0&&group.every(id=>this.selected.includes(id));
        this.set(all?this.selected.filter(id=>!group.includes(id)):this.selected.concat(group));
    }
    // Chart is another view of the current tile page, not a separate selection.
    pageSize(){return 8;}
    pages(){return Math.max(1,Math.ceil(this.listed(this.selected).length/this.pageSize()));}
    setMode(mode){this.mode=mode==='chart'?'chart':'tiles';this.set(this.selected);}
    toggleMixtureUnit(){const previous=this.mixtureUnit;this.mixtureUnit=previous==='afr'?'lambda':'afr';try{this.set(this.selected);}catch(e){this.mixtureUnit=previous;throw e;}}
    cycleWindow(){const windows=[30000,60000,180000,300000];this.windowMs=windows[(windows.indexOf(this.windowMs)+1)%windows.length];this.set(this.selected);}
    move(delta){this.page=(this.page+delta+this.pages())%this.pages();}
    setGroup(index){if(!Number.isInteger(index)||!GROUPS[index])throw new Error('Unknown group');this.group=index;this.pickerPage=0;}
    listed(ids){return this.filter?ids.filter(this.filter):ids;}
    pickerPages(){return Math.max(1,Math.ceil(this.listed(GROUPS[this.group].ids).length/4));}
    pickerMove(delta){const n=this.pickerPages();this.pickerPage=(this.pickerPage+delta+n)%n;}
    visible(){const size=this.pageSize();this.page=Math.min(this.page,this.pages()-1);return this.listed(this.selected).slice(this.page*size,this.page*size+size);}
    picker(){this.pickerPage=Math.min(this.pickerPage,this.pickerPages()-1);return this.listed(GROUPS[this.group].ids).slice(this.pickerPage*4,this.pickerPage*4+4).map(id=>profile.channels[id]);}
}
function label(c){return c.name.replace(/\s*\([^)]*\)$/,'');}
function format(c,v){
    let value=v,unit=c.unit,digits=2;
    if(unit==='hPa'){value/=1000;unit='bar';}
    if(['rpm','index','bitmask'].includes(unit))digits=0;
    if(['C','degree','Nm','%'].includes(unit))digits=1;
    if(unit==='degree')unit='deg';
    if(unit==='index'||unit==='bitmask'||unit==='ratio')unit='';
    return value.toFixed(digits)+(unit?' '+unit:'');
}
module.exports={DisplayModel,label,format};
