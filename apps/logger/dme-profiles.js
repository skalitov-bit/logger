'use strict';
const logging=require('./profile-00005D55468205.json');
const family=require('./profile-dme8ff-r.json');
const MHD={id:'mhd-'+logging.rom_prgid+'-'+logging.calid,title:'MHD / '+logging.rom_prgid,mode:'mhd',logging,
 target:logging.dme_target,prgid:logging.rom_prgid,calid:logging.calid,
 validation:'Captured MHD profile; 47 base channels vehicle verified',
 controls:{marker:'2324807ff7500010',reads:{map:'2324b00060fd0001',mapLimit:'2324b00060fb0001',flap:'2324b00060e50001',cooling:'2324b00060f30001'},
 commands:['2f0100','2f0101','2f0102','2f0103','2f0200','2f0201','2f0202','2f0300','2f0301']}};
const PASSIVE={id:'passive-only',title:'No DME profile / MGU signals only',mode:'passive',target:18,validation:'No matching diagnostic profile'};
const profiles=[MHD,family];
const classes={1:'HWEL',2:'HWAP',5:'CAFD',6:'BTLD',8:'SWFL',13:'SWFK'};
// BMW SVK: two status bytes, entry count, three-byte date, variable padding,
// then count * 8-byte SGBM records. No substring matching inside another field.
function parseSvk(reply){
 const b=Buffer.from(reply);if(b.length<10||b.slice(0,3).toString('hex')!=='62f101')throw Error('Invalid SVK response');
 const p=b.slice(3),count=p.readUInt16BE(2),start=p.length-count*8;
 if(!count||count>256||start<7||start>64)throw Error('Invalid SVK entry count/length');
 const entries=[];
 for(let i=0;i<count;i++){const at=start+i*8,processClass=p[at],version=[p[at+5],p[at+6],p[at+7]],id=p.slice(at+1,at+5).toString('hex').toUpperCase();
  entries.push({processClass,kind:classes[processClass]||'OTHER',id,version,versionText:version.join('.'),key:p.slice(at+1,at+8).toString('hex').toUpperCase()});}
 return {status:[p[0],p[1]],entries,swfl:entries.filter(e=>e.processClass===8),swfk:entries.filter(e=>e.processClass===13)};
}
function selectProfile(svk,index,catalog){
 const list=catalog||profiles,entries=svk&&svk.entries||[];
 const exact=list.filter(p=>p.mode==='mhd'&&entries.some(e=>e.processClass===8&&e.key===p.prgid)&&entries.some(e=>e.processClass===13&&e.key===p.calid));
 if(exact.length===1)return exact[0];
 if(exact.length>1)return PASSIVE;
 const matches=list.filter(p=>p.mode==='did'&&p.sgbdIndices.indexOf(index)>=0);
 return matches.length===1?matches[0]:PASSIVE;
}
function byId(id){return profiles.find(p=>p.id===id)||PASSIVE;}
function summary(identity){
 if(!identity)return '';
 const software=(identity.software||[]).filter(e=>e.kind==='SWFL'||e.kind==='SWFK').map(e=>e.kind+' '+e.id+' '+e.versionText).join(' / ');
 return (software||'Software version unavailable')+' / '+(identity.profileTitle||'No profile');
}
module.exports={profiles,MHD,PASSIVE,parseSvk,selectProfile,byId,summary};
