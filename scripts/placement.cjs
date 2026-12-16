#!/usr/bin/env node
'use strict';
// Offline only. Screen a full placement before moving a single component.
const fs=require('node:fs'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const check=(ok,why)=>{if(!ok)throw Error(why)};
const json=b=>JSON.parse(b.toString('utf8').replace(/^\uFEFF/,''));
const mm=.0254,fix=n=>+n.toFixed(5);
function screen(d,p,geometry){
 const pos=p.positions;
 check(d.stack?.unit==='mil'&&p.units==='mm'&&d.project&&p.project===d.project&&d.pcb&&p.pcb===d.pcb,'单位或工程身份不符');
 check(d.geo.length&&pos&&Object.keys(pos).length===d.geo.length&&new Set(d.geo.map(c=>c.ref)).size===d.geo.length,'必须逐个指定全部器件');
 check([p.bodyGapMM,p.padGapMM,p.silkGapMM].every(v=>Number.isFinite(v)&&v>0),'必须指定本轮正值本体、焊盘和位号净距目标');
 const bodies=[],pads=[],silk=[],issues=[],counts={},locked=new Set(p.fixed||[]);
 const valid=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
 const comp=new Map(d.geo.map(c=>[c.ref,c]));
 const marks=new Map((d.silk||[]).filter(t=>t.visible).map(t=>[t.ref,t]));
 for(const ref of locked)check(comp.has(ref),'未知固定件 '+ref);
 for(const ref of Object.keys(p.labels||{}))check(marks.has(ref),'位号缺失或隐藏 '+ref);
 for(const c of d.geo){
  const ref=c.ref,r=pos[ref];check(valid(r,3)&&[c.x,c.y,c.rotation].every(Number.isFinite),'坐标无效 '+ref);
  const [x,y,rot]=r,delta=rot-c.rotation;
  check(delta%90===0,'仅支持 90° 整数倍转动 '+ref);
  if(c.lock||locked.has(ref))check(Math.hypot(c.x*mm-x,c.y*mm-y)<.0001&&delta%360===0,'固定件改动 '+ref);
  const a=Math.round(Math.cos(delta*Math.PI/180)),b=Math.round(Math.sin(delta*Math.PI/180));
  const map=t=>{
   const {minX:l,minY:m,maxX:u,maxY:v}=t.box;
   check([l,m,u,v].every(Number.isFinite)&&u>l&&v>m,'无效外框 '+ref);
   const dx=((l+u)/2-c.x)*mm,dy=((m+v)/2-c.y)*mm;
   const w=(a?u-l:v-m)*mm/2,h=(a?v-m:u-l)*mm/2;
   return {id:ref,layer:t.layer,x:x+a*dx-b*dy,y:y+b*dx+a*dy,w,h}
  };
  bodies.push(map(c));
  for(const t of c.pads){
   const u=(t.x-c.x)*mm,v=(t.y-c.y)*mm;
   pads.push({...map(t),ref,id:ref+'.'+t.pin,net:t.net,center:[x+a*u-b*v,y+b*u+a*v]})
  }
  const label=marks.get(ref);
  if(label){
   const t=map(label),j=p.labels?.[ref];
   if(j){check(valid(j,3)&&(j[2]-label.angle-delta)%90===0,'位号坐标或角度无效 '+ref);
    if((j[2]-label.angle-delta)%180!==0)[t.h,t.w]=[t.w,t.h];
    [t.x,t.y]=j
   }
   silk.push(t)
  }
 }
 if(geometry)Object.assign(geometry,{bodies,pads,silk});
 function compare(kind,x,y,limit){
  const dx=Math.abs(x.x-y.x)-x.w-y.w,dy=Math.abs(x.y-y.y)-x.h-y.h;
  const g=Math.hypot(Math.max(dx,0),Math.max(dy,0));
  if(g>=limit-1e-8)return;
  const ax=Math.max(dx,dy),horizontal=dx>=dy;
  counts[kind]=(counts[kind]||0)+1;
  issues.push({kind,pair:[x.id,y.id],gapMM:fix(g),minMM:limit,overlapXY:[fix(Math.max(0,-dx)),fix(Math.max(0,-dy))],
   axisToSeparate:horizontal?'X':'Y',singleAxisShiftMM:fix(limit-ax)})
 }
 for(const [i,x] of bodies.entries())for(const y of bodies.slice(i+1))if(x.layer===y.layer)compare('bodyBox',x,y,p.bodyGapMM);
 for(const [i,x] of pads.entries())for(const y of pads.slice(i+1))if(x.ref!==y.ref&&(x.layer===12||y.layer===12||x.layer===y.layer))compare('padBox',x,y,p.padGapMM);
 for(const [i,x] of silk.entries()){
  for(const y of silk.slice(i+1))if(x.layer===y.layer)compare('textText',x,y,p.silkGapMM);
  for(const y of pads)if(y.layer===12||y.layer===(x.layer===3?1:2))compare('textPad',x,y,p.silkGapMM)
 }
 const missing=d.geo.filter(c=>!marks.has(c.ref)).map(c=>c.ref);
 return {status:issues.length||missing.length?'BLOCKED':'REVIEW_REQUIRED',counts,missing,issues,components:bodies.length,pads:pads.length,visible:silk.length}
}
module.exports=screen;
if(require.main===module)try{
 const [base,file,intent]=process.argv.slice(2);
 check(base&&file&&intent,'node placement.cjs snapshot.json placement.json input/intent.json');
 const b=fs.readFileSync(base),p=fs.readFileSync(file),plan=json(p),d=json(b);
 check(d.ok!==false&&plan.snapshotSHA256===sha(b),'快照不一致');
 const out=screen(d.value??d,plan);
 out.functional=require('./function-check.cjs')(d.value??d,intent,plan.positions);
 try{out.contract=require('./freeze.cjs').verify(intent,d.value??d,'placement',plan)}
 catch(e){out.contract={verified:false,reason:e.message};out.status='BLOCKED'}
 if(out.functional.failed.length)out.status='BLOCKED';
 console.log(JSON.stringify({...out,planSHA256:sha(p),snapshotSHA256:sha(b)},null,2));
 if(out.status==='BLOCKED')process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}
