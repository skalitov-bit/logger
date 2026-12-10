'use strict';
// Static geometry only: never derived from time, sensor values or chart samples.
const C={bg:'#14111c',card:'#201e23',border:'#39323b',text:'#faf8f6',muted:'#bcb5bf',accent:'#ff8a08',orange:'#ffad45',red:'#ff6262',stale:'#8e8393'};
function triangle(cv,a,b,c,color){cv.quad([a,b,c,c],color);}
function facets(cv,x,y,w,h,quiet){
 const p=(a,b)=>[x+a*w,y+b*h];
 const colors=quiet?['#29202b','#3a242d','#48262d','#63302b','#7b3828','#4b252c','#35232d']:['#33212f','#70262e','#aa302d','#d34324','#ff851c','#bb3029','#622530'];
 const faces=[[[0,0],[.32,0],[.18,.74]],[[.32,0],[.52,.38],[.18,.74]],[[.32,0],[.7,0],[.52,.38]],[[.7,0],[.81,.69],[.52,.38]],[[.7,0],[1,0],[.81,.69]],[[1,0],[1,1],[.81,.69]],[[.52,.38],[.81,.69],[.65,1]]];
 faces.forEach((f,i)=>triangle(cv,p(...f[0]),p(...f[1]),p(...f[2]),colors[i]));
}
// One shared corner ornament: identical geometry, size and palette on every screen.
function cornerFacets(cv,right,top,scale=1){facets(cv,right-140*scale,top,140*scale,90*scale,true);}
function menuBackdrop(cv){
 cv.clear(0);cornerFacets(cv,cv.w-2,1,cv.w*.56/140);return cv;
}
function menuBanner(cv,title,compact=true){
 cv.clear(compact?C.bg:0);if(compact)cornerFacets(cv,cv.w-2,1);
 cv.fillRect(0,0,5,cv.h,C.accent);
 cv.text(title,30,66,40,C.text,{font:'bold'});
 cv.fillRect(0,cv.h-2,cv.w,2,C.border);return cv;
}
module.exports={C,triangle,facets,cornerFacets,menuBanner,menuBackdrop};
