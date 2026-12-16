import {readFileSync,writeFileSync} from 'node:fs';
const loc=f=>new URL(f,import.meta.url),d=JSON.parse(readFileSync(loc('checklist.json'),'utf8')),all=d.domains.flatMap(a=>a.items);
const name={auto:'自动',semi:'半自动',manual:'人工'},p0=all.filter(x=>x.severity==='P0'),fmt=x=>x.toFixed(1),sum=a=>a.reduce((s,t)=>s+t.points,0);
const out=['# '+d.title,'',d.updated+' · v'+d.version+' · 83 项保留原编号，17 项标有「新增」 · '+p0.length+' 项 P0 · 满分 100 分','',
'先确认阶段、对象、证据和阻断项，再比较分数。分值是本工作区的建议权重，不能代替设计规范、工程判断或投板批准。','',
'## 阶段与判分','',
'| 阶段 | 任务 | 累计项目 | 未排除前累计分 |','|---|---|---:|---:|'];
let due=[];
for(const [k,v] of Object.entries(d.stages)){due.push(...all.filter(t=>t.stage===k));out.push('| '+[k,v,due.length,fmt(sum(due))].join(' | ')+' |')}
out.push('','表中阶段为首次计分时点，后续阶段累计复核。发生改动须重新验证受影响项。E-13 从布局焊盘起查，E-16 先查候选孔再查实孔，有写板动作时 K-04 与 K-05 每次交接均重新取证。','',
'- pass 有证据且全部判据满足才取满分。多器件或多网络有一处失败，该项计零。证据要含版本、对象、范围、目标、实测与可追溯文件。人工项另填复核人。',
'- fail 计零，列最严重对象、位置、目标与差值。pending 含空白、资料不足和未复核，计零并保留分母。禁止按完成比例猜分。',
'- na 逐项附编号、分值、原因、证据和复核人。除以下明确条件外，核心项不得排除。不得把待核实或已知失败直接改为 na。未来阶段尚不计分。想了解输入字段请看 [评分说明](README.md)。',
'- '+d.scoring.inputs.join('、')+' 无明确输入时记 NA。'+d.scoring.factoryData.join('、')+' 无明确板厂资料时记 NA。',
'- '+d.scoring.requirements.join('、')+' 优先提示词，再查芯片手册。仍缺要求时询问用户，明确无要求记 NA。',
'- 原理图无测试点时 '+d.scoring.testPoints.join('、')+' 记 NA。无写板动作时 '+d.scoring.boardWritten.join('、')+' 记 NA 并报告未执行写后核验。',
'- 已证分必须严格大于（阶段总分 − NA 分）× '+d.scoring.percent+'%，相等不通过。以未舍入权重判断。',
'- 已证得分率 = 100 × 通过项权重 / 当前阶段适用权重。覆盖率 = 100 ×（通过权重 + 失败权重）/ 当前阶段适用权重。覆盖不足时只报已证分、覆盖率及待证项，最终分留空。比较不同方案须采用相同阶段及适用范围。',
'- P0 失败必须停下并回退，P1 失败先整改复测。待证项不能算作通过。P2 失败输出改善清单。原生检查或独立核验阻断优先于总分。即使满分也只能提交复核。',
'- 功率铜专项 E-12 载流 1.0 分、F-03 压降 1.0 分、F-07 轮廓 0.5 分，功能与美观为 80% 和 20%。F-06 实铺连接是独立前提。未核实功能不计美观分。',
'- 所有项目按本板要求判定。没有适用功能可按规则排除，其余适用项没有阈值或证据须待证。相同根因关联多个确实不同的后果时分别判定，整改清单按根因合并。','',
'自动项须确认脚本覆盖，半自动项要验证条件和实际几何，人工项须有可追溯复核。原表的规范名称作为核对线索，不声明已完成标准认证。','',
'使用 [评分程序](score.cjs) 和 [操作说明及修改依据](README.md)。[机器可读规则](checklist.json) 是数据源，修改后运行 node render.mjs。','',
'## 分域权重','', '| 域 | 项目数 | P0 | 分值 |','|---|---:|---:|---:|');
for(const a of d.domains)out.push('| '+[a.id+' '+a.name,a.items.length,a.items.filter(t=>t.severity==='P0').length,fmt(a.points)].join(' | ')+' |');
out.push('','## 阻断项速查','');
for(const a of d.domains){const b=a.items.filter(t=>t.severity==='P0');if(b.length)out.push('- '+a.name+'　'+b.map(t=>t.id+' '+t.title).join('、'))}
for(const a of d.domains){
 out.push('','## '+a.id+'　'+a.name+'（'+fmt(a.points)+' 分）','','| 编号 | 分值 | 阶段 | 级别 | 检查项 | 合格判据 | 查法 | 最少证据 |','|---|---:|---|---|---|---|---|---|');
 for(const t of a.items)out.push('| '+[t.id,fmt(t.points),d.stages[t.stage],t.severity,(t.added?'〔新增〕':'')+t.title,t.criterion,name[t.check],t.evidence].join(' | ')+' |')
}
out.push('','原表参考线索保存在 JSON 的 refs。工程补充依据见 [规则修订说明](README.md)。','');
writeFileSync(loc('CHECKLIST.md'),out.join('\n'),'utf8');
console.log('items',all.length,'P0',p0.length,'sum',fmt(sum(all)))
