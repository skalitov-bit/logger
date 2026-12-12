'use strict';
const {roundEven}=require('./decoder');
// Labels are deliberately short ASCII for the native ID7 text transport.
const NAMES=['Ambient pressure','Accelerator','Boost','Manifold boost','Boost deviation','Boost target','Exhaust temperature','Gear','Intake temperature','Lambda / AFR','Engine load','Requested load','Air flow','Fuel rail pressure','Wastegate position','Engine speed','Fuel trim','Throttle angle',
 'Ignition cyl. 1','Ignition cyl. 2','Ignition cyl. 3','Ignition cyl. 4','Ignition cyl. 5','Ignition cyl. 6','Clutch torque','Wastegate duty','Boost multiplier','Boost target RAM','Compressor correction','Compressor base',
 'Timing correction 1','Timing correction 2','Timing correction 3','Timing correction 4','Timing correction 5','Timing correction 6','Engine load RAM','Requested air flow','Air flow (wastegate)','RF limit index','Knock adaptation','Torque limit flags','Torque limit index','Wastegate distribution','Wastegate D term','Wastegate I term','Wastegate P term'];
const GROUPS=[
 {name:'Engine & airflow',ids:[15,1,7,10,11,12,17,24,36,37,38]},
 {name:'Boost & wastegate',ids:[0,2,3,4,5,14,25,26,27,28,29,43,44,45,46]},
 {name:'Fuel & temperatures',ids:[6,8,9,13,16]},
 {name:'Ignition & timing',ids:[18,19,20,21,22,23,30,31,32,33,34,35,40]},
 {name:'Limits & status',ids:[39,41,42]}
];
const PRESETS=[{name:'Overview',ids:[15,2,5,9,8,13,16,1]},{name:'Boost',ids:[15,2,5,4,25,8,14,17]},
 {name:'Fuel & temperature',ids:[15,9,13,16,8,6,12,10]},{name:'Ignition',ids:[30,31,32,33,34,35,15,40]}];
const FLAPS=['Automatic','Open','Closed'];
const {definitions}=require('./extended-channels');
definitions.forEach(c=>NAMES.push(c.name));
GROUPS.push({name:'Tuning targets & temperatures',ids:definitions.filter(c=>c.index<55).map(c=>c.index)});
GROUPS.push({name:'45e hybrid (RAW)',ids:definitions.filter(c=>c.index>=55&&c.index<=64).map(c=>c.index)});
GROUPS.push({name:'Fuel quality',ids:[65,66]});
PRESETS.push({name:'Tuning targets',ids:[9,47,13,48,49,50,52,53]});
PRESETS.push({name:'45e hybrid (RAW)',ids:[55,56,59,60,61,62,63,64]});
function value(c,v,mixtureUnit){
 let n=v,u=c.unit,d=2;
 if(u==='hPa'){n/=1000;u='bar';}
 if(['rpm','index','bitmask','Nm','raw'].includes(u))d=0;
 if(u==='RON'||u==='h')d=1;
 if(u==='lambda'){
  if(mixtureUnit==='afr'){n=roundEven(Math.fround(Math.fround(v)*Math.fround(14.7)),2);u='AFR';d=2;}
  else d=3;
 }
 if(u==='raw')u='RAW';
 if(['C','degree','%','bar','g/s','kW','mm'].includes(c.unit))d=1;
 if(u==='degree')u='deg';
 if(u==='index'||u==='ratio'||u==='bitmask')u='';
 return {number:Number.isFinite(n)?n.toFixed(d):'--',unit:u};
}
function duration(ms){const n=Math.max(0,Math.floor(ms/1000));return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');}
function gaugeValue(c,s,now,live,mixtureUnit){
 const age=s&&Number.isFinite(s.receivedMs)?now-s.receivedMs:null;
 const fresh=!!(live&&s&&Number.isFinite(s.value)&&(age===null?c.index<47:age>=0&&age<=(c.maxAgeMs||2000)));
 // Only diagnostic snapshots expose lastValue. It is a labelled display aid,
 // never a live measurement, warning input or nonblank CSV sample.
 const previous=!fresh&&live&&s&&Number.isFinite(s.lastValue)&&age!==null&&age>=0&&age<=10000;
 return Object.assign(value(c,fresh?s.value:previous?s.lastValue:NaN,mixtureUnit),{fresh,ageLabel:previous?'Last '+(age/1000).toFixed(1)+' s ago':''});
}
function connection(ctl){
 if(ctl.retryAt)return {text:'Retry in '+Math.max(0,Math.ceil((ctl.retryAt-ctl.now())/1000))+' s',detail:ctl.state,tone:'error'};
 if(ctl.connecting)return {text:'Connecting',detail:'Reading engine data',tone:'pending'};
 if(ctl.running&&ctl.identity&&ctl.identity.profileMode==='passive')return {text:'MGU signals only',detail:'No matching DME profile / engine channels unavailable',tone:'pending'};
 if(ctl.running&&ctl.transport&&ctl.transport.diagnostic&&!ctl.transport.diagnostic.active.length)return {text:'No supported engine channels',detail:'DME identified / open Diagnostics to check refused DIDs',tone:'pending'};
 if(ctl.running&&ctl.identity&&ctl.identity.profileMode==='did')return {text:ctl.fresh()?(ctl.diagnosticScanMs>2000?'Live / slow scan':'Live / '+ctl.identity.sgbd):'Waiting for diagnostic data',detail:'Family diagnostic profile / each channel has its own sample time',tone:'pending'};
 if(ctl.fresh())return {text:'Live',detail:'Engine data connected',tone:'live'};
 if(ctl.running)return {text:'Waiting for data',detail:'Values hidden until a fresh response arrives',tone:'pending'};
 if(/^Error/.test(ctl.state))return {text:'Connection lost',detail:ctl.state,tone:'error'};
 return {text:'Disconnected',detail:'Open Menu > Connection to start',tone:'muted'};
}
function friendlyError(message){
 const s=String(message||'');
 if(/storage full|disk full|ENOSPC|size limit/i.test(s))return 'Storage full. Free space before recording.';
 if(/Invalid vehicle VIN/i.test(s))return 'Unable to read vehicle VIN. Reconnect.';
 if(/software mismatch|marker mismatch|Unsupported MHD/i.test(s))return 'This vehicle or tune is not supported.';
 if(/Start engine/.test(s))return 'Start the engine to enable cooling.';
 if(/timeout|unavailable|not ready|closed|Cancelled/i.test(s))return 'Connection lost. Reconnect from Menu.';
 if(/Refresh MHD|Connection changed/.test(s))return 'Refresh controls before changing a setting.';
 if(/Adjustment in progress/.test(s))return 'Applying your previous selection...';
 if(/NRC/.test(s))return 'The vehicle refused this setting.';
 return 'Action failed. See Menu > Connection.';
}
function outcome(note){
 if(/NOT confirmed/.test(note))return 'Change not confirmed. Current setting is shown.';
 if(/Confirmed/.test(note))return 'Setting applied';
 if(/Already/.test(note))return 'Already active';
 return friendlyError(note);
}
module.exports={NAMES,GROUPS,PRESETS,FLAPS,value,gaugeValue,duration,connection,friendlyError,outcome};
