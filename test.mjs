import test from 'node:test'
import assert from 'node:assert/strict'
import { unlinkSync } from 'node:fs'
import { apply, createGate, hasConfirmDialog, inject, isDestructiveKey, isEnabled, isScreenReadingTool, localizeApproval, looksDestructive, looksUninstall, makeNotifier, openDetail, operationOf, shellOperation, simulateActionsOf, parseScreenText, screenReadAsk, sessionLabelOf, sourceLabel, sourceOf, SettingsSchema as Config, normalizeSettings, applyFormValues, buildPanelView, persistSettings, loadSettings, settingsFile, DEFAULT_FEATURES, SIMULATE_FEATURE_KEYS, resolveFeatures, resolveFlowMode, syncModeSchema, windowMinutesOf, redactPath, redactPaths, TOOL_LABELS, NOTIFY_TOOL, SCREEN_READING_TOOLS, IDLE_TIMEOUT_MS } from './index.mjs'

process.env.DSH_SCREEN_READ_CONFIRM_CONFIG = '/tmp/dsh-screen-read-confirm-test-nonexistent.json'

const allow = async () => ({ kind: 'allow' })
const agent = (id) => ({ id })

function call(gate, name, args = {}, id = 'session-1') {
  return gate.preExecute({ name, arguments: args, agent: agent(id) }, allow)
}

function succeed(gate, name, args = {}, id = 'session-1') {
  gate.onResult({ name, arguments: args, agent: agent(id) }, { isError: false })
}

test('读屏工具识别：phone 10 个、sense_now 读屏 action、video_index 采集 action', () => {
  for (const name of SCREEN_READING_TOOLS) assert.equal(isScreenReadingTool(`mcp__phone__${name}`), true, name)
  assert.equal(SCREEN_READING_TOOLS.size, 10)

  assert.equal(sourceOf('sense_now', {}), 'sense_now:screen')
  assert.equal(sourceOf('sense_now', { action: 'watch' }), 'sense_now:screen')
  assert.equal(sourceOf('sense_now', { source: 'camera' }), 'sense_now:camera')
  assert.equal(sourceOf('sense_now', { action: 'peek' }), 'sense_now:screen')
  assert.equal(sourceOf('sense_now', { action: 'start' }), 'sense_now:screen')
  assert.equal(sourceOf('sense_now', { action: 'status' }), null)
  assert.equal(sourceOf('sense_now', { action: 'stop' }), null)

  assert.equal(sourceOf('video_index', { action: 'live_capture' }), 'video_index:live_capture')
  assert.equal(sourceOf('video_index', { action: 'capture_start' }), 'video_index:capture_start')
  assert.equal(sourceOf('video_index', { action: 'query' }), null)

  for (const name of ['mcp__phone__diagnostics', 'mcp__phone__handoff', 'bash', 'read']) {
    assert.equal(isScreenReadingTool(name), false, name)
  }
  assert.equal(isScreenReadingTool(undefined), false)
})

test('operationOf 操作分类：纯读屏 / 模拟用户操作 / 打开应用或链接', () => {
  assert.deepEqual(operationOf('mcp__phone__screen'), { kind: 'read', label: '读取屏幕' })
  assert.deepEqual(operationOf('mcp__phone__collect'), { kind: 'read', label: '滚动收集列表' })
  assert.deepEqual(operationOf('mcp__phone__open', { app: '时钟' }), { kind: 'open', label: '打开应用/链接' })

  assert.deepEqual(operationOf('mcp__phone__tap', { on: { text: '设置' } }), { kind: 'simulate', label: '点按' })
  assert.deepEqual(operationOf('mcp__phone__tap', { long: true }), { kind: 'simulate', label: '长按' })
  assert.deepEqual(operationOf('mcp__phone__tap_xy', { x: 1, y: 2 }), { kind: 'simulate', label: '坐标操作' })
  assert.deepEqual(operationOf('mcp__phone__tap_xy', { action: 'swipe' }), { kind: 'simulate', label: '滑动' })
  assert.deepEqual(operationOf('mcp__phone__scroll', { direction: 'down' }), { kind: 'simulate', label: '滚动' })
  assert.deepEqual(operationOf('mcp__phone__type', { text: 'hi' }), { kind: 'simulate', label: '文字输入' })
  assert.deepEqual(operationOf('mcp__phone__key', { key: 'back' }), { kind: 'simulate', label: '按键' })

  // run 按步骤归类：含 open 归"打开应用"，含模拟动作归"模拟用户操作"，否则纯读屏
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'open', app: '时钟' }, { do: 'read' }] }).kind, 'open')
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'tap', on: { text: '设置' } }, { do: 'scroll', direction: 'down' }, { do: 'read' }] }).kind, 'simulate')
  assert.match(operationOf('mcp__phone__run', { steps: [{ do: 'tap' }, { do: 'scroll' }] }).label, /多步操作（点按、滚动）/)
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'read' }, { do: 'collect' }, { do: 'wait' }] }).kind, 'read')
  assert.equal(operationOf('mcp__phone__run', {}).kind, 'read')
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'open', app: '时钟' }, { do: 'tap' }] }).kind, 'open')

  // 删除/清空类操作：按钮文案、输入文本、删除键都升级为 destructive
  assert.equal(operationOf('mcp__phone__tap', { on: { text: '删除' } }).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__tap', { text: '卸载' }).kind, 'uninstall')
  assert.equal(operationOf('mcp__phone__tap', { on: { desc: 'Clear all' } }).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__type', { text: '清空' }).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__type', { text: 'hello' }).kind, 'simulate')
  assert.equal(operationOf('mcp__phone__key', { key: 'delete' }).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__key', { key: 'backspace' }).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__key', { key: 'KEYCODE_DEL' }).kind, 'destructive')
  assert.equal(isDestructiveKey('back'), false)
  assert.equal(looksDestructive({ text: 'Delete all' }), true)
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'tap', on: { text: '删除' } }, { do: 'read' }] }).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'key', key: 'backspace' }] }).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'type', text: '重置' }] }).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'scroll', direction: 'down' }, { do: 'tap', on: { text: '删除' } }] }).kind, 'destructive')
  // destructive 优先于 open：同一次 run 里的删除步骤冒泡为删除类确认
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'open', app: '时钟' }, { do: 'tap', on: { text: '删除' } }] }).kind, 'destructive')

  // 其他读屏来源都是纯读屏
  assert.deepEqual(operationOf('sense_now', { action: 'watch' }), { kind: 'read', label: '桌面画面' })
  assert.deepEqual(operationOf('video_index', { action: 'live_capture' }), { kind: 'read', label: '屏幕采集（video_index）' })
  assert.equal(operationOf('mcp__phone__apps'), null)
  assert.equal(operationOf('mcp__phone__notify'), null)
  assert.equal(operationOf('bash'), null)
})

test('parseScreenText 解析屏幕编号、元素文字与 ⚠ 标记；tap 按快照 id 还原删除元素', () => {
  const text = [
    '已提交点击「编辑」。',
    '',
    '屏幕 s103·MT管理器·横屏·键盘收起·共 11 项（歧义原文加引号）',
    '顶部',
    ' [1] 复制行 @1440,100',
    ' [2] 剪切行',
    ' ⚠[3] 删除行',
    '中部',
    ' ⚠[4] 清空行',
    ' [5] 替换行',
    '',
    '截图上的数字是元素编号；tap_xy 用截图像素（1300×813）。',
    '本机文字区域（方括号编号可用于 tap）：',
    '[3] 文字区域 "删除行"',
  ].join('\n')
  const parsed = parseScreenText(text)
  assert.equal(parsed.id, 's103')
  assert.equal(parsed.elements.size, 5)
  assert.deepEqual(parsed.elements.get(1), { label: '复制行', warn: false })
  assert.deepEqual(parsed.elements.get(3), { label: '删除行', warn: true })
  assert.equal(parsed.elements.get(4).warn, true)
  assert.equal(parseScreenText('没有屏幕'), null)
  assert.equal(parseScreenText(undefined), null)

  const state = { screens: new Map([['s103', parsed.elements]]), lastScreenId: 's103', pendingDestructive: null }
  assert.equal(operationOf('mcp__phone__tap', { screen: 's103', id: 3 }, state).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__tap', { screen: 's103', id: 2 }, state).kind, 'destructive') // 剪切行
  assert.equal(operationOf('mcp__phone__tap', { id: 3 }, state).kind, 'destructive') // 省略 screen 用最近一屏
  assert.equal(operationOf('mcp__phone__tap', { screen: 's103', id: 5 }, state).kind, 'simulate')
  assert.equal(operationOf('mcp__phone__tap', { screen: 's103', id: 3 }, {}).kind, 'simulate') // 无快照时无法还原
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'tap', on: { screen: 's103', id: 3 } }, { do: 'read' }] }, state).kind, 'destructive')
  assert.equal(operationOf('mcp__phone__run', { steps: [{ do: 'tap', on: { screen: 's103', id: 5 } }, { do: 'read' }] }, state).kind, 'simulate')
})

