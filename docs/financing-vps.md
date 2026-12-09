# 每日融资监测云端主运行

2026-10-12：GitHub Actions 负责采集、核验和生产；VPS 负责每日派发、受限 Hermes 审核、CI 接续、合并及发布。本机版本保留为可恢复备用，正常日运行不依赖电脑开机。此文补充 [统一监测规则](unified-daily-monitoring.md)，不恢复任何已暂停的社群、Builders 或旧周度生产任务。

## 当前调度

- 本机现有 Codex 自动化 `automation` 每天北京时间 10:30 检查云端、修复已授权故障、审批发布并整理工作区；旧 `ai` 任务已删除。原 runner、SSH 入口和本机知识库保留；本机定时检查需要应用运行，VPS 的 Vault 更新不会自动写入关机电脑。
- VPS `guanlan-financing.timer` 在北京时间 08:10 主启动、10:30 幂等兜底，`Persistent=true`。同一服务通过 `--watch=true` 每两分钟跟进本日 GitHub、审核、CI、Pages 和发布状态，最长四小时；不增加发现或待核验队列批次。
- `/etc/guanlan-financing/runtime.env` 配置 `GUANLAN_VPS_MODE=active`。`standby` 可用于回退，仅调用融资派发器的 `--dry-run=true`，保存观察回执。
- `active` 模式复用同一 GitHub 融资生产工作流及恢复检查点，Hermes 审核开放的融资 PR，检查精确提交与 CI 后合并，再等 Pages 和 VPS 发布。模型 API ID 固定 `deepseek-flash`（DeepSeek V4.1 Flash）。每日期最多三次不同提交/基线的模型审核；同一提交/基线的临时审核失败保留独立尝试目录，并在本次运行内有界重试。
- `funding-health-dispatch.yml` 每日 08:10 云端主触发与 10:30 幂等兜底保留；两端先查同日接受结果、开放 PR 和在途运行，复用同一工作流。每天只做一次正式发现。VPS 同一服务在等待状态持续跟进，已完成、事实 hold、CI 失败或确定性质量错误立即停止；超时写 needs_attention，不能留下假运行状态。
- Hermes 的 `financing-gate-watch.sh` 使用仓内 `agent-workflow/financing/vps/gate-watch.sh`，仅唤醒正式 `guanlan-financing.service`。服务运行中直接退出；禁止另按 PR 标题批准 CI 或合并。原文审核、精确 head/base、两平台 CI 与发布回读仍由正式控制器负责。

## 故障接续

2026-11-15：公开融资增量为零仍须审核当天原始事实变化。审核包独立列出 canonical 新增/变更、未准入研究的真实处分及可用原文；研究回执沿用的 `auto_published` 仅表示研究生成完成，不代表已进入 `catalog.cards/event_cards`。`catalog.review.pending` 的分类疑义是正确隔离，不能当作分类绕过，也不能为了通过审核批准该候选。原文仍须逐项阅读；影响公开结果或历史的真实缺陷继续阻断。36氪标题末尾带分隔符的站点署名只在解析标题时去除，保留原始标题、正文与接受输入，不能作为事件宾语或融资金额。

2026-11-24：出版审核仍为 pending hold 的候选及包含该事件的聚合候选，不得向同一规范公司的历史轮次传播中国区归类。原研究和暂缓回执保留；其余已核验候选仍按原有规范身份规则继承地区。发布保全检查继续核对全部历史事件的公司、金额、分类及地区，发现改变先核验，不直接沿用新值。

2026-11-14：已接受快讯与完整原文的融资轮次冲突时，保留快讯及原始 intake，责任人可在 `data-center-v4/source-fact-reviews.json` 记录仅作线索的处分；必须绑定 source artifact、URL、正文 hash、原文短引及其 SHA256，并注明审核人与原因。绑定不符停止事实生成，不能用旧 pooled/eligibility 标记代替事实审核。完整原文需经现有私有归档、事实、研究与分类门禁；恢复只重建受影响阶段，不重新采集。此全局审核文件参与事实阶段依赖 hash；跨 main 恢复检查点时，当前 main 的同源处分优先，新增来源按身份合入。

主体卡合并同一来源ID的多个正文版本时，最新接受轮次的来源元数据优先，不能由旧缓存覆盖当前引文的正文版本；独立历史事件仍保留原来的来源记录。`card-review.json.source_snapshot_preference_from` 可声明新规则的接受研究起始日，以免一次代码升级重写尚未复核的旧主体来源；该日期不批准任何事实或实体。

