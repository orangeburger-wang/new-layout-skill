'use strict';
const assert=require('node:assert/strict');
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function validate(d,l){
 const rules=new Map();
 for(const [key,v] of Object.entries(l.pinEntries||{})){
  const rows=d.geo.flatMap(c=>c.pads.filter(p=>c.ref+'.'+p.pin===key).map(p=>({p,c})));
  assert(rows.length===1,'末段焊盘不唯一 '+key);
  const {p,c}=rows[0],b=p.box,w=(b.maxX-b.minX)*.0254,h=(b.maxY-b.minY)*.0254;
  assert(/^U\d/i.test(c.ref)&&p.shape[0]==='RECT'&&[1,2].includes(p.layer)&&p.net===v.net&&Number.isFinite(v.width)&&v.width>=l.minWidthMM&&v.width<l.widthByNet[p.net]&&
   Math.abs(Math.min(w,h)-v.width)<=.001&&Number.isFinite(v.maxMM)&&v.maxMM>0,'末段须匹配 IC 矩形焊盘短边、网络和冻结限值 '+key);
  const axis=w>h?0:1,sign=Math.sign(axis?p.y-c.y:p.x-c.x);
  assert(sign&&Math.abs(w-h)>.001,'末段出线方向不明 '+key);
  rules.set(key,{...v,key,axis,sign,layer:p.layer,center:[p.x*.0254,p.y*.0254]})
 }
 return rules
}
function checkSegments(d,l,segs,tol=0){
 const rules=validate(d,l),seen=new Set(),full=s=>l.widthByNet?.[s.net]??l.minWidthMM;
 const other=(s,p)=>dist(s.a,p)<.00001?s.b:dist(s.b,p)<.00001?s.a:null;
 for(const s of segs){
  const w=s.r*2;
  assert(Number.isFinite(w)&&w+tol+1e-9>=l.minWidthMM,'线宽低于全局下限 '+s.net);
  if(w+tol+1e-9>=full(s))continue;
  const v=[...rules.values()].find(t=>t.net===s.net&&t.layer===s.layer&&Math.abs(t.width-w)<=tol+1e-9&&other(s,t.center));
  assert(v&&!seen.has(v.key),'线宽低于冻结要求或重复使用末段 '+s.net);
  const end=other(s,v.center),i=v.axis;
  assert((end[i]-v.center[i])*v.sign>0&&Math.abs(end[1-i]-v.center[1-i])<.00001&&dist(end,v.center)<=v.maxMM+.00001,'末段方向或长度不合规 '+v.key);
  assert(segs.some(t=>t.net===s.net&&t.layer===s.layer&&t.r*2+tol+1e-9>=full(t)&&other(t,end)&&(other(t,end)[i]-end[i])*v.sign>0),'末段未恢复主干线宽 '+v.key);
  seen.add(v.key)
 }
}
function proofSegments(proof){
 return proof.paths.flatMap(p=>{
  if(p.widths!==undefined)assert(Array.isArray(p.widths)&&p.widths.length===p.pts.length-1,'预演分段数量错误');
  return p.pts.slice(1).map((b,i)=>{
   const width=p.widths===undefined?proof.width:p.widths[i];
   assert(Number.isFinite(width)&&width>0,'预演宽度错误');
   return {a:p.pts[i],b,r:width/2,net:p.net,layer:proof.layer}
  })
 })
}
module.exports={validate,checkSegments,proofSegments};
