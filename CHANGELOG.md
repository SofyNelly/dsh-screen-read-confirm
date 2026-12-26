# 更新记录

## 0.1.6 (2026-12-27)

正式版，汇总 0.1.6-preview.0–15 的全部改动。

- **生效范围与流程模式**：插件判定、授权卡与通知只在 DSH Go 读屏流程期间生效；流程外只拦读屏入口确认。支持 `flowMode`: `window`（与读屏窗口同寿命）或 `turn`（持续到本回合结束），两套配置互不覆盖。
- **自定义 dshGo 原生设置面板**：`package.json` 增加 `dshGo.contributes.panels`，设置保存在 `$DSH_HOME/screen-read-confirm-config.json`（可用 `DSH_SCREEN_READ_CONFIRM_CONFIG` 覆盖），面板与终端共用同一份 JSON 并热重载；保存成功/失败在顶部与保存按钮上方提示，改动设置时提示自动隐藏。
- **配置分组**：顶层 `enabled`、`shellEnabled`、`flowMode`；主门禁组、模拟手机操控（七项独立开关）、Android Shell 组（七个 shell* 开关）在当前模式下分组显示与保存。
- **授权卡文案与脱敏**：标题中的工具名显示中文译名；说明行带具体动作（来源、应用名/域名、模拟动作、卸载对象、Shell 命令摘要）；路径只保留根/下级/上级与当前名称，URL 只留协议与域名。
- **操作分类**：读屏、模拟用户操作、打开应用/链接、删除/清空、独立 uninstall 类型、`android_shell`（读屏/模拟/打开/卸载/删除/未知或复合命令，未知每次确认）。只有读屏成功开窗、模拟成功续窗。
- **需求 Y**：README 首行注明【警告：本插件代码为AI生成（基于DSH_GO）】。
- 单元测试 42 项全部通过；`dsh-go-plugin` 检查器通过。

## 0.1.6-preview.15 (2026-12-26)

未发布的预览版。

- 修复诊断里的「动作格式不对，已略过」违规：`hideStatus` 在没有提示时返回合法的空效果数组 `[]`，不再返回会被桥接判为无效的空对象 `{}`。
- 保存动作不再返回 toast，只通过 `data.uiStatus` 的顶部/按钮上方提示展示结果；消除 App 的「提示太频繁，已略过」节流提示。
- 测试 42 项通过。

## 0.1.6-preview.14 (2026-12-26)

未发布的预览版。

- 修复 preview.13 修改设置时页面自动重载的问题：两处保存提示改为数据绑定的子节点（`data.uiStatus`），`hideStatus` 只返回 `{ patch: { uiStatus: [] } }`，不再 refresh 视图；保存时同时用 patch 写入提示节点，保存后的 refresh 仍用于切换模式/显示分组。
- 测试 42 项通过。

## 0.1.6-preview.13 (2026-12-26)

未发布的预览版。

- 为设置面板的所有输入绑定 `onChange: 'hideStatus'`：保存成功/失败提示出现后，只要任意设置字段再次变化，就清除顶部和保存按钮上方的两处提示并刷新视图；不改变尚未保存的草稿。
- 测试 42 项通过。

## 0.1.6-preview.12 (2026-12-26)

未发布的预览版。

- 保存结果提示同时显示在面板顶部和「保存并生效」按钮正上方，避免刷新后需手动滑回顶部才能看到结果。

## 0.1.6-preview.11 (2026-12-26)

未发布的预览版。

- 解决 DSH Go 对同一插件 toast 的 2 秒节流导致连续保存时看不到提示的问题：保存结果同时显示在面板顶部的常驻提示条（成功/失败/生效失败三种语气），并保留可用时的 toast。
- 保存失败也会刷新面板以显示失败原因，但不会改动已保存配置或当前运行配置。

## 0.1.6-preview.10 (2026-12-26)

未发布的预览版。

- 自定义设置面板的「保存并生效」动作现在会显示结果提示：成功为「保存成功，设置已生效」；校验/写入失败显示「保存失败：原因」；文件写入后运行配置更新失败显示「保存成功但生效失败：原因」。失败时不刷新设置。
- 新增保存成功/失败提示的测试断言，42 项测试全部通过。

## 0.1.6-preview.9 (2026-12-26)

未发布的预览版（自定义 dshGo 设置面板试验）。

- 新增 `dshGo` 原生面板清单与 `ctx.dshGo.panel('settings', ...)` 设置面板：顶部「门禁开关」「Android Shell 开关」「流程期间模式」，下方按当前模式显示「主门禁组」「模拟手机操控」「Android Shell 组」三个分组。
- 设置改为保存在 `$DSH_HOME/screen-read-confirm-config.json`（可用 `DSH_SCREEN_READ_CONFIRM_CONFIG` 覆盖），终端可直接编辑；保存后立即更新运行配置并刷新面板。
- 移除插件导出的自动 `Config` schema，旧版 `cordis.patch.yml` 配置与既有扁平/嵌套配置作为读取回退；`window` 与 `turn` 仍独立保存。
- 42 项测试通过，`dsh-go-plugin` 检查器 --app 2.3.3 通过。