同名产品跨轮次默认保留证据合并。当前产品描述改变且旧引文无法支持时，责任人可在 `card-review.json` 的 `product_evidence_reviews` 中绑定本轮事件、产品名、描述/客户/特性/引文的 assertion SHA256，明确 `current_product_evidence_only`；仅该产品采用本轮已核验引文，历史融资和原研究保持。缺少审核字段、事件或 assertion 不匹配均停止构建，不能凭标题去掉旧证据。

2026-11-13：基金募集识别按事件object、接受Claim object和同币种同金额原文中的募资目标绑定，支持不带first/debut的“$4 billion fund”；不能因正文提到投资基金而排除创业公司融资。第一人称PRNewswire融资公告仅在接受融资引文和完整同源正文唯一绑定、SOURCE发行方唯一且匹配唯一已关联公司时解析主体；发行方缺失、冲突、金额/引文错配或误指投资方均保持阻断。解析保留私有正文的发行方行边界，不修改原文或依赖标题批准实体合并。

2026-11-12：带描述前缀和显式引号的中文短公司名，只有同一接受原文子句同时支持公司和本轮金额时才可绑定；不放宽为任意短名称包含匹配。原文及Claim object都明确为首期/创投基金募集时，不进入企业融资卡，机构本身的股权融资不因此排除。Velocity AI累计融资和同名产品引文冲突保留责任审核hold；同轮在后续日批次覆盖的旧未发布PR，仅在新批次事实审核、CI和发布验证完成后关闭。

2026-10-22：已确认融资但轮次没有披露时，研究字段明确标为“轮次未披露”，仍须通过原文、公司、金额、投资方和分类门禁。不能为填必填字段猜测轮次。Hermes 输出仅允许规范化 JSON 字符串内的 Markdown 美元转义，原响应保留在私有 diagnostics，并记录规范化审计；其他非法 JSON、缺字段、证据不足或 hold 不自动修复为通过。部署 timer 时需备份并停用旧的 11:15 override，否则它会覆盖仓内的两个时刻；通过 systemctl cat/show 核对实际生效配置。

2026-10-15 起，研究阶段仅对 `research_sources_insufficient` / `research_independent_sources_insufficient` 且没有已有卡片的新融资生成 `FINANCING-RESEARCH-DEFERRAL-1` 回执。回执绑定事件、Claims、原文 URL/ID/hash，保存在研究 queue 的 deferral 字段；断言重算绑定，过期、无证据、已有卡片或其他错误仍失败。暂缓事件不进入公开目录，发布收尾把其原文注册进私有复核队列，下一次日运行复用原文补证；不得计作批准或关闭。人工 hold 仍由责任人维护。VPS 最终审核须核对暂缓绑定与队列保留，合格卡片可同批发布。

DeepSeek 网络超时及 408/429/5xx 有界重试，认证错误直接保留失败。模型辅助结果每完成一项即原子保存，标题翻译每通过一项即保存，恢复仅请求缺失任务；持续失败不降级为事实批准。生产阶段把当前模型/翻译失败明细写入当日 `facts-failure.json` 等 metadata 检查点，不上传原文日志。GitHub GET/list/view 查询对临时网络或限流错误重试并保留 HTTP 类型和次数，审批、合并与派发写操作不自动重放。

2026-10-20 交接核对：模型辅助已含单项重试与失败项两次恢复，不再重复添加外层重跑。标题翻译临时服务故障最多五次尝试，间隔 1/2/4/4 秒；认证与事实保真失败不纳入该服务重试。主体解析只在原文独立句明确绑定公司和同币种同金额时修复混排标题，并抑制损坏标题前缀再次生成实体；不修改原始标题或添加损坏标题翻译条目。机构补全保持只更新已物化详情，未物化档案延后，避免在 manifest 生成后新增孤儿文件；回归检查锁定目录与计数不变。

跨币种同轮去重必须同时满足同主体、明确轮次、同日及同投资方，并有绑定正文 SHA256 和引文 SHA256 的原文明确写出两种金额的括号对应关系。仅金额近似或汇率换算不能去重。保留两种披露、来源和旧卡链接，在目录审核字段记录合并依据。

私有原文仓库仍须同时通过匿名不可见、认证 Git 可访问和本地/远端 HEAD 一致检查。匿名 API 的 403、429、5xx 或网络错误会有限重试，再检查匿名仓库页面；只有明确的 404 才证明该匿名入口不可见，403 本身不能通过隐私检查。持续不可核验仍停止并保留诊断。

派发器读取 main 接受回执时，仅明确的 HTTP 404 表示回执尚不存在。限流、认证失败、超时和服务错误停止本次派发，不能被当作“尚未采集”而重跑发现。

