#!/usr/bin/env node
'use strict';
// Static screen only. Does not load or execute submitted code.
const fs=require('node:fs'),crypto=require('node:crypto');
try{
 const files=process.argv.slice(2);
 if(!files.length)throw Error('node check-invoke.cjs file.js [file2.mjs ...]');
 const reports=files.map(file=>{
  const bytes=fs.readFileSync(file);
  if(!bytes.length||bytes.includes(0))throw Error('需要非空 UTF-8 明文脚本');
  const source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const norm=source.normalize('NFKC').replace(/\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/ig,
   (_,a,b,c)=>String.fromCodePoint(parseInt(a||b||c,16))).replace(/[\s_'"$+.\x60\-\\{}]/gu,'').toLowerCase();
  const reasons=[];
  if(/overwritecurrentruleconfiguration|(?:set|modify|remove|delete|disable|update|overwrite)(?:current)?(?:drcrule|designrule|ruleconfiguration)|ignoredrc|waivedrc/.test(norm))reasons.push('禁止改写规则或忽略 DRC，规则变更须另行审批');
  if(/autorout|automaticrout|自动布线|自動佈線|自動布線/.test(norm))reasons.push('禁止嘉立创自动布线，包括试启动、局部任务与间接调用');
  if(/\b(?:eval|Function|require|import|atob|execScript)\s*\(|\bimport\s+|(?:pcb_Document|\beda)\s*(?:\?\.)?\s*\[|Reflect\s*\.\s*(?:get|apply)|\b(?:executeCommand|executeShortcut|runCommand|runScript|sendKeys)\s*\(/i.test(source))
   reasons.push('存在动态执行、间接访问或外部依赖，改为单文件、显式 API 后复核');
  return {file,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),reasons}
 });
 const blocked=reports.some(r=>r.reasons.length);
 console.log(JSON.stringify({status:blocked?'BLOCKED':'REVIEW_REQUIRED',reports},null,2));
 if(blocked)process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}
