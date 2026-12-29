import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createTasks, spec } from '../tasks.js'
import { apply } from '../index.js'
import { publicNames } from '../mcp.js'

function memory() {
  const map = new Map()
  let value = spec.global.initial
  return {
    global: { get: () => value, set: async next => { value = spec.global.schema.parse(next) } },
    table: () => ({
      get: id => map.get(id), entries: () => map.entries(), delete: id => map.delete(id),
      put: (id, task) => map.set(id, spec.tables.tasks.valueSchema.parse(task)),
    }),
    close: async () => {},
  }
}

test('任务按计划区间交集显示，首尾日期均包含，跨周跨年不重复', async () => {
  const tasks = createTasks(memory().table(), () => new Date(2027, 0, 10, 12).getTime())
  const { id } = await tasks('create_task', { title: '写报告', startDate: '2026-12-25', endDate: '2027-01-08' })
  const count = async args => (await tasks('list_tasks', args)).count
  assert.equal(await count({ to: '2026-12-24' }), 0)
  assert.equal(await count({ to: '2026-12-25' }), 1)
  assert.equal(await count({ from: '2026-12-28', to: '2027-01-03' }), 1)
  assert.equal(await count({ from: '2027-01-08' }), 1)
  assert.equal(await count({ from: '2027-01-09' }), 0)
  await tasks('update_task', { id, status: 'done' })
  assert.equal(await count({ from: '2027-01-10', status: 'done', dateBy: 'completed' }), 1)
  assert.equal(await count({ from: '2027-01-10' }), 0)
  await tasks('create_task', { title: '整理材料', status: 'doing' })
  await tasks('create_task', { title: '发送材料' })
  assert.equal(await count({ status: 'open', query: '材料' }), 2)
  await tasks('update_task', { id, status: 'todo' })
  assert.equal(await count({ dateBy: 'completed' }), 0)
})

test('全天、具体时段、跨夜任务可相互切换，单日任务默认同日结束', async () => {
  const run = createTasks(memory().table())
  const startDate = '2028-02-29'
  const task = await run('create_task', { title: '发布', startDate })
  assert.equal(task.endDate, startDate)
  const { id } = task
  await run('update_task', { id, startTime: '09:00', endTime: '11:30' })
  const next = await run('update_task', { id, startTime: '22:30', endDate: '2028-03-01', endTime: '02:00' })
  assert.equal(next.endTime, '02:00')
  await run('update_task', { id, startTime: '', endTime: '' })
  assert.equal((await run('list_tasks', { from: '2028-03-01' })).tasks[0].startTime, '')
  await assert.rejects(run('update_task', { id, endDate: '2028-02-28' }), /结束日期/)
})

test('兼容旧版单日记录，保留原有数据并移除计时接口', async () => {
  const db = memory()
  await db.table().put('old', { id: 'old', version: 1, title: '历史任务', status: 'doing', note: '',
    date: '2026-12-25', seconds: { '2026-12-25': 90 }, startedAt: Date.now(), completedOn: null, createdAt: 1 })
  const run = createTasks(db.table())
  const saved = await run('update_task', { id: 'old', status: 'done' })
  assert.equal(saved.startDate, '2026-12-25')
  assert.equal(saved.endDate, saved.startDate)
  assert.equal(db.table().get('old').legacySeconds['2026-12-25'], 90)
  for (const key of ['seconds', 'startedAt', 'legacySeconds', 'date']) {
    assert.ok(!(key in saved))
    assert.ok(!(key in (await run('list_tasks', {})).tasks[0]))
  }
  await assert.rejects(run('update_task', { id: 'old', timer: 'start' }))
})

test('拒绝无效日期和时刻、反向区间、空标题、过期版本和未声明字段', async () => {
  const run = createTasks(memory().table())
  for (const arg of [{ title: ' ' }, { startDate: '2026-02-29' }, { minutes: 30 },
    { startDate: '2026-02-06', endDate: '2026-02-05' }, { startTime: '09:00' },
    { startTime: '24:00', endTime: '09:00' }, { startTime: '11:00', endTime: '10:59' },
    { startTime: '11:00', endTime: '11:00' }, { status: 'unknown' }, { startedAt: 0 }]) {
    await assert.rejects(run('create_task', { title: '检查', ...arg }))
  }
  const { id, version } = await run('create_task', { title: '初始版本' })
  await run('update_task', { id, version, title: '修订' })
  await assert.rejects(run('delete_task', { id, version }), /修改/)
  await assert.rejects(run('update_task', { id, version, status: 'done' }), /修改/)
  assert.equal((await run('list_tasks', { id })).tasks[0].title, '修订')
})

function contextHost() {
  const agents = new Map()
  return {
    agents: {
      get: id => agents.get(id),
      turnBoundaryOf: session => ({ lastTurn: session.turn, openTurnStartSeq: null }),
    },
    add(id, turn = 0) {
      const session = { id, turn, events: [] }
      agents.set(id, { session, status: 'idle' })
      return session
    },
    sessionData: {
      register: def => ({
        stateOf: session => session.events.reduce(def.apply, def.init({}, session.inherited ?? 0)),
      }),
    },
    systemPrompt: { context(section) { this.section = section } },
  }
}