## 0.1.6-preview.8 (2026-12-25)

未发布的预览版。

- B：Android Shell 组内七个字段标题去掉「Shell 」前缀，直接显示「读屏命令确认」「模拟命令确认」「打开应用/链接命令确认」「卸载命令确认」「删除/清空命令确认」「未知或复合命令确认」「手机通知」；英文说明同步。
- 分组说明去掉「（window 模式 / turn 模式）」后缀；「删除或清空」使用短标题「删除或清空前确认」，避免回退为字段 key。
- 测试 38 项全部通过。

## 0.1.6-preview.7 (2026-12-25)

未发布的预览版。

- A：撤回 preview.6 的 G3 说明文案改动，恢复 preview.5 的字段说明；本版按新的 B/C 要求调整界面结构。
- B：配置改为顶层分组字段 `mainWindow/mainTurn`、`simulateWindow/simulateTurn`、`shellWindow/shellTurn`；设置页分组标题直接显示「主门禁组」「模拟手机操控」「Android Shell 组」，不再带模式后缀与父级前缀。
- C：`shellEnabled` 移到顶层「门禁开关」下面并改称 Android Shell 开关，关闭后隐藏 Android Shell 组且停止拦截 shell；删除顶层 `shell` 字段；旧版嵌套/扁平配置仍作为运行时回退读取。
- 测试 38 项全部通过。

## 0.1.6-preview.6 (2026-12-25)

未发布的预览版。

- G3：统一把设置项说明改为字段功能说明（明确开启/关闭时的实际效果），界面保持原生设置页的样式。
- G4：`apply()` 通过 `syncModeSchema(config)` 隐藏非当前 `flowMode` 的 `main` / `shell` 分支，设置页只显示当前窗口或本轮模式下的分组；切换模式保存后重新 apply，两组值仍在同一份 Config 中独立保存。
- 测试增至 38 项并全部通过。

## 0.1.6-preview.5 (2026-12-25)

未发布的预览版。

- 按方案 B 重构设置页 `Config`：顶层保留 `enabled`、`flowMode`；`main`（主门禁组）与 `shell`（Android Shell 组）各自分为 `window`、`turn` 两套独立配置，共一份配置对象，不拆多份文件。
- 主门禁组每个模式内含 `simulate`（模拟手机操控）子菜单，集中七项普通模拟动作开关；其余主门禁开关与 Shell 参数分别保留在各组内。
- 运行时按 `flowMode` 只读取对应模式的 `main` / `shell` 配置，`window` 与 `turn` 互不覆盖；`windowMinutes` 按当前模式读取（1–30，默认 15）。
- 旧版扁平配置字段与旧预览 `gateSimulate: false` 继续作为兼容回退；同步更新 README 与逻辑文档；测试 37 项全部通过。

## 0.1.6-preview.4 (2026-12-25)

未发布的预览版，确定剩余四项未决需求并实现：

- 生效范围：本插件的门禁判定、授权卡与通知只在 DSH Go 读屏流程期间生效；流程外只拦读屏请求（流程入口），其余手机操作直接放行。简介同步更新。
- 新增 `flowMode`：`window`（默认，流程与读屏窗口同寿命）或 `turn`（流程持续到本回合结束；订阅 `session/event` 的 `turn/end` 清流程）。
- `android_shell` 独立参数组：`shellEnabled`、`shellGateRead`、`shellGateSimulate`、`shellGateOpen`、`shellGateUninstall`、`shellGateDestructive`、`shellUnknownAsk`、`shellNotify`，与主门禁参数互不影响。
- 路径脱敏：授权卡说明行里的路径只保留根/下级/上两级与当前名称（中间 `…`，≤4 段原样），URL 只留协议与域名。
- 单元测试增至 37 项并全部通过。

## 0.1.6-preview.3 (2026-12-25)

未发布的本地可操作预览。

- 授权卡说明行带具体动作：读屏显示来源、打开显示应用名或域名（URL 不带参数）、模拟显示动作名、删除显示对象文字、卸载显示应用名或包名、Android Shell 未知命令显示命令摘要。
- 新增 `uninstall` 类型：界面「卸载」按钮与 `android_shell` 的 `pm uninstall` / `cmd package uninstall` 统一显示「请授权：卸载应用（…）」，无论窗口是否有效都每次确认，成功后不续窗、不额外通知。
- `android_shell` 纳入读屏门禁并归 `phone` 来源：能识别为读屏（`screencap`、`uiautomator dump`）、模拟（`input …`）、打开（`am start`）、卸载、删除键的命令按对应规则处理；无法识别的命令及复合命令整条每次确认。只有读屏成功开窗/续窗，模拟成功续窗，打开/卸载/未知命令不续窗；窗口内模拟成功仍每次通知。
- 同步 README、逻辑文档、locale 简介；测试增至 30 项并全部通过。

