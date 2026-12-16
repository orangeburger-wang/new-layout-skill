#!/usr/bin/env node
'use strict';
// Work on one immutable input set per electrical scope. No writes to EDA.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=file=>{const b=fs.readFileSync(file),o=JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));assert(o.ok!==false,'来源操作失败');return {data:o.value??o,sha:sha(b)}};
function freeze(dir){
 const arr=['netlist','modules','intent','limits'].map(n=>read(path.join(dir,n+'.json')));
 const [src,map,intent,rules]=arr,[n,m,i,l]=arr.map(t=>t.data);
 assert(n.version&&n.components&&Object.values(n.components).every(c=>c.props?.Designator&&c.pinInfoMap),'需原理图导出的 JLCEDA 版本化网表，拒绝用 PCB 焊盘反推');
 assert(m.project===i.project&&m.pcb===i.sourcePcb&&m.schematic===i.schematic&&i.sourcePcb&&i.schematic,'工程、源板、原理图身份不符');
 if(n.source?.page)assert(n.source.project===i.project&&n.source.pcb===i.sourcePcb&&n.source.schematic===i.schematic,'原理图导出页与目标不符');
 assert.deepEqual(m.modules,i.modules,'归属表与功能表不一致');
 const check=require('./module-map.cjs')(src,map);
 const electrical=require('./schematic-check.cjs').analyze(n,i);
 assert(!electrical.errors.length,electrical.errors.join(' / '));
 assert(check.errors.length===0,check.errors.join(' / '));
 for(const e of i.moduleEntries||[])assert(m.ports.some(t=>t.net===e.net&&t.pad===e.pad),'入口与端口不符 '+e.pad);
 assert(['bodyGapMM','padGapMM','silkGapMM','viaGapMM','edgeGapMM','clearanceMM'].every(k=>Number.isFinite(l[k])&&l[k]>0),'限值表缺正值或单位错误');
 assert(l.units==='mm'&&typeof l.basis==='string'&&l.basis.trim()&&Number.isFinite(l.minWidthMM)&&l.minWidthMM>0,'需 mm、限值来源和最小线宽');
 for(const [net,w] of Object.entries(l.widthByNet||{}))assert(check.groups.some(g=>g.net===net)&&Number.isFinite(w)&&w>=l.minWidthMM,'分网最小宽度不符 '+net);
 return {schema:1,project:m.project,sourcePcb:m.pcb,schematic:m.schematic,netlist:src.sha,modules:map.sha,intent:intent.sha,limits:rules.sha}
}
function verify(file,d,stage,plan={},opt={}){
 const dir=path.dirname(path.resolve(file)),lock=read(path.join(dir,'design.lock.json'));
 assert.equal(path.basename(file),'intent.json','使用冻结目录中的 intent.json');
 const key=freeze(dir);assert.deepEqual(lock.data,key,'冻结输入变更，恢复原文或按获准变更新建版本');
 assert(key.project===d.project&&key.sourcePcb===(d.sourcePcb||d.pcb)&&key.schematic===(d.sourceSch||d.schId),'快照与冻结范围不符');
 const l=read(path.join(dir,'limits.json')).data;
 const entry=require('./pin-entry.cjs');entry.validate(d,l);
 const floor=(v,k)=>assert(Number.isFinite(v)&&v+1e-9>=l[k],k+' 低于冻结要求或未给出');
 if(stage==='placement'){
  for(const k of ['bodyGapMM','padGapMM','silkGapMM'])floor(plan[k],k)
 }else{
  floor(opt['pad-gap'],'padGapMM');
  if(stage!=='layout'||opt['via-gap']!=null)floor(opt['via-gap'],'viaGapMM');
  const width=(w,net,roundoff=0)=>assert(Number.isFinite(w)&&w+roundoff+1e-9>=(l.widthByNet?.[net]??l.minWidthMM),'线宽低于冻结要求 '+net);
  if(stage==='preflight'){
   for(const k of ['clearanceMM','edgeGapMM'])floor(plan[k],k);
   for(const r of plan.routes)floor(r.width,'minWidthMM');
   entry.checkSegments(d,l,opt.segments??plan.routes.flatMap(r=>r.pts.slice(1).map((b,i)=>({a:r.pts[i],b,layer:b[2],net:r.net,r:r.width/2}))))
  }
  if(opt['flow-proof']){
   const p=read(opt['flow-proof']).data;floor(p.clearance,'clearanceMM');
   for(const r of p.paths)width(p.width,r.net);
   entry.checkSegments(d,l,entry.proofSegments(p))
  }
  // Client serializes LINE.width to 0.0001 mil. At most half a step for readback only.
  entry.checkSegments(d,l,opt.wires||[],.00005*.0254)
 }
 const net=read(path.join(dir,'netlist.json')),map=read(path.join(dir,'modules.json'));
 const graph=require('./module-map.cjs')(net,map,{data:d});
 assert(!graph.errors.length,graph.errors.slice(0,6).join(' / '));
 const electrical=require('./schematic-check.cjs').analyze(net.data,read(file).data);
 return {verified:true,sha256:lock.sha,netlistSHA256:key.netlist,pins:graph.pins,manual:[...graph.manual,...electrical.review],scope:key.sourcePcb}
}
module.exports={verify,read,freeze};
if(require.main===module)try{
 const dir=process.argv[2];assert(dir&&process.argv.length===3,'node freeze.cjs INPUT_DIR');
 const lock=freeze(dir),data=JSON.stringify(lock,null,2)+'\n';
 fs.writeFileSync(path.join(dir,'design.lock.json'),data,{flag:'wx'});
 console.log(JSON.stringify({sha256:sha(data),...lock},null,2))
}catch(e){console.error(e.message);process.exitCode=2}
