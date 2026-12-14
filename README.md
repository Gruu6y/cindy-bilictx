# billion-context

面向 [Cindy](https://github.com/makecindy/cindy) 伙伴主对话和单独启用的任务的原生 [`billion-context`](https://github.com/ranxianglei/billion-context)（Bili）上下文压缩插件。

billion-context 直接复用上游 `billion-context` 原生 `compress` 流程与本地配置，由当前对话模型自主生成摘要并折叠较早上下文。授权通过 Cindy 的「主对话插件」或「任务插件」完成。完整聊天原文保留，无需额外的摘要模型，模型凭据也不会交给插件。

## 核心特性

- **原生 Bili 压缩流程**：直接复用锁定的上游 `billion-context` 引擎与原生 `compress` 工具机制，不引入额外的摘要模型调用或第二套模型配置。
- **按伙伴或任务授权**：主对话和委派任务分开授权，普通任务可在各自的「任务插件」中单独启用。
- **主对话上下文状态**：本机桌面伙伴主对话的输入框下显示上下文用量估算、Bili 窗口上限、累计压缩量、本轮 Bili 处理耗时和模型上报的 token 用量。
- **完整保留原文**：压缩仅作用于发往模型的上下文视图，Cindy 聊天记录与 Bili 本地状态均完整保留原文。
- **安全隔离与自动降级**：本地状态按账号、伙伴、会话、协议与历史一致性隔离；取消授权、历史修订、超时、内容过大或异常时均自动原样放行。
- **独立组件与版本回退**：内置经校验的 Bili 引擎组件，支持校验完整性、故障自动回退，并可在插件设置页检查上游更新及管理本地保留版本。

## 支持范围

| 通道 / 场景 | 当前状态 | 说明 |
| --- | --- | --- |
| Pi | 已支持原生压缩 | 支持 Anthropic Messages、OpenAI Chat、完整历史 Responses 和 Gemini API |
| Claude Code / Codex | 请求可用时支持原生压缩 | Claude Code 可通过 `ToolSearch` 加载 Cindy 工具，Codex 可通过 `exec` 调用。支持 Anthropic Messages 和完整历史 Responses。压缩在宿主提供完整历史时生效。增量请求原样放行，待提交的摘要等下一次完整历史请求。 |
| 经 Cindy 宿主管理模型路由的 ACP | 需 Cindy 和引擎支持 | 支持带 Cindy 工具网关的 Anthropic Messages、OpenAI Chat、完整历史 Responses 和 Gemini API。Grok 通过原生 MCP 工具目录使用网关。 |
| Kiro CLI 3.9.0 | 尚无可用接口 | Kiro 自行生成并应用摘要，公开 ACP 与压缩钩子未提供替换历史或应用外部摘要的接口。 |
| 缺少模型请求钩子的连接 | 原样放行 | 连接只有在向插件提供请求正文时才能压缩 |
| 普通任务、伙伴委派任务 | 独立授权 | 普通任务在「任务插件」中逐项启用。伙伴可在「委派任务插件」中授权其委派任务。 |

> 当前仅绑定原生 `compress` 工具，未接入 `decompress`、`search_context` 与 `acp_status`。详细插件说明见 [plugin/README.zh-CN.md](plugin/README.zh-CN.md) 与 [plugin/README.md](plugin/README.md)。

### 上下文用量与压缩能力

0.3.5 起，伙伴主对话中的状态栏、小窗和 `status` 共用一套读数。优先采用 Bili 窗口快照，缺少快照时读取 Cindy 的 `context_tokens`，再尝试完整请求输入估算或单次请求估算。内置引擎和外置 ACP 均可使用宿主读数，包括自行管理模型的 Antigravity。引擎必须向 Cindy 上报有效数据。没有可信窗口上限时仅显示 Token 数。回合累计与最大请求输入量不能替代当前上下文用量。

新增的 `control` 权限组包含任务修改能力。本插件仅对当前伙伴主聊调用 `get_session_runtime` 和 `get_session_context_window`，不修改任务。压缩仍须单独授权并收到可改写的模型请求。

### 从另一台电脑查看伙伴

以 Mac mini 执行、MacBook Pro 通过 Device Link 查看同一伙伴为例，压缩取决于执行端的安装、授权和模型请求钩子。Cindy 0.1.174 和 0.1.177 在远程会话中不挂载插件状态栏，查看端看不到这两个入口。请在执行端查看 Bili 窗口和用量。也可让伙伴调用 billion-context 的 `status`，查看 `currentContext` 中当前对话的窗口估算。完整 Responses 请求原样放行时，插件可用本次输入估算占用，不累加多次请求。

### 如何理解统计

从适配器 7 起，净节省按压缩后的单次回执累计。每次只计算原生账本确认仍被折叠的部分，扣除缓存重建和一次性摘要消耗。回本金额沿用 Bili 的美元公式，计入原文的缓存抵扣，按每次回执匹配 Cindy 的模型参考价和输入分档。报价不全时只显示 Token 结算。历史无回执的请求不会补算。

- `status` 和「累计运行记录」从 0.3.3 起保存本机当前账号、同一插件实例的请求计数、压缩阶段、模型上报用量、最近 128 个会话和 100 条运行日志。原位更新和后台重启自动继承，刷新不重复计数。旧版未落盘的日志无法追溯。更新后需重新取得压缩授权视图，旧的待提交摘要不会恢复。只有宿主投递的请求才可见。增量请求计入请求数并原样放行，预热单独计数。
- `received` 表示引擎已解析，`transforms` 表示插件提交了变换视图。`lastReason` 说明最近处理阶段或旁路原因。`stages` 分别计数增量、预热、有候选范围的请求、注入提示、模型提交摘要与原生应用。`ranges` 和 `blocks` 描述最近一次已解析的结果。旧组件没有上报提示时，设置页显示「—」。
- 「Cindy · 伙伴主对话用量」汇总本机已有 Bili 记录的伙伴主对话，包含接入前的完整可读历史。设置页打开或刷新总览时按回复去重，输入含未缓存输入、缓存读取和写入，命中率按已知输入加权。费用只合计 Cindy 保存的美元金额，标出有费用的轮数。历史正文不用于用量计算，统计读取不会把正文发送到工作进程。
- 从适配器 6 起，插件只把能与新请求核对的单次用量写入 Bili 原生账本。旧版组件可继续查看 Cindy 汇总，启用内置组件后开始接收新回执。多次请求的合计、缺少请求次数、无法匹配或过期的历史记录均不会回填到原生账本。这两组数据有重叠，请勿相加。
- 「Bili · 压缩效果」来自当前账号、设备、插件实例和引擎状态目录的已保存会话，重启后可恢复。历史被修订时，同一聊天可生成新的 Bili 会话。没有逐请求回执时，命中率、净节省和回本可能无法计算。模型没有提交可用摘要时，即使收到压缩提示，折叠数也可以是 0。

## 环境要求

- **运行环境**：Cindy `0.1.165` 及以上。ACP 宿主管理模型路由和伙伴委派独立授权需要包含 [#16583](https://github.com/makecindy/cindy/pull/16583) 的 [Cindy `0.1.172` 正式发布版](https://github.com/makecindy/cindy/releases/tag/v0.1.172) 或更新版本。
- **本地开发与构建**：Node.js `22.13+`、npm、Git（不依赖 Cindy 宿主源码）

## 安装与使用

1. **安装插件**：在 Cindy 中导入构建好的 `.cindy` 安装包并启用 **billion-context**。
2. **选择生效范围**：在伙伴的 **主对话插件** 和 **委派任务插件** 中分别授权 **billion-context**。普通任务可在任务菜单的 **任务插件** 中单独启用。
3. **调整压缩配置（可选）**：在 `~/.config/billion-candy/compress.jsonc` 中直接填写压缩选项，设置了 `XDG_CONFIG_HOME` 时以该目录为准。例如 `{"nudgeGrowthTokens": 12000, "preserveRecentMessages": 8}`。
   - 未创建文件时使用上游默认值。修改后在后台进程重启时生效。无效配置会使 Bili 跳过处理，Cindy 照常发送请求。
   - 如需沿用原有设置，请手动复制需要的阈值、保留轮数等选项。文件只接受支持的压缩字段，不接受外层 `compress`、`providers`、凭据或 `externalSummary`。插件不会打开独立 Bili 的 `billion-context.json`。
4. **管理组件版本**：在 Cindy 插件设置页点击「检查更新」。本插件包已包含最新稳定版时，可点击「更新到 v…」切换引擎。上游有更新的版本时，先更新 Cindy 插件包。旧引擎可在「本地版本管理」中恢复。

> 如本机另行安装了独立 Bili CLI，`bili update` 仅作用于独立 CLI，不会替换本插件内置的 Bili 组件；使用本插件无需单独安装 Bili CLI。

## 本地开发

### 快速开始

```sh
git clone --recurse-submodules https://github.com/RuisongZhou/cindy-bilictx.git
cd cindy-bilictx
npm ci --ignore-scripts
npm run build
npm test
```

如果已克隆仓库但尚未拉取子模块：

```sh
git submodule update --init
```

组件切换与回退测试使用固定的官方上游标签 `v0.1.216` 与 `v0.1.218`。若本地子模块缺少这两个历史标签，先执行：

```sh
git -C upstream/billion-context fetch --no-tags origin tag v0.1.216 tag v0.1.218
```

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run build` | 校验 `upstream.lock.json` 与子模块提交，构建 `plugin/node/` 与内置 Bili 组件 |
| `npm test` | 执行构建并运行 `test/` 下的全部测试 |
| `npm run component:build` | 从干净且处于发行标签的上游源码构建独立的 Bili 组件目录并输出清单 SHA-256 |
| `npm run upstream:check` | 检查上游 `billion-context` 最新稳定版本（只读，不改动文件） |
| `npm run upstream:update` | 验证并更新上游锁定版本；若构建或测试失败则自动回滚 |

测试仅使用合成数据并在系统临时目录创建自清理夹具，不产生持久日志或测试数据库。构建产物默认由 `.gitignore` 忽略。版本分支在 `dist/` 中保留经过验证的 `.cindy` 安装包，向 `main` 同步时只同步源码提交。

## 项目结构

```text
cindy-bilictx/
├── plugin/                  # Cindy 插件源码（清单、电子脑、设置页、多语言与说明）
│   ├── ghost.json           # 插件身份卡与能力声明（schemaVersion 3）
│   ├── main.js              # 插件逻辑入口（Hook 调度、MCP 工具桥接与维护通道）
│   ├── settings.{html,css,js} # 插件设置页（引擎状态、更新检查与本地版本管理）
│   ├── locales/             # 清单与工具文案本地化（en / zh-CN）
│   └── README*.md           # 插件详情页中英文介绍
├── src/native/              # 原生上游引擎适配、独立组件管理与私有 stdio worker
├── scripts/                 # 构建脚本、独立组件打包与上游更新器
├── test/                    # 原生折叠、隔离边界、版本切换、恢复与更新集成测试
├── upstream/billion-context/# 唯一上游源码子模块
├── upstream.lock.json       # 上游版本与精确 commit 锁定文件
└── .github/workflows/       # 每日自动检查上游发行版并发起 PR 的工作流
```

## 上游跟踪与独立组件机制

### 上游版本更新

- 上游源码由 Git 子模块与 `upstream.lock.json` 精确锁定，仅跟踪官方稳定发行版（拒绝 draft 与预发布版本）。
- `npm run upstream:update` 会先拉取目标发行标签并执行完整构建与测试；验证失败自动恢复原版本，验证通过后更新子模块指针、`upstream.lock.json` 与 `plugin/ghost.json` 版本号，并暂存改动但不自动提交或推送。
- 仓库配置了 `.github/workflows/upstream-check.yml`，每日定时检查上游新版本，验证通过后自动发起 Pull Request 供人工评审。

### 独立组件适配层

每个插件包内置一个经验证的 Bili 组件，用于首次初始化与故障恢复；插件自身更新时会保留用户当前本地使用的组件版本及其状态。

独立构建组件包（供测试或离线验证）：

```sh
npm run component:build
# 或指定处于精确发行标签的上游源码目录与输出路径：
npm run component:build -- --upstream /path/to/billion-context --out /path/to/component
```

组件切换与容错约定：

- **预检与隔离激活**：激活前校验稳定版本、官方来源字段、Node 最低版本、接口与状态格式以及清单与全量文件 SHA-256，并在隔离 Worker 中运行真实原生 `compress` 合成探针；通过后刷新旧引擎、复制检查点到新代际，新 Worker 就绪后原子提交切换。
- **自动与手动回退**：启动或运行失败、切换中断或选择文件损坏时自动回退至上一可用组件或随包内置组件，出错当轮原样放行原请求；手动回退与清理旧组件时，当前运行版本受保护，且删除组件仅移除组件包与恢复入口，不删除历史状态目录。
- **权限边界**：组件管理接口仅在 `runtime/open` 后供插件内部使用。设置页按版本号请求启用随包验证的引擎，并支持查询、恢复与清理本地版本。

## 数据与安全边界

- **本地数据目录**：`~/.local/share/billion-candy/`，折叠状态按账号、主对话或任务会话、协议与历史指纹隔离。账号间不共享组件选择、状态或回滚目录。
- **配置隔离**：插件只从独立的 `compress.jsonc` 读取压缩设置。Bili 引擎使用插件在私有状态目录内生成的配置，供应商表为空，模型凭据由 Cindy 管理。
- **失败即放行**：任一环节超时、撤权、校验失败或组件不可用时均原样返回请求，确保对话不中断。

## 上游与许可

本插件基于开源项目 [`ranxianglei/billion-context`](https://github.com/ranxianglei/billion-context) 构建，未修改上游源码逻辑。执行 `npm run build` 或 `npm run component:build` 时会自动将上游 `billion-context` 与 `acp-kernel` 的许可证文件打包至组件目录的 `licenses/` 中。