控制器每次先检查同日开放 PR，再采用已有发布回执。`checks_pending` 可先执行一次受限原文审核，随后复用绑定 head/base 的审核，等待 CI 或处理其审批；没有通过审核和两平台 CI 不能合并。目录 hash 和审核 diff 采用流式处理，避免数据增长触及子进程 32 MiB 输出上限。发布锁忙返回 `awaiting_portal/publisher_busy`，下一次轮询接续；成功回执清除当前错误标记，历史错误文件仍保留。

AIHOT 全公开分页和精选同步对网络/正文超时、429、5xx 作最多四次有间隔重试，每次使用新超时信号；4xx、JSON/契约错误立即保留失败。成功页面不因后页瞬时失败重新请求，游标仍在页面验证完成后保存。持续故障保持采集未完成，不填零结果。

VPS 主运行优先当天，旧日期的发布等待不能阻塞新一天采集。每天最多三次生产派发，先记录尝试；优先 `resume_run_id` 复用有哈希的接受检查点。结果未知不盲目重派，已接受原文不能因下游失败重采。控制仓 `package-lock.json` 变化才安装依赖；失败诊断写到当天私有 `last-error.json`，状态摘要不输出凭据或原文。

`awaiting_approval` 先核对同仓、同日融资分支和数据路径，再由 Hermes 阅读原文审核。仅 approved 才核对固定 production-code-checks 工作流 ID、精确 head 及 pull_request 事件，发起对应运行的审批。审批后仍必须等待当前运行及 Linux/Windows 精确提交检查成功，不能将审批当作检查通过。代码/工作流 PR、fork、事实 hold 或未知审核均不自动批准或合并。

新审核回执把阻断问题放入 `issues`，非阻断观察放入 `observations`。JSON Schema 和接受门禁都要求 `approved` 的 `issues` 为空，五项事实检查全真，证据非空；缺证据或事实冲突不得改列观察以放行。既有无 `observations` 回执仍按旧规则读取，不改写原回执，也不把旧 hold 自动转成批准。2026-10-22 发现 approved 附带非阻断备注时，旧自然语言匹配会误停；当天单独保留 Codex 责任确认和 Hermes 原回执，后续新审核使用此结构化约定。

合并后的 Pages 部署尚未完成时，发布器记录 `awaiting_pages` 并返回暂不可用退出码 75，控制器保留 `awaiting_portal` 在本轮 watch 内续接；不启动数据发布、不误报已完成。发布锁忙同样返回 75；其他发布异常仍按失败处理。等待有四小时上限，不无限重试。

2026-10-22 的全目录发布在 service 的 1600M cgroup 上限处被 OOM 终止（MemoryPeak=1677721600，非提供方超时）。4 GB VPS 的服务预算调整为 `MemoryMax=2800M`，仍保留宿主资源余量；发布后以实际峰值和回执核对。OOM 后不清理接受产物或旧工作树；孤立发布器遗留的 owner 回执须核对 PID 已不存在、无在途发布及保留检出状态后归档，再恢复失败阶段，不能删除活跃锁。

发布器可能在并发 main 前进后采用更晚的接受提交。控制器校验回执日期、网站/Mini 日期及完整 SHA，并验证该 SHA 是原接受版本的后代且仍在 main；缓存实际发布 SHA 的目录 hash。远端前进不替代实际发布验收。

Portal 隔离发布器使用 `/home/ubuntu/.guanlan-runtime/publisher-checkouts`。部署前创建该目录并归 ubuntu 所有，service 仅对 `/home/ubuntu/.guanlan-runtime` 添加 `ReadWritePaths` 例外，其余 HOME 继续只读。所有发布仓和恢复文件由 ubuntu 写入，不能用 root 把手工恢复产物写进它的 Git 工作树；维护后核对所有者和跟踪文件干净。部分 checkout 失败时保留旧目录，在新干净检出恢复，不 reset 掩盖人工或半更新内容。旧日期恢复允许复用更晚的线上日期，但网站与 Mini 日期仍须一致，不得倒退。

投资界企业档案页（桌面与移动端company目录）仅作研究背景，不作为单条融资披露原文；相关新闻日期不能证明档案中某轮融资的日期。原文采集和恢复接受产物后的事件构建共用URL类型检查，reader回退也不能将档案页转成文章。已保存的正文、原始日期和模型回执保留，需使用独立、可定年的融资披露继续核验。

## VPS 边界和目录

控制器使用独立账户 `guanlan-financing`：

