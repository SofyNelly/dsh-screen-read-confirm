【警告：本插件代码为AI生成（基于DSH_GO）】

# dsh-screen-read-confirm

DSH 读屏门禁：DSH 发起手机读屏前先弹出授权确认卡（允许一次 / 拒绝）；读屏窗口内放行纯读屏与普通模拟操作，打开应用、删除/清空与卸载类操作每次都确认；`android_shell` 命令同样纳入门禁，无法识别的命令每次确认；读屏开窗与模拟操作会通过手机通知栏提醒。0.1.6 起支持在自定义设置面板里按功能开关调整，并只在 DSH Go 读屏流程期间生效；流程外只对读屏入口（纯读屏，或 `run` 里含 `do:'read'` 步骤）确认，任一读屏成功都会建立流程。

- 版本：0.1.7
- 显示名：读屏授权确认（`locale/zh.json` 的 `meta.title`；英文名 `Screen-read confirmation`）
- 许可：MIT
- 适用：DeepSeek Harness（Cordis）`>=0.3.0-rc.2 <0.4.0-0` + DSH Go 手机操控 MCP 工具

## 它做什么

作为一个 Cordis 插件注册在引擎的 `tools/pre-execute` 与 `tools/result` 上，在 DSH 把工具调用发给手机之前先判一次：

- 会话内没有有效的「读屏窗口」时，任何读屏调用先返回 `ask`，由 DSH 审批服务弹授权卡。
- 读屏窗口（同一来源、空闲 15 分钟滑动过期）内：
  - 纯读屏（`screen`/`collect`/`sense_now`/`video_index` 读屏 action，以及 Android Shell 的 `screencap`/`uiautomator dump` 等）→ 放行，不重复弹卡、不重复通知；
  - 普通模拟操作（`tap`/`tap_xy`/`scroll`/`type`/`key`，以及 Android Shell 的 `input …` 等）→ 放行，每次成功后通知栏提醒一次；
  - 打开应用/链接（`open`，或 `run` / Android Shell 的打开步骤）→ 每次都要确认；
  - 删除/清空类操作（关键词、删除键、`⚠` 元素、上一屏快照按 `id` 还原、删除后确认对话框里的「确定」）→ 每次都要确认；
  - 卸载应用（界面「卸载」按钮，或 `android_shell` 的 `pm uninstall` / `cmd package uninstall` 等）→ 每次都要确认，文案为「请授权：卸载应用（…）」。
- `android_shell` 整类工具纳入门禁：能识别为读屏 / 模拟 / 打开 / 卸载的命令按对应规则处理；无法识别的命令或复合命令（例如含 `rm`、`reboot`）一律每次确认（「请授权：执行 Android Shell 命令（命令摘要）」），成功后不续窗。Android Shell 归 `phone` 来源，共享手机读屏窗口。
- 切换读屏来源（手机屏幕 / `sense_now` 各来源 / `video_index`）重新弹卡；按会话隔离。
- 同一个 `run` 里同时有打开和删除步骤时按删除处理；有打开和普通模拟步骤时按打开处理。
- 授权卡标题里的命令名显示为中文译名（如 `mcp__phone__screen` →「读取屏幕」、`mcp__phone__open` →「打开应用或链接」）；说明行带具体动作：读屏来源、要打开的应用名或域名（URL 只显示协议 + 域名，不带参数）、模拟的动作、卸载的应用名或包名，或 Android Shell 命令摘要。

详细规则、判定表和时序见 [`docs/全流程逻辑.md`](docs/全流程逻辑.md)。

## 前提

- 运行在带 profile 的 DSH（Cordis）引擎上（本机 `dsh web` 等）。
- 引擎里有 DSH Go 手机操控的 `mcp__phone__*` 工具；没有手机操控时插件不会拦截任何东西。
- 审批策略为询问模式（如「工作区内修改」）。「完全权限」下 `ask` 会被直接拒绝而不是弹窗；授权卡上的「本对话都允许 / 自动允许中」会把后续普通审批自动放行。
- 通知提醒需要手机操控已开启、系统允许 DSH Go 通知且 `mcp__phone__notify` 可用；通知失败静默忽略，不影响放行。通知正文显示会话标题（形如 `会话「标题」`），取不到标题时退回会话编号。