test('同步上下文按会话与首条请求隔离，拒绝旧会话，重载从原生快照恢复', async () => {
  const domain = memory()
  const host = contextHost()
  let handler
  const ctx = {
    ...host, logger: console, effect: fn => fn(), tools: { guard() {} },
    storageDomain: { open: async () => domain },
    webServer: { register(route) { handler = route.handler } },
  }
  const post = async (action, args, kind = 'owner') => {
    const req = Object.assign([Buffer.from(JSON.stringify({ action, args }))],
      { method: 'POST', headers: { 'content-type': 'application/json' } })
    const res = { writeHead(status) { this.status = status }, end(body) { this.data = JSON.parse(body) } }
    await handler(req, res, { principal: { kind } })
    return res
  }
  await apply(ctx)
  const a = host.add('a')
  const b = host.add('b')
  const old = host.add('old', 2)
  const question = '只读对比'
  const args = { sessionId: 'a', from: '2026-12-28', to: '2027-01-03', question }
  const config = { prompt: '飞书表 A {{literal}}', examples: [question] }
  await post('sync_settings', config)
  const prepare = patch => post('prepare_sync', { ...args, ...patch })
  assert.equal((await post('prepare_sync', args, 'guest')).status, 403)
  for (const patch of [{ sessionId: old.id }, { sessionId: 'unknown' }, { from: '2026-02-31' },
    { to: '2026-01-01' }, { question: '其他' }]) {
    assert.equal((await prepare(patch)).status, 400)
  }
  const { requestId } = (await prepare()).data
  assert.ok(requestId)
  assert.equal((await prepare()).status, 400)
  const text = session => ctx.systemPrompt.section.text({ session })
  assert.equal(ctx.systemPrompt.section.interpolate, false)
  assert.equal(text(), '')
  assert.equal(text(a), '')
  assert.equal(text(old), '')
  const inbox = rpcId => ({ seq: 0, type: 'agent/inbox/spliced',
    data: { inserted: [{ source: { kind: 'user', rpcId } }] } })
  a.events.push(inbox(requestId))
  await post('sync_settings', { ...config, prompt: '飞书表 B' })
  const other = (await prepare({ sessionId: 'b' })).data
  assert.notEqual(other.requestId, requestId)
  b.events.push(inbox(requestId))
  assert.equal(text(b), '')
  b.events[0] = inbox(other.requestId)
  assert.match(text(b), /飞书表 B/)
  const snapshot = text(a)
  assert.ok(snapshot.includes(config.prompt))
  assert.match(snapshot, /2026-12-28 至 2027-01-03/)
  assert.doesNotMatch(snapshot, /飞书表 B|只读对比/)
  a.events.push({ seq: 1, type: 'user/message', data: { source: { kind: 'runtime-context', form: 'snapshot',
    sections: [{ name: 'personal-tasks-sync', text: snapshot }] } } })
  await apply(ctx)
  assert.equal(text({ ...a }), snapshot)
  assert.equal(text({ ...a, inherited: 2 }), '')
  assert.equal(text(old), '')
})