test('ask 决策带有中英文提示，供授权卡显示', () => {
  const decision = screenReadAsk('mcp__phone__screen')
  assert.equal(decision.kind, 'ask')
  assert.match(decision.reason, /mcp__phone__screen/)
  assert.equal(decision.displayReason.zh, '请授权：读取屏幕')
  assert.equal(decision.displayReason.en, 'Please authorize: read the screen')

  const openDecision = screenReadAsk('mcp__phone__open', 'open')
  assert.equal(openDecision.kind, 'ask')
  assert.match(openDecision.reason, /mcp__phone__open/)
  assert.equal(openDecision.displayReason.zh, '请授权：打开应用或链接')
  assert.equal(openDecision.displayReason.en, 'Please authorize: open an app or link')

  const destructiveDecision = screenReadAsk('mcp__phone__tap', 'destructive')
  assert.equal(destructiveDecision.kind, 'ask')
  assert.match(destructiveDecision.reason, /mcp__phone__tap/)
  assert.equal(destructiveDecision.displayReason.zh, '请授权：删除或清空')
  assert.equal(destructiveDecision.displayReason.en, 'Please authorize: delete or clear')
})

test('未授权时读屏必须 ask；下游拒绝/取消不被覆盖；非读屏工具直接放过', async () => {
  const gate = createGate()
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  assert.equal((await call(gate, 'sense_now', {})).kind, 'ask')
  assert.equal((await call(gate, 'video_index', { action: 'live_capture' })).kind, 'ask')
  assert.deepEqual(await call(gate, 'mcp__phone__diagnostics'), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'sense_now', { action: 'status' }), { kind: 'allow' })

  const denied = await gate.preExecute(
    { name: 'mcp__phone__tap', arguments: {}, agent: agent('s') },
    async () => ({ kind: 'deny', reason: 'no' }),
  )
  assert.deepEqual(denied, { kind: 'deny', reason: 'no' })
  const cancelled = await gate.preExecute(
    { name: 'mcp__phone__run', arguments: {}, agent: agent('s') },
    async () => ({ kind: 'cancel' }),
  )
  assert.deepEqual(cancelled, { kind: 'cancel' })
})

test('窗口内纯读屏与模拟用户操作放行，打开应用仍 ask；其他会话仍 ask', async () => {
  const gate = createGate()
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  succeed(gate, 'mcp__phone__screen')

  assert.deepEqual(await call(gate, 'mcp__phone__screen'), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'mcp__phone__tap'), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'mcp__phone__run'), { kind: 'allow' })
  assert.equal((await call(gate, 'mcp__phone__open', { app: '时钟' })).kind, 'ask')
  assert.equal((await call(gate, 'mcp__phone__run', { steps: [{ do: 'open', app: '时钟' }, { do: 'read' }] })).kind, 'ask')
  assert.deepEqual(await call(gate, 'mcp__phone__tap', {}, 'session-2'), { kind: 'allow' })
  assert.equal((await call(gate, 'mcp__phone__screen', {}, 'session-2')).kind, 'ask')
})

test('窗口内每次打开应用都要确认：确认成功也不放行下一次；下游拒绝不被覆盖', async () => {
  const sent = []
  const gate = createGate({ notify: (info) => sent.push(info) })
  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 1)

  const openCall = { app: '时钟' }
  assert.equal((await call(gate, 'mcp__phone__open', openCall)).kind, 'ask')
  succeed(gate, 'mcp__phone__open', openCall)
  assert.equal(sent.length, 1) // 已确认的打开应用执行成功不再额外通知
  assert.equal((await call(gate, 'mcp__phone__open', openCall)).kind, 'ask')

  const runOpen = { steps: [{ do: 'open', app: '时钟' }, { do: 'read' }] }
  assert.equal((await call(gate, 'mcp__phone__run', runOpen)).kind, 'ask')
  const denied = await gate.preExecute(
    { name: 'mcp__phone__open', arguments: openCall, agent: agent('session-1') },
    async () => ({ kind: 'deny', reason: 'no' }),
  )
  assert.deepEqual(denied, { kind: 'deny', reason: 'no' })
})

test('只有读屏成功才开窗；窗口内模拟用户操作成功每次通知，窗口外模拟成功后不开窗也不通知', async () => {
  const sent = []
  const gate = createGate({ notify: (info) => sent.push(info) })

  // 流程外模拟操作不拦截、不通知、不开窗；读屏请求作为流程入口仍要确认
  assert.deepEqual(await call(gate, 'mcp__phone__tap', { on: { text: '设置' } }), { kind: 'allow' })
  succeed(gate, 'mcp__phone__tap', { on: { text: '设置' } })
  assert.equal(sent.length, 0)
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')

  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].kind, 'read')

  // 窗口内放行：执行成功才提醒
  assert.deepEqual(await call(gate, 'mcp__phone__tap', { on: { text: '设置' } }), { kind: 'allow' })
  assert.equal(sent.length, 1)
  succeed(gate, 'mcp__phone__tap', { on: { text: '设置' } })
  assert.equal(sent.length, 2)
  assert.equal(sent[1].kind, 'simulate')
  assert.equal(sent[1].label, '点按')

  // run 里的模拟步骤：放行并提醒，文案列出动作
  const runSim = { steps: [{ do: 'scroll', direction: 'down' }, { do: 'tap', on: { text: '设置' } }, { do: 'read' }] }
  assert.deepEqual(await call(gate, 'mcp__phone__run', runSim), { kind: 'allow' })
  succeed(gate, 'mcp__phone__run', runSim)
  assert.equal(sent.length, 3)
  assert.equal(sent[2].kind, 'simulate')
  assert.equal(sent[2].label, '多步操作（滚动、点按）')

  // 执行失败（isError）不提醒
  gate.onResult({ name: 'mcp__phone__tap', arguments: {}, agent: agent('session-1') }, { isError: true })
  gate.onResult({ name: 'mcp__phone__run', arguments: runSim, agent: agent('session-1') }, { isError: true })
  assert.equal(sent.length, 3)
})

test('窗口内删除/清空类操作仍需每次确认，允许后不额外通知；普通模拟操作不受影响', async () => {
  const sent = []
  const gate = createGate({ notify: (info) => sent.push(info) })
  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 1)

  const deleteTap = { on: { text: '删除' } }
  const asked = await call(gate, 'mcp__phone__tap', deleteTap)
  assert.equal(asked.kind, 'ask')
  assert.equal(asked.displayReason.zh, '请授权：删除或清空（删除）')
  succeed(gate, 'mcp__phone__tap', deleteTap)
  assert.equal(sent.length, 1) // 已弹卡确认过，执行成功不再额外通知
  // 确认过也不免掉下一次删除操作
  assert.equal((await call(gate, 'mcp__phone__tap', deleteTap)).kind, 'ask')

  const deleteKey = await call(gate, 'mcp__phone__key', { key: 'backspace' })
  assert.equal(deleteKey.kind, 'ask')
  assert.equal(deleteKey.displayReason.zh, '请授权：删除或清空（删除类按键）')

  const runDelete = { steps: [{ do: 'tap', on: { text: '清空' } }, { do: 'read' }] }
  assert.equal((await call(gate, 'mcp__phone__run', runDelete)).kind, 'ask')
  // 下游拒绝不被覆盖，且不通知
  const denied = await gate.preExecute(
    { name: 'mcp__phone__tap', arguments: deleteTap, agent: agent('session-1') },
    async () => ({ kind: 'deny', reason: 'no' }),
  )
  assert.deepEqual(denied, { kind: 'deny', reason: 'no' })
  assert.equal(sent.length, 1)

  // 窗口内普通操作仍然放行并提醒
  const ok = { on: { text: '设置' } }
  assert.deepEqual(await call(gate, 'mcp__phone__tap', ok), { kind: 'allow' })
  succeed(gate, 'mcp__phone__tap', ok)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].kind, 'simulate')

  // 纯读屏仍然直接放行、不提醒
  assert.deepEqual(await call(gate, 'mcp__phone__screen'), { kind: 'allow' })
  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 2)
})

test('删除操作引出确认对话框：确定/坐标/无关键词的 id 点击仍需确认，取消放行；对话框消失后恢复', async () => {
  const screenResult = (id, body) => ({ isError: false, content: [{ type: 'text', text: `屏幕 ${id}·文件管理·横屏·键盘收起·共 7 项\n${body}` }] })
  const dialogBody = ' [5] 勾选框 移动到回收站 · ✓\n [6] 按钮 取消\n [7] 文本 确定'
  const gate = createGate()
  succeed(gate, 'mcp__phone__screen') // 开窗

  const delArgs = { text: '删除' }
  assert.equal((await call(gate, 'mcp__phone__tap', delArgs)).kind, 'ask')
  gate.onResult({ name: 'mcp__phone__tap', arguments: delArgs, agent: agent('session-1') }, screenResult('s131', dialogBody))

  // 对话框待确认期间：点「确定」、坐标操作、按快照 id 点「确定」都要确认
  assert.equal((await call(gate, 'mcp__phone__tap', { text: '确定' })).kind, 'ask')
  assert.equal((await call(gate, 'mcp__phone__tap_xy', { x: 1, y: 2 })).kind, 'ask')
  const byIdConfirm = await call(gate, 'mcp__phone__tap', { screen: 's131', id: 7 })
  assert.equal(byIdConfirm.kind, 'ask')
  assert.equal(byIdConfirm.displayReason.zh, '请授权：删除或清空（确定）')
  // run 里包含对话框「确定」步骤也要确认
  assert.equal((await call(gate, 'mcp__phone__run', { steps: [{ do: 'tap', on: { text: '确定' } }, { do: 'read' }] })).kind, 'ask')
  // 点「取消」（按文案或按快照 id）放行，仍是模拟操作
  assert.deepEqual(await call(gate, 'mcp__phone__tap', { screen: 's131', id: 6 }), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'mcp__phone__run', { steps: [{ do: 'tap', on: { text: '取消' } }, { do: 'read' }] }), { kind: 'allow' })

  // 取消后对话框消失：清掉待确认状态，普通点按恢复放行
  gate.onResult(
    { name: 'mcp__phone__tap', arguments: { screen: 's131', id: 6 }, agent: agent('session-1') },
    screenResult('s132', ' [1] 文本 文件列表\n [2] 按钮 删除'),
  )
  assert.deepEqual(await call(gate, 'mcp__phone__tap', { text: '设置' }), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'mcp__phone__tap_xy', { x: 1, y: 2 }), { kind: 'allow' })

  // 对话框仍在时确认状态不丢：删除后再次出现对话框，再点「确定」仍要确认
  gate.onResult({ name: 'mcp__phone__tap', arguments: delArgs, agent: agent('session-1') }, screenResult('s133', dialogBody))
  gate.onResult({ name: 'mcp__phone__tap', arguments: { text: '确定' }, agent: agent('session-1') }, screenResult('s134', dialogBody))
  assert.equal((await call(gate, 'mcp__phone__tap', { text: '确定' })).kind, 'ask')
  // 执行成功后无对话框：清掉状态
  gate.onResult({ name: 'mcp__phone__tap', arguments: { text: '确定' }, agent: agent('session-1') }, screenResult('s135', ' [1] 文本 文件列表'))
  assert.deepEqual(await call(gate, 'mcp__phone__tap', { text: '设置' }), { kind: 'allow' })
})

