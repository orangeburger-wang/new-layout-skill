#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function nf(raw){
 const v=String(raw??'').normalize('NFKC').trim().replace(/\s/g,'').replace(/[μµ]/g,'u');
 const m=/^(\d+(?:\.\d*)?|\.\d+)([pnum]?)f$/i.exec(v);
 return m?+m[1]*({p:.001,n:1,u:1e3,m:1e6,'':1e9})[m[2].toLowerCase()]:null
}
function analyze(n,i){
 const errors=[],review=[],groups=[],values=[],list=Object.values(n.components),by=new Map(),pins=new Map();
 for(const c of list){
  const r=c.props.Designator;
  assert(r&&!by.has(r),'重复或空位号');by.set(r,c);
  for(const p of Object.values(c.pinInfoMap))pins.set(r+'.'+p.number,{ref:r,net:p.net,name:String(p.name).toUpperCase()})
 }
 const on=net=>net?[...pins.keys()].filter(k=>pins.get(k).net===net):[];
 const net=k=>pins.get(k)?.net;
 const ends=r=>[...pins.keys()].filter(k=>pins.get(k).ref===r);
 const other=k=>ends(pins.get(k).ref).filter(t=>t!==k);
 const comps=(k,re)=>on(net(k)).filter(t=>re.test(pins.get(t).ref));
 const caps=new Map();
 for(const t of i?.caps||[]){
  const ref=pins.get(t.pad)?.ref;
  if(!ref||caps.has(ref))errors.push('重复或未知电容 '+t.pad);
  caps.set(ref,t)
 }
 for(const [r,c] of by)if(/^C\d+$/i.test(r)||caps.has(r)){
  const raw=c.props.Value,value=nf(raw),t=caps.get(r);
  values.push({ref:r,raw,nF:value,intentNF:t?.nF});
  if(i&&!t)errors.push(r+' 未写入功能表');
  if(value===null||value<=0)review.push(r+' 容值无法直接换算，核对料号及单位 '+raw);
  else if(t&&(!Number.isFinite(t.nF)||Math.abs(value-t.nF)>value*1e-8))errors.push(r+' 原图 '+raw+' = '+value+' nF，功能表 '+t.nF+' nF');
 }
 for(const [ref,c] of by){
  const mpn=String(c.props['Manufacturer Part']||c.props.DeviceName||'');
  const p=Object.fromEntries(ends(ref).map(k=>[pins.get(k).name,k]));
  const match=/^LT8609/i.test(mpn);
  if(!match&&!['SW','BST','VIN','FB','INTVCC'].every(x=>p[x]))continue;
  if(!['SW','BST','VIN','GND','INTVCC'].every(x=>net(p[x]))){
   review.push(ref+' 需手工核对芯片引脚映射');continue
  }
  const pair=(k,q)=>comps(k,/^C\d/i).filter(t=>other(t).some(a=>net(a)===net(q)));
  const input=pair(p.VIN,p.GND),local=pair(p.INTVCC,p.GND),boot=pair(p.BST,p.SW);
  const coils=comps(p.SW,/^L\d/i),sources=comps(p.VIN,/^(L|FB|F)\d/i);
  const sw=coils.length===1?coils[0]:null,vo=sw&&other(sw)[0];
  const output=vo?pair(vo,p.GND):[],feed=vo&&p.FB?pair(p.FB,vo):[];
  const path=i?.flows?.find(f=>f.at(-1)===p.VIN);
  const required=[],loops=[];
  function join(role,a,b,weight){
   if(!a||!b||a===b||!net(a)||net(a)!==net(b))return;
   loops.push({role,from:a,to:b,net:net(a),weight});
   if(!required.includes(net(a)))required.push(net(a))
  }
  const excluded=sources.filter(k=>i?.nonSourceBranches?.some(t=>t.pad===k&&typeof t.evidence==='string'&&t.evidence.trim()));
  const supply=sources.filter(k=>!excluded.includes(k));
  if(supply.length===1&&i&&path?.[0]!==supply[0])errors.push(ref+' VIN 同网源端 '+supply[0]+' 未作为支路起点。若为并联支路请独立核实拓扑');
  if(excluded.length)review.push(ref+' 核实非供电串联器件的依据 '+excluded.join(', '));
  if(sources.length>1)review.push(ref+' VIN 有多个串联候选，需确认主源');
  if(match&&(!boot.length||!input.length||!local.length||!output.length||!sw))review.push(ref+' 降压回路不完整，核对并联、外接或特殊位号');
  if(i&&input.some(k=>!path?.includes(k)))errors.push(ref+' 输入电容未纳入实际 VIN 路径');
  const ordered=path||[...sources,...input.sort((a,b)=>nf(by.get(pins.get(b).ref).props.Value)-nf(by.get(pins.get(a).ref).props.Value)),p.VIN];
  for(let z=1;z<ordered.length;z++)join('VIN',ordered[z-1],ordered[z],4);
  join('SW',p.SW,sw,5);
  for(const k of boot){join('BST',p.BST,k,5);join('SW',p.SW,other(k)[0],5)}
  for(const k of local)join('INTVCC',p.INTVCC,k,5);
  for(const k of output)join('VOUT',vo,k,2);
  for(const k of [...input,...local,...output])join('RETURN',other(k)[0],p.GND,2);
  for(const k of on(net(p.FB)))if(k!==p.FB)join('FB',p.FB,k,4);
  for(const k of feed)join('SENSE',output[0]||vo,other(k)[0],1);
  if(vo)for(const k of comps(p.FB,/^R\d/i))join('SENSE',output[0]||vo,other(k)[0],1);
  for(const role of ['RT','TR/SS','PG','SYNC','EN/UV'])for(const k of on(net(p[role])))join(role,p[role],k,role==='RT'?3:1);
  const own=new Set([ref,...(i?.modules?.[ref]||[])]);
  for(const [a,b,n] of i?.links||[]){
   if(!own.has(pins.get(a)?.ref)||!own.has(pins.get(b)?.ref)||n===net(p.GND))continue;
   if(loops.some(t=>[t.from,t.to].includes(a)&&[t.from,t.to].includes(b)))continue;
   if(!loops.some(t=>t.net===n&&[t.from,t.to].includes(a))||!loops.some(t=>t.net===n&&[t.from,t.to].includes(b)))join('AUX',a,b,1)
  }
  const en=p['EN/UV'];
  if(en){
   const seen=new Set(),todo=[net(en)];let source=false;
   while(todo.length){
    const q=todo.pop();if(!q||seen.has(q)||q===net(p.GND))continue;seen.add(q);
    if(q===net(p.VIN)||i?.externalDrives?.some(x=>x.net===q&&x.evidence?.trim()))source=true;
    for(const k of on(q))if(k!==en){
     const r=pins.get(k).ref;
     if(/^R\d/i.test(r))todo.push(...other(k).map(net));
     else if(!/^C\d/i.test(r))source=true
    }
   }
   if(!source)review.push(en+' EN/UV 经电阻追踪未找到明确直流驱动，核实外部使能或上拉')
  }
  if(match)for(const k of comps(p.RT,/^R\d/i)){
   const v=String(by.get(pins.get(k).ref).props.Value).replace(/\s|Ω/g,'');
   const m=/^([\d.]+)([kKM]?)$/.exec(v);
   if(!m||+m[1]*({k:1000,K:1000,M:1e6,'':1})[m[2]]>221000)review.push(k+' RT 需按 LT8609 手册表 1 核实频率及阻值 '+v)
  }
  groups.push({ref,mpn,pins:p,topology:'buck',sources,input,local,boot,sw,vo,output,feed,loops,required})
 }
 return {status:errors.length?'BLOCKED':'REVIEW_REQUIRED',errors,review,values,groups}
}
module.exports={analyze,nf};
if(require.main===module)try{
 const [f,i]=process.argv.slice(2),{read}=require('./freeze.cjs');
 assert(f,'node schematic-check.cjs netlist.json [intent.json]');
 const q=analyze(read(f).data,i?read(i).data:null);
 console.log(JSON.stringify(q,null,2));if(q.errors.length)process.exitCode=3
}catch(e){console.error(e.message);process.exitCode=2}