test('看板与 MCP 共用存储，重载保留全局开关，不再处理单独会话设置', async t => {
  const domain = memory()
  let handler, config, guard
  const cleanup = []
  const ctx = {
    ...contextHost(),
    logger: console, effect: fn => cleanup.push(fn()),
    storageDomain: { open: async () => domain }, webServer: { register(route) {
      assert.equal(route.auth, 'required')
      handler = route.handler
      return () => { handler = null }
    } },
    tools: { guard(fn) { guard = fn } },
    mcpManager: {
      register(name, entry) {
        assert.equal(name, 'personal_tasks')
        config = entry
        return () => { config = null }
      },
      list: () => [{ name: 'personal_tasks', status: { state: 'connected', toolCount: 4 } }],
    },
  }
  async function unload() { while (cleanup.length) await cleanup.pop()() }
  const host = createServer((req, res) => handler(req, res, { principal: { kind: req.headers['x-test-user'] } }))
  host.listen(0, '127.0.0.1')
  await once(host, 'listening')
  t.after(async () => { host.close(); host.closeAllConnections(); await unload() })
  const url = 'http://127.0.0.1:' + host.address().port + '/personal-tasks?from=2026-01-01&to=2026-12-31'
  const headers = { 'x-test-user': 'owner', 'content-type': 'application/json' }
  const post = (action, args) => fetch(url, { method: 'POST', headers, body: JSON.stringify({ action, args }) })
  const snapshot = () => fetch(url, { headers }).then(r => r.json())
  async function call(method, params = {}) {
    const response = await fetch(config.url, { method: 'POST', headers: { ...config.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    assert.equal(response.status, 200)
    return (await response.json()).result
  }
  async function invoke(name, args) {
    const result = await call('tools/call', { name, arguments: args })
    assert.ok(!result.isError, result.content[0].text)
    return JSON.parse(result.content[0].text)
  }

  await apply(ctx)
  assert.equal((await fetch(url)).status, 403)
  assert.equal((await snapshot()).taskApi, 7)
  assert.equal((await snapshot()).mcp.enabled, false)
  const defaults = (await snapshot()).sync
  assert.match(defaults.prompt, /飞书连接器/)
  assert.equal(defaults.examples.length, 3)
  const sync = { prompt: '项目表\n本地 title 对应云端工作项', examples: ['仅比较', '拉取任务'] }
  assert.equal((await post('sync_settings', { ...sync, enabled: true, examples: [...sync.examples, ' 仅比较 '] })).status, 200)
  assert.deepEqual((await snapshot()).sync, sync)
  assert.equal((await snapshot()).mcp.enabled, false)
  for (const args of [{ prompt: null }, { prompt: 'a'.repeat(8001) }, { examples: ['a\nb'] },
    { examples: Array(13).fill('提问') }, { examples: ['a'.repeat(401)] }]) {
    assert.equal((await post('sync_settings', { ...sync, ...args })).status, 400)
  }
  assert.equal((await post('mcp', { enabled: true })).status, 200)
  assert.deepEqual((await snapshot()).sync, sync)
  assert.equal((await fetch(config.url)).status, 403)
  assert.equal((await fetch(config.url, { headers: { ...config.headers, origin: 'https://example.org' } })).status, 403)
  assert.equal((await call('initialize', { protocolVersion: '2025-11-25' })).protocolVersion, '2025-11-25')
  assert.equal((await call('tools/list')).tools.length, 4)
  const { id, version } = await invoke('create_task', { title: 'MCP 新建', startDate: '2026-11-06', endDate: '2026-11-11' })
  assert.equal((await snapshot()).tasks[0].id, id)
  const responses = await Promise.all(['完成', '第二个提交'].map(title => post('update_task', { id, version, title, status: 'done' })))
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 400])
  assert.equal((await invoke('list_tasks', { status: 'done' })).count, 1)
  await invoke('update_task', { id, endDate: '2027-01-02' })
  assert.equal((await snapshot()).tasks[0].endDate, '2027-01-02')
  assert.equal((await invoke('list_tasks', { from: '2027-01-01' })).count, 1)
  const started = await invoke('update_task', { id, status: 'doing' })
  assert.equal(started.startTime, '')
  assert.equal(started.endTime, '')
  const finished = await invoke('update_task', { id, status: 'done' })
  assert.ok(!('actualStartAt' in finished || 'actualEndAt' in finished))
  assert.deepEqual((await snapshot()).tasks[0], finished)
  const advance = version => post('advance_task', { id, version }).then(r => r.json())
  const reopened = await advance(finished.version)
  const active = await advance(reopened.version)
  const complete = await advance(active.version)
  assert.match(active.startTime, /^\d\d:\d\d$/)
  assert.equal(active.endTime, '')
  assert.match(complete.endTime, /^\d\d:\d\d$/)
  assert.deepEqual((await invoke('list_tasks', { id })).tasks[0], complete)
  assert.ok(!('sync' in await invoke('list_tasks', {})))
  await invoke('delete_task', { id })
  assert.equal((await snapshot()).count, 0)
  assert.equal((await post('session', { sessionId: 'A', enabled: false })).status, 400)
  assert.equal(guard({ name: publicNames[0] }), undefined)
  await unload()
  assert.equal(config, null)
  await apply(ctx)
  assert.deepEqual((await snapshot()).sync, sync)
  await post('mcp', { enabled: false })
  assert.deepEqual((await snapshot()).sync, sync)
  await unload()
  await domain.global.set({ enabled: true, excluded: ['A'] })
  assert.deepEqual(domain.global.get(), { enabled: true })
  await apply(ctx)
  assert.ok(config)
  assert.deepEqual((await snapshot()).sync, defaults)
  assert.deepEqual((await snapshot()).mcp, { enabled: true, state: 'connected', count: 4 })
  assert.equal(guard({ agent: { session: { id: 'A' } }, name: publicNames[0] }), undefined)
  await post('mcp', { enabled: false })
  assert.ok(guard({ name: publicNames[0] }))
  assert.equal(config, null)
})

test('客户端注册同一面板的侧栏入口与主视图，周从星期一开始并覆盖闰月', () => {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let plugin, range, move
  const window = { __ModuleLoader__: { load: module => {
    assert.equal(module.id, '@local/dsh-plugin-task')
    plugin = module.factory(() => ({}))
  } } }
  runInNewContext(src.replace('const css =', 'inspect(range, move); const css ='), {
    window, inspect(a, b) { range = a; move = b },
  })
  const slots = {}
  plugin.apply({ effect() {}, slots: { inject: (_, fn) => fn(), register: o => { slots[o.name] = o } } })
  assert.equal(slots['sidebar.panellist'].label(), '任务管理')
  assert.equal(slots['sidebar.panellist'].id, slots.main.key)
  assert.equal(range('2026-01-01', 'week').from, '2025-12-29')
  assert.equal(range('2026-01-01', 'week').to, '2026-01-04')
  assert.equal(range('2024-02-01', 'month').to, '2024-02-29')
  assert.equal(move('2026-01-31', 'month', 1), '2026-02-01')
})

function clientApi(fetch, ...states) {
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let api
  let index = 0
  const react = {
    createElement: (tag, props, ...children) => ({ tag, props, children }),
    useState(value) {
      const override = states[index++]
      return [override !== undefined ? override : typeof value === 'function' ? value() : value, () => {}]
    },
    useRef: value => ({ current: value }), useEffect() {},
  }
  const window = { __ModuleLoader__: { load({ factory }) {
    const plugin = factory(() => react)
    api.plugin = plugin
  } } }
  runInNewContext(src.replace('const css =', 'inspect({ range, daysIn, barSpan, halfDaySpan, RangePicker, WeekTimeline, DayBoard, TaskLabel, Board, Editor, Calendar, DayDetails, Settings, SyncSettings, askAI, calendarWeeks, request }); const css ='), {
    window, inspect(value) { api = value }, fetch, AbortSignal,
    FormData: class {
      constructor(values) { this.values = values }
      get(key) { return this.values[key] }
    },
  })
  return api
}

test('周时间轴按半天裁切区间，月历按天显示任务', () => {
  const api = clientApi()
  const period = api.range('2026-01-01', 'week')
  const days = api.daysIn(period)
  const span = (startDate, endDate) => api.barSpan({ startDate, endDate }, days)?.join('/')
  assert.equal(span('2025-12-01', '2026-01-10'), '1/8')
  assert.equal(span('2025-12-01', '2026-01-01'), '1/5')
  assert.equal(span('2026-01-04', '2026-01-04'), '7/8')
  assert.equal(span('2026-01-05', '2026-01-06'), undefined)
  const month = api.daysIn(api.range('2024-02-05', 'month'))
  assert.equal(month.length, 29)
  assert.equal(api.barSpan({ startDate: '2024-02-27', endDate: '2024-03-02' }, month).join('/'), '27/30')
  const view = api.WeekTimeline({ period, filter: 'all', today: '2026-01-01', tasks: [{
    id: 'demo', title: '任务', status: 'doing', startDate: '2025-12-30', endDate: '2026-01-02',
  }] })
  assert.match(JSON.stringify(view), /"gridColumn":"3 \/ 11"/)
})

function nodes(root, match) {
  if (Array.isArray(root)) return root.flatMap(child => nodes(child, match))
  if (!root || typeof root !== 'object') return []
  return [...(match(root) ? [root] : []), ...nodes(root.children, match)]
}

test('同步设置编辑多行提示词及示例，保存时过滤空白，清空示例仍可进入设置', () => {
  const sync = { prompt: '表格 A\n任务名 → 主题', examples: ['拉取', '推送'] }
  let saved
  const form = clientApi().SyncSettings({ sync, submit(action, args) { saved = { action, ...args } } })
  const fields = nodes(form, n => n.tag === 'textarea')
  assert.deepEqual(fields.map(n => n.props.defaultValue), [sync.prompt, '拉取\n推送'])
  nodes(form, n => n.tag === 'form')[0].props.onSubmit({ preventDefault() {},
    currentTarget: { prompt: sync.prompt, examples: ' 拉取 \r\n\r\n推送 ' } })
  assert.equal(saved.action, 'sync_settings')
  assert.equal(saved.prompt, sync.prompt)
  assert.deepEqual([...saved.examples], sync.examples)
  const key = '2026-11-06&to=2026-11-06'
  const view = clientApi(undefined, 'day', '2026-11-06', { key, tasks: [], mcp: {}, sync: { prompt: '', examples: [] } }).Board()
  assert.equal(nodes(view, n => n.props?.className === 'pt-question').length, 0)
  assert.equal(nodes(view, n => n.props?.className === 'pt-sync-config').length, 1)
})

test('点击日周月示例直接调用 DSH 新会话，发送一次选中问题，受理后跳转，不拼入任务内容', async () => {
  const sync = { prompt: '飞书多维表格 A\n本地标题 → 工作项', examples: ['只读对比', '同步到本地'] }
  const date = '2026-12-31'
  for (const mode of ['day', 'week', 'month']) {
    const { from, to } = clientApi().range(date, mode)
    const data = { key: from + '&to=' + to, sync, mcp: { state: 'connected' },
      tasks: [{ title: '私人事项', note: '不要发出' }] }
    const api = clientApi(async (path, options) => {
      calls.push('prepare')
      assert.equal(path, '/personal-tasks')
      assert.deepEqual(JSON.parse(options.body), { action: 'prepare_sync',
        args: { sessionId: 'fresh', question: '同步到本地', from, to } })
      return Response.json({ requestId: 'request-1' })
    }, mode, date, data)
    let panel
    const calls = []
    const session = {
      getSnapshot: () => ({ openState: 'open' }),
      async prompt(content, mode, signal, requestId) {
        calls.push('prompt')
        assert.equal(mode, 'queue')
        assert.equal(content.length, 1)
        assert.equal(content[0].type, 'text')
        assert.equal(content[0].text, '同步到本地')
        assert.equal(requestId, 'request-1')
        return { ok: true, value: { accepted: true } }
      },
    }
    api.plugin.apply({
      effect() {},
      slots: { inject: (_, fn) => fn(), register(o, component) { if (o.name === 'main') panel = component } },
      sessions: {
        async create() { calls.push('create'); return 'fresh' },
        async using(id, options, invoke) {
          assert.equal(id, 'fresh')
          await invoke({ binding: { session } })
          calls.push('released')
        },
      },
      uiWorkspace: { openSession(id) { calls.push('open:' + id) } },
    })
    const root = panel()
    const buttons = nodes(root.tag(root.props), n => n.props?.className === 'pt-question')
    assert.equal(buttons.length, 2)
    assert.deepEqual(calls, [])
    await Promise.all([buttons[1].props.onClick(), buttons[0].props.onClick()])
    assert.deepEqual(calls, ['create', 'prepare', 'prompt', 'open:fresh', 'released'])
  }
})

test('DSH 打开失败或拒绝提问时不跳转，受理后导航失败明确提示避免重复发送', async () => {
  const { askAI } = clientApi(async () => Response.json({ requestId: 'request-1' }))
  const period = { from: '2026-12-28', to: '2027-01-03' }
  let opened = 0
  let prompted = 0
  const session = { getSnapshot: () => ({ openState: 'error' }),
    async prompt() { prompted++; return { ok: false, error: { message: '模型不可用' } } } }
  const ctx = { sessions: { create: async () => 's', using: (_, options, fn) => fn({ binding: { session } }) },
    uiWorkspace: { openSession() { opened++; throw new Error() } } }
  await assert.rejects(askAI(ctx, '测试', period), /无法打开/)
  assert.equal(prompted, 0)
  session.getSnapshot = () => ({ openState: 'open' })
  const failed = clientApi(async () => Response.json({ error: '准备失败' }, { status: 400 }))
  await assert.rejects(failed.askAI(ctx, '测试', period), /准备失败/)
  assert.equal(prompted, 0)
  await assert.rejects(askAI(ctx, '测试', period), /模型不可用/)
  assert.equal(opened, 0)
  session.prompt = async () => ({ ok: true })
  await assert.rejects(askAI(ctx, '测试', period), /提问已发送/)
  assert.equal(opened, 1)
})

test('只保留日周月导航，日周共用拖选面板，月视图直接打开日历', () => {
  const date = '2026-11-06'
  for (const [mode, key, components] of [
    ['day', '2026-11-06&to=2026-11-06', ['RangePicker', 'DayBoard']],
    ['week', '2026-11-02&to=2026-11-08', ['RangePicker', 'WeekTimeline']],
    ['month', '2026-11-01&to=2026-11-30', ['Calendar']],
  ]) {
    const api = clientApi(undefined, mode, date, { key, today: date, tasks: [], mcp: { state: 'disabled' } })
    const view = api.Board()
    const tabs = nodes(view, n => n.tag === 'button' && n.props?.['aria-pressed'] !== undefined)
    assert.deepEqual(tabs.map(t => t.children[0]), ['日', '周', '月'])
    assert.deepEqual(tabs.filter(t => t.props['aria-pressed']).map(t => t.props.key), [mode])
    const panels = nodes(view, n => typeof n.tag === 'function')
    assert.deepEqual(panels.map(n => n.tag.name), components)
    assert.doesNotMatch(JSON.stringify(view), /日历查看/)
    if (mode !== 'month') assert.equal(panels[0].props.mode, mode)
  }
})

function actionButton(view, label) {
  assert.equal(nodes(view, n => n.props?.type === 'checkbox').length, 0)
  const actions = nodes(view, n => n.props?.className?.startsWith('pt-action '))
  assert.equal(actions.length, 1)
  assert.equal(actions[0].children[0].tag, 'svg')
  assert.equal(actions[0].children[1].children[0], label)
  assert.ok(actions[0].props['aria-label'].startsWith(label))
  return actions[0].props
}

test('日、周、月已完成任务不显示状态按钮，仍可编辑并保留指定时刻', async () => {
  const api = clientApi()
  const db = memory()
  const run = createTasks(db.table(), () => new Date(2026, 10, 6, 17, 15).getTime())
  const day = '2026-11-06'
  const initial = await run('create_task', { title: '部署检查', startDate: day,
    endDate: '2026-11-07', startTime: '10:00', endTime: '14:00' })
  const props = { tasks: [initial], filter: 'all', submit: run }
  for (const view of [api.DayBoard(props), api.WeekTimeline({ ...props, period: api.range(day, 'week') })]) {
    const label = nodes(view, n => n.tag === api.TaskLabel)[0]
    actionButton(api.TaskLabel(label.props), '开始')
  }
  const start = actionButton(api.TaskLabel({ item: initial, submit: run }), '开始')
  const doing = await start.onClick()
  assert.deepEqual(doing, { ...initial, status: 'doing', version: initial.version + 1 })
  await assert.rejects(start.onClick(), /已被修改/)
  const details = item => api.DayDetails({ ...props, day, tasks: [item] })
  const done = await actionButton(details(doing), '完成').onClick()
  assert.equal(done.completedOn, day)
  const completed = { ...props, tasks: [done], edit: item => item }
  const views = [api.DayDetails({ ...completed, day })]
  for (const board of [api.DayBoard(completed), api.WeekTimeline({ ...completed, period: api.range(day, 'week') })]) {
    const label = nodes(board, n => n.tag === api.TaskLabel)[0]
    views.push(api.TaskLabel(label.props))
  }
  for (const view of views) {
    assert.equal(nodes(view, n => n.props?.className?.startsWith('pt-action ')).length, 0)
    const edit = nodes(view, n => n.props?.className === 'pt-edit' || n.props?.title === '编辑任务')[0]
    assert.equal(edit.props.onClick(), done)
  }
  const reopened = await run('update_task', { id: done.id, version: done.version, status: 'todo' })
  assert.equal(reopened.status, 'todo')
  for (const t of [initial, doing, done, reopened, db.table().get(initial.id)]) {
    assert.deepEqual([t.startDate, t.endDate, t.startTime, t.endTime], [day, '2026-11-07', '10:00', '14:00'])
    assert.ok(!('actualStartAt' in t || 'actualEndAt' in t || 'autoTime' in t))
    assert.doesNotMatch(JSON.stringify(api.Editor({ item: t })), /实际开始|实际结束/)
  }
  assert.equal(actionButton(api.TaskLabel({ item: initial, busy: true }), '开始').disabled, true)
})

test('未指定时刻时直接填入原起止字段，跨午夜、编辑标题和重开均正确', async () => {
  const api = clientApi()
  let now = new Date(2026, 11, 31, 23, 55).getTime()
  const db = memory()
  const run = createTasks(db.table(), () => now)
  const click = (item, label) => actionButton(api.TaskLabel({ item, submit: run }), label).onClick()
  const task = await run('create_task', { title: '回信' })
  const doing = await click(task, '开始')
  assert.deepEqual([doing.startTime, doing.endTime], ['23:55', ''])
  assert.match(JSON.stringify(api.TaskLabel({ item: doing })), /23:55 开始/)
  const persisted = (await createTasks(db.table())('list_tasks', {})).tasks[0]
  let saving
  const editor = api.Editor({ item: persisted, submit(action, args) { saving = run(action, args) } })
  const inputs = nodes(editor, n => n.props?.type === 'time')
  assert.deepEqual(inputs.map(n => n.props.value), ['23:55', ''])
  assert.equal(inputs[1].props.required, false)
  now += 600000
  nodes(editor, n => n.tag === 'form')[0].props.onSubmit({
    preventDefault() {}, currentTarget: { title: '回复', note: '', status: 'doing' },
  })
  const edited = await saving
  assert.equal(edited.endTime, '')
  const done = await click(edited, '完成')
  assert.deepEqual([done.startDate, done.endDate, done.startTime, done.endTime],
    ['2026-12-31', '2027-01-01', '23:55', '00:05'])
  assert.ok(!('actualStartAt' in done || 'actualEndAt' in done))
  const reopened = await run('update_task', { id: done.id, version: done.version, status: 'todo' })
  assert.deepEqual([reopened.startTime, reopened.endTime], ['', ''])
  const again = await click(reopened, '开始')
  const manual = await run('update_task', { id: again.id, startTime: '08:30', endTime: '09:30' })
  const finished = await click(manual, '完成')
  assert.deepEqual([finished.startTime, finished.endTime], ['08:30', '09:30'])
})

test('周看板全天任务下午开始、完成、重开均保留整天宽度和行序，手动排期仍精确到半天', async () => {
  const api = clientApi()
  const date = '2026-12-28'
  const period = api.range(date, 'week')
  let now = new Date(2026, 11, 29, 14, 37).getTime()
  const run = createTasks(memory().table(), () => now)
  const task = await run('create_task', { title: '研究', startDate: date })
  await run('create_task', { title: '会议', startDate: date, startTime: '09:00', endTime: '10:00' })
  async function checkBoard(column, time, action) {
    const { tasks } = await run('list_tasks', { from: period.from, to: period.to }, true)
    const view = api.WeekTimeline({ period, filter: 'all', tasks, submit: run })
    const bars = nodes(view, n => n.props?.className === 'pt-bar')
    const bar = bars.find(n => n.children[0].children[0] === task.title)
    assert.equal(bar.props.style.gridColumn, column)
    assert.ok(bar.props.title.includes(time))
    if (action) {
      assert.equal(tasks[0].id, task.id)
      const label = nodes(view, n => n.tag === api.TaskLabel)[0]
      return actionButton(api.TaskLabel(label.props), action).onClick()
    }
  }
  await checkBoard('1 / 3', '全天', '开始')
  now += 3600000
  await checkBoard('1 / 3', '14:37 开始', '完成')
  await checkBoard('1 / 3', '14:37 – 15:37')
  await run('update_task', { id: task.id, status: 'todo' })
  await checkBoard('1 / 3', '全天')
  await run('update_task', { id: task.id, startTime: '14:37', endTime: '15:37' })
  await checkBoard('2 / 3', '14:37 – 15:37')
})

test('同一分钟内完成不会占用次日或从看板消失，手动改状态不补造起点', async () => {
  const api = clientApi()
  for (const hour of [0, 12, 18]) {
    const db = memory()
    const run = createTasks(db.table(), () => new Date(2026, 10, 6, hour, 0).getTime())
    const advance = ({ id, version }) => run('advance_task', { id, version })
    const t = await run('create_task', { title: '收件' })
    const done = await advance(await advance(t))
    assert.equal(done.startTime, done.endTime)
    assert.equal(done.startDate, done.endDate)
    assert.equal((await run('list_tasks', { from: t.startDate })).count, 1)
    assert.equal(api.halfDaySpan(done, [t.startDate]).join('/'), '1/3')
    assert.equal(nodes(api.Editor({ item: done }), n => n.props?.role === 'alert').length, 0)
    const manual = await run('create_task', { title: '资料', status: 'doing' })
    assert.equal(manual.startTime, '')
    const direct = await advance(manual)
    assert.deepEqual([direct.startTime, direct.endTime], ['', done.endTime])
    await assert.rejects(run('update_task', { id: t.id, autoTime: true }))
    await assert.rejects(run('update_task', { id: t.id, actualStartAt: 0 }))
    await db.table().put(t.id, { ...t, actualStartAt: 12345, actualEndAt: 67890 })
    const legacy = (await run('list_tasks', { id: t.id })).tasks[0]
    assert.deepEqual(legacy, t)
  }
})

test('周时间轴按半日绘制，保留完整悬停提示及条内省略号', () => {
  const api = clientApi()
  const period = api.range('2026-11-03', 'week')
  const tasks = [
    ['2026-10-28', '2026-11-02', '', '', '跨月准备'],
    ['2026-11-05', '2026-11-05', '00:00', '12:00', '三院线下支持'],
    ['2026-11-05', '2026-11-06', '12:00', '00:00', '二院部署'],
    ['2026-11-08', '2026-11-10', '14:00', '11:00', '周末总结'],
  ].map(([startDate, endDate, startTime, endTime, title], id) =>
    ({ id, startDate, endDate, startTime, endTime, title, status: 'done' }))
  const view = api.WeekTimeline({ period, filter: 'all', tasks })
  const bars = nodes(view, n => n.props?.className === 'pt-bar')
  assert.deepEqual(bars.map(bar => bar.props.style.gridColumn), ['1 / 3', '7 / 8', '8 / 9', '14 / 15'])
  bars.forEach((bar, i) => {
    assert.equal(bar.children[0].children[0], tasks[i].title)
    assert.ok(bar.props.title.includes(tasks[i].title))
    assert.ok(bar.props['aria-label'].includes(tasks[i].title))
  })
  const src = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const rule = src.match(/\.pt-bar span\s*\{([^}]+)\}/)[1]
  for (const property of ['min-width:0', 'overflow:hidden', 'text-overflow:ellipsis', 'white-space:nowrap']) {
    assert.ok(rule.includes(property))
  }
  assert.doesNotMatch(src, /\.pt-bar(?: span)?\s*\{[^}]*(?:overflow:visible|position:absolute)/)
})

