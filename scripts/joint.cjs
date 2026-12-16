'use strict';
const path=require('node:path'),{spawnSync}=require('node:child_process'),{read}=require('./freeze.cjs');
module.exports=function joint(snapshot,opt,report){
 const dir=path.dirname(opt.intent),spec=read(opt.intent).data;
 const {groups}=require('./schematic-check.cjs').analyze(read(path.join(dir,'netlist.json')).data,spec);
 const targets=groups.flatMap(g=>g.loops).filter(f=>f.role!=='RETURN').concat(spec.criticalLinks||[]);
 if(!targets.length&&!opt.joint)return null;
 const need=new Map();
 for(const t of targets){
  if(!t.net||!t.from||!t.to||t.from===t.to)throw Error('关键通道需指定 net/from/to');
  if(!need.has(t.net))need.set(t.net,new Set());
  need.get(t.net).add(t.from).add(t.to)
 }
 const sets=[...need].map(([net,keys])=>({net,keys:[...keys]}));
 if(!opt.joint)return {ok:false,missing:sets,reason:'提供 --joint 全组离线预演计划，包含实际端点'};
 const args=[path.join(__dirname,'audit.cjs'),snapshot,'--stage','preflight','--plan',opt.joint];
 for(const k of ['intent','flow-proof','via-gap','pad-gap','clock','allow','ic','thickness','tolerance'])
  if(opt[k]!=null)args.push('--'+k,String(opt[k]));
 const q=spawnSync(process.execPath,args,{encoding:'utf8',maxBuffer:32*1024*1024});
 if(![0,3].includes(q.status))throw Error(q.stderr||'联合预检运行失败');
 const a=JSON.parse(q.stdout),p=a.preflight;
 const plane=read(path.join(dir,'limits.json')).data.groundPlane;
 const reserved=p.ground?.ok===true&&plane?.net==='GND';
 const missing=sets.filter(t=>!(reserved&&t.net==='GND'&&t.keys.every(k=>p.ground.sites.some(s=>s.pad===k)))&&!p.connectivity.islands.some(u=>u.net===t.net&&t.keys.every(k=>u.keys.includes(k))));
 if(plane&&!reserved&&!missing.some(t=>t.net==='GND'))missing.push({net:'GND',reason:'缺少完整地孔预留验证'});
 const same=a.snapshotSHA256===report.snapshotSHA256&&a.contract?.sha256===report.contract.sha256&&a.planSHA256===read(opt.joint).sha;
 // This flag only identifies the missing native check for an offline score.
 // The raw joint result and every write gate keep their original blocking behavior.
 const onlyMissingNative=same&&q.status===3&&!missing.length&&!p.invalid.length&&!p.clearanceConflicts&&
  a.gate.blockers.length===1&&a.gate.blockers[0]===require('../references/selfcheck/checklist.json').scoring.nativeMissing;
 return {ok:same&&!missing.length&&q.status===0,onlyMissingNative,missing,ground:p.ground,planSHA256:a.planSHA256,invalid:p.invalid,conflicts:p.examples,blockers:a.gate.blockers,manual:a.gate.manual}
}

