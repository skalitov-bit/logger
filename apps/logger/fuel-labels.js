'use strict';
const fs=require('fs');
const ROWS=[{title:'RON',values:[95,98,102]},{title:'AKI',values:[91,93,95]},{title:'Ethanol',unit:'E',values:[20,30,40,85]}];
const PRESETS=ROWS.reduce((all,row)=>all.concat(row.values.map(value=>{const unit=row.unit||row.title;return {id:unit+'_'+value,label:unit==='E'?'E'+value:value+' '+unit};})),[]);
function valid(value){return PRESETS.some(p=>p.id===value);}
class FuelLabels {
 constructor(file){
  this.file=file;this.slots=[null,null,null,null];
  try{const data=JSON.parse(fs.readFileSync(file,'utf8'));if([1,2].includes(data.schema)&&Array.isArray(data.slots))this.slots=this.slots.map((_,i)=>{const old=data.slots[i],value=data.schema===1&&old?old.unit+'_'+old.octane:old;return valid(value)?value:null;});}catch(e){}
 }
 get(slot){return this.slots[slot-1]||null;}
 label(slot){const p=PRESETS.find(p=>p.id===this.get(slot));return p?p.label:'';}
 slotLabel(slot){return 'Slot '+slot+(this.label(slot)?' / '+this.label(slot):'');}
 set(slot,value){
  if(!Number.isInteger(slot)||slot<1||slot>4||value!==null&&!valid(value))throw new Error('Invalid fuel label');
  const slots=this.slots.slice();slots[slot-1]=value;
  fs.writeFileSync(this.file+'.tmp',JSON.stringify({schema:2,slots}));fs.renameSync(this.file+'.tmp',this.file);this.slots=slots;
 }
}
module.exports={FuelLabels,valid,ROWS,PRESETS};
