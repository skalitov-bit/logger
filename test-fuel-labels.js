'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {FuelLabels,PRESETS}=require('./apps/logger/fuel-labels');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'logger-fuel-')),file=path.join(dir,'fuel.json');
const labels=new FuelLabels(file);
assert.deepStrictEqual(labels.slots,[null,null,null,null]);assert.strictEqual(labels.slotLabel(1),'Slot 1');
for(const p of PRESETS){labels.set(1,p.id);assert.strictEqual(new FuelLabels(file).label(1),p.label);}
labels.set(1,'RON_98');labels.set(2,'AKI_93');labels.set(4,'E_85');
const restored=new FuelLabels(file);
assert.strictEqual(restored.label(1),'98 RON');assert.strictEqual(restored.label(2),'93 AKI');assert.strictEqual(restored.label(3),'');assert.strictEqual(restored.label(4),'E85');
for(const bad of ['RON_100','AKI_98','E_50','MON_93',98,{},undefined])assert.throws(()=>restored.set(1,bad));
assert.throws(()=>restored.set(0,null));assert.throws(()=>restored.set(5,null));
restored.set(2,null);assert.strictEqual(new FuelLabels(file).label(2),'');assert.strictEqual(new FuelLabels(file).label(1),'98 RON');
const broken=new FuelLabels(path.join(dir,'missing','fuel.json'));assert.throws(()=>broken.set(1,'RON_98'));assert.strictEqual(broken.label(1),'');
fs.writeFileSync(file,JSON.stringify({schema:1,slots:[{octane:98,unit:'RON'},{octane:93,unit:'AKI'},null,{octane:100.5,unit:'RON'}]}));
assert.deepStrictEqual(new FuelLabels(file).slots,['RON_98','AKI_93',null,null]);
fs.writeFileSync(file,'broken json');assert.deepStrictEqual(new FuelLabels(file).slots,[null,null,null,null]);
console.log('PASS: all 10 presets, per-slot RON/AKI/ethanol persistence, legacy migration, validation, clearing and failed-write isolation');
