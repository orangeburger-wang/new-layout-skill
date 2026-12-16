'use strict';
// Evaluate the same reviewed functional specification against a dry run or a readback.
const fs=require('node:fs'),crypto=require('node:crypto');
const has=x=>typeof x==='string'&&x.trim().length>0;
const chk=(test,why)=>{if(!test)throw Error(why)};
const round=x=>+x.toFixed(4),ref=key=>key.split('.')[0];
const distance=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y);
module.exports=function evaluate(d,file,positions){
 const capacitors=d.geo.filter(c=>/^C\d+$/i.test(c.ref));
 const failed=[],caps=[],flows=[],links=[],owners=new Map(),pads=new Map(),used=new Set();
 const fail=(criterion,object,why)=>failed.push({criterion,object,why});
 if(!file){
   if(capacitors.length)fail('D-15','intent','未提供独立核实的全部电容归属与电源分支表');
   return {required:!!capacitors.length,failed}
 }
 const bytes=fs.readFileSync(file),spec=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
 chk(spec.units==='mm'&&spec.project===d.project&&spec.sourcePcb===(d.sourcePcb||d.pcb)&&spec.schematic&&(d.sourceSch||d.schId)===spec.schematic&&has(spec.basis),'功能表工程、源 PCB、原理图或依据不符');
 for(const c of d.geo){
  const [x,y,rot]=positions?.[c.ref]??[c.x*.0254,c.y*.0254,c.rotation];
  const a=(rot-c.rotation)*Math.PI/180;
  for(const p of c.pads){
   const u=(p.x-c.x)*.0254,v=(p.y-c.y)*.0254,k=c.ref+'.'+p.pin;
   pads.set(k,pads.has(k)?null:{net:p.net,x:x+u*Math.cos(a)-v*Math.sin(a),y:y+u*Math.sin(a)+v*Math.cos(a)})
  }
 }
 const get=k=>{const p=pads.get(k);chk(p,'焊盘不存在或同号多焊盘需另验 '+k);return p};
 for(const [owner,parts] of Object.entries(spec.modules)){
  for(const name of [owner,...parts]){
   chk(d.geo.some(c=>c.ref===name)&&!owners.has(name),'模块表中位号不存在或重复 '+name);
   owners.set(name,owner)
  }
 }
 for(const c of d.geo)if(!owners.has(c.ref))fail('D-15',c.ref,'未划分主模块');
 for(const t of spec.caps){
  const name=ref(t.pad),c=d.geo.find(c=>c.ref===name),a=get(t.pad),b=get(t.target);
  chk(!used.has(name)&&c?.pads.length===2&&Number.isFinite(t.maxMM)&&t.maxMM>0&&t.nF>0&&has(t.role)&&has(t.net),'电容重复、非两端或缺少参数 '+name);
  used.add(name);
  if(!owners.has(name)||owners.get(name)!==owners.get(ref(t.target))||a.net!==t.net||b.net!==t.net||ref(t.target)===name)fail('D-15',name,'主模块、供电脚或网络不匹配');
  const other=c.pads.find(p=>name+'.'+p.pin!==t.pad),otherKey=name+'.'+other.pin;
  let returnMM=null;
  if(t.role==='coupling'){
   if(!spec.links.some(([x,y,n])=>[x,y].includes(otherKey)&&other.net===n&&n!==t.net))fail('D-15',name,'耦合电容缺另一端信号路径')
  }else{
   const g=get(t.ground);
   if(!other.net||other.net!==g.net||g.net===t.net)fail('D-15',name,'返回端网络错误');
   returnMM=round(distance(get(otherKey),g))
  }
  const l=distance(a,b);
  caps.push({...t,owner:owners.get(name),mm:round(l),excessMM:round(Math.max(0,l-t.maxMM)),other:otherKey,returnMM});
  if(l>t.maxMM+1e-6)fail(t.role==='crystal'?'D-02':'D-01',name,'目标脚中心距超预算')
 }
 for(const c of capacitors)if(!used.has(c.ref))fail('D-15',c.ref,'电容未分配');
 const visited=new Set(),entries=new Map(),usedEntries=new Set();
 for(const e of spec.moduleEntries||[]){
  chk(spec.scope==='module'&&has(e.pad)&&has(e.external)&&has(e.approach)&&!entries.has(e.pad),'模块供电入口需独立范围、唯一焊盘、外部来源及进线方向');
  entries.set(e.pad,e)
 }
 for(const keys of spec.flows){
  const entry=entries.get(keys[0]);
  chk(keys.length>=(entry?2:3)&&new Set(keys).size===keys.length,'支路需源、经过焊盘及负载');
  if(entry){
   chk(!usedEntries.has(keys[0])&&entry.net===get(keys[0]).net&&caps.some(t=>t.pad===keys[0]&&['bulk','bypass'].includes(t.role)),'模块入口焊盘重复、错网或未定义电容');
   usedEntries.add(keys[0])
  }
  const pts=keys.map(get),start=pts[0],end=pts.at(-1),target=keys.at(-1);
  const direct=distance(start,end);
  chk(direct>0&&start.net&&pts.every(p=>p.net===start.net),'电源路径错网或端点重合 '+target);
  const seq=keys.slice(entry?0:1,-1).map(k=>caps.find(t=>t.pad===k));
  let order=true;
  for(const [i,t] of seq.entries()){
   if(!t||!['bulk','bypass'].includes(t.role)||t.target!==target||visited.has(t.pad)||i&&seq[i-1]?.nF<t.nF)fail('D-15',target,'分支错配、重复或未按容量降序');
   if(t)visited.add(t.pad)
  }
  const proj=pts.map(p=>((p.x-start.x)*(end.x-start.x)+(p.y-start.y)*(end.y-start.y))/direct);
  const length=pts.slice(1).reduce((s,p,i)=>s+distance(pts[i],p),0);
  const toLoad=pts.map(p=>distance(p,end));
  for(let i=1;i<pts.length;i++)if(proj[i]<proj[i-1]-.001||toLoad[i]>toLoad[i-1]+.001)order=false;
  const overhead=length-direct;
  if(!order||overhead>Math.max(1.5,.35*direct))fail('D-17',target,'电源经过顺序倒退或绕行过大，调整器件朝向和支路入口');
  flows.push({keys,order,projectionMM:proj.map(round),toLoadMM:toLoad.map(round),directMM:round(direct),viaCapsMM:round(length),extraMM:round(overhead)})
 }
 chk(entries.size===usedEntries.size,'存在未使用的模块入口');
 for(const c of caps)if(['bulk','bypass'].includes(c.role)&&!visited.has(c.pad))fail('D-15',c.pad,'缺少电源经过关系');
 for(const [a,b,net,max] of [...spec.links,...(spec.otherLoads||[])]){
  const x=get(a),y=get(b),l=distance(x,y);
  if(x.net!==net||y.net!==net)fail('D-15',a+'→'+b,'跨网虚连');
  if(max&&l>max+1e-6)fail(/OSC|XTAL/.test(net)?'D-02':'D-17',a+'→'+b,'关键引脚对超过布局预算');
  links.push({a,b,net,mm:round(l),max})
 }
 return {required:true,scope:spec.scope||'board',moduleEntries:[...entries.values()],ownerCount:owners.size,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),caps,flows,links,failed}
}
