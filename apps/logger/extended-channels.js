'use strict';
// Diagnostic definitions: Live Data builtin/DME8FF_R.json (see CHANNEL-SOURCES.txt).
// SOME/IP names/defaults: the enrolled MGU's own someip-interfaces.json.
// No inferred PHEV scaling: those signals remain explicitly RAW until calibrated on the car.
const CDS='de.bmw.infotainment.vehicle.CDS';
const HYB='de.bmw.infotainment.drivingexcitement.Efficiencytainment2';
const definitions=[
 {name:'Lambda target',unit:'lambda',did:'5816',bytes:2,k:1/4096,bad:65535},
 {name:'Rail pressure target',unit:'bar',did:'5837',bytes:2,k:0.005,bad:65535},
 {name:'Low fuel pressure',unit:'bar',did:'58f3',bytes:2,k:0.001,bad:65535},
 {name:'Oil pressure absolute',unit:'bar',did:'4436',bytes:2,k:0.001,bad:65535},
 {name:'Gearbox temperature',unit:'C',did:'4650',bytes:1,k:0.75,o:-48,bad:255},
 {name:'Coolant temperature',unit:'C',iface:CDS,field:'statusEngineTemperature',member:'temperatureEngineDrive',o:-48,bad:255},
 {name:'Oil temperature',unit:'C',iface:CDS,field:'statusEngineTemperature',member:'temperatureEngineOilDrive',o:-48,bad:255},
 {name:'Engine running state',unit:'index',iface:CDS,field:'statusEngineStatus',member:'statusEngineRunDrive',bad:3,map:{MOTOR_AUS:0,MOTOR_STARTET:1,MOTOR_LAEUFT:2}},
 {name:'HV charge RAW',unit:'raw',iface:HYB,field:'statusChargeOfBatteryHybrid',member:'displayChargingConditionHighVoltageStorage',bad:255},
 {name:'HV temperature RAW',unit:'raw',iface:HYB,field:'statusBatteryTemperature',member:'actualValueTemperatureHighVoltageStorage',bad:255},
 {name:'HV minimum temp RAW',unit:'raw',iface:HYB,field:'statusBatteryTemperature',member:'actualValueTemperatureHighVoltageStorageMinimum',bad:255},
 {name:'HV maximum temp RAW',unit:'raw',iface:HYB,field:'statusBatteryTemperature',member:'actualValueTemperatureHighVoltageStorageMaximum',bad:255},
 {name:'Electric drive level RAW',unit:'raw',iface:HYB,field:'statusPowerRelativHybrid',member:'displayActualValuePowerRelativeDrivingElectric',bad:15},
 {name:'Recuperation level RAW',unit:'raw',iface:HYB,field:'statusPowerRelativHybrid',member:'displayActualValuePowerRelativeRecuperation',bad:15},
 {name:'Hybrid operating mode RAW',unit:'raw',iface:HYB,field:'statusOperatingModeHybrid',member:'displayOperatingModeDriveHybrid',bad:4095},
 {name:'HV voltage RAW',unit:'raw',iface:'de.bmw.infotainment.lsc.LSCDataSink',field:'statusHighVoltageStorage',member:'actualValueVoltageHighVoltageStorage',bad:65535},
 {name:'HV discharge available RAW',unit:'raw',iface:'de.bmw.infotainment.vehicle.Vehicle2',field:'highVoltageStorageInfoToExternal',member:'energyDischargeHighVoltageStoragePresentDynamic',bad:65535},
 {name:'HV discharge maximum RAW',unit:'raw',iface:'de.bmw.infotainment.vehicle.Vehicle2',field:'highVoltageStorageInfoToExternal',member:'energyDischargeHighVoltageStorageMaximalDynamic',bad:65535}
].map((c,i)=>Object.assign({index:47+i,maxAgeMs:2000,validation:'definition verified; vehicle untested'},c));
definitions.push(...require('./fuel-quality').definitions);
const diagnostics=definitions.filter(c=>c.did);
function value(c,raw){
 if(c.map&&typeof raw==='string')raw=c.map[raw];
 if(c.map&&![0,1,2].includes(raw))return null;
 if(typeof raw!=='number'||!Number.isFinite(raw)||raw===c.bad||raw<0)return null;
 const n=raw*(c.k===undefined?1:c.k)+(c.o||0);
 return c.unit==='C'&&n<-45?null:n;
}
function decodeDiagnostic(c,uds,receivedMs){
 if(uds.length!==3+c.bytes||uds.slice(0,3).toString('hex')!=='62'+c.did)throw new Error('Invalid extended DID '+c.did);
 const raw=c.bytes===1?uds[3]:uds.readUInt16BE(3);
 return {index:c.index,name:c.name,unit:c.unit,value:value(c,raw),raw,receivedMs,source:'DME 22'+c.did};
}
class ExtendedSignals {
 constructor(signals,now,log){this.signals=signals;this.now=now;this.log=log;this.cache={};this.subs=[];this.epoch=0;}
 async start(){
  const token=++this.epoch;this.cache={};
  if(!this.signals||!this.signals.watch)return;
  const groups={};definitions.filter(c=>c.iface).forEach(c=>{const g=groups[c.iface]||(groups[c.iface]={});g[c.field]=v=>this.receive(c.iface,c.field,v,token);});
  for(const iface of Object.keys(groups)){
   if(token!==this.epoch)break;
   // Read the MGU provider's cached fields at 1 Hz as well as subscribing.
   // These are receipt times, not proof of when the ECU sampled the value.
   const sub=await this.signals.watch(iface,'1',groups[iface],this.log,{pollMs:1000});
   if(token!==this.epoch){await sub.shutdown();break;}this.subs.push(sub);
  }
 }
 receive(iface,field,v,token){
  if(token!==undefined&&token!==this.epoch)return;
  const receivedMs=this.now();
  definitions.filter(c=>c.iface===iface&&c.field===field).forEach(c=>{
   const raw=v&&v[c.member];this.cache[c.index]={index:c.index,name:c.name,unit:c.unit,value:value(c,raw),raw:raw===undefined?null:raw,receivedMs,source:iface+'.'+field+'.'+c.member};
  });
 }
 snapshot(now,diagnostic){
  const cache=Object.assign({},this.cache,diagnostic||{});
  return definitions.map(c=>{
   const s=cache[c.index],age=s?now-s.receivedMs:null;
   const valid=!!s&&s.value!==null&&Number.isFinite(s.value)&&age>=0&&age<=c.maxAgeMs;
   return Object.assign({index:c.index,name:c.name,unit:c.unit,receivedMs:null,raw:null},s||{},{value:valid?s.value:null,ageMs:age,status:!s?'unavailable':age>c.maxAgeMs?'stale':valid?'valid':s.status||'invalid'});
  });
 }
 async stop(){this.epoch++;this.cache={};const subs=this.subs.splice(0);for(const s of subs)await s.shutdown();}
}
module.exports={definitions,diagnostics,decodeDiagnostic,ExtendedSignals};