## 0.1.6-preview.2 (2026-12-24)

未发布的本地可操作预览。

- 读屏窗口语义更正：只有读屏操作成功完成后才开启读屏窗口（即使关闭「读屏前确认」，读屏成功仍会开窗）；窗口内已启用的模拟动作自动放行并刷新空闲计时，窗口外的模拟/打开/删除成功不会新建窗口。
- 读屏窗口空闲时长范围对齐 App 授权的 30 分钟上限：`windowMinutes` 取 1–30，默认 15，超出范围或非法值回退 15。
- 全部设置项说明改为更直白的中英文案；同步更新插件简介与文档；测试 27 项全部通过。

## 0.1.6-preview.1 (2026-12-24)

未发布的本地可操作预览。

- 合并「模拟操作确认」与「读屏窗口」：`autoWindow` 控制窗口内的自动放行；关闭窗口后，已启用的普通模拟动作每次确认。
- 普通模拟动作逐项解耦：新增 `simulateTap`、`simulateLongPress`、`simulateTapXY`、`simulateSwipe`、`simulateScroll`、`simulateType`、`simulateKey` 七个独立开关，默认全部开启；`run` 按其动作集合判断。
- 关闭某项模拟动作后，本插件不拦截该动作，且不为它的成功结果开窗、续窗或发通知；旧预览的 `gateSimulate: false` 兼容迁移为七类关闭。
- 同步更新设置页简介、README 与逻辑文档；测试增至 27 项并全部通过。

## 0.1.6-preview.0 (2026-12-24)

未发布的本地可操作预览。

- 新增 `Config` 设置 schema：`enabled`、`gateRead`、`gateSimulate`、`gateOpen`、`gateDestructive`、`autoWindow`、`windowMinutes`、`notify`、`localizeTitles`，默认值保持 0.1.5 行为；DSH Go 插件设置页可直接读取。
- 门禁按功能开关解耦：关闭某类门禁只放行该类，不借用读屏窗口，也不建立窗口；关闭 `autoWindow` 不开窗；关闭 `notify` 只影响通知。
- 配置保存在 profile 的 Cordis 配置中，App 表单与终端 YAML 编辑共用同一份配置。
- 补充配置 schema 与功能开关单测（共 26 项）。

## 0.1.5 (2026-12-23)

- 授权卡标题里的命令名改为显示中文译名（如 `mcp__phone__screen` →「读取屏幕」），未知工具保持原名；`approval/asked` 审计事件仍记录原始工具名。
- 插件确认卡正文统一为短句：「请授权：打开应用或链接」/「请授权：读取屏幕」/「请授权：删除或清空」（英文 `Please authorize: …`）；内部 `reason` 说明不变。
- 文档补充确认卡文案表与逻辑流程清单（触发判定、两层确认顺序、成功后的状态、回归验收）。

## 0.1.4 (2026-12-23)

- 插件页显示中文名「读屏授权确认」：新增 `locale/zh.json` / `locale/en.json`（`meta.title`、`meta.description`），并在 `exports`、`files` 中带上 `locale/*.json`。
- 把两处 `.exec(` 改成 `.match(`，避免 DSH Go 市场静态扫描把正则匹配误报为「执行命令」。

## 0.1.3 (2026-12-22)

- 发布流程：新增 `.github/workflows/release.yml`，标签推送后自动测试并通过 npm Trusted Publishing（OIDC）暂存发布，等待维护者 2FA 批准。
- 文档：README 更新多设备协作与发布步骤。

## 0.1.2 (2026-12-22)

- 发布准备：`package.json` 的 `publishConfig` 固定 npm 官方 registry；README 修正版本号与上架、发布说明。

## 0.1.1 (2026-12-22)

- 手机通知正文改为显示会话标题（`会话「标题」`），取不到标题时退回会话编号。

## 0.1.0 (2026-12-22)

首个可发布版本。

- 读屏门禁：无有效读屏窗口时读屏前弹出 DSH 授权卡；同一来源 15 分钟滑动窗口内放行纯读屏与普通模拟操作；打开应用、删除/清空类操作每次确认。
- 删除类识别：参数关键词、删除键、上一屏快照 `⚠` 元素与按 `id` 还原、删除后确认对话框里的「确定」。
- 手机通知提醒：新开窗一次、模拟操作每次成功一次（通过 `mcp__phone__notify`）。
- 热插拔：`config.enabled` 开关、组合包安装/卸载（配合 DSH HMR 热生效）。
- 日志默认写到 `$DSH_HOME/screen-read-confirm.log`，可用 `DSH_SCREEN_READ_CONFIRM_LOG` 覆盖。
