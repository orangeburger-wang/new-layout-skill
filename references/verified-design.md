# 设计执行流程

先读[输入字段与 CLI 示例](field-guide.md)。以下命令在技能根目录运行，输入与证据另存工程目录。所有规划离线执行，不发往 EDA。用户限定只布局时，预演仅驻留在本地，不写铜。程序非零退出立即阻止对应写入。0 和 REVIEW_REQUIRED 仅允许进入复核。

## 先查电路再冻结

1. 从官方 CLI 导出原理图网表。运行 `node scripts/schematic-check.cjs input/netlist.json` 看 values 和 groups。按实际芯片引脚追踪两个电容端子、配置电阻、开关器件和供电入口。Buck 读[降压布局](buck.md)。封装、手册、外部电源和悬空控制脚单列依据。未知信号保持待确认。
2. 草稿期间执行 `node scripts/schematic-check.cjs input/netlist.json input/intent.json`。容量按 nF 存储，例如 10 pF 写 0.01。无法解析须核对物料，不能猜单位。普通串联电源用 flows 的源端写同网输出脚。仅当外部进线确实从电容进入时才填 moduleEntries。EN 经推断有外部驱动时可用 externalDrives 数组给出 net 和 evidence，不能据此自动判定电路正确。
3. 明确本次最难的连续引脚组、回流、允许换层与供电预算。对自动识别以外的关键网络，在 intent.json 的 criticalLinks 数组加对象，例如 `{"role":"PWM","from":"U2.3","to":"R8.1","net":"PWM","weight":3}`。跨阻、磁珠、电感等应按同网两侧分开。weight 只用于同案相对排序。关键连接必须包含实际服务端，不能改换较近参照物来消除失败。
4. 识别到降压级时，在冻结前运行 `node scripts/buck-start.cjs baseline.json input`。按[出口和方向检查](buck.md)复核差值。区分用户固定值、制造约束、设计者暂估和需要载流验证的参数。出口阻塞时先处理这个问题，避免重复搜索。没有匹配样本时从本板引脚顺序独立推导。
5. 草稿无误后按以下顺序执行。review 目录在 input 外，由独立复核方保留 pin 文件及首个 pinSHA256，评分的 contractSHA256 填设计锁本身的哈希。由用户或复核方在首次存证时确定允许修改的范围。同一操作者能改写所有本机文件时，哈希校验无法代替权限隔离。

```powershell
node scripts/freeze.cjs input
if ($LASTEXITCODE -ne 0) { throw '冻结失败' }
node scripts/guard.cjs pin input review/first.json
if ($LASTEXITCODE -ne 0) { throw '首次存证失败' }
node scripts/guard.cjs check input review/first.json $pinSHA256
if ($LASTEXITCODE -ne 0) { throw '基准已变化' }
```

禁止删除锁、修改历史记录、用最新哈希替换首次哈希。用户明确改变参数后，新建版本，列出源网表、归属、目标、限值差异及授权依据，重新验证。

## 按目标焊盘搜索位置

准备[完整基线位置和位号计划](placement.md)作为 seed.json，含全部位号、电子快照哈希、固定件和不可降低的间距。用[布局搜索器](../scripts/placement-search.cjs)生成方案。每个 moves 元素只代表一个已授权可动器件。按实际脚号和可用范围填写 search.json。例如下列数字只演示参数结构。

```json
{
  "box":[0,0,28,18],
  "keepouts":[],
  "moves":[
    {"pad":"C3.2","target":"U1.3","offsets":[[-1.8,-0.75],[-2,-0.8],[-2.35,-0.9]],"angles":[0,90,180,270]}
  ]
}
```

- box、keepouts 采用 mm 的 [左,下,右,上] 矩形。弧形、异形板、槽孔须用保守可用矩形和禁区并另验。offsets 是相对目标焊盘中心的 XY 位移。先检查芯片的朝向，再按相邻出口排列组合。沿用锁定和固定件，禁止将试验移动应用于已布线现场。不同核心朝向分别准备基线种子。
- 若未识别自动组合，应先写 criticalLinks。可在 search.json 提供 extraLoops 辅助评估，字段同上，不能取代冻结关系。RETURN 只记录预留距离，必须另验地端、地孔、平面与回流可达性。
- 运行 `node scripts/placement-search.cjs baseline.json seed.json input/intent.json search.json new-result`。先看 summary.json 的 blockedPins。出口阻断时常规搜索不产生候选。其余输出 baseline、最多三份 plan 和 screen。先排除越界、干涉及功能失败，再按联合通道未解数、加权中心距与关键预演绕行成本 criticalDetour 排序。weighted 和 power 是同批方案的相对距离成本，count 包括不同位号放法。按结果复核封装本体与位号。
- 每条通道用实际设计宽度下限尝试同面水平、竖直、45° 和有限折点路径。检查其他焊盘、前面已预留的异网路径、边界和禁区。REPLAN 只表示本轮没有找到短路径。看 firstObstacle 并按失败组换朝向、移动邻件、扩大搜索范围，必要时换芯片方向。不要把所有短路径的独立点串直接写入 PCB。
- 保存三个不同候选的阻断、去回距离和关键路径证据。几何失败或未解决的穿越风险不得用于正式布局。若没有足够候选，说明约束和尝试。检查 manual 项，不确定电气条件只能做用户允许的几何探索。

## 联合预演与验收

