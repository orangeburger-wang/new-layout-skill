'use strict';
// Straight segments on one outer layer. Screening only, never an actual connectivity test.
const {shape,distance}=require('./route-quality.cjs');
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),round=x=>+x.toFixed(6);
module.exports=function preview({functional,pads,segGap,digest,proof}){
 const failures=[],routes=[],all=[],flows=functional.flows||[];
 const fail=(object,why)=>failures.push({criterion:'D-17',object,why});
 const result=()=>({scope:'single-layer pad and branch screening only',passed:!failures.length&&routes.length===flows.length,failures,routes});
 if(!proof||!flows.length||proof.units!=='mm'||proof.snapshotSHA256!==digest||proof.intentSHA256!==functional.sha256||
 ![1,2].includes(proof.layer)||![proof.width,proof.clearance].every(x=>Number.isFinite(x)&&x>0)||
 !Array.isArray(proof.paths)||proof.paths.length!==flows.length){
   fail('供电路径','缺少预演或快照、功能表、单位、层、线宽、间距、分支数不匹配');return result()
 }
 const {width,clearance,layer}=proof, active=pads.filter(p=>p.layer===layer||p.layer===12);
 for(const [i,f] of flows.entries()){
  const id='F'+(i+1),{pts,keys,net}=proof.paths[i]||{},base=failures.length;
  const row={id,keys:f.keys,net,anchors:[],obstacles:[],conflicts:[]};routes.push(row);
  if(!net||JSON.stringify(keys)!==JSON.stringify(f.keys)||!Array.isArray(pts)||pts.length<keys.length||
   !pts.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))){
   fail(id,'分支表、坐标或中间节点缺失');continue
  }
  let prev=-1;
  for(const [j,k] of keys.entries()){
   const matches=active.filter(p=>p.key===k);
   if(matches.length!==1||matches[0].net!==net){fail(id+' '+k,'焊盘、工作层或网络不符');continue}
   const p=matches[0],ds=pts.map(q=>dist(q,p.center));
   const idx=j===0?0:j===keys.length-1?pts.length-1:ds.indexOf(Math.min(...ds));
   row.anchors.push({key:k,vertex:idx,actual:p.center.map(round),submitted:pts[idx],errorMM:round(ds[idx])});
   if(idx<=prev||ds[idx]>.005000001)fail(id+' '+k,'节点次序或中心偏差超限 '+round(ds[idx])+' mm');
   prev=idx
  }
  const wires=[],widths=proof.paths[i].widths;
  if(widths!==undefined&&(!Array.isArray(widths)||widths.length!==pts.length-1||!widths.every(w=>Number.isFinite(w)&&w>0))){
   fail(id,'分段线宽不符');continue
  }
  row.widths=widths??pts.slice(1).map(()=>width);
  for(let n=1;n<pts.length;n++){
   const a=pts[n-1],b=pts[n],r=row.widths[n-1]/2;
   if(dist(a,b)<.001){fail(id,'重复或退化段 '+n);continue}
   const w={id:id+'-'+n,net,layer,a,b,r};wires.push(w);
   for(const p of active)if(p.net!==net){
    const gap=segGap(a,b,p.box)-r;
    if(gap<clearance-1e-7)row.obstacles.push({segment:n,pad:p.key,net:p.net,gapMM:round(gap)})
   }
   for(const t of all)if(t.net!==net){
    const gap=distance(a,b,t.a,t.b)-r-t.r;
    if(gap<clearance-1e-7){
     row.conflicts.push({segment:n,against:t.id,gapMM:round(gap)});
     routes[t.index].conflicts.push({segment:t.id,against:w.id,gapMM:round(gap)})
    }
   }
  }
  all.push(...wires.map(t=>({...t,index:i})));
  row.geometry=shape(wires,active);
  if(row.obstacles.length)fail(id,'对异网或无网焊盘净距不足');
  if(Object.keys(row.geometry.totals).length)fail(id,'线段角度、折返或抖动异常');
  row.individual=failures.length===base
 }
 for(const row of routes){
  if(row.conflicts.length)fail(row.id,'支路与其他网络支路发生干涉');
  row.passed=!!row.individual&&!row.conflicts.length
 }
 return {...result(),width,clearance,layer}
}