test('拒绝或执行失败（isError）不会开启读屏窗口', async () => {
  const gate = createGate()
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  gate.onResult({ name: 'mcp__phone__screen', arguments: {}, agent: agent('session-1') }, { isError: true })
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
})

test('空闲 15 分钟滑动过期：读屏动作会刷新活跃时间', async () => {
  let clock = 0
  const gate = createGate({ now: () => clock, timeoutMs: IDLE_TIMEOUT_MS })
  succeed(gate, 'mcp__phone__screen')

  clock = 14 * 60 * 1000 + 59 * 1000
  assert.deepEqual(await call(gate, 'mcp__phone__screen'), { kind: 'allow' }) // 刷新活跃时间
  clock += 14 * 60 * 1000 + 59 * 1000
  assert.deepEqual(await call(gate, 'mcp__phone__tap'), { kind: 'allow' })
  clock += 15 * 60 * 1000
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
})

test('切换读屏来源重新弹卡：手机 → 桌面 → 摄像头 → 手机', async () => {
  let clock = 0
  const gate = createGate({ now: () => clock, timeoutMs: IDLE_TIMEOUT_MS })
  succeed(gate, 'mcp__phone__screen')

  // 手机 → sense_now 桌面
  assert.equal((await call(gate, 'sense_now', { action: 'watch' })).kind, 'ask')
  succeed(gate, 'sense_now', { action: 'watch' })
  assert.deepEqual(await call(gate, 'sense_now', { action: 'peek' }), { kind: 'allow' })
  // 同来源（省略 source 沿用 camera 之前需先授权 camera）
  assert.equal((await call(gate, 'sense_now', { action: 'watch', source: 'camera' })).kind, 'ask')
  succeed(gate, 'sense_now', { action: 'watch', source: 'camera' })
  clock += 1000
  // 省略 source 时沿用上一次生效的 camera，仍同来源放行
  assert.deepEqual(await call(gate, 'sense_now', { action: 'peek' }), { kind: 'allow' })
  assert.equal(sourceOf('sense_now', { action: 'watch' }, { senseNowSource: 'camera' }), 'sense_now:camera')
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  succeed(gate, 'mcp__phone__screen')
  assert.deepEqual(await call(gate, 'mcp__phone__key'), { kind: 'allow' })
  // video_index 是新来源
  assert.equal((await call(gate, 'video_index', { action: 'live_capture' })).kind, 'ask')
})

test('apply 同时注册 pre-execute 与 tools/result，端到端开启窗口', async () => {
  const handlers = {}
  apply({ on(name, fn) { handlers[name] = fn } })
  assert.equal(typeof handlers['tools/pre-execute'], 'function')
  assert.equal(typeof handlers['tools/result'], 'function')

  const exec = { name: 'mcp__phone__screen', arguments: {}, agent: agent('e2e') }
  assert.equal((await handlers['tools/pre-execute'](exec, allow)).kind, 'ask')
  handlers['tools/result'](exec, { isError: false })
  assert.deepEqual(await handlers['tools/pre-execute'](exec, allow), { kind: 'allow' })

  const other = { name: 'sense_now', arguments: {}, agent: agent('e2e') }
  assert.equal((await handlers['tools/pre-execute'](other, allow)).kind, 'ask')
})

test('通知在成功开窗时发一次：新开窗、换来源、过期后重开会提醒，窗口内不重复', async () => {
  let clock = 0
  const sent = []
  const gate = createGate({ now: () => clock, notify: (info) => sent.push(info) })

  // 新开窗：成功执行后通知一次
  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].sessionId, 'session-1')
  assert.equal(sent[0].source, 'phone')
  assert.equal(sent[0].timeoutMs, IDLE_TIMEOUT_MS)
  assert.equal(sent[0].agent.id, 'session-1')

  // 窗口内同来源纯读屏放行且不再通知
  assert.deepEqual(await call(gate, 'mcp__phone__screen'), { kind: 'allow' })
  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 1)

  // 窗口内模拟用户操作：放行，成功执行后提醒
  assert.deepEqual(await call(gate, 'mcp__phone__tap'), { kind: 'allow' })
  succeed(gate, 'mcp__phone__tap')
  assert.equal(sent.length, 2)
  assert.equal(sent[1].kind, 'simulate')
  assert.equal(sent[1].label, '点按')

  // 切换来源：授权成功后重新通知
  assert.equal((await call(gate, 'sense_now', {})).kind, 'ask')
  succeed(gate, 'sense_now', {})
  assert.equal(sent.length, 3)
  assert.equal(sent[2].source, 'sense_now:screen')

  // 过期后重新授权并开窗：再次通知
  clock += IDLE_TIMEOUT_MS
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 4)
  assert.equal(sent[3].source, 'phone')

  // 失败或非读屏结果不通知
  gate.onResult({ name: 'mcp__phone__screen', arguments: {}, agent: agent('session-1') }, { isError: true })
  succeed(gate, 'mcp__phone__diagnostics')
  assert.equal(sent.length, 4)
})

test('通知抛异常或返回拒绝的 Promise 不影响开窗放行', async () => {
  const gate = createGate({ notify: () => { throw new Error('sync boom') } })
  succeed(gate, 'mcp__phone__screen')
  assert.deepEqual(await call(gate, 'mcp__phone__screen'), { kind: 'allow' })

  const asyncGate = createGate({ notify: () => Promise.reject(new Error('async boom')) })
  succeed(asyncGate, 'mcp__phone__screen')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(await call(asyncGate, 'mcp__phone__screen'), { kind: 'allow' })
})