- 在隔离候选回读后重建供电预演和同一快照的联合计划，使用[布线格式](routing.md)。过孔与所属走线一起提交。每条 route 建议写 from、to 对应真实焊盘键，例如 `"from":"L1.2"`。同层分支可省分支端键，须实际落在已有或同期同网中心线上。脚本筛查中心偏差上限 0.005 mm，禁止用边缘碰触自证。过孔须有两层同网线，不能用板外孔、悬空孔或孤岛通过。铺铜、异形焊盘、泪滴及特殊孔另作实铜验证。
- 自动识别 Buck 或指定了 criticalLinks 时，layout 必须传 --joint 和 --via-gap。联合计划应包含规定端点的连通树，避免重复公共段。供电 --flow-proof 不能替代联合计划。示例使用本轮实际净距变量。
```powershell
node scripts/audit.cjs placed.json --stage layout --intent input/intent.json --flow-proof preview.json --joint joint.json --pad-gap $padGap --via-gap $viaGap
if ($LASTEXITCODE -ne 0) { throw '查看 joint.missing、invalid、conflicts 和 gate.blockers' }
```
- 未授权的实际走线始终停在离线文件。布局使用[现有 I/L 分数](selfcheck/README.md)，不得用候选成本代替阶段评分。D-17 要求联合预演、返回路径和未覆盖对象的证据。按评分表核实适用性，报告 NA 编号、依据与分值。已证分小于或等于（阶段总分 − NA 分）× 90%、仍有阻断或未完成审查时禁止转正式布线。未写板须明示 K-04、K-05 为 NA，不能以离线结果交接实板布线。布局改变后重跑，不能沿用旧证明。
- 失败时先单网测试，再测试组合。只从 split 输出 attempts 的 isolated、combined 和 recheck 记录归因。既有同网线先判断复用或独立替换，不能把重复线当作异网冲突。检查未通过的独立网络不能报告成同批拖累。

## 写前交接

每次准备提交候选布局或正式走线先执行 [guard.cjs](../scripts/guard.cjs)。同一 PowerShell 进程中检查退出状态，失败即退出，禁止在失败命令后串联写入。此工具不连接客户端，不改变用户的授权范围。已明确限定的只读诊断、历史回放无需写入申请。

request.json 公共字段为 phase、input 目录、pin 文件、snapshot 文件、pcb UUID、plan 文件、script 文件、scriptSHA256、planSHA256、contractSHA256、scope 与 manualReview。脚本和计划摘要取复核过的精确文件字节，复核方须核对脚本写入对象和计划一致。所有路径以工作目录解析。scope 写明授权边界，manualReview 写明手工检查依据与结论，不得填占位符。

- placement 增加 search 文件路径。重新计算位置、完整位号及短路径，阻断未解项。只允许提交已核实的候选布局。
- preflight 增加 placed 初始布局快照、layoutReview 的 L 评分输入文件、联合计划 joint、布局预演 placedFlow、本轮有供电时的 flow，以及 options 字符串数组，例如 `["--via-gap","0.25","--pad-gap","0.5"]`。无供电分支时省略两个预演字段。沿用相同的器件几何、基准与范围。重新执行布局审查、评分、正式批预检。

```powershell
$proof = node scripts/guard.cjs gate request.json $pinSHA256
if ($LASTEXITCODE -ne 0) { throw '拒绝交接，不得执行写入' }
$handoff = $proof | ConvertFrom-Json
if ($handoff.status -ne 'OFFLINE_CHECKED') { throw '交接状态错误' }
```

仅在明确授权且交接成功后，按[CLI 流程](cli.md)核对目标和变更对象，再次比对待执行文件哈希并仅执行同一脚本。静态检查无法阻止操作者直接调用客户端。回读实际铜形、原生 DRC 和剩余飞线，保存重开后比较。任何阶段禁止调用嘉立创自动布线。

## 芯片末段与地平面预留（布局及离线预演）

- D-01、D-17、E-13 同时验收主干和末段。用户允许按引脚尺寸出线时，在新冻结版本 limits.json 的 pinEntries 中按位号.脚号登记 net、width、maxMM 和依据。仅允许矩形芯片焊盘长轴向外的单一直段，宽度匹配实测焊盘短边（取整误差 ≤ 0.001 mm），不低于最小线宽。最大长度从焊盘中心量起，另一端须同层接回全宽。保留 widthByNet、净距与其他限制。预演按变宽点拆分 routes，flow-proof 的 paths[].widths 逐段对应，缺省用全局 width。实测全宽端帽、相邻信号、转角及回流空间。几何通过不代表载流、热或制造验证。
- 布局可省略 GND 走线。无叠层输入时默认存在完整连续地平面，明确标为假设。有实际资料时按实际条件核对，地平面分割或缺失时不得套用。limits.json 的 groundPlane 记录 net 为 GND、assumed、outer、drill、maxAccessMM。联合计划 groundReservations 每项记录 pad、xy、outer、drill、accessWidth（mm）。逐个地焊盘留出就近盘外孔和接入空间，核查孔孔、孔盘、异网铜、板边及禁区。保留 RETURN 关系和热焊盘要求。仅联合布局预演可据此判定地端已留位，禁止把预留当真实连通、实体过孔、散热验证或写板计划。布线及生产仍须核实完整回流和原生 DRC。
- 特定项目由用户授权直接计通过的项目须单独注明范围和未验证内容，不能扩展到其他任务或覆盖其他硬阻断。