test('新增及编辑共用三枚单选按钮，日历任务删除保留二次确认', () => {
  const api = clientApi()
  const item = { id: 't1', title: '测试', status: 'doing', version: 3, startDate: '2026-11-11', endDate: '2026-11-12' }
  for (const props of [{ date: item.startDate, status: 'todo' }, { date: item.startDate, status: 'done' }, { item }]) {
    const form = api.Editor(props)
    const radios = nodes(form, n => n.props?.type === 'radio' && n.props.name === 'status')
    assert.deepEqual(radios.map(r => r.props.value), ['todo', 'doing', 'done'])
    assert.deepEqual(radios.filter(r => r.props.defaultChecked).map(r => r.props.value), [props.status || item.status])
    assert.equal(nodes(form, n => n.tag === 'select').length, 0)
    assert.equal(nodes(form, n => n.tag === 'button' && n.children.includes('确认删除')).length, 0)
  }
  let submitted
  const confirmation = clientApi(undefined, true).Editor({ item, submit: (name, args) => { submitted = [name, args.id, args.version] } })
  nodes(confirmation, n => n.tag === 'button' && n.children.includes('确认删除'))[0].props.onClick()
  assert.deepEqual(submitted, ['delete_task', item.id, item.version])
})

test('MCP 设置只提供全局启用与关闭', () => {
  const api = clientApi()
  for (const enabled of [false, true]) {
    let submitted
    const settings = api.Settings({ mcp: { enabled, state: enabled ? 'connected' : 'disabled' },
      submit: (name, args) => { submitted = [name, args.enabled] } })
    const controls = nodes(settings, n => ['select', 'input', 'button'].includes(n.tag))
    assert.equal(controls.length, 1)
    if (enabled) controls[0].props.onChange()
    else controls[0].props.onClick()
    assert.deepEqual(submitted, ['mcp', !enabled])
  }
})

