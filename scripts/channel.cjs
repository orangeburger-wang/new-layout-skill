#!/usr/bin/env node
'use strict';
// Equal-width straight bundle and parallel 45-degree exits, all lengths in mm.
const assert=require('node:assert/strict');
try{
 const a=process.argv.slice(2).map(Number),[n,w,g,left,right,space,pitch,step]=a;
 assert([6,8].includes(a.length)&&a.every(Number.isFinite)&&Number.isInteger(n)&&n>0&&Math.min(w,g,space)>0&&Math.min(left,right)>=0,'node channel.cjs count width gap leftMargin rightMargin clearSpan [pitch forwardStagger]');
 const r=x=>+x.toFixed(6),need=n*w+(n-1)*g+left+right;
 const result={units:'mm',straight:{need:r(need),margin:r(space-need),capacity:Math.max(0,Math.floor((space-left-right+g+1e-9)/(w+g)))}};
 let blocked=space<need-1e-9;
 if(a.length===8){
  assert(n>1&&pitch>0&&step>=0,'折线需要至少两条线，正节距，非负正向错位');
  const diagonal=(pitch+step)/Math.SQRT2;
  result.bend={straightGap:r(pitch-w),diagonalGap:r(diagonal-w),requiredStagger:pitch+1e-9<w+g?null:r(Math.max(0,Math.SQRT2*(w+g)-pitch))};
  blocked ||= Math.min(pitch,diagonal)<w+g-1e-9
 }
 result.status=blocked?'BLOCKED':'REVIEW_REQUIRED';console.log(JSON.stringify(result,null,2));if(blocked)process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}
