# dsh-screen-read-confirm

DSH 读屏门禁：DSH 发起手机读屏前先弹出授权确认卡（允许一次 / 拒绝）；读屏窗口内放行纯读屏与普通模拟操作，打开应用与删除/清空类操作每次都确认；读屏开窗与模拟操作会通过手机通知栏提醒。

- 版本：0.1.2
- 许可：MIT
- 适用：DeepSeek Harness（Cordis）`>=0.3.0-rc.2 <0.4.0-0` + DSH Go 手机操控 MCP 工具

## 它做什么

作为一个 Cordis 插件注册在引擎的 `tools/pre-execute` 与 `tools/result` 上，在 DSH 把工具调用发给手机之前先判一次：

- 会话内没有有效的「读屏窗口」时，任何读屏调用先返回 `ask`，由 DSH 审批服务弹授权卡。
- 读屏窗口（同一来源、空闲 15 分钟滑动过期）内：
  - 纯读屏（`screen`/`collect`/`sense_now`/`video_index` 读屏 action 等）→ 放行，不重复弹卡、不重复通知；
  - 普通模拟操作（`tap`/`tap_xy`/`scroll`/`type`/`key` 等）→ 放行，每次成功后通知栏提醒一次；
  - 打开应用/链接（`open`，或 `run` 含 `do: 'open'`）→ 每次都要确认；
  - 删除/清空类操作（关键词、删除键、`⚠` 元素、上一屏快照按 `id` 还原、删除后确认对话框里的「确定」）→ 每次都要确认。
- 切换读屏来源（手机屏幕 / `sense_now` 各来源 / `video_index`）重新弹卡；按会话隔离。
- 同一个 `run` 里同时有打开和删除步骤时按删除处理；有打开和普通模拟步骤时按打开处理。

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

| 项 | 默认 | 说明 |
| --- | --- | --- |
| `config.enabled`（insert 段内） | `true` | `false` 时插件不注册任何监听（等同停用） |
| 环境变量 `DSH_SCREEN_READ_CONFIRM_LOG` | `$DSH_HOME/screen-read-confirm.log`（无 `DSH_HOME` 时为 `~/.dsh/screen-read-confirm.log`） | 通知诊断日志路径，记录每次 apply / 通知结果 |

## 与 DSH Go 手机操控确认的关系

两套确认相互独立、不冲突，一前一后叠加：本插件在引擎侧、工具调用发给 App 之前判定；通过后才轮到 DSH Go 原生的手机操控确认。「每次都询问」时可能在通过本插件授权卡后再弹一张 App 原生确认卡（双重确认）；两边各自的免确认设置互不绕过；计时各管各的（插件窗口 15 分钟滑动过期）。

## 已知局限

- 删除类识别是启发式的：覆盖参数关键词、上一屏快照 `⚠` 标记与元素文字、删除键、删除后确认对话框的待确认状态；识别不了非对话框场景下的纯坐标点击（`tap_xy` 只有 x/y）、无文字/无描述图标按钮。输入框里输入含「删除/clear」等词也会保守弹卡。
- `sense_now` 被允许 watch 后，它后台自动唤醒/推送不经过 `pre-execute`，插件拦不住。
- `android_shell` 的 `rm` 等命令不经过本门禁（Android 侧自身逐条原生确认）。
- 通知是放行之后的提醒（模拟操作每次成功一次、新开窗一次），不是事前提问；引擎侧只看到「允许」，分不清手点「允许本次」还是自动放行。
- 只支持带 profile 的本机引擎，远程主机或非 profile 运行不生效。

## 更新与发布（维护者）

1. 修改 `index.mjs` / 文档，`npm test` 全过。
2. 更新 `package.json` 的 `version` 与 `CHANGELOG.md`。
3. 提交并推送，打标签 `git tag vX.Y.Z && git push --tags`。
4. 首次发布前先登录官方源：`npm login --registry=https://registry.npmjs.org`，确认 `npm whoami --registry=https://registry.npmjs.org`；然后执行 `npm publish`（`package.json` 的 `publishConfig` 已固定官方 npm registry）。
5. 打标签并推送：`git tag vX.Y.Z && git push --tags`。
6. 上架/升级到 DSH Go 官方插件市场：向 `ccch1mneyyy/dsh-go-market` 提一个只改 `plugins/dsh-screen-read-confirm.json` 的 PR，版本号填 npm 上的精确版本；自动检查通过后合并，10–20 分钟内生效。
7. 可选：向 `awesome-dsh-plugin/awesome-dsh-plugin` 提条目，仓库加 `dsh-plugin` 话题。

## 开发

```sh
npm test          # 单元测试（node --test）
npm run pack:check  # 查看 npm 包会包含哪些文件
```

目录：`index.mjs` 插件入口，`cordis.patch.yml` 组合包补丁，`test.mjs` 单测，`docs/全流程逻辑.md` 详细逻辑。

## 许可

MIT © 2026 SofyNelly