function dragAndSave(mode, date, left, right) {
  const api = clientApi()
  const tasks = createTasks(memory().table())
  let save
  function add(status, date, until, times) {
    const editor = api.Editor({
      status, date, until, times,
      submit(action, args) { save = tasks(action, JSON.parse(JSON.stringify(args))) },
    })
    const form = nodes(editor, node => node.tag === 'form')[0]
    const timed = nodes(form, node => node.props?.type === 'checkbox')[0]
    assert.equal(timed.props.checked, !!times)
    assert.equal(nodes(form, node => node.props?.type === 'time').length, times ? 2 : 0)
    form.props.onSubmit({ preventDefault() {}, currentTarget: { title: '123', note: '123', status } })
  }
  const view = api.RangePicker({ mode, period: api.range(date, mode), add })
  const track = nodes(view, node => node.props?.onPointerDown)[0].props
  const target = { setPointerCapture() {}, getBoundingClientRect: () => ({ left: 20, width: mode === 'day' ? 480 : 700 }) }
  const pointer = x => ({ currentTarget: target, clientX: x + 20, pointerId: 2, button: 0, isPrimary: true })
  track.onPointerDown(pointer(left))
  track.onPointerMove(pointer(right))
  track.onPointerUp(pointer(right))
  return save
}

test('周视图单击仅选日期，格内拖动选半天，支持反向跨日和整日', async () => {
  const day = '2026-12-30'
  for (const [left, right, from, to, begin, end] of [
    [225, 225, day, day, '', ''],
    [275, 277, day, day, '', ''],
    [299, 301, day, day, '', ''],
    [225, 235, day, day, '00:00', '12:00'],
    [275, 285, day, '2026-12-31', '12:00', '00:00'],
    [325, 275, day, '2026-12-31', '12:00', '12:00'],
    [225, 375, day, '2026-12-31', '', ''],
    [675, 675, '2027-01-03', '2027-01-03', '', ''],
    [675, 665, '2027-01-03', '2027-01-04', '12:00', '00:00'],
  ]) {
    const saved = await dragAndSave('week', day, left, right)
    assert.deepEqual([saved.startDate, saved.endDate, saved.startTime, saved.endTime], [from, to, begin, end])
  }
  const run = createTasks(memory().table())
  const task = await run('create_task', { title: '跨年', startDate: '2026-12-31', endDate: '2027-01-01',
    startTime: '12:00', endTime: '00:00' })
  assert.equal((await run('list_tasks', { from: '2027-01-01' })).count, 0)
  assert.equal((await run('list_tasks', { to: '2026-12-31' })).count, 1)
  const api = clientApi()
  assert.equal(api.barSpan(task, ['2027-01-01']), null)
  assert.equal(api.halfDaySpan(task, ['2026-12-31']).join('/'), '2/3')
  assert.match(JSON.stringify(api.Editor({ item: task })), /2026-12-31 24:00，不占用次日/)
})

