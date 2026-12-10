'use strict';
const net=require('net'),{Firewall}=require('./firewall');
const MAX_LEASE=15*60*1000;
function serve(server,fw,options){
 const o=options||{},clients=new Set();let stopping=false,closing=null,idleSince=Date.now();
 const log=o.log||function(e){console.error(e.message||e);};
 function reconcile(){return fw.update(Array.from(clients).some(c=>c.open));}
 function closeClient(c){clearTimeout(c.timer);clients.delete(c);if(!clients.size)idleSince=Date.now();reconcile().catch(log);}
 server.on('connection',socket=>{
  if(stopping||clients.size>=4){socket.destroy();return;}
  const c={socket,open:false,buf:'',timer:setTimeout(()=>socket.destroy(),5000)};clients.add(c);
  socket.on('error',()=>{});socket.once('close',()=>closeClient(c));
  socket.on('data',async b=>{
   if(c.open){socket.destroy();return;} // One lease per connection, never extended by traffic.
   c.buf+=b.toString();if(c.buf.length>128){socket.destroy();return;}
   if(!c.buf.includes('\n'))return;
   let m;try{m=JSON.parse(c.buf.trim());}catch(e){socket.destroy();return;}
   if(m.cmd!=='open'||Object.keys(m).length!==1){socket.destroy();return;}
   c.open=true;clearTimeout(c.timer);c.timer=setTimeout(()=>socket.destroy(),o.ttl||MAX_LEASE);
   try{await reconcile();if(!socket.destroyed)socket.write('{"event":"ready"}\n');}
   catch(e){log(e);socket.end('{"event":"error"}\n');}
  });
 });
 const timer=setInterval(()=>{
  if(!clients.size&&o.onIdle&&Date.now()-idleSince>=30000){o.onIdle();return;}
  reconcile().catch(e=>{log(e);clients.forEach(c=>c.socket.destroy());});
 },o.checkMs||30000);
 function stop(){
  if(closing)return closing;stopping=true;clearInterval(timer);
  clients.forEach(c=>{clearTimeout(c.timer);c.socket.destroy();});clients.clear();
  server.close();closing=fw.update(false);return closing;
 }
 return {stop};
}
if(require.main===module){
 const fw=new Firewall(),server=net.createServer();
 fw.update(false).then(()=>{
  const svc=serve(server,fw,{onIdle:()=>stop()});server.listen({fd:3});
  const stop=()=>svc.stop().then(()=>process.exit(0),()=>process.exit(1));
  process.on('SIGTERM',stop);process.on('SIGINT',stop);
  server.on('error',e=>{console.error(e.message);stop();});
 },e=>{console.error(e.message);process.exit(1);});
}
module.exports={serve};
