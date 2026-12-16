#!/usr/bin/env node
'use strict';
// Offline only. Independent baseline and exact-file handoff. No subprocess invokes an EDA client.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),{read,freeze}=require('./freeze.cjs');
const hash=f=>require('node:crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex');
function snapshot(dir){
 const k=freeze(dir),lock=read(path.join(dir,'design.lock.json'));
 assert.deepEqual(lock.data,k,'输入与设计锁不符');
 return {...k,contractSHA256:lock.sha}
}
function anchor(dir,file,expected){
 dir=fs.realpathSync(dir);
 const rel=path.relative(dir,path.join(fs.realpathSync(path.dirname(file)),path.basename(file)));
 assert(rel.startsWith('..'+path.sep)||path.isAbsolute(rel),'存证必须独立于输入目录');
 const now=snapshot(dir);
 if(!expected)fs.writeFileSync(file,JSON.stringify(now,null,2)+'\n',{flag:'wx'});
 const before=read(file);
 assert(!expected||before.sha===expected,'审查方基准指纹不符');
 const changes=Object.keys(now).filter(k=>now[k]!==before.data[k]);
 assert(!changes.length,'不能删锁后覆盖。发生变化 '+changes.join(', '));
 return {pinSHA256:before.sha,...now}
}
function run(name,args){
 const p=spawnSync(process.execPath,[path.resolve(__dirname,name+'.cjs'),...args],{encoding:'utf8',maxBuffer:32*1024*1024});
 let o;try{o=JSON.parse(p.stdout)}catch{throw Error(p.stderr||name+' 未输出 JSON')}
 if(p.status!==0)throw Error(name+' 拒绝交接 '+JSON.stringify(o.gate?.blockers||o.reports||o.auditIssues||[o.contract?.reason,o.counts,o.functional?.failed]).slice(0,900));
 return o
}
function gate(file,pinHash){
 const t=read(file).data,phase=t.phase;
 assert(['placement','preflight'].includes(phase)&&pinHash,'仅支持候选布局或布线前交接');
 const k=anchor(t.input,t.pin,pinHash),intent=path.join(t.input,'intent.json');
 const a=read(t.snapshot),p=read(t.plan),d=a.data;
 assert(t.pcb===d.pcb&&k.project===d.project&&t.pcb===p.data.pcb&&p.data.snapshotSHA256===a.sha,'快照、计划或候选身份错误');
 assert(p.data.groundReservations===undefined&&p.data.offlineOnly!==true,'留孔预演或离线计划不可写板');
 const script=hash(t.script);
 const r=run('check-invoke',[t.script]);assert(r.reports[0].sha256===script);
 assert(t.scriptSHA256===script&&t.planSHA256===p.sha&&t.contractSHA256===k.contractSHA256,'脚本、计划或首次合同哈希不一致');
 assert(typeof t.manualReview==='string'&&t.manualReview.trim()&&typeof t.scope==='string'&&t.scope.trim(),'补充本次授权范围和实际复核依据');
 let result;
 if(phase==='placement'){
  result=run('placement',[t.snapshot,t.plan,intent]);
  const config=read(t.search).data;
  const check=require('./placement-search.cjs').setup(d,intent,config);
  assert(!check.blockedPins.length,'封装出线受阻 '+JSON.stringify(check.blockedPins));
  assert(config.diagnosticOnly!==true,'离线诊断不能写板');
  const g=check.evaluate(p.data);
  assert(!g.failed&&!g.unresolved,'布局几何或短路径尚有阻断。核查 screen 并重排');
 }else{
  const score=read(t.layoutReview).data;
  assert(score.stage==='L'&&score.pcb===t.pcb&&score.contractSHA256===k.contractSHA256,'布局验收与当前范围不符');
  const original=read(t.placed);
  assert(score.snapshotSHA256===original.sha&&original.data.pcb===d.pcb,'布局证据快照不符');
  const geo=x=>x.geo.map(c=>[c.ref,c.layer,c.rotation,c.x,c.y,c.pads.map(y=>[y.pin,y.net,y.x,y.y,y.layer,y.shape]).sort()]).sort();
  const before=geo(original.data),after=geo(d);
  for(const [i,row] of after.entries())for(const j of [3,4])
   if(before[i]&&Math.abs(row[j]-before[i][j])<=.0000500001)row[j]=before[i][j];
  assert.deepEqual(before,after,'器件变动，需重新预演和评分');
  const opts=t.options||[];
  assert(Array.isArray(opts)&&opts.length%2===0&&opts.every((x,j)=>typeof x==='string'&&(j%2||['--pad-gap','--via-gap','--clock','--allow','--ic','--thickness','--tolerance'].includes(x))),'options 仅接受审查参数对');
  const flags=f=>f?['--flow-proof',f]:[];
  const l=run('audit',[t.placed,'--stage','layout','--intent',intent,...opts,...flags(t.placedFlow),...(t.joint?['--joint',t.joint]:[])]);
  const audit=read(path.resolve(path.dirname(t.layoutReview),score.audit)).data;
  assert(audit.joint?.planSHA256===l.joint?.planSHA256&&audit.flowProof?.sha256===l.flowProof?.sha256,'评分所附预演与重跑文件不一致');
  const scored=run('../references/selfcheck/score',[t.layoutReview]);
  assert(l.contract.verified&&scored.passed===true&&scored.scorePassed===true&&scored.finalScore!=null,
   '布局须通过审查，已证分须严格大于阶段适用分的 90%');
  assert(score.applicability?.boardWritten===true,'未写板的离线评分不能用于实板布线交接');
  result=run('audit',[t.snapshot,'--stage','preflight','--intent',intent,'--plan',t.plan,...opts,...flags(t.flow)]);
  assert(result.gate.status==='REVIEW_REQUIRED'&&!result.gate.blockers.length);
 }
 assert(result.contract.verified&&result.contract.sha256===k.contractSHA256&&result.planSHA256===p.sha);
 assert(hash(t.script)===script&&hash(t.snapshot)===a.sha&&hash(t.plan)===p.sha,'复核期间文件变化');
 anchor(t.input,t.pin,pinHash);
 return {status:'OFFLINE_CHECKED',phase,pcb:t.pcb,scriptSHA256:script,planSHA256:p.sha,snapshotSHA256:a.sha,contractSHA256:k.contractSHA256,manual:result.gate?.manual||result.contract.manual}
}
module.exports={anchor,gate};
if(require.main===module)try{
 const [op,...args]=process.argv.slice(2);
 assert((op==='pin'&&args.length===2)||(op==='check'&&args.length===3&&args[2])||(op==='gate'&&args.length===2),'guard.cjs pin INPUT NEW_PIN | check INPUT PIN PIN_SHA256 | gate request.json PIN_SHA256');
 console.log(JSON.stringify(op==='gate'?gate(...args):anchor(...args),null,2))
}catch(e){console.error(e.message);process.exitCode=3}

