'use strict';
const {NAMES}=require('./presentation');
function installGaugeOrder(ui,model,onDone,onError){
 let selected=null,page=0;
 const pages=()=>Math.max(1,Math.ceil(model.selected.length/4));
 const safe=fn=>async()=>{try{await fn();}catch(e){onError(e);}};
 async function render(){
  if(!model.selected.includes(selected))selected=model.selected.length?model.selected[0]:null;
  page=Math.max(0,Math.min(page,pages()-1));
  const index=model.selected.indexOf(selected),updates=[];
  updates.push(ui.text('ORDER_STATUS',index<0?'No gauges selected. Add gauges first.':(index+1)+' / '+model.selected.length+' - '+NAMES[selected]+' / Saved automatically'));
  for(let i=0;i<4;i++){
   const pos=page*4+i,id=model.selected[pos],exists=id!==undefined;
   updates.push(ui.text('ORDER_'+i,exists?(pos+1)+'. '+NAMES[id]:'-'),ui.enabled('ORDER_'+i,exists),ui.checked('ORDER_'+i,exists&&id===selected));
  }
  updates.push(ui.enabled('ORDER_EARLIER',index>0),ui.enabled('ORDER_LATER',index>=0&&index<model.selected.length-1),
   ui.enabled('ORDER_PREV',page>0),ui.enabled('ORDER_NEXT',page<pages()-1),
   ui.text('ORDER_PREV','Previous / '+(page+1)+' of '+pages()),ui.text('ORDER_NEXT','Next / '+(page+1)+' of '+pages()));
  await Promise.all(updates);
 }
 ui.onClick('VIEW_ORDER',safe(async()=>{
  if(!model.selected.includes(selected)){const first=model.selected[model.page*model.pageSize()];selected=first===undefined?model.selected[0]:first;}
  page=Math.max(0,Math.floor(model.selected.indexOf(selected)/4));await ui.open('ORDER');await render();
 }));
 for(let i=0;i<4;i++)ui.onClick('ORDER_'+i,safe(async()=>{const id=model.selected[page*4+i];if(id!==undefined)selected=id;await render();}));
 for(const pair of [['ORDER_EARLIER',-1],['ORDER_LATER',1]])ui.onClick(pair[0],safe(async()=>{
  if(model.moveSelected(selected,pair[1]))page=Math.floor(model.selected.indexOf(selected)/4);
  await render();
 }));
 ui.onClick('ORDER_PREV',safe(async()=>{page=Math.max(0,page-1);await render();}));
 ui.onClick('ORDER_NEXT',safe(async()=>{page=Math.min(pages()-1,page+1);await render();}));
 ui.onClick('ORDER_DONE',safe(onDone));
 return {render};
}
module.exports={installGaugeOrder};
