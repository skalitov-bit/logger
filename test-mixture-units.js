'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const root=__dirname+'/dist/sergei_45e_logger/source/javascript';
const P=require(root+'/presentation'),{DisplayModel}=require(root+'/display-model');
const {profile}=require(root+'/channels'),{Canvas}=require(root+'/kit/canvas');
const {drawDashboard}=require(root+'/dashboard'),{drawLiveChart,chartData}=require(root+'/live-chart');
const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'logger-units-')),'display.json');
fs.writeFileSync(file,JSON.stringify({schema:1,selected:[9,47],mode:'chart',windowMs:180000}));
const m=new DisplayModel(file);assert.strictEqual(m.mixtureUnit,'lambda');
m.toggleMixtureUnit();const restored=new DisplayModel(file);
assert.strictEqual(restored.mixtureUnit,'afr');assert.deepStrictEqual(restored.selected,[9,47]);assert.strictEqual(restored.mode,'chart');assert.strictEqual(restored.windowMs,180000);
assert.strictEqual(P.NAMES[9],'Lambda / AFR');
const decoder=require(root+'/decoder'),ch=decoder.profile.channels[9];
const a=Buffer.alloc(52),b=Buffer.alloc(45);a.write('62f300',0,'hex');b.write('62f302',0,'hex');
for(let raw=0;raw<65536;raw+=31){a.writeUInt16BE(raw,3+ch.offset);const decoded=decoder.decodeCycle(a,b)[9];assert.strictEqual(Number(P.value(ch,decoded.value,'afr').number),decoded.mhdCsvValue,'AFR rounding matches MHD conversion');}

for(const id of [9,47]){
 assert.deepStrictEqual(P.value(profile.channels[id],1,'afr'),{number:'14.70',unit:'AFR'});
 assert.deepStrictEqual(P.value(profile.channels[id],.85,'afr'),{number:'12.49',unit:'AFR'});
 assert.deepStrictEqual(P.value(profile.channels[id],.85,'lambda'),{number:'0.850',unit:'lambda'});
 assert.deepStrictEqual(P.value(profile.channels[id],NaN,'afr'),{number:'--',unit:'AFR'});
}
assert.deepStrictEqual(P.value(profile.channels[15],1500,'afr'),P.value(profile.channels[15],1500,'lambda'));
const history={start:()=>8000,series:()=>[[8000,1],[9000,.85],[10000,.9]]};
const vm={ids:[9,47],mixtureUnit:'afr',now:10000,windowMs:30000,history,values:[],fresh:true,connection:{text:'Unit test data',tone:'pending'},page:0,pages:1,notice:'Synthetic values / unit conversion check'};
vm.values[9]={value:.85};vm.values[47]={value:.85,receivedMs:10000};
assert.deepStrictEqual(chartData(vm),chartData(Object.assign({},vm,{mixtureUnit:'lambda'})),'Unit switching preserves samples and curve geometry');
for(const draw of [drawDashboard,drawLiveChart]){
 const canvas=new Canvas(1836,656),labels=[],text=canvas.text;
 canvas.text=function(s,...args){labels.push(String(s));return text.call(this,s,...args);};
 draw(canvas,vm);assert(labels.some(s=>s.includes('12.49')));assert(labels.some(s=>s.includes('AFR')));
 assert(!labels.some(s=>/\blambda\b/.test(s)),'Displayed scale and current values use selected units');
 if(draw===drawDashboard)assert(labels.includes('0.85')===false);
 fs.writeFileSync(__dirname+'/evidence/'+(draw===drawDashboard?'mixture-afr-tiles.png':'mixture-afr-chart.png'),canvas.png());
 labels.length=0;draw(canvas,Object.assign({},vm,{fresh:false}));assert(!labels.some(s=>s==='12.49'||s==='12.49 AFR'));
}
restored.toggleMixtureUnit();assert.strictEqual(new DisplayModel(file).mixtureUnit,'lambda');
console.log('PASS Lambda/AFR persistence, migration, MHD scaling, actual/target rendering, chart labels, stale values and unchanged samples');
