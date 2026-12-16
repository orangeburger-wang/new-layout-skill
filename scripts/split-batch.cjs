#!/usr/bin/env node
// Re-check only the supplied routes. Never invent a route or write to an EDA client.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process');
const {read}=require('./freeze.cjs');
try{
 const [snapshot,planFile,dest,...opts]=process.argv.slice(2);
 assert(dest&&opts.length%2===0&&!opts.some(k=>['--stage','--plan'].includes(k)),'node split-batch.cjs snapshot.json plan.json NEW_DIR --intent input/intent.json --via-gap mm --pad-gap mm ...');
 const {data:p,sha}=read(planFile);
 assert(p.routes?.length&&p.vias&&Array.isArray(p.vias)&&p.snapshotSHA256===read(snapshot).sha,'计划与快照不符');
 const keys=new Set(p.routes.map(r=>r.net));assert(p.vias.every(v=>keys.has(v.net)),'独立孔需单独预检，不可静默丢弃');
 fs.mkdirSync(dest);let counter=0;const attempts=[];
 function probe(list,kind){
  const id=String(++counter).padStart(3,'0'),file=path.join(dest,id+'.json');
  const q={...p,routes:p.routes.filter(t=>list.includes(t.net)),vias:p.vias.filter(t=>list.includes(t.net))};
  fs.writeFileSync(file,JSON.stringify(q,null,2),{flag:'wx'});
  const proc=spawnSync(process.execPath,[path.join(__dirname,'audit.cjs'),snapshot,'--stage','preflight','--plan',file,...opts],{encoding:'utf8',maxBuffer:32*1024*1024});
  assert([0,3].includes(proc.status),proc.stderr||'预检未执行成功');
  const a=JSON.parse(proc.stdout);assert(a.contract?.verified&&a.snapshotSHA256===p.snapshotSHA256&&a.planSHA256===read(file).sha,'冻结值或审查对象不匹配');
  const row={id,kind,nets:list,clear:proc.status===0&&!a.gate.blockers.length,blockers:a.gate.blockers,conflicts:a.preflight.examples.slice(0,6),shape:a.quality.totals};
  row.invalid=a.preflight.invalid.slice(0,10);
  fs.writeFileSync(path.join(dest,id+'-audit.json'),proc.stdout,{flag:'wx'});attempts.push(row);return row
 }
 const all=[...keys],full=probe(all,'whole');let selected=full.clear?full:null;
 if(!full.clear)for(const net of all){
  const single=probe([net],'isolated');if(!single.clear)continue;
  if(!selected){selected=single;continue}
  const join=probe([...selected.nets,net],'combined');if(join.clear)selected=join
 }
 if(selected&&!full.clear)selected=probe(selected.nets,'recheck');
 const retained=selected?.clear?selected.nets:[],remaining=all.filter(k=>!retained.includes(k));
 const report={inputSHA256:sha,scope:'仅限已提供路径，保留其余网络通道后仍需终版预检',status:remaining.length?'BLOCKED':'REVIEW_REQUIRED',retained,remaining,candidate:selected?.clear?selected.id+'.json':null,attempts};
 fs.writeFileSync(path.join(dest,'summary.json'),JSON.stringify(report,null,2),{flag:'wx'});
 console.log(JSON.stringify(report,null,2));if(remaining.length)process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}