test('日视图按半小时正反拖选，单击不指定时刻，24 点落在次日零点', async () => {
  for (const [a, b, start, end] of [[180, 230, '09:00', '11:30'], [230, 180, '09:00', '11:30'],
    [180, 180, '', ''], [180, 182, '', ''], [480, 480, '', ''], [180, 190, '09:00', '09:30'],
    [470, 480, '23:30', '00:00'], [480, 450, '22:30', '00:00']]) {
    const saved = await dragAndSave('day', '2026-12-31', a, b)
    assert.equal(saved.startTime, start)
    assert.equal(saved.endTime, end)
    assert.equal(saved.endDate, end === '00:00' ? '2027-01-01' : '2026-12-31')
  }
})

test('旧服务响应在打开表单前提示完整重启，兼容服务可正常读取', async () => {
  const api = clientApi(async () => Response.json({ tasks: [], running: null }))
  await assert.rejects(api.request('?from=2026-12-30&to=2026-12-31'), /完全退出/)
  const old = clientApi(async () => Response.json({ taskApi: 6, tasks: [] }))
  await assert.rejects(old.request(''), /完全退出/)
  const current = clientApi(async () => Response.json({ taskApi: 7, tasks: [] }))
  assert.equal((await current.request('')).taskApi, 7)
})

