'use strict';
const {QrCode}=require('./qrcodegen');
const {C,cornerFacets}=require('./visual-theme');
let lastUrl=null,code=null;
function qr(cv,url,x,y,side){
 if(url!==lastUrl){lastUrl=url;code=url?QrCode.encodeText(url,QrCode.Ecc.MEDIUM):null;}
 if(!code)return;
 const unit=Math.floor(side/(code.size+8)),px=unit*(code.size+8),left=x+Math.floor((side-px)/2),top=y+Math.floor((side-px)/2);
 cv.fillRect(x,y,side,side,'#ffffff');
 for(let row=0;row<code.size;row++)for(let col=0;col<code.size;col++)if(code.getModule(col,row))cv.fillRect(left+(col+4)*unit,top+(row+4)*unit,unit,unit,'#000000');
}
function drawShare(cv,s){
 cv.clear(C.bg);cornerFacets(cv,cv.w-24,0,cv.w*.56/140);
 const white=C.text,muted=C.muted,blue=C.accent,amber=C.orange;
 const ready=!!s.url;
 cv.text(s.diagnostic?'Connection diagnostics':ready?'Scan to download':'Send logs to phone',32,55,42,white,{font:'bold'});
 if(ready){
  const qrSide=448,freeLeft=Math.round(cv.w*.54),freeRight=cv.w-32;
  qr(cv,s.url,Math.round((freeLeft+freeRight-qrSide)/2),Math.round((cv.h-qrSide)/2),qrSide);
  cv.text('1',34,137,32,blue,{font:'bold'});cv.text(s.demo?'Preview on this computer':s.networkMode==='phone'?'Keep your phone hotspot on':'Connect phone to the car Wi-Fi',85,137,32,white);
  cv.text('2',34,213,32,blue,{font:'bold'});cv.text('Scan this QR with your camera',85,213,32,white);
  cv.text('3',34,289,32,blue,{font:'bold'});cv.text(s.diagnostic?'Download Logger-diagnostics.json':'Choose a recording and download CSV',85,289,32,white);
  const seconds=Math.ceil(s.remaining/1000);const time=Math.floor(seconds/60)+':'+('0'+seconds%60).slice(-2);
  cv.text((s.diagnostic?'No VIN or trip data':s.count+' saved')+'  /  Expires in '+time,32,376,28,blue);
  cv.text(s.downloads?'Files sent: '+s.downloads+' - check phone Downloads':'Keep this screen open until the download finishes',32,427,26,muted);
  cv.text(s.demo?'DEMO / loopback only / no vehicle data':s.url.split('/').slice(0,3).join('/')+(s.networkMode==='phone'?' / Phone hotspot':' / Car Wi-Fi'),32,484,24,muted);
 }else{
  const messages={starting:['Preparing download...','Please wait'],empty:['No saved recordings yet','Record a log and press Stop, then open this page again'],
   wifi:['Connect MGU to your phone hotspot','Use the Store Wi-Fi connection, then press New QR'],expired:['The download link has expired','Press New QR to start another 10-minute session'],
   closed:['Sharing is off',s.diagnostic?'Press New QR for a new snapshot':'Press New QR to share your saved recordings'],port:['Download service is busy','Close the other sharing session and press New QR'],
   error:['Download service unavailable','Check that Logger Log Transfer is installed in MGU Store']};
  const m=messages[s.status]||messages.error;
  cv.text(m[0],32,210,40,s.status==='starting'?blue:amber,{font:'bold'});
  cv.text(m[1],32,280,29,muted);
  cv.text(s.diagnostic?'Diagnostics works without a trip recording':'CSV files stay saved on the MGU',32,476,25,muted);
 }
 return cv;
}
module.exports={drawShare,qr};
