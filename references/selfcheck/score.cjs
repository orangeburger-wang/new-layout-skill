#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),data=require('./checklist.json');
const policy=require('./policy.cjs');
const stages=Object.keys(data.stages),all=data.domains.flatMap(d=>d.items);
const hash=crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
const core=new Set('A-01 A-03 A-05 A-06 A-07 A-10 B-01 B-02 C-01 C-02 D-15 D-16 D-17 E-01 E-13 F-06 K-01 K-02 K-03 K-04 K-05'.split(' '));
const ok=(v,m)=>{if(!v)throw Error(m)},has=x=>typeof x==='string'&&x.trim().length>0;
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const sum=a=>a.reduce((n,t)=>n+Math.round(t.points*10),0);
const pct=(n,d)=>d?Math.round(n*10000/d)/100:null;
function main([input,stage,project,revision,...extra]){
 ok(all.length===100&&new Set(all.map(t=>t.id)).size===100&&sum(all)===1000&&all.every(t=>t.points>0&&stages.includes(t.stage))&&data.domains.every(d=>sum(d.items)===10*d.points),'评分表编号或权重无效');
 if(input==='--init'){
  ok(stages.includes(stage)&&has(project)&&has(revision)&&!extra.length,'node score.cjs --init I|L|R|O 工程及板 版本');
  const rows=Object.fromEntries(all.filter(t=>stages.indexOf(t.stage)<=stages.indexOf(stage)).map(t=>[t.id,{title:t.title,status:'pending',evidence:'',reason:'',reviewer:''}]));
  return {version:data.version,ruleHash:hash,stage,project,revision,pcb:'',snapshotSHA256:'',contractSHA256:'',audit:'',applicability:policy.template(),rows}
 }
 ok(input&&!stage,'node score.cjs 自检.json');
 const doc=read(input);
 ok(doc.version===data.version&&doc.ruleHash===hash&&stages.includes(doc.stage)&&has(doc.project)&&has(doc.revision)&&doc.rows&&typeof doc.rows==='object'&&!Array.isArray(doc.rows),'版本、规则哈希、阶段、工程、基线或明细无效，按新版本生成模板');
 const items=all.filter(t=>stages.indexOf(t.stage)<=stages.indexOf(doc.stage)),ids=new Set(items.map(t=>t.id));
 for(const id of Object.keys(doc.rows))ok(ids.has(id),'未知或超阶段编号 '+id);
 const findings=[],auditIssues=[],auditNotes=[],forced=new Map();
 const ctx=doc.applicability||{};
 const offline=policy.decision(ctx,'K-04').exclude===true;
 const notices=offline?['本轮未写板。K-04、K-05 在布局及后续阶段记 NA，未完成写后原生 DRC 和保存重开核验。离线评分不授予写入权限。']:[];

 if(doc.stage!=='I'){
  if(!has(doc.audit))auditIssues.push('未附本阶段独立核验报告。嘉立创项目请关联 audit.cjs 输出');
  else{
   const a=read(path.resolve(path.dirname(input),doc.audit));
   ok(has(doc.pcb)&&doc.pcb===a.pcb&&has(doc.snapshotSHA256)&&doc.snapshotSHA256===a.snapshotSHA256&&a.gate?.stage===(doc.stage==='L'?'layout':'routing'),'核验报告与 PCB、快照哈希或阶段不匹配');
   ok(Array.isArray(a.gate.blockers)&&['BLOCKED','REVIEW_REQUIRED'].includes(a.gate.status),'缺少有效审查状态');
   const scope=policy.auditScope(a,offline);
   auditIssues.push(...scope.issues);auditNotes.push(...scope.notes);
   if(scope.jointFailed)forced.set('D-17',['关键网络联合预演缺失或存在冲突，核查 joint 明细']);
   if(!a.contract?.verified||!doc.contractSHA256||doc.contractSHA256!==a.contract.sha256)auditIssues.push('缺少冻结输入或与首版存证 contractSHA256 不符');
   if(!a.functional||!Array.isArray(a.functional.failed))auditIssues.push('需使用带功能归属检查的新版 audit.cjs 复测');
   if(a.functional?.flows?.length&&a.gate.stage==='layout'&&a.flowProof?.passed!==true)
    forced.set('D-17',['供电分支缺少有效的逐段预演，需重跑布局审查']);
   for(const t of a.functional?.failed||[]){
    const list=forced.get(t.criterion)||[];list.push(t.object+' '+t.why);forced.set(t.criterion,list)
   }
   if(a.functional?.failed?.length&&!a.gate.blockers.length)auditIssues.push('功能检查与阶段结论矛盾');
   if(a.gate.status==='BLOCKED'&&!a.gate.blockers.length)auditIssues.push('独立核验阻断');
   if(a.gate.manual?.length&&!has(doc.manualReview))auditIssues.push('附人工复核记录 manualReview，覆盖 '+a.gate.manual.join('、'));
  }
 }
 const rows=items.map(t=>{
  const r=doc.rows[t.id]??{};let state=r.status??'pending';
  ok(['pass','fail','pending','na'].includes(state),'未知状态 '+t.id);
  const warn=why=>findings.push({id:t.id,why});
  const rule=policy.decision(ctx,t.id);
  if(forced.has(t.id)){
   if(state!=='fail')warn('实测未通过，不能用文字声明覆盖');
   state='fail';r.reason=forced.get(t.id).join(' / ');r.evidence=doc.audit+' functional.failed / joint'
  }else if(rule&&state!=='fail'){
   if(rule.exclude){
    state='na';Object.assign(r,{reason:rule.reason,evidence:rule.evidence,reviewer:rule.reviewer});
   }else if(rule.pending||state==='na'){
    state='pending';r.reason=rule.pending||'已有适用输入，不能排除';warn(r.reason)
   }
  }
  if(state==='pass'&&(!has(r.evidence)||(t.check==='manual'&&!has(r.reviewer)))){state='pending';warn('缺证据或人工复核人')}
  if(state==='na'&&((core.has(t.id)&&!rule?.exclude)||!has(r.evidence)||!has(r.reason)||!has(r.reviewer))){state='pending';warn('核心项不可排除，其他不适用项须有理由、证据、复核人')}
  if(state==='fail'&&(!has(r.evidence)||!has(r.reason)))warn('失败项需补证据及整改原因');
  return {id:t.id,title:t.title,points:t.points,severity:t.severity,state,reason:r.reason||'',evidence:r.evidence||'',reviewer:r.reviewer||''}
 });
 const aesthetic=rows.find(t=>t.id==='F-07');
 if(aesthetic?.state==='pass'&&['E-12','F-03','F-06'].some(id=>rows.find(t=>t.id===id)?.state!=='pass')){
  aesthetic.state='pending';findings.push({id:'F-07',why:'载流、压降和实铺连接未证实，不能给轮廓分'})
 }
 const select=s=>rows.filter(t=>t.state===s),passed=select('pass'),failed=select('fail'),pending=select('pending'),excluded=select('na');
 const total=sum(rows),due=total-sum(excluded),earned=sum(passed);
 const metrics=policy.points(total,sum(excluded),earned);
 const blocked=failed.filter(t=>t.severity!=='P2'),gate=auditIssues.length||blocked.length?'BLOCKED':pending.length||findings.length?'INCOMPLETE':!metrics.scorePassed?'BELOW_THRESHOLD':'READY_FOR_REVIEW';
 const counts={due:rows.length,passed:passed.length,failed:failed.length,pending:pending.length,na:excluded.length};
 const result={version:data.version,project:doc.project,revision:doc.revision,stage:doc.stage,ruleHash:hash,gate,counts,
  ...metrics,passed:gate==='READY_FOR_REVIEW',auditNotes,notices,
  naItems:excluded.map(({id,title,points,reason,evidence})=>({id,title,points,reason,evidence})),
  improvementIds:failed.filter(t=>t.severity==='P2').map(t=>t.id),
  confirmedPercent:pct(earned,due),coveragePercent:pct(earned+sum(failed),due),
  finalScore:pending.length||findings.length||auditIssues.length?null:pct(earned,due),auditIssues,findings,
  blockingIds:blocked.map(r=>r.id),pendingP0:pending.filter(t=>t.severity==='P0').map(t=>t.id),
  domains:data.domains.map(d=>{const a=rows.filter(t=>t.id[0]===d.id&&t.state!=='na');return {domain:d.id,earned:sum(a.filter(t=>t.state==='pass'))/10,applicable:sum(a)/10}}),
  rows:rows.map(t=>({...t,earned:t.state==='na'?null:t.state==='pass'?t.points:0}))};
 process.exitCode=gate==='BLOCKED'?3:gate==='INCOMPLETE'?4:gate==='BELOW_THRESHOLD'?5:0;
 return result
}
try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2))}catch(e){console.error(e.message);process.exitCode=2}