test('日历按周切分任务，折叠多余条目，日期可展开全部详情且支持筛选', () => {
  const api = clientApi()
  const period = api.range('2026-12-29', 'month')
  const tasks = Array.from({ length: 5 }, (_, i) => ({ id: String(i), title: '任务' + i, status: i ? 'todo' : 'done',
    startDate: '2026-12-25', endDate: '2027-01-01', startTime: '', endTime: '' }))
  const weeks = api.calendarWeeks(period, tasks)
  assert.equal(weeks[0].days[0], '2026-11-30')
  assert.equal(weeks.at(-1).days[6], '2027-01-03')
  assert.equal(weeks.at(-2).segments[0].first, 5)
  assert.equal(weeks.at(-1).segments[0].first, 1)
  assert.equal(weeks.at(-1).hidden[2], 2)
  let details, edited, added
  for (const filter of ['all', 'done']) {
    const actions = { edit(item) { edited = item }, add(status, day) { added = { status, day } } }
    const calendar = api.Calendar({ period, tasks, filter, ...actions, open(value) { details = value } })
    const cell = nodes(calendar, n => n.props?.title === '查看 2026-12-30 的任务')[0]
    cell.props.onClick()
    assert.equal(details.day, '2026-12-30')
    const view = api.DayDetails({ ...actions, day: details.day, tasks, filter })
    const items = nodes(view, n => n.props?.title === '编辑任务')
    assert.equal(items.length, filter === 'all' ? 5 : 1)
    items.at(-1).props.onClick()
    assert.equal(edited, filter === 'all' ? tasks[4] : tasks[0])
    nodes(view, n => n.tag === 'button' && n.children.includes('新建任务'))[0].props.onClick()
    assert.deepEqual(added, { status: 'todo', day: '2026-12-30' })
    nodes(calendar, n => n.props?.title === '在 2026-12-29 新建任务')[0].props.onClick()
    assert.deepEqual(added, { status: 'todo', day: '2026-12-29' })
    nodes(calendar, n => n.props?.className?.startsWith('pt-event'))[0].props.onClick()
    assert.equal(edited, tasks[0])
  }
})
