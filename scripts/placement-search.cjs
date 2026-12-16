#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {verify,read}=require('./freeze.cjs'),screen=require('./placement.cjs'),{probe}=require('./corridors.cjs');
const mm=.0254,fix=x=>+x.toFixed(6);
function setup(d,file,area){
 const dir=path.dirname(file),limits=read(path.join(dir,'limits.json')).data;
 const spec=read(file).data;
 const netlist=read(path.join(dir,'netlist.json')).data;
 const r=require('./schematic-check.cjs').analyze(netlist,spec);
 const blockedPins=r.groups.length?require('./buck-start.cjs')(d,netlist,spec,limits).blocked:[];
 const loops=r.groups.flatMap(g=>g.loops).concat((spec.criticalLinks||[]).map(t=>({role:'AUX',weight:1,...t})),area.extraLoops||[]);
 for(const seq of spec.flows||[])for(let j=1;j<seq.length;j++){
  const from=seq[j-1],to=seq[j];
  if(loops.some(t=>[t.from,t.to].includes(from)&&[t.from,t.to].includes(to)))continue;
  const net=spec.caps.find(t=>t.pad===from||t.pad===to)?.net;
  loops.push({role:'POWER',weight:4,from,to,net})
 }
 assert(loops.length,'补充本设计的关键组合 extraLoops');
 const locked=new Set(d.geo.filter(c=>c.lock).map(c=>c.ref));
 function evaluate(p){
  const g={},layout=screen(d,p,g);
  const c=probe(g,loops,limits,area);
  const f=require('./function-check.cjs')(d,file,p.positions);
  const failed=layout.issues.length+layout.missing.length+f.failed.length+c.edge.length;
  return {failed,layout,functional:f.failed,...c}
 }
 return {evaluate,locked,review:r.review,blockedPins}
}
function search(snapshot,seed,intent,config,out){
 const {data:d,sha}=read(snapshot),p=read(seed).data,a=read(config).data;
 assert(!fs.existsSync(out)&&sha===p.snapshotSHA256&&p.project===d.project&&p.pcb===d.pcb,'使用新目录并核实快照');
 assert(!d.raw.split(/\r?\n/).some(line=>/^\{"type":"(LINE|VIA|POUR|FILL|COPPERAREA|ARC|POLY)"/.test(line)&&(/"layerId":(1|2|[3-9]\d)(,|})/.test(line)||/"type":"VIA"/.test(line))&&/"netName":"[^"]+"/.test(line)),'已有铜，须用布线前基线，禁止拖动已布器件');
 const contract=verify(intent,d,'placement',p);
 const {evaluate,locked,review,blockedPins}=setup(d,intent,a);
 if(blockedPins.length&&a.diagnosticOnly!==true){
  const stop={status:'REPLAN',count:0,contract:contract.sha256,snapshot:sha,blockedPins,choices:[],review};
  fs.mkdirSync(out);save('summary',stop);return stop
 }
 assert(a.moves?.length&&Array.isArray(a.moves),'指定可动对象');
 let pool=[{p,result:evaluate(p)}],count=1;
 const base=pool[0].result,initial=p;
 for(const move of a.moves){
  const {pad,target,offsets,angles=[0,90,180,270]}=move;
  const ref=pad.split('.')[0],part=d.geo.find(c=>c.ref===ref);
  if(move.coreAngle!=null)assert(pool.every(t=>(t.p.positions[target.split('.')[0]][2]-move.coreAngle)%360===0),'主芯片方向变化，重新生成方向候选');
  assert(part&&!locked.has(ref)&&!p.fixed?.includes(ref)&&offsets?.length&&angles.length&&ref!==target.split('.')[0],'不可移动或锚点不合法 '+ref);
  const raw=part.pads.filter(t=>ref+'.'+t.pin===pad);
  assert(raw.length===1&&raw[0].net&&p.labels?.[ref],'需唯一有网锚点及显式位号 '+pad);
  const u=(raw[0].x-part.x)*mm,v=(raw[0].y-part.y)*mm;
  const list=pool.slice();
  for(const item of pool){
   const geo={};screen(d,item.p,geo);
   const near=geo.pads.filter(t=>t.id===target&&t.net===raw[0].net);
   assert(near.length===1,'目标焊盘不唯一或错网 '+target);
   const [tx,ty]=near[0].center;
   for(const [dx,dy] of offsets)for(const angle of angles){
    assert([dx,dy,angle].every(Number.isFinite)&&angle%90===0,'位移和角度无效');
    const rad=(angle-part.rotation)*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);
    const x=fix(tx+dx-u*cos+v*sin),y=fix(ty+dy-u*sin-v*cos);
    const q=structuredClone(item.p),[ox,oy]=q.positions[ref],[lx,ly,la]=q.labels[ref];
    q.positions[ref]=[x,y,angle];q.labels[ref]=[fix(lx+x-ox),fix(ly+y-oy),la];
    let best=evaluate(q);count++;
    if(best.layout.issues.some(t=>t.kind.startsWith('text')&&t.pair.includes(ref))||best.edge.includes(ref)){
     const g={};screen(d,q,g);
     const body=g.bodies.find(t=>t.id===ref),label=g.silk.find(t=>t.id===ref);
     const dx=body.w+label.w+q.silkGapMM+.02,dy=body.h+label.h+q.silkGapMM+.02;
     let keep=q.labels[ref];
     for(const [i,j] of [[0,-dy],[0,dy],[dx,0],[-dx,0],...(move.coreAngle!=null?[[lx-body.x,ly-body.y]]:[])]){
      q.labels[ref]=[fix(body.x+i),fix(body.y+j),la];
      const alt=evaluate(q);count++;
      if(alt.failed<best.failed){best=alt;keep=q.labels[ref]}
      if(!best.failed)break
     }
     q.labels[ref]=keep
    }
    list.push({p:q,result:best})
   }
  }
  const unique=[...new Map(list.map(t=>[JSON.stringify(t.p.positions),t])).values()];
  const rank=(t,mode)=>mode===0?t.power:mode===1?t.weighted+t.criticalDetour:t.power+t.weighted/3+t.criticalDetour;
  pool=[];
  for(const mode of [0,1,2]){
   unique.sort((x,y)=>x.result.failed-y.result.failed||x.result.unresolved-y.result.unresolved||rank(x.result,mode)-rank(y.result,mode));
   for(const t of unique.slice(0,3))if(!pool.includes(t))pool.push(t)
  }
 }
 pool.sort((x,y)=>x.result.failed-y.result.failed||x.result.unresolved-y.result.unresolved||
  (x.result.weighted+x.result.criticalDetour)-(y.result.weighted+y.result.criticalDetour));
 fs.mkdirSync(out);
 function save(k,o){fs.writeFileSync(path.join(out,k+'.json'),JSON.stringify(o,null,2),{flag:'wx'})}
 save('baseline',base);
 const choices=pool.slice(0,3).map(({p,result:r},j)=>{
  save('plan-'+j,p);save('screen-'+j,r);
  return {j,failed:r.failed,unresolved:r.unresolved,weighted:r.weighted,power:r.power,criticalDetour:r.criticalDetour,changed:Object.keys(p.positions).filter(k=>JSON.stringify(p.positions[k])!==JSON.stringify(initial.positions[k]))}
 });
 const summary={status:blockedPins.length||choices[0].failed||choices[0].unresolved?'REPLAN':'REVIEW_REQUIRED',count,contract:contract.sha256,snapshot:sha,review,choices,blockedPins,diagnosticOnly:a.diagnosticOnly===true};
 save('summary',summary);return summary
}
module.exports={search,setup};
if(require.main===module)try{
 const a=process.argv.slice(2);assert(a.length===5,'node placement-search.cjs baseline.json seed.json input/intent.json search.json NEW_DIR');
 const r=search(...a);console.log(JSON.stringify(r,null,2));if(r.status==='REPLAN')process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}

