#!/usr/bin/env node
'use strict';
// Read-only. Use actual solder land geometry; no historical positions.
const path=require('node:path'),assert=require('node:assert/strict');
const {read}=require('./freeze.cjs');
const {pointGap}=require('./audit.cjs'),round=v=>+v.toFixed(6);
function start(d,n,s,l,angles={},directions=false){
 assert(d.stack.unit==='mil'&&l.units==='mm'&&l.clearanceMM>0&&Number.isFinite(l.clearanceMM)&&l.minWidthMM>0&&Number.isFinite(l.minWidthMM),'检查单位、线宽及间隙');
 assert(d.project&&s.project===d.project&&s.sourcePcb&&(d.sourcePcb||d.pcb)===s.sourcePcb&&s.schematic&&(d.sourceSch||d.schId)===s.schematic,'快照与输入不匹配');
 if(n.source?.page)assert(n.source.project===d.project&&n.source.pcb===s.sourcePcb&&n.source.schematic===s.schematic,'原理图范围');
 const topo=require('./schematic-check.cjs').analyze(n,s);
 assert(!topo.errors.length,topo.errors.join(' / '));
 require('./pin-entry.cjs').validate(d,l);
 const checks=[],moves=[],skip=[],by=new Map(),mm=.0254;
 for(const c of d.geo)for(const t of c.pads){
  const id=c.ref+'.'+t.pin;
  if(by.has(id))by.set(id,null);else by.set(id,{...t,id,ref:c.ref,c})
 }
 const lookup=id=>{const t=by.get(id);assert(t,'缺失或重复焊盘 '+id);return t};
 for(const g of topo.groups){
  const {pins:p,ref}=g,seen=new Set();
  for(const f of g.loops){
   if(f.role==='RETURN')continue;
   const a=lookup(f.from),b=lookup(f.to);
   assert(a.net===f.net&&b.net===f.net,'引脚网络不匹配 '+f.from+' '+f.to);
   for(const pin of [a,b]){
    if(pin.ref!==ref||seen.has(pin.id))continue;
    seen.add(pin.id);
    const trunkWidth=l.widthByNet?.[pin.net]??l.minWidthMM,width=l.pinEntries?.[pin.id]?.width??trunkWidth;
    assert(Number.isFinite(width)&&width>=l.minWidthMM,'线宽无效 '+pin.net);
    const ns=pin.c.pads.filter(t=>t.net!==pin.net&&(t.layer===pin.layer||t.layer===12||pin.layer===12)).map(t=>{
     const box=['minX','minY','maxX','maxY'].map(k=>t.box[k]);
     assert([...box,pin.x,pin.y].every(Number.isFinite),'焊盘尺寸缺失');
     return {near:ref+'.'+t.pin,dist:mm*pointGap([pin.x,pin.y],box)}
    }).sort((a,b)=>a.dist-b.dist);
    if(!ns.length){skip.push(pin.id+' 无同封装异网邻盘');continue}
    const {near,dist}=ns[0],gap=dist-width/2;
    checks.push({pin:pin.id,net:pin.net,role:f.role,near,width,trunkWidth,clearance:l.clearanceMM,centerToBoxMM:round(dist),gapMM:round(gap),widthCeilingMM:round(2*(dist-l.clearanceMM)),deficitMM:round(Math.max(0,l.clearanceMM-gap)),blocked:gap<l.clearanceMM-1e-7})
   }
  }
  if(!directions)continue;
  const model=require('../references/lt8609-directions.json');
  if(g.mpn!==model.mpn||!['SW','VIN','SYNC','BST'].every(k=>p[k])){skip.push(ref+' 无匹配方向样本');continue}
  const core=lookup(p.SW).c,rot=angles[ref]??core.rotation;
  if(core.layer!==1||!Number.isFinite(rot)||Math.abs(rot/90-Math.round(rot/90))>1e-7){skip.push(ref+' 非顶层正交');continue}
  const rad=(rot-core.rotation)*Math.PI/180;
  function unit(u,v){
   const a=lookup(p[u]),b=lookup(p[v]),x=b.x-a.x,y=b.y-a.y,len=Math.hypot(x,y);
   assert(len>0,'方向基准缺失');
   return [Math.round((x*Math.cos(rad)-y*Math.sin(rad))/len),Math.round((x*Math.sin(rad)+y*Math.cos(rad))/len)]
  }
  const X=unit('SW','VIN'),Y=unit('SYNC','BST');
  assert(Math.hypot(...X)===1&&Math.hypot(...Y)===1&&X[0]*Y[1]-X[1]*Y[0]===1,'复核封装方向');
  const chosen=new Set();
  for(const f of g.loops){
   const dir=model.directions[f.role];if(!dir)continue;
   const [target,pad]=lookup(f.from).ref===ref?[f.from,f.to]:[f.to,f.from];
   const t=lookup(pad);
   if(lookup(target).ref!==ref||t.ref===ref||chosen.has(t.ref)||t.c.lock||t.layer!==1)continue;
   if(f.role==='SW'&&pad!==g.sw)continue;
   if(f.role==='FB'&&!/^R\d/i.test(t.ref))continue;
   if(f.role==='FB'&&(!g.vo||!t.c.pads.some(k=>k.net===lookup(g.vo).net)))continue;
   const max=Math.min(...(s.links||[]).filter(([a,b])=>[a,b].includes(target)&&[a,b].includes(pad)).map(r=>r[3]),...(s.caps||[]).filter(c=>c.pad===pad&&c.target===target).map(c=>c.maxMM));
   if(!(max>0&&Number.isFinite(max))){skip.push(pad+' 缺少独立距离预算');continue}
   chosen.add(t.ref);
   const [i,j]=dir,offsets=[];
   for(const fraction of [.35,.5,.7,.78,.85,.98])for(const da of [0,-15,15,-40,40]){
    const a=Math.atan2(j,i)+da*Math.PI/180,u=Math.cos(a),v=Math.sin(a);
    offsets.push(X.map((x,k)=>round((u*x+v*Y[k])*max*fraction)))
   }
   moves.push({role:f.role,pad,target,coreAngle:rot,offsets})
  }
 }
 const blocked=checks.filter(t=>t.blocked);
 return {status:blocked.length?'BLOCKED':checks.length?'REVIEW_REQUIRED':'NO_MATCH',checks,blocked,
  ...(directions?(blocked.length?{diagnosticMoves:moves}:{moves}):{}),skip,review:topo.review}
}
module.exports=start;
if(require.main===module)try{
 const [snapshot,dir,flag,angles,...extra]=process.argv.slice(2);
 assert(snapshot&&dir&&(!flag||flag==='--directions')&&!extra.length,'node scripts/buck-start.cjs baseline.json input [--directions [angles.json]]');
 const get=k=>read(path.join(dir,k+'.json')).data;
 const r=start(read(snapshot).data,get('netlist'),get('intent'),get('limits'),angles?read(angles).data:{},flag==='--directions');
 console.log(JSON.stringify(r,null,2));if(r.blocked.length)process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}