## 安装

已发布为 DSH 组合包（bundle，包内 `cordis.patch.yml` 自动插入插件）。

从 Git 仓库安装（DSH 0.3.x）：

```sh
dsh plugin --profile web add git+https://github.com/SofyNelly/dsh-screen-read-confirm.git
```

或从 npm 安装（包名 `dsh-screen-read-confirm`）：

```sh
dsh plugin --profile web add dsh-screen-read-confirm
```

上架后也可以直接在 DSH Go 的插件市场里搜索安装。装好后按提示重启引擎（或保存一次配置让 HMR 重载）。

## 启用 / 停用

默认 `enabled: true`。停用不需要卸载：在自己的 profile 补丁 `~/.dsh/profiles/web/cordis.patch.yml` 末尾追加：

```yaml
- id: dsh-screen-read-confirm
  config:
    enabled: false
```

保存后热重载生效（无需重启引擎）；恢复时把 `false` 改成 `true` 或删掉这段。也可以直接在插件管理页卸载组合包。

## 配置

配置由自定义 dshGo 原生面板管理，保存在 `DSH_SCREEN_READ_CONFIRM_CONFIG` 指向的 JSON 文件（默认 `$DSH_HOME/screen-read-confirm-config.json`）。终端可直接编辑同一份 JSON，保存后热重载；面板与终端共用这一份数据。

```text
顶层（页面顶部卡片）
├─ enabled（门禁开关）
├─ shellEnabled（Android Shell 开关；关闭时隐藏 Android Shell 组）
└─ flowMode（window / turn）

当前模式下的分组（只显示当前 flowMode 对应的组）
├─ mainWindow / mainTurn（主门禁组）
│  └─ gateRead、autoWindow、gateOpen、gateDestructive、windowMinutes、notify、localizeTitles
├─ simulateWindow / simulateTurn（模拟手机操控）
│  └─ simulateTap、simulateLongPress、simulateTapXY、simulateSwipe、simulateScroll、simulateType、simulateKey
└─ shellWindow / shellTurn（Android Shell 组）
   └─ shellGateRead、shellGateSimulate、shellGateOpen、shellGateUninstall、shellGateDestructive、shellUnknownAsk、shellNotify
```

- 运行时只读取当前 `flowMode` 对应的 `mainWindow/mainTurn`、`simulateWindow/simulateTurn` 与 `shellWindow/shellTurn`；切换 `flowMode` 会切换显示和读取的整组配置，`window` 与 `turn` 的值互不覆盖。
- 面板只显示当前模式的三个分组，分组标题直接是「主门禁组」「模拟手机操控」「Android Shell 组」；每项控件的标题与功能说明来自 `SettingsSchema` 的中文说明（例如「点按：开启时，窗口内自动放行、窗口外每次确认；关闭时本插件不拦截点按」）。
- 面板需要 DSH Go 2.3.3+ 的原生面板桥接（`package.json` 的 `dshGo.contributes.panels`）；旧版 App 没有面板入口时，直接编辑设置 JSON 或 `cordis.patch.yml` 即可。
- 旧版扁平配置、旧预览的 `main.<mode>` / `shell.<mode>` 嵌套配置在对应字段缺失时仍作为兼容回退读取；旧 `gateSimulate: false` 等价迁移为七类普通模拟动作全部关闭。
- 环境变量 `DSH_SCREEN_READ_CONFIRM_LOG`：默认 `$DSH_HOME/screen-read-confirm.log`（无 `DSH_HOME` 时为 `~/.dsh/screen-read-confirm.log`），记录 apply / 通知诊断日志。

在 DSH Go App 里打开「设置 › 插件 › 读屏授权确认 › 设置」即可使用自定义原生面板：顶部是「门禁开关」「Android Shell 开关」「流程期间模式」，下方是当前模式的「主门禁组」「模拟手机操控」「Android Shell 组」三个可折叠分组；改完点「保存并生效」。没有 App 面板入口时，也可直接编辑设置 JSON 或 `cordis.patch.yml` 中 `id: dsh-screen-read-confirm` 的 `config`，保存后热重载同样生效。

## 与 DSH Go 手机操控确认的关系

