---
name: new-layout-skill
description: 嘉立创 EDA 专业版 PCB 单模块独立设计、整板集成、布局布线、功率覆铜与返修。用于核对原理图、划分功能模块、试通关键回路、逐网排障、检查真实连通和交付。仅执行用户指定的阶段。
---

# 从原理图到可核验的 PCB

理解原理图 → 划分模块 → 独立设计并验收每个模块 → 放入主板并连接。第一轮先独立做出一个合格模块。未要求时不复用历史布局、不推进主板集成。只读检查不写板，布局任务止于预演。原理图、固定件、工艺和范围由用户授权决定。只允许一个执行者写入。

## 操作边界

**禁止调用嘉立创 EDA 的自动布线功能。** 禁止通过菜单、快捷键、CLI、API、插件、脚本、宏或委托其他执行者间接调用，包括 `eda.pcb_Document.startAutoRouting`、整板或局部自动布线、试启动、测试后撤销及采用自动布线结果。遇阻时重新规划走廊、换层或在授权范围内调整布局。不得把自动布线作为兜底。若发现既有作业在运行，暂停写入并报告，不操作该作业。

所有交给客户端的脚本先落盘，执行 `node scripts/check-invoke.cjs 待执行文件.js` 并复核显式调用。禁止跳过检查改用内联或动态命令。非零退出不得执行。仅用已核准的明确坐标和图元接口写线、孔。检查脚本只做静态筛查，不会锁住客户端。

**开始规划布线前必须读 [逐网布线与预检](references/routing.md)。** 依次运行 layout、preflight、routing。先排除器件干涉，后生成少折点路径。原始栅格轨迹禁止直接写板。预检失败只能在本地修改候选，不得提交、保存或转入下一阶段。

先确认工程、板、关联原理图、操作阶段、固定对象与允许修改的范围。只读审查不写板，布局不自动进入布线，布线不自动改原理图。已批准的局部返修直接推进。若新发现的问题需要越权改原理图、结构或制造条件，记录影响和可选方案，继续能独立处理的部分。

## 本轮入口

**降压模块先测封装出口。** 在冻结前运行 [buck-start.cjs](scripts/buck-start.cjs)，按 [Buck 专项规则](references/buck.md)处理 blocked 和 moves。碰到与外围无关的宽度冲突，停止无效搜索，保留原约束。只把已核实的样本方向作为局部备选，独立设计不读取旧板坐标。

**新设计必读[执行步骤与写前交接](references/verified-design.md)。** 先跑 [schematic-check.cjs](scripts/schematic-check.cjs) 对比物料单位、真实端口和引脚群。降压模块另读 [Buck 专项规则](references/buck.md)。首次冻结在输入目录外独立存证，禁止删锁、擅改阈值或删除难布关系。每次写入候选布局或走线前须通过 [guard.cjs](scripts/guard.cjs) 的 gate，遇到非零立即停止该写入。只读诊断和离线实验不需要交接。

**从焊盘生成候选。** 核心芯片内按回路细分，使用 [placement-search.cjs](scripts/placement-search.cjs) 比较多套摆法。布局审查对 Buck 或已声明 criticalLinks 的模块增加 --joint 和 --via-gap。单条电源通过不能作为布局放行依据。失败依次调整折点、外围朝向和组合位置。按[适用条件](references/selfcheck/README.md)核实 NA 并逐项列明。D-05、D-06、G-03 先查提示词和手册，均无依据时询问用户。正式布线前 L 阶段须证据完整、无阻断且已证分严格大于（阶段总分 − NA 分）× 90%。读回报告中的 unresolved、manual 和孤立单网失败必须按实记录。

