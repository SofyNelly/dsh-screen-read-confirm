/**
 * dsh-screen-read-confirm
 * DSH 发起读屏前弹出授权确认卡（「允许一次 / 拒绝」）。
 *
 * 规则：
 * - 生效范围：本插件的判定、授权卡与通知只在 DSH Go 读屏流程期间生效；流程外只拦截读屏请求本身（流程入口）。
 * - 流程期间两种模式（flowMode）：
 *   - window（默认）：流程 = 自有读屏窗口（读屏成功后开窗，空闲超时或切换来源即结束）；
 *   - turn：流程 = 本轮第一次读屏成功后起，到该轮 turn/end 或空闲超时（先到者为准）。
 * - 读屏前必须确认：流程外或读屏窗口失效时，读屏工具调用先返回 { kind: 'ask' }。
 * - 读屏窗口（同一来源、空闲 15 分钟内有效）内按操作类型区别处理：
 *   - 纯读屏 → 直接放行，不提醒；
 *   - 模拟用户操作（点按、滑动、滚动、输入、按键）→ 直接放行，成功后通知栏提醒；
 *   - 打开应用/链接 → 仍需授权确认，每次弹卡；
 *   - 删除/清空类破坏性操作（关键词、删除键、屏幕快照里的敏感/删除元素、
 *     以及删除操作后确认对话框里的「确定」）→ 仍需授权确认，每次弹卡；
 *   - 卸载应用 → 独立 uninstall 类型，界面与 android_shell 卸载命令统一每次确认；
 *   - android_shell → 归 phone 来源，使用独立的 shell 配置组（shellEnabled / shellGate* / shellUnknownAsk / shellNotify）：
 *     读屏/模拟/打开/卸载/删除类命令按各自规则，未知或复合命令每次确认；只有读屏与模拟成功会续窗（shellNotify 控制其通知）。
 * - 空闲 15 分钟（滑动过期）后窗口失效，下一次读屏重新弹卡；切换读屏来源重新弹卡。
 * - 读屏成功开窗或窗口内模拟用户操作时，通过手机通知栏提醒。
 */

import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import Schema from '@deepseek-ai/schemastery'

export const name = 'dsh-screen-read-confirm'

/** 通知需要调用 ctx.tools.execute；不声明 inject 时访问 ctx.tools 会直接失败。 */
export const inject = ['tools']

/** 读屏窗口的空闲超时：15 分钟。 */
export const IDLE_TIMEOUT_MS = 15 * 60 * 1000

/** 读屏窗口默认空闲分钟数。 */
export const DEFAULT_WINDOW_MINUTES = 15

export const MAX_WINDOW_MINUTES = 30

/** 自定义设置面板保存的配置路径；终端可直接编辑这一份 JSON（保存后热重载）。 */
export function settingsFile() {
  return process.env.DSH_SCREEN_READ_CONFIRM_CONFIG
    || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'screen-read-confirm-config.json')
}

export const DEFAULT_FLOW_MODE = 'window'

export const FLOW_MODES = Object.freeze(['window', 'turn'])

/** 普通模拟动作的独立开关：读屏窗口内自动放行，窗口外确认；关闭则本插件不拦截该动作。 */
export const SIMULATE_FEATURE_KEYS = Object.freeze([
  'simulateTap',      // 点按
  'simulateLongPress', // 长按
  'simulateTapXY',    // 坐标点按
  'simulateSwipe',    // 滑动
  'simulateScroll',   // 滚动
  'simulateType',     // 文字输入
  'simulateKey',      // 按键
])

/** 功能开关默认值：全部沿用 0.1.5 的行为。 */
export const DEFAULT_FEATURES = Object.freeze({
  gateRead: true,
  gateOpen: true,
  gateDestructive: true,
  autoWindow: true,
  simulateTap: true,
  simulateLongPress: true,
  simulateTapXY: true,
  simulateSwipe: true,
  simulateScroll: true,
  simulateType: true,
  simulateKey: true,
  notify: true,
  localizeTitles: true,
  shellEnabled: true,
  shellGateRead: true,
  shellGateSimulate: true,
  shellGateOpen: true,
  shellGateUninstall: true,
  shellGateDestructive: true,
  shellUnknownAsk: true,
  shellNotify: true,
})

/** 设置结构与默认值；自定义 dshGo 面板和旧配置兼容都使用这一份定义。 */
function simulateSchema() {
  return Schema.object({
    simulateTap: Schema.boolean().default(true).description({ zh: '点按：开启时，窗口内自动放行、窗口外每次确认；关闭时本插件不拦截点按', en: 'Tap: when on, auto-allowed inside a read window and confirmed outside; when off, this plugin does not intercept taps' }),
    simulateLongPress: Schema.boolean().default(true).description({ zh: '长按：开启时，窗口内自动放行、窗口外每次确认；关闭时本插件不拦截长按', en: 'Long-press: when on, auto-allowed inside a read window and confirmed outside; when off, this plugin does not intercept long presses' }),
    simulateTapXY: Schema.boolean().default(true).description({ zh: '坐标点按：开启时，窗口内自动放行、窗口外每次确认；关闭时本插件不拦截坐标点按', en: 'Coordinate tap: when on, auto-allowed inside a read window and confirmed outside; when off, this plugin does not intercept coordinate taps' }),
    simulateSwipe: Schema.boolean().default(true).description({ zh: '滑动：开启时，窗口内自动放行、窗口外每次确认；关闭时本插件不拦截滑动', en: 'Swipe: when on, auto-allowed inside a read window and confirmed outside; when off, this plugin does not intercept swipes' }),
    simulateScroll: Schema.boolean().default(true).description({ zh: '滚动：开启时，窗口内自动放行、窗口外每次确认；关闭时本插件不拦截滚动', en: 'Scroll: when on, auto-allowed inside a read window and confirmed outside; when off, this plugin does not intercept scrolls' }),
    simulateType: Schema.boolean().default(true).description({ zh: '文字输入：开启时，窗口内自动放行、窗口外每次确认；关闭时本插件不拦截文字输入', en: 'Text input: when on, auto-allowed inside a read window and confirmed outside; when off, this plugin does not intercept text input' }),
    simulateKey: Schema.boolean().default(true).description({ zh: '按键：开启时，窗口内自动放行、窗口外每次确认；关闭时本插件不拦截按键', en: 'Key press: when on, auto-allowed inside a read window and confirmed outside; when off, this plugin does not intercept key presses' }),
  })
}

function mainModeSchema(modeDescription) {
  return Schema.object({
    gateRead: Schema.boolean().default(true).description({ zh: '读屏前确认：开启时，没有有效读屏窗口的读屏请求要先经过本插件确认；关闭时读屏请求直接放行', en: "Confirm before reading: when on, screen reads without an active read window need this plugin's approval; when off, reads pass directly" }),
    autoWindow: Schema.boolean().default(true).description({ zh: '读屏窗口：开启后，只有读屏成功完成才会开启窗口；窗口内已启用的模拟动作自动放行，窗口外每次确认；窗口内的读屏和已启用的模拟动作会刷新空闲时长。关闭后不开窗，已启用的模拟动作每次都需确认', en: 'Read window: when on, only a successful screen read opens the window; enabled simulated actions pass inside the window and need approval outside it; reads and enabled simulated actions inside refresh the idle timer. When off, no window opens and enabled simulated actions need approval every time' }),
    gateOpen: Schema.boolean().default(true).description({ zh: '打开应用或链接前确认：开启时每次都需本插件确认（窗口内也要）；关闭时本插件不拦截', en: 'Confirm before opening apps or links: when on, this plugin asks every time, even inside a read window; when off, it does not intercept' }),
    gateDestructive: Schema.boolean().default(true).description({ zh: '删除或清空前确认：删除、清空、卸载或未知 Shell 命令前本插件都会先确认；开启时每次确认（窗口内也要）；关闭时不拦截', en: 'Confirm before delete or clear: this plugin asks before deleting, clearing, uninstalling, or running an unknown shell command; when on, every time, even inside a read window; when off, not intercepted' }),
    windowMinutes: Schema.number().min(1).max(MAX_WINDOW_MINUTES).default(DEFAULT_WINDOW_MINUTES).description({ zh: '读屏窗口空闲时长：1–30 分钟，默认 15 分钟；没有新活动超过该时长后窗口失效', en: 'Read window idle timeout: 1–30 minutes, default 15; the window expires after this long without activity' }),
    notify: Schema.boolean().default(true).description({ zh: '手机通知：开启时，新开读屏窗口或窗口内模拟动作成功后发通知；关闭时只停通知，不影响确认和窗口', en: 'Phone notifications: when on, notify when a read window opens or a simulated action succeeds inside the window; when off, only notifications stop' }),
    localizeTitles: Schema.boolean().default(true).description({ zh: '审批卡标题中文译名：开启时标题里的工具名显示中文译名；关闭时显示原始工具名', en: 'Chinese approval titles: when on, tool names in approval titles are shown in Chinese; when off, raw tool names are shown' }),
  }).description(modeDescription)
}

