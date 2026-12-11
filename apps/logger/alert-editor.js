'use strict';
const {profile}=require('./channels');
const P=require('./presentation');
const {scale,step,freshSample}=require('./gauge-alerts');
const STEPS=[.001,.01,.1,1,10,100,1000];
function installAlertEditor(ctx,model,alerts,ctl,sound,options){
 const ui=ctx.ui,o=options;let id=null,draft=null,unit='lambda',increment=1,back='MAIN';
 const safe=fn=>async()=>{try{await fn();}catch(e){o.failure(e);}};
 const fmt=n=>String(Number(n.toFixed(5)));
 async function render(){
  if(id===null)return;const c=profile.channels[id],k=scale(c,unit),u=P.value(c,0,unit).unit;
  const sample=ctl.latest&&ctl.latest[id],live=ctl.fresh()&&freshSample(c,sample,o.now(),ctl.lastReceived);
  const value=P.value(c,live?sample.value:NaN,unit);
  await Promise.all([
   ui.text('ALERT_CHANNEL',P.NAMES[id]),ui.text('ALERT_CURRENT','Current: '+value.number+' '+value.unit),ui.checked('ALERT_ENABLED',draft.enabled),
   ui.text('ALERT_DIRECTION',draft.direction==='above'?'At or above (>=)':'At or below (<=)'),
   ui.text('ALERT_VALUE','Threshold: '+fmt(draft.threshold*k)+' '+u),ui.text('ALERT_MINUS','- '+fmt(increment)+' '+u),ui.text('ALERT_PLUS','+ '+fmt(increment)+' '+u),
   ui.text('ALERT_STEP','Adjustment step / '+fmt(increment)+' '+u),ui.text('ALERT_HYST','Reset margin / '+fmt(draft.hysteresis*k)+' '+u),
   ui.text('ALERT_AUDIO',o.recorded?'Recorded replay: automatic sound disabled':sound.status),ui.text('ALERT_TEST',o.testing()?'Stop sound test':'Test sound / 3 s')]);
 }
 async function open(channel,returnTo){
  if(!profile.channels[channel])return;id=channel;unit=model.mixtureUnit;back=returnTo||'MAIN';const c=profile.channels[id];increment=step(c,unit);
  const sample=ctl.latest&&ctl.latest[id],current=ctl.fresh()&&freshSample(c,sample,o.now(),ctl.lastReceived)?sample.value:0;
  draft=Object.assign({},alerts.get(id)||{enabled:false,direction:'above',threshold:Number((current*scale(c,unit)).toFixed(3))/scale(c,unit),hysteresis:increment/scale(c,unit)});
  await ui.open('ALERT');await render();
 }
 async function picker(){
  const ids=model.visible();await ui.text('WARNINGS_INFO','Selected gauges / page '+(model.page+1)+' of '+model.pages());
  for(let i=0;i<8;i++){const c=profile.channels[ids[i]],r=c&&alerts.get(c.index);await ui.text('WARNING_PICK_'+i,c?P.NAMES[c.index]+(r&&r.enabled?' / ON':' / OFF'):'--');await ui.enabled('WARNING_PICK_'+i,!!c);}
  await ui.enabled('WARNINGS_PAGE',model.pages()>1);
 }
 async function leave(){o.test(false);await ui.open(back);if(back==='WARNINGS')await picker();else await o.dashboard();}
 ui.onClick('MENU_ALERTS',safe(async()=>{await ui.open('WARNINGS');await picker();}));
 for(let i=0;i<8;i++)ui.onClick('WARNING_PICK_'+i,safe(()=>open(model.visible()[i],'WARNINGS')));
 ui.onClick('WARNINGS_PAGE',safe(async()=>{model.move(1);await picker();}));ui.onClick('WARNINGS_BACK',safe(()=>ui.open('MENU')));
 ui.onClick('ALERT_ENABLED',safe(async()=>{draft.enabled=!draft.enabled;await render();}));
 ui.onClick('ALERT_DIRECTION',safe(async()=>{draft.direction=draft.direction==='above'?'below':'above';await render();}));
 for(const pair of [['MINUS',-1],['PLUS',1]])ui.onClick('ALERT_'+pair[0],safe(async()=>{const k=scale(profile.channels[id],unit);draft.threshold=Math.max(-1e9,Math.min(1e9,Number((draft.threshold*k+pair[1]*increment).toFixed(6))/k));await render();}));
 ui.onClick('ALERT_STEP',safe(async()=>{increment=STEPS[(STEPS.indexOf(increment)+1)%STEPS.length];await render();}));
 ui.onClick('ALERT_HYST',safe(async()=>{const k=scale(profile.channels[id],unit),values=[0,1,2,5,10],n=draft.hysteresis*k/increment,at=values.findIndex(v=>Math.abs(v-n)<1e-6);draft.hysteresis=values[(at+1)%values.length]*increment/k;await render();}));
 ui.onClick('ALERT_TEST',safe(async()=>{o.test(!o.testing());await render();}));
 ui.onClick('ALERT_MUTE',safe(async()=>{alerts.silence(id);o.test(false);sound.update(false);await render();}));
 ui.onClick('ALERT_SAVE',safe(async()=>{alerts.save(id,draft);await leave();}));ui.onClick('ALERT_BACK',safe(leave));
 ctx.loop('ALERT',2,render);
 return {open,render,picker};
}
module.exports={installAlertEditor};
