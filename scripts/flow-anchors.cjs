#!/usr/bin/env node
'use strict';
// Print ordered pad centres. This does not create or validate traces.
const fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto');
try{
 const [src,cfg,w,c,l]=process.argv.slice(2),width=Number(w),clearance=Number(c),layer=Number(l);
 assert([1,2].includes(layer)&&[width,clearance].every(x=>Number.isFinite(x)&&x>0),'node flow-anchors.cjs snapshot.json intent.json widthMM clearanceMM layer');
 const raw=fs.readFileSync(src),doc=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,'')),d=doc.value??doc;
 assert(doc.ok!==false&&d.stack.unit==='mil'&&d.geo.length,'快照不可用');
 const f=require('./function-check.cjs')(d,cfg);
 assert(f.flows?.length&&f.failed.length===0,'先处理功能归属、距离和顺序');
 const pads=d.geo.flatMap(t=>t.pads.map(p=>({...p,key:t.ref+'.'+p.pin})));
 const paths=f.flows.map(({keys})=>{
  let net;
  const pts=keys.map(k=>{
   const a=pads.filter(p=>p.key===k);
   assert(a.length===1&&[12,layer].includes(a[0].layer),'焊盘或层不匹配 '+k);
   const p=a[0];net??=p.net;
   assert(net&&net===p.net&&[p.x,p.y].every(Number.isFinite),'网络或坐标错误 '+k);
   return [p.x,p.y].map(z=>+(z*.0254).toFixed(7))
  });
  return {net,keys,pts}
 });
 console.log(JSON.stringify({units:'mm',layer,width,clearance,snapshotSHA256:crypto.createHash('sha256').update(raw).digest('hex'),intentSHA256:f.sha256,paths},null,2))
}catch(e){console.error(e.message);process.exitCode=2}