test('makeNotifier 通过 ctx.tools.execute 调 mcp__phone__notify，写明来源与会话', async () => {
  const calls = []
  const logs = []
  const ctx = {
    tools: {
      execute: async (input) => {
        calls.push(input)
        return { results: [], additionalContexts: [], concluded: true }
      },
    },
  }
  makeNotifier(ctx, { log: (line) => logs.push(line) })(
    { sessionId: 'sess-9', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS, agent: agent('a1') },
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(calls.length, 1)
  const [toolCall] = calls[0].calls
  assert.equal(toolCall.type, 'tool-call')
  assert.equal(toolCall.name, NOTIFY_TOOL)
  const args = JSON.parse(toolCall.arguments)
  assert.equal(args.title, 'DSH 正在读取屏幕')
  assert.match(args.text, /手机屏幕/)
  assert.match(args.text, /sess-9/)
  assert.match(args.text, /15 分钟/)
  assert.equal(calls[0].agent.id, 'a1')
  assert.ok(calls[0].signal)
  assert.deepEqual(logs, ['result phone session=sess-9: ok'])

  // 没有 tools.execute 时静默跳过但记日志；execute 失败也静默但记日志
  assert.doesNotThrow(() => makeNotifier({}, { log: (line) => logs.push(line) })(
    { sessionId: 'x', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS },
  ))
  assert.match(logs[1], /skipped phone session=x: ctx\.tools\.execute unavailable/)
  const failing = makeNotifier({ tools: { execute: async () => { throw new Error('mcp down') } } }, { log: (line) => logs.push(line) })
  assert.doesNotThrow(() => failing({ sessionId: 'x', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS }))
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.match(logs[2], /failed phone session=x: mcp down/)

  // 通知工具返回 isError 时记录错误文本
  const erroring = makeNotifier(
    { tools: { execute: async () => ({ results: [{ isError: true, content: [{ type: 'text', text: '通知权限未开启' }] }] }) } },
    { log: (line) => logs.push(line) },
  )
  erroring({ sessionId: 'x', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.match(logs[3], /result phone session=x: error 通知权限未开启/)

  // 模拟用户操作：标题和正文换成操作提示
  const before = calls.length
  makeNotifier(ctx, { log: (line) => logs.push(line) })(
    { sessionId: 'sess-9', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS, agent: agent('a1'), kind: 'simulate', label: '点按' },
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(calls.length, before + 1)
  const simulateArgs = JSON.parse(calls[calls.length - 1].calls[0].arguments)
  assert.equal(simulateArgs.title, 'DSH 正在模拟用户操作')
  assert.match(simulateArgs.text, /点按/)
  assert.match(simulateArgs.text, /sess-9/)
  assert.match(simulateArgs.text, /15 分钟/)

  // 破坏性操作（新开窗时）标题换成敏感操作提示
  const beforeSel = calls.length
  makeNotifier(ctx, { log: (line) => logs.push(line) })(
    { sessionId: 'sess-9', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS, agent: agent('a1'), kind: 'destructive', label: '删除行' },
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(calls.length, beforeSel + 1)
  const destructiveArgs = JSON.parse(calls[calls.length - 1].calls[0].arguments)
  assert.equal(destructiveArgs.title, 'DSH 正在执行敏感操作')
  assert.match(destructiveArgs.text, /删除行/)
})

test('插件声明 inject tools，访问 ctx.tools 抛错时会记入诊断日志', () => {
  assert.deepEqual(inject, ['tools'])

  const logs = []
  const ctx = {}
  Object.defineProperty(ctx, 'tools', {
    get() { throw new Error('cannot get property "tools" without inject') },
  })
  assert.doesNotThrow(() => makeNotifier(ctx, { log: (line) => logs.push(line) })(
    { sessionId: 'sess-1', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS },
  ))
  assert.match(logs[0], /threw phone session=sess-1: cannot get property "tools" without inject/)
})

test('热插拔：enabled:false 时门禁直接放行但监听仍注册，dispose 时中止在途通知', async () => {
  assert.equal(isEnabled(undefined), true)
  assert.equal(isEnabled({}), true)
  assert.equal(isEnabled({ enabled: true }), true)
  assert.equal(isEnabled({ enabled: false }), false)

  const disabledHandlers = {}
  apply({ on(name, fn) { disabledHandlers[name] = fn } }, { enabled: false })
  assert.equal(typeof disabledHandlers['tools/pre-execute'], 'function')
  assert.equal(typeof disabledHandlers['tools/result'], 'function')
  assert.equal(typeof disabledHandlers['approval/request'], 'function')
  const disabledExec = { name: 'mcp__phone__screen', arguments: {}, agent: agent('d1') }
  assert.deepEqual(await disabledHandlers['tools/pre-execute'](disabledExec, allow), { kind: 'allow' })

  const handlers = {}
  let aborted = false
  const ctx = {
    on(name, fn) { handlers[name] = fn },
    tools: {
      execute: ({ signal }) => new Promise(() => {
        signal.addEventListener('abort', () => { aborted = true })
      }),
    },
  }
  apply(ctx)
  assert.equal(typeof handlers['tools/pre-execute'], 'function')
  assert.equal(typeof handlers['tools/result'], 'function')
  assert.equal(typeof handlers['dispose'], 'function')

  // 一次成功的读屏会开启窗口并发出通知（在途）
  handlers['tools/result']({ name: 'mcp__phone__screen', arguments: {}, agent: agent('h1') }, { isError: false })
  await new Promise((resolve) => setTimeout(resolve, 5))
  handlers.dispose()
  assert.equal(aborted, true)
})

test('sourceLabel 给各读屏来源可读名称', () => {
  assert.equal(sourceLabel('phone'), '手机屏幕')
  assert.equal(sourceLabel('sense_now:screen'), '桌面画面')
  assert.equal(sourceLabel('sense_now:obs'), 'OBS 画面')
  assert.equal(sourceLabel('sense_now:camera'), '摄像头')
  assert.equal(sourceLabel('sense_now:file'), '视频文件')
  assert.equal(sourceLabel('video_index:live_capture'), '屏幕采集（video_index）')
  assert.equal(sourceLabel('video_index:capture_start'), '截屏采集（video_index）')
  assert.equal(sourceLabel('other'), 'other')
})

test('审批卡命令名显示中文译名：approval/request 前置改写 toolName', async () => {
  assert.equal(TOOL_LABELS['mcp__phone__screen'], '读取屏幕')
  const req = { toolName: 'mcp__phone__open', callId: 'c1', reason: 'x' }
  assert.equal(localizeApproval(req), req)
  assert.equal(req.toolName, '打开应用或链接')
  const unknown = { toolName: 'mcp__phone__whatever' }
  localizeApproval(unknown)
  assert.equal(unknown.toolName, 'mcp__phone__whatever')
  assert.equal(localizeApproval(null), null)

  const handlers = {}
  const options = {}
  apply({ on(name, fn, opts) { handlers[name] = fn; options[name] = opts } })
  assert.equal(typeof handlers['approval/request'], 'function')
  assert.equal(options['approval/request']?.prepend, true)

  let nextCalled = false
  let seenFromNext
  const request = { toolName: 'mcp__phone__tap', callId: 'c2' }
  const outcome = await handlers['approval/request'](request, () => {
    nextCalled = true
    seenFromNext = request.toolName
    return Promise.resolve('allowed-once')
  })
  assert.equal(outcome, 'allowed-once')
  assert.equal(nextCalled, true)
  assert.equal(seenFromNext, '点按屏幕元素')
})

test('通知里优先显示会话标题，没有标题或服务不可用时退回会话编号', async () => {
  const session = { id: 'sess-9' }
  const get = (name) => {
    if (name === 'sessionTitle') return { get: (s) => (s === session ? { title: 'DSH读屏提权门禁与自动允许通知改造' } : undefined) }
    if (name === 'sessions') return { get: (id) => (id === 'sess-9' ? session : undefined) }
    return undefined
  }
  assert.equal(sessionLabelOf({ get }, 'sess-9'), '会话「DSH读屏提权门禁与自动允许通知改造」')
  assert.equal(sessionLabelOf({ get }, 'other'), '会话 other')
  assert.equal(sessionLabelOf({ get }, 'sess-9', { id: 'a1', session }), '会话「DSH读屏提权门禁与自动允许通知改造」')
  assert.equal(sessionLabelOf({}, 'sess-9'), '会话 sess-9')
  assert.equal(sessionLabelOf({ get: () => { throw new Error('boom') } }, 'sess-9'), '会话 sess-9')

  const calls = []
  const ctx = {
    get,
    tools: {
      execute: async (input) => {
        calls.push(input)
        return { results: [], additionalContexts: [], concluded: true }
      },
    },
  }
  makeNotifier(ctx, { log: () => {} })({ sessionId: 'sess-9', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS, agent: agent('a1') })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const args = JSON.parse(calls[0].calls[0].arguments)
  assert.match(args.text, /会话「DSH读屏提权门禁与自动允许通知改造」/)
  assert.doesNotMatch(args.text, /sess-9/)

  // 模拟用户操作同样用会话标题
  makeNotifier(ctx, { log: () => {} })({ sessionId: 'sess-9', source: 'phone', timeoutMs: IDLE_TIMEOUT_MS, agent: agent('a1'), kind: 'simulate', label: '滚动' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const simulateArgs = JSON.parse(calls[1].calls[0].arguments)
  assert.equal(simulateArgs.title, 'DSH 正在模拟用户操作')
  assert.match(simulateArgs.text, /^滚动 · 会话「DSH读屏提权门禁与自动允许通知改造」/)
})

test('设置页 Config schema：顶层分组、Shell 开关独立、window/turn 独立且兼容旧版', () => {
  const schema = Config.toJSON()
  const root = schema.refs[schema.uid]
  assert.deepEqual(Object.keys(root.dict), ['enabled', 'shellEnabled', 'flowMode', 'mainWindow', 'simulateWindow', 'shellWindow', 'mainTurn', 'simulateTurn', 'shellTurn'])

  const defaults = Config({})
  assert.equal(defaults.enabled, true)
  assert.equal(defaults.shellEnabled, true)
  assert.equal(defaults.flowMode, 'window')
  assert.deepEqual(Object.keys(defaults.mainWindow), ['gateRead', 'autoWindow', 'gateOpen', 'gateDestructive', 'windowMinutes', 'notify', 'localizeTitles'])
  assert.deepEqual(Object.keys(defaults.simulateWindow), SIMULATE_FEATURE_KEYS)
  assert.deepEqual(Object.keys(defaults.shellWindow), ['shellGateRead', 'shellGateSimulate', 'shellGateOpen', 'shellGateUninstall', 'shellGateDestructive', 'shellUnknownAsk', 'shellNotify'])
  assert.equal(defaults.mainTurn.windowMinutes, 15)
  assert.equal(defaults.shellTurn.shellUnknownAsk, true)
  for (const mode of ['shellWindow', 'shellTurn']) {
    for (const [key, node] of Object.entries(Config.dict[mode].dict)) {
      assert.equal(node.meta.description.zh.startsWith('Shell '), false, `${mode}.${key}`)
    }
  }
  assert.ok(Config.dict.mainWindow.dict.gateDestructive.meta.description.zh.startsWith('删除或清空前确认：'))
  assert.equal(Config.dict.mainTurn.meta.description.zh.includes('模式）'), false)

  const custom = Config({
    flowMode: 'turn',
    shellEnabled: false,
    mainWindow: { gateRead: false, windowMinutes: 5 },
    simulateWindow: { simulateTap: false },
    shellWindow: { shellGateRead: false },
    mainTurn: { windowMinutes: 25 },
    simulateTurn: { simulateTap: false },
    shellTurn: { shellNotify: false },
  })
  assert.equal(custom.mainWindow.gateRead, false)
  assert.equal(custom.mainTurn.gateRead, true)
  assert.equal(custom.simulateWindow.simulateTap, false)
  assert.equal(custom.simulateTurn.simulateTap, false)
  assert.equal(custom.shellEnabled, false)
  assert.equal(resolveFeatures(custom).gateRead, true)
  assert.equal(resolveFeatures(custom, 'window').gateRead, false)
  assert.equal(resolveFeatures(custom, 'window').simulateTap, false)
  assert.equal(resolveFeatures(custom, 'window').shellEnabled, false)
  assert.equal(resolveFeatures(custom, 'turn').shellNotify, false)
  assert.equal(windowMinutesOf(custom), 25)
  assert.equal(windowMinutesOf(custom, 'window'), 5)

  // 旧版扁平配置作为未写分组字段的兼容回退
  assert.deepEqual(resolveFeatures({}), DEFAULT_FEATURES)
  assert.equal(resolveFeatures({ gateOpen: false }).gateOpen, false)
  assert.equal(resolveFeatures({ gateOpen: false }).gateRead, true)
  const legacyOff = resolveFeatures({ gateSimulate: false })
  for (const key of SIMULATE_FEATURE_KEYS) assert.equal(legacyOff[key], false, key)
  assert.equal(resolveFeatures({ gateSimulate: false, simulateTap: true }).simulateTap, true)
  assert.equal(windowMinutesOf({}), 15)
  assert.equal(windowMinutesOf({ windowMinutes: 30 }), 30)
  assert.equal(windowMinutesOf({ windowMinutes: 31 }), 15)
  assert.equal(windowMinutesOf({ windowMinutes: 1440 }), 15)
  assert.equal(windowMinutesOf({ windowMinutes: 0 }), 15)
  assert.equal(windowMinutesOf({ windowMinutes: 'x' }), 15)

  // 旧预览.5 的 main/shell 嵌套配置也作为回退读取
  const legacyNested = {
    flowMode: 'turn',
    main: { window: { gateRead: false, windowMinutes: 5, simulate: { simulateTap: false } }, turn: { windowMinutes: 25 } },
    shell: { window: { shellEnabled: false, shellGateRead: false }, turn: { shellEnabled: true, shellNotify: false } },
  }
  assert.equal(resolveFeatures(legacyNested, 'window').gateRead, false)
  assert.equal(resolveFeatures(legacyNested, 'window').simulateTap, false)
  assert.equal(resolveFeatures(legacyNested, 'window').shellEnabled, false)
  assert.equal(resolveFeatures(legacyNested, 'turn').shellEnabled, true)
  assert.equal(resolveFeatures(legacyNested, 'turn').shellNotify, false)
  assert.equal(windowMinutesOf(legacyNested), 25)
})

test('设置页只显示当前模式：隐藏非当前模式分组，关闭 Shell 后隐藏 Shell 组', () => {
  const keys = ['mainWindow', 'simulateWindow', 'shellWindow', 'mainTurn', 'simulateTurn', 'shellTurn']
  const hiddenOf = (key) => Config.dict[key].meta?.hidden
  const reset = () => { for (const key of keys) Config.dict[key].meta.hidden = false }

  assert.equal(syncModeSchema({ flowMode: 'window', shellEnabled: true }), 'window')
  for (const key of keys) assert.equal(hiddenOf(key), !key.includes('Window'), key)

  assert.equal(syncModeSchema({ flowMode: 'turn', shellEnabled: true }), 'turn')
  for (const key of keys) assert.equal(hiddenOf(key), !key.includes('Turn'), key)

  assert.equal(syncModeSchema({ flowMode: 'window', shellEnabled: false }), 'window')
  assert.equal(hiddenOf('mainWindow'), false)
  assert.equal(hiddenOf('simulateWindow'), false)
  assert.equal(hiddenOf('shellWindow'), true)
  assert.equal(hiddenOf('mainTurn'), true)
  assert.equal(hiddenOf('shellTurn'), true)

  assert.equal(syncModeSchema({ flowMode: 'turn', shellEnabled: false }), 'turn')
  assert.equal(hiddenOf('mainTurn'), false)
  assert.equal(hiddenOf('simulateTurn'), false)
  assert.equal(hiddenOf('shellTurn'), true)

  // 旧版嵌套 shell.<mode>.shellEnabled=false 也隐藏 Shell 组；非法 flowMode 回退 window
  assert.equal(syncModeSchema({ flowMode: 'bad', shell: { window: { shellEnabled: false } } }), 'window')
  assert.equal(hiddenOf('mainWindow'), false)
  assert.equal(hiddenOf('shellWindow'), true)
  assert.equal(hiddenOf('mainTurn'), true)

  const values = Config({ flowMode: 'turn' })
  assert.equal(values.mainWindow.windowMinutes, 15)
  assert.equal(values.mainTurn.windowMinutes, 15)
  reset()
})

test('功能开关解耦：可分别关闭读屏、模拟、打开、删除门禁', async () => {
  assert.equal((await call(createGate(), 'mcp__phone__screen')).kind, 'ask')

  const noRead = createGate({ features: { gateRead: false } })
  assert.deepEqual(await call(noRead, 'mcp__phone__screen'), { kind: 'allow' })
  succeed(noRead, 'mcp__phone__screen')
  assert.deepEqual(await call(noRead, 'mcp__phone__tap'), { kind: 'allow' })

  const noOpen = createGate({ features: { gateOpen: false } })
  assert.deepEqual(await call(noOpen, 'mcp__phone__open', { app: '时钟' }), { kind: 'allow' })

  const noDelete = createGate({ features: { gateDestructive: false } })
  assert.deepEqual(await call(noDelete, 'mcp__phone__tap', { on: { text: '删除' } }), { kind: 'allow' })

  const noSimulate = createGate({ features: { gateSimulate: false } })
  assert.deepEqual(await call(noSimulate, 'mcp__phone__tap'), { kind: 'allow' })
  succeed(noSimulate, 'mcp__phone__tap')
  assert.equal((await call(noSimulate, 'mcp__phone__screen')).kind, 'ask')
})

test('普通模拟动作逐项解耦：每个动作可单独关闭，关闭的动作用真实结果也不开窗', async () => {
  assert.deepEqual(simulateActionsOf('mcp__phone__tap', {}), ['simulateTap'])
  assert.deepEqual(simulateActionsOf('mcp__phone__tap', { long: true }), ['simulateLongPress'])
  assert.deepEqual(simulateActionsOf('mcp__phone__tap_xy', { action: 'swipe' }), ['simulateSwipe'])
  assert.deepEqual(simulateActionsOf('mcp__phone__tap_xy', { x: 1 }), ['simulateTapXY'])
  assert.deepEqual(simulateActionsOf('mcp__phone__run', { steps: [{ do: 'tap' }, { do: 'scroll' }] }).sort(), ['simulateScroll', 'simulateTap'])

  const noTap = createGate({ features: { simulateTap: false, autoWindow: false } })
  succeed(noTap, 'mcp__phone__screen')
  assert.deepEqual(await call(noTap, 'mcp__phone__tap'), { kind: 'allow' })
  assert.equal((await call(noTap, 'mcp__phone__tap', { long: true })).kind, 'ask')
  assert.equal((await call(noTap, 'mcp__phone__scroll')).kind, 'ask')
  succeed(noTap, 'mcp__phone__tap')
  assert.equal((await call(noTap, 'mcp__phone__screen')).kind, 'ask')

  const noScroll = createGate({ features: { simulateScroll: false, autoWindow: false } })
  succeed(noScroll, 'mcp__phone__screen')
  assert.deepEqual(await call(noScroll, 'mcp__phone__scroll', { direction: 'down' }), { kind: 'allow' })
  assert.equal((await call(noScroll, 'mcp__phone__tap')).kind, 'ask')

  const noSwipe = createGate({ features: { simulateSwipe: false, autoWindow: false } })
  succeed(noSwipe, 'mcp__phone__screen')
  assert.deepEqual(await call(noSwipe, 'mcp__phone__tap_xy', { action: 'swipe' }), { kind: 'allow' })
  assert.equal((await call(noSwipe, 'mcp__phone__tap_xy', { x: 1 })).kind, 'ask')

  const noType = createGate({ features: { simulateType: false } })
  assert.deepEqual(await call(noType, 'mcp__phone__type', { text: 'hello' }), { kind: 'allow' })
  const noKey = createGate({ features: { simulateKey: false } })
  assert.deepEqual(await call(noKey, 'mcp__phone__key', { key: 'back' }), { kind: 'allow' })

  const mixed = createGate({ features: { simulateTap: false, autoWindow: false } })
  succeed(mixed, 'mcp__phone__screen')
  assert.equal((await call(mixed, 'mcp__phone__run', { steps: [{ do: 'tap' }, { do: 'scroll' }] })).kind, 'ask')
  const none = createGate({ features: { simulateTap: false, simulateScroll: false, autoWindow: false } })
  succeed(none, 'mcp__phone__screen')
  assert.deepEqual(await call(none, 'mcp__phone__run', { steps: [{ do: 'tap' }, { do: 'scroll' }] }), { kind: 'allow' })
})

test('读屏窗口与通知开关：autoWindow=false 不开窗，notify=false 静默但窗口仍生效', async () => {
  const quiet = []
  const noWindow = createGate({ features: { autoWindow: false }, notify: (info) => quiet.push(info) })
  assert.equal((await call(noWindow, 'mcp__phone__screen')).kind, 'ask')
  succeed(noWindow, 'mcp__phone__screen')
  assert.equal(quiet.length, 0)
  assert.equal((await call(noWindow, 'mcp__phone__screen')).kind, 'ask')
  assert.equal((await call(noWindow, 'mcp__phone__tap')).kind, 'ask')

  const silent = []
  const noNotify = createGate({ features: { notify: false }, notify: (info) => silent.push(info) })
  succeed(noNotify, 'mcp__phone__screen')
  assert.equal(silent.length, 0)
  assert.deepEqual(await call(noNotify, 'mcp__phone__screen'), { kind: 'allow' })
})

test('apply 可由配置关闭标题译名，同时保持门禁监听注册', () => {
  const handlers = {}
  apply({ on(name, fn) { handlers[name] = fn } }, { localizeTitles: false })
  assert.equal(typeof handlers['tools/pre-execute'], 'function')
  assert.equal(typeof handlers['tools/result'], 'function')
  assert.equal(typeof handlers['approval/request'], 'function')
  const request = { toolName: 'mcp__phone__open' }
  return handlers['approval/request'](request, () => Promise.resolve('ok')).then((outcome) => {
    assert.equal(outcome, 'ok')
    assert.equal(request.toolName, 'mcp__phone__open')
  })
})

test('授权卡说明行带具体详情：读屏来源、打开对象、模拟动作', async () => {
  const gate = createGate()
  const read = await call(gate, 'mcp__phone__screen')
  assert.equal(read.displayReason.zh, '请授权：读取屏幕（手机屏幕）')
  assert.equal(read.displayReason.en, 'Please authorize: read the screen (手机屏幕)')
  const desktop = await call(gate, 'sense_now', { source: 'obs' })
  assert.equal(desktop.displayReason.zh, '请授权：读取屏幕（OBS 画面）')

  assert.equal(openDetail({ app: 'zte.com.cn.filer' }), '文件管理')
  assert.equal(openDetail({ app: 'com.example.unlisted' }), 'com.example.unlisted')
  assert.equal(openDetail({ app: '时钟' }), '时钟')
  assert.equal(openDetail({ url: 'https://example.com/path?token=secret#x' }), 'https://example.com')
  assert.equal(openDetail({ url: 'not a url' }), '链接')
  assert.equal(openDetail({}), '应用或链接')

  succeed(gate, 'mcp__phone__screen')
  const openApp = await call(gate, 'mcp__phone__open', { app: 'zte.com.cn.alarmclock' })
  assert.equal(openApp.displayReason.zh, '请授权：打开应用或链接（时钟）')
  const openUrl = await call(gate, 'mcp__phone__open', { url: 'https://example.com/a?token=abc' })
  assert.equal(openUrl.displayReason.zh, '请授权：打开应用或链接（https://example.com）')
  assert.doesNotMatch(openUrl.displayReason.zh, /token|abc/)
  const noWin = createGate({ features: { autoWindow: false } })
  succeed(noWin, 'mcp__phone__screen')
  const sim = await call(noWin, 'mcp__phone__tap', { on: { text: '设置' } })
  assert.equal(sim.kind, 'ask')
  assert.equal(sim.displayReason.zh, '请授权：模拟用户操作（点按）')
})

test('卸载应用独立 uninstall 类型：界面与 shell 命令统一文案，窗口内也要确认，成功不续窗不通知', async () => {
  let clock = 0
  const sent = []
  const gate = createGate({ now: () => clock, notify: (info) => sent.push(info) })
  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 1)

  const uiUninstall = { on: { text: '卸载' } }
  assert.equal(looksUninstall(uiUninstall), true)
  const askedUi = await call(gate, 'mcp__phone__tap', uiUninstall)
  assert.equal(askedUi.kind, 'ask')
  assert.equal(askedUi.displayReason.zh, '请授权：卸载应用')
  succeed(gate, 'mcp__phone__tap', uiUninstall)
  assert.equal(sent.length, 1)

  const shellUninstall = { command: 'pm uninstall --user 0 com.example.game' }
  assert.deepEqual(operationOf('mcp__phone__android_shell', shellUninstall), { kind: 'uninstall', label: '卸载应用', detail: 'com.example.game' })
  const askedShell = await call(gate, 'mcp__phone__android_shell', shellUninstall)
  assert.equal(askedShell.kind, 'ask')
  assert.equal(askedShell.displayReason.zh, '请授权：卸载应用（com.example.game）')
  succeed(gate, 'mcp__phone__android_shell', shellUninstall)
  assert.equal(sent.length, 1)

  // 卸载成功不续窗：15 分钟后窗口过期，读屏重新 ask
  clock += IDLE_TIMEOUT_MS
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
})

test('android_shell 分类：读屏/模拟/打开/卸载按各自规则，未知或复合命令每次确认', async () => {
  assert.equal(shellOperation('screencap -p /sdcard/a.png').kind, 'read')
  assert.equal(shellOperation('uiautomator dump /sdcard/ui.xml').kind, 'read')
  assert.equal(shellOperation('input tap 500 500').kind, 'simulate')
  assert.deepEqual(simulateActionsOf('mcp__phone__android_shell', { command: 'input tap 500 500' }), ['simulateTap'])
  assert.deepEqual(simulateActionsOf('mcp__phone__android_shell', { command: 'input swipe 1 2 3 4; input text hello' }), ['simulateSwipe', 'simulateType'])
  assert.equal(shellOperation('am start -n zte.com.cn.alarmclock/.MainActivity').kind, 'open')
  assert.equal(shellOperation('am start -n zte.com.cn.alarmclock/.MainActivity').detail, '时钟')
  assert.equal(shellOperation('pm uninstall com.foo').kind, 'uninstall')
  assert.equal(shellOperation("su -c 'pm uninstall com.foo'").kind, 'uninstall')
  assert.equal(shellOperation('input keyevent 67').kind, 'destructive')
  assert.equal(shellOperation('dumpsys battery').kind, 'shell')
  assert.equal(shellOperation('screencap -p /sdcard/a.png; rm -rf /sdcard/x').kind, 'shell')
  assert.equal(shellOperation('pm uninstall com.foo; input tap 1 2').kind, 'uninstall')
  assert.equal(shellOperation('').kind, 'shell')

  let clock = 0
  const sent = []
  const gate = createGate({ now: () => clock, notify: (info) => sent.push(info) })
  succeed(gate, 'mcp__phone__screen')
  assert.equal(sent.length, 1)

  // 读屏类 shell 命令共享 phone 窗口，直接放行
  assert.deepEqual(await call(gate, 'mcp__phone__android_shell', { command: 'screencap -p /sdcard/a.png' }), { kind: 'allow' })
  // 窗口内模拟：放行并提醒
  const tap = { command: 'input tap 500 500' }
  assert.deepEqual(await call(gate, 'mcp__phone__android_shell', tap), { kind: 'allow' })
  succeed(gate, 'mcp__phone__android_shell', tap)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].kind, 'simulate')
  assert.equal(sent[1].label, 'Shell 模拟：点按')

  // 打开/未知/删除：每次确认
  const open = { command: 'am start -n zte.com.cn.alarmclock/.MainActivity' }
  const openAsk = await call(gate, 'mcp__phone__android_shell', open)
  assert.equal(openAsk.kind, 'ask')
  assert.equal(openAsk.displayReason.zh, '请授权：打开应用或链接（时钟）')
  succeed(gate, 'mcp__phone__android_shell', open)
  assert.equal(sent.length, 2)

  const unkAsk = await call(gate, 'mcp__phone__android_shell', { command: 'dumpsys battery' })
  assert.equal(unkAsk.kind, 'ask')
  assert.equal(unkAsk.displayReason.zh, '请授权：执行 Android Shell 命令（dumpsys battery）')
  const mixedAsk = await call(gate, 'mcp__phone__android_shell', { command: 'screencap -p /sdcard/a.png; rm -rf /sdcard/x' })
  assert.equal(mixedAsk.kind, 'ask')
  assert.equal(mixedAsk.displayReason.zh, '请授权：执行 Android Shell 命令（screencap -p /sdcard/a.png; rm -rf /sdcard/x）')
  const delAsk = await call(gate, 'mcp__phone__android_shell', { command: 'input keyevent 67' })
  assert.equal(delAsk.kind, 'ask')
  assert.equal(delAsk.displayReason.zh, '请授权：删除或清空（删除类按键）')

  // 打开到过期时间：窗口未因打开/未知操作续期，读屏重新 ask
  clock += IDLE_TIMEOUT_MS
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')

  // 单动作开关对 shell 模拟命令同样生效
  const noTap = createGate({ features: { simulateTap: false } })
  assert.deepEqual(await call(noTap, 'mcp__phone__android_shell', { command: 'input tap 1 2' }), { kind: 'allow' })
})

test('run 多步删除的授权卡详情按「多步操作：…」格式显示', async () => {
  const gate = createGate()
  succeed(gate, 'mcp__phone__screen')
  const asked = await call(gate, 'mcp__phone__run', { steps: [{ do: 'tap', on: { text: '删除行' } }, { do: 'scroll' }] })
  assert.equal(asked.kind, 'ask')
  assert.equal(asked.displayReason.zh, '请授权：删除或清空（多步操作：点按、滚动）')
  assert.equal(asked.displayReason.en, 'Please authorize: delete or clear (多步操作：点按、滚动)')
  const uninstall = await call(gate, 'mcp__phone__run', { steps: [{ do: 'tap', on: { text: '卸载' } }, { do: 'scroll' }] })
  assert.equal(uninstall.displayReason.zh, '请授权：卸载应用')
})

test('生效范围：流程外只拦读屏入口（纯读屏或 run 含 read 步骤），其余手机操作直接放行', async () => {
  const sent = []
  const gate = createGate({ notify: (info) => sent.push(info) })
  // 流程外：模拟/打开/删除/卸载/shell 与不含 read 的 run 都直接放行，不弹卡不通知
  assert.deepEqual(await call(gate, 'mcp__phone__tap'), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'mcp__phone__open', { app: '时钟' }), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'mcp__phone__tap', { on: { text: '删除' } }), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'mcp__phone__android_shell', { command: 'pm uninstall com.foo' }), { kind: 'allow' })
  assert.deepEqual(await call(gate, 'mcp__phone__run', { steps: [{ do: 'tap', on: { text: '设置' } }, { do: 'scroll', direction: 'down' }] }), { kind: 'allow' })
  // 流程入口：纯读屏和含 do:'read' 的 run 都先确认
  const runOpenRead = { steps: [{ do: 'open', app: '时钟' }, { do: 'read' }] }
  const runEntry = await call(gate, 'mcp__phone__run', runOpenRead)
  assert.equal(runEntry.kind, 'ask')
  assert.equal(runEntry.displayReason.zh, '请授权：读取屏幕（手机屏幕）')
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  assert.equal(sent.length, 0)
  // run 里读屏成功（允许后执行）也能建立流程：打开、删除恢复每次确认，窗口只通知一次
  succeed(gate, 'mcp__phone__run', runOpenRead)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].kind, 'read')
  assert.equal((await call(gate, 'mcp__phone__open', { app: '时钟' })).kind, 'ask')
  assert.equal((await call(gate, 'mcp__phone__tap', { on: { text: '删除' } })).kind, 'ask')
  assert.deepEqual(await call(gate, 'mcp__phone__screen'), { kind: 'allow' })
})

