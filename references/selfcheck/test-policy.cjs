'use strict';
// Synthetic fixtures only. Never opens an editor or a project.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const policy=require('./policy.cjs'),p=require('./checklist.json').scoring;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pcb-score-'));
const review=path.join(tmp,'review.json'),audit=path.join(tmp,'audit.json');
function run(args,code=0){
 const r=spawnSync(process.execPath,[path.join(__dirname,'score.cjs'),...args],{encoding:'utf8'});
 assert.equal(r.status,code,r.stderr||r.stdout.slice(0,800));return JSON.parse(r.stdout);
}
function score(doc,a,code){
 fs.writeFileSync(review,JSON.stringify(doc));fs.writeFileSync(audit,JSON.stringify(a));return run([review],code);
}
function test(){
 const d=run(['--init','L','fixture','scope']),ctx=d.applicability;
 const a={pcb:'fixture',snapshotSHA256:'snapshot',contract:{verified:true,sha256:'contract'},functional:{failed:[]},
  native:{state:null,errors:null,failed:null,nonOpen:[]},gate:{stage:'layout',status:'BLOCKED',blockers:[p.nativeMissing,p.jointFailed]},
  joint:{ok:false,onlyMissingNative:true,blockers:[p.nativeMissing],missing:[],invalid:[],conflicts:[]}};
 Object.assign(d,{pcb:a.pcb,snapshotSHA256:a.snapshotSHA256,contractSHA256:a.contract.sha256,audit:'audit.json'});
 for(const row of Object.values(d.rows))Object.assign(row,{status:'pass',evidence:'fixture',reviewer:'test'});
 Object.assign(ctx,{reviewer:'test',evidence:'fixture',testPoints:false,factoryData:false,boardWritten:false});
 for(const id of p.inputs)ctx.inputs[id]=false;
 for(const id of p.requirements)ctx.requirements[id]={source:'none',evidence:'explicit user response'};
 const clean=score(d,a,0);
 assert.equal(clean.passed,true);assert.equal(clean.auditNotes.length,2);assert.equal(clean.notices.length,1);
 const all=[...p.inputs,...p.factoryData,...p.boardWritten,...p.testPoints,...p.requirements];
 assert.deepEqual(clean.naItems.map(t=>t.id).sort(),all.filter(k=>k!=='B-05').sort());
 assert.equal(clean.totalPoints,54.6);
 assert.equal(policy.decision(ctx,'B-05').exclude,true);
 for(const k of ['factoryData','testPoints','boardWritten']){
  const full={...ctx,[k]:true};
  for(const id of p[k])assert.equal(policy.decision(full,id).applicable,true);
 }
 for(const id of p.inputs)assert.equal(policy.decision({...ctx,inputs:{[id]:true}},id).applicable,true);
 for(const source of ['prompt','datasheet','user'])assert.ok(policy.decision({...ctx,requirements:{'D-05':{source,evidence:'doc'}}},'D-05').applicable);
 const ask=structuredClone(d);ask.applicability.requirements['D-06'].source='ask';
 assert.ok(score(ask,a,4).rows.find(r=>r.id==='D-06').state==='pending');
 const written=structuredClone(d);written.applicability.boardWritten=true;
 assert.equal(score(written,a,3).auditIssues.length,2);
 const hard=structuredClone(d);
 Object.assign(hard.rows['A-09'],{status:'fail',reason:'fixture fault'});
 const bad=score(hard,a,3);assert.ok(bad.scorePassed&&!bad.passed&&bad.blockingIds.includes('A-09'));
 const conflict=structuredClone(a);conflict.joint.conflicts.push({gap:0.11});
 assert.ok(score(d,conflict,3).blockingIds.includes('D-17'));
 const actual=structuredClone(a);actual.native.errors=1;actual.native.nonOpen.push({type:'short'});
 assert.equal(score(d,actual,3).auditNotes.length,0);
 const stale=structuredClone(d);stale.applicability.factoryData=true;stale.rows['A-06'].status='na';
 assert.ok(score(stale,a,4).pendingP0.includes('A-06'));
 const force=structuredClone(a);force.functional.failed=[{criterion:'D-10',object:'test',why:'known collision'}];
 assert.ok(score(d,force,3).blockingIds.includes('D-10'));
 const core=structuredClone(d);core.rows['E-13'].status='na';
 assert.ok(score(core,a,4).pendingP0.includes('E-13'));
 for(const [earned,pass] of [[719,false],[720,false],[721,true]])assert.equal(policy.points(1000,200,earned).scorePassed,pass);
 assert.equal(policy.points(546,269,250).thresholdPoints,24.93);
 assert.throws(()=>policy.points(1000,1000,0));
 console.log('PASS: stage totals, strict boundary, NA conditions, evidence, manual fallback, observed DRC, forced failures and hard blockers');
}
try{test()}finally{
 for(const f of [review,audit])if(fs.existsSync(f))fs.unlinkSync(f);
 fs.rmdirSync(tmp);
}