function shellModeSchema(modeDescription) {
  return Schema.object({
    shellGateRead: Schema.boolean().default(true).description({ zh: '读屏命令确认：开启时，流程外的读屏类命令与读屏窗口失效时需确认（与手机读屏共用窗口）；关闭时放行', en: 'Confirm read commands: when on, read commands outside the flow or after the window expires need approval (shares the phone read window); when off, they pass' }),
    shellGateSimulate: Schema.boolean().default(true).description({ zh: '模拟命令确认：开启时，读屏窗口内自动放行并续窗，窗口外（turn 流程内）每次确认；关闭时不拦截', en: 'Confirm simulated commands: when on, auto-allowed inside the read window and confirmed outside it (within a turn flow); when off, not intercepted' }),
    shellGateOpen: Schema.boolean().default(true).description({ zh: '打开应用/链接命令确认：开启时每次确认；关闭时不拦截', en: 'Confirm open-app/link commands: when on, asked every time; when off, not intercepted' }),
    shellGateUninstall: Schema.boolean().default(true).description({ zh: '卸载命令确认：开启时每次确认；关闭时不拦截', en: 'Confirm uninstall commands: when on, asked every time; when off, not intercepted' }),
    shellGateDestructive: Schema.boolean().default(true).description({ zh: '删除/清空命令确认：开启时每次确认；关闭时不拦截', en: 'Confirm delete/clear commands: when on, asked every time; when off, not intercepted' }),
    shellUnknownAsk: Schema.boolean().default(true).description({ zh: '未知或复合命令确认：开启时每次确认；关闭时不拦截', en: 'Confirm unknown or compound commands: when on, asked every time; when off, not intercepted' }),
    shellNotify: Schema.boolean().default(true).description({ zh: '手机通知：开启时，Shell 读屏开窗或模拟命令成功后发通知；关闭时只停 Shell 通知', en: 'Phone notifications: when on, notify when a shell read opens the window or a shell simulate command succeeds; when off, only shell notifications stop' }),
  }).description(modeDescription)
}

export const SettingsSchema = Schema.object({
  enabled: Schema.boolean().default(true).description({ zh: '门禁开关：关闭后本插件不弹提示、不开读屏窗口、不发通知，也不改审批卡标题', en: 'Gate switch: when off, the plugin shows no approval cards, opens no read windows, sends no notifications, and does not rename approval titles' }),
  shellEnabled: Schema.boolean().default(true).description({ zh: 'Android Shell 开关：关闭后隐藏 Android Shell 组，本插件也不拦截 android_shell 命令（不弹卡、不续窗、不通知）', en: 'Android Shell switch: when off, hides the Android Shell group and the plugin does not intercept android_shell commands at all' }),
  flowMode: Schema.union([Schema.const('window'), Schema.const('turn')]).default(DEFAULT_FLOW_MODE).description({ zh: '流程期间模式：window（默认）= 读屏窗口期间，读屏成功开窗，空闲超时或切换来源结束；turn = 本轮第一次读屏成功后起，到本回合结束或空闲超时（先到者为准）。流程外只拦截读屏请求', en: 'Flow period mode: window (default) = while the read window lasts (opened by a successful read, ends after idle timeout or source switch); turn = from the first successful read in a turn until turn end or idle timeout, whichever first. Outside the flow only screen reads are gated' }),
  mainWindow: mainModeSchema({ zh: '主门禁组：管理读屏、读屏窗口、打开应用/链接、删除/清空、通知与标题译名', en: 'Main gate group: screen reads, read window, open app/link, delete/clear, notifications, and approval titles' }),
  simulateWindow: simulateSchema().description({ zh: '模拟手机操控：七项普通模拟动作各自开关；窗口内自动放行、窗口外每次确认；关闭某项后本插件不拦截该动作', en: 'Simulated phone controls: individual switches for the seven normal simulated actions; auto-allowed inside a read window and confirmed outside it; off means this plugin does not intercept that action' }),
  shellWindow: shellModeSchema({ zh: 'Android Shell 组：管理 android_shell 命令的读屏、模拟、打开、卸载、删除/清空与未知命令开关', en: 'Android Shell group: screen-read, simulate, open, uninstall, delete/clear, and unknown-command switches for android_shell' }),
  mainTurn: mainModeSchema({ zh: '主门禁组：管理读屏、读屏窗口、打开应用/链接、删除/清空、通知与标题译名', en: 'Main gate group: screen reads, read window, open app/link, delete/clear, notifications, and approval titles' }),
  simulateTurn: simulateSchema().description({ zh: '模拟手机操控：七项普通模拟动作各自开关；窗口内自动放行、窗口外每次确认；关闭某项后本插件不拦截该动作', en: 'Simulated phone controls: individual switches for the seven normal simulated actions; auto-allowed inside a read window and confirmed outside it; off means this plugin does not intercept that action' }),
  shellTurn: shellModeSchema({ zh: 'Android Shell 组：管理 android_shell 命令的读屏、模拟、打开、卸载、删除/清空与未知命令开关', en: 'Android Shell group: screen-read, simulate, open, uninstall, delete/clear, and unknown-command switches for android_shell' }),
})

function modeSection(config, group, mode) {
  const directKey = group === 'main'
    ? (mode === 'window' ? 'mainWindow' : 'mainTurn')
    : (mode === 'window' ? 'shellWindow' : 'shellTurn')
  const direct = config && typeof config === 'object' ? config[directKey] : undefined
  if (direct && typeof direct === 'object') return direct
  const legacy = config && typeof config === 'object' ? config[group]?.[mode] : undefined
  return legacy && typeof legacy === 'object' ? legacy : {}
}

function hasOwn(object, key) {
  return Boolean(object && Object.prototype.hasOwnProperty.call(object, key))
}

/** 兼容未在 profile 中显式配置的新字段与旧版扁平配置：缺省保持开启；旧预览的 gateSimulate:false 映射为各动作关闭。 */
export function resolveFeatures(config = {}, mode = resolveFlowMode(config)) {
  const input = config && typeof config === 'object' ? config : {}
  const activeMode = FLOW_MODES.includes(mode) ? mode : resolveFlowMode(input)
  const main = modeSection(input, 'main', activeMode)
  const shell = modeSection(input, 'shell', activeMode)
  const directSimulate = activeMode === 'window' ? input.simulateWindow : input.simulateTurn
  const simulate = directSimulate && typeof directSimulate === 'object'
    ? directSimulate
    : (main.simulate && typeof main.simulate === 'object' ? main.simulate : {})
  const bool = (nested, key, fallback = true) => {
    if (hasOwn(nested, key)) return nested[key] !== false
    if (hasOwn(input, key)) return input[key] !== false
    return fallback
  }
  const simulateFlag = (key) => {
    if (hasOwn(simulate, key)) return simulate[key] !== false
    if (hasOwn(input, key)) return input[key] !== false
    if (input.gateSimulate === false) return false
    return true
  }
  return {
    gateRead: bool(main, 'gateRead'),
    gateOpen: bool(main, 'gateOpen'),
    gateDestructive: bool(main, 'gateDestructive'),
    autoWindow: bool(main, 'autoWindow'),
    simulateTap: simulateFlag('simulateTap'),
    simulateLongPress: simulateFlag('simulateLongPress'),
    simulateTapXY: simulateFlag('simulateTapXY'),
    simulateSwipe: simulateFlag('simulateSwipe'),
    simulateScroll: simulateFlag('simulateScroll'),
    simulateType: simulateFlag('simulateType'),
    simulateKey: simulateFlag('simulateKey'),
    notify: bool(main, 'notify'),
    localizeTitles: bool(main, 'localizeTitles'),
    shellEnabled: hasOwn(input, 'shellEnabled')
      ? input.shellEnabled !== false
      : (hasOwn(shell, 'shellEnabled') ? shell.shellEnabled !== false : true),
    shellGateRead: bool(shell, 'shellGateRead'),
    shellGateSimulate: bool(shell, 'shellGateSimulate'),
    shellGateOpen: bool(shell, 'shellGateOpen'),
    shellGateUninstall: bool(shell, 'shellGateUninstall'),
    shellGateDestructive: bool(shell, 'shellGateDestructive'),
    shellUnknownAsk: bool(shell, 'shellUnknownAsk'),
    shellNotify: bool(shell, 'shellNotify'),
  }
}

/** 读取流程期间模式；未配置或非法值退回 window。 */
export function resolveFlowMode(config = {}) {
  return FLOW_MODES.includes(config?.flowMode) ? config.flowMode : DEFAULT_FLOW_MODE
}

