# PCB 自检评分使用说明

本目录含[逐项评分表](CHECKLIST.md)、[规则数据](checklist.json)、[生成器](render.mjs)与[评分程序](score.cjs)。Node.js 18 及以上可离线运行，无需连接嘉立创或调用模型。v3 保留原有项目、权重及硬性阻断，按适用条件核算分母。不同版本不得直接比总分。

## 给设计 Agent 的指令

布局对应 D-17 时附关键组联合预演和地回流预留证据。按[写前交接流程](../verified-design.md)校验独立冻结基准。正式布线要求布局阶段验收完整且 已证分严格大于（阶段总分 − NA 分）× 90%，候选搜索的加权距离没有百分制含义。

> 从本目录重新读取 CHECKLIST.md。先锁定工程、版本、阶段与适用条件，按芯片完成分区。每个阶段以同一份候选快照完成原生检查和独立复核。先修复 P0、P1，按失败对象逐一复测，再更新评分。先按下表判定 NA。适用项未取证保留 pending，禁止用 NA 掩盖已知失败。按下述命令调用评分程序，报告阶段、已证分与分母、加权覆盖率、未通过编号、整改动作和证据路径。未解除阻断不得继续正式写板或声称通过。一次委托也不能跳过中间检查。

## 适用条件与留证

用 --init 创建当前阶段新模板。填写 applicability.reviewer 和 evidence，注明提示词、网表、手册页码、用户答复或本轮操作记录。程序依据这些声明逐项判断，不自行推测输入。布尔值 false 表示已查证缺失，true 表示存在，null 表示尚未核实。报告须逐项列出 naItems、适用分、实际分、严格门槛及 notices。旧版复评保留原件，另建模板，按新条件复核原行，禁止直接替换旧哈希。

|字段|适用编号|判定|
|---|---|---|
|inputs 按编号填布尔值|B-01 至 B-07、D-10|缺该项正式输入记 NA。临时区域仍按用户限值检查边界。|
|factoryData|A-06、C-01、I-01、I-02|无明确板厂资料记 NA。已知封装风险仍单列。|
|testPoints|D-11、J-01、J-02|核实原理图无测试点记 NA。存在但未验证时待证。|
|boardWritten|K-04、K-05|本轮无写板动作记 NA，报告明确未做写后 DRC 及保存重开检查。保留原始审查和实际报错，不得据此放行实板。|
|requirements 按编号填 source、evidence|D-05、D-06、G-03|按下述顺序逐项处理。|

专项先查提示词（prompt），缺失再查当前料号手册（datasheet），附章节、参数、条件及适用理由。未给峰值时用手册相应工况，并区分输出电流、脉冲峰值和内部限流。手册提供依据不代表设计已验证。两处都缺少适用内容时必须询问用户（ask），待答期间为 pending。用户补充要求填 user，明确无专项要求填 none 并附答复，才记 NA。D-06 的热容量和返修间距独立于普通器件净距。

scorePassed 仅表示分数满足严格不等式，按整数权重比较，等于门槛失败。passed 还要求无审查阻断、P0/P1 失败、待证或证据错误。finalScore 只在证据齐备时提供归一化百分比，不参与门槛比较。P2 失败列入 improvementIds 且扣分。未写板的评分仅可用于离线比较。原始 audit 和 guard 仍执行写入相关检查。

## 运行

在本目录用 PowerShell 7 执行。把文件放入本轮证据目录，文件名不要覆盖以往记录。阶段 I、L、R、O 分别表示输入、布局、布线和交付。只读局部复查可建立阶段模板，完整性不足时不要给全板结论。

```powershell
node score.cjs --init R "工程/板名" "版本号" | Set-Content -Encoding utf8NoBOM review-R.json
# 填写当前阶段的 review-R.json，保持原始 ruleHash
node score.cjs review-R.json | Set-Content -Encoding utf8NoBOM result-R.json
$rc = $LASTEXITCODE
if ($rc -eq 2) { throw '输入无效，检查版本和证据' }
Get-Content -Raw result-R.json | ConvertFrom-Json -Depth 100 |
  Select-Object gate,passed,counts,totalPoints,naPoints,naItems,confirmedPoints,applicablePoints,thresholdPoints,scorePassed,coveragePercent,finalScore,blockingIds,pendingP0,auditIssues,notices
if ($rc -ne 0) { throw '不能判为通过，读取本轮评分明细' }
```

