'use strict';
// Conservative centreline graph. Never infer conduction through a zone or a projection.
const {distance}=require('./route-quality.cjs');
const len=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1]),tol=.005000001;
const line=(p,t)=>distance(p,p,t.a,t.b);
const round=x=>+x.toFixed(6);
module.exports=function check({plan,pads,wires,vias,proposed,candidate,pointGap}){
 const ends=[],faults=[],islands=[];
 const segments=candidate.segments;
 for(const net of new Set(plan.routes.map(r=>r.net))){
  const legs=segments.filter(s=>s.net===net),old=wires.filter(s=>s.net===net),all=legs.concat(old);
  const holes=[...proposed,...vias].filter(v=>v.net===net&&v.through);
  const pp=pads.filter(p=>p.net===net),on=(p,l)=>p.layer===l||p.layer===12&&p.hole;
  const root=all.map((_,i)=>i);
  function find(i){while(root[i]!==i)i=root[i];return i}
  const union=(i,j)=>{root[find(j)]=find(i)};
  for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++){
   const a=all[i],b=all[j];
   if(a.layer===b.layer&&distance(a.a,a.b,b.a,b.b)<1e-5)union(i,j)
  }
  for(const h of holes){
   const ids=all.map((t,i)=>line(h.p,t)<1e-5?i:-1).filter(i=>i>=0);
   if(proposed.includes(h)&&new Set(ids.map(j=>all[j].layer)).size<2)faults.push({kind:'unusedBridge',net,via:h.id});
   for(const j of ids.slice(1))union(ids[0],j)
  }
  for(const p of pp.filter(p=>p.layer===12&&p.hole)){
   const ids=all.map((t,i)=>line(p.center,t)<=tol?i:-1).filter(i=>i>=0);
   for(const j of ids.slice(1))union(ids[0],j)
  }
  for(const [i,r] of plan.routes.entries())if(r.net===net){
   for(const [side,pt] of [['from',r.pts[0]],['to',r.pts.at(-1)]]){
    const [x,y,l]=pt,wanted=r[side],near=pp.filter(p=>on(p,l)).sort((a,b)=>len(pt,a.center)-len(pt,b.center))[0];
    const offset=near?len(pt,near.center):Infinity;
    const joint=all.some(s=>s.id!=='route-'+i&&s.layer===l&&line(pt,s)<1e-5);
    const key=offset<=tol?near.key:null;
    const row={net,index:i,side,xy:[x,y],layer:l,key,joint,nearest:near?.key,offsetMM:round(offset),edgeGapMM:near?round(pointGap(pt,near.box)-r.width/2):null};
    ends.push(row);
    if(wanted!==undefined?key!==wanted||!key:!key&&!joint)faults.push({kind:'unlandedEndpoint',...row,expected:wanted})
   }
  }
  for(const k of new Set(legs.map((_,i)=>find(i)))){
   const chain=all.filter((_,i)=>find(i)===k);
   const keys=pp.filter(p=>chain.some(t=>on(p,t.layer)&&line(p.center,t)<=tol)).map(p=>p.key);
   const row={net,keys,segments:chain.length};
   islands.push(row);
   if(new Set(keys).size<2)faults.push({kind:'floatingIsland',...row})
  }
 }
 return {ends,islands,faults}
}