/** 读取配置里的读屏窗口分钟数；非法值退回默认 15 分钟。 */
export function windowMinutesOf(config = {}, mode = resolveFlowMode(config)) {
  const activeMode = FLOW_MODES.includes(mode) ? mode : resolveFlowMode(config)
  const main = modeSection(config, 'main', activeMode)
  const minutes = Number(hasOwn(main, 'windowMinutes') ? main.windowMinutes : config?.windowMinutes)
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_WINDOW_MINUTES) return DEFAULT_WINDOW_MINUTES
  return Math.round(minutes)
}

function timeoutMsOf(config = {}, mode = resolveFlowMode(config)) {
  return windowMinutesOf(config, mode) * 60 * 1000
}

function simulateGateEnabled(features, simulateKeys) {
  return simulateKeys.length === 0 || simulateKeys.some((key) => features[key] === true)
}

function isGatedOperation(features, kind, simulateKeys = []) {
  switch (kind) {
    case 'read': return features.gateRead
    case 'simulate': return simulateGateEnabled(features, simulateKeys)
    case 'open': return features.gateOpen
    case 'destructive': return features.gateDestructive
    case 'uninstall': return features.gateDestructive
    case 'shell': return features.gateDestructive
    default: return false
  }
}

/** Android Shell 边界 3 独立门禁判断（不复用主流程参数）。 */
export function isShellGatedOperation(features, kind) {
  switch (kind) {
    case 'read': return features.shellGateRead === true
    case 'simulate': return features.shellGateSimulate === true
    case 'open': return features.shellGateOpen === true
    case 'uninstall': return features.shellGateUninstall === true
    case 'destructive': return features.shellGateDestructive === true
    case 'shell': return features.shellUnknownAsk === true
    default: return false
  }
}

/** 通知工具（手机操控 MCP 的 notify），由 App 弹到通知栏。 */
export const NOTIFY_TOOL = 'mcp__phone__notify'

/** 发通知的等待上限；通知只是提醒，失败不能影响读屏。 */
export const NOTIFY_TIMEOUT_MS = 5000

/** 通知调用的诊断日志：每次尝试发通知都记一行，便于排查通知没出现的原因。默认写到 $DSH_HOME（或 ~/.dsh）下，可用 DSH_SCREEN_READ_CONFIRM_LOG 覆盖。 */
export const NOTIFY_LOG = process.env.DSH_SCREEN_READ_CONFIRM_LOG || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'screen-read-confirm.log')

function defaultLog(line) {
  try {
    appendFileSync(NOTIFY_LOG, `${new Date().toISOString()} ${line}\n`)
  } catch {
    // 日志失败不影响读屏
  }
}

/** 手机操控里会读屏或返回新屏幕的工具（mcp__phone__<工具名>）。 */
export const SCREEN_READING_TOOLS = new Set([
  'screen',   // 读当前屏幕
  'collect',  // 自动滚动列表并收集屏幕条目（工具标记为只读）
  'run',      // 计划步骤里的 read / 截图 / 模拟操作
  'tap',      // 点按后返回新屏幕
  'tap_xy',   // 坐标手势后返回屏幕
  'scroll',   // 滚动后返回新屏幕
  'type',     // 输入后回读屏幕
  'key',      // 按键后返回新屏幕
  'open',     // 打开应用/链接并读取屏幕
  'android_shell', // Android Shell 命令（读屏/模拟/打开/卸载按命令分类）
])

/** sense_now 里会返回画面或开始采集的 action（action 省略时默认 watch）。 */
const SENSE_NOW_READING_ACTIONS = new Set(['watch', 'peek', 'start'])

/** video_index 里会采集屏幕画面的 action。 */
const VIDEO_INDEX_READING_ACTIONS = new Set(['live_capture', 'capture_start'])

/** run 步骤里属于「模拟用户操作」的 do 类型。 */
const SIMULATE_STEPS = new Set(['tap', 'type', 'scroll', 'key'])

const STEP_LABELS = { tap: '点按', type: '文字输入', scroll: '滚动', key: '按键' }

/** 删除/清空类操作的关键词（中英文界面）。命中即升级为 destructive，窗口内也要确认。 */
export const DESTRUCTIVE_TEXT = /删除|删掉|删去|清空|清除|清理全部|移除|卸载|卸装|重置|格式化|恢复出厂|抹除|抹掉|抹去|销毁|丢弃|剪切|剪下|放弃修改|放弃更改|覆盖原|移入回收站|注销|退出登录|退出账号|退登|\b(?:delete|remove|clear|erase|uninstall|reset|format|wipe|logoff|logout|discard|purge|trash|recycle|overwrite|destroy|cut)\b/i

/** 卸载类操作（界面按钮与 shell 卸载命令统一归为 uninstall）。 */
export const UNINSTALL_TEXT = /卸载|卸装|\buninstall\b/i

/** 表示取消/关闭的按钮文字；删除确认对话框里点它不算破坏性操作。 */
const CANCEL_TEXT = /取消|关闭|返回|放弃|不保存|取消操作|(?:^|[^a-z])(?:no|cancel|close|dismiss)(?:[^a-z]|$)/i

/** 删除类按键名（key 工具参数）。 */
export const DESTRUCTIVE_KEY = /backspace|delete|forward_del|forwarddel|keycode_del|^del$|^clear$|^erase$|^rubout$|^keycode_67$|删除/i

const PHONE_PREFIX = 'mcp__phone__'

function actionOf(args) {
  const action = args?.action
  return typeof action === 'string' ? action.toLowerCase() : undefined
}

function stringOf(value) {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** 收集一个参数值里所有的字符串（对象/数组递归展开）。 */
function collectStrings(value, out = []) {
  if (typeof value === 'string') {
    if (value.length > 0) out.push(value)
    return out
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out)
    return out
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, out)
  }
  return out
}

/** 参数里是否带有删除/清空类关键词（按钮文字、描述、输入文本等）。 */
export function looksDestructive(...values) {
  return values.some((value) => collectStrings(value).some((text) => DESTRUCTIVE_TEXT.test(text)))
}

/** 按键是否属于删除类按键。 */
export function isDestructiveKey(key) {
  if (typeof key !== 'string') return false
  return DESTRUCTIVE_KEY.test(key.trim())
}

/** 从工具结果里取出文本内容（result.content 可能是字符串或文本块数组）。 */
function resultText(result) {
  const content = result?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((block) => (typeof block === 'string' ? block : typeof block?.text === 'string' ? block.text : '')).join('\n')
}

/**
 * 解析手机工具返回的「屏幕 sNN·...」文本：屏幕编号、[编号] 元素文字与 ⚠ 敏感标记。
 * 遇到截图后的「本机文字区域」就停止，避免把 OCR 副本当成元素。
 */
export function parseScreenText(text) {
  if (typeof text !== 'string') return null
  const elements = new Map()
  let screenId = null
  let reading = false
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trimEnd()
    const screenMatch = line.trim().match(/^屏幕\s+([sb]\d+)·/)
    if (screenMatch) {
      screenId = screenMatch[1]
      reading = true
      continue
    }
    if (!reading) continue
    if (/^本机文字区域/.test(line.trim())) break
    const match = line.match(/^\s*\+?\s*(⚠\uFE0F?)?\s*\[(\d+)\]\s*(.*)$/)
    if (!match) continue
    const label = match[3].replace(/(?:\s+@\d+,\d+)+$/, '').trim()
    elements.set(Number(match[2]), { label, warn: Boolean(match[1]) })
  }
  if (screenId === null) return null
  return { id: screenId, elements }
}

/** 屏幕上是否同时出现「取消」和「确定/确认」类按钮（删除确认对话框的特征）。 */
export function hasConfirmDialog(parsed) {
  if (!parsed || !(parsed.elements instanceof Map)) return false
  const text = [...parsed.elements.values()].map((element) => element.label).join('\n')
  const hasCancel = /取消|cancel/i.test(text)
  const hasConfirm = /确定|确认|继续|是$|^是\b|^好\b|移动|删除|清空|允许|同意|\b(?:ok|yes|confirm)\b/i.test(text)
  return hasCancel && hasConfirm
}

/** 根据屏幕快照把 [id] 还原成元素（文字 + ⚠ 标记）。 */
function elementFromState(state, id, screen) {
  if (!Number.isInteger(id) || !state || !(state.screens instanceof Map)) return undefined
  if (typeof screen === 'string' && screen) {
    const elements = state.screens.get(screen)
    return elements ? elements.get(id) : undefined
  }
  if (state.lastScreenId) {
    const elements = state.screens.get(state.lastScreenId)
    if (elements) return elements.get(id)
  }
  return undefined
}

function looksCancel(...values) {
  return collectStrings(values).some((text) => CANCEL_TEXT.test(text))
}

/** 参数里是否带有「卸载」字样。 */
export function looksUninstall(...values) {
  return collectStrings(values).some((text) => UNINSTALL_TEXT.test(text))
}

function runStepElement(step, state) {
  const on = step?.on
  if (on && typeof on === 'object' && Number.isInteger(on.id)) return elementFromState(state, on.id, on.screen)
  if (Number.isInteger(step?.id)) return elementFromState(state, step.id, step.screen)
  return undefined
}