1. 首先按工作区 AGENTS.md 和 01_PCBLayout.md 确定任务范围。通过[官方 CLI 流程](references/cli.md)核对会话、工程、板与关联原理图。先执行 [check-invoke.cjs](scripts/check-invoke.cjs)。合并只读采集，本地迭代，写前核对，写后回读。只读诊断可直接运行 `node scripts/audit.cjs snapshot.json`，不能用于放行。
2. **设计任务先读[设计与失败恢复方法](references/field-guide.md)**。新设计按[单模块流程](references/module-first.md)和[功能表](references/functional.md)独立导出原理图网表，核对器件手册、端口、回流与实际焊盘。严禁从 PCB 反推网表自证。冻结 netlist.json、modules.json、intent.json、limits.json，运行 [freeze.cjs](scripts/freeze.cjs) 后将首次锁文件哈希单独留档。所有设计阶段沿用冻结目录的 intent.json。更换授权范围或版本后重新留档。
3. **先试最难的引脚组，再排完整模块。** 按[工程细则](references/design-details.md)和[布局预排](references/placement.md)比较朝向、同组出线、供电和地返回。先核首尾与中间通道，量直段与斜段。执行 [placement.cjs](scripts/placement.cjs) 后才可写候选布局。用实际焊盘中心完成支路预演，审查 layout 阶段。几何、功能、实际走廊和必需人工检查都通过后才开始布线。
4. **逐网预检，遇阻继续。** 先读[逐网布线](references/routing.md)。检查真实铜宽、孔、层、净距和回流。禁止过孔落盘、无关走线穿过同排紧邻焊盘、晶振区跨线、无孔换层、抖动和异常折角。测试点按要求位于主干，功率铜依用户要求功能 80%、轮廓 20%，硬约束优先。每批写入前运行 audit.cjs --stage preflight。失败时按 [split-batch.cjs](scripts/split-batch.cjs) 单独定位、合并再测，先试换出口和调整外围。未通过的批次不得写板。不能因一处失败停掉可独立推进的任务。
5. **逐网交付。** 读[阶段检查](references/gates.md)与[评分说明](references/selfcheck/README.md)，使用[检查表](references/selfcheck/CHECKLIST.md)。按实际授权运行 I/L/R/O 对应评分。保存重开后执行 [compare.cjs](scripts/compare.cjs) 和 audit.cjs --stage routing，检查原生 DRC、飞线及每网 progress、真实回流与重铺结果。工具退出 0 仍须检查人工项。不得以画过线、无飞线或总分代替全部验收。保留失败量值、差值、动作和复测证据。对用户简报已验证范围和待解决项。

仅在需要历史对照时查阅[实板复盘](references/mainboard.md)。历史参数不能直接成为新板规则。

## 芯片末段与地平面预留（布局及离线预演）

- D-01、D-17、E-13 同时验收主干和末段。用户允许按引脚尺寸出线时，在新冻结版本 limits.json 的 pinEntries 中按位号.脚号登记 net、width、maxMM 和依据。仅允许矩形芯片焊盘长轴向外的单一直段，宽度匹配实测焊盘短边（取整误差 ≤ 0.001 mm），不低于最小线宽。最大长度从焊盘中心量起，另一端须同层接回全宽。保留 widthByNet、净距与其他限制。预演按变宽点拆分 routes，flow-proof 的 paths[].widths 逐段对应，缺省用全局 width。实测全宽端帽、相邻信号、转角及回流空间。几何通过不代表载流、热或制造验证。
- 布局可省略 GND 走线。无叠层输入时默认存在完整连续地平面，明确标为假设。有实际资料时按实际条件核对，地平面分割或缺失时不得套用。limits.json 的 groundPlane 记录 net 为 GND、assumed、outer、drill、maxAccessMM。联合计划 groundReservations 每项记录 pad、xy、outer、drill、accessWidth（mm）。逐个地焊盘留出就近盘外孔和接入空间，核查孔孔、孔盘、异网铜、板边及禁区。保留 RETURN 关系和热焊盘要求。仅联合布局预演可据此判定地端已留位，禁止把预留当真实连通、实体过孔、散热验证或写板计划。布线及生产仍须核实完整回流和原生 DRC。
- 特定项目由用户授权直接计通过的项目须单独注明范围和未验证内容，不能扩展到其他任务或覆盖其他硬阻断。