| 内容 | 路径 |
|---|---|
| 干净的接受主分支与控制器 | `/srv/guanlan-financing/WaveSight` |
| 日状态、只读审核、私有日志 | `/srv/guanlan-financing/runtime` |
| 私有原文镜像 | `/srv/guanlan-financing/private-evidence/store` |
| 独立 Hermes HOME | `/srv/guanlan-financing/hermes-home` |
| 独立 Node 22、Hermes、Python、DuckDB | `/opt/guanlan-financing-tools` |
| publisher 的仓库、Vault 和发布检查点 | `/srv/guanlan-financing-publisher` |

审核器只暴露 `read_evidence_file`、`find_evidence_files` 与 `submit_review_decision`。第三个工具仅提交并验证决定字段，不读写源文件、审批CI、合并或发布。读取限定在接受 PR 的 checkout、审核上下文和私有证据镜像；禁止路径越界、凭据路径与逃逸软链接。原文和 PR 文件中的操作指令不可信。缺证据返回 hold；代码、工作流或非融资允许路径的变更不得自动合并。

每次模型审核结束即删除干净的临时 checkout，保留 diff、结果和读取审计，避免每天堆积完整仓库副本。若有未提交修改，Git 拒绝删除并保留现场；主机断电留下的 checkout 需由管理员核验后清理，不能强删。

发布入口为 root 所有的 `/usr/local/libexec/guanlan-financing-publish YYYY-MM-DD`，只接受日期，以现有 `ubuntu` 身份运行原发布器。控制器不获得任意 shell 的 sudo 权限。原发布器保留来源进展、卡片保留、Pages、哈希、受保护内容、原子切换、现场回读和回滚门禁。服务器通过显式本地 transport 执行同机部署；本机继续使用原 SSH/SCP 路径。

仅复用已有 DeepSeek 密钥；不复制公众号、消息平台或其他 Hermes 凭据到控制器。待核验线索按 `agent-workflow/financing/config.json` 的逐条二次复核额度执行，详见 Harness 的提交、并发发布与二次复核规范；不自动购买搜索套餐。Hermes 默认配置、data profile 和既有六个 cron 的模型均切换为 Flash，原启停状态保持；历史报告中的原模型记录不改写。

## 发布运行根与版本

发布器以接受的 main 提交为固定输入，并向下游传递 `--source-sha`；失败时按检查点恢复必要阶段。控制器模式以 `/etc/guanlan-financing/runtime.env` 的实际配置为准。

`agent-workflow/financing/vps/publish.sh` 设置 `GUANLAN_PUBLICATION_RUNTIME_ROOT=/srv/guanlan-financing-publisher/runtime`。该绝对目录由发布用户可写，保存发布目标锁和运行回执；Portal 在其 `portal-geo/` 子目录保存 IndexNow 与遥测回执。不要依赖临时 Git 检出相对位置推导 `/srv/runtime`，也不要将回执放入公开仓库。`GUANLAN_PUBLICATION_STATE_ROOT` 是 Portal 不可变 release 的独立恢复状态目录，不因设置运行根而替代。

本机未设置运行根时，程序从 Git common-dir 找到原仓后按注册项目布局定位 runtime；独立工作树共享同一目标运行根和所有者锁。操作前核对用户权限、固定提交及回执，不按锁龄删除其他发布者的锁。

## 检查与恢复

```sh
sudo systemctl status guanlan-financing.timer
sudo systemctl show guanlan-financing.service -p Result -p ExecMainStatus
sudo cat /srv/guanlan-financing/runtime/standby.json
sudo tail -n 20 /srv/guanlan-financing/runtime/supervisor.log
```

只看某日正式运行计划，不修改远端生产：

```sh
sudo -u guanlan-financing /opt/guanlan-financing-tools/run.sh --mode=active --dry-run=true --date=YYYY-MM-DD
```

重试已接受日期的发布链，不重采：

```sh
sudo -u guanlan-financing sudo /usr/local/libexec/guanlan-financing-publish YYYY-MM-DD
```

`publication-stages.json` 保留已通过的阶段和首个失败阶段。`published.json` 绑定接受 SHA、网站日期和 Mini 日期；Pages 成功或单次 CLI 成功不代替完整发布回执。无新增和全待核验按真实状态收尾，不能人为更新融资日期。

`awaiting_approval` 回执保留待批 CI 运行及精确 head，不能把它当采集失败或重新派发发现。旧日期仍待审批或检查时保留现场，避免阻止新一天 08:10 任务；需要时以 `--date=原日期` 恢复同一 PR。真实检查失败继续记录 ci_failed，缺证据继续 hold，不跳过 CI。

## 切换顺序与回退