/**
 * 返回这次调用的"读屏来源"标识；不是读屏调用则返回 null。
 * senseState.senseNowSource 记住 sense_now 先前生效的 source（它只在首次调用时生效）。
 */
export function sourceOf(toolName, args = {}, senseState = {}) {
  if (typeof toolName !== 'string') return null
  if (toolName.startsWith(PHONE_PREFIX)) {
    return SCREEN_READING_TOOLS.has(toolName.slice(PHONE_PREFIX.length)) ? 'phone' : null
  }
  if (toolName === 'sense_now') {
    if (!SENSE_NOW_READING_ACTIONS.has(actionOf(args) ?? 'watch')) return null
    const source = stringOf(args?.source)?.toLowerCase() ?? senseState.senseNowSource ?? 'screen'
    return `sense_now:${source}`
  }
  if (toolName === 'video_index') {
    const action = actionOf(args)
    return VIDEO_INDEX_READING_ACTIONS.has(action) ? `video_index:${action}` : null
  }
  return null
}

/** 是否是会读取屏幕的工具调用（不看窗口状态）。 */
export function isScreenReadingTool(toolName, args = {}) {
  return sourceOf(toolName, args, {}) !== null
}

/** 给读屏来源起一个能看懂的名字，用于通知文案。 */
export function sourceLabel(source) {
  switch (source) {
    case 'phone': return '手机屏幕'
    case 'sense_now:screen': return '桌面画面'
    case 'sense_now:obs': return 'OBS 画面'
    case 'sense_now:camera': return '摄像头'
    case 'sense_now:file': return '视频文件'
    case 'video_index:live_capture': return '屏幕采集（video_index）'
    case 'video_index:capture_start': return '截屏采集（video_index）'
    default: return String(source)
  }
}

/** 常见包名 → 可读应用名；未收录的包名原样显示。 */
export const APP_NAMES = {
  'zte.com.cn.filer': '文件管理',
  'zte.com.cn.alarmclock': '时钟',
  'com.android.settings': '设置',
  'com.android.documentsui': '文件',
  'com.android.chrome': 'Chrome',
  'bin.mt.plus': 'MT管理器',
  'com.benton.izukijs': 'Izuki',
}

const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/

/** 路径脱敏：保留根路径、下级目录、上一级目录与当前文件（夹）名，中间段用 … 代替；层级 ≤4 原样返回。 */
export function redactPath(token) {
  const raw = String(token ?? '')
  if (!raw) return raw
  const trailing = raw.endsWith('/')
  const absolute = raw.startsWith('/')
  const segs = raw.split('/').filter((s) => s !== '')
  if (segs.length <= 4) return raw
  const head = absolute ? `/${segs[0]}/${segs[1]}` : `${segs[0]}/${segs[1]}`
  const tail = `${segs[segs.length - 2]}/${segs[segs.length - 1]}`
  return `${head}/…/${tail}${trailing ? '/' : ''}`
}

/** 文本中的路径/URL 脱敏：URL 只留协议与域名；HTTP(S) 之外按普通文本处理。 */
export function redactPaths(text) {
  const raw = String(text ?? '')
  if (!raw) return raw
  const noUrls = raw.replace(/\b(?:https?|ftp):\/\/[^\s，。；）)」』]+/gi, (url) => {
    try {
      const parsed = new URL(url)
      return parsed.host ? `${parsed.protocol}//${parsed.host}` : url
    } catch {
      const m = url.match(/^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)/i)
      return m ? m[1] : url
    }
  })
  return noUrls.replace(/~?\/?[\p{L}\p{N}_.\-@]+(?:\/[\p{L}\p{N}_.\-@]+){2,}/gu, (token) => redactPath(token))
}

function shortDetail(text, max = 24) {
  const value = redactPaths(String(text ?? '').replace(/\s+/g, ' ').trim())
  if (!value) return ''
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function cleanElementLabel(label) {
  const value = String(label ?? '').replace(/^(?:按钮|文本|输入框|勾选框|复选框|列表|图标|文本区域)\s*/, '').trim()
  return value || String(label ?? '').trim()
}

/**
 * 打开应用/链接时给授权卡说明行用的详情：
 * app 优先可读应用名（未收录则显示原包名）；url 只显示协议+域名，解析不了显示「链接」。
 */
export function openDetail(args = {}) {
  const app = stringOf(args?.app)
  if (app) return APP_NAMES[app] ?? app
  const url = stringOf(args?.url)
  if (url) {
    try {
      const parsed = new URL(url)
      return parsed.host ? `${parsed.protocol}//${parsed.host}` : '链接'
    } catch {
      return '链接'
    }
  }
  return '应用或链接'
}

function openDetailFor(exec) {
  if (exec?.name === 'mcp__phone__open') return openDetail(exec.arguments)
  const steps = Array.isArray(exec?.arguments?.steps) ? exec.arguments.steps : []
  const step = steps.find((item) => item?.do === 'open')
  return step ? openDetail(step) : '应用或链接'
}

function runOperation(args, state) {
  const steps = Array.isArray(args?.steps) ? args.steps : []
  const pending = Boolean(state?.pendingDestructive)
  let hasOpen = false
  let reads = false
  let uninstall = false
  let destructive = false
  const labels = []
  for (const step of steps) {
    const action = typeof step?.do === 'string' ? step.do : undefined
    if (action === 'open') hasOpen = true
    if (action === 'read') reads = true
    if (action === 'key' && isDestructiveKey(step?.key)) destructive = true
    if (looksDestructive(step)) destructive = true
    if (action === 'tap' || action === 'long') {
      const element = runStepElement(step, state)
      if ((element && looksUninstall(element.label)) || looksUninstall(step)) uninstall = true
      if (element && (element.warn || looksDestructive(element.label))) destructive = true
      if (pending) {
        const cancel = looksCancel(step) || (element ? looksCancel(element.label) : false)
        if (!cancel) destructive = true
      }
    }
    if (pending && (action === 'tap_xy' || action === 'swipe')) destructive = true
    if (SIMULATE_STEPS.has(action)) labels.push(STEP_LABELS[action] ?? action)
  }
  const label = labels.length > 0 ? `多步操作（${[...new Set(labels)].join('、')}）` : '多步操作'
  const readMark = reads ? { reads: true } : {}
  if (uninstall) return { kind: 'uninstall', label: '卸载应用', ...readMark }
  if (destructive) return {
    kind: 'destructive',
    label,
    detail: labels.length > 0 ? `多步操作：${[...new Set(labels)].join('、')}` : '多步操作',
    ...readMark,
  }
  if (hasOpen) return { kind: 'open', label: '打开应用/链接', ...readMark }
  if (labels.length > 0) return { kind: 'simulate', label, ...readMark }
  return { kind: 'read', label: '多步读取' }
}

function shellTokens(segment) {
  return (String(segment).match(/"[^"]*"|'[^']*'|[^\s]+/g) ?? []).map((token) => token.replace(/^(['"])([\s\S]*)\1$/, '$2'))
}

function shellName(token) {
  return String(token ?? '').split('/').pop()
}

/** 拆出 Android Shell 命令里的每条简单命令（含 sh -c / su -c 包装）。 */
function shellCommands(command) {
  const out = []
  const visit = (text) => {
    for (const part of String(text ?? '').split(/\r?\n|;|&&|\|\||\|/)) {
      const segment = part.trim()
      if (!segment) continue
      const tokens = shellTokens(segment)
      const head = shellName(tokens[0])
      const cIndex = tokens.indexOf('-c')
      if ((head === 'sh' || head === 'bash' || head === 'su') && cIndex > 0) {
        visit(tokens.slice(cIndex + 1).join(' '))
        continue
      }
      out.push(segment)
    }
  }
  visit(command)
  return out
}

const KEYCODE_DELETE = /^(?:keycode_)?(?:67|112|del|delete|backspace|forward_del|keycode_del|keycode_forward_del)$/i