test('流程外读屏入口受 gateRead 控制；关闭后 run 含 read 也不弹卡，成功读屏仍建立流程', async () => {
  const gate = createGate({ features: { gateRead: false } })
  const runOpenRead = { steps: [{ do: 'open', app: '时钟' }, { do: 'read' }] }
  assert.deepEqual(await call(gate, 'mcp__phone__run', runOpenRead), { kind: 'allow' })
  succeed(gate, 'mcp__phone__run', runOpenRead)
  // 流程已建立、窗口已开：窗口内纯读屏放行，打开仍确认
  assert.deepEqual(await call(gate, 'mcp__phone__screen'), { kind: 'allow' })
  assert.equal((await call(gate, 'mcp__phone__open', { app: '时钟' })).kind, 'ask')
})

test('run 里的读屏成功也建立 turn 流程（无窗口），回合结束后恢复流程外', async () => {
  const gate = createGate({ flowMode: 'turn', features: { autoWindow: false } })
  const runOpenRead = { steps: [{ do: 'open', app: '时钟' }, { do: 'read' }] }
  assert.equal((await call(gate, 'mcp__phone__run', runOpenRead)).kind, 'ask')
  succeed(gate, 'mcp__phone__run', runOpenRead)
  assert.equal((await call(gate, 'mcp__phone__open', { app: '时钟' })).kind, 'ask')
  gate.onTurnEnd('session-1')
  assert.deepEqual(await call(gate, 'mcp__phone__open', { app: '时钟' }), { kind: 'allow' })
})

