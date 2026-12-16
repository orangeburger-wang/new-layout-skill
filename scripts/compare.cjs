#!/usr/bin/env node
'use strict';
const assert=require('node:assert/strict'),{read}=require('./freeze.cjs');
const canon=x=>JSON.stringify(x),ordered=a=>a.map(canon).sort();
function nets(d){
 const refs=new Set(),pins=new Set(),map=new Map(),floats=[];
 for(const c of Object.values(d.components)){
  const r=c.props.Designator;assert(r&&!refs.has(r),'重复或空位号 '+r);refs.add(r);
  for(const p of Object.values(c.pinInfoMap)){
   const key=r+'.'+p.number;assert(p.number!=null&&!pins.has(key),'无脚号或重号 '+key);pins.add(key);
   if(!p.net){floats.push(key);continue}
   if(!map.has(p.net))map.set(p.net,[]);map.get(p.net).push(key)
  }
 }
 assert(pins.size,'无引脚数据');
 return {map:new Map([...map].map(([k,v])=>[canon(v.sort()),k])),floats:floats.sort(),refs:[...refs].sort()}
}
function topology(a,b){
 const x=nets(a),y=nets(b),diff=[],renamed=[],collisions=[],anon=s=>/^\$\d+N\d+$/i.test(s);
 if(canon(x.refs)!==canon(y.refs))diff.push('位号变化，先核映射');
 if(canon(x.floats)!==canon(y.floats))diff.push('无网脚变化');
 const byName=new Map([...y.map].map(([k,n])=>[n,k]));
 for(const k of new Set([...x.map.keys(),...y.map.keys()])){
  const from=x.map.get(k),to=y.map.get(k);if(from===to)continue;
  const row={pins:JSON.parse(k),from,to};
  if(from&&to&&anon(from)&&anon(to))renamed.push(row);else diff.push(row);
  if(from&&byName.has(from)&&byName.get(from)!==k)collisions.push({name:from,oldPins:row.pins,newPins:JSON.parse(byName.get(from))})
 }
 return {netsBefore:x.map.size,netsAfter:y.map.size,renamed,collisions,diff}
}
function state(d){
 assert(d.stack?.unit==='mil'&&d.project&&d.pcb&&d.raw&&d.geo?.length,'需技能完整快照');
 const attrs=new Map(),devices=new Map(),fallback=[],copper=[],feat=new Map(),angle=x=>{assert(Number.isFinite(x));return ((x%360)+360)%360};
 for(const line of d.raw.trim().split(/\r?\n/)){
  if(!line.trim())continue;
  const i=line.indexOf('||'),h=JSON.parse(line.slice(0,i)),b=JSON.parse(line.slice(i+2).trim().replace(/\|+$/,''));
  if(h.type==='ATTR'&&b.key==='Footprint')attrs.set(b.parentId,b.value);
  if(h.type==='ATTR'&&b.key==='Device')devices.set(b.parentId,b.value);
  if(['LINE','POLY','VIA','POUR','ARC','FILL','COPPERAREA','REGION','RULE','RULE_SELECTOR','LAYER_PHYS','TEARDROP'].includes(h.type))copper.push([h.type,b])
 }
 for(const c of d.geo){
  if(!attrs.get(c.id)&&devices.get(c.id)&&c.pads?.length){
   fallback.push(c.ref);attrs.set(c.id,'Device+geometry:'+devices.get(c.id))
  }
  assert(c.ref&&!feat.has(c.ref)&&attrs.get(c.id)&&c.pads,'缺封装或重复位号 '+c.ref);
  feat.set(c.ref,canon([attrs.get(c.id),c.uid,c.x,c.y,angle(c.rotation),c.layer,c.lock,ordered(c.pads.map(p=>[p.pin,p.net,p.x,p.y,p.layer,angle(p.rotation),p.shape,p.hole]))]))
 }
 return {id:[d.project,d.pcb,d.sourcePcb,d.sourceSch||d.schId],feat,copper:ordered(copper),silk:ordered(d.silk||[]),fallback}
}
function compare(a,b){
 // Match only the editor's validated centre and text-box serialization jitter.
 b=structuredClone(b);
 let adjusted=0;
 function align(before,after,keys){
  if(!before||!after)return;
  for(const k of keys)if(Number.isFinite(before[k])&&Number.isFinite(after[k])&&before[k]!==after[k]&&Math.abs(before[k]-after[k])<=.0000500001){
   after[k]=before[k];adjusted++
  }
 }
 for(const c of b.geo)align(a.geo.find(t=>t.ref===c.ref),c,['x','y']);
 for(const s of b.silk||[])align(a.silk?.find(t=>t.id===s.id)?.box,s.box,['minX','minY','maxX','maxY']);
 const x=state(a),y=state(b),diff=[];
 for(const k of ['id','copper','silk'])if(canon(x[k])!==canon(y[k]))diff.push(k);
 for(const r of new Set([...x.feat.keys(),...y.feat.keys()]))if(x.feat.get(r)!==y.feat.get(r))diff.push(r);
 return {components:x.feat.size,diff,roundedFields:adjusted,manualFootprintCheck:[...new Set([...x.fallback,...y.fallback])]}
}
try{
 const [mode,f,g]=process.argv.slice(2);assert(['nets','reopen'].includes(mode)&&g,'node compare.cjs nets|reopen before.json after.json');
 const a=read(f),b=read(g),result=(mode==='nets'?topology:compare)(a.data,b.data);
 const blocked=result.diff.length>0;
 console.log(JSON.stringify({mode,status:blocked?'BLOCKED':'REVIEW_REQUIRED',from:a.sha,to:b.sha,...result},null,2));
 if(blocked)process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}