两套确认相互独立、不冲突，一前一后叠加：本插件在引擎侧、工具调用发给 App 之前判定；通过后才轮到 DSH Go 原生的手机操控确认。「每次都询问」时可能在通过本插件授权卡后再弹一张 App 原生确认卡（双重确认）；两边各自的免确认设置互不绕过；计时各管各的（插件读屏窗口按配置的 1–30 分钟空闲过期）。

## 已知局限

- 删除与卸载类识别是启发式的：覆盖参数关键词、上一屏快照 `⚠` 标记与元素文字、删除键、删除后确认对话框的待确认状态；识别不了非对话框场景下的纯坐标点击（`tap_xy` 只有 x/y）、无文字/无描述图标按钮（包括无文字图标的「卸载」按钮）。输入框里输入含「删除/clear」等词也会保守弹卡。
- `sense_now` 被允许 watch 后，它后台自动唤醒/推送不经过 `pre-execute`，插件拦不住。
- `android_shell` 的命令分类是启发式的：识别 `screencap`、`uiautomator dump`、`input …`、`am start`、`pm uninstall`、`input keyevent` 删除键等常见写法（支持 `sh -c` / `su -c` 拆内层），识别不了的一律每次确认，不会默默放行；Android 侧逐条原生确认仍然保留。
- 通知是放行之后的提醒（模拟操作每次成功一次、新开窗一次），不是事前提问；引擎侧只看到「允许」，分不清手点「允许本次」还是自动放行。
- 只支持带 profile 的本机引擎，远程主机或非 profile 运行不生效。

## 更新与发布（维护者）

发布通过 GitHub Actions + npm Trusted Publishing（OIDC）完成，不需要在本机保存 npm token。

首次启用（只需一次）：在 npm 包设置 → Trusted Publisher 添加 GitHub Actions 连接：User `SofyNelly`、Repository `dsh-screen-read-confirm`、Workflow filename `release.yml`；Allowed actions 只勾选 `npm stage publish`。配置后须在 2 天内完成一次成功发布以激活。

1. 同步并修改代码、文档：`git pull --rebase`，改 `index.mjs` / 文档。
2. 更新 `package.json` 的 `version` 与 `CHANGELOG.md`，运行 `npm test` 和 `npm run pack:check`。
3. 提交并推送，再打与 `package.json` 完全一致的标签：`git push origin main && git tag vX.Y.Z && git push origin vX.Y.Z`。
4. 标签推送后，`.github/workflows/release.yml` 会验证标签与版本一致、运行测试，并通过 OIDC 执行 `npm stage publish`。
5. 在任意能完成 npm 2FA 的设备上打开 https://www.npmjs.com/settings/~/staged-packages 批准该版本；批准后版本才正式可安装。用 `npm view dsh-screen-read-confirm@X.Y.Z` 确认。
6. 官方市场：首次上架向 `ccch1mneyyy/dsh-go-market` 提一个只改 `plugins/dsh-screen-read-confirm.json` 的 PR；已有条目后，`Watch npm upgrades` 会自动提版本更新 PR（可能有延迟），急用可手动更新该文件里的 `version`。
7. 可选：向 `awesome-dsh-plugin/awesome-dsh-plugin` 提条目；仓库需有 `dsh-plugin` 话题且创建满 1 天。

多设备协作：平板是主设备（主要改代码、推送与 npm 2FA 审批），手机是辅助设备（协助改代码、推送与安装验证）。GitHub 是唯一代码源，npm 是唯一安装源；切换设备前先 push，另一端先 `git pull --rebase`；不要同步 `.dsh`、`node_modules` 或 `.npmrc`，每台设备各自登录 GitHub / npm。完整流程与当前状态快照见 [`docs/跨设备协作.md`](docs/跨设备协作.md)。0.1.6 正式版已发布。

## 0.1.6 自定义设置面板（0.1.6-preview.9）

