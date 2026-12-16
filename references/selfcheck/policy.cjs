'use strict';
const {scoring:p}=require('./checklist.json');
const text=x=>typeof x==='string'&&x.trim().length>0;
const defaults=(keys,v)=>Object.fromEntries(keys.map(k=>[k,v]));
function template(){
 return {reviewer:'',evidence:'',inputs:defaults(p.inputs,null),factoryData:null,
  testPoints:null,boardWritten:null,requirements:Object.fromEntries(p.requirements.map(id=>[id,{source:null,evidence:''}]))};
}
// false means absence was verified. null means the source has not been checked yet.
function decision(ctx,id){
 const evidence=ctx.evidence,reviewer=ctx.reviewer;
 function decide(present,reason,proof=evidence){
  if(present==null||!text(proof)||!text(reviewer))return {pending:'先核实适用条件、依据及复核人'};
  if(typeof present!=='boolean')throw Error(id+' 适用条件须为 true、false 或 null');
  return present?{applicable:true}:{exclude:true,reason,evidence:proof,reviewer};
 }
 if(p.inputs.includes(id))return decide(ctx.inputs?.[id],'未提供该项明确输入，临时设计区域不作为正式结构要求');
 if(p.factoryData.includes(id))return decide(ctx.factoryData,'无明确板厂资料');
 if(p.testPoints.includes(id))return decide(ctx.testPoints,'已核实原理图无测试点');
 if(p.boardWritten.includes(id))return decide(ctx.boardWritten,'本轮未写板，未对写入结果进行原生 DRC 或保存重开验证');
 if(p.requirements.includes(id)){
  const r=ctx.requirements?.[id]||{};
  if(!r.source||r.source==='ask')return {pending:'提示词与芯片手册无法确定时，询问用户是否要求，未回复不得排除'};
  if(!['prompt','datasheet','user','none'].includes(r.source))throw Error(id+' 未知要求来源');
  return decide(r.source!=='none','用户已明确确认无此专项要求',r.evidence);
 }
 return null;
}
function points(total,excluded,earned){
 const due=total-excluded;
 if(due<=0)throw Error('没有适用检查项');
 // All inputs are integer tenths of a point. Compare before display rounding.
 return {totalPoints:total/10,naPoints:excluded/10,applicablePoints:due/10,
  confirmedPoints:earned/10,thresholdPoints:due*p.percent/1000,
  scorePassed:earned*100>due*p.percent,marginPoints:(earned*100-due*p.percent)/1000};
}
function missingNative(a){
 return a.native?.state===null&&a.native.errors===null&&a.native.failed===null&&
  Array.isArray(a.native.nonOpen)&&a.native.nonOpen.length===0;
}
function auditScope(a,offline){
 const issues=[],notes=[];
 const absent=offline&&missingNative(a);
 const j=a.joint;
 const onlyNative=absent&&j?.onlyMissingNative===true&&j.missing?.length===0&&
  j.invalid?.length===0&&j.conflicts?.length===0&&j.blockers?.length===1&&j.blockers[0]===p.nativeMissing;
 for(const msg of a.gate.blockers){
  if((absent&&msg===p.nativeMissing)||(onlyNative&&msg===p.jointFailed))notes.push(msg);
  else issues.push(msg);
 }
 return {issues,notes,jointFailed:!!j&&!j.ok&&!onlyNative};
}
module.exports={template,decision,points,auditScope};