/** 对单条 shell 简单命令分类：read / simulate / open / uninstall / destructive / unknown。 */
function classifyShellSegment(segment) {
  const tokens = shellTokens(segment)
  if (tokens.length === 0) return { category: 'unknown' }
  let start = 0
  while (start < tokens.length - 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[start])) start += 1
  const command = shellName(tokens[start])
  const rest = tokens.slice(start + 1)
  if (command === 'screencap') return { category: 'read' }
  if (command === 'uiautomator' && rest[0] === 'dump') return { category: 'read' }
  if (command === 'pm' && rest[0] === 'uninstall') {
    return { category: 'uninstall', detail: rest.slice(1).find((token) => PACKAGE_NAME.test(token)) }
  }
  if (command === 'cmd' && rest[0] === 'package' && rest[1] === 'uninstall') {
    return { category: 'uninstall', detail: rest.slice(2).find((token) => PACKAGE_NAME.test(token)) }
  }
  if (command === 'input') {
    const sub = rest[0]
    if (sub === 'tap') return { category: 'simulate', action: 'simulateTap', label: '点按' }
    if (sub === 'swipe' || sub === 'draganddrop') return { category: 'simulate', action: 'simulateSwipe', label: '滑动' }
    if (sub === 'text') return { category: 'simulate', action: 'simulateType', label: '文字输入' }
    if (sub === 'keyevent') {
      const key = rest[1]
      if (isDestructiveKey(key) || KEYCODE_DELETE.test(String(key ?? ''))) return { category: 'destructive', detail: '删除类按键' }
      return { category: 'simulate', action: 'simulateKey', label: '按键' }
    }
    return { category: 'unknown' }
  }
  if (command === 'am' && (rest[0] === 'start' || rest[0] === 'start-activity')) {
    const index = rest.indexOf('-n')
    const target = index > 0 ? String(rest[index + 1] ?? '').split('/')[0] : ''
    return { category: 'open', detail: target ? (APP_NAMES[target] ?? target) : undefined }
  }
  return { category: 'unknown' }
}

