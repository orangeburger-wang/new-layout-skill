'use strict';
// Coordinates and widths are in mm. No EDA or filesystem access.
const eps=1e-7,quant=.001;
const len=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const near=(a,b)=>len(a,b)<quant;
const xy=a=>a.map(x=>+x.toFixed(6));
const key=(t,p)=>JSON.stringify([t.layer,t.net,...xy(p)]);
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function pointLine(p,a,b){
 const x=b[0]-a[0],y=b[1]-a[1],u=Math.min(1,Math.max(0,((p[0]-a[0])*x+(p[1]-a[1])*y)/(x*x+y*y||1)));
 return len(p,[a[0]+u*x,a[1]+u*y])
}
function distance(a,b,c,d){
 if(cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0)return 0;
 return Math.min(pointLine(a,c,d),pointLine(b,c,d),pointLine(c,a,b),pointLine(d,a,b))
}
function direction(a,b){
 const x=b[0]-a[0],y=b[1]-a[1];
 if(Math.min(Math.abs(x),Math.abs(y),Math.abs(Math.abs(x)-Math.abs(y)))>Math.min(.004,.005*Math.hypot(x,y)))return -1;
 return (Math.round(Math.atan2(y,x)*4/Math.PI)+8)%8
}
function shape(wires,pads,holes=[]){
 const nodes=new Map(),seen=new Set(),issues=[],totals={},nets={},viaJunctions=[];
 const issue=(kind,t,at,end)=>{
   totals[kind]=(totals[kind]||0)+1;
   const n=nets[t.net]??={};n[kind]=(n[kind]||0)+1;
   if(issues.length<150)issues.push({kind,net:t.net,layer:t.layer,id:t.id,xy:xy(at),end:end&&xy(end)})
 };
 const inPad=(t,p)=>pads.some(s=>s.net===t.net&&(s.layer===12||s.layer===t.layer)&&p[0]>=s.box[0]&&p[1]>=s.box[1]&&p[0]<=s.box[2]&&p[1]<=s.box[3]);
 for(const t of wires){
  if(direction(t.a,t.b)<0)issue('offAngle',t,t.a,t.b);
  for(const p of [t.a,t.b]){
   const k=key(t,p);if(!nodes.has(k))nodes.set(k,[]);
   nodes.get(k).push(t)
  }
 }
 let collapsed=0;
 const follow=(start,begin)=>{
  const runs=[];let t=start,p=begin;
  while(t&&!seen.has(t)){
   seen.add(t);const q=key(t,p)===key(t,t.a)?t.b:t.a;
   const d=direction(p,q),last=runs.at(-1);
   if(last&&d>=0&&d===last.dir&&Math.abs(last.t.r-t.r)<eps&&direction(last.a,q)===d){
    last.b=q;collapsed++
   }else runs.push({t,a:p,b:q,dir:d});
   const adjacent=nodes.get(key(t,q));
   t=adjacent.length===2?adjacent.find(x=>!seen.has(x)):null;p=q
  }
  let active=false;
  for(let i=1;i<runs.length;i++){
   const r=runs[i],prev=runs[i-1];
   if(r.dir>=0&&prev.dir>=0){
    let turn=Math.abs(r.dir-prev.dir);turn=Math.min(turn,8-turn);
    if(turn>=2&&!inPad(r.t,r.a)){
     const h=holes.find(h=>h.through&&h.net===r.t.net&&near(h.p,r.a));
     if(turn===3&&h)viaJunctions.push({net:r.t.net,layer:r.t.layer,xy:xy(r.a),via:h.id});
     else issue(turn===2?'right':turn===4?'reverse':'acute',r.t,r.a)
    }
   }
   if(i<3)continue;
   const [a,b,c,d]=runs.slice(i-3,i+1);
   const alternating=a.dir>=0&&b.dir>=0&&a.dir===c.dir&&b.dir===d.dir&&[1,7].includes(Math.abs(a.dir-b.dir));
   const short=x=>len(x.a,x.b)<=Math.max(.30,4*x.t.r)+eps;
   const jitter=alternating&&short(b)&&short(c)&&(short(a)||short(d));
   if(jitter&&!active)issue('staircase',a.t,a.a,d.b);
   active=jitter
  }
 };
 for(const t of wires)for(const p of [t.a,t.b])if(!seen.has(t)&&nodes.get(key(t,p)).length!==2)follow(t,p);
 for(const t of wires)if(!seen.has(t))follow(t,t.a);
 // Check explicit branch vertices and line ends meeting a trunk midspan.
 const checked=new Set();
 for(const t of wires)for(const p of [t.a,t.b]){
  const k=key(t,p);if(checked.has(k))continue;checked.add(k);
  const incident=nodes.get(k);
  if(incident.length===2||inPad(t,p))continue;
  const dirs=incident.map(s=>direction(p,key(s,s.a)===k?s.b:s.a)).filter(x=>x>=0);
  if(incident.length===1)for(const s of wires){
   if(s.layer!==t.layer||s.net!==t.net||s===t||pointLine(p,s.a,s.b)>eps)continue;
   dirs.push(direction(p,s.a),direction(p,s.b))
  }
  if(dirs.some((a,i)=>a>=0&&dirs.slice(i+1).some(b=>b>=0&&[2,6].includes(Math.abs(a-b)))))issue('rightBranch',t,p)
 }
 return {segments:wires.length,collinearJoins:collapsed,totals,nets,examples:issues,viaJunctions}
}
function prepare(plan,cu,pads,check){
 const segments=[],transitions=[],bad=[],joints=new Map(),edgesSeen=new Set();
 for(const [i,r] of plan.routes.entries()){
  check(typeof r.net==='string'&&r.net&&pads.some(p=>p.net===r.net)&&Number.isFinite(r.width)&&r.width>0&&Array.isArray(r.pts)&&r.pts.length>=2,'候选网络、线宽或路径无效 '+i);
  let count=0;
  for(const [j,p] of r.pts.entries()){
   check(Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)&&cu.has(p[2]),'候选点坐标或层无效 '+i+' / '+j);
   if(!j)continue;
   const q=r.pts[j-1],a=q.slice(0,2),b=p.slice(0,2);
   if(q[2]!==p[2]){
    if(len(a,b)>eps)bad.push({kind:'layerJump',net:r.net,a,b});
    else transitions.push({net:r.net,xy:a,from:q[2],to:p[2]});
    continue
   }
   if(len(a,b)<eps){bad.push({kind:'duplicatePoint',net:r.net,xy:a});continue}
   const edge=JSON.stringify([p[2],...[xy(a),xy(b)].sort()]);
   if(edgesSeen.has(edge))bad.push({kind:'duplicateSegment',net:r.net,a,b,layer:p[2]});
   edgesSeen.add(edge);
   const s={id:'route-'+i,net:r.net,layer:p[2],r:r.width/2,a,b};segments.push(s);count++;
   // Same-XY samples inside overlapping runs are not necessarily layer changes.
   for(const pt of [j===1?a:null,j===r.pts.length-1?b:null].filter(Boolean)){
    const k=JSON.stringify([r.net,...xy(pt)]);
    if(!joints.has(k))joints.set(k,{net:r.net,xy:pt,layers:new Set()});
    joints.get(k).layers.add(s.layer)
   }
  }
  if(!count)bad.push({kind:'emptyRoute',net:r.net})
 }
 for(const {net,xy:p,layers} of joints.values()){
  const a=[...layers];for(const layer of a.slice(1))if(!transitions.some(t=>t.net===net&&near(t.xy,p)&&[t.from,t.to].includes(layer)&&[t.from,t.to].includes(a[0])))
   transitions.push({net,xy:p,from:a[0],to:layer})
 }
 return {segments,transitions,bad}
}
function inspect({plan,candidate,wires,pads,vias,proposed,edges,segGap,pointGap}){
 const {segments,transitions,bad}=candidate;
 const inside=([x,y])=>edges.reduce((parity,[[u,v],[a,b]])=>
  (v>y)!==(b>y)&&x<u+(a-u)*(y-v)/(b-v)?!parity:parity,false);
 for(const h of proposed){
  if(!inside(h.p))bad.push({kind:'viaOutside',id:h.id,net:h.net});
  if(!segments.some(t=>t.net===h.net))bad.push({kind:'orphanVia',id:h.id,net:h.net})
 }
 for(const t of segments)if(!inside(t.a)||!inside(t.b))bad.push({kind:'traceOutside',id:t.id,net:t.net});
 const clearance=plan.clearanceMM,board=plan.edgeGapMM;
 const allHoles=[...proposed,...vias],gaps=new Map();
 function record(kind,a,b,g,limit){
  if(g>eps&&g>=limit-eps)return;
  const id=a.id+'|'+b.id+'|'+kind;
  if(gaps.has(id)&&gaps.get(id).gapMM<=g)return;
  gaps.set(id,{kind,net:a.net,id:a.id,other:b.key||b.id,otherNet:b.net,layer:a.layer,xy:xy(a.a||a.p),gapMM:+g.toFixed(6),targetMM:limit})
 }
 for(const tr of transitions){
  const hole=allHoles.find(v=>v.net===tr.net&&near(v.p,tr.xy)&&v.through);
  const pad=pads.find(p=>p.net===tr.net&&p.layer===12&&p.hole&&near(p.center,tr.xy));
  const both=[tr.from,tr.to].every(layer=>[...segments,...wires].some(s=>s.layer===layer&&s.net===tr.net&&pointLine(tr.xy,s.a,s.b)<quant));
  tr.bridge=hole?.id||pad?.key||null;
  if(!tr.bridge||!both)bad.push({kind:!tr.bridge?'missingVia':'missingLayerLeg',...tr})
 }
 const universe=[...segments,...wires];
 for(const [i,s] of segments.entries()){
  const duplicate=wires.find(t=>s.layer===t.layer&&s.net===t.net&&
   ((near(s.a,t.a)&&near(s.b,t.b))||(near(s.a,t.b)&&near(s.b,t.a))));
  if(duplicate)bad.push({kind:'alreadyWritten',id:s.id,existing:duplicate.id,net:s.net});
  for(const p of pads)if(p.net!==s.net&&(p.layer===12||p.layer===s.layer))record('pad',s,p,segGap(s.a,s.b,p.box)-s.r,clearance);
  for(let j=i+1;j<universe.length;j++){
   const t=universe[j];if(t.layer!==s.layer||s.net===t.net)continue;
   const d=s.r+t.r+clearance+eps;
   if(Math.max(t.a[0],t.b[0])+d<Math.min(s.a[0],s.b[0])||Math.max(s.a[0],s.b[0])+d<Math.min(t.a[0],t.b[0])||Math.max(t.a[1],t.b[1])+d<Math.min(s.a[1],s.b[1])||Math.max(s.a[1],s.b[1])+d<Math.min(t.a[1],t.b[1]))continue;
   record('trace',s,t,distance(s.a,s.b,t.a,t.b)-s.r-t.r,clearance)
  }
  for(const h of allHoles)if(h.net!==s.net)record('via',s,h,pointLine(h.p,s.a,s.b)-s.r-h.r,clearance);
  for(const [a,b] of edges)record('outline',s,{id:'edge'},distance(a,b,s.a,s.b)-s.r,board)
 }
 for(const [i,h] of proposed.entries()){
  for(const [a,b] of edges)record('outline',h,{id:'edge'},pointLine(h.p,a,b)-h.r,board);
  for(const s of wires)if(s.net!==h.net)record('existingTrace',h,s,pointLine(h.p,s.a,s.b)-s.r-h.r,clearance);
  for(const t of allHoles.slice(i+1))record('viaPair',h,t,len(h.p,t.p)-h.r-t.r,h.net===t.net?0:clearance)
 }
 const out=[...gaps.values()].sort((a,b)=>a.gapMM-b.gapMM);
 return {transitions,invalid:bad,clearanceConflicts:out.length,examples:out.slice(0,100)}
}
module.exports={prepare,inspect,shape,distance};