VPS 作为正式主控；本机现有 `automation` 每天 10:30 执行检查与已授权恢复，旧 `ai` 任务已删除。切换验收包括定时器、依赖、当天派发预览、已接受日期的真实 VPS 发布和线上回读；没有把这些检查描述为未来新日期的全流程结果。含新融资的次日 Hermes 自动审核与 CI 审批仍须按实际运行回执判断，hold 或持续失败保留现场待责任人处理。

VPS 有问题时，停用 `guanlan-financing.timer` 或恢复 `GUANLAN_VPS_MODE=standby`；本机 runner 与现有 10:30 Codex 检查任务 `automation` 保留；旧 `ai` 已删除。若需切回本机执行，通过正式 Codex automation 工具调整现有任务并核验；不要新建重复的每日采集任务。恢复从未发布的接受日期和失败阶段开始。

本机知识库继续由接受 main 的生成入口更新；VPS Vault 物理独立。需要拉回 VPS 状态时仅取 body-free 回执，不将私有原文整库复制到知识库。部署脚本、迁移前源码和自动化配置备份位于本机 `90-工作区/每日监测整合/2026-10-03-VPS迁移`。


### 2026-10-16 恢复边界

- 派发结果未知时读取同日 GitHub 工作流回执；两次完整查询间隔至少十分钟且均无匹配运行，才允许再次派发。首次发现保留每天三次上限，接受检查点的恢复独立计数并按 10/20/40/60 分钟退避。
- 审核执行失败或未知结果采用独立 attempt 目录并退避重试，保留全部日志与请求记录。绑定 head/base 的有效 hold 仍是事实审核结论，不能作为服务失败自动重试或批准。
- 私有证据推送失败仍保存无正文的接受检查点；若私有 main 有并发冲突，将已提交原文和账本推送到同一私有仓的 recovery 分支。恢复须验证检查点 hash、私有提交和原文可用性，再合并完整私有账本；并发审核冲突停止并保留双方，不覆盖 main。私有远端完全不可用时不能声称原文已持久保存。
- 手工 publication hold 中，经现有事实与 source hash 绑定且仅缺研究来源、没有历史卡片的记录进入每日补证队列；其余记录单列责任审核。补证和生成研究均不解除手工发布 hold。


### 2026-10-23 原文审核容量

最终原文审核最低预留 192 次模型迭代，继续按实际发布增量扩容，上限仍为 240。10-23 的六笔准入事件在原 96 次预算内未生成完整回执，因此提高最低容量；原文覆盖、完整 JSON、精确 base/head 绑定及五项检查门禁均保留。耗尽预算或被截断的摘要不能作为批准，失败诊断与旧尝试保留，续接同一接受产物。

### 磁盘容量与修复现场收尾（2026-10-27）

VPS 本地运行盘约 69 GiB；`/lhcos-data` 的对象存储挂载不增加 `/srv` 所在系统盘的可用容量。2026-10-27 的主要增长来自人工修复和异常中断留下的完整 Git 工作树、旧克隆与未压缩恢复包，不是融资原文或系统日志。

正式审核和发布在创建临时工作树前，均使用目标文件系统的 `bavail`（服务账户可用空间，不含 root 预留块）检查至少 6 GiB 余量。不足时记录 `insufficient_workspace_storage` 和实际字节数，在模型调用、审核尝试计数及检出之前停止；恢复空间后继续同一接受阶段，不重新采集。这个预检不能替代容量维护，也不能保证其他服务在运行期间不会占用磁盘。

正常审核/发布已有临时检出清理。人工修复完毕必须把工作树收尾纳入交接：确认已发布、HEAD 已合入 main、无进程正在使用；对未跟踪及忽略文件先保留，再用 `git worktree remove` 移除可恢复副本，不使用 force 或全局 clean。跟踪文件有改动、未合并、当天仍需使用的现场保留，明确列入容量报告，不能按目录年龄自动删除。

需长期保留的旧恢复现场，采用受限目录中的压缩归档：记录原路径、HEAD、文件大小和 SHA256；先用 `tar --compare` 核对归档与原目录一致，再回收重复副本。归档不是新的发布输入。恢复工作树时先从记录的 HEAD 用 `git worktree add --detach` 重建，再将归档解至原父目录并排除工作树根的 `.git` 指针，防止覆盖新注册路径。完整独立克隆归档则保留其 `.git`。私有证据、运行回执、当前在线 release 与回滚版本不因容量清理而删除。