function shellSummary(command) {
  const text = String(command ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return '未知命令'
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

/** 把 Android Shell 命令归为 读屏 / 模拟 / 打开 / 卸载 / 删除 / 未知（未知一律确认）。 */
export function shellOperation(command) {
  const results = shellCommands(command).map(classifyShellSegment)
  const uninstall = results.find((result) => result.category === 'uninstall')
  if (uninstall) return { kind: 'uninstall', label: '卸载应用', detail: uninstall.detail }
  if (results.some((result) => result.category === 'destructive')) {
    return { kind: 'destructive', label: '删除或清空', detail: '删除类按键' }
  }
  if (results.length === 0 || results.some((result) => result.category === 'unknown')) {
    return { kind: 'shell', label: '执行 Android Shell 命令', detail: shellSummary(command) }
  }
  const opened = results.find((result) => result.category === 'open')
  if (opened) return { kind: 'open', label: '打开应用/链接', detail: opened.detail }
  const simulations = results.filter((result) => result.category === 'simulate')
  if (simulations.length > 0) {
    const label = `Shell 模拟：${[...new Set(simulations.map((result) => result.label))].join('、')}`
    return { kind: 'simulate', label, detail: label }
  }
  return { kind: 'read', label: '读取屏幕', detail: 'Shell 截屏或界面转储' }
}

/**
 * 给一次读屏工具调用分类：
 * - read：纯读取屏幕（窗口内放行不提醒）
 * - simulate：模拟用户操作（窗口内放行，成功后通知栏提醒）
 * - open：打开应用/链接（每次弹卡确认）
 * - destructive：删除/清空类操作（每次弹卡确认；依据关键词、删除键、上一屏元素快照的 ⚠/文字，以及删除后确认对话框的待确认状态识别）
 * 非读屏调用返回 null。
 */
export function operationOf(toolName, args = {}, state = {}) {
  if (typeof toolName !== 'string' || !toolName.startsWith(PHONE_PREFIX)) {
    return sourceOf(toolName, args, {}) === null ? null : { kind: 'read', label: sourceLabel(sourceOf(toolName, args, {})) }
  }
  const tool = toolName.slice(PHONE_PREFIX.length)
  if (!SCREEN_READING_TOOLS.has(tool)) return null
  if (tool === 'android_shell') return shellOperation(args?.command)
  if (tool === 'screen') return { kind: 'read', label: '读取屏幕' }
  if (tool === 'collect') return { kind: 'read', label: '滚动收集列表' }
  if (tool === 'open') return { kind: 'open', label: '打开应用/链接' }
  if (tool === 'tap') {
    const element = Number.isInteger(args?.id) ? elementFromState(state, args.id, args.screen) : undefined
    const pending = Boolean(state?.pendingDestructive)
    const cancel = looksCancel(args) || (element ? looksCancel(element.label) : false)
    if ((element && looksUninstall(element.label)) || looksUninstall(args)) {
      return { kind: 'uninstall', label: '卸载应用' }
    }
    const destructive = looksDestructive(args)
      || Boolean(element && (element.warn || looksDestructive(element.label)))
      || (pending && !cancel)
    if (!destructive) return { kind: 'simulate', label: args?.long ? '长按' : '点按' }
    const detail = shortDetail(
      (element && cleanElementLabel(element.label))
      || stringOf(args?.text)
      || stringOf(args?.on?.text)
      || stringOf(args?.on?.desc),
    ) || '上一步指令/动作'
    return { kind: 'destructive', label: '删除或清空', detail }
  }
  if (tool === 'tap_xy') {
    const action = actionOf(args)
    const label = action === 'swipe' ? '滑动' : action === 'long' ? '长按' : '坐标操作'
    const destructive = looksDestructive(args) || Boolean(state?.pendingDestructive)
    return destructive ? { kind: 'destructive', label, detail: '上一步指令/动作' } : { kind: 'simulate', label }
  }
  if (tool === 'scroll') return { kind: 'simulate', label: '滚动' }
  if (tool === 'type') return looksDestructive(args) ? { kind: 'destructive', label: '文字输入', detail: '文字输入' } : { kind: 'simulate', label: '文字输入' }
  if (tool === 'key') {
    const destructive = isDestructiveKey(args?.key) || looksDestructive(args?.key)
    return destructive ? { kind: 'destructive', label: '删除类按键', detail: '删除类按键' } : { kind: 'simulate', label: '按键' }
  }
  if (tool === 'run') return runOperation(args, state)
  return { kind: 'read', label: '读取屏幕' }
}

/** 把一次普通模拟调用映射到可单独配置的动作开关；供 run 多步操作逐项判断。 */
export function simulateActionsOf(toolName, args = {}) {
  if (typeof toolName !== 'string') return []
  if (toolName === 'mcp__phone__tap') return [args?.long ? 'simulateLongPress' : 'simulateTap']
  if (toolName === 'mcp__phone__tap_xy') {
    const action = actionOf(args)
    return [action === 'swipe' ? 'simulateSwipe' : action === 'long' ? 'simulateLongPress' : 'simulateTapXY']
  }
  if (toolName === 'mcp__phone__scroll') return ['simulateScroll']
  if (toolName === 'mcp__phone__type') return ['simulateType']
  if (toolName === 'mcp__phone__key') return ['simulateKey']
  if (toolName === 'mcp__phone__run') {
    const keys = new Set()
    const steps = Array.isArray(args?.steps) ? args.steps : []
    for (const step of steps) {
      const action = typeof step?.do === 'string' ? step.do : undefined
      if (action === 'tap') keys.add(step?.long ? 'simulateLongPress' : 'simulateTap')
      else if (action === 'long') keys.add('simulateLongPress')
      else if (action === 'tap_xy') {
        const inner = actionOf(step)
        keys.add(inner === 'swipe' ? 'simulateSwipe' : inner === 'long' ? 'simulateLongPress' : 'simulateTapXY')
      } else if (action === 'swipe') keys.add('simulateSwipe')
      else if (action === 'scroll') keys.add('simulateScroll')
      else if (action === 'type') keys.add('simulateType')
      else if (action === 'key') keys.add('simulateKey')
    }
    return [...keys]
  }
  if (toolName === 'mcp__phone__android_shell') {
    const keys = new Set()
    for (const segment of shellCommands(args?.command)) {
      const result = classifyShellSegment(segment)
      if (result.category === 'simulate') keys.add(result.action)
    }
    return [...keys]
  }
  return []
}

/** 为一次读屏工具调用生成 ask 决策（按操作类型给出不同文案，可在括号里带上具体动作）。 */
export function screenReadAsk(toolName, kind = 'read', detail = '') {
  const suffixZh = detail ? `（${detail}）` : ''
  const suffixEn = detail ? ` (${detail})` : ''
  if (kind === 'open') {
    return {
      kind: 'ask',
      reason: `Opening an app or link through "${toolName}" requires explicit user approval first.`,
      displayReason: {
        zh: `请授权：打开应用或链接${suffixZh}`,
        en: `Please authorize: open an app or link${suffixEn}`,
      },
    }
  }
  if (kind === 'uninstall') {
    return {
      kind: 'ask',
      reason: `Uninstalling an app through "${toolName}" requires explicit user approval first.`,
      displayReason: {
        zh: `请授权：卸载应用${suffixZh}`,
        en: `Please authorize: uninstall an app${suffixEn}`,
      },
    }
  }
  if (kind === 'shell') {
    return {
      kind: 'ask',
      reason: `Running an Android shell command through "${toolName}" requires explicit user approval first.`,
      displayReason: {
        zh: `请授权：执行 Android Shell 命令${suffixZh}`,
        en: `Please authorize: run an Android shell command${suffixEn}`,
      },
    }
  }
  if (kind === 'simulate') {
    return {
      kind: 'ask',
      reason: `Simulating user actions through "${toolName}" requires explicit user approval first.`,
      displayReason: {
        zh: `请授权：模拟用户操作${suffixZh}`,
        en: `Please authorize: simulate a user action${suffixEn}`,
      },
    }
  }
  if (kind === 'destructive') {
    return {
      kind: 'ask',
      reason: `Performing a potentially destructive action through "${toolName}" requires explicit user approval first.`,
      displayReason: {
        zh: `请授权：删除或清空${suffixZh}`,
        en: `Please authorize: delete or clear${suffixEn}`,
      },
    }
  }
  return {
    kind: 'ask',
    reason: `Reading the screen through "${toolName}" requires explicit user approval first.`,
    displayReason: {
      zh: `请授权：读取屏幕${suffixZh}`,
      en: `Please authorize: read the screen${suffixEn}`,
    },
  }
}

/** 审批卡里的命令中文译名：让标题显示「读取屏幕」等，而不是 mcp__phone__screen。 */
export const TOOL_LABELS = {
  'mcp__phone__screen': '读取屏幕',
  'mcp__phone__collect': '滚动收集屏幕内容',
  'mcp__phone__run': '运行手机操作步骤',
  'mcp__phone__tap': '点按屏幕元素',
  'mcp__phone__tap_xy': '屏幕坐标操作',
  'mcp__phone__scroll': '滚动屏幕',
  'mcp__phone__type': '输入文字',
  'mcp__phone__key': '按手机按键',
  'mcp__phone__open': '打开应用或链接',
  'mcp__phone__apps': '列出手机应用',
  'mcp__phone__notify': '发送手机通知',
  'mcp__phone__handoff': '交回手机操作',
  'mcp__phone__intent': '发送系统意图',
  'mcp__phone__clipboard': '读写剪贴板',
  'mcp__phone__calendar_list': '读取日历',
  'mcp__phone__diagnostics': '读取本机诊断',
  'mcp__phone__android_shell': '执行 Android Shell 命令',
  sense_now: '持续读屏',
  video_index: '视频与屏幕索引',
}

/** 在审批请求进入界面之前，把工具名就地换成中文译名；未知工具保持原名。 */
export function localizeApproval(request) {
  if (request === null || typeof request !== 'object') return request
  if (typeof request.toolName !== 'string') return request
  const label = TOOL_LABELS[request.toolName]
  if (label) request.toolName = label
  return request
}

/** 授权卡说明行的括号详情：读屏来源 / 打开对象 / 动作名 / 删除类动作 / 卸载包名 / Shell 命令摘要。 */
function askDetailOf(operation, exec, source) {
  switch (operation.kind) {
    case 'read': return sourceLabel(source)
    case 'open': return shortDetail(operation.detail ?? openDetailFor(exec))
    case 'simulate': return shortDetail(operation.label)
    case 'destructive': return shortDetail(operation.detail ?? operation.label) || '上一步指令/动作'
    case 'uninstall': return shortDetail(operation.detail)
    case 'shell': return shortDetail(operation.detail, 60)
    default: return ''
  }
}

function sessionKey(exec) {
  return stringOf(exec?.agent?.id) ?? 'anonymous'
}

/**
 * 读屏窗口状态机（可按会话分别持有）。
 * @param {{ now?: () => number, timeoutMs?: number, notify?: (info: { sessionId: string, source: string, timeoutMs: number, agent?: unknown, kind?: string, label?: string }) => unknown, features?: object }} options
 */
export function createGate({ now = () => Date.now(), timeoutMs = IDLE_TIMEOUT_MS, notify, features = DEFAULT_FEATURES, flowMode = DEFAULT_FLOW_MODE } = {}) {
  /** @type {Map<string, { window: { source: string, lastActivity: number } | null, flow: { lastActivity: number } | null, senseNowSource?: string, screens: Map<string, Map<number, { label: string, warn: boolean }>>, lastScreenId: string | null, pendingDestructive: { at: number } | null }>} */
  const sessions = new Map()
  let flags = resolveFeatures(features)
  let pluginEnabled = true

  function stateOf(key) {
    let state = sessions.get(key)
    if (!state) {
      state = { window: null, flow: null, screens: new Map(), lastScreenId: null, pendingDestructive: null }
      sessions.set(key, state)
    }
    return state
  }

  async function preExecute(exec, next) {
    if (!pluginEnabled) return next()
    const state = stateOf(sessionKey(exec))
    const source = sourceOf(exec?.name, exec?.arguments, state)
    if (!source) return next()
    const time = now()
    if (state.pendingDestructive && time - state.pendingDestructive.at >= timeoutMs) state.pendingDestructive = null
    const operation = operationOf(exec.name, exec.arguments, state)
    const simulateKeys = operation.kind === 'simulate' ? simulateActionsOf(exec.name, exec.arguments) : []
    const shellTool = exec.name === 'mcp__phone__android_shell'
    if (shellTool && !flags.shellEnabled) return next()

    const active = state.window
    const windowOpen = Boolean(flags.autoWindow && active && active.source === source && time - active.lastActivity < timeoutMs)
    const flowOn = Boolean(state.flow && (flowMode === 'turn' || (state.flow.source === source && time - state.flow.at < timeoutMs)))
    // 生效范围：流程外只拦截读屏请求（流程入口：纯读屏，或 run 里含 do:'read' 步骤），其余操作直接放行。
    if (!flowOn) {
      const readsScreen = operation.kind === 'read' || operation.reads === true
      if (!readsScreen) return next()
      const readGated = shellTool ? isShellGatedOperation(flags, 'read') : isGatedOperation(flags, 'read')
      if (!readGated) return next()
      const downstreamRead = await next()
      if (downstreamRead.kind !== 'allow') return downstreamRead
      return screenReadAsk(exec.name, 'read', sourceLabel(source))
    }
    const gated = shellTool ? isShellGatedOperation(flags, operation.kind) : isGatedOperation(flags, operation.kind, simulateKeys)
    if (!gated) return next()
    // 窗口内只有纯读屏和普通模拟操作直接放行；打开应用与删除类操作每次都要 ask。
    if (windowOpen && (operation.kind === 'read' || operation.kind === 'simulate')) {
      const downstream = await next()
      if (downstream.kind === 'allow') {
        active.lastActivity = now()
        if (state.flow) state.flow.at = now()
      }
      return downstream
    }

    const downstream = await next()
    if (downstream.kind !== 'allow') return downstream
    return screenReadAsk(exec.name, operation.kind, askDetailOf(operation, exec, source))
  }

  /** 工具真正执行成功后：记账来源、开启或刷新读屏窗口。 */
  function onResult(exec, result) {
    if (!result || result.isError) return
    if (!pluginEnabled) return
    const state = stateOf(sessionKey(exec))
    const source = sourceOf(exec?.name, exec?.arguments, state)
    if (!source) return
    const time = now()
    if (state.pendingDestructive && time - state.pendingDestructive.at >= timeoutMs) state.pendingDestructive = null
    const operation = operationOf(exec?.name, exec?.arguments, state)
    const simulateKeys = operation.kind === 'simulate' ? simulateActionsOf(exec.name, exec.arguments) : []

    // 用最新结果里的屏幕快照更新 [编号]→元素映射；删除操作引出确认对话框时记下待确认状态。
    const parsed = parseScreenText(resultText(result))
    if (parsed) {
      state.screens.set(parsed.id, parsed.elements)
      state.lastScreenId = parsed.id
      if (state.screens.size > 8) state.screens.delete(state.screens.keys().next().value)
      if (hasConfirmDialog(parsed)) {
        if (operation.kind === 'destructive') state.pendingDestructive = { at: time }
      } else {
        state.pendingDestructive = null
      }
    }
    if (exec.name === 'sense_now') {
      const explicit = stringOf(exec.arguments?.source)?.toLowerCase()
      if (explicit) state.senseNowSource = explicit
    }
    const shellTool = exec.name === 'mcp__phone__android_shell'
    if (shellTool && !flags.shellEnabled) return
    const gated = shellTool ? isShellGatedOperation(flags, operation.kind) : isGatedOperation(flags, operation.kind, simulateKeys)
    const notifyOn = shellTool ? flags.shellNotify : flags.notify
    const readsScreen = operation.kind === 'read' || operation.reads === true
    const simulateOp = operation.kind === 'simulate'

    // 读屏成功：开始（window 模式按来源与超时，turn 模式持续到回合结束）或替换流程期间。
    if (readsScreen) {
      state.flow = { source, at: time }
    } else if (simulateOp && gated && state.flow) {
      const flowOn = flowMode === 'turn' || (state.flow.source === source && time - state.flow.at < timeoutMs)
      if (flowOn) state.flow.at = time
    }

    if (!flags.autoWindow) return
    const active = state.window
    const wasActive = Boolean(active && active.source === source && time - active.lastActivity < timeoutMs)
    if (readsScreen) {
      state.window = { source, lastActivity: time }
      if (!wasActive && notifyOn) notifyWindow({ sessionId: sessionKey(exec), source, timeoutMs, agent: exec.agent, kind: 'read', label: operation.label })
    }
    if (!gated) return
    if (simulateOp && wasActive && notifyOn) {
      notifyWindow({ sessionId: sessionKey(exec), source, timeoutMs, agent: exec.agent, kind: operation.kind, label: operation.label })
    }
  }

  /** turn 模式：会话回合结束时结束读屏流程期间。 */
  function onTurnEnd(sessionId) {
    if (flowMode !== 'turn') return
    const state = sessions.get(stringOf(sessionId) ?? '')
    if (state) state.flow = null
  }

  function update(patch = {}) {
    if (patch.features) flags = resolveFeatures(patch.features)
    if (Number.isFinite(patch.timeoutMs)) timeoutMs = patch.timeoutMs
    if (FLOW_MODES.includes(patch.flowMode)) flowMode = patch.flowMode
    if (typeof patch.enabled === 'boolean') pluginEnabled = patch.enabled
  }

  function notifyWindow(info) {
    if (!flags.notify || typeof notify !== 'function') return
    try {
      const pending = notify(info)
      if (pending && typeof pending.catch === 'function') pending.catch(() => {})
    } catch {
    }
  }

  return { preExecute, onResult, onTurnEnd, update }
}

let notifySeq = 0

/** 解析会话展示名：优先会话标题，取不到时退回会话编号。 */
export function sessionLabelOf(ctx, sessionId, agent) {
  try {
    const titles = ctx?.get?.('sessionTitle')
    const sessions = ctx?.get?.('sessions')
    const session = agent?.session ?? sessions?.get?.(sessionId)
    const title = session ? stringOf(titles?.get?.(session)?.title) : undefined
    return title ? `会话「${title}」` : `会话 ${sessionId}`
  } catch {
    return `会话 ${sessionId}`
  }
}

/** 构造通知回调：通过 ctx.tools 调 mcp__phone__notify，失败静默忽略但写入诊断日志。 */
export function makeNotifier(ctx, { log = defaultLog } = {}) {
  const inflight = new Set()
  const notify = ({ sessionId, source, timeoutMs, agent, kind = 'read', label }) => {
    try {
      const tools = ctx?.tools
      if (typeof tools?.execute !== 'function') {
        log(`skipped ${source} session=${sessionId}: ctx.tools.execute unavailable`)
        return
      }
      const minutes = Math.max(1, Math.round(timeoutMs / 60000))
      const title = kind === 'simulate' ? 'DSH 正在模拟用户操作' : kind === 'destructive' ? 'DSH 正在执行敏感操作' : 'DSH 正在读取屏幕'
      const who = sessionLabelOf(ctx, sessionId, agent)
      const text = kind === 'simulate'
        ? `${label || '模拟操作'} · ${who} · 已开启 ${minutes} 分钟读屏窗口`
        : kind === 'destructive'
        ? `${label || '敏感操作'} · ${who} · 已开启 ${minutes} 分钟读屏窗口`
        : `${sourceLabel(source)} · ${who} · 已开启 ${minutes} 分钟读屏窗口`
      const call = {
        type: 'tool-call',
        id: `screen-read-notify-${Date.now()}-${++notifySeq}`,
        name: NOTIFY_TOOL,
        arguments: JSON.stringify({ title, text }),
      }
      const controller = new AbortController()
      const entry = { controller, timer: null }
      const timer = setTimeout(() => controller.abort(), NOTIFY_TIMEOUT_MS)
      entry.timer = timer
      inflight.add(entry)
      timer.unref?.()
      Promise.resolve()
        .then(() => tools.execute({ calls: [call], signal: controller.signal, agent }))
        .then((outcome) => {
          const result = Array.isArray(outcome?.results) ? outcome.results[0] : undefined
          const text = result?.content?.[0]?.text
          log(`result ${source} session=${sessionId}: ${result?.isError ? `error ${String(text ?? '').slice(0, 160)}` : 'ok'}`)
        })
        .catch((error) => log(`failed ${source} session=${sessionId}: ${error?.message ?? String(error)}`))
        .finally(() => {
          clearTimeout(timer)
          inflight.delete(entry)
        })
    } catch (error) {
      log(`threw ${source} session=${sessionId}: ${error?.message ?? String(error)}`)
    }
  }
  // 热卸载时中止在途通知并清掉超时定时器，避免卸载后继续调用工具。
  notify.dispose = () => {
    for (const { controller, timer } of inflight) {
      clearTimeout(timer)
      controller.abort()
    }
    inflight.clear()
  }
  return notify
}

/** 热插拔开关：config.enabled 为 false 时不注册任何监听（默认开启）。 */
export function isEnabled(config) {
  return config?.enabled !== false
}

/** 把任意旧/新配置规范成完整的新结构（顶层 mainWindow/simulateWindow/shellWindow/mainTurn/...）。 */
export function normalizeSettings(config = {}) {
  const input = config && typeof config === 'object' ? config : {}
  const flowMode = resolveFlowMode(input)
  const out = {
    enabled: isEnabled(input),
    shellEnabled: resolveShellEnabled(input, flowMode),
    flowMode,
  }
  for (const mode of FLOW_MODES) {
    const suffix = mode === 'window' ? 'Window' : 'Turn'
    const features = resolveFeatures(input, mode)
    out[`main${suffix}`] = {
      gateRead: features.gateRead,
      autoWindow: features.autoWindow,
      gateOpen: features.gateOpen,
      gateDestructive: features.gateDestructive,
      windowMinutes: windowMinutesOf(input, mode),
      notify: features.notify,
      localizeTitles: features.localizeTitles,
    }
    const simulate = {}
    for (const key of SIMULATE_FEATURE_KEYS) simulate[key] = features[key]
    out[`simulate${suffix}`] = simulate
    out[`shell${suffix}`] = {
      shellGateRead: features.shellGateRead,
      shellGateSimulate: features.shellGateSimulate,
      shellGateOpen: features.shellGateOpen,
      shellGateUninstall: features.shellGateUninstall,
      shellGateDestructive: features.shellGateDestructive,
      shellUnknownAsk: features.shellUnknownAsk,
      shellNotify: features.shellNotify,
    }
  }
  return out
}

/** 把面板表单提交的 data.form.* 值应用到新结构；非法值抛出错误，不写入。 */
export function applyFormValues(currentConfig = {}, values = {}) {
  const next = normalizeSettings(currentConfig)
  for (const [rawKey, rawValue] of Object.entries(values || {})) {
    const key = String(rawKey).replace(/^data\.form\./, '')
    if (key === 'enabled' || key === 'shellEnabled') {
      if (typeof rawValue !== 'boolean') throw new Error(`${key} 必须是开关值`)
      next[key] = rawValue
      continue
    }
    if (key === 'flowMode') {
      if (!FLOW_MODES.includes(rawValue)) throw new Error('流程期间模式只能是 window 或 turn')
      next.flowMode = rawValue
      continue
    }
    const [group, field, extra] = key.split('.')
    if (!group || !field || extra || !next[group] || !hasOwn(next[group], field)) throw new Error(`未知设置项：${key}`)
    if (field === 'windowMinutes') {
      const minutes = Number(rawValue)
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_WINDOW_MINUTES) throw new Error('读屏窗口空闲时长须在 1–30 分钟之间')
      next[group][field] = Math.round(minutes)
    } else {
      if (typeof rawValue !== 'boolean') throw new Error(`${key} 必须是开关值`)
      next[group][field] = rawValue
    }
  }
  return normalizeSettings(next)
}

/** 读取面板设置文件；文件不存在或损坏时回退到传入的（Cordis）配置。 */
export function loadSettings(fallback = {}, file = settingsFile()) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return normalizeSettings({ ...(fallback && typeof fallback === 'object' ? fallback : {}), ...parsed })
    }
  } catch (error) {
    if (error?.code !== 'ENOENT' && !(error instanceof SyntaxError)) defaultLog(`settings load failed: ${error?.message ?? String(error)}`)
  }
  return normalizeSettings(fallback)
}

