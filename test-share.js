'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),http=require('http'),net=require('net'),EventEmitter=require('events');
const root=path.join(__dirname,'dist/sergei_45e_logger/source/javascript');
const {LogShare,listLogs}=require(root+'/log-share'),{drawShare}=require(root+'/share-view');
const {Canvas}=require(root+'/kit/canvas'),{Recorder,play}=require(root+'/kit/record');
const {Firewall}=require('./native/logger/files/firewall'),{serve}=require('./native/logger/files/service');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function get(url,options){return new Promise((resolve,reject)=>{
 const req=http.request(url,Object.assign({method:'GET',agent:false},options),r=>{const b=[];r.on('data',x=>b.push(x));r.on('end',()=>resolve({code:r.statusCode,headers:r.headers,body:Buffer.concat(b)}));});req.on('error',reject);req.end();
});}
function lease(){const e=new EventEmitter();e.destroy=()=>{e.destroyed=true;e.emit('close');};return e;}
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'logger-share-')),rec={dir,active:false};
 const first='2026-12-10T12-30-00-000Z-123',second='2026-12-10T12-31-00-000Z-123',broken='2026-12-10T12-32-00-000Z-123';
 const csv=Buffer.from('utc,rpm,boost\n2026-12-10T12:30:00Z,1500,0.2\n');
 function fixture(base,extra){fs.writeFileSync(path.join(dir,base+'.csv'),csv);fs.writeFileSync(path.join(dir,base+'.raw.jsonl'),'{}\n');fs.writeFileSync(path.join(dir,base+'.json'),JSON.stringify(Object.assign({rows:1,durationMs:1000,startedUtc:'2026-12-10T12:30:00Z',stoppedUtc:'2026-12-10T12:30:01Z',complete:true},extra)));}
 fixture(first);fixture(second);fixture(broken,{stoppedUtc:null});
 rec.active=true;rec.base=path.join(dir,second);assert.deepStrictEqual(listLogs(rec).map(x=>x.base),[first]);
 rec.active=false;assert.strictEqual(listLogs(rec).length,2);
 const link=path.join(dir,'2026-12-10T12-33-00-000Z-123');fixture(path.basename(link));
 fs.unlinkSync(link+'.csv');let symlinkTest=false;
 try{fs.symlinkSync(path.join(dir,first+'.csv'),link+'.csv');symlinkTest=true;assert.strictEqual(listLogs(rec).length,2);}catch(e){if(e.code!=='EPERM')throw e;}
 let selectedWifi={address:'127.0.0.1',iface:'wlan0',mode:'phone'};
 const phoneShare=new LogShare(rec,{network:()=>selectedWifi,port:0,firewall:async()=>lease()});
 await phoneShare.start();assert.strictEqual(phoneShare.view().networkMode,'phone');assert.strictEqual(phoneShare.view().iface,'wlan0');
 assert.strictEqual((await get(phoneShare.url+first+'.csv')).code,200);
 selectedWifi=null;await wait(550);assert.strictEqual(phoneShare.status,'wifi');assert.strictEqual(phoneShare.url,null);
 const leases=[];let addr='127.0.0.1';
 const s=new LogShare(rec,{address:()=>addr,port:0,firewall:async()=>{const l=lease();leases.push(l);return l;}});
 assert.strictEqual(s.server,null);await s.start();assert(s.url);const firstUrl=s.url;
 let r=await get(s.url);assert.strictEqual(r.code,200);assert(r.body.toString().includes('Скачать CSV'));assert(!r.body.toString().includes(broken));
 for(const ext of ['.csv','.json','.raw.jsonl']){r=await get(s.url+first+ext);assert.strictEqual(r.code,200);assert.deepStrictEqual(r.body,fs.readFileSync(path.join(dir,first+ext)));assert(r.headers['content-disposition'].includes('attachment'));}
 await wait(20);assert.strictEqual(s.downloads,3);
 r=await get(s.url+first+'.csv',{method:'HEAD'});assert.strictEqual(r.body.length,0);assert.strictEqual(Number(r.headers['content-length']),csv.length);assert.strictEqual(s.downloads,3);
 assert.strictEqual((await get(s.url,{headers:{Host:'untrusted.example'}})).code,421);
 assert.strictEqual((await get(s.url,{method:'POST'})).code,405);
 for(const name of ['%2e%2e%2fsecret','..%5csecret','file.txt',first+'.csv?x=1',broken+'.csv'])assert.strictEqual((await get(s.url+name)).code,404);
 rec.active=true;rec.base=path.join(dir,first);assert.strictEqual((await get(s.url+first+'.csv')).code,404);rec.active=false;
 const noToken='http://'+s.host+'/';assert.strictEqual((await get(noToken)).code,404);
 await s.start();assert.notStrictEqual(s.url,firstUrl);assert(leases[0].destroyed);
 // Address loss cancels the link and closes sockets rather than advertising an old address.
 addr=null;await wait(550);assert.strictEqual(s.status,'wifi');assert.strictEqual(s.url,null);assert(leases[1].destroyed);
 await s.start();assert.strictEqual(s.status,'wifi');assert.strictEqual(leases.length,2);
 addr='127.0.0.1';s.o.ttl=80;await s.start();const expired=s.url;await wait(100);assert.strictEqual((await get(expired)).code,410);await wait(450);assert.strictEqual(s.status,'expired');
 let release;const race=new LogShare(rec,{address:()=>addr,port:0,firewall:()=>new Promise(r=>release=r)});
 const opening=race.start();race.close();const late=lease();release(late);await opening;assert(late.destroyed);assert.strictEqual(race.server,null);
 const failed=new LogShare(rec,{address:()=>addr,port:0,firewall:()=>Promise.reject(new Error('missing helper'))});await failed.start();assert.strictEqual(failed.status,'error');assert(!failed.url);
 // A port failure must also release the temporary firewall lease.
 const busy=http.createServer();await new Promise(r=>busy.listen(0,addr,r));const l=lease();
 const conflict=new LogShare(rec,{address:()=>addr,port:busy.address().port,firewall:async()=>l});await conflict.start();assert.strictEqual(conflict.status,'port');assert(l.destroyed);await new Promise(r=>busy.close(r));
 // Exercise fixed-purpose helper protocol using TCP only in this test, never real nft.
 const updates=[],sv=net.createServer();const service=serve(sv,{update:async x=>updates.push(x)},{ttl:100,checkMs:40,log:()=>{}});
 await new Promise(r=>sv.listen(0,addr,r));
 const client=net.connect(sv.address().port,addr);const ready=new Promise(r=>client.once('data',b=>r(JSON.parse(b.toString()))));client.on('error',()=>{});client.write('{"cmd":"open"}\n');assert.strictEqual((await ready).event,'ready');assert(updates.includes(true));
 await wait(180);assert(client.destroyed);assert.strictEqual(updates[updates.length-1],false);
 const invalid=net.connect(sv.address().port,addr);invalid.on('error',()=>{});invalid.write('{"cmd":"open","port":22}\n');await wait(30);assert(invalid.destroyed);await service.stop();
 // Firewall changes target only our tagged rule and preserve unrelated rules.
 const calls=[];let rules='table ip filter {\n chain input {\n tcp dport 22 accept # handle 3\n iifname "wlan_bridge" tcp dport 8768 accept comment "45e-logger-share" # handle 42\n}\n}';
 const fw=new Firewall(async a=>{calls.push(a);return a[0]==='-a'?rules:'';},()=>[{iface:'wlan_bridge'}]);await fw.update(true);
 assert(calls.some(a=>a[0]==='delete'&&a[a.length-1]==='42'));assert(!calls.some(a=>a[0]==='delete'&&a[a.length-1]==='3'));
 const add=calls.find(a=>a[0]==='insert');assert(add.includes('"wlan_bridge"'));assert(add.includes('8768'));assert(!add.includes('22'));
 const before=calls.length;await fw.update(false);assert(!calls.slice(before).some(a=>a[0]==='insert'));
 rules='chain input {\n iifname "wlan_bridge" tcp dport 8768 accept comment "45e-logger-share" # handle 42\n tcp dport 22 accept # handle 3\n}';const n=calls.length;await fw.update(true);assert.strictEqual(calls.length,n+1);
 // QR uses the same vector primitives on host Canvas and native Recorder.
 const vm={url:'http://192.168.1.1:8768/0123456789abcdef0123456789abcdef/',status:'ready',count:2,remaining:590000,downloads:0};
 const cv=new Canvas(1600,520);drawShare(cv,vm);const command=new Recorder(1600,520);drawShare(command,vm);const played=new Canvas(1600,520);play(command.words(),played);
 for(let y=36;y<484;y++)for(let x=1092;x<1540;x++)for(let c=0;c<4;c++)assert.strictEqual(cv.d[(y*1600+x)*4+c],played.d[(y*1600+x)*4+c],'QR modules must be pixel-identical on native Recorder');
 const decoded=require('./test-vendor/jsQR')(new Uint8ClampedArray(cv.d),1600,520);
 assert(decoded&&decoded.data===vm.url,'Independent decoder must recover the exact URL from the rendered screen');
 fs.writeFileSync(__dirname+'/evidence/share06-ready.png',cv.png());
 for(const state of ['wifi','empty','expired','error']){drawShare(cv,Object.assign({},vm,{url:null,status:state}));fs.writeFileSync(__dirname+'/evidence/share06-'+state+'.png',cv.png());}
 fs.writeFileSync(__dirname+'/evidence/share06-phone.html',require(root+'/share-page').page(listLogs(rec),'/example/',{demo:true}));
 const report={version:'0.6.0',context:'host only; loopback HTTP; mocked firewall; no vehicle I/O',byteExactDownloads:true,unfinishedLogsExcluded:true,invalidPathsRejected:true,linkRevocation:true,ttlAndAddressChange:true,lateStartCancelled:true,helperLeaseCleanup:true,firewallScope:'legacy bridge fixture; dual-interface coverage in test-share-network.js',symlinkTest,qrRecorderMatchesCanvas:true,qrDecodedIndependently:true,nativeHmiAndPhoneWifiTested:false};
 fs.writeFileSync(__dirname+'/evidence/share06-verification.json',JSON.stringify(report,null,2));console.log('PASS',JSON.stringify(report));
})().catch(e=>{console.error(e);process.exit(1);});