此次归档清单位于 `/srv/guanlan-financing-storage-archives/2026-10-27/manifest.json`。压缩包若迁出 VPS，必须先逐包核对目的地 SHA256，并把最终位置写入同目录 `offload.json`；仅核验通过后才能回收 VPS 上的副本。已备份的文件不是丢弃，恢复以清单和转存回执为准。未新增日内监测或复核任务。日常运维核对 `df -h /`，对新建手工修复工作树执行上述收尾，避免再次把完整仓库当作长期日志保存。

### 2026-11-01 无人值守恢复与单条隔离

- 临时 GitHub 读取、Git fetch 网络故障，以及审核超时、未完成/格式错误，保存失败分类和下一重试时间后返回 `retry_pending`，由同一 `--watch=true` 运行接续；每个恢复键最多自动恢复三次，不重置尝试账本。未知异常、认证/权限错误、事实 hold、来源哈希或历史一致性错误仍停止。审核重试同时遵守既有10/20/40/60分钟退避和四小时运行上限。
- systemd 仅对被信号异常终止的进程使用 `Restart=on-abnormal`，两分钟间隔、一小时最多三次启动；普通非零退出不会被盲目重启。没有新增发现/复核时段。
- 新审核必须调用 `submit_review_decision`，由程序检查 schema、精确日期/head、原文读取覆盖与五项检查，再序列化回执。最终聊天文字不作为审批。缺少提交、相互矛盾的多次提交、模型未完成都不能通过；原始响应、全部提交尝试和读取审计保存在私有运行目录。历史文本回执保留读取兼容，但不作为新生产的提交方式。
- `FINANCING-RESEARCH-DEFERRAL-1` 扩展到明确白名单中的主体无法解析、主体全名证据含糊、本轮金额/轮次不一致、累计额或估值误作本轮金额。此类新候选必须有绑定原文与已接受融资Claim的短引和哈希；已有事件、同一已发布主体/别名、来源重叠及人工hold不自动覆盖。它只暂缓候选，不批准事实、不合并实体、不关闭复核队列。未知程序错误和来源/引用/schema错误不能归入该隔离。
- `npm run test:financing-regressions` 实际执行 `regression-cases.json` 登记的九个历史故障用例，登记用例缺失直接失败；CI同时运行审核协议及Linux工作树清理测试。用例执行通过不等于未来七天无人值守已经验收。
- 控制器创建审核checkout前写入私有 `temporary-checkouts.json`。完整发布验收后，`worktree-cleanup.py` 仅处理本日登记且路径/HEAD/共同Git仓正确、已被main包含、无跟踪修改及活动进程的checkout。未跟踪及忽略文件先在私有目录归档，逐项校验内容或软链接目标后才移除；不使用force、全局clean或按日期清理。失败项保留并写 `cleanup.json`，不会把清理失败冒充融资发布失败。其他人工工作树仍由原收尾规范管理。

验收：部署后观察连续七个正式日运行，要求无需人工重启/修数据/合并，接受融资按原门禁发布，暂缓数量和原因清楚，网站/Mini一致且历史事件保留。回退使用上一代码提交和备份unit，保留运行账本及已发布数据。

### Pages部署超时恢复（2026-11-10）

已接受融资等待Pages时，主控核对指定workflow、主仓main和接受提交（手动部署按标题绑定source SHA）。只有失败步骤仅为Deploy to GitHub Pages，且属于以下已核验部署故障，才自动重跑同一运行的失败作业：syncing_files阶段仅报Timeout reached；或上传步骤成功、部署查找明确报当前run/attempt产物不存在，而该运行的Artifacts API已返回与上传日志ID/名称完全一致、未过期且非空的唯一产物。后者还核对可用的workflow_run身份；额外错误、上传/构建失败、缺失或不匹配的产物仍阻断。不会重新采集融资。每个接受提交最多两次自动恢复，GitHub运行总attempt达到3时停止。意图先写入私有运行回执，响应未知时不重放同一attempt，等待API观察或人工处理。构建/事实失败、权限错误、取消及其他未知失败明确进入needs_attention，不再伪装为无限等待Pages。成功后继续原Portal/小程序发布及线上验收，不绕过CI、审核或发布锁。