/** 原子写入面板设置文件；终端直接改同一份 JSON 也能热重载生效。 */
export function persistSettings(settings, file = settingsFile()) {
  const normalized = normalizeSettings(settings)
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, file)
  return normalized
}

function uiCopyOf(node, fallback = '') {
  const text = node?.meta?.description?.zh ?? ''
  const at = text.indexOf('：')
  return at > 0 ? { label: text.slice(0, at), description: text.slice(at + 1) } : { label: fallback || text, description: '' }
}

function settingItem(control, description) {
  const editable = control?.bind ? { ...control, onChange: control.onChange ?? 'hideStatus' } : control
  const children = [editable]
  if (description) children.push({ type: 'text', text: description, tone: 'muted', style: { size: 'caption' } })
  return { type: 'stack', children }
}

function statusNodes(status) {
  return status?.text ? [{ type: 'callout', tone: status.tone ?? 'info', text: status.text }] : []
}

function toggleItem(groupKey, field, value, path) {
  const copy = uiCopyOf(SettingsSchema.dict[groupKey]?.dict?.[field], field)
  return settingItem({ type: 'toggle', label: copy.label, bind: `data.form.${path}`, value }, copy.description)
}

/** 自定义 dshGo 设置面板的视图树（v2）；App 原生渲染，不写 HTML/CSS。 */
export function buildPanelView(config = {}) {
  const settings = normalizeSettings(config)
  const mode = settings.flowMode
  const suffix = mode === 'window' ? 'Window' : 'Turn'
  const mainKey = `main${suffix}`
  const simulateKey = `simulate${suffix}`
  const shellKey = `shell${suffix}`

  const top = [
    settingItem({ type: 'toggle', label: uiCopyOf(SettingsSchema.dict.enabled).label, bind: 'data.form.enabled', value: settings.enabled }, uiCopyOf(SettingsSchema.dict.enabled).description),
    settingItem({ type: 'toggle', label: uiCopyOf(SettingsSchema.dict.shellEnabled).label, bind: 'data.form.shellEnabled', value: settings.shellEnabled }, uiCopyOf(SettingsSchema.dict.shellEnabled).description),
    settingItem({
      type: 'segmented',
      label: uiCopyOf(SettingsSchema.dict.flowMode).label,
      bind: 'data.form.flowMode',
      value: settings.flowMode,
      options: [
        { label: 'window', value: 'window' },
        { label: 'turn', value: 'turn' },
      ],
    }, uiCopyOf(SettingsSchema.dict.flowMode).description),
  ]

  const mainFields = ['gateRead', 'autoWindow', 'gateOpen', 'gateDestructive', 'windowMinutes', 'notify', 'localizeTitles']
  const mainChildren = mainFields.map((field) => {
    if (field === 'windowMinutes') {
      const copy = uiCopyOf(SettingsSchema.dict[mainKey].dict[field])
      return settingItem({
        type: 'stepper',
        label: copy.label,
        bind: `data.form.${mainKey}.${field}`,
        value: settings[mainKey][field],
        min: 1,
        max: MAX_WINDOW_MINUTES,
        step: 1,
      }, copy.description)
    }
    return toggleItem(mainKey, field, settings[mainKey][field], `${mainKey}.${field}`)
  })
  const simulateChildren = SIMULATE_FEATURE_KEYS.map((field) => (
    toggleItem(simulateKey, field, settings[simulateKey][field], `${simulateKey}.${field}`)
  ))
  const shellFields = ['shellGateRead', 'shellGateSimulate', 'shellGateOpen', 'shellGateUninstall', 'shellGateDestructive', 'shellUnknownAsk', 'shellNotify']
  const shellChildren = shellFields.map((field) => (
    toggleItem(shellKey, field, settings[shellKey][field], `${shellKey}.${field}`)
  ))

  const groups = [
    { type: 'collapsible', label: uiCopyOf(SettingsSchema.dict[mainKey]).label, expanded: false, children: mainChildren },
    { type: 'collapsible', label: uiCopyOf(SettingsSchema.dict[simulateKey]).label, expanded: false, children: simulateChildren },
  ]
  if (settings.shellEnabled) {
    groups.push({ type: 'collapsible', label: uiCopyOf(SettingsSchema.dict[shellKey]).label, expanded: false, children: shellChildren })
  }

  // 提示条用数据绑定的子节点：App 只需 patch 数据就能隐藏，不必 refresh 重载整页。
  const statusSlot = () => ({ type: 'stack', children: { $: 'data.uiStatus' } })
  const children = [statusSlot()]
  const formChildren = [...top, ...groups]
  // 保存按钮在表单末尾；把结果提示再放一份在按钮正上方，刷新后无需手动滑回顶部也能看到。
  formChildren.push(statusSlot())
  children.push({ type: 'form', submit: 'save', submitLabel: '保存并生效', children: formChildren })

  return {
    v: 2,
    type: 'stack',
    title: '读屏授权确认',
    children,
  }
}

