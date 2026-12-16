'use strict';
// Short octilinear escapes on an untracked candidate. A miss is not a proof of impossibility.
const {distance}=require('./route-quality.cjs'),{segGap}=require('./audit.cjs'),assert=require('node:assert/strict');
const len=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]),round=n=>+n.toFixed(5);
const rect=p=>[p.x-p.w,p.y-p.h,p.x+p.w,p.y+p.h];
function paths(a,b){
 const dx=b[0]-a[0],dy=b[1]-a[1],z=Math.min(Math.abs(dx),Math.abs(dy));
 const x=Math.sign(dx)*z,y=Math.sign(dy)*z,u=dx-x,v=dy-y;
 if(z<1e-7)return [[a,b]];
 const diag=Math.hypot(u,v)<1e-7,options=diag?[[a,b]]:[];
 for(const k of diag?[]:[0,1,.5,.25,.75]){
  const p=[a[0]+k*u,a[1]+k*v],q=[p[0]+x,p[1]+y];
  options.push([a,...(k>0?[p]:[]),...(k<1?[q]:[]),b]);
  if(k>0&&k<1)options.push([a,[a[0]+x*k,a[1]+y*k],[b[0]-x*(1-k),b[1]-y*(1-k)],b])
 }
 // Add a straight escape, diagonal, then a perpendicular landing.
 for(const d of [.4,.6,.8,1,1.2]){
  const h=z-d;
  if(h<.2)continue;
  const i=h*Math.sign(dx),j=h*Math.sign(dy);
  options.push([a,[b[0]-i,a[1]],[b[0],a[1]+j],b],
               [a,[a[0],b[1]-j],[a[0]+i,b[1]],b])
 }
 return options
}
function probe(geo,loops,limits,area){
 const pads=geo.pads,by=new Map(pads.map(t=>[t.id,t])),keep=area.keepouts||[],[x,y,X,Y]=area.box;
 assert(area.box.length===4&&area.box.every(Number.isFinite)&&x<X&&y<Y&&keep.every(r=>r.length===4&&r.every(Number.isFinite)&&r[0]<r[2]&&r[1]<r[3]),'需矩形板框和有效禁区');
 const inside=(r,m)=>r[0]>=x+m&&r[1]>=y+m&&r[2]<=X-m&&r[3]<=Y-m;
 const edge=[];
 for(const t of [...geo.bodies,...pads,...geo.silk]){
  const b=rect(t);
  if(!inside(b,t.center?limits.edgeGapMM:0)||keep.some(z=>b[0]<z[2]&&b[2]>z[0]&&b[1]<z[3]&&b[3]>z[1]))edge.push(t.id)
 }
 const rows=[],used=[],clear=limits.clearanceMM;
 let weighted=0,power=0;
 function attempt(f,branch=false){
  const p=by.get(f.from),q=by.get(f.to);
  assert(p&&q&&p.net&&p.net===q.net&&p.net===f.net&&p!==q&&f.weight>0&&Number.isFinite(f.weight),'通道焊盘、网络或权重错误 '+f.from+' '+f.to);
  const a=p.center,b=q.center,mm=len(a,b),width=limits.widthByNet?.[f.net]??limits.minWidthMM;
  const row={...f,mm:round(mm),width};
  if(!branch){
   rows.push(row);weighted+=mm*f.weight;
   if(f.weight>=4||f.role==='RETURN')power+=mm;
  }
  if(f.role==='RETURN'){row.state='RESERVE';return row}
  if(p.layer!==q.layer||![1,2].includes(p.layer)){row.state='LAYER_REVIEW';return row}
  const first=limits.pinEntries?.[p.id],last=limits.pinEntries?.[q.id];
  function leave(t,rule){
   const u=t.center.slice(),axis=t.w>t.h?0:1;
   if(rule){
    const siblings=pads.filter(x=>x.id.split('.')[0]===t.id.split('.')[0]);
    const mid=siblings.reduce((n,x)=>n+x.center[axis],0)/siblings.length;
    u[axis]+=Math.sign(u[axis]-mid)*rule.maxMM
   }
   return u
  }
  const u=leave(p,first),v=leave(q,last);
  const candidates=paths(u,v).map(row=>[...(first?[a]:[]),...row,...(last?[b]:[])]);
  const hint=area.hints?.[f.from+'>'+f.to];
  if(Array.isArray(hint)&&hint.length>=2&&hint.every(z=>Array.isArray(z)&&z.length===2&&z.every(Number.isFinite))&&
    len(hint[0],a)<.00001&&len(hint.at(-1),b)<.00001&&(!first||len(hint[1],u)<.00001)&&(!last||len(hint.at(-2),v)<.00001))
   candidates.unshift([a,...hint.slice(1,-1),b]);
  let reason;
  for(const pts of candidates){
   let fail=null;
   const parts=[];
   for(let i=1;i<pts.length&&!fail;i++){
    const radius=((i===1?first?.width:undefined)??(i===pts.length-1?last?.width:undefined)??width)/2,margin=radius+clear;
    const start=pts[i-1],end=pts[i],s={a:start,b:end,r:radius,layer:p.layer,net:f.net};
    const dx=Math.abs(end[0]-start[0]),dy=Math.abs(end[1]-start[1]);
    if(len(start,end)<.001||Math.min(dx,dy,Math.abs(dx-dy))>.00001||(first||last)&&pts.length<2+Number(!!first)+Number(!!last))fail='invalid leg';
    if(![start,end].every(t=>inside([...t,...t],radius+limits.edgeGapMM))||keep.some(k=>segGap(start,end,k)<margin))fail='edge/keepout';
    if(!fail)fail=pads.find(t=>t.net!==f.net&&(t.layer===12||t.layer===p.layer)&&segGap(start,end,rect(t))<margin-1e-7)?.id;
    if(!fail)fail=used.find(t=>t.net!==f.net&&t.layer===p.layer&&distance(start,end,t.a,t.b)<margin+t.r-1e-7)?.net;
    parts.push(s)
   }
   if(!fail){row.state='OPEN_PATH';row.widths=parts.map(s=>2*s.r);row.pts=pts.map(t=>t.map(round));used.push(...parts);break}
   reason??=fail
  }
  if(!row.state){row.state='REPLAN';row.firstObstacle=reason}
  return row
 }
 for(const f of loops)attempt(f);
 // Grow from already proved pads, shortest branch first. Each new
 // edge has a previously visited parent, with no switches of layer.
 const pending=rows.filter(t=>t.state==='REPLAN'&&['SW','FB'].includes(t.role));
 while(pending.some(r=>r.state==='REPLAN')){
  const options=[];
  for(const r of pending.filter(t=>t.state==='REPLAN'))for(const parent of rows){
   if(parent.state!=='OPEN_PATH'||parent.from!==r.from||parent.net!==r.net||parent.role!==r.role||parent.to===r.to||parent.width!==r.width)continue;
   options.push({parent,r,d:len(by.get(parent.to).center,by.get(r.to).center)})
  }
  let progress=false;
  for(const {parent,r} of options.sort((a,b)=>a.d-b.d)){
   const leg=attempt({role:r.role,from:parent.to,to:r.to,net:r.net,weight:r.weight},true);
   if(leg.state!=='OPEN_PATH')continue;
   r.widths=parent.widths.concat(leg.widths);r.viaPad=parent.to;r.pts=parent.pts.concat(leg.pts.slice(1));r.branchPts=leg.pts;
   r.state='OPEN_PATH';r.directObstacle=r.firstObstacle;delete r.firstObstacle;progress=true;break
  }
  if(!progress)break
 }
 const unresolved=rows.filter(t=>!['OPEN_PATH','RESERVE'].includes(t.state));
 const length=pts=>pts.slice(1).reduce((sum,b,i)=>sum+len(pts[i],b),0);
 for(const t of rows.filter(t=>t.state==='OPEN_PATH')){
  t.pathMM=round(length(t.pts));
  t.addedMM=t.branchPts?round(length(t.branchPts)):t.pathMM;
  t.detourMM=round(t.pathMM-t.mm)
 }
 const criticalDetour=rows.filter(t=>['FB','SW','BST','VIN','INTVCC'].includes(t.role)&&t.state==='OPEN_PATH')
  .reduce((sum,t)=>sum+Math.max(0,t.detourMM)*t.weight,0);
 return {edge,unresolved:unresolved.length,weighted:round(weighted),power:round(power),criticalDetour:round(criticalDetour),rows}
}
module.exports={paths,probe};

