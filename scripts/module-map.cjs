#!/usr/bin/env node
// Offline inventory from the schematic. No PCB write or assumption of routed connectivity.
'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>{const b=fs.readFileSync(f),r=JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));assert(r.ok!==false,'快照失败');return {data:r.value??r,sha:hash(b)}};
const has=x=>typeof x==='string'&&!!x.trim();
function analyse(src,plan,pcb){
 const {components,projectId}=src.data,p=plan.data;
 assert(has(projectId)&&projectId===p.project&&p.netlistSHA256===src.sha,'工程或网表哈希不匹配');
 assert(p.modules&&Array.isArray(p.ports),'缺少模块或端口清单');
 const owner=new Map(),nets=new Map(),pins=new Map(),refs=new Set(),ports=new Map(),errors=[],manual=[];
 for(const [core,parts] of Object.entries(p.modules)){
  assert(has(core)&&Array.isArray(parts),'模块格式错误');
  for(const ref of [core,...parts]){assert(has(ref)&&!owner.has(ref),'位号重复 '+ref);owner.set(ref,core)}
 }
 for(const c of Object.values(components)){
  if(c.props?.['Convert to PCB']==='no')continue;
  const ref=c.props.Designator;
  assert(has(ref)&&!refs.has(ref)&&owner.has(ref),'原理图位号缺失、重复或未划分 '+ref);
  refs.add(ref);const group=owner.get(ref);
  for(const t of Object.values(c.pinInfoMap)){
   const pad=ref+'.'+t.number,net=t.net;
   assert(t.number!=null&&String(t.number).trim()&&!pins.has(pad),'重复或无引脚号，需单独核对 '+pad);
   pins.set(pad,{group,net});
   if(!has(net)){manual.push('核实无网脚 '+pad);continue}
   if(!nets.has(net))nets.set(net,new Map());
   const list=nets.get(net);if(!list.has(group))list.set(group,[]);list.get(group).push(pad)
  }
 }
 assert(refs.size>0&&refs.size===owner.size,'清单有多余位号或网表为空');
 for(const t of p.ports){
  const key=JSON.stringify([t.net,t.core]),a=pins.get(t.pad);
  if(!a||!has(t.net)||a.group!==t.core||a.net!==t.net||ports.has(key)||!has(t.role)||!has(t.peer))
   errors.push('端口错网、错模块、重复或缺少对端 '+key+' '+t.pad);
  else ports.set(key,t)
 }
 const groups=[];
 for(const [net,members] of nets)for(const [core,pads] of members){
  const port=ports.get(JSON.stringify([net,core]));
  if((members.size>1||pads.length===1)&&!port)errors.push('跨模块或单引脚网络未解释 '+core+' '+net);
  if(port&&members.size>1&&!members.has(port.peer)&&port.peer!=='shared')errors.push('对端不属于网络 '+net);
  if(port&&members.size>1&&port.peer===core)errors.push('不能以自身为对端 '+net);
  groups.push({core,net,port:port||null,localPads:pads,needsLocalContinuity:pads.length>1})
 }
 if(pcb){
  const d=pcb.data,seen=new Set();
  const candidate=has(d.pcb)&&d.pcb!==p.pcb&&d.sourcePcb===p.pcb&&d.sourceSch===p.schematic&&!d.schId;
  const linked=d.pcb===p.pcb&&d.schId===p.schematic&&!d.sourcePcb&&!d.sourceSch;
  assert(d.project===p.project&&has(p.pcb)&&has(p.schematic)&&(linked||candidate),'PCB 或原理图身份不匹配，候选需用四项标识经 snapshot.js 核实');
  if(candidate)manual.push('未挂接候选 '+d.pcb+'，源板 '+d.sourcePcb+'，交付前另核正式挂接');
  for(const c of d.geo){
   if(!refs.has(c.ref))errors.push('多余 PCB 器件 '+c.ref);
   for(const t of c.pads){
    const k=c.ref+'.'+t.pin;
    if(!pins.has(k)||(pins.get(k).net||'')!==(t.net||''))errors.push('焊盘缺失或错网 '+k);
    if(seen.has(k))manual.push('同号焊盘另核铜连接 '+k);seen.add(k)
   }
  }
  for(const k of pins.keys())if(!seen.has(k))errors.push('PCB 缺焊盘 '+k);
  const copper=[];
  if(typeof d.raw==='string'&&d.raw.trim()){
   for(const text of d.raw.split(/\r?\n/)){
    if(!text.trim())continue;
    const i=text.indexOf('||'),h=JSON.parse(text.slice(0,i));
    if(!['LINE','VIA','POUR','ARC'].includes(h.type))continue;
    const b=JSON.parse(text.slice(i+2).trim().replace(/\|+$/,''));
    copper.push([h.id,b.netName]);
   }
  }else if(Array.isArray(d.lineNets)){
   copper.push(...d.lineNets);manual.push('仅核线段网名，另核过孔、弧线与铜面');
  }else manual.push('未获得铜图元网名，需完整快照');
  for(const [id,net] of copper)if(has(net)&&!nets.has(net))errors.push('网表外图元，先核对网络别名、来源与实际连接 '+id+' '+net);
 }
 return {status:errors.length?'BLOCKED':'REVIEW_REQUIRED',scope:'仅网表划分及可选焊盘对照，实际导通另验',netlistSHA256:src.sha,planSHA256:plan.sha,pcbSHA256:pcb?.sha,components:refs.size,pins:pins.size,netCount:nets.size,ports:ports.size,groups,manual,errors}
}
if(require.main===module)try{
 const [n,m,s]=process.argv.slice(2);assert(n&&m,'node module-map.cjs netlist.json modules.json [pcb.json]');
 const result=analyse(read(n),read(m),s&&read(s));console.log(JSON.stringify(result,null,2));if(result.errors.length)process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}
module.exports=analyse;
