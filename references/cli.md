# 官方 CLI 和离线审查

新设计先按[输入冻结与分批复核](field-guide.md)准备同目录四份输入及 design.lock.json。下文 intent.json 指冻结目录中的文件。所有显式审查阶段均传 --intent 和 --pad-gap，preflight、routing 另传 --via-gap。涉及供电分支时布局增加 --flow-proof。只读诊断无需建锁。

## 选择工程与快照

按官方指南确认客户端、当前版本和会话。Windows 中文版使用 lceda-pro。先看命令帮助，再按需查当前的类、方法、枚举和返回类型。不要凭记忆猜调用。V4.1.126 的历史案例仅说明当时的行为。

```powershell
lceda-pro --help | Out-String
lceda-pro doctor | Out-String
lceda-pro session list | Out-String
lceda-pro invoke --help | Out-String
lceda-pro doc api --class-name PCB_Drc --method-name checkDetailed | Out-String
```

在同名工程、多个板或多个会话下，用 dmt_SelectControl.getCurrentDocumentInfo 和 dmt_Board.getAllBoardsInfo 核对工程、PCB 和原理图 UUID。不要复用示例 ID。仅使用官方 invoke 执行编辑器脚本，不直接改工程包或关闭用户会话。需要激活文档时等待文档就绪，确认活动文档身份。GUI 专属操作遵照官方指南处理。

[snapshot.js](../scripts/snapshot.js) 默认采集当前已关联的 PCB，未挂接副本按[隔离候选身份检查](placement.md)传入四个标识。脚本不切板、不保存、不重铺。在同一请求首尾核对源码，仅忽略 DOCHEAD 的 client、updateTime、version 三个导出字段。采集位号可见性与外框，不含完整丝印、原理图或截图。优先复用同结构、同版本快照。

Windows 示例中 $sessionId、$skillDir 和 $snapshotPath 分别取明确的会话 ID、技能根目录和本次新建的快照绝对路径。先检查目的路径未用过，保留旧版。PowerShell 7 示例使用管道捕获 GUI 程序输出。

```powershell
if (Test-Path -LiteralPath $snapshotPath) { throw '快照路径已存在' }
$source = Join-Path $skillDir 'scripts/snapshot.js'
node (Join-Path $skillDir 'scripts/check-invoke.cjs') $source
if ($LASTEXITCODE -ne 0) { throw '脚本被阻断' }
lceda-pro invoke --session $sessionId --timeout 120000 --code-file $source |
    Set-Content -LiteralPath $snapshotPath -Encoding utf8NoBOM
$record = Get-Content -Raw -LiteralPath $snapshotPath | ConvertFrom-Json -Depth 100
if (-not $record.ok) { throw ($record.error | ConvertTo-Json -Compress) }
$record.value | Select-Object project,board,pcb,schId
```

## 本地运行

[audit.cjs](../scripts/audit.cjs) 使用 Node.js 18+，无外部依赖，不打开 EDA。输入可为 CLI JSON 或其 value。输出 JSON 到标准输出，建议保存到单独的文件再只读摘要。先读 [阶段检查与计划格式](gates.md) 并准备 $planPath。布局用 --stage layout，全板验收改为 --stage routing。--pad-gap 指定不同器件焊盘外框净距。下面仅作 MainBoard 案例，0.05 mm 是演示比较容差，未获板厂确认。

```powershell
$tool = Join-Path $skillDir 'scripts/audit.cjs'
node $tool $snapshotPath --stage layout --intent input/intent.json --flow-proof preview.json --plan $planPath --pad-gap $padMM --via-gap 0.25 --clock 'X1,C12,C13' --allow 'GND,OSC_IN,OSC_OUT' --thickness 0.8 --tolerance 0.05 |
    Set-Content -LiteralPath $reportPath -Encoding utf8NoBOM
$code = $LASTEXITCODE
if ($code -notin 0,3) { throw '快照或参数无效，不能判为通过' }
$result = Get-Content -Raw -LiteralPath $reportPath | ConvertFrom-Json -Depth 100
$result | Select-Object gate,native,board,outline,placement,routing,pourEvidence,passages,orphanCandidates,limits
$result.vias | Select-Object count,min,below
$result.clock | Select-Object ref,hits
if ($code -eq 3) { throw '阶段阻断，检查报告后修正并复测' }
```