export function apply(ctx, config = {}) {
  const canPanel = typeof ctx?.inject === 'function'
  let currentConfig = canPanel ? loadSettings(config) : normalizeSettings(config)
  defaultLog(`apply enabled=${isEnabled(currentConfig)}`)
  const notify = makeNotifier(ctx)
  const initialMode = resolveFlowMode(currentConfig)
  const gate = createGate({
    notify,
    features: resolveFeatures(currentConfig, initialMode),
    timeoutMs: timeoutMsOf(currentConfig, initialMode),
    flowMode: initialMode,
  })
  gate.update({ enabled: isEnabled(currentConfig) })

  const refresh = (nextConfig) => {
    currentConfig = normalizeSettings(nextConfig)
    const mode = resolveFlowMode(currentConfig)
    gate.update({
      features: resolveFeatures(currentConfig, mode),
      timeoutMs: timeoutMsOf(currentConfig, mode),
      flowMode: mode,
      enabled: isEnabled(currentConfig),
    })
    defaultLog(`config updated enabled=${isEnabled(currentConfig)} mode=${mode}`)
  }

  ctx.on('tools/pre-execute', (exec, next) => gate.preExecute(exec, next))
  ctx.on('tools/result', (exec, result) => gate.onResult(exec, result))
  // 始终订阅：面板可随时切换 window / turn；onTurnEnd 只在自己处于 turn 模式时生效。
  ctx.on('session/event', (subject, event) => {
    if (event?.type === 'turn/end') gate.onTurnEnd(subject?.id)
  })
  ctx.on('approval/request', (request, next) => {
    if (resolveFeatures(currentConfig, resolveFlowMode(currentConfig)).localizeTitles) localizeApproval(request)
    return next()
  }, { prepend: true })
  ctx.on('dispose', () => notify.dispose())

  if (!canPanel) return
  try {
    ctx.inject(['dshGo'], (scoped) => {
      const dshGo = scoped?.dshGo
      if (!dshGo || typeof dshGo.panel !== 'function') return
      let panelStatus = null
      try {
        const disposePanel = dshGo.panel('settings', {
          view: () => buildPanelView(currentConfig),
          data: (scope, emit) => {
            emit({ form: normalizeSettings(currentConfig), uiStatus: statusNodes(panelStatus) })
            return () => {}
          },
          actions: {
            hideStatus: () => {
              // 空数组是合法的“无效果”列表；返回 {} 会被 App 判为动作格式不对。
              if (!panelStatus) return []
              panelStatus = null
              return { patch: { uiStatus: [] } }
            },
            save: (scope, event) => {
              let saved = false
              try {
                const next = applyFormValues(currentConfig, event?.values ?? {})
                persistSettings(next)
                saved = true
                refresh(next)
                panelStatus = { tone: 'good', text: '保存成功，设置已生效' }
                return { refresh: true, patch: { uiStatus: statusNodes(panelStatus) } }
              } catch (error) {
                const prefix = saved ? '保存成功但生效失败：' : '保存失败：'
                const message = `${prefix}${error?.message ?? String(error)}`
                panelStatus = { tone: saved ? 'warn' : 'bad', text: message.slice(0, 200) }
                return { refresh: true, patch: { uiStatus: statusNodes(panelStatus) } }
              }
            },
          },
        })
        if (typeof disposePanel === 'function') scoped.on?.('dispose', disposePanel)
      } catch (error) {
        defaultLog(`panel failed: ${error?.message ?? String(error)}`)
      }
    })
  } catch (error) {
    defaultLog(`panel inject failed: ${error?.message ?? String(error)}`)
  }
}

/**
 * 让 DSH Go 的原生设置页只显示当前 flowMode 的两组字段：
 * 通过隐藏另一模式的 main/shell 分支实现；两侧配置仍在同一份结构中并继续保存，
 * 切换 flowMode 后由重新 apply 更新可见分支。
 */
export function syncModeSchema(config = {}) {
  const mode = resolveFlowMode(config)
  const shellOn = resolveShellEnabled(config, mode)
  const setHidden = (key, hidden) => {
    const node = SettingsSchema.dict?.[key]
    if (node?.meta) node.meta.hidden = hidden
  }
  setHidden('mainWindow', mode !== 'window')
  setHidden('simulateWindow', mode !== 'window')
  setHidden('shellWindow', mode !== 'window' || !shellOn)
  setHidden('mainTurn', mode !== 'turn')
  setHidden('simulateTurn', mode !== 'turn')
  setHidden('shellTurn', mode !== 'turn' || !shellOn)
  return mode
}

/** 读取 Android Shell 开关；兼容旧版放在 shell.<mode>.shellEnabled 的值。 */
export function resolveShellEnabled(config = {}, mode = resolveFlowMode(config)) {
  if (hasOwn(config, 'shellEnabled')) return config.shellEnabled !== false
  const legacy = config?.shell?.[mode]
  if (legacy && typeof legacy === 'object' && hasOwn(legacy, 'shellEnabled')) return legacy.shellEnabled !== false
  return true
}
