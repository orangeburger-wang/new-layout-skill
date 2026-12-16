#!/usr/bin/env node
'use strict';
// Minimal straight + diagonal options between two fixed anchors on ONE layer.
// No obstacle search. Never load or write PCB data.
function elbows(a,b,layer){
 const [x,y]=a,[u,v]=b,dx=u-x,dy=v-y;
 const m=Math.min(Math.abs(dx),Math.abs(dy)),i=Math.sign(dx)*m,j=Math.sign(dy)*m;
 const round=t=>+t.toFixed(8);
 const row=points=>points.map(([x,y])=>[round(x),round(y),layer]);
 if(Math.hypot(dx,dy)<1e-7)throw Error('两个锚点不能相同');
 if(m===0||Math.abs(Math.abs(dx)-Math.abs(dy))<1e-7)return [row([a,b])];
 return [row([a,[x+i,y+j],b]),row([a,[u-i,v-j],b])]
}
if(require.main===module)try{
 const args=process.argv.slice(2).map(Number);
 if(args.length!==5||!args.every(Number.isFinite)||!Number.isInteger(args[4])||args[4]<=0)throw Error('node elbows.cjs x1 y1 x2 y2 layerId');
 console.log(JSON.stringify({units:'mm',status:'UNVERIFIED',options:elbows(args.slice(0,2),args.slice(2,4),args[4])},null,2))
}catch(e){console.error(e.message);process.exitCode=2}
module.exports=elbows;
