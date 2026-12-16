'use strict';
// Virtual clearance envelopes only. Never populate connectivity or create EDA objects.
const {distance}=require('./route-quality.cjs');
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
module.exports=function reserve({plan,limits,pads,edges,wires,holes,zones,segGap,pointGap,viaGap}){
 const cfg=limits.groundPlane,failures=[],sites=[],seen=new Set();
 if(!cfg||cfg.net!=='GND'||typeof cfg.assumed!=='boolean'||![cfg.outer,cfg.drill,cfg.maxAccessMM].every(v=>Number.isFinite(v)&&v>0)||cfg.outer<=cfg.drill||!Array.isArray(plan.groundReservations))
  return {ok:false,failures:['未冻结地平面条件或缺少留孔清单']};
 const {net,assumed}=cfg,targets=pads.filter(p=>p.net===net),gap=plan.clearanceMM;
 const inside=([x,y])=>edges.reduce((v,[[a,b],[c,d]])=>(b>y)!==(d>y)&&x<a+(c-a)*(y-b)/(d-b)?!v:v,false);
 for(const s of plan.groundReservations){
  const {pad,xy:b,outer,drill,accessWidth}=s,p=targets.filter(t=>t.key===pad);
  if(p.length!==1||!Array.isArray(b)||b.length!==2||!b.every(Number.isFinite)||outer!==cfg.outer||drill!==cfg.drill||!Number.isFinite(accessWidth)||accessWidth<(limits.widthByNet?.[net]??limits.minWidthMM)){
   failures.push({pad,reason:'地焊盘或留位尺寸无效'});continue
  }
  const a=p[0].center,r=outer/2,h=accessWidth/2,accessMM=dist(a,b),min={};
  const test=(kind,id,value,limit)=>{
   if(!min[kind]||value<min[kind].mm)min[kind]={id,mm:value};
   if(!Number.isFinite(value)||value<limit-1e-7)failures.push({pad,kind,id,value,limit})
  };
  if(!inside(b)||!inside(a)||accessMM>cfg.maxAccessMM+1e-7)failures.push({pad,reason:'板外或超出就近范围'});
  for(const t of pads){
   const v=pointGap(b,t.box)-r;
   test('viaPad',t.key,v,t.net===net?viaGap:Math.max(viaGap,gap));
   if(t.net!==net)test('accessPad',t.key,segGap(a,b,t.box)-h,gap)
  }
  for(const t of wires)if(t.net!==net){
   test('viaTrace',t.id,distance(b,b,t.a,t.b)-t.r-r,gap);
   test('accessTrace',t.id,distance(a,b,t.a,t.b)-h-t.r,gap)
  }
  for(const t of holes){
   test('viaVia',t.id,dist(b,t.p)-r-t.r,gap);
   if(t.net!==net)test('accessVia',t.id,distance(a,b,t.p,t.p)-h-t.r,gap)
  }
  for(const t of sites)test('viaVia',t.pad,dist(b,t.xy)-r-t.outer/2,gap);
  for(const [u,v] of edges)test('edge','outline',Math.min(distance(b,b,u,v)-r,distance(a,b,u,v)-h),plan.edgeGapMM);
  for(const z of zones)if(!z.allow?.includes(net))test('zone',z.ref,Math.min(pointGap(b,z.box)-r,segGap(a,b,z.box)-h),gap);
  seen.add(pad);sites.push({...s,accessMM,min})
 }
 const missing=targets.filter(t=>!seen.has(t.key)).map(t=>t.key);
 return {ok:!!targets.length&&!failures.length&&!missing.length&&seen.size===targets.length,net,assumed,pads:targets.length,count:sites.length,missing,failures,sites}
};
