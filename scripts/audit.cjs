#!/usr/bin/env node
// Read only. Node 18+. No project/session IDs or implicit fab rules.
'use strict';
const fs = require('node:fs');
const {createHash} = require('node:crypto');
const usage = 'node audit.cjs snapshot.json [--stage layout|preflight|routing] [--intent intent.json] [--flow-proof preview.json] [--joint combined.json] [--plan plan.json] [--via-gap mm] [--pad-gap mm] [--clock X1,C12,C13 --allow GND,OSC_IN,OSC_OUT] [--ic U1,U6] [--thickness mm --tolerance mm]';
function check(ok,msg){if(!ok) throw Error(msg)}
function number(x,label){check(Number.isFinite(x),label+' 缺失或无效');return x}
const fixed = x=>Number(x.toFixed(6));
const dist = (a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function rect(b){
  const r=['minX','minY','maxX','maxY'].map(k=>number(b?.[k],k)*.0254);
  check(r[0]<=r[2]&&r[1]<=r[3],'外接框反向');return r
}
function gap(a,b){
  return Math.hypot(Math.max(0,a[0]-b[2],b[0]-a[2]),Math.max(0,a[1]-b[3],b[1]-a[3]))
}
function pointGap([x,y],b){return gap([x,y,x,y],b)}
function pointSeg(p,a,b){
  const x=b[0]-a[0], y=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((p[0]-a[0])*x+(p[1]-a[1])*y)/(x*x+y*y||1)));
  return dist(p,[a[0]+x*t,a[1]+y*t])
}
// Segment against a closed rectangle, including segments that cross it entirely.
function segGap(a,b,r){
  let lo=0,hi=1;
  for(let i=0;i<2;i++){
    let delta=b[i]-a[i];
    if(!delta){if(a[i]<r[i]||a[i]>r[i+2]){lo=2;break}continue}
    let t=(r[i]-a[i])/delta,u=(r[i+2]-a[i])/delta;
    lo=Math.max(lo,Math.min(t,u));hi=Math.min(hi,Math.max(t,u))
  }
  if(lo<=hi)return 0;
  const [x,y,u,v]=r;
  return Math.min(pointGap(a,r),pointGap(b,r),...[[x,y],[u,y],[u,v],[x,v]].map(p=>pointSeg(p,a,b)))
}
function run([file,...args]){
  check(file&&args.length%2===0,usage);
  const opt={};
  for(let i=0;i<args.length;i+=2){
    const key=args[i].slice(2),val=args[i+1];
    check(/^--(joint|flow-proof|intent|plan|stage|via-gap|pad-gap|clock|allow|ic|thickness|tolerance)$/.test(args[i])&&!(key in opt)&&val.trim(),usage);
    if(key==='stage'){check(['layout','preflight','routing'].includes(val),usage);opt.stage=val}
    else if(key==='joint'||key==='plan'||key==='intent'||key==='flow-proof')opt[key]=val;
    else if(['via-gap','pad-gap','thickness','tolerance'].includes(key)){
      opt[key]=number(Number(val),key);check(opt[key]>=0&&(key!=='thickness'||opt[key]>0),usage)
    }else{
      opt[key]=[...new Set(val.split(',').map(x=>x.trim()))];check(!opt[key].includes(''),usage)
    }
  }
  check(!!opt.clock===!!opt.allow&&('thickness' in opt)===('tolerance' in opt),usage);
  const bytes=fs.readFileSync(file), root=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
  check(root.ok===undefined||root.ok===true,'CLI 返回错误');const d=root.value??root;
  check(d.pcb&&typeof d.raw==='string'&&Array.isArray(d.geo)&&d.geo.length,'需要包含 PCB 身份、raw 和 geo 的读回结果');
  check(d.stack?.unit==='mil','当前仅支持经确认的 mil 快照');
  const cu=new Set(d.stack.layers.filter(l=>l.kind==='copper').map(l=>l.layerId));
  check(cu.size>=1,'未识别铜层');
  const db=new Map(), live=new Set();
  for(const line of d.raw.split(/\r?\n/)){
    if(!line.trim())continue;
    const i=line.indexOf('||'); check(i>0,'源码分隔格式无法识别');
    const h=JSON.parse(line.slice(0,i)),b=JSON.parse(line.slice(i+2).replace(/\|+$/,''));
    if(!db.has(h.type))db.set(h.type,[]);
    db.get(h.type).push({...b,id:h.id});
    if(h.id&&h.type!=='TEARDROP')live.add(h.id)
  }
  const items=k=>db.get(k)||[];
  check(items('DOCHEAD').length===1&&items('DOCHEAD')[0].docType==='PCB'&&items('DOCHEAD')[0].uuid===d.pcb,'PCB UUID 或文档类型不匹配');
  check(items('COMPONENT').length===d.geo.length,'器件数与源码不一致');
  const comps=new Map(),pads=[];
  for(const c of d.geo){
    check(c.ref&&!comps.has(c.ref)&&live.has(c.id)&&Array.isArray(c.pads),'器件重复、身份或焊盘快照缺失 '+c.ref);
    const group={ref:c.ref,layer:c.layer,box:rect(c.box),pads:[]};comps.set(c.ref,group);
    for(const p of c.pads){
      if(p.id)live.add(p.id);
      const pad={id:p.id,ref:c.ref,key:c.ref+'.'+p.pin,box:rect(p.box),net:p.net,layer:p.layer,shape:p.shape?.[0]};
      pad.hole=p.hole;pad.center=[number(p.x,'焊盘 X')*.0254,number(p.y,'焊盘 Y')*.0254];
      group.pads.push(pad);pads.push(pad)
    }
  }
  check(pads.length,'没有焊盘数据');
  for(const ref of [...(opt.clock||[]),...(opt.ic||[])])check(comps.has(ref),'找不到位号 '+ref);
  const xy=(x,y)=>[number(x,'X')*.0254,number(y,'Y')*.0254];
  const radius=n=>{check(number(n,'直径或线宽')>0,'非正直径或线宽');return n*.0127};
  const {wires,outline,unsupported,primitives,edges}=require('./geometry.cjs').decode(db,cu,xy,radius,dist);
  const vias=items('VIA').map(v=>({id:v.id,net:v.netName,p:xy(v.centerX,v.centerY),r:radius(v.viaDiameter),drill:radius(v.holeDiameter)*2,through:v.viaType==='NORMAL'&&!v.unusedInnerLayers?.length}));
  const nearest=v=>{
    let best=Infinity,pad;
    for(const q of pads){const g=pointGap(v.p,q.box)-v.r;if(g<best){best=g;pad=q}}
    return {id:v.id,net:v.net,xy:v.p.map(fixed),outer:fixed(2*v.r),drill:fixed(v.drill),nearest:pad.key,
      sameNet:!!v.net&&v.net===pad.net,padShape:pad.shape,gap:fixed(best),below:'via-gap' in opt?best<opt['via-gap']:null}
  };
  const rows=vias.map(nearest).sort((a,b)=>a.gap-b.gap);
  const plan=opt.plan?JSON.parse(fs.readFileSync(opt.plan,'utf8').replace(/^\uFEFF/,'')):{};
  if(opt.plan)check(plan.pcb===d.pcb&&plan.units==='mm'&&(!plan.project||plan.project===d.project),'计划与 PCB 身份或单位不符');
  const proposed=(plan.vias||[]).map((v,i)=>{
    check(typeof v.net==='string'&&v.net&&Array.isArray(v.xy)&&v.xy.length===2&&v.outer>v.drill&&v.drill>0,'候选过孔参数无效');
    return {id:'plan-'+i,net:v.net,p:v.xy.map(x=>number(x,'坐标')),r:number(v.outer,'外径')/2,drill:number(v.drill,'钻孔'),through:v.type==='through'}
  });
  const links=(plan.links||[]).map(link=>{
    const pair=[link.from,link.to].map(key=>pads.filter(p=>p.key===key));
    check(pair.every(g=>g.length===1)&&link.net&&Number.isFinite(link.maxMM)&&link.maxMM>0,'关键引脚不存在、不唯一或缺少距离上限');
    const [a,b]=pair.map(g=>g[0]),center=p=>[(p.box[0]+p.box[2])/2,(p.box[1]+p.box[3])/2];
    const mm=dist(center(a),center(b));
    return {...link,centerMM:fixed(mm),exceeded:mm>link.maxMM,netMismatch:a.net!==link.net||b.net!==link.net}
  });
  const quality=require('./route-quality.cjs'),pre=opt.stage==='preflight';
  const digest=createHash('sha256').update(bytes).digest('hex');
  let candidate;
  if(pre){
    check(plan.project&&plan.project===d.project&&plan.snapshotSHA256===digest,'预检需匹配工程与输入快照 SHA256');
    check(Array.isArray(plan.routes)&&plan.routes.length&&Array.isArray(plan.vias)&&proposed.every(v=>v.through&&pads.some(p=>p.net===v.net)),'预检需要非空 routes 和 vias 数组，仅支持显式 through 通孔');
    check([plan.clearanceMM,plan.edgeGapMM,opt['pad-gap'],opt['via-gap']].every(v=>Number.isFinite(v)&&v>0),'预检需要正值 clearanceMM、edgeGapMM、--pad-gap、--via-gap');
    candidate=quality.prepare(plan,cu,pads,check);
  }else check(!plan.routes,'含 routes 的候选必须用 --stage preflight，实板另用独立参数文件');
  const screened=pre?[...wires,...candidate.segments]:wires;
  const ic=opt.ic??[...comps.keys()].filter(k=>/^U\d+$/i.test(k)),passages=[];
  const eq=(x,y)=>Math.abs(x-y)<.002;
  for(const ref of ic){
    const pins=comps.get(ref).pads;
    for(const p of pins)for(const q of pins){
      const [x,y,u,v]=p.box,[X,Y,U,V]=q.box;
      // A conventional lead protrudes across the row. Opposing rows share
      // a coordinate but the entire IC body between them isn't a pad gap.
      const acrossX=eq(y,Y)&&eq(v,V)&&X>u&&u-x<=v-y+.002&&U-X<=V-Y+.002;
      const acrossY=eq(x,X)&&eq(u,U)&&Y>v&&v-y<=u-x+.002&&V-Y<=U-X+.002;
      const b=acrossX?[u,y,X,v]:acrossY?[x,v,u,Y]:null;
      if(!b||p.layer!==q.layer)continue;
      if(pins.some(k=>k!==p&&k!==q&&k.box[2]>b[0]+.0001&&k.box[0]<b[2]-.0001&&k.box[3]>b[1]+.0001&&k.box[1]<b[3]-.0001))continue;
      for(const t of screened){
        if((p.layer!==12&&p.layer!==t.layer)||t.net===p.net||t.net===q.net)continue;
        if(segGap(t.a,t.b,b)<t.r)passages.push({between:[p.key,q.key],net:t.net,layer:t.layer,line:t.id})
      }
    }
  }
  const zones=(opt.clock||[]).map(ref=>({ref,box:comps.get(ref).box,allow:opt.allow}));
  for(const z of plan.zones||[]){
    check(z.ref&&Array.isArray(z.box)&&z.box.length===4&&z.box.every(Number.isFinite)&&z.box[0]<z.box[2]&&z.box[1]<z.box[3]&&Array.isArray(z.allow),'保护区需名称、毫米矩形和允许网络');
    zones.push(z)
  }
  const clock=zones.length?zones.map(({ref,box,allow})=>{
    const hits=[],min=new Map(),seen=new Set();
    function inspect(t,g,kind){
      if(allow.includes(t.net))return;
      const key=t.net||'(no net)';
      min.set(key,Math.min(min.get(key)??Infinity,g));
      if(g<=0&&!seen.has(t.id)){hits.push({net:key,kind,layer:t.layer??'via',id:t.id});seen.add(t.id)}
    }
    for(const t of screened)inspect(t,segGap(t.a,t.b,box)-t.r,'line');
    for(const t of vias)inspect(t,pointGap(t.p,box)-t.r,'via');
    for(const t of proposed)inspect(t,pointGap(t.p,box)-t.r,'proposedVia');
    return {ref,box:box.map(fixed),hits,clearance:Object.fromEntries([...min].map(([n,g])=>[n,fixed(g)]))}
  }):null;
  const drops=items('TEARDROP'),orphanCandidates=[];
  for(const t of drops){
    if(!Array.isArray(t.refs)||!t.refs.length)orphanCandidates.push({id:t.id,missing:null});
    else if(t.refs.some(i=>!live.has(i)))orphanCandidates.push({id:t.id,missing:t.refs.filter(i=>!live.has(i))})
  }
  const mm=number(d.stack.totalThickness,'板厚')*.0254;
  const board={mm:fixed(mm),copperLayers:cu.size,within:'thickness' in opt?Math.abs(mm-opt.thickness)<=opt.tolerance+1e-10:null};
  const native={state:d.drc?.state??null,errors:d.drc?.totalCount??null,failed:d.drc?.failedItems??null,ratlines:d.rats?.total??null};
  const limits=['检查铜层 LINE、直线 POLY 和过孔，焊盘与器件采用轴对齐外接框。负值表示筛查范围侵入，不是搭接深度。','逐层复核弧线、泪滴铜形、实铺地铜、开窗、禁区、地回流和同网跨缝。叠层与网表另核。'];
  if(!opt.clock)limits.push('未指定晶振保护区');
  if(!ic.length)limits.push('未选中 IC');
  if(!wires.length)limits.push('没有铜层直线，不能据此评价已布通');
  if(vias.length&&opt['via-gap']==null)limits.push('未给过孔净距目标，只报告测量');
  const report={snapshotSHA256:createHash('sha256').update(bytes).digest('hex'),pcb:d.pcb,project:d.project??null,
    opt,board,native,components:comps.size,padCount:pads.length,copperLines:wires.length,
    vias:{count:rows.length,below:'via-gap' in opt?rows.filter(v=>v.below).length:null,min:rows[0]?.gap??null,rows},
    ic,passages,clock,teardrops:drops.length,orphanCandidates,pours:items('POUR').length,filledRecords:items('POURED').length,limits};
  report.plan={links,candidates:proposed.map(nearest)};
  require('./geometry.cjs').review({report,d,items,comps,pads,cu,wires,vias,outline,unsupported,primitives,rect,gap,dist,segGap,fixed});
  const stop=msg=>report.gate.blockers.push(msg);
  if(opt.stage){
    try{
      if(!opt.intent)throw Error('未指定冻结目录中的 intent.json');
      report.contract=require('./freeze.cjs').verify(opt.intent,d,opt.stage,plan,{...opt,wires,segments:pre?candidate.segments:undefined});
      report.gate.manual.push(...report.contract.manual)
    }catch(e){report.contract={verified:false,reason:e.message};stop('冻结输入或实际焊盘核对失败 '+e.message)}
  }
  report.functional=require('./function-check.cjs')(d,opt.intent);
  if(report.functional.scope==='module')report.gate.manual.push('仅模块内验证。外部进线及地回路未证实，不得作为主板验收，集成后从真实源重跑全板。');
  if(opt['flow-proof']||(opt.stage==='layout'&&report.functional.flows?.length)){
    const file=opt['flow-proof'],data=file?fs.readFileSync(file):null;
    const proof=data?JSON.parse(data.toString('utf8').replace(/^\uFEFF/,'')):null;
    report.flowProof=require('./flow-proof.cjs')({functional:report.functional,pads,segGap,digest,proof});
    if(data)report.flowProof.sha256=createHash('sha256').update(data).digest('hex');
    report.functional.failed.push(...report.flowProof.failures);
    report.gate.manual.push('预演限同层焊盘及分支，另核工艺、电流、板边、现有铜、禁区、回流及真实路径');
  }
  if(report.functional.failed.length)stop('模块归属、局部电容、关键引脚或供电走向未通过，查看 functional.failed');
  if(opt.joint&&opt.stage!=='layout')throw Error('--joint 仅用于布局审核');
  if(opt.stage==='layout'&&report.contract?.verified){
   const joint=require('./joint.cjs')(file,opt,report);
   if(joint){
    report.joint=joint;
    if(!joint.ok)stop('关键网络联合预演未通过，查看 joint.missing、invalid、conflicts');
   }
  }
  if(opt.plan)report.planSHA256=createHash('sha256').update(fs.readFileSync(opt.plan)).digest('hex');
  if(pre){
    const qc=report.preflight=quality.inspect({plan,candidate,wires,pads,vias,proposed,edges,segGap,pointGap});
    if(plan.groundReservations!==undefined){
     const path=require('node:path'),limits=require('./freeze.cjs').read(path.join(path.dirname(opt.intent),'limits.json')).data;
     qc.ground=require('./plane-reserve.cjs')({plan,limits,pads,edges,wires:screened,holes:[...vias,...proposed],zones,segGap,pointGap,viaGap:opt['via-gap']});
     if(!qc.ground.ok)stop('GND 留孔缺失或净距不足')
    }
    qc.connectivity=require('./connectivity.cjs')({plan,candidate,wires,pads,vias,proposed,pointGap});
    qc.invalid.push(...qc.connectivity.faults);
    if(qc.invalid.length)stop('计划失败项 '+[...new Set(qc.invalid.map(t=>t.kind))].join(', '));
    if(qc.clearanceConflicts)stop('候选实宽与线、孔、焊盘外框或板边冲突');
    if(opt.clock&&!plan.zones?.length)stop('未提供振荡器扩展保护区及出入通道');
  }
  const reviews=plan.bodyReviews??[];
  check(Array.isArray(reviews),'bodyReviews 必须是数组');
  const place=report.placement;
 let minBody=0;
 if(report.contract?.verified){
  const file=require('node:path').join(require('node:path').dirname(opt.intent),'limits.json');
  const rules=require('./freeze.cjs').read(file).data;
  minBody=rules.bodyGapMM;
  const positions=Object.fromEntries(d.geo.map(c=>[c.ref,[c.x*.0254,c.y*.0254,c.rotation]]));
  const result=require('./placement.cjs')(d,{...rules,project:d.project,pcb:d.pcb,positions});
  place.missing=result.missing;
  place.frozenGaps=result.issues;
  if(result.missing.length||result.issues.some(t=>t.kind==='textPad'||t.kind==='textText'))
   stop('位号不齐或位号净距不足，核查 placement.missing 与 frozenGaps');
  for(const t of result.issues)if(t.kind==='bodyBox'&&!place.bodyBoxCandidates.some(u=>u.includes(t.pair[0])&&u.includes(t.pair[1])))place.bodyBoxCandidates.push(t.pair)
 }
  place.unresolvedBodies=place.bodyBoxCandidates.filter(([a,b])=>!reviews.some(r=>
    plan.snapshotSHA256===digest&&Array.isArray(r.refs)&&r.refs.length===2&&r.refs.includes(a)&&r.refs.includes(b)&&typeof r.evidence==='string'&&r.evidence.trim()&&Number.isFinite(r.minMM)&&r.minMM>=minBody&&r.minMM>0&&Number.isFinite(r.gapMM)&&r.gapMM>=r.minMM));
  if(pre)report.preflight.unresolvedBodies=place.unresolvedBodies;
  if(place.unresolvedBodies.length)stop('器件外框疑似干涉，逐对复核真实本体和装配净距');
  if(!place.silk||!place.silk.visible)stop('缺少可见位号几何，不得以无数据判定无干涉');
  else if(place.silk.silkPad.length||place.silk.silkText.length)stop('位号外框与焊盘或其他位号相交，先调整丝印再复核');
  if(opt.stage==='layout'&&!(opt['pad-gap']>0))stop('布局应单独指定不同器件装配焊盘净距，不能以线距规则代替');
  report.quality=quality.shape(screened,pads,pre?[...vias,...proposed]:vias);
  if(report.quality.viaJunctions.length)report.gate.manual.push('过孔中心多路汇接，核实铜环外实际夹角及回流');
  const q=report.quality.totals;
  const grouped=new Map();
  for(const p of pads)if(p.net){if(!grouped.has(p.net))grouped.set(p.net,[]);grouped.get(p.net).push(p.key)}
  report.progress=[...grouped].filter(([,keys])=>keys.length>1).map(([net,keys])=>{
    const rats=report.native.ratlinesByNet[net]??(report.native.completeRatList?0:null);
    const n=wires.filter(t=>t.net===net).length;
    return {net,keys,actualSegments:n,rats,state:rats===null?'UNKNOWN':rats>0?(n?'PARTIAL':'OPEN'):'NO_RATLINES'}
  });
  if(q.offAngle)stop('走线不符合水平、垂直、45° 方向');
  if(q.staircase)stop('走线连续短段交替，退回重新规划折点');
  if(q.right||q.rightBranch||q.reverse||q.acute)stop('焊盘外直角、直角分支、折返或锐角');
  if(report.gate.blockers.length)report.gate.status='BLOCKED';
  console.log(JSON.stringify(report,null,2));
  if(opt.stage&&report.gate.blockers.length)process.exitCode=3
}
module.exports={segGap,pointGap};
if(require.main===module)try{if(process.argv[2]==='--help')console.log(usage);else run(process.argv.slice(2))}
catch(e){console.error(e.message);process.exitCode=2}