- 试验自定义 `dshGo` 原生设置面板：`package.json` 新增 `dshGo.contributes.panels`，面板 id `settings`，入口同时放在插件详情（`plugin`）和功能列表（`features`）；旧的自动 `Config` 说明页不再导出，设置页完全由插件提供视图与数据、DSH Go 原生渲染。
- 面板顶部为「门禁开关」「Android Shell 开关」「流程期间模式」；下方只显示当前模式的「主门禁组」「模拟手机操控」「Android Shell 组」三个可折叠分组，改完点「保存并生效」。关闭 Android Shell 开关后面板立即隐藏该组。
- 设置保存到 `$DSH_HOME/screen-read-confirm-config.json`（可用 `DSH_SCREEN_READ_CONFIRM_CONFIG` 覆盖路径；终端可直接编辑，保存后热重载）；`window` 与 `turn` 两套值仍独立保存。
- 保存动作会明确提示结果：成功显示「保存成功，设置已生效」；校验或写入失败显示「保存失败：」，并在提示中给出失败原因（单行最多 40 字）。保存失败不会刷新设置或改变当前生效配置。
- App 对同一插件的 toast 有 2 秒节流；保存结果同时写入面板顶部的常驻提示条（成功为绿色、失败为红色/黄色），连续点击保存也能看到最新结果，成功/失败都会刷新面板以显示该提示。
- 已验证：42 项测试通过，`dsh-go-plugin` 检查器（`--app 2.3.3`）通过。预览版不发 npm、不打标签。

## 0.1.6 预览设置补充（0.1.6-preview.7）

- **生效范围**：本插件的判定、授权卡与通知只在 DSH Go 读屏流程期间生效。流程外的读屏请求会先确认（流程入口），其余手机操作直接放行；流程期间内按各操作规则处理。
- **流程期间模式 `flowMode`**：`window`（默认）流程与读屏窗口同寿命，读屏成功进入流程、换来源或空闲超时结束；`turn` 流程持续到本回合结束（会话 `turn/end` 事件），不受空闲超时影响。
- **配置结构**：顶层 `enabled`（门禁开关）、`shellEnabled`（Android Shell 开关）、`flowMode`；主门禁组、模拟手机操控、Android Shell 组分别用顶层字段 `mainWindow/mainTurn`、`simulateWindow/simulateTurn`、`shellWindow/shellTurn` 保存 window / turn 两套独立配置，运行时只取 `flowMode` 对应的一套。
- **Android Shell 独立参数组**：`shellEnabled` 关闭时隐藏 Android Shell 组并停止本插件对 `android_shell` 的拦截；各模式内的 `shellGateRead`、`shellGateSimulate`、`shellGateOpen`、`shellGateUninstall`、`shellGateDestructive`、`shellUnknownAsk`、`shellNotify` 与主门禁参数互不影响。
- **路径脱敏**：授权卡说明行里的路径只保留「根路径/下级目录/…/上一级目录/当前名称」，层级不超过 4 段原样显示；URL 只显示协议与域名。
- **设置页显示范围**：App 设置页只显示当前 `flowMode` 下的分组，分组标题直接是「主门禁组」「模拟手机操控」「Android Shell 组」，不再带模式后缀；另一模式的分支由 `syncModeSchema` 标记为隐藏但仍保留在同一份 Config 中。切换 `flowMode` 并保存后，重新打开设置页即可看到新模式。
- **字段标题**：Android Shell 组内的字段标题已去掉「Shell 」前缀（只显示「读屏命令确认」「模拟命令确认」等）；「删除或清空前确认」使用短标题，避免回退为字段 key。DSH Go「说明」页里的 `A › B` 路径标题由 App 根据 schema 嵌套 key 拼接，保留分组卡片时插件层无法只显示 B；需要 App 侧改说明页显示规则，或接受把 schema 扁平化（会失去分组卡片）。
- **保存结果提示（preview.12–15）**：保存成功或失败时，提示同时显示在面板顶部和「保存并生效」按钮正上方，刷新后不用滑回顶部也能看到；之后任一设置字段改动，提示会自动隐藏（只 patch 状态数据、不 refresh 视图，因此不会重载页面，也不会丢未保存草稿）。保存结果不再额外返回 toast，避免 App 的 2 秒 toast 节流提示；无提示时的 onChange 返回空效果数组，避免「动作格式不对」违规。

## 开发

```sh
npm test          # 单元测试（node --test）
npm run pack:check  # 查看 npm 包会包含哪些文件
```

目录：`index.mjs` 插件入口，`cordis.patch.yml` 组合包补丁，`test.mjs` 单测，`docs/全流程逻辑.md` 详细逻辑，`docs/跨设备协作.md` 多设备协作与发布状态。

## 许可

MIT © 2026 SofyNelly