- 不带选项时读取已有 DRC 与飞线、过孔最近焊盘、常见 U 加数字位号的同排焊盘缝隙和泪滴失效引用候选。--ic 可用逗号分隔指定其他位号。--via-gap 以 mm 指定目标，比较未舍入值。未给目标时 below 为 null。无数据不按零处理。
- --clock 与 --allow 需同时使用。前者指定保护器件，后者仅列这些器件允许的地和振荡网络，网络名区分大小写。多个独立振荡器分开运行，避免共用白名单。额外外扩区、振荡脚到晶振之间的通道用 --plan 的 zones 补充并逐层复核。--thickness 与 --tolerance 成对指定，均为 mm。
- snapshotSHA256 用于标识输入。显式阶段阻断退出 3，输入或运行错误退出 2。未指定 --stage 时仅诊断，阻断仍可退出 0。务必核对 gate、unsupported、routing.byNet 的 sameXYBreaks 和 plan。查看 native 的 state、errors、failed、ratlines，另看 board.within、passages、clock[].hits、vias.below、orphanCandidates 和 limits。null 表示缺证据或未要求，不能据此放行。
- 当前解析器要求 mil、PCB DOCHEAD 与 geo 一致，以及逐行 JSON 头和内容用双竖线分隔的源码。铜层来自 stack.layers。LINE、直线 POLY、过孔、焊盘坐标乘 0.0254 转 mm。不要把此系数直接用于 POURED 的嵌套路径。实际覆铜单位和弧线方向需按当前格式文档与已知尺寸交叉验证。
- 脚本是保守筛查。过孔默认按通孔投影到全部焊盘，圆角、异形、盲埋孔需按共用层和实铜复算。间距计算含线宽或孔环外径，负值只表示投影侵入。脚间算法针对轴对齐的常规同排引脚，检查无关网络进入间隙的候选。密集阵列、错列、斜放、同网旁路、圆弧、铜区和泪滴轮廓需另验。检测到无效引用只列候选，核对图元归属后才可处理。

## 写入和重开

- 禁止调用嘉立创自动布线。先完成[候选预检](routing.md)并对每份 invoke 文件运行 check-invoke.cjs，核对实际调用和文件哈希。不要把预检候选的 routes 当作最终快照的实测结果。

- 保留可恢复工程版本与变更清单。独立源码片段缺少配套数据时只能作证据。核对工具签名、目标文档、输入哈希或被改对象、保护对象和当前编辑状态。来源变化时重算局部方案。
- 优先通过官方图元接口操作。批量写入前确定事务边界和回退办法。命令组提交后不能假定尚可回滚。遇到超时先查当前对象，再决定是否补写。不要重复新建相同的线、孔或电容。
- 重铺、等待计算完成，核对飞线总数、DRC 分组、实际铜区和网络。先确认保存成功且没有其他未保存改动，再安全重开目标标签。不要关闭整个会话。验收重新采集的版本。若重开出现旧泪滴，按 refs 对照走线、过孔和封装焊盘 ID，再与改动清单取交集。禁止按类型批量清空。
- 原理图有变更时，等文档同步就绪，重开后按唯一标识、位号、引脚号和实际网络交叉核对。区分同号多焊盘与漏接。叠层核对预设、物理层顺序、总厚和单位。重开值与临时值不同，按重开值报告。
- 向用户交付经过筛选的结果和必要图表，完整网表、源码及截图保留在授权位置。无需反复向聊天粘贴整板 JSON。

