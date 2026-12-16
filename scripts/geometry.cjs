'use strict';
// A conservative screen. A clear result always requires engineering review.
function decode(db,cu,xy,radius,dist){
  const wires=[],unsupported=[],primitives=[],edges=[];
  for(const [type,records] of db)for(const z of records){
    const board=z.layerId===11, copper=cu.has(z.layerId);
    if(!board&&!copper)continue;
    if(type!=='LINE'&&type!=='POLY'){
      if(['ARC','FILL','CIRCLE','REGION','TRACK','POLYLINE','SPLINE','RECT','SOLIDREGION'].includes(type))
        unsupported.push({type,id:z.id,layer:z.layerId});
      continue
    }
    let points=[];
    if(type==='LINE')points=[xy(z.startX,z.startY),xy(z.endX,z.endY)];
    else{
      const p=z.path;
      if(!Array.isArray(p)||p.some(x=>typeof x!=='number'&&x!=='L')||p.filter(x=>typeof x==='number').length%2){
        unsupported.push({type,id:z.id,layer:z.layerId,reason:'curve or unknown path'});continue
      }
      for(let j=0;j<p.length;){
        if(p[j]==='L')j++;
        points.push(xy(p[j++],p[j++]))
      }
    }
    const parts=[];
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i];if(dist(a,b)<1e-7)continue;
      if(board)edges.push([a,b]);
      else parts.push({id:z.id,net:z.netName,layer:z.layerId,a,b,r:radius(z.width)})
    }
    if(!board&&parts.length){wires.push(...parts);primitives.push({id:z.id,type,net:z.netName,layer:z.layerId,segments:parts.length})}
    else if(points.length<2||(!board&&!parts.length))unsupported.push({type,id:z.id,reason:'empty path'})
  }
  const vertices=new Map();
  for(const p of edges.flat()){
    const k=p.map(n=>n.toFixed(4)).join(',');
    vertices.set(k,(vertices.get(k)||0)+1)
  }
  const irregular=[...vertices].filter(([,degree])=>degree!==2).map(([xy,degree])=>({xy,degree}));
  return {wires,unsupported,primitives,edges,outline:{segments:edges.length,irregular}}
}
function review({report:r,d,items,comps,pads,wires,vias,outline,unsupported,primitives,rect,gap,dist,segGap,fixed}){
  const opt=r.opt,stage=opt.stage||'diagnostic',blockers=[],manual=[];
  const block=(test,msg)=>{if(test)blockers.push(msg)};
  const countBy=(all,get)=>{let m=new Map();for(const a of all){let k=get(a);m.set(k,(m.get(k)||0)+1)}return Object.fromEntries(m)};
  const cross=(p,q)=>Math.min(p[2],q[2])-Math.max(p[0],q[0]);
  const overlap=(p,q)=>[cross(p,q),Math.min(p[3],q[3])-Math.max(p[1],q[1])];
  const intersects=(p,q)=>Math.min(...overlap(p,q))>1e-6;
  let closest=null;const violations=[],bodies=[];
  for(let i=0;i<pads.length;i++)for(let j=i+1;j<pads.length;j++){
    const a=pads[i],b=pads[j];
    if(a.ref===b.ref||!(a.layer===b.layer||a.layer===12||b.layer===12))continue;
    const g=gap(a.box,b.box),hit=intersects(a.box,b.box);
    if(hit||g<(opt['pad-gap']||0)||!closest||g<closest.gap){
      const pair={a:a.key,b:b.key,nets:[a.net,b.net],gap:fixed(g),overlapXY:overlap(a.box,b.box).map(t=>fixed(Math.max(0,t)))};
      if(hit||g<(opt['pad-gap']||0))violations.push(pair);
      if(!closest||g<closest.gap)closest=pair
    }
  }
  const groups=[...comps.values()];
  for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++){
    const a=groups[i],b=groups[j];
    if(a.layer===b.layer&&intersects(a.box,b.box))bodies.push([a.ref,b.ref])
  }
  const silk=d.silk?.filter(t=>t.visible).map(t=>({...t,box:rect(t.box)}));
  const silkPad=[],silkText=[];
  if(silk)for(const [i,t] of silk.entries()){
    for(const s of silk.slice(i+1))if(s.layer===t.layer&&intersects(s.box,t.box))silkText.push([t.ref,s.ref]);
    for(const p of pads)if((p.layer===12||p.layer===(t.layer===3?1:2))&&intersects(t.box,p.box))silkPad.push([t.ref,p.key])
  }
  r.placement={closest,violations,bodyBoxCandidates:bodies,silk:silk?{visible:silk.length,silkPad,silkText}:null};
  r.outline=outline;r.unsupported=unsupported;
  const rats=d.rats?.items||[],errors=d.drc?.violations||[],id=new Map(pads.map(p=>[p.id,p.key+' ['+(p.net||'NC')+']']));
  for(const t of primitives)id.set(t.id,t.net||t.id);
  for(const v of vias)id.set(v.id,v.net);
  const nativeFindings=errors.filter(v=>v.errorType!=='No Connection').map(v=>({
    type:v.errorType,a:id.get(v.obj1)||v.obj1Type,b:id.get(v.obj2)||v.obj2Type,
    zeroDistance:v.minDistance===0,rule:v.ruleName,layers:v.layerIds
  }));
  r.native.byType=countBy(errors,t=>t.errorType);
  r.native.nonOpen=nativeFindings;
  r.native.ratlinesByNet=countBy(rats,t=>t.net);
  r.native.completeRatList=d.rats?.hasMore===false&&r.native.ratlines===rats.length;
  const nets=[...new Set([...pads,...vias,...primitives,...rats].map(t=>t.net).filter(Boolean))];
  const byNet=nets.map(net=>{
    const paths=primitives.filter(t=>t.net===net),lines=wires.filter(t=>t.net===net);
    const layers=[...new Set(paths.map(t=>t.layer))];
    const holes=vias.filter(t=>t.net===net).length;
    const padsOnNet=pads.filter(t=>t.net===net),th=padsOnNet.filter(t=>t.layer===12).length;
    const pending=rats.filter(t=>t.net===net);
    const pathLayer=new Map(paths.map(t=>[t.id,t.layer]));
    const unbridgedRats=pending.filter(t=>pathLayer.has(t.startId)&&pathLayer.has(t.endId)&&pathLayer.get(t.startId)!==pathLayer.get(t.endId));
    return {net,pads:padsOnNet.length,primitives:paths.length,layers,viaCount:holes,throughPads:th,
      totalPlanarMM:fixed(lines.reduce((s,l)=>s+dist(l.a,l.b),0)),
      rats:r.native.ratlinesByNet[net]??(r.native.completeRatList?0:null),crossLayerRats:unbridgedRats.length,
      sameXYBreaks:unbridgedRats.filter(t=>t.length===0&&Number.isFinite(t.start?.x)&&Number.isFinite(t.start?.y)&&t.start.x===t.end?.x&&t.start.y===t.end?.y)
        .map(t=>({xyMM:[fixed(t.start.x*.0254),fixed(t.start.y*.0254)],from:pathLayer.get(t.startId),to:pathLayer.get(t.endId),ids:[t.startId,t.endId]})),
      noBridge:layers.length>1&&!holes&&!th}
  });
  const non45=wires.filter(t=>{const x=Math.abs(t.a[0]-t.b[0]),y=Math.abs(t.a[1]-t.b[1]);return Math.min(x,y,Math.abs(x-y))>.004});
  const collapsed=new Map();
  for(const t of wires){
    const v=[t.b[0]-t.a[0],t.b[1]-t.a[1]];
    const a=collapsed.get(t.id)??{turns:0,right:0};
    if(a.v){
      const sin=Math.abs(a.v[0]*v[1]-a.v[1]*v[0])/(Math.hypot(...v)*Math.hypot(...a.v));
      if(sin>.005)a.turns++;
      if(sin>.99999&&!pads.some(p=>p.net===t.net&&gap([...t.a,...t.a],p.box)===0))a.right++
    }
    a.v=v;collapsed.set(t.id,a)
  }
  r.routing={primitives:primitives.length,byLayer:countBy(primitives,t=>t.layer),byType:countBy(primitives,t=>t.type),
    non45Segments:non45.length,polyTurns:[...collapsed.values()].reduce((s,x)=>s+x.turns,0),
    polyRightOutsidePads:[...collapsed.values()].reduce((s,x)=>s+x.right,0),byNet};
  const fillIds=new Set(items('POURED').filter(t=>t.pourFill?.length).map(t=>{try{return JSON.parse(t.id)[1]}catch{return null}}));
  r.pourEvidence=items('POUR').map(p=>({id:p.id,net:p.netName,layer:p.layerId,filledRecord:fillIds.has(p.id)}));
  const namedClock=groups.some(c=>/^(X|Y|XTAL)\d+$/i.test(c.ref)&&c.pads.some(p=>/OSC|XTAL|XIN|XOUT/i.test(p.net)));
  block(!outline.segments||outline.irregular.length,'板框缺失、端点未配对或分叉，核对实际边界');
  block(unsupported.length,'存在未解析的铜层或板框几何');
  block(r.board.within===false,'实测叠层厚度不在目标范围');
  block(violations.length,'异器件焊盘外接框相交或不足指定净距，核对实际铜形');
  block(r.plan.links.some(t=>t.netMismatch||t.exceeded),'关键焊盘归属或中心距离超出计划');
  block(r.plan.candidates.some(t=>t.below||t.gap<=0),'候选过孔在写入前已与焊盘冲突或未达净距');
  block(r.plan.candidates.length&&opt['via-gap']==null,'候选孔缺少设计净距目标');
  block(r.vias.below||r.vias.rows.some(t=>t.gap<=0),'过孔至焊盘未达目标或疑似盘中孔');
  block(r.orphanCandidates.length,'泪滴存在失效引用候选');
  block(r.passages.length,'无关线进入相邻 IC 引脚间隙');
  block(r.clock?.some(c=>c.hits.length),'晶振保护区存在无关铜线或过孔');
  block(namedClock&&!opt.clock,'疑似有晶振，未指定保护位号和允许网络');
  block(r.native.failed!==0||!Number.isInteger(r.native.errors)||r.native.errors!==errors.length||!['passed','failed'].includes(r.native.state)||r.native.state==='failed'&&!errors.length,'原生 DRC 不完整或状态不一致');
  block(nativeFindings.length,'存在非未连接类 DRC，先定位并处理');
  if(stage==='routing'){
    block(r.native.errors!==0||r.native.state!=='passed'||r.native.ratlines!==0||!r.native.completeRatList,'最终 DRC 或飞线未清零，或缺少完整回读');
    block(!wires.length&&nets.length>0,'未解析出铜层走线，需核实实际铜形');
    block(byNet.some(n=>n.noBridge||n.crossLayerRats),'跨层走线缺少同网孔或通孔焊盘，或存在跨层断点');
    block(r.pourEvidence.some(p=>!p.filledRecord),'覆铜缺少实际填充记录');
    block(r.routing.polyRightOutsidePads,'折线含焊盘外直角');
  }
  if(bodies.length)manual.push('核查封装外接框相交项与真实本体、装配区');
  if(!silk||silkPad.length||silkText.length)manual.push('位号数据缺失或外接框冲突，核实实际丝印');
  if(non45.length)manual.push('核对非 45 度走线及栅格量化');
  if(!r.native.completeRatList)manual.push('飞线列表不全，分网数为下限');
  if(!opt.clock)manual.push('核实是否有未识别振荡器');
  r.gate={stage,status:blockers.length?'BLOCKED':'REVIEW_REQUIRED',blockers,manual};
}
module.exports={decode,review};