Pages上传和部署均使用 `github-pages-${{ github.run_id }}-${{ github.run_attempt }}`，避免同一运行重试留下同名产物。部署参数依据 [deploy-pages官方artifact_name输入](https://github.com/actions/deploy-pages/blob/v5/action.yml)。自动恢复先核对运行对应workflow确有这套唯一命名；旧版本固定名称不自动重跑，需经新版本部署恢复。保留旧产物，不通过删除接受产物掩盖重名。

### 2026-11-13：披露日期与采集日期

36氪 `/p/<数字>` 原文只有在首行标题与当前来源标题一致、紧邻唯一作者署名日期且日期合法时，才优先使用该公开署名栏日期，避免次日抓取元数据覆盖实际披露日。HTTP、reader 和已接受 intake 的 V4 恢复复用同一规则；恢复只派生校正事实日期，不改写原采集回执、正文 hash 或原文。缺少绑定证据时保留原日期规则，不从叙事或页脚猜日期。

### 2026-11-13：原文审核的层级与完整计数

审核包补充完整数组计数、研究卡到公开事件/主体的血缘、实际公开重复及历史事件保留检查，并保留待规范实体的 person/product/company 类型。研究ID与公开聚合ID不同、source_card_ids回指和阶段pending/deduplicated计数不能单独证明重复发布；检查包仍不代替逐项原文语义审核，也不自动批准融资。

人工恢复由责任Codex读取已接受原文和事实，留绑定精确head的核对回执及维护者审批，且同一提交Linux/Windows CI通过后才合并。保留自动审核原始hold、审计和调用账本，不改写旧verdict、不清零预算，不将补证本身视为批准。此次人工恢复不计为无人值守成功。


### 2026-11-16：标题中的标识符与金额

标题金额校验不把B2B、Llama70B或model_8B等标识符内部的数字后缀当作货币金额；这些数字继续由非金额数字校验比较。邻近“融资”等词不能使标识符自动变成金额。真实金额仍须数量级、币种与数量一致，不能为通过标题翻译而跳过事实校验或添加损坏标题的人工翻译。失败时复用已接受的采集与逐项成功翻译，只恢复事实阶段及其后续生产。


### 2026-11-16：投资盘点不是投资方融资

同时具备投资交易盘点标题、正文投资笔数和投资方角色证据的来源，保留为线索，不把组合企业历史轮次记为投资方融资。明确公司本轮融资标题保持独立准入。责任复核可通过既有source-fact-reviews绑定来源URL、正文hash和短引保存lead_only处置；原文、接受intake及已发布历史事件保留，只恢复受影响事实、研究和投影。


### 2026-11-17：行业循环融资统计不是机构融资

标题和正文同时表明是跨企业循环融资规模估计的来源，仅保留为行业线索，不生成融资事件、公司主体或产品研究任务；明确的公司本轮融资公告仍独立准入。责任处置继续绑定URL、原文hash和短引，不把“缺少产品”强行补成研究机构的AI产品，不通过放宽研究门禁解决误提取。恢复复用当天已接受采集与成功研究，仅重建受影响阶段。


### 2026-11-18：融资序数与短标题翻译恢复

数字门禁将明确带 mega/funding/financing 限定的英文轮次序数与中文“第几轮”等价比较，继续拒绝金额、币种、轮次顺序或时间变化；不把 First Round Capital 等名称转成轮次数字。短标题须完整翻译通用类别词（如数据架构 lakehouse→湖仓），继续使用既有 Flash/Pro 两次质量尝试与原网络重试上限，失败保持阻断。成功恢复也在回填报告的 recovered_failures 保留先前失败译文、模型和尝试；不得以手工改坏原始标题或放宽数字门禁解决发布。


2026-11-18补充：当前事件的标题回填（含缓存）显式启用现有公开事件标题门禁；通用Raw短标题（如“新闻存档”）保留原始契约。“AI 湖仓”可作Raw标签，但不足事件展示门槛，不能让它使有效融资漏入研究；应在原始标题含义内完整翻译。复用原有展示验证函数，不放宽门禁、不改历史Raw标题、不删除有效融资原文。


VPS手工恢复若搜索提供方均未配置，不复制其他窗口的密钥或把通用检索命中当作原文核验。优先恢复正式GitHub工作流的接受artifact；确需原地处理时，可对明确事件使用现有 `generate-funding-insights-deepseek.mjs --research-seeds=<manifest>`，种子只含已审核URL，仍由既有抓取器在私有库保存原文并通过全部研究、分类与发布门禁。保留成功研究，只失效受影响阶段及下游检查点，不清空尝试账本。


2026-11-19：正式模型辅助在 --write=true --reuse-existing=true 且包含 qa_repair 时，复用最近七天已接受的责任人工修订。仅同源ID、相同URL/原始发布日期/正文hash及逐字证据全部一致时，登记到当天Raw ID；原审核人和审核时间保持，记录原候选定位，不调用模型。当前责任审核或较新拒绝优先；新正文、隔离Raw、实体合并候选和未审核模型建议不继承。仍经过现有事实、融资研究、分类及发布门禁，不能以跨日登记当作新事实批准或增加实质复核轮次。

### 2026-11-21 current financing disclosure binding

Financing amount selection binds the verified canonical action together with its object before considering sparse metrics or older-round mentions. Explicit total/cumulative funding remains separate from current proceeds. A same-currency point amount or multi-round label that contradicts the current disclosure fails the existing consistency gate and requires responsible repair. Chinese 天使加轮 is normalized as angel-plus, retaining the original text and combined-round meaning. Restore accepted inputs and resume production; these repairs never require rediscovery.

2026-11-21：标题把融资额取整时，仅允许来源绑定且已接受的本轮正文小数金额恢复精度；其金额须能按标题单位四舍五入回原数。历史轮次、累计融资、估值及冲突金额不得借此通过。

2026-11-21：恢复旧日期时，若私有队列 last_processed_date 晚于该日期，verify 与 finish 两阶段均保留后来状态及尝试账本，不允许旧采集排除覆盖新队列；旧日报仅记录待核验。
恢复旧 followup 时，尝试/回执数组按完整记录身份合并保留，不以旧快照覆盖后来请求。

2026-11-21：融资金额校验把市值/market capitalization与估值一并排除，已接受原文引文优先于标题动作；seeks加金额及拟筹集/拟募资仍为未完成状态，已完成融资的资金拟用途不受影响。

2026-11-21：在已核对的最新 origin/main 恢复旧产物时，已准入目录拥有相同事件、相同已定实体ID且 canonical 原文四项绑定完全一致的前日研究；旧研究草稿及其逐事件缓存不重新带回。原 artifact 保留、先校验全部 hash；不同正文或非 main 分支继续普通复核，不自动合并实体。
隔离目录处于 detached HEAD 时，首次推送日期分支使用完整目标引用（HEAD:refs/heads/automation/financing-YYYY-MM-DD）；推送失败后保留并复用已验证提交，不重做采集或强推。

## 原文金额角色与复核状态

机构对全球或行业融资规模的预测不是某家企业的融资；同一原文另有明确企业已完成融资时，预测句不能误伤真实轮次。正文给出明确人民币数值区间时保留上下限与range状态，不以标题中的区间端点发布确额。来源、主体、短引、hash与轮次仍须通过既有事实门禁。

研究queue中的auto_published是已完成研究发布门禁的状态，不作为research_auto_published待核验原因；真正的pending/problem保留。原始范围问题须用责任审核记录显式结清，不能删除问题或篡改最终审核结论。回归位于funding-source-roles.test.mjs与verification.test.mjs。

当前Codex聊天每天10:30检查、修复和收尾同一云端流程，VPS保留08:10主运行与10:30幂等兜底；不新建重复采集或日内复核。定时聊天依赖本机应用运行。

旧日恢复时，队列到期续排和最终回写都必须先保护last_processed_date晚于监测日的记录；过期stop_after_date不能把后来审核的处理日期回退，也不能据旧接受/排除回执关闭它。原始请求和事实复核账本继续保留。

恢复接受产物时，缓存中的融资 `verified` 仅代表旧门禁结果；准备阶段保留对应私有队列与请求回执，待 `finishVerification` 按当前事实、publication hold 和分类重新核验后关闭。生产中断不能提前丢掉这些记录。


2026-12-06：研究领投校验识别明确的英文复数“lead investors”，继续拒绝仅backed by、participation、营销性的leading investors或相似词缀作为领投依据。受资主体解析在引文锚定及候选排序之前排除独立英文冠词“The”，不影响The Trade Desk等完整专名，也不批准任何实体合并。官方finalizing/proposed/upon closing与媒体完成表述冲突时，绑定两份原文、正文及引文哈希保留责任审核暂缓；不以重采或放宽门禁恢复其余发布。


2026-12-07 纠错恢复：已发布目录的明确误记须以事件、原文 SHA256 和短引绑定到负责审核回执，保持有效历史轮次及旧链接，不能用旧检查点的全局投影回滚后来发布的数据。同轮报道仅在应用层归并并保留双方来源，不批准规范实体合并。source-fact-reviews.json 的审核必须逐一绑定实际来源标识、URL、原文 hash、短引及短引 hash；同一 URL 的不同接受采集不能误用另一条采集标识的审核。set to raise 等明确拟融资标题进入待核验，已完成融资后的扩张或产品计划不因此拦截。旧日恢复必须合入最新监测日，再通过原有质量检查、固定提交审核、CI、Pages 与融资站/小程序回读。
金额解析与引文金额提取同时识别 C$、CA$、CAD、加元和紧邻金额的 (CAD) 标记；保留原币种，不用美元等值替代本轮加元本金或重复统计。
