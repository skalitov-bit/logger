'use strict';
// Own the app area only when the renderer can route BOTH touch and iDrive.
// Other renderers retain the native RHMI controls as an operable fallback.
class FullUiHost {
 constructor(display,ui){this.display=display;this.ui=ui;this.blocked=false;this.was=false;this.last=null;this.sent=0;
  this.timer=setInterval(()=>{if(this.active()&&this.last&&Date.now()-this.sent>=900)this.send(this.last);},500);
  if(this.timer.unref)this.timer.unref();
 }
 enabled(){const g=this.display.gpu;return !!(g&&g.ready&&g.native&&g.touch&&(!g.info||g.info.controller)&&g.screen.w===1920&&g.screen.h===720);}
 shown(){const u=this.display.ui,n=this.ui.screen;return u.isVisible(n)&&(!u.hasFocus||u.hasFocus(n));}
 active(){return this.enabled()&&!this.blocked&&this.shown();}
 place(){const d=this.display;d.place={x:84,y:0,w:1836,h:720,scale:1,ox:0,oy:0,full:true};d.gpu.place(d.place);}
 sync(){
  const d=this.display,g=d.gpu;if(!g){if(this.was)this.ui.resetInput();this.was=false;this.last=null;d.lastWords=null;return false;}
  if(!this.enabled()){
   if(this.was){this.was=false;g.grab(false);g.claim([]);this.ui.resetInput();this.last=null;d.lastWords=null;d._place();}
   return false;
  }
  const entering=!this.was;this.was=true;this.place();
  const on=this.active();g.claim(on?[{x:0,y:0,w:1836,h:720}]:[]);g.grab(on);g.show(on);
  if(!on){this.ui.resetInput();this.last=null;}
  if(on){if(entering)this.ui.invalidateImages();this.ui.requestPaint();}
  return true;
 }
 send(frame){if(!this.active())return;this.place();this.last=frame;this.sent=Date.now();this.display.gpu.frame(frame);}
 touch(phase,x,y){if(this.active())this.ui.touch(phase,x,y);}
 ccu(v){if(this.active())this.ui.ccu(v);}
 state(v){this.blocked=!!(v&&v.front===false);this.sync();}
 closed(){this.blocked=true;this.sync();}
 dispose(){clearInterval(this.timer);const g=this.display.gpu;if(g){g.grab(false);g.claim([]);}}
}
module.exports={FullUiHost};