- 布局、布线和交付需把 audit 设为相对输入 JSON 的审查报告路径或绝对路径。由 new-layout-skill/scripts/audit.cjs 以 --stage layout 或 --stage routing 生成。填写报告的 pcb、snapshotSHA256 和首次冻结时单独留存的 contractSHA256。不得从后续修改过的锁文件回填。交付使用重开后的 routing 结果。若有人工项，填 manualReview 文件位置和结论。缺报告仅可辅助打分。程序不替代 PCB 工具。
- 表格行在 rows 下。status 可取 pass、fail、pending、na。evidence 应写文件位置与实测，reason 写失败差值、处理方法或不适用依据，reviewer 为实际复核人。人工项须人工核实。表格序号不允许随意变更。
- 退出 0 表示具备提交复核条件，2 表示输入无效，3 表示阻断，4 表示待补证，5 表示证据完整但未严格超过分数线。未解除阶段阻断不得推进。程序校验结构和所附审查阻断，无法核实自由文本、签字真伪和全部实物条件。严禁用占位文字代替证据。
- 即使当前没有适用器件，也要对基本的网络、机械和安全条件解释覆盖范围。核心编号以 score.cjs 的 core 为准，只有上表明确的条件例外。无相关电路的特殊板型需在立项时修订规则，禁止看分后排除。
- 修改规则时在 checklist.json 中更新版本、项目、权重和阶段，运行 node render.mjs 后重新生成模板。当前程序校验 100 个唯一编号和分域总分 100，增删项目时同步修订数量校验。

## 原表问题及修订依据

| 范围 | 容易出现的误判 | v2 处理 |
|---|---|---|
| 全表、K-01 | 满足即留空会混淆漏查与通过，记录到 DRC 错误也可能取得记录分 | 空白待证，K-04 另查阶段结果，K-05 查持久化。A-10 查目标及授权 |
| A-01、E-01 | 逻辑网络一致、脚本生成走线、实际导通三者混淆 | 分开查网表、飞线、异网接触及换层孔。E-13、E-14 对应 示例工程 的实际故障 |
| A-04/I-06、A-05/I-01、D-09/I-02 | 同一内容重复赋分 | 区分设计 BOM 与生产变体、引脚功能与封装尺寸、维修工具与贴装工艺 |
| D-12/G-05、C-04/E-05/E-09、B-04/H-06 | 同一证据重复使用，或只给概念没有实测 | 分开审核预算与最终测量、参考规划与换层及跨缝、装配边距与铜边距 |
| D-01、D-15 至 D-17 | 中心距不能证明去耦有效，器件框也不能用于排除焊盘短接 | 分芯片、核电源引脚、测真实焊盘净距、预排孔和逃线 |
| C-02、F-02、E-04、F-04 | 固定要求整层地、多地名单点、每脚独立孔，会误判部分架构 | 按手册与实际回流审核。关于共地与分地的取舍见 [ADI 混合信号布局指南](https://www.analog.com/en/resources/analog-dialogue/articles/what-are-the-basic-guidelines-for-layout-design-of-mixed-signal-pcbs.html) |
| G-03 | “电流必经器件后再到 IC”易将并联钳位误读成串联 | 检查接口至钳位节点、受保护路径及低阻抗泄放回路，参见 [TI ESD 保护布局指南第 9 页](https://www.ti.com/lit/an/slva680a/slva680a.pdf#page=9) |
| D-12、G-05 | 仅按工作电压和污染等级判断不充分 | 按适用产品规范分开确定爬电与电气间隙。材料、海拔等条件参见 [TI 隔离设计说明](https://www.ti.com/document-viewer/lit/html/SSZTBV8/GUID-608AB3E4-F2C8-48B6-8FE0-3AA2B9EAC414)。本表不提供安规认证 |
| B-06、I-04、I-05、I-03 | 将固定 Mark 数量、统一钢网开口面积比或 BOM 旋转角当作通用条件 | 按装配厂工艺、钢网厚度、贴装面和零度定义审核 |
| E-11、E-15 至 E-19、F-06、F-07 | 原表没有覆盖本工作区关于焊盘外直角、脚间穿线、过孔铜边、晶振包地、滤波顺序和功率铜的要求 | 加入专项判据。零过孔、空覆铜边框和走线总铜长均不能独立证明合格 |

本次保留原 83 个编号，B-07、D-07、E-11 提升为本工作区 P0，补充 17 项，其中新增 P0 共 11 项。所列 IPC、IEC 等名称沿用原表作为检索线索，实际版本、适用性与具体限值需项目另核。