test('flowMode=window：流程与读屏窗口同寿命，过期后非读屏操作放行', async () => {
  let clock = 0
  const gate = createGate({ now: () => clock, flowMode: 'window' })
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  succeed(gate, 'mcp__phone__screen')
  assert.equal((await call(gate, 'mcp__phone__open', { app: '时钟' })).kind, 'ask')
  clock += IDLE_TIMEOUT_MS
  assert.deepEqual(await call(gate, 'mcp__phone__open', { app: '时钟' }), { kind: 'allow' })
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
})

test('flowMode=turn：流程持续到回合结束，回合结束后只留读屏入口确认', async () => {
  let clock = 0
  const gate = createGate({ now: () => clock, flowMode: 'turn', features: { autoWindow: false } })
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  succeed(gate, 'mcp__phone__screen') // 读屏成功进入流程（窗口未开）
  assert.equal((await call(gate, 'mcp__phone__tap')).kind, 'ask') // 流程内、窗口外 → 确认
  assert.equal((await call(gate, 'mcp__phone__open', { app: '时钟' })).kind, 'ask')
  clock += IDLE_TIMEOUT_MS
  assert.equal((await call(gate, 'mcp__phone__open', { app: '时钟' })).kind, 'ask') // turn 流程不因空闲结束
  gate.onTurnEnd('session-1')
  assert.deepEqual(await call(gate, 'mcp__phone__open', { app: '时钟' }), { kind: 'allow' })
  assert.equal((await call(gate, 'mcp__phone__screen')).kind, 'ask')
  // 另一会话不受影响
  succeed(gate, 'mcp__phone__screen', {}, 'session-2')
  assert.equal((await call(gate, 'mcp__phone__open', { app: '时钟' }, 'session-2')).kind, 'ask')
  gate.onTurnEnd('session-2')
  assert.deepEqual(await call(gate, 'mcp__phone__open', { app: '时钟' }, 'session-2'), { kind: 'allow' })
})

