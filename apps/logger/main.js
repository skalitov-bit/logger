'use strict';
const path=require('path');
const mgu=require('./kit/mgu');
const {MhdTransport,monotonicMs}=require('./mhd-transport');
const {SessionRecorder}=require('./session-recorder');
const {LiveController}=require('./live-controller');
const {support}=require('./health');
const {DisplayModel}=require('./display-model');
const {installGaugeOrder}=require('./gauge-order');
const {GaugeAlerts}=require('./gauge-alerts');
const {AlertSound}=require('./alert-sound');
const {installAlertEditor}=require('./alert-editor');
const {screenState:fuelQualityScreen}=require('./fuel-quality');
const {FuelLabels,PRESETS:FUEL_PRESETS}=require('./fuel-labels');
const {profile}=require('./channels');
const {ExtendedSignals}=require('./extended-channels');
const {Adjustments}=require('./adjustments');
const {drawDashboard}=require('./dashboard');
const {drawLiveChart}=require('./live-chart');
const {LogShare}=require('./log-share');
const {drawShare}=require('./share-view');
const P=require('./presentation');
const Profiles=require('./dme-profiles');
const {menuBanner,menuBackdrop}=require('./visual-theme');
const {installGpuInterface,W:GPU_WIDTH}=require('./gpu-interface');
mgu.run({async start(ctx){
 const gpuUi=installGpuInterface(ctx);
 const rec=new SessionRecorder(path.join(ctx.dataDir,'logs'),{source:ctx.telemetrySource});
 const share=new LogShare(rec,ctx.shareOptions);
 const model=new DisplayModel(path.join(ctx.dataDir,'display-channels.json'));
 const allIds=profile.channels.map(c=>c.index);
 const logging=new DisplayModel(path.join(ctx.dataDir,'logging-channels.json'),allIds);
 if(!logging.selected.length)logging.selected=allIds.slice();
 let showAll=false,logAll=false,logPage=0,logReturn='MENU',logList=[],sharingDiagnostics=false;
 function warningIds(){return model.selected.filter(id=>alerts.rules[id]&&alerts.rules[id].enabled);}
 function plan(){
  const priority=warningIds();
  const ids=model.visible().concat(priority,rec.active?logging.selected:[]);
  return {ids:Array.from(new Set(ids)),priority};
 }
 const fuel=new FuelLabels(path.join(ctx.dataDir,'slot-fuel.json'));
 let fuelSlot=1,fuelDraft=null;
 const recorded=ctx.telemetrySource&&ctx.telemetrySource.type==='recorded';
 const alerts=new GaugeAlerts(path.join(ctx.dataDir,'gauge-warnings.json'));
 const sound=new AlertSound(ctx.signals);let soundTestUntil=0;
 const extra=new ExtendedSignals(recorded?null:ctx.signals,monotonicMs,ctx.log);
 let shuttingDown=false,promptReturn='MAIN';
 const ctl=new LiveController({recorder:rec,autoReconnect:!recorded,healthFile:recorded?null:path.join(ctx.dataDir,'connection-events.json'),
  onProfile:identity=>{
   const key=identity.profileId||'unknown';model.useProfile(key);logging.useProfile(key,allIds);
   if(!logging.selected.length)logging.selected=allIds.slice();
  },
  recordIds:()=>logging.selected.slice(),extendedSource:extra,minimumCycleMs:ctx.spec.config.minimumCycleMs,
  onError:message=>ctx.log.warn(message),
  onSample:()=>{try{checkWarnings();}catch(e){sound.update(false);ctx.log.warn('Gauge warning: '+e.message);}},
  onRecordingSaved:metadata=>{Promise.resolve().then(async()=>{
   if(shuttingDown||rec.active||ctx.ui.isVisible('SHARE'))return;
   promptReturn=gpuUi.screen;
   await text('SAVED_SUMMARY',P.duration(metadata.durationMs)+' / '+metadata.rows+' rows saved'+(/^transport error/.test(metadata.reason)?' / connection interrupted':''));
   await ctx.ui.open('SAVED');
  }).catch(failure);},
  createTransport:override=>new MhdTransport(ctx.signals,{adjustments:true,plan,skipDids:override&&override.skipDids,batch:!recorded&&(!override||override.batch!==false),
   onPending:(key,started)=>{ctl.health.pending={key,started};},onRequest:(key,ms,e)=>ctl.health.request(key,ms,e),extended:!recorded&&(!override||override.extended!==false)})});
 function available(id){return !ctl.running||support(ctl,id)==='supported';}
 model.filter=id=>showAll||available(id);
 function presetIds(i){
  const ids=P.PRESETS[i].ids;
  if(i===0&&!showAll&&!available(16)&&available(47))return ids.map(id=>id===16?47:id);
  return model.listed(ids);
 }
 function channelLabel(id){
  const state=support(ctl,id);
  return P.NAMES[id]+' / '+(state==='unknown'?'offline':state==='supported'?ctl.health.label(id):state);
 }
 function recordLabel(){return 'Recording '+logging.selected.length+' CSV channels';}
 const adj=new Adjustments(ctl,{audit:e=>ctx.log.info('MHD adjustment '+JSON.stringify(e))});
 const cache={};let autoAttempted=false,recordBusy=false,notice='',noticeUntil=0,adjustNote='',adjustUntil=0,adjustFeature=null,lastPaint=0;
 function memo(key,v,fn){if(cache[key]===v)return Promise.resolve();cache[key]=v;return fn();}
 const text=(id,v)=>memo(id,v,()=>ctx.ui.text(id,v));
 const enabled=(id,v)=>memo(id+':enabled',v,()=>ctx.ui.enabled(id,v));
 const checked=(id,v)=>memo(id+':checked',v,()=>ctx.ui.checked(id,v));
 const cells=(id,left,right)=>memo(id,left+'|'+right,()=>ctx.ui.cells(id,0,{Text1stCol:left,Text2ndCol:right}));
 function tell(s){notice=s;noticeUntil=Date.now()+8000;}
 function failure(e){ctx.log.warn(String(e&&e.stack||e));tell(P.friendlyError(e.message));}
 const safe=fn=>async()=>{try{return await fn();}catch(e){failure(e);}};
 function elapsed(){return rec.active?monotonicMs()-rec.t0:rec.metadata&&rec.metadata.durationMs||0;}
 async function connect(){autoAttempted=true;try{await ctl.connect();}catch(e){failure(e);}}
 async function dashboard(){await ctx.ui.open('MAIN');lastPaint=0;await renderDashboard();}
 async function renderDashboard(){
  // The renderer clock moves time continuously. Telemetry and recording keep
  // their own cadence; no synthetic measurements are added between replies.
  if(!gpuUi.enabled()&&Date.now()-lastPaint<240)return;lastPaint=Date.now();
  const warningIds=Object.keys(alerts.active);
  const activeNotice=warningIds.length?'WARNING: '+warningIds.map(id=>P.NAMES[id]).join(', '):Date.now()<noticeUntil?notice:ctl.recordError?P.friendlyError(ctl.recordError):'';
  const viewport=ctx.spec.screens.find(s=>s.name==='MAIN').viewport;
  const draw=model.mode==='chart'?drawLiveChart:drawDashboard;
  gpuUi.gaugeIds=model.mode==='tiles'?model.visible():null;
  const cv=draw(ctx.canvas(viewport.w,viewport.h),{connection:ctx.telemetryLabel?ctx.telemetryLabel():P.connection(ctl),recording:rec.active,elapsed:P.duration(elapsed()),
   ids:model.visible(),hasSelection:model.selected.length>0,values:ctl.latest,fresh:ctl.displayFresh(),rateLabel:id=>ctl.running?ctl.health.label(id):'-- Hz',history:ctl.history,now:monotonicMs(),page:model.page,pages:model.pages(),notice:activeNotice,windowMs:model.windowMs,mixtureUnit:model.mixtureUnit,showSet:gpuUi.enabled(),alerts});
  ctl.health.painted=monotonicMs();
  await Promise.all([ctx.ui.image('DASH_GFX',cv),text('DASH_REC',recordBusy?'Wait...':rec.active?'Stop':'Record'),
   text('DASH_VIEW',model.mode==='chart'?'Gauge tiles':'Live chart'),
   enabled('DASH_REC',!recordBusy),enabled('DASH_PAGE',model.pages()>1)]);
 }
 async function toggleRecord(){
  if(recordBusy)return;recordBusy=true;
  try{
   if(rec.active){ctl.stopRecording('manual');tell(ctl.recordError?P.friendlyError(ctl.recordError):'Recording saved');}
   else{await ctl.startRecording(900000);tell(recordLabel());}
  }finally{recordBusy=false;lastPaint=0;}
 }
 async function renderMenu(){await Promise.all([
  text('MENU_STATUS',(ctx.telemetryLabel?ctx.telemetryLabel():P.connection(ctl)).text+' / '+(rec.active?'Recording '+P.duration(elapsed()):'Recording off')),
  text('MENU_DASH','Gauge tiles'+(model.mode==='tiles'?' [active]':'')),
  text('MENU_CHART','Live chart'+(model.mode==='chart'?' [active]':'')),
  text('MENU_UNITS',mixtureLabel()),text('MENU_WINDOW','Chart window / '+model.windowMs/1000+' s')]);}
 function mixtureLabel(){return 'Lambda / AFR units: '+(model.mixtureUnit==='afr'?'AFR (MHD)':'Lambda');}
 async function renderView(){
  await text('VIEW_UNITS',mixtureLabel());
  await text('VIEW_FILTER',showAll?'Show supported only':'Show all channels');
  await text('VIEW_STATUS',model.selected.length+' gauges selected / '+model.listed(model.selected).length+' shown / '+model.pages()+' pages');
  const first=model.listed(model.selected).slice(0,model.pageSize()).map(id=>P.NAMES[id]);
  await text('VIEW_SELECTION',first.length?'First page: '+first.join(', ')+(model.listed(model.selected).length>first.length?' / +'+(model.listed(model.selected).length-first.length)+' on next pages':''):model.selected.length?'No supported gauges selected. Tap Show all channels.':'No gauges selected. Check a set or choose individual channels.');
  for(let i=0;i<P.PRESETS.length;i++){
   const p=P.PRESETS[i],ids=presetIds(i),count=ids.filter(id=>model.selected.includes(id)).length;
   await Promise.all([text('PRESET_'+i,p.name+(i===0&&ids.includes(47)?' + Lambda target':'')+' / '+count+' of '+ids.length),checked('PRESET_'+i,!!ids.length&&count===ids.length),enabled('PRESET_'+i,!!ids.length)]);
  }
  await text('VIEW_BACK','Done / show '+model.listed(model.selected).length+' gauges');
 }
 async function renderGroups(){
  await text('GROUP_STATUS',model.selected.length+' selected / '+model.listed(allIds).length+' listed');
  await text('GROUP_FILTER',showAll?'Show supported only':'Show all channels');
  await text('GROUP_ALL','Select listed channels');
  for(let i=0;i<P.GROUPS.length;i++){const g=P.GROUPS[i];const ids=model.listed(g.ids);await text('GROUP_'+i,g.name+' / '+ids.filter(id=>model.selected.includes(id)).length+' of '+ids.length);await enabled('GROUP_'+i,!!ids.length);}
 }
 async function renderPicker(){
  const channels=model.picker();
  await text('PICK_STATUS',model.selected.length+' selected / '+P.GROUPS[model.group].name+' / '+(model.pickerPage+1)+' of '+model.pickerPages());
  for(let i=0;i<4;i++){
   const c=channels[i];await Promise.all([text('PICK_'+i,c?channelLabel(c.index):''),checked('PICK_'+i,!!c&&model.selected.includes(c.index)),enabled('PICK_'+i,!!c)]);
  }
  await Promise.all([enabled('PICK_PREV',model.pickerPage>0),enabled('PICK_NEXT',model.pickerPage<model.pickerPages()-1)]);
 }
 function listLogging(){
  logList=allIds.filter(id=>logAll||available(id));logPage=0;
 }
 function saveLogging(ids){
  if(rec.active||recordBusy)return;
  if(!ids.length){tell('Select at least one logging channel');return;}
  logging.set(ids);
 }
 async function renderLogging(){
  if(!logAll&&logList.join()!==allIds.filter(available).join())listLogging();
  const locked=rec.active||recordBusy,pages=Math.max(1,Math.ceil(logList.length/4));
  const status=locked?'Stop recording to edit':!logList.length?'No channels / show all':Date.now()<noticeUntil&&notice.indexOf('Select at least')===0?notice:logging.selected.length+' CSV channels / '+logList.length+' listed';
  await text('LOG_STATUS',status+' / '+(logPage+1)+' of '+pages);
  for(let i=0;i<4;i++){
   const id=logList[logPage*4+i],key='LOG_'+i;
   await Promise.all([text(key,id===undefined?'':channelLabel(id)),checked(key,logging.selected.includes(id)),enabled(key,!locked&&id!==undefined)]);
  }
  await Promise.all([text('LOG_FILTER',logAll?'Show supported only':'Show all channels'),enabled('LOG_PREV',logPage>0),enabled('LOG_NEXT',logPage<pages-1),
   enabled('LOG_VISIBLE',!locked&&model.selected.length>0),enabled('LOG_ALL',!locked&&logList.length>0),enabled('LOG_RESET',!locked)]);
 }
 function openLogging(from){return safe(async()=>{logReturn=from;listLogging();await ctx.ui.open('LOGGING');await renderLogging();});}
 ctx.ui.onClick('MENU_LOGGING',openLogging('MENU'));ctx.ui.onClick('SESSION_CHANNELS',openLogging('SESSION'));
 for(let i=0;i<4;i++)ctx.ui.onClick('LOG_'+i,safe(async()=>{
  const id=logList[logPage*4+i],ids=logging.selected;
  if(id!==undefined)saveLogging(ids.includes(id)?ids.filter(n=>n!==id):ids.concat(id));await renderLogging();
 }));
 for(const key of ['PREV','NEXT','FILTER','ALL','RESET','VISIBLE'])ctx.ui.onClick('LOG_'+key,safe(async()=>{
  if(key==='PREV')logPage=Math.max(0,logPage-1);
  if(key==='NEXT')logPage=Math.min(Math.max(0,Math.ceil(logList.length/4)-1),logPage+1);
  if(key==='FILTER'){logAll=!logAll;listLogging();}
  if(key==='ALL')saveLogging(logList);
  if(key==='RESET')saveLogging(allIds);
  if(key==='VISIBLE')saveLogging(model.selected);
  await renderLogging();
 }));
 ctx.ui.onClick('LOG_DONE',safe(async()=>{await ctx.ui.open(logReturn);await (logReturn==='SESSION'?renderSession():renderMenu());}));
 ctx.loop('LOGGING',1,renderLogging);ctx.loop('GROUPS',1,renderGroups);ctx.loop('VIEW',1,renderView);ctx.loop('CHANNELS',1,renderPicker);
 for(const key of ['VIEW','GROUP'])ctx.ui.onClick(key+'_FILTER',safe(async()=>{showAll=!showAll;model.page=0;await (key==='VIEW'?renderView():renderGroups());}));
 let searchDigits='',searchPage=0,searchFrom='VIEW',matches=[];
 function digits(name){return name.toUpperCase().replace(/[^A-Z]/g,'').split('').map(ch=>'22233344455566677778889999'[ch.charCodeAt(0)-65]).join('');}
 async function renderSearch(){
  const forLog=searchFrom==='LOGGING',selection=forLog?logging:model;
  matches=allIds.filter(id=>((forLog?logAll:showAll)||available(id))&&digits(P.NAMES[id]+' '+profile.channels[id].name).includes(searchDigits));
  if(searchPage*2>=matches.length)searchPage=0;
  await text('SEARCH_STATUS',(searchDigits||'Type one digit per letter, e.g. BOOST = 26678')+' / '+matches.length+' matches');
  for(let i=0;i<2;i++){
   const id=matches[searchPage*2+i],key='FOUND_'+i;
   await Promise.all([text(key,id===undefined?'':channelLabel(id)),checked(key,selection.selected.includes(id)),enabled(key,id!==undefined&&(!forLog||!rec.active&&!recordBusy))]);
  }
  await enabled('SEARCH_NEXT',matches.length>2);await enabled('SEARCH_DEL',!!searchDigits);
 }
 for(const prefix of ['LOG','VIEW'])ctx.ui.onClick(prefix+'_SEARCH',safe(async()=>{
  searchFrom=prefix==='LOG'?'LOGGING':'VIEW';searchDigits='';searchPage=0;await ctx.ui.open('SEARCH');await renderSearch();
 }));
 for(let i=2;i<=9;i++)ctx.ui.onClick('KEY_'+i,safe(async()=>{searchDigits=(searchDigits+i).slice(0,20);searchPage=0;await renderSearch();}));
 for(let i=0;i<2;i++)ctx.ui.onClick('FOUND_'+i,safe(async()=>{
  const id=matches[searchPage*2+i];if(id===undefined)return;
  if(searchFrom==='VIEW')model.toggle(id);
  else saveLogging(logging.selected.includes(id)?logging.selected.filter(n=>n!==id):logging.selected.concat(id));
  await renderSearch();
 }));
 ctx.ui.onClick('SEARCH_DEL',safe(async()=>{searchDigits=searchDigits.slice(0,-1);searchPage=0;await renderSearch();}));
 ctx.ui.onClick('SEARCH_NEXT',safe(async()=>{searchPage++;await renderSearch();}));
 ctx.ui.onClick('SEARCH_DONE',safe(async()=>{await ctx.ui.open(searchFrom);await (searchFrom==='VIEW'?renderView():renderLogging());}));
 let statsPage=0,statsReturn='SESSION',statsData=null;
 async function renderStats(){
  const m=statsData,rates=m.channelRates,ids=m.recordedIds,pages=Math.ceil(ids.length/4);
  statsPage=Math.max(0,Math.min(statsPage,pages-1));
  await text('STATS_STATUS','Unique samples / intervals in ms / '+(statsPage+1)+' of '+pages);
  for(let i=0;i<4;i++){
   const id=ids[statsPage*4+i],r=rates[id];
   let row='';
   if(r){
    const missing=Object.keys(r.missing).map(key=>key+' '+r.missing[key]).join(', ');
    const pair=Object.keys(m.pairSkewMs).find(k=>k.split('-')[0]===String(id));
    row=P.NAMES[id]+' / '+r.count+' / '+(r.hz===null?'--':r.hz)+' Hz / P95 '+(r.p95Ms===null?'--':r.p95Ms)+' / max '+(r.maxGapMs===null?'--':r.maxGapMs)+(pair?' / target mean gap '+m.pairSkewMs[pair].meanMs:'')+(missing?' / '+missing:'');
   }
   await text('STATS_'+i,row);
  }
  await enabled('STATS_PREV',statsPage>0);await enabled('STATS_NEXT',statsPage+1<pages);
 }
 for(const from of ['SAVED','SESSION'])ctx.ui.onClick(from+'_STATS',safe(async()=>{
  if(!rec.metadata||!rec.metadata.channelRates)return;
  statsPage=0;statsReturn=from;statsData=rec.metadata;await ctx.ui.open('STATS');await renderStats();
 }));
 ctx.ui.onClick('STATS_PREV',safe(async()=>{statsPage--;await renderStats();}));
 ctx.ui.onClick('STATS_NEXT',safe(async()=>{statsPage++;await renderStats();}));
 ctx.ui.onClick('STATS_DONE',safe(async()=>{await ctx.ui.open(statsReturn);if(statsReturn==='SESSION')await renderSession();}));
 const adjustmentScreens=['ADJUST','MAPS','FLAPS','COOLING'];
 function adjStatus(screen){
  if(adj.applying)return 'Applying setting...';
  const feature={MAPS:'map',FLAPS:'flap',COOLING:'cooling'}[screen];
  if(feature){const status=adj.status(feature);if(!status.available)return status.message;if(feature===adjustFeature&&Date.now()<adjustUntil)return adjustNote;return 'Available / current setting read from DME';}
  if(adj.busy||ctl.connecting)return 'Checking each control...';
  if(adj.view())return ['map','flap','cooling'].filter(key=>adj.status(key).available).length+' of 3 controls available';
  return adj.status('map').message;
 }
 async function renderAdjust(screen){
  const s=adj.view(),updates=[text(screen+'_STATUS',adjStatus(screen))];
  if(screen==='ADJUST'){
   updates.push(cells('ADJ_MAPS','Engine map',adj.status('map').available?fuel.slotLabel(s.map):adj.status('map').message));
   updates.push(cells('ADJ_FLAPS','Exhaust flap',adj.status('flap').available?P.FLAPS[s.flap]:adj.status('flap').message));
   updates.push(cells('ADJ_COOLING','Maximum cooling',adj.status('cooling').available?(s.cooling?'On':'Off'):adj.status('cooling').message));
   updates.push(enabled('ADJ_REFRESH',!adj.busy));
  }else{
   const key=screen==='MAPS'?'map':screen==='FLAPS'?'flap':'cooling';
   const available=adj.status(key).available;
   const current=!available?'':key==='map'?'Active: '+fuel.slotLabel(s.map):key==='flap'?'Active: '+P.FLAPS[s.flap]:'Active: '+(s.cooling?'Maximum cooling':'Normal cooling');
   updates.push(text(screen+'_CURRENT',current));
   const buttons=screen==='MAPS'?[1,2,3,4]:screen==='FLAPS'?[0,1,2]:[0,1];
   buttons.forEach(v=>{
    const id=key==='map'?'MAP_'+v:key==='flap'?'FLAP_'+v:'COOL_'+v;
    let label=key==='map'?fuel.slotLabel(v):key==='flap'?['Automatic - vehicle control','Open','Closed'][v]:['Off - normal cooling','On - maximum cooling'][v];
    if(available&&s[key]===v)label+=' [active]';
    updates.push(text(id,label));
    const canCool=key!=='cooling'||v===0||(ctl.fresh()&&ctl.latest[15].value>500);
    updates.push(enabled(id,available&&!adj.applying&&canCool));
   });
   if(screen==='COOLING')updates.push(text('COOLING_HELP',!available?'':ctl.fresh()&&ctl.latest[15].value>500?'Extra cooling while the engine is running':'Start the engine to enable maximum cooling'));
   if(screen==='MAPS')for(let slot=1;slot<=4;slot++)updates.push(text('MAP_FUEL_'+slot,'Edit fuel for slot '+slot));
  }
  await Promise.all(updates);
 }
 async function refreshAdjust(){try{await adj.refresh();}catch(e){adjustNote=P.friendlyError(e.message);adjustUntil=Date.now()+8000;ctx.log.warn(e.message);}}
 async function renderFuelQuality(){
  const s=fuelQualityScreen(ctl.fuelQuality,ctl.fresh());
  await Promise.all([text('QUALITY_RON',s.estimate),text('QUALITY_TIME',s.time),text('QUALITY_COUNTS',s.counts),...s.entries.map((v,i)=>text('QUALITY_ENTRY_'+i,v)),text('QUALITY_TILE',model.selected.includes(65)?'RON gauge selected':'Add estimated RON gauge')]);
 }
 async function renderFuel(){
  const preset=FUEL_PRESETS.find(p=>p.id===fuelDraft);
  await Promise.all([text('FUEL_SLOT','Fuel for slot '+fuelSlot),text('FUEL_VALUE','Selected: '+(preset?preset.label:'Not set')),
   ...FUEL_PRESETS.map(p=>checked('FUEL_'+p.id,p.id===fuelDraft))]);
 }
 async function openFuel(slot){fuelSlot=slot;fuelDraft=fuel.get(slot);await renderFuel();await ctx.ui.open('FUEL');}
 async function closeFuel(){await renderAdjust('MAPS');await ctx.ui.open('MAPS');}
 async function openAdjust(screen){await ctx.ui.open(screen);await renderAdjust(screen);if(!adj.fresh())await refreshAdjust();await renderAdjust(screen);}
 function applyAdjust(screen,key,value){return safe(async()=>{
  adjustFeature=key;
  try{await adj.apply(key,value);adjustNote=P.outcome(adj.note);adjustUntil=Date.now()+8000;}
  catch(e){adjustNote=P.friendlyError(e.message);adjustUntil=Date.now()+8000;ctx.log.warn(e.message);}
  await renderAdjust(screen);
 });}
 async function renderSession(){
  const status=rec.active?recordLabel():rec.metadata?(rec.metadata.complete?'Last recording saved':'Recording stopped - check storage'):'No recordings in this session';
  await Promise.all([text('SESSION_STATUS',status),cells('SESSION_TIME','Duration',P.duration(elapsed())),cells('SESSION_ROWS','Samples',String(rec.rows||0)),
   text('SESSION_RECORD',rec.active?'Stop and save':'Start recording'),enabled('SESSION_RECORD',!recordBusy),
   enabled('SESSION_STATS',!!(rec.metadata&&rec.metadata.channelRates)),text('SESSION_SHARE','Send logs to phone / QR')]);
 }
 async function renderShare(){
  const view=share.view();
  const canvas=gpuUi.enabled()?ctx.canvas(GPU_WIDTH,656):ctx.canvas(1600,520);
  await Promise.all([ctx.ui.image('SHARE_GFX',drawShare(canvas,view)),enabled('SHARE_NEW',!share.busy),enabled('SHARE_CLOSE',!!share.url||share.busy)]);
 }
 async function startShare(){
  const report=sharingDiagnostics?ctl.health.report(ctl,{version:ctx.spec.version,replay:!!recorded,gauges:model.selected,visible:model.visible(),logging:logging.selected,warnings:warningIds(),recording:rec.active}):null;
  const task=share.start(report);await renderShare();await task;if(ctx.ui.isVisible('SHARE'))await renderShare();}
 async function renderConnection(){
  const s=ctx.telemetryLabel?ctx.telemetryLabel():P.connection(ctl);
  const ext=ctl.transport&&ctl.transport.extendedStatus;
  const detail='Logger '+ctx.spec.version+' / '+(Profiles.summary(ctl.identity)||'DME profile not identified');
  const did=ctl.identity&&ctl.identity.profileMode==='did';
  const scan=did?' / '+(ctl.transport&&ctl.transport.diagnostic?'Batch: '+ctl.transport.diagnostic.batch:'single')+' / Full scan: '+(ctl.diagnosticScanMs>0?(ctl.diagnosticScanMs/1000).toFixed(1)+' s':'measuring'):'';
  const engine=ctl.latest&&ctl.latest[54],engineStatus=engine&&engine.status==='valid'&&monotonicMs()-engine.receivedMs<=profile.channels[54].maxAgeMs?['engine off','starting','engine running'][engine.value]:'';
  const supported=ext?Object.keys(ext).filter(k=>ext[k]==='supported').length:0;
  const counts=did?supported+' diagnostic DIDs available':ctl.identity&&ctl.identity.profileMode==='mhd'?'47 MHD channels + '+supported+' optional DIDs':'MGU signals';
  const diagnostic=ctl.running?(engineStatus?'MGU: '+engineStatus+' / ':'')+ctl.rate().toFixed(1)+(did?' snapshots/s':' cycles/s')+scan+' / '+counts+' / '+s.detail+(ctl.extensionWarning?' / Optional reads disabled: '+ctl.extensionWarning:''):s.detail;
  await Promise.all([text('CONNECTION_STATUS',s.text),text('CONNECTION_DETAIL',detail),text('CONNECTION_DIAGNOSTIC',diagnostic),text('CONNECTION_RATE',ctl.minimumCycleMs===25?'Polling: fast (25 ms minimum)':'Polling: normal (100 ms minimum)'),text('CONNECTION_START',/^Error/.test(ctl.state)?'Reconnect':'Connect'),
   enabled('CONNECTION_START',!ctl.running&&!ctl.connecting),enabled('CONNECTION_STOP',ctl.running||!!ctl.connecting||!!ctl.retryAt)]);
 }
 const open=(screen,render)=>safe(async()=>{await ctx.ui.open(screen);if(render)await render();});
 const alertEditor=installAlertEditor(ctx,model,alerts,ctl,sound,{now:monotonicMs,dashboard,failure,recorded,
  testing:()=>Date.now()<soundTestUntil,test:on=>{soundTestUntil=on?Date.now()+3000:0;if(!on)sound.update(false);}});
 gpuUi.gaugeSet=id=>alertEditor.open(id,'MAIN');
 function checkWarnings(){
  alerts.update(ctl.latest,model.selected,monotonicMs(),ctl.lastReceived,ctl.displayFresh());
  sound.update(!shuttingDown&&!recorded&&(alerts.audible()||Date.now()<soundTestUntil));
 }
 const warningTimer=setInterval(()=>{try{checkWarnings();}catch(e){sound.update(false);ctx.log.warn('Gauge warning: '+e.message);}},100);
 if(warningTimer.unref)warningTimer.unref();
 function stopWarnings(){clearInterval(warningTimer);soundTestUntil=0;alerts.reset();sound.close().catch(e=>ctx.log.warn('Sound shutdown: '+e.message));}
 ctx.ui.onClick('DASH_REC',safe(toggleRecord));
 ctx.ui.onClick('DASH_PAGE',safe(async()=>{model.move(1);lastPaint=0;await renderDashboard();}));
 ctx.ui.onClick('DASH_VIEW',safe(async()=>{model.setMode(model.mode==='chart'?'tiles':'chart');lastPaint=0;await renderDashboard();}));ctx.ui.onClick('DASH_MENU',open('MENU',renderMenu));
 ctx.ui.onClick('MENU_DASH',safe(async()=>{model.setMode('tiles');await dashboard();}));ctx.ui.onClick('MENU_VIEW',open('VIEW',renderView));
 ctx.ui.onClick('MENU_CHART',safe(async()=>{model.setMode('chart');await dashboard();}));
 ctx.ui.onClick('MENU_UNITS',safe(async()=>{model.toggleMixtureUnit();lastPaint=0;await renderMenu();}));
 ctx.ui.onClick('VIEW_UNITS',safe(async()=>{model.toggleMixtureUnit();lastPaint=0;await renderView();}));
 ctx.ui.onClick('MENU_WINDOW',safe(async()=>{model.cycleWindow();await renderMenu();}));
 ctx.ui.onClick('MENU_QUALITY',open('QUALITY',renderFuelQuality));
 ctx.ui.onClick('QUALITY_BACK',open('MENU',renderMenu));
 ctx.ui.onClick('QUALITY_TILE',safe(async()=>{if(!model.selected.includes(65))model.set(model.selected.concat([65]));await renderFuelQuality();}));
 ctx.loop('QUALITY',1,renderFuelQuality);
 ctx.ui.onClick('MENU_ADJ',safe(()=>openAdjust('ADJUST')));ctx.ui.onClick('MENU_SESSION',open('SESSION',renderSession));ctx.ui.onClick('MENU_CONNECTION',open('CONNECTION',renderConnection));
 for(let i=0;i<P.PRESETS.length;i++)ctx.ui.onClick('PRESET_'+i,safe(async()=>{model.toggleSet(presetIds(i));model.page=0;await renderView();}));
 installGaugeOrder(ctx.ui,model,async()=>{await ctx.ui.open('VIEW');await renderView();},failure);
 ctx.ui.onClick('VIEW_CUSTOM',open('GROUPS',renderGroups));ctx.ui.onClick('VIEW_BACK',safe(dashboard));
 ctx.ui.onClick('VIEW_CLEAR',safe(async()=>{model.set([]);await renderView();}));
 for(let i=0;i<P.GROUPS.length;i++)ctx.ui.onClick('GROUP_'+i,safe(async()=>{model.setGroup(i);await ctx.ui.open('CHANNELS');await renderPicker();}));
 ctx.ui.onClick('GROUP_ALL',safe(async()=>{model.set(model.listed(allIds));await renderGroups();}));
 ctx.ui.onClick('GROUP_CLEAR',safe(async()=>{model.set([]);await renderGroups();}));ctx.ui.onClick('GROUP_DONE',open('VIEW',renderView));
 for(let i=0;i<4;i++)ctx.ui.onClick('PICK_'+i,safe(async()=>{const c=model.picker()[i];if(c)model.toggle(c.index);await renderPicker();}));
 ctx.ui.onClick('PICK_PREV',safe(async()=>{model.pickerMove(-1);await renderPicker();}));ctx.ui.onClick('PICK_NEXT',safe(async()=>{model.pickerMove(1);await renderPicker();}));
 ctx.ui.onClick('PICK_DONE',open('GROUPS',renderGroups));
 ['MAPS','FLAPS','COOLING'].forEach(s=>{ctx.ui.onClick('ADJ_'+s,safe(()=>openAdjust(s)));ctx.ui.onClick(s+'_BACK',safe(()=>openAdjust('ADJUST')));});
 ctx.ui.onClick('ADJ_REFRESH',safe(refreshAdjust));ctx.ui.onClick('ADJ_BACK',safe(dashboard));
 for(let i=1;i<=4;i++)ctx.ui.onClick('MAP_'+i,applyAdjust('MAPS','map',i));
 for(let i=1;i<=4;i++)ctx.ui.onClick('MAP_FUEL_'+i,safe(()=>openFuel(i)));
 for(const p of FUEL_PRESETS)ctx.ui.onClick('FUEL_'+p.id,safe(async()=>{fuelDraft=p.id;await renderFuel();}));
 ctx.ui.onClick('FUEL_CLEAR',safe(async()=>{fuelDraft=null;await renderFuel();}));
 ctx.ui.onClick('FUEL_SAVE',safe(async()=>{fuel.set(fuelSlot,fuelDraft);await closeFuel();}));
 ctx.ui.onClick('FUEL_BACK',safe(closeFuel));
 for(let i=0;i<3;i++)ctx.ui.onClick('FLAP_'+i,applyAdjust('FLAPS','flap',i));
 for(let i=0;i<2;i++)ctx.ui.onClick('COOL_'+i,applyAdjust('COOLING','cooling',i));
 ctx.ui.onClick('SESSION_RECORD',safe(async()=>{await toggleRecord();await renderSession();}));ctx.ui.onClick('SESSION_BACK',safe(dashboard));
 ctx.ui.onClick('SESSION_SHARE',safe(async()=>{sharingDiagnostics=false;await ctx.ui.open('SHARE');await startShare();}));
 ctx.ui.onClick('SAVED_SEND',safe(async()=>{sharingDiagnostics=false;await ctx.ui.open('SHARE');await startShare();}));
 ctx.ui.onClick('SAVED_BACK',safe(async()=>{await ctx.ui.open(promptReturn==='SAVED'?'MAIN':promptReturn);if(promptReturn==='SESSION')await renderSession();else if(promptReturn==='MAIN')await renderDashboard();}));
 ctx.ui.onClick('CONNECTION_REPORT',safe(async()=>{sharingDiagnostics=true;await ctx.ui.open('SHARE');await startShare();}));
 ctx.ui.onClick('SHARE_NEW',safe(startShare));
 ctx.ui.onClick('SHARE_CLOSE',safe(async()=>{share.close();await renderShare();}));
 ctx.ui.onClick('SHARE_BACK',safe(async()=>{share.close();await ctx.ui.open(sharingDiagnostics?'CONNECTION':'SESSION');await (sharingDiagnostics?renderConnection():renderSession());}));
 ctx.ui.onClick('CONNECTION_START',safe(connect));ctx.ui.onClick('CONNECTION_STOP',safe(async()=>{await ctl.disconnect('manual');tell('Connection stopped');await renderConnection();}));ctx.ui.onClick('CONNECTION_BACK',safe(dashboard));
 ctx.ui.onClick('CONNECTION_RATE',safe(async()=>{ctl.setMinimumCycleMs(ctl.minimumCycleMs===25?100:25);await renderConnection();}));
 ctx.loop('MAIN',4,renderDashboard);ctx.loop('MENU',1,renderMenu);ctx.loop('SESSION',1,renderSession);ctx.loop('CONNECTION',1,renderConnection);
 ctx.loop('SHARE',1,renderShare);
 adjustmentScreens.forEach(screen=>ctx.loop(screen,2,async()=>{
  if(ctl.running&&!adj.busy&&Date.now()-adj.lastRefresh>3000)await refreshAdjust();
  await renderAdjust(screen);
 }));
 ctx.ui.onVisible((name,on)=>{if(name==='SHARE'&&!on)share.close();if(name==='ALERT'&&!on){soundTestUntil=0;sound.update(false);}if(on){Object.keys(cache).forEach(k=>delete cache[k]);lastPaint=0;
  const screen=ctx.spec.screens.find(s=>s.name===name);
  if(screen&&screen.banner&&!gpuUi.enabled()){
   const decorated=ctx.ui.backdrop&&ctx.ui.backdrop(name,menuBackdrop(ctx.canvas(1600,600)));
   ctx.ui.image(screen.banner,menuBanner(ctx.canvas(1600,110),screen.title,!decorated)).catch(failure);
  }
  if(name==='MAIN'&&!autoAttempted)connect();}});
 if(ctx.ui.isVisible&&ctx.ui.isVisible('MAIN'))connect();
 ctx.app.on('shutdown',()=>{shuttingDown=true;stopWarnings();share.close();return ctl.disconnect('application shutdown');});
 process.on('exit',()=>{try{rec.stop('process exit');}catch(e){ctx.log.error(e);}});
 process.on('SIGTERM',()=>{shuttingDown=true;stopWarnings();share.close();ctl.disconnect('SIGTERM').then(()=>process.exit(0),()=>process.exit(1));});
}}).catch(()=>process.exit(1));
