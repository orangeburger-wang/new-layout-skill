# new-layout-skill

用于嘉立创 EDA 专业版的 Codex Skill。可按授权阶段完成原理图核对、模块划分、布局候选比较、关键网络联合预演、逐网布线和写后复核。**初次使用建议先做只读检查。** 安装文件和运行离线自测都不会修改 PCB。

## 准备环境

| 用途 | 需要准备 |
| --- | --- |
| 在对话中调用 | 支持本地 Skills 的 Codex，参见 [Codex Skills 文档](https://developers.openai.com/codex/skills/) |
| 离线检查、评分 | [Node.js](https://nodejs.org/) 18 或以上，建议使用受支持的 LTS 版本。无需运行 `npm install` |
| 连接实际工程 | [嘉立创 EDA 专业版](https://prodocs.lceda.cn/cn/api/guide/cli.html) 桌面客户端及配套 CLI。打开目标工程，确认可访问对应文档 |
| 下方命令 | Windows PowerShell 7。使用 ZIP 安装无需 Git，使用克隆方式需要 Git 和私有仓库读取权限 |

Skill 本身无需填写 API 密钥。Codex、GitHub 和 EDA 分别使用各自的登录方式。不要把凭据写进脚本、提示词、仓库地址或工程快照。

## 安装

两种方式任选其一。以下命令使用 Codex 的用户级目录 `~/.agents/skills`。如果已有同名 Skill，例如安装在 `~/.codex/skills`，请沿用已有位置，避免同时加载两份。仅供单个项目使用时，可把目标父目录改为项目根目录下的 `.agents/skills`。

### 方式一 · 安装发布包

1. 使用有权限的账号打开本仓库，在 **Releases** 里下载附件 **new-layout-skill.zip**。
2. 在 ZIP 所在目录打开 PowerShell 7，运行以下命令。安装包已经包含一层 `new-layout-skill` 文件夹。

```powershell
$root = Join-Path $HOME '.agents/skills'
$skill = Join-Path $root 'new-layout-skill'
if (Test-Path -LiteralPath $skill) { throw '已存在同名目录，请先备份并移出技能目录' }
New-Item -ItemType Directory -Force -Path $root | Out-Null
Expand-Archive -LiteralPath './new-layout-skill.zip' -DestinationPath $root
Test-Path -LiteralPath (Join-Path $skill 'SKILL.md')
```

最后应显示 `True`。若使用 GitHub 的 **Code → Download ZIP** 或 **Source code**，请手动解压，将直接包含 `SKILL.md` 的目录重命名为 `new-layout-skill`，放到上述父目录。避免多套一层版本目录。

### 方式二 · 克隆私有仓库

先用有读取权限的 GitHub 账号配置 Git 身份验证。在仓库的 **Code → HTTPS** 复制克隆地址，运行以下命令并按提示粘贴地址。

```powershell
$root = Join-Path $HOME '.agents/skills'
$skill = Join-Path $root 'new-layout-skill'
if (Test-Path -LiteralPath $skill) { throw '已存在同名目录，请按更新流程操作' }
New-Item -ItemType Directory -Force -Path $root | Out-Null
$url = Read-Host '粘贴本私有仓库的 HTTPS 克隆地址'
git clone -- $url $skill
if ($LASTEXITCODE -ne 0) { throw '克隆失败，请检查地址和账号权限' }
```

## 验证安装

在同一 PowerShell 窗口执行。若重新打开了窗口，先将 `$skill` 设为安装目录的绝对路径。

```powershell
Set-Location -LiteralPath $skill
node --version
node ./references/selfcheck/test-policy.cjs
node ./scripts/check-invoke.cjs ./scripts/snapshot.js ./scripts/schematic-netlist.js
```

- 评分规则自测应输出 `PASS`。
- 静态检查应显示 `REVIEW_REQUIRED`，两个文件的 `reasons` 均为空数组且退出码为 0。执行前仍须检查脚本中的实际调用。若检查报错，停止执行对应脚本。
- 在 Codex 新会话中输入 `$new-layout-skill` 查看是否可选。未出现时检查文件层级、同名副本和启用状态，再重启 Codex。

### 连接 EDA

仅离线自测可跳过本节。打开客户端和目标工程后，按[官方 CLI 指南](https://prodocs.lceda.cn/cn/api/guide/cli.html)检查命令与会话。

```powershell
lceda-pro --help | Out-String
lceda-pro doctor | Out-String
lceda-pro session list | Out-String
lceda-pro invoke --help | Out-String
```

命令找不到时检查客户端版本与 PATH，重开终端。没有目标会话时先检查工程是否已打开。多个会话时按工程、板和原理图共同确认目标。不要直接用 Node 运行 `snapshot.js` 或 `schematic-netlist.js`，它们需要 EDA 执行环境，详见 [CLI 采集说明](references/cli.md)。

## 第一次使用

在工程工作区启动 Codex。工作区的 `AGENTS.md`、`01_PCBLayout.md` 和具体工程资料由项目方提供，安装包不包含这些文件。若缺少项目规范，在任务中写明可修改的对象、固定件、工艺、约束和停止条件。把下列占位符替换为实际名称。

```text
请用 $new-layout-skill 只读检查工程 <工程名> 的 <板名> 和 <原理图/页名>。
先核对会话与关联关系，列出功能分组、关键回路、约束缺口与风险。
本次禁止新建、修改或保存任何设计文档，禁止自动布线。
```

需要比较布局时，可单独指定下一阶段。

```text
请用 $new-layout-skill 为 <工程名>/<板名> 的 <芯片型号> 模块设计三套离线布局。
以本次原理图、真实封装和官方手册为准，遵守所附板框、线宽与净距约束。
比较引脚出口、关键网络联合通道和回流。输出对比图、坐标、评分与未解决项。
只做离线预演，不写板、不打孔、不铺铜，不修改原理图。
```

## 验收与边界

- 仅执行授权阶段。禁止使用嘉立创自动布线功能。写入候选前须通过对应的审查和 `guard.cjs`，失败时保留离线结果。
- 评分 v3 按阶段计算，已证分须**严格大于（阶段总分 − NA 分）× 90%**。逐项记录 NA 依据，分数无法抵消硬性阻断。未写板时单列未执行的写后检查。
- 局部收窄需明确授权并记录引脚与范围。离线预留接地孔位仅表示有空间，实际连通、叠层、载流和制造条件仍需核验。
- 把工程快照、冻结输入、审查报告和生产文件保存在独立的项目目录。发布或更新 Skill 时不应一并提交。

| 需要了解 | 入口 |
| --- | --- |
| 操作范围与阶段 | [SKILL.md](SKILL.md) · [设计与写前交接](references/verified-design.md) |
| 模块布局 | [单模块流程](references/module-first.md) · [Buck 专项](references/buck.md) · [布局预排](references/placement.md) |
| 逐网预检与复核 | [布线说明](references/routing.md) · [阶段检查](references/gates.md) |
| 评分与证据 | [评分说明](references/selfcheck/README.md) · [逐项检查表](references/selfcheck/CHECKLIST.md) |

## 更新与卸载

克隆安装可先运行 `git -C $skill status --short` 确认没有本地改动，再运行 `git -C $skill pull --ff-only`。ZIP 安装请将旧目录完整移到扫描路径之外保留备份，再解压新版，重新运行自测。卸载时将该 Skill 目录移出扫描路径，重启 Codex 即可。保留项目证据目录。