test('android_shell 独立参数组：shell* 开关与主门禁互不影响', async () => {
  const noShell = createGate({ features: { shellEnabled: false } })
  succeed(noShell, 'mcp__phone__screen')
  assert.deepEqual(await call(noShell, 'mcp__phone__android_shell', { command: 'pm uninstall com.foo' }), { kind: 'allow' })
  assert.equal((await call(noShell, 'mcp__phone__open', { app: '时钟' })).kind, 'ask')

  const noShellOpen = createGate({ features: { shellGateOpen: false } })
  succeed(noShellOpen, 'mcp__phone__screen')
  assert.deepEqual(await call(noShellOpen, 'mcp__phone__android_shell', { command: 'am start -n zte.com.cn.alarmclock/.MainActivity' }), { kind: 'allow' })
  assert.equal((await call(noShellOpen, 'mcp__phone__open', { app: '时钟' })).kind, 'ask')

  const noUninstall = createGate({ features: { shellGateUninstall: false } })
  succeed(noUninstall, 'mcp__phone__screen')
  assert.deepEqual(await call(noUninstall, 'mcp__phone__android_shell', { command: 'pm uninstall com.foo' }), { kind: 'allow' })

  const noDestructive = createGate({ features: { shellGateDestructive: false } })
  succeed(noDestructive, 'mcp__phone__screen')
  assert.deepEqual(await call(noDestructive, 'mcp__phone__android_shell', { command: 'input keyevent 67' }), { kind: 'allow' })

  const noUnknown = createGate({ features: { shellUnknownAsk: false } })
  succeed(noUnknown, 'mcp__phone__screen')
  assert.deepEqual(await call(noUnknown, 'mcp__phone__android_shell', { command: 'dumpsys battery' }), { kind: 'allow' })

  const noRead = createGate({ features: { shellGateRead: false } })
  assert.deepEqual(await call(noRead, 'mcp__phone__android_shell', { command: 'screencap -p /sdcard/a.png' }), { kind: 'allow' })

  // 主门禁关闭不影响 shell 组；shellGateSimulate 控制 shell 模拟命令
  const noMainOpen = createGate({ features: { gateOpen: false } })
  succeed(noMainOpen, 'mcp__phone__screen')
  assert.deepEqual(await call(noMainOpen, 'mcp__phone__open', { app: '时钟' }), { kind: 'allow' })
  assert.equal((await call(noMainOpen, 'mcp__phone__android_shell', { command: 'am start -n zte.com.cn.alarmclock/.MainActivity' })).kind, 'ask')

  const noShellSim = createGate({ features: { shellGateSimulate: false, autoWindow: false } })
  succeed(noShellSim, 'mcp__phone__screen')
  assert.deepEqual(await call(noShellSim, 'mcp__phone__android_shell', { command: 'input tap 1 2' }), { kind: 'allow' })
})

test('路径脱敏：只保留根/下级/上一级/当前名，URL 只留协议与域名', () => {
  assert.equal(redactPath('/storage/emulated/0/Download/测试.txt'), '/storage/emulated/…/Download/测试.txt')
  assert.equal(redactPath('/sdcard/DCIM/Camera/photo.jpg'), '/sdcard/DCIM/Camera/photo.jpg')
  assert.equal(redactPath('/sdcard/DCIM/Camera/sub/photo.jpg'), '/sdcard/DCIM/…/sub/photo.jpg')
  assert.equal(redactPath('/a/b/c'), '/a/b/c')
  assert.equal(redactPath('/a/b/c/d/'), '/a/b/c/d/')
  assert.equal(redactPath('/a/b/c/d/e/'), '/a/b/…/d/e/')
  assert.equal(redactPath('foo/bar/baz/qux'), 'foo/bar/baz/qux')
  assert.equal(redactPath('foo/bar/x/baz/qux'), 'foo/bar/…/baz/qux')
  assert.equal(redactPaths('打开 /storage/emulated/0/Download/测试.txt 和 https://example.com/a/b?x=1'), '打开 /storage/emulated/…/Download/测试.txt 和 https://example.com')
})

test('flowMode 配置解析与 apply 订阅：始终订阅 session/event 以支持运行中切换模式', () => {
  assert.equal(resolveFlowMode({}), 'window')
  assert.equal(resolveFlowMode({ flowMode: 'turn' }), 'turn')
  assert.equal(resolveFlowMode({ flowMode: 'WINDOW' }), 'window')
  assert.equal(resolveFlowMode({ flowMode: 'nope' }), 'window')

  const turn = {}
  apply({ on(name, fn) { turn[name] = fn } }, { flowMode: 'turn' })
  assert.equal(typeof turn['session/event'], 'function')
  const win = {}
  apply({ on(name, fn) { win[name] = fn } }, {})
  assert.equal(typeof win['session/event'], 'function')
  assert.equal(typeof win['tools/pre-execute'], 'function')
})

function collectView(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) collectView(item, out)
    return out
  }
  out.push(node)
  if (node.children) collectView(node.children, out)
  return out
}

test('自定义设置面板视图：v2 表单、只含当前模式、组名无前缀、关闭 Shell 隐藏组', () => {
  const view = buildPanelView({
    flowMode: 'turn',
    mainTurn: { gateRead: false, windowMinutes: 5 },
    simulateTurn: { simulateTap: false },
    shellTurn: { shellNotify: false },
  })
  assert.equal(view.v, 2)
  assert.equal(view.type, 'stack')
  assert.equal(view.title, '读屏授权确认')
  assert.equal(view.children[0].type, 'stack')
  assert.deepEqual(view.children[0].children, { $: 'data.uiStatus' })
  const form = view.children.find((node) => node.type === 'form')
  assert.equal(form.type, 'form')
  assert.equal(form.submit, 'save')
  assert.deepEqual(form.children.at(-1).children, { $: 'data.uiStatus' })
  const nodes = collectView(form)
  const binds = nodes.filter((node) => node.bind).map((node) => node.bind)
  assert.equal(binds.includes('data.form.enabled'), true)
  assert.equal(binds.includes('data.form.shellEnabled'), true)
  assert.equal(binds.includes('data.form.flowMode'), true)
  assert.equal(binds.includes('data.form.mainTurn.windowMinutes'), true)
  assert.equal(binds.includes('data.form.simulateTurn.simulateTap'), true)
  assert.equal(binds.includes('data.form.shellTurn.shellNotify'), true)
  assert.equal(binds.some((key) => key.startsWith('data.form.mainWindow.') || key.startsWith('data.form.simulateWindow.') || key.startsWith('data.form.shellWindow.')), false)
  assert.equal(nodes.find((node) => node.bind === 'data.form.mainTurn.gateRead').value, false)
  assert.equal(new Set(binds).size, binds.length)
  assert.deepEqual(nodes.filter((node) => node.type === 'collapsible').map((node) => node.label), ['主门禁组', '模拟手机操控', 'Android Shell 组'])
  assert.equal(nodes.some((node) => node.label?.includes('›') || node.label?.includes('·')), false)

  const noShell = collectView(buildPanelView({ shellEnabled: false }))
  assert.deepEqual(noShell.filter((node) => node.type === 'collapsible').map((node) => node.label), ['主门禁组', '模拟手机操控'])
})

test('面板表单取值：data.form.* 写回独立模式并校验非法值', () => {
  const next = applyFormValues(normalizeSettings({}), {
    'data.form.shellEnabled': false,
    'data.form.flowMode': 'turn',
    'data.form.mainTurn.gateRead': false,
    'data.form.mainTurn.windowMinutes': 5,
    'data.form.simulateTurn.simulateType': false,
    'data.form.shellTurn.shellNotify': false,
  })
  assert.equal(next.shellEnabled, false)
  assert.equal(next.flowMode, 'turn')
  assert.equal(next.mainTurn.gateRead, false)
  assert.equal(next.mainWindow.gateRead, true)
  assert.equal(next.mainTurn.windowMinutes, 5)
  assert.equal(next.mainWindow.windowMinutes, 15)
  assert.equal(next.simulateTurn.simulateType, false)
  assert.equal(next.simulateWindow.simulateType, true)
  assert.equal(next.shellTurn.shellNotify, false)
  assert.equal(next.shellWindow.shellNotify, true)
  assert.throws(() => applyFormValues(next, { 'data.form.mainTurn.windowMinutes': 31 }), /1–30/)
  assert.throws(() => applyFormValues(next, { 'data.form.mainTurn.gateRead': 'yes' }), /开关值/)
  assert.throws(() => applyFormValues(next, { 'data.form.nope': true }), /未知设置项/)
})

test('面板设置持久化与读取：原子写入 JSON，终端/App 共用同一份文件', () => {
  const file = `/tmp/dsh-screen-read-confirm-test-${process.pid}.json`
  const saved = persistSettings({ flowMode: 'turn', mainTurn: { windowMinutes: 7, gateRead: false }, shellEnabled: false }, file)
  assert.equal(saved.flowMode, 'turn')
  assert.equal(saved.mainTurn.windowMinutes, 7)
  assert.equal(saved.mainTurn.gateRead, false)
  const loaded = loadSettings({}, file)
  assert.equal(loaded.shellEnabled, false)
  assert.equal(loaded.mainWindow.gateRead, true)
  assert.deepEqual(loadSettings({ flowMode: 'window' }, `${file}.missing`).flowMode, 'window')
  unlinkSync(file)
})

test('apply 注册自定义 dshGo 设置面板，保存动作更新运行配置与视图', () => {
  let panelId
  let panelDef
  const handlers = {}
  const ctx = {
    on(name, fn) { handlers[name] = fn },
    inject(deps, cb) {
      assert.deepEqual(deps, ['dshGo'])
      cb({
        on() {},
        dshGo: { panel(id, def) { panelId = id; panelDef = def; return () => {} } },
      })
    },
    tools: { execute: async () => ({ results: [] }) },
  }
  process.env.DSH_SCREEN_READ_CONFIRM_CONFIG = `/tmp/dsh-screen-read-confirm-test-apply-${process.pid}.json`
  apply(ctx, {})
  assert.equal(panelId, 'settings')
  assert.equal(typeof panelDef.view, 'function')
  assert.equal(typeof panelDef.data, 'function')
  assert.equal(typeof panelDef.actions?.save, 'function')
  const emitted = []
  panelDef.data({}, (value) => emitted.push(value))
  assert.equal(emitted[0].form.flowMode, 'window')
  assert.equal(emitted[0].form.enabled, true)

  const rejected = panelDef.actions.save({}, {
    values: { 'data.form.mainTurn.windowMinutes': 31 },
  })
  assert.equal(rejected.toast, undefined)
  assert.equal(rejected.refresh, true)
  const failedView = panelDef.view()
  assert.equal(failedView.v, 2)
  assert.deepEqual(failedView.children[0].children, { $: 'data.uiStatus' })
  assert.deepEqual(failedView.children.find((node) => node.type === 'form').children.at(-1).children, { $: 'data.uiStatus' })
  const failedData = []
  panelDef.data({}, (value) => failedData.push(value))
  assert.equal(failedData[0].uiStatus[0].type, 'callout')
  assert.equal(failedData[0].uiStatus[0].tone, 'bad')
  assert.match(failedData[0].uiStatus[0].text, /^保存失败：/)

  const outcome = panelDef.actions.save({}, {
    values: {
      'data.form.flowMode': 'turn',
      'data.form.mainTurn.windowMinutes': 6,
      'data.form.mainTurn.gateRead': false,
      'data.form.simulateTurn.simulateScroll': false,
    },
  })
  assert.equal(outcome.toast, undefined)
  assert.equal(outcome.refresh, true)
  assert.equal(outcome.patch.uiStatus[0].type, 'callout')
  const view = panelDef.view()
  const successData = []
  panelDef.data({}, (value) => successData.push(value))
  assert.equal(successData[0].uiStatus[0].type, 'callout')
  assert.equal(successData[0].uiStatus[0].tone, 'good')
  assert.equal(successData[0].uiStatus[0].text, '保存成功，设置已生效')
  const nodes = collectView(view)
  for (const node of nodes.filter((item) => item.bind?.startsWith('data.form.'))) {
    assert.equal(node.onChange, 'hideStatus', node.bind)
  }
  assert.equal(nodes.find((node) => node.bind === 'data.form.mainTurn.windowMinutes').value, 6)
  assert.equal(nodes.find((node) => node.bind === 'data.form.mainTurn.gateRead').value, false)
  assert.equal(nodes.some((node) => node.bind?.startsWith('data.form.mainWindow.') || node.bind?.startsWith('data.form.simulateWindow.') || node.bind?.startsWith('data.form.shellWindow.')), false)
  const stored = loadSettings({}, process.env.DSH_SCREEN_READ_CONFIRM_CONFIG)
  assert.equal(stored.flowMode, 'turn')
  assert.equal(stored.mainTurn.gateRead, false)
  assert.equal(stored.simulateTurn.simulateScroll, false)
  const cleared = panelDef.actions.hideStatus()
  assert.equal(cleared.refresh, undefined)
  assert.deepEqual(cleared.patch, { uiStatus: [] })
  assert.deepEqual(panelDef.actions.hideStatus(), [])
  const clearedData = []
  panelDef.data({}, (value) => clearedData.push(value))
  assert.deepEqual(clearedData[0].uiStatus, [])
  const cleanView = panelDef.view()
  assert.equal(collectView(cleanView).some((node) => node.type === 'callout'), false)
  unlinkSync(process.env.DSH_SCREEN_READ_CONFIRM_CONFIG)
  process.env.DSH_SCREEN_READ_CONFIRM_CONFIG = '/tmp/dsh-screen-read-confirm-test-nonexistent.json'
})
