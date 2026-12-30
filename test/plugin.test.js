import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createTasks, spec } from '../tasks.js'
import { taskAssistant } from '../assistant.js'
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
  assert.equal(await count({ from: '2027-01-10', status: 'done', dateBy: 'completed' }), 0)
  assert.equal(await count({ from: '2027-01-08', status: 'done', dateBy: 'completed' }), 1)
  assert.equal(await count({ from: '2027-01-10' }), 0)
  await tasks('create_task', { title: '整理材料', status: 'todo' })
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
  assert.equal((await run('list_tasks', { from: '2028-03-01' })).tasks[0].startTime, '00:00')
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
  assert.deepEqual(db.table().get('old'), saved)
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
    { startTime: '11:00', endTime: '11:00' }, { status: 'doing' }, { status: 'unknown' }, { startedAt: 0 }]) {
    await assert.rejects(run('create_task', { title: '检查', ...arg }))
  }
  const { id, version } = await run('create_task', { title: '初始版本' })
  await run('update_task', { id, version, title: '修订' })
  await assert.rejects(run('delete_task', { id, version }), /修改/)
  await assert.rejects(run('update_task', { id, version, status: 'done' }), /修改/)
  assert.equal((await run('list_tasks', { id })).tasks[0].title, '修订')
})

test('连续撤销删除、待规划互转、修改和创建，恢复原 ID 与时间但不复用版本', async () => {
  const run = createTasks(memory().table())
  const top = async () => (await run('list_tasks', {}, 'list')).undo
  const undo = async () => run('undo', { token: (await top()).token })
  const ref = ({ id, version }) => ({ id, version })
  const task = await run('create_task', { title: '设计', note: '原文', startDate: '2026-12-31', endDate: '2027-01-02',
    startTime: '08:17', endTime: '00:00' })
  const edited = await run('update_task', { ...ref(task), title: '已改', status: 'done', endTime: '14:30' })
  const other = await run('create_plan', { title: '其他' })
  const plan = await run('unplan_task', ref(edited))
  const updated = await run('update_plan', { ...ref(plan), note: '新内容' })
  const scheduled = await run('complete_on', { ...ref(updated), date: '2027-01-03' })
  await run('delete_task', ref(scheduled))
  assert.deepEqual(await undo(), { ...scheduled, version: 6 })
  await assert.rejects(run('update_task', { ...ref(scheduled), note: '过期' }), /修改/)
  assert.deepEqual(await undo(), { ...updated, version: 7 })
  assert.deepEqual(await undo(), { ...plan, version: 8 })
  assert.deepEqual(await undo(), { ...edited, version: 9 })
  assert.deepEqual(await undo(), { deleted: other.id })
  assert.deepEqual(await undo(), { ...task, version: 10 })
  assert.deepEqual(await undo(), { deleted: task.id })
  assert.equal(await top(), null)
  await assert.rejects(run('undo', { token: 'old' }), /没有可撤销/)
})

test('撤销不越过并发变更，重复保存和失败写入不消耗撤销记录', async () => {
  const table = memory().table()
  const run = createTasks(table)
  const top = async () => (await run('list_tasks', {}, true)).undo
  const plan = await run('create_plan', { title: '排期' })
  const first = await top()
  await run('update_plan', { id: plan.id, version: 1, title: plan.title })
  assert.deepEqual(await top(), first)
  await run('delete_plan', { id: plan.id, version: 1 })
  const { token } = await top()
  await assert.rejects(run('undo', { token: first.token }), /记录已更新/)
  const put = table.put
  table.put = async () => { throw new Error('写入失败') }
  await assert.rejects(run('undo', { token }), /写入失败/)
  await assert.rejects(run('create_plan', { title: '未保存' }), /写入失败/)
  assert.equal((await top()).token, token)
  table.put = put
  assert.deepEqual(await run('undo', { token }), { ...plan, version: 2 })
  table.put(plan.id, { ...plan, version: 3, title: '外部变更' })
  await assert.rejects(run('undo', { token: first.token }), /其他位置/)
  assert.equal(table.get(plan.id).title, '外部变更')
})

test('撤销记录上限为 50 条，不持久化，不进入普通查询结果', async () => {
  const table = memory().table()
  const run = createTasks(table)
  const top = async () => (await run('list_tasks', {}, true)).undo
  for (let i = 0; i <= 50; i++) await run('create_task', { title: String(i) })
  assert.ok(!('undo' in await run('list_tasks', {})))
  assert.equal((await createTasks(table)('list_tasks', {}, true)).undo, null)
  for (let i = 50; i > 0; i--) {
    const { title, token } = await top()
    assert.equal(title, String(i))
    await run('undo', { token })
  }
  assert.equal(await top(), null)
  assert.equal((await run('list_tasks', {})).count, 1)
})

test('旧设置仅保留 MCP 开关，不读取过期配置', () => {
  const old = { enabled: true, excluded: ['A'], sync: { prompt: '旧配置', examples: ['旧问题'] } }
  assert.deepEqual(spec.global.schema.parse(old), { enabled: true })
  assert.deepEqual(spec.global.schema.parse({ enabled: false, sync: null }), { enabled: false })
})

test('没有注册默认工作区时用 DSH 宿主工作目录创建独立对话，不接收外部项目路径', async () => {
  let created
  const host = {
    on() {}, get() {}, systemPrompt: { context() {} },
    workspaceController: { initializeDefault: async () => undefined },
    agents: {
      list: () => [],
      async create({ meta }) { created = meta; return { dispose() {} } },
    },
  }
  const service = taskAssistant(host, () => ({ enabled: false }))
  assert.deepEqual(await service.workspace(), { path: process.cwd() })
  await service.create({ date: '2026-12-30', from: '2026-12-28', to: '2027-01-03',
    workspaceId: 'other', cwd: 'other-project' })
  assert.deepEqual(created, { origin: 'side', cwd: process.cwd() })
  await service.close()
})

test('任务助手创建 DSH side 会话，复用模型和预设，隔离提示词和本地工具', async () => {
  const agents = []
  const events = {}
  const domain = memory()
  const run = createTasks(domain.table())
  const preferences = { prompt: '以周报为主' }
  await domain.global.set({ enabled: false, assistant: preferences })
  let context, disposed = 0, mounted
  const registry = new Map()
  const host = {
    on(name, fn) { events[name] = fn },
    systemPrompt: { context(c) { context = c } },
    agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'flash', reasoningEffort: 'low' }) },
    workspaceController: { initializeDefault: async () => ({ workspace: { path: 'project' } }) },
    get: key => key === 'agentPresets' && { resolve: async () => ({ id: 'normal' }), mount: (_, id) => { mounted = id } },
    agents: {
      list: () => agents,
      async create({ sessionId, meta, agentOptions, setup }) {
        assert.deepEqual(meta, { origin: 'side', cwd: 'project', agentPreset: 'normal' })
        assert.equal(agentOptions.model, 'flash')
        const ctx = { tools: { register(tool) {
          assert.ok(!registry.has(tool.name))
          registry.set(tool.name, tool)
          return () => registry.delete(tool.name)
        } } }
        await setup(ctx)
        const agent = { ctx, session: { id: sessionId, header: meta } }
        agents.push(agent)
        events['agent/created']({ agent })
        return { agent, dispose() { disposed++; events['agent/disposed']({ agent }) } }
      },
    },
  }
  const service = taskAssistant(host, domain.global.get, run)
  const period = { date: '2026-12-30', from: '2026-12-28', to: '2027-01-03' }
  assert.deepEqual(await service.workspace(), { path: 'project' })
  await assert.rejects(service.create({ ...period, date: '2026-12-01' }), /日期/)
  const { sessionId } = await service.create({ ...period, workspaceId: 'other' })
  assert.ok(sessionId.startsWith('session-personal-tasks-'))
  assert.equal(mounted, 'normal')
  const [agent] = agents
  const prompt = () => context.text({ session: agent.session })
  assert.match(prompt(), /以周报为主/)
  assert.match(prompt(), /2026-12-28 至 2027-01-03/)
  assert.equal(context.text({ session: { id: 'different', header: { origin: 'side' } } }), '')
  assert.equal(context.text({ session: { id: sessionId, header: {} } }), '')
  assert.equal(context.text({}), '')
  assert.throws(() => service.select({ sessionId: 'normal', ...period }), /无效/)
  service.select({ ...period, sessionId, date: '2027-01-02' })
  assert.match(prompt(), /2027-01-02/)
  assert.equal(registry.size, 4)
  const tool = registry.get('personal_tasks_create_task')
  await assert.rejects(tool.execute({ title: '越界' }, { agent: {} }), /切换/)
  const saved = JSON.parse(await tool.execute({ kind: 'plan', title: '准备资料' }, { agent }))
  assert.deepEqual((await run('list_plans', {})).plans, [saved])
  await domain.global.set({ enabled: true })
  service.refreshTools()
  assert.equal(registry.size, 0)
  await assert.rejects(tool.execute({ title: '失效' }, { agent }), /切换/)
  await domain.global.set({ enabled: false })
  service.refreshTools()
  assert.equal(registry.size, 4)
  await domain.global.set({ enabled: false, assistant: { ...preferences, enabled: false } })
  service.refreshTools()
  assert.equal(registry.size, 4)
  assert.match(prompt(), /以周报为主/)
  assert.deepEqual(domain.global.get().assistant, preferences)
  await service.close()
  assert.equal(disposed, 1)
  assert.equal(registry.size, 0)
})

test('MCP 独立查询待规划，支持分页、关键词、部分修改和版本检查', async () => {
  const run = createTasks(memory().table())
  await run('create_task', { title: '项目 A' })
  const first = await run('create_plan', { title: '项目 A', note: '原始内容' })
  const second = await run('create_plan', { title: '准备材料', note: '项目 a' })
  await run('create_plan', { title: '无关事项' })
  assert.deepEqual(await run('list_plans', { query: '项目 A', limit: 1 }), { count: 2, plans: [second] })
  assert.deepEqual(await run('list_plans', { query: '项目 A', offset: 1 }), { count: 2, plans: [first] })
  assert.equal((await run('list_tasks', { query: '项目 A' })).count, 1)
  for (const args of [{ offset: -1 }, { limit: 101 }, { status: 'todo' }, { from: '2026-01-01' }]) {
    await assert.rejects(run('list_plans', args))
  }
  const ref = { id: first.id, version: first.version }
  await assert.rejects(run('update_plan', ref), /标题或内容/)
  await assert.rejects(run('update_plan', { ...ref, title: ' ' }))
  await assert.rejects(run('delete_plan', { id: first.id }), /版本/)
  const renamed = await run('update_plan', { ...ref, title: '新标题' })
  assert.equal(renamed.note, first.note)
  await assert.rejects(run('delete_plan', ref), /修改/)
  const clear = await run('update_plan', { id: first.id, version: renamed.version, note: '' })
  assert.deepEqual(clear, { ...renamed, version: renamed.version + 1, note: '' })
})

test('待规划排期默认当天全天待办，错误排期和重复转换不改变原条目', async () => {
  const run = createTasks(memory().table())
  const plan = await run('create_plan', { title: '安排评审', note: '讨论文档' })
  const ref = { id: plan.id, version: plan.version }
  const startDate = '2026-12-31'
  for (const args of [{ startDate: undefined }, { endDate: '2026-12-30' }, { startTime: '12:00' },
    { status: 'doing' }, { version: undefined }, { title: '覆盖标题' }]) {
    await assert.rejects(run('schedule_plan', { ...ref, startDate, ...args }))
  }
  assert.deepEqual(await run('list_plans', {}), { count: 1, plans: [plan] })
  const scheduled = await run('schedule_plan', { ...ref, startDate })
  assert.deepEqual(scheduled, { id: plan.id, version: 2, title: plan.title, note: plan.note, status: 'todo',
    startDate, endDate: startDate, startTime: '00:00', endTime: '23:59' })
  await assert.rejects(run('schedule_plan', { ...ref, startDate }), /修改/)
  await assert.rejects(run('delete_plan', { ...ref, version: scheduled.version }), /类型/)
  assert.deepEqual((await run('list_tasks', {})).tasks, [scheduled])
  assert.equal((await run('list_plans', {})).count, 0)
})

test('看板与 MCP 共用存储，重载保留全局开关，不再处理单独会话设置', async t => {
  const domain = memory()
  let handler, config, guard
  const cleanup = []
  const ctx = {
    on() {}, agents: { list: () => [] }, systemPrompt: { context() {} },
    workspaceController: { initializeDefault: async () => undefined },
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
      list: () => [{ name: 'personal_tasks', status: { state: 'connected', toolCount: publicNames.length } }],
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
  assert.deepEqual(await (await post('assistant_workspace', {})).json(), { path: process.cwd() })
  assert.equal((await snapshot()).taskApi, 12)
  assert.equal((await snapshot()).mcp.enabled, false)
  assert.ok(!('sync' in await snapshot()))
  const defaults = (await snapshot()).assistant
  assert.deepEqual(Object.keys(defaults), ['prompt'])
  const preferences = { prompt: '我的任务' }
  assert.equal((await post('assistant_settings', { ...preferences, prompt: 'a'.repeat(8001) })).status, 400)
  assert.equal((await post('assistant_settings', preferences)).status, 200)
  assert.deepEqual((await snapshot()).assistant, preferences)
  assert.equal((await snapshot()).assistantDefaultPrompt, defaults.prompt)
  for (const action of ['sync_settings', 'prepare_sync']) {
    assert.equal((await post(action, {})).status, 400)
  }
  assert.equal((await post('mcp', { enabled: true })).status, 200)
  assert.deepEqual((await snapshot()).assistant, preferences)
  assert.equal((await post('assistant_settings', { reset: true })).status, 200)
  assert.deepEqual((await snapshot()).assistant, defaults)
  assert.equal((await snapshot()).assistantDefaultPrompt, undefined)
  assert.equal((await fetch(config.url)).status, 403)
  assert.equal((await fetch(config.url, { headers: { ...config.headers, origin: 'https://example.org' } })).status, 403)
  assert.equal((await call('initialize', { protocolVersion: '2025-11-25' })).protocolVersion, '2025-11-25')
  const { tools } = await call('tools/list')
  assert.deepEqual(tools.map(tool => tool.name), ['list_tasks', 'create_task', 'update_task', 'delete_task'])
  for (const tool of tools) assert.deepEqual(tool.inputSchema.properties.kind.enum, ['task', 'plan'])
  assert.equal(await call('tools/call', { name: 'create_plan', arguments: { title: '旧工具' } }), undefined)
  const { id, version } = await invoke('create_task', { title: 'MCP 新建', startDate: '2026-11-06', endDate: '2026-11-11' })
  assert.equal((await snapshot()).tasks[0].id, id)
  const responses = await Promise.all(['完成', '第二个提交'].map(title => post('update_task', { id, version, title, status: 'done' })))
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 400])
  assert.equal((await invoke('list_tasks', { status: 'done' })).count, 1)
  await invoke('update_task', { id, endDate: '2027-01-02' })
  assert.equal((await snapshot()).tasks[0].endDate, '2027-01-02')
  assert.equal((await invoke('list_tasks', { from: '2027-01-01' })).count, 1)
  const invalid = await call('tools/call', { name: 'update_task', arguments: { id, status: 'doing' } })
  assert.ok(invalid.isError)
  const reopened = await invoke('update_task', { id, status: 'todo' })
  const complete = await invoke('update_task', { id, version: reopened.version, status: 'done' })
  assert.deepEqual((await snapshot()).tasks[0], complete)
  const plan = await (await post('create_plan', { title: '想法' })).json()
  assert.equal((await snapshot()).count, 1)
  assert.equal((await invoke('list_tasks', { id: plan.id })).count, 0)
  const list = () => fetch(url + '&view=list', { headers }).then(r => r.json())
  const plans = args => invoke('list_tasks', { kind: 'plan', ...args })
  assert.deepEqual((await plans()).tasks, [plan])
  assert.equal((await post('delete_plan', { id: plan.id, version: plan.version })).status, 200)
  const created = await invoke('create_task', { kind: 'plan', title: '准备投标' })
  const ref = { kind: 'plan', id: created.id, version: created.version }
  const edited = await invoke('update_task', { ...ref, note: '附件清单' })
  assert.deepEqual((await list()).plans, [edited])
  const current = { ...ref, version: edited.version }
  for (const [name, args] of [
    ['create_task', { kind: 'unknown', title: '错误类型' }],
    ['create_task', { kind: 'plan', title: '冲突排期', startDate: '2026-12-31' }],
    ['list_tasks', { kind: 'plan', status: 'done' }],
    ['delete_task', { id: created.id, version: edited.version }],
    ['delete_task', { kind: 'plan', id: created.id }],
    ['delete_task', { ...current, moveTo: 'task' }],
    ['update_task', { ...ref, moveTo: 'task', startDate: '2026-11-06' }],
    ['update_task', { ...current, moveTo: 'task' }],
    ['update_task', { ...current, moveTo: 'plan' }],
    ['update_task', { ...current, moveTo: 'other' }],
  ]) {
    const rejected = await call('tools/call', { name, arguments: args })
    assert.equal(rejected.isError, true)
  }
  assert.deepEqual(await plans({ id: created.id, query: '附件' }), { count: 1, tasks: [edited] })
  const dates = { startDate: '2026-11-06', endDate: '2026-11-07', startTime: '12:30', endTime: '17:00', status: 'done' }
  const scheduled = await invoke('update_task', { ...current, moveTo: 'task', ...dates })
  assert.deepEqual(scheduled, { id: created.id, version: 3, title: created.title, note: '附件清单', ...dates })
  assert.deepEqual((await snapshot()).tasks.find(task => task.id === created.id), scheduled)
  assert.equal((await plans()).count, 0)
  const restored = await invoke('update_task', { id: scheduled.id, version: scheduled.version, moveTo: 'plan' })
  assert.deepEqual(restored, { ...edited, version: 4 })
  assert.deepEqual((await list()).plans, [restored])
  assert.equal((await invoke('list_tasks', { id: created.id })).count, 0)
  await invoke('delete_task', { kind: 'plan', id: restored.id, version: restored.version })
  assert.deepEqual((await list()).plans, [])
  assert.ok(!('sync' in await invoke('list_tasks', {})))
  await invoke('delete_task', { id })
  assert.equal((await snapshot()).count, 0)
  const { token } = (await snapshot()).undo
  const undos = await Promise.all([post('undo', { token }), post('undo', { token })])
  assert.deepEqual(undos.map(r => r.status).sort(), [200, 400])
  assert.equal((await invoke('list_tasks', { id })).tasks[0].title, complete.title)
  assert.equal((await plans()).count, 0)
  assert.equal((await post('session', { sessionId: 'A', enabled: false })).status, 400)
  assert.equal(guard({ name: publicNames[0] }), undefined)
  await unload()
  assert.equal(config, null)
  await apply(ctx)
  assert.equal((await snapshot()).mcp.enabled, true)
  await post('mcp', { enabled: false })
  assert.equal((await snapshot()).mcp.enabled, false)
  await unload()
  await domain.global.set({ enabled: true, excluded: ['A'] })
  assert.deepEqual(domain.global.get(), { enabled: true })
  await apply(ctx)
  assert.ok(config)
  assert.deepEqual((await snapshot()).mcp, { enabled: true, state: 'connected', count: 4 })
  assert.equal(guard({ agent: { session: { id: 'A' } }, name: publicNames[0] }), undefined)
  await post('mcp', { enabled: false })
  for (const name of publicNames) assert.ok(guard({ name }))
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
  assert.ok(plugin.inject.includes('uiConversation'))
  const slots = {}
  plugin.apply({ inject() {}, effect() {}, slots: { inject: (_, fn) => { const result = fn(); if (result?.next) Array.from(result) }, register: o => { slots[o.name] = o } } })
  assert.equal(slots.main.children['personal-tasks.conversation'].scope, 'session')
  assert.ok(slots['personal-tasks.conversation'])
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
  let refIndex
  const listRefs = []
  const effects = []
  const react = {
    createElement: (tag, props, ...children) => ({ tag, props, children }),
    useState(value) {
      const slot = index++
      const override = states[slot]
      const current = override !== undefined ? override : typeof value === 'function' ? value() : value
      return [current, next => { states[slot] = typeof next === 'function' ? next(states[slot] ?? current) : next }]
    },
    useRef(value) {
      if (refIndex === undefined) return { current: value }
      return listRefs[refIndex++] ??= { current: value }
    },
    useEffect(fn) { effects.push(fn) },
    useLayoutEffect(fn) { effects.push(fn) }, useSyncExternalStore: (_, get) => get(),
  }
  const listeners = {}
  const document = { body: {}, documentElement: {} }
  const frames = new Map()
  const timers = new Map()
  let now = 0, timerId = 0
  let frameId = 0
  const window = {
    setTimeout(fn, ms) { timers.set(++timerId, { at: now + ms, fn }); return timerId },
    clearTimeout(id) { timers.delete(id) },
    requestAnimationFrame(fn) { frames.set(++frameId, fn); return frameId },
    cancelAnimationFrame(id) { frames.delete(id) },
    addEventListener(type, fn) { listeners[type] = fn },
    removeEventListener(type, fn) { if (listeners[type] === fn) delete listeners[type] }, __ModuleLoader__: { load({ factory }) {
    const plugin = factory(() => react)
    api.plugin = plugin
  } } }
  runInNewContext(src.replace('const css =', 'inspect({ range, move, daysIn, keepOrder, barSpan, DateGrid, TimeGrid, taskHistory, NativeChat, BoundChat, ChatView, Assistant, DrawerHandle, releaseChat, WeeklyList, InlineEntry, MemoDateButton, MemoSchedule, StatusFilters, Board, Editor, Calendar, DayDetails, Settings, calendarWeeks, request }); const css ='), {
    window, document, inspect(value) { api = value }, fetch, AbortSignal, setInterval() {}, clearInterval() {},
    FormData: class {
      constructor(values) { this.values = values }
      get(key) { return this.values[key] }
      has(key) { return Object.hasOwn(this.values, key) }
    },
  })
  api.renderBoard = props => { index = 0; return api.Board(props) }
  api.renderList = props => {
    index = refIndex = 0
    try { return api.WeeklyList(props) }
    finally { refIndex = undefined }
  }
  api.advance = ms => {
    now += ms
    for (const [id, timer] of timers) {
      if (timer.at <= now) { timers.delete(id); timer.fn() }
    }
  }
  api.renderDateButton = props => { index = 0; return api.MemoDateButton(props) }
  api.renderSchedule = props => { index = 0; return api.MemoSchedule(props) }
  api.renderAssistant = props => { index = 0; return api.Assistant(props) }
  api.renderSettings = props => { index = 0; return api.Settings(props) }
  api.renderChat = props => { index = 0; return api.BoundChat(props) }
  api.effects = effects
  api.listeners = listeners
  api.paint = () => {
    const callbacks = [...frames.values()]
    frames.clear()
    callbacks.forEach(fn => fn())
    return callbacks.length
  }
  api.body = document.body
  return api
}

test('清单按周裁切区间，月历按天显示任务', () => {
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

})

function nodes(root, match) {
  if (Array.isArray(root)) return root.flatMap(child => nodes(child, match))
  if (!root || typeof root !== 'object') return []
  return [...(match(root) ? [root] : []), ...nodes(root.children, match)]
}

test('首次打开直接创建默认对话，创建中切走再返回只发一次请求', async () => {
  const id = 'session-personal-tasks-first'
  const page = {}
  const calls = []
  const fetch = async (_, opts) => {
    calls.push(JSON.parse(opts.body))
    return Response.json({ sessionId: id })
  }
  const catalog = { phase: 'ready', ids: [], byId: {} }
  const props = { page, date: '2026-12-30', period: { from: '2026-12-28', to: '2027-01-03' },
    sessions: { list: { getSnapshot: () => catalog } } }
  for (let i = 0; i < 2; i++) {
    const api = clientApi(fetch)
    const view = api.renderAssistant(props)
    assert.equal(nodes(view, n => n.tag === 'select').length, 0)
    api.effects.forEach(start => start())
  }
  await page.opening
  assert.deepEqual(calls, [{ action: 'assistant_create', args: { date: props.date, ...props.period } }])
  catalog.ids.push(id)
  catalog.byId[id] = { id, origin: 'side' }
  const api = clientApi(fetch)
  const resumed = api.renderAssistant(props)
  assert.equal(nodes(resumed, n => n.tag === api.BoundChat)[0].props.sessionId, id)
  api.effects.forEach(start => start())
  assert.equal(calls.length, 1)
})

test('自动打开宿主所选目录的最近对话，点击加号只复用该目录的空对话', async () => {
  const api = clientApi(async (_, opts) => {
    assert.deepEqual(JSON.parse(opts.body), { action: 'assistant_workspace', args: {} })
    return Response.json({ path: process.cwd() })
  })
  const rows = ['other', 'recent', 'blank'].map((name, i) => ({
    id: 'session-personal-tasks-' + name, cwd: i ? process.cwd() : 'other',
    origin: 'side', updatedAt: 10 - i, blank: i !== 1,
  }))
  const catalog = { phase: 'ready', ids: rows.map(r => r.id), byId: Object.fromEntries(rows.map(r => [r.id, r])) }
  const props = { page: {}, sessions: { list: { getSnapshot: () => catalog } } }
  api.renderAssistant(props)
  api.effects.forEach(start => start())
  await props.page.opening
  assert.equal(props.page.selected, rows[1].id)
  const view = api.renderAssistant(props)
  await nodes(view, n => n.props?.title === '新建对话')[0].props.onClick()
  assert.equal(props.page.selected, rows[2].id)
})

test('抽屉左边界拖动、取消、键盘和重置，宽度受当前窗口限制', () => {
  const page = {}
  const widths = []
  const handle = clientApi().DrawerHandle({ page, setWidth: width => widths.push(width) }).props
  let available = 1300
  const event = { button: 0, clientX: 800, pointerId: 1, preventDefault() {},
    currentTarget: { setPointerCapture(id) { assert.equal(id, 1) },
      parentElement: { getBoundingClientRect: () => ({ width: 500 }),
        parentElement: { getBoundingClientRect: () => ({ width: available }) } } } }
  handle.onPointerDown(event)
  handle.onPointerMove({ ...event, clientX: 650 })
  assert.equal(page.width, 650)
  handle.onPointerMove({ ...event, clientX: 0 })
  handle.onPointerMove({ ...event, clientX: 1200 })
  handle.onPointerCancel(event)
  handle.onPointerMove(event)
  available = 700
  handle.onPointerDown(event)
  handle.onPointerMove({ ...event, clientX: 200 })
  handle.onPointerUp(event)
  handle.onKeyDown({ ...event, key: 'ArrowRight' })
  handle.onDoubleClick(event)
  assert.deepEqual(widths, [650, 900, 340, 700, 476, undefined])
  assert.equal(page.width, undefined)
})

test('返回主面板恢复日期、筛选、滚动和助手，不重新请求看板，明确关闭才释放对话', () => {
  const date = '2026-12-30'
  const data = { key: '2026-12-01&to=2026-12-31', tasks: [], mcp: {} }
  const page = { width: 600 }
  let reads = 0, releases = 0
  const fetch = async () => { reads++; return Response.json({ taskApi: 12, tasks: [] }) }
  const props = { page, native: {} }
  const first = clientApi(fetch, 'month', date, data, '总结', 'done')
  const toggle = view => nodes(view, n => n.tag === 'button' && n.children.includes('AI 助手'))[0]
  toggle(first.renderBoard(props)).props.onClick()
  first.effects.length = 0
  const board = first.renderBoard(props)
  const root = { scrollTop: 84, scrollLeft: 0, querySelectorAll: () => [] }
  nodes(board, n => n.props?.className === 'pt-root')[0].props.ref.current = root
  page.connection = { ref: { release() { releases++ } } }
  first.effects.map(start => start()).forEach(stop => stop?.())
  assert.equal(releases, 0)
  const next = clientApi(fetch)
  const restored = next.renderBoard(props)
  root.scrollTop = 0
  nodes(restored, n => n.props?.className === 'pt-root')[0].props.ref.current = root
  next.effects.splice(0).forEach(start => start())
  assert.equal(root.scrollTop, 84)
  assert.equal(reads, 0)
  assert.equal(nodes(restored, n => n.tag === next.Calendar)[0].props.filter, 'done')
  assert.equal(nodes(restored, n => n.props?.type === 'search')[0].props.value, '总结')
  const assistant = nodes(restored, n => n.tag === next.Assistant)[0]
  assert.equal(assistant.props.date, date)
  assert.equal(assistant.props.page.width, 600)
  toggle(restored).props.onClick()
  next.renderBoard(props)
  next.effects.forEach(start => start())
  assert.equal(page.showAI, false)
  assert.equal(releases, 1)
})

test('历史对话只显示插件 side 会话，原生输入框上方没有快捷指令', () => {
  const api = clientApi()
  const rows = [
    { id: 'session-personal-tasks-old', origin: 'side', updatedAt: 3 },
    { id: 'session-personal-tasks-main', updatedAt: 7 },
    { id: 'side-other', origin: 'side', updatedAt: 8 },
    { id: 'session-personal-tasks-new', origin: 'side', updatedAt: 5 },
  ]
  const history = api.taskHistory({ ids: rows.map(r => r.id), byId: Object.fromEntries(rows.map(r => [r.id, r])) })
  assert.deepEqual([...history], [rows[3], rows[0]])
  let view
  const tree = api.NativeChat({
    useSession: fn => fn({ running: false, blank: true }),
    renderFactorySlot(name, options, { slots }) {
      assert.equal(name, 'conversation.content')
      assert.equal(options.variant, 'embedded')
      assert.equal(options.hero, false)
      slots.views({ renderSlot(key, owner) { view = [key, owner.view] } })
    },
  })
  assert.deepEqual(view, ['conversation.session', 'chat'])
  assert.equal(nodes(tree, n => n.tag === 'button').length, 0)
})

test('切换历史时保留原生对话能力，释放旧引用，不把对话打开到主工作区', async () => {
  const released = []
  const page = {}
  for (const id of ['session-personal-tasks-a', 'session-personal-tasks-b']) {
    let reference, selected
    const api = clientApi(async (_, options) => {
      selected = JSON.parse(options.body)
      return Response.json({ sessionId: id })
    })
    const props = {
      page, sessionId: id, date: '2026-12-31', period: api.range('2026-12-31', 'list'),
      sessions: { retain(sessionId, options) {
        assert.equal(sessionId, id)
        assert.equal(options.facets.conversation, true)
        assert.notEqual(options.source, 'mainView')
        reference = { ready: Promise.resolve({ session: { getSnapshot: () => ({ openState: 'open' }) } }),
          release() { released.push(sessionId) } }
        return reference
      } },
      SessionProvider: 'session-provider',
      renderSlot: name => name,
    }
    assert.equal(api.renderChat(props).props.className, 'pt-chat-notice')
    const cleanup = api.effects.splice(0).map(start => start())
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(selected, { action: 'assistant_select', args: {
      sessionId: id, from: '2026-12-28', to: '2027-01-03', date: '2026-12-31',
    } })
    const content = api.renderChat(props)
    assert.equal(content.tag, 'session-provider')
    assert.equal(content.props.session, reference)
    assert.equal(content.children[0], 'personal-tasks.conversation')
    cleanup.forEach(stop => stop())
    const resumed = clientApi().renderChat(props)
    assert.equal(resumed.props.session, reference)
    assert.ok(!released.includes(id))
  }
  assert.deepEqual(released, ['session-personal-tasks-a'])
  clientApi().releaseChat(page)
  assert.deepEqual(released, ['session-personal-tasks-a', 'session-personal-tasks-b'])
})

test('全局 MCP 在上方，提示词直接编辑，切换 MCP 保留草稿，恢复默认需保存才生效', () => {
  let saved, closed = false
  const api = clientApi()
  const props = { mcp: { enabled: true, state: 'connected', count: 4 },
    assistant: { enabled: false, prompt: '旧提示词' }, defaultPrompt: '默认提示词',
    close() { closed = true },
    submit(action, args, done) { saved = JSON.parse(JSON.stringify({ action, args })); done?.() } }
  const render = () => api.renderSettings(props)
  const view = render()
  const rows = nodes(view, n => n.props?.className === 'pt-setting')
  assert.equal(rows.length, 2)
  assert.deepEqual(nodes(view, n => n.tag === 'strong').map(n => n.children[0]), ['全局 MCP', '助手提示词'])
  assert.equal(nodes(view, n => n.tag === 'textarea').length, 1)
  assert.equal(nodes(view, n => n.tag === 'button' && n.children.includes('返回')).length, 0)
  assert.equal(nodes(view, n => n.props?.role === 'switch').length, 1)
  assert.equal(nodes(rows[0], n => n.props?.role === 'status')[0].props.title, '4 个工具')
  const toggle = nodes(rows[0], n => n.props?.role === 'switch')[0]
  assert.equal(toggle.props['aria-label'], '全局 MCP')
  const editor = () => nodes(render(), n => n.tag === 'textarea')[0]
  assert.equal(editor().props.value, '旧提示词')
  nodes(render(), n => n.tag === 'button' && n.children.includes('恢复默认'))[0].props.onClick()
  assert.equal(editor().props.value, '默认提示词')
  assert.equal(saved, undefined)
  editor().props.onChange({ target: { value: '先核对' } })
  toggle.props.onChange()
  assert.deepEqual(saved, { action: 'mcp', args: { enabled: false } })
  props.mcp = { enabled: false, state: 'disabled' }
  assert.equal(editor().props.value, '先核对')
  assert.equal(closed, false)
  nodes(render(), n => n.tag === 'form')[0].props.onSubmit({ preventDefault() {} })
  assert.equal(closed, true)
  assert.equal(saved.action, 'assistant_settings')
  assert.deepEqual(saved.args, { prompt: '先核对' })
  assert.deepEqual(spec.global.schema.parse({ enabled: true, assistant: { ...saved.args, enabled: false, shortcuts: [['旧', '内容']] } }), {
    enabled: true, assistant: saved.args,
  })
})

test('点击清单日期打开单日详情，卡片、日期和取消拖动都不会触发新建', () => {
  const api = clientApi()
  let opened, added
  const view = api.WeeklyList({ tasks: [], plans: [], period: api.range('2026-12-30', 'list'),
    add() { added = true }, open(value) { opened = value } })
  withClass(view, 'pt-log-date')[2].props.onClick()
  assert.equal(opened.day, '2026-12-30')
  const grid = withClass(view, 'pt-log-grid')[0].props
  const event = { button: 0, pointerId: 3, isPrimary: true, clientX: 70,
    target: { closest: () => true },
    currentTarget: { setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, width: 700 }) } }
  grid.onPointerDown(event)
  grid.onPointerUp(event)
  grid.onPointerDown({ ...event, target: { closest: () => null } })
  grid.onPointerCancel(event)
  grid.onPointerUp(event)
  assert.equal(added, undefined)
})

test('主视图按清单、备忘、日历排列，只有日历保留顶部新建，三页均可打开助手', () => {
  const date = '2026-11-06'
  const initial = clientApi().Board()
  assert.equal(nodes(initial, n => n.props?.['aria-pressed'])[0].props.key, 'list')
  for (const [mode, key, components] of [
    ['month', '2026-11-01&to=2026-11-30', ['Calendar']],
    ['list', '2026-11-02&to=2026-11-08&view=list', ['WeeklyList']],
    ['memo', '2026-11-02&to=2026-11-08&view=list', ['WeeklyList']],
  ]) {
    const api = clientApi(undefined, mode, date, { key, today: date, tasks: [], mcp: { state: 'disabled' } })
    const view = api.Board()
    const create = nodes(view, n => n.tag === 'button' && n.children.includes('新建任务'))
    assert.equal(create.length, mode === 'month' ? 1 : 0)
    if (create.length) assert.equal(create[0].props.disabled, false)
    const tabs = nodes(withClass(view, 'pt-tabs')[0], n => n.tag === 'button')
    assert.deepEqual(tabs.map(t => t.children[0]), ['清单', '备忘', '日历'])
    assert.deepEqual(tabs.filter(t => t.props['aria-pressed']).map(t => t.props.key), [mode])
    const panels = nodes(view, n => typeof n.tag === 'function')
    assert.deepEqual(panels.map(n => n.tag.name), components)
    assert.doesNotMatch(JSON.stringify(view), /日历查看/)
    assert.equal(nodes(view, n => n.tag === 'button' && n.children.includes('AI 助手')).length, 1)
  }
})

test('清单和会话快捷清单可隐藏已完成，和搜索、日期计数及当天详情保持一致', () => {
  const date = '2026-11-02'
  const item = { startDate: date, endDate: date, startTime: '00:00', endTime: '23:59', note: '' }
  const tasks = [
    { ...item, id: '1', status: 'todo', title: '整理文档' },
    { ...item, id: '2', status: 'done', title: '归档文档', endDate: '2026-11-03' },
    { ...item, id: '3', status: 'todo', title: '周会' },
  ]
  const snapshot = { key: '2026-11-02&to=2026-11-08&view=list', tasks, today: date }
  for (const side of [false, true]) {
    const api = clientApi(undefined, 'list', date, snapshot, '文档')
    const board = () => api.renderBoard({ side })
    const toggle = () => withClass(board(), 'pt-hide-done')[0].props
    const list = () => nodes(board(), n => n.tag === api.WeeklyList)[0].props
    assert.equal(toggle()['aria-pressed'], false)
    assert.deepEqual(list().tasks.map(t => t.id), ['1', '2'])
    toggle().onClick()
    assert.equal(toggle().title, '显示已完成')
    assert.deepEqual(list().tasks.map(t => t.id), ['1'])
    const week = api.WeeklyList(list())
    const dates = withClass(week, 'pt-log-date')
    assert.deepEqual(dates.slice(0, 2).map(d => nodes(d, n => n.tag === 'small')[0].children[0]), [1, 0])
    dates[0].props.onClick()
    const day = nodes(board(), n => n.tag === api.DayDetails)[0].props
    assert.deepEqual(day.tasks.map(t => t.id), ['1'])
    day.close()
    toggle().onClick()
    assert.equal(toggle().title, '隐藏已完成')
    assert.deepEqual(list().tasks.map(t => t.id), ['1', '2'])
    assert.equal(tasks[1].status, 'done')
  }
})

test('切换和加载期间保持同一组顶部标签，清单隐藏已完成不更改备忘和日历筛选', () => {
  const date = '2026-11-02'
  const tasks = [{ id: '1', status: 'done', title: '已完成', note: '' }]
  const page = { date, filter: 'done', snapshot: { key: '2026-11-02&to=2026-11-08&view=list',
    tasks, plans: [{ kind: 'plan', title: '备忘', note: '' }] } }
  const api = clientApi()
  const render = () => api.renderBoard({ page })
  const tabs = tree => {
    const header = withClass(tree, 'pt-header')[0]
    const toolbar = withClass(header, 'pt-toolbar')[0]
    const entries = nodes(withClass(toolbar, 'pt-tabs')[0], n => n.tag === 'button')
    assert.deepEqual(entries.map(n => n.props.key), ['list', 'memo', 'month'])
    return entries
  }
  withClass(render(), 'pt-hide-done')[0].props.onClick()
  tabs(render())[1].props.onClick()
  const memo = render()
  assert.equal(withClass(memo, 'pt-hide-done').length, 0)
  assert.equal(nodes(memo, n => n.tag === api.WeeklyList)[0].props.plans.length, 1)
  tabs(memo)[2].props.onClick()
  const loading = render()
  assert.equal(tabs(loading)[2].props['aria-pressed'], true)
  assert.equal(withClass(loading, 'pt-hide-done').length, 0)
  assert.equal(nodes(loading, n => n.tag === api.Calendar).length, 0)
  page.snapshot = { key: '2026-11-01&to=2026-11-30', tasks }
  const month = render()
  const calendar = nodes(month, n => n.tag === api.Calendar)[0].props
  assert.equal(calendar.filter, 'done')
  assert.equal(calendar.tasks.length, 1)
  tabs(month)[0].props.onClick()
  assert.equal(withClass(render(), 'pt-hide-done')[0].props['aria-pressed'], true)
})

test('Ctrl+Z 仅在看板撤销，保留输入框、助手和弹窗的快捷键，离开即清理', async () => {
  const date = '2026-11-06'
  const data = { key: '2026-11-02&to=2026-11-08&view=list', tasks: [],
    undo: { action: 'update_task', title: '跨周移动', token: 'latest', id: 'item' } }
  const calls = []
  const api = clientApi(async (_, options) => {
    calls.push(JSON.parse(options.body))
    return Response.json({ startDate: '2026-10-30', endDate: '2026-10-30' })
  }, 'list', date, data)
  const view = api.renderBoard()
  assert.equal(nodes(view, n => n.tag === 'button' && n.props?.title?.includes('撤销')).length, 0)
  nodes(view, n => n.props?.className === 'pt-root')[0].props.ref.current = {
    contains: target => !target.outside, querySelectorAll: () => [],
  }
  const cleanup = api.effects.map(start => start())
  function press(overrides) {
    let handled = false
    api.listeners.keydown({ key: 'z', ctrlKey: true, target: api.body, preventDefault() { handled = true },
      stopPropagation() {}, ...overrides })
    return handled
  }
  for (const skip of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { key: 'y' },
    { isComposing: true }, { repeat: true }, { defaultPrevented: true }, { target: { outside: true } },
    { target: { isContentEditable: true } }, { target: { closest: () => true } }]) assert.equal(press(skip), false)
  assert.equal(calls.length, 0)
  assert.equal(press({ key: 'Z' }), true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [{ action: 'undo', args: { token: 'latest' } }])
  assert.equal(nodes(api.renderBoard(), n => n.props?.type === 'date')[0].props.value, '2026-10-30')
  cleanup.forEach(stop => stop?.())
  assert.equal(api.listeners.keydown, undefined)
  const modal = clientApi(undefined, 'list', date, data, '', 'all', { settings: true })
  modal.renderBoard()
  modal.effects.forEach(start => start())
  assert.equal(modal.listeners.keydown, undefined)
})

test('每列原地添加，回车连续录入，单个保存按钮默认待办，跨周后定位目标周', async () => {
  const date = '2035-11-06'
  const { from, to } = clientApi().range(date, 'list')
  const data = { key: from + '&to=' + to + '&view=list', tasks: [], mcp: {} }
  const writes = []
  const api = clientApi(async (_, options) => {
    if (!options.body) return Response.json({ ...data, taskApi: 12 })
    const { action, args } = JSON.parse(options.body)
    assert.equal(action, 'create_task')
    writes.push(args)
    return Response.json({ ...args, id: 'new' })
  }, 'list', date, data)
  const list = () => nodes(api.renderBoard(), n => n.tag === api.WeeklyList)[0].props
  const week = () => api.WeeklyList(list())
  assert.equal(withClass(week(), 'pt-add').length, 7)
  withClass(week(), 'pt-add')[1].props.onClick()
  assert.equal(nodes(api.renderBoard(), n => n.tag === api.Editor).length, 0)
  const entry = () => nodes(week(), n => n.tag === api.InlineEntry)[0].props
  const inline = api.InlineEntry(entry())
  const area = nodes(inline, n => n.tag === 'textarea')[0].props
  const input = { value: '开会\n会议室', setCustomValidity(message) { this.error = message },
    reportValidity() { return !this.error }, dataset: {}, focus() { this.focused = true } }
  area.onInput({ currentTarget: input })
  const enter = { key: 'Enter', currentTarget: input, preventDefault() {} }
  area.onKeyDown({ ...enter, nativeEvent: { isComposing: true } })
  area.onKeyDown({ ...enter, shiftKey: true })
  assert.equal(writes.length, 0)
  await area.onKeyDown(enter)
  assert.deepEqual(writes[0], { title: '开会', note: '会议室', startDate: date, endDate: date,
    status: 'todo', startTime: '00:00', endTime: '23:59' })
  assert.equal(input.focused, true)
  assert.equal(input.dataset.createdTask, 'new')
  assert.equal(entry().draft.buffer.text, '')
  const next = api.move(date, 'week', 1)
  entry().changeDates({ ...entry().draft.buffer.dates, startDate: next, endDate: next })
  const form = api.InlineEntry(entry())
  nodes(form, n => n.tag === 'textarea')[0].props.ref.current = { ...input, value: '跨周任务' }
  assert.deepEqual(nodes(form, n => n.props?.type === 'submit').map(n => n.children[0]), ['保存'])
  await form.props.onSubmit({ preventDefault() {} })
  assert.equal(writes[1].status, 'todo')
  assert.equal(list().draft, null)
  assert.equal(nodes(api.renderBoard(), n => n.props?.type === 'date')[0].props.value, next)
})

test('跨天新增框铺满所选列，避开最下方的任务，选择新日期时保留正文并重新计算宽度', () => {
  const today = '2026-12-30'
  const tomorrow = '2026-12-31'
  const task = { title: '评审', note: '', startDate: tomorrow, endDate: tomorrow, status: 'todo', startTime: '00:00', endTime: '23:59' }
  const data = { key: '2026-12-28&to=2027-01-03&view=list', today,
    tasks: [{ ...task, id: 'a' }, { ...task, id: 'b' }], plans: [] }
  const api = clientApi(undefined, 'list', today, data)
  const list = () => nodes(api.renderBoard(), n => n.tag === api.WeeklyList)[0].props
  const week = () => api.WeeklyList(list())
  const editorRow = () => withClass(week(), 'pt-add-row').find(row => nodes(row, n => n.tag === api.InlineEntry).length)
  const editor = () => nodes(editorRow(), n => n.tag === api.InlineEntry)[0].props
  const grid = withClass(week(), 'pt-log-grid')[0].props
  const currentTarget = { setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, width: 700 }) }
  const pointer = clientX => ({ target: { closest: () => null }, currentTarget, pointerId: 1, isPrimary: true, button: 0, clientX })
  grid.onPointerDown(pointer(375))
  grid.onPointerUp(pointer(225))
  assert.equal(editorRow().props.style.gridColumn, '5 / 9')
  assert.equal(editorRow().props.style.gridRow, 4)
  assert.equal(withClass(week(), 'pt-add-row').some(row => row.props.style.gridRow === 4 && row.props.style.gridColumn === '7 / span 2'), false)
  const form = api.InlineEntry(editor())
  nodes(form, n => n.tag === 'textarea')[0].props.onInput({ currentTarget: {
    value: '跨年安排', dataset: {}, setCustomValidity() {} } })
  editor().changeDates({ ...editor().draft.buffer.dates, startDate: '2026-12-29', endDate: '2027-01-02', endTime: '00:00' })
  assert.equal(editorRow().props.style.gridColumn, '3 / 11')
  assert.equal(editor().draft.buffer.text, '跨年安排')
  editor().changeDates({ ...editor().draft.buffer.dates, startDate: today, endDate: '2027-01-06' })
  assert.equal(editorRow().props.style.gridColumn, '5 / 15')
  editor().close()
  assert.equal(withClass(week(), 'pt-add').length, 7)
})

test('编辑跨日任务占满首尾两列，半天任务保存时刻不受编辑框宽度影响', () => {
  const api = clientApi()
  const period = api.range('2026-12-30', 'list')
  const item = { id: 'two', title: '跨天', status: 'todo', startDate: '2026-12-30', endDate: '2026-12-31',
    startTime: '15:30', endTime: '09:00' }
  const props = { period, tasks: [item], plans: [] }
  assert.equal(withClass(api.WeeklyList(props), 'pt-log-item')[0].props.style.gridColumn, '6 / 8')
  const draft = { item, anchor: item.startDate, buffer: { dates: item } }
  const view = api.WeeklyList({ ...props, draft })
  assert.equal(withClass(view, 'pt-log-item')[0].props.style.gridColumn, '5 / 9')
  assert.equal(nodes(view, n => n.tag === api.InlineEntry)[0].props.draft.buffer.dates.startTime, '15:30')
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

test('单日详情已完成任务不显示状态按钮，仍可编辑并保留指定时刻', async () => {
  const api = clientApi()
  const db = memory()
  const run = createTasks(db.table(), () => new Date(2026, 10, 6, 17, 15).getTime())
  const day = '2026-11-06'
  const initial = await run('create_task', { title: '部署检查', startDate: day,
    endDate: '2026-11-07', startTime: '10:00', endTime: '14:00' })
  const props = { tasks: [initial], filter: 'all', submit: run }
  const finish = actionButton(api.DayDetails({ ...props, day }), '完成')
  const done = await finish.onClick()
  assert.equal(done.status, 'done')
  await assert.rejects(finish.onClick(), /已被修改/)
  actionButton(api.DayDetails({ ...props, day }), '完成')
  assert.equal(done.completedOn, undefined)
  const completed = { ...props, tasks: [done], edit: item => item }
  const views = [api.DayDetails({ ...completed, day })]
  for (const view of views) {
    assert.equal(nodes(view, n => n.props?.className?.startsWith('pt-action ')).length, 0)
    const edit = nodes(view, n => n.props?.className === 'pt-edit' || n.props?.title === '编辑任务')[0]
    assert.equal(edit.props.onClick(), done)
  }
  const reopened = await run('update_task', { id: done.id, version: done.version, status: 'todo' })
  assert.equal(reopened.status, 'todo')
  for (const t of [initial, done, reopened, db.table().get(initial.id)]) {
    assert.deepEqual([t.startDate, t.endDate, t.startTime, t.endTime], [day, '2026-11-07', '10:00', '14:00'])
    assert.ok(!('actualStartAt' in t || 'actualEndAt' in t || 'autoTime' in t))
    assert.doesNotMatch(JSON.stringify(api.Editor({ item: t })), /实际开始|实际结束/)
  }
  assert.equal(actionButton(api.DayDetails({ ...props, day, busy: true }), '完成').disabled, true)
})

test('历史进行中状态读取为待办，保留手工排期并清除自动记录的单端时刻', async () => {
  const db = memory()
  const run = createTasks(db.table(), () => new Date(2026, 11, 28, 17, 40).getTime())
  const t = await run('create_task', { title: '研究', startTime: '09:00', endTime: '10:00' })
  await db.table().put(t.id, { ...t, status: 'doing' })
  assert.deepEqual((await run('list_tasks', { status: 'todo' })).tasks[0], t)
  await db.table().put(t.id, { ...t, status: 'doing', autoTime: true, startTime: '14:37', endTime: '' })
  const legacy = (await run('list_tasks', { status: 'open' })).tasks[0]
  assert.equal(legacy.status, 'todo')
  assert.equal(legacy.startTime, '00:00')
  const done = await run('update_task', { id: t.id, status: 'done' })
  assert.equal(done.endTime, '23:59')
  assert.equal(clientApi().barSpan(done, [done.startDate]).join('/'), '1/2')
  await assert.rejects(run('list_tasks', { status: 'doing' }))
  await assert.rejects(run('update_task', { id: t.id, status: 'doing' }))
})

function toolbarTarget(selector, index = 0) {
  const view = clientApi().Board()
  return nodes(view, n => n.props?.[selector] !== undefined)[index]
}

function dropHit(target) {
  const grid = { getBoundingClientRect: () => ({ left: 20, width: 700 }) }
  const props = target.props
  return { closest(selector) {
    if (selector === '.pt-log-grid' && props.className === 'pt-log-day') return grid
    if (selector === '.pt-week-transfer' && props['data-week']) return { dataset: { week: String(props['data-week']) } }
    if (selector === '[data-drop-action]' && props['data-drop-action']) return { dataset: { dropAction: props['data-drop-action'] } }
    if (selector === '[data-drop-day]' && props['data-drop-day'] !== undefined) return { dataset: { dropDay: String(props['data-drop-day']) } }
    return null
  } }
}

function memoTarget() {
  return withClass(startDockDrag(false).render(), 'pt-drop-zone')[0]
}

function moveListCard(view, source, target, start = 0, cancel = false) {
  const grid = { getBoundingClientRect: () => ({ left: 20, width: 700 }) }
  const plan = !!source.children[0]
  const day = target.props.className === 'pt-log-day'
  const hit = dropHit(target)
  const root = { setPointerCapture() {}, contains: node => node === hit, ownerDocument: { elementFromPoint: () => hit } }
  const currentTarget = {
    closest: selector => selector === '.pt-list' ? root : plan ? null : grid,
    getBoundingClientRect: () => ({ left: start, top: 20, width: 100 }),
    setPointerCapture: id => assert.equal(id, 1),
  }
  const event = { pointerId: 1, isPrimary: true, button: 0, currentTarget, clientX: 20 + start, clientY: 50 }
  const destination = { ...event, clientX: day ? 70 + (parseInt(target.props.style.gridColumn, 10) - 1) * 50 : -60, clientY: 80 }
  const handlers = view.props
  assert.equal(source.props.draggable, false)
  source.props.onPointerDown(event)
  handlers.onPointerMove(destination)
  if (cancel) handlers.onPointerCancel(destination)
  const result = handlers.onPointerUp(destination)
  handlers.onLostPointerCapture(destination)
  source.props.onClick({ detail: 1 })
  return result
}

const withClass = (view, name) => nodes(view, n => n.props?.className?.split(' ').includes(name))

test('月历的跨周卡片、日期行、状态筛选均无拖动和拉伸，仍可点击编辑和筛选', async () => {
  const api = clientApi()
  const run = createTasks(memory().table())
  const task = await run('create_task', { title: '跨周', startDate: '2026-12-27', endDate: '2026-12-30',
    startTime: '14:00', endTime: '00:00', status: 'done' })
  let selected, edited
  const view = api.Calendar({ period: api.range(task.startDate, 'month'), tasks: [task], filter: 'all',
    edit(item) { edited = item }, setFilter(status) { selected = status } })
  const filters = api.StatusFilters(nodes(view, n => n.tag === api.StatusFilters)[0].props)
  const events = withClass(view, 'pt-event')
  assert.equal(events.length, 2)
  assert.equal(withClass(view, 'pt-resize').length, 0)
  assert.equal(nodes([view, filters], n => n.props?.draggable || Object.keys(n.props || {}).some(
    name => /^on(Drag|Drop|Pointer)/.test(name))).length, 0)
  assert.doesNotMatch(JSON.stringify(filters), /拖到/)
  events[1].props.onClick()
  assert.equal(edited, task)
  withClass(filters, 'pt-done')[0].props.onClick()
  assert.equal(selected, 'done')
})

test('备忘回车添加，兼容中文选词与换行，校验首行和正文并在保存成功后清空', async () => {
  const api = clientApi()
  const period = api.range('2026-12-31', 'list')
  const draft = { current: '' }
  let saved, finish
  const view = api.WeeklyList({ tasks: [], plans: [], period, memo: true, planDraft: draft,
    submit(action, args, success) { saved = { action, ...args }; finish = success } })
  assert.equal(nodes(withClass(view, 'pt-memos')[0], n => n.tag === 'button').length, 0)
  assert.equal(withClass(view, 'pt-log-date').length, 0)
  assert.doesNotMatch(JSON.stringify(view), /本周已完成/)
  const fields = withClass(view, 'pt-quick')[0].props
  const input = { dataset: {}, setCustomValidity(message) { this.error = message }, reportValidity() { return !this.error } }
  const enter = (value, options = {}) => {
    input.value = value
    fields.onInput({ currentTarget: input })
    let prevented = false
    fields.onKeyDown({ key: 'Enter', currentTarget: input, preventDefault() { prevented = true }, ...options })
    return prevented
  }
  assert.equal(enter('输入', { shiftKey: true }), false)
  assert.equal(enter('输入', { nativeEvent: { isComposing: true } }), false)
  assert.equal(enter('输入', { keyCode: 229 }), false)
  enter('中文', { repeat: true })
  enter('  ')
  enter('\n无标题')
  enter('长'.repeat(161))
  enter('测试\n' + '长'.repeat(4001))
  assert.equal(saved, undefined)
  const text = '  评审  \r\n问题一\r\n\r\n问题二'
  assert.equal(enter(text), true)
  assert.deepEqual(saved, { action: 'create_plan', title: '评审', note: '问题一\n\n问题二' })
  assert.equal(input.value, text)
  assert.equal(draft.current, text)
  finish({ id: 'quick-plan' })
  assert.equal(input.value, '')
  assert.equal(input.dataset.createdPlan, 'quick-plan')
  assert.equal(draft.current, '')
  enter('开会')
  assert.equal(input.dataset.createdPlan, undefined)
  assert.deepEqual(saved, { action: 'create_plan', title: '开会', note: '' })
})

test('旧条目使用单个多行文本框，任务和待规划可以往返转换且不重复', async () => {
  const api = clientApi()
  const run = createTasks(memory().table(), () => new Date(2026, 11, 29, 9).getTime())
  const period = api.range('2026-12-29', 'list')
  const list = () => run('list_tasks', { from: period.from, to: period.to }, 'list')
  const render = async (memo = false) => api.WeeklyList({ ...await list(), period, memo, submit: run })
  const task = await run('create_task', { title: '旧标题', note: '第一段\n第二段',
    startDate: '2026-12-28', endDate: '2026-12-29', startTime: '22:00', endTime: '03:30' })
  let args
  const editor = api.Editor({ item: task, submit(_, changes) { args = changes } })
  const field = nodes(editor, n => n.tag === 'textarea')[0]
  const text = '旧标题\n第一段\n第二段'
  assert.equal(field.props.defaultValue, text)
  nodes(editor, n => n.tag === 'form')[0].props.onSubmit({ preventDefault() {},
    currentTarget: { text, status: 'todo' } })
  assert.equal(args.title, task.title)
  assert.equal(args.note, task.note)
  const card = view => withClass(view, 'pt-list-card')[0]
  const unplan = view => moveListCard(view, card(view), memoTarget())
  const first = await render()
  const plan = await unplan(first)
  assert.equal(plan.kind, 'plan')
  assert.equal(plan.status, undefined)
  assert.equal(plan.startDate, undefined)
  assert.equal((await run('list_tasks', {})).count, 0)
  assert.equal(nodes(api.InlineEntry({ draft: { item: plan, buffer: { dates: {}, text } } }), n => n.tag === 'textarea')[0].props.defaultValue, text)
  await assert.rejects(unplan(first), /修改/)
  await assert.rejects(run('unplan_task', { id: plan.id, version: plan.version }), /类型/)
  const second = await render(true)
  assert.equal(unplan(second), undefined)
  const scheduled = await moveListCard(second, card(second), withClass(startDockDrag(true).render(), 'pt-mini-day')[0])
  assert.deepEqual(scheduled, { ...task, status: 'todo', startDate: period.from, endDate: period.from, startTime: '00:00', endTime: '23:59', version: 3 })
  const third = await render()
  for (const view of [first, second, third]) {
    assert.deepEqual(withClass(view, 'pt-entry-text').map(n => n.children[0]), [text])
  }
  await assert.rejects(run('unplan_task', { id: task.id }), /版本/)
  const restored = await unplan(third)
  assert.deepEqual(restored, { ...plan, version: 4 })
  assert.deepEqual((await list()).tasks, [])
  assert.deepEqual((await list()).plans, [restored])
})

test('备忘独立增删改，拖到迷你清单只转换一次，仅显示本周任务，移动待办保留状态', async () => {
  const api = clientApi()
  const db = memory()
  const run = createTasks(db.table())
  const period = api.range('2026-12-31', 'week')
  const list = () => run('list_tasks', { from: period.from, to: period.to }, 'list')
  const render = async (memo = false) => api.WeeklyList({ ...await list(), period, memo, submit: run })
  const plan = await run('create_plan', { title: '想法' })
  assert.equal(plan.kind, 'plan')
  assert.equal(plan.startDate, undefined)
  await assert.rejects(run('create_plan', { title: ' ' }))
  const form = api.InlineEntry({ draft: { item: plan, buffer: { dates: {}, text: plan.title } }, submit: run })
  assert.deepEqual(nodes(form, n => !!n.props?.name).map(n => n.props.name), ['text'])
  nodes(form, n => n.tag === 'textarea')[0].props.ref.current = { value: '整理\n附件',
    setCustomValidity() {}, reportValidity: () => true }
  const edited = await form.props.onSubmit({ preventDefault() {} })
  await assert.rejects(run('delete_task', { id: plan.id }))
  await assert.rejects(run('update_task', { id: plan.id, status: 'done' }))
  assert.equal((await run('list_tasks', {})).count, 0)
  assert.equal((await run('list_tasks', { status: 'open' })).count, 0)
  assert.deepEqual((await list()).plans, [edited])
  await run('create_task', { title: '上月任务', startDate: '2026-11-01' })
  const todo = await run('create_task', { title: '这周待办', startDate: '2026-12-30' })
  const view = await render()
  const memoView = await render(true)
  const cards = [...withClass(memoView, 'pt-list-card'), ...withClass(view, 'pt-list-card')]
  const days = withClass(view, 'pt-log-day')
  assert.equal(cards.length, 2)
  assert.equal(days.length, 7)
  assert.equal(withClass(view, 'pt-memos').length, 0)
  assert.doesNotMatch(JSON.stringify(view), /全部未完成|上月任务/)
  assert.equal(moveListCard(memoView, cards[0], memoTarget()), undefined)
  const mini = withClass(startDockDrag(true).render(), 'pt-mini-day')
  const scheduled = await moveListCard(memoView, cards[0], mini[4])
  assert.equal(scheduled.id, plan.id)
  assert.equal(scheduled.note, '附件')
  assert.equal(scheduled.kind, undefined)
  assert.deepEqual([scheduled.startDate, scheduled.endDate, scheduled.status],
    ['2027-01-01', '2027-01-01', 'todo'])
  await assert.rejects(moveListCard(memoView, cards[0], mini[3]), /修改/)
  assert.equal((await list()).plans.length, 0)
  const moved = await moveListCard(view, cards[1], days[0], 250)
  assert.deepEqual(moved, { ...todo, version: 2, startDate: period.from, endDate: period.from })
  assert.equal((await list()).tasks.length, 2)
  const current = await render()
  assert.equal(withClass(current, 'pt-todo').length, 2)
  assert.equal(withClass(current, 'pt-done').length, 0)
  const row = withClass(current, 'pt-log-item')[0]
  const restored = await moveListCard(current, withClass(row, 'pt-list-card')[0], memoTarget())
  assert.equal(restored.kind, 'plan')
  await assert.rejects(run('complete_on', { id: restored.id, version: 3, date: '2026-02-31' }))
  await assert.rejects(run('complete_on', { id: restored.id, date: period.from }))
})

test('拖动和刷新保留既有条目顺序，重新进入后按日期排序，非时间顺序的条目能共用一行', async () => {
  const api = clientApi()
  const run = createTasks(memory().table())
  const period = api.range('2026-12-28', 'week')
  const first = await run('create_task', { title: '先', startDate: period.from })
  const second = await run('create_task', { title: '后', startDate: '2026-12-29' })
  const order = new Map()
  const render = tasks => api.WeeklyList({ tasks, plans: [], period, submit: run })
  const view = render(api.keepOrder(order, [first, second]))
  const moved = await moveListCard(view, withClass(view, 'pt-list-card')[0], withClass(view, 'pt-log-day')[5], 50)
  const sorted = (await run('list_tasks', {})).tasks
  assert.deepEqual(sorted, [second, moved])
  for (let i = 0; i < 2; i++) {
    const stable = api.keepOrder(order, sorted)
    assert.deepEqual(stable, [moved, second])
    assert.deepEqual(withClass(render(stable), 'pt-log-item').map(n => n.props.style.gridRow), [2, 2])
    assert.equal(api.calendarWeeks(period, stable)[0].segments[1].lane, 0)
  }
  assert.deepEqual(api.keepOrder(new Map(), sorted), [second, moved])
  const extra = await run('create_task', { title: '新增', startDate: period.from })
  assert.deepEqual(api.keepOrder(order, [extra, second, moved]), [moved, second, extra])
})

test('会话工具栏注册快捷清单，调用宿主右侧标签页，窄面板定位今天且不嵌套助手', () => {
  const api = clientApi()
  let tab, opened
  const slots = {}
  const scope = {
    effect: run => run(),
    sidebarRightTabs: { register(definition) { tab = definition } },
    sidebarRight: { openTab(kind) { opened = kind } },
    slots: {
      inject(_, fn) { fn() },
      register(options, render) { slots[options.name] = { ...options, render } },
    },
  }
  api.plugin.apply({ ...scope, effect() {}, inject(names, fn) {
    assert.deepEqual([...names], ['sidebarRight', 'sidebarRightTabs'])
    fn(scope)
  } })
  const utility = slots['conversation.session.header.utilities']
  assert.ok(utility.order < -10)
  assert.equal(utility.render({ sessionId: 'session-personal-tasks-123' }), null)
  utility.render({ sessionId: 'ordinary-session' }).props.onClick()
  assert.equal(opened, tab.kind)
  assert.equal(tab.title(), '清单')
  assert.equal(tab.keepMounted, true)
  const body = slots['sidebar.right.pane.tab']
  assert.equal(body.key, tab.id)
  const board = body.render()
  assert.equal(board.tag, api.Board)
  assert.equal(board.props.side, true)
  const today = '2026-12-30'
  const key = '2026-12-28&to=2027-01-03&view=list'
  Object.assign(board.props.page, { date: today, snapshot: { key, today, tasks: [] } })
  const tree = api.renderBoard(board.props)
  assert.equal(withClass(tree, 'pt-assist-toggle').length, 0)
  assert.equal(withClass(tree, 'pt-tabs').length, 0)
  const list = nodes(tree, n => n.tag === api.WeeklyList)[0].props
  assert.equal(list.layout, 'agenda')
  assert.equal(list.focusDate, today)
  const agenda = api.WeeklyList(list)
  assert.equal(withClass(agenda, 'pt-agenda-day').length, 7)
  assert.equal(withClass(agenda, 'pt-add').length, 7)
  const el = { children: Array.from({ length: 7 }, (_, i) => ({ offsetTop: i * 100 })) }
  withClass(agenda, 'pt-log')[0].props.ref.current = el
  api.effects.at(-1)()
  assert.equal(el.scrollTop, 200)
  const three = api.WeeklyList({ ...list, layout: 'three' })
  assert.equal(withClass(three, 'pt-log')[0].props['data-layout'], 'three')
  assert.equal(withClass(three, 'pt-log-grid').length, 1)
})

function startDockDrag(memo, layout = 'week') {
  const api = clientApi()
  const item = { id: 'test1', version: 3, title: '整理文档', note: '' }
  const task = { ...item, startDate: '2026-12-31', endDate: '2027-01-01', startTime: '00:00', endTime: '23:59', status: 'done' }
  const writes = []
  const props = { plans: [{ ...item, kind: 'plan' }], tasks: [task], period: api.range('2026-12-31', 'list'),
    memo, layout, showWeek(day) { props.period = api.range(day, 'list'); props.tasks = [] },
    submit(action, args) { writes.push({ action, ...args }) } }
  const render = () => api.renderList(props)
  const tab = { closest: () => null }
  const page = { contains: () => true }
  let hit = tab
  const root = { closest: () => page, setPointerCapture() {},
    ownerDocument: { elementFromPoint: () => hit } }
  const grid = { getBoundingClientRect: () => ({ left: 0, width: 700 }) }
  const source = { setPointerCapture() {}, closest: s => s === '.pt-list' ? root :
    !memo && s === '.pt-log-grid' && layout !== 'agenda' ? grid : null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 210 }) }
  const event = { pointerId: 3, isPrimary: true, button: 0, clientY: 10, clientX: 45 }
  function start() {
    withClass(render(), 'pt-list-card')[0].props.onPointerDown({ ...event, currentTarget: source })
    assert.equal(withClass(render(), 'pt-drop-dock').length, 0)
    point()
  }
  function point(target) {
    hit = target ? dropHit(target) : tab
    render().props.onPointerMove({ ...event, clientX: 120 })
    api.paint()
  }
  start()
  return { render, point, start, writes, advance: api.advance,
    cancel() { render().props.onPointerCancel(event) },
    release() { render().props.onPointerUp(event) } }
}

test('备忘拖动显示迷你清单，悬停翻周，落到日期仅创建一次当日全天待办', () => {
  const drag = startDockDrag(true)
  const mini = () => withClass(drag.render(), 'pt-mini-day')
  assert.equal(mini().length, 7)
  assert.equal(withClass(drag.render(), 'pt-note').length, 1)
  assert.equal(withClass(drag.render(), 'pt-log-grid').length, 0)
  assert.equal(withClass(drag.render(), 'pt-drop-zone').length, 1)
  assert.equal(withClass(mini()[3], 'pt-done').length, 1)
  drag.point(withClass(drag.render(), 'pt-week-transfer')[1])
  drag.advance(999)
  assert.equal(mini()[0].props['aria-label'], '2026-12-28')
  drag.advance(1)
  assert.equal(mini()[0].props['aria-label'], '2027-01-04')
  assert.equal(drag.writes.length, 0)
  drag.point(mini()[4])
  assert.equal(mini()[4].props['data-drop'], true)
  assert.equal(withClass(withClass(drag.render(), 'pt-drag-ghost')[0], 'pt-todo').length, 1)
  drag.release()
  drag.release()
  assert.deepEqual(drag.writes, [{ action: 'schedule_plan', id: 'test1', version: 3,
    startDate: '2027-01-08', endDate: '2027-01-08', startTime: '00:00', endTime: '23:59', status: 'todo' }])
  assert.equal(withClass(drag.render(), 'pt-drop-dock').length, 0)
  assert.equal(withClass(drag.render(), 'pt-note').length, 1)
})

test('普通清单及会话快捷清单拖动均显示底部备忘、回收站，取消后不写入', () => {
  for (const layout of ['week', 'three', 'agenda']) {
    const drag = startDockDrag(false, layout)
    const zones = () => withClass(drag.render(), 'pt-drop-zone')
    assert.deepEqual(zones().map(n => n.props['data-drop-action']), ['plans', 'trash'])
    drag.point(zones()[0])
    assert.equal(zones()[0].props['data-drop'], true)
    drag.release()
    assert.deepEqual(drag.writes, [{ action: 'unplan_task', id: 'test1', version: 3 }])
    const cancel = startDockDrag(false, layout)
    cancel.point(withClass(cancel.render(), 'pt-drop-zone')[1])
    cancel.cancel()
    cancel.release()
    assert.equal(cancel.writes.length, 0)
    assert.equal(withClass(cancel.render(), 'pt-drop-dock').length, 0)
  }
})

test('拖动预览和投放区共享顶层，悬停切换目标、离开恢复，松手立即提交并在动画后清理', () => {
  for (const memo of [true, false]) {
    const drag = startDockDrag(memo)
    const layer = () => withClass(drag.render(), 'pt-drag-layer')[0]
    const dock = () => withClass(layer(), 'pt-drop-dock')[0]
    const zones = () => withClass(dock(), 'pt-drop-zone')
    assert.equal(layer().props.popover, 'manual')
    assert.equal(dock().props.popover, undefined)
    assert.equal(withClass(layer(), 'pt-drag-ghost').length, 1)
    assert.equal(withClass(dock(), 'pt-drop-chip')[0].children[0].children[0], '整理文档')
    if (!memo) {
      drag.point(zones()[0])
      assert.equal(layer().props['data-action'], 'plans')
    }
    drag.point(zones().at(-1))
    assert.equal(layer().props['data-action'], 'trash')
    assert.equal(dock().props['data-action'], 'trash')
    drag.point()
    assert.equal(layer().props['data-action'], undefined)
    assert.equal(drag.writes.length, 0)
    drag.point(zones().at(-1))
    drag.release()
    assert.equal(layer().props['data-landing'], true)
    assert.equal(drag.writes.length, 1)
    drag.advance(100)
    assert.equal(dock().props['data-action'], 'trash')
    drag.advance(110)
    assert.equal(dock(), undefined)
    assert.equal(drag.writes.length, 1)
  }
})

test('投放动画未结束时开始下一次拖动，旧定时器不会清除新的投放目标', () => {
  const drag = startDockDrag(false)
  const zones = () => withClass(drag.render(), 'pt-drop-zone')
  drag.point(zones()[0])
  drag.release()
  assert.equal(drag.writes[0].action, 'unplan_task')
  drag.advance(50)
  drag.start()
  drag.point(zones().at(-1))
  drag.advance(300)
  assert.equal(zones().at(-1).props['data-drop'], true)
  drag.cancel()
  assert.equal(zones().length, 0)
  assert.equal(drag.writes.length, 1)
})

test('会话快捷清单的投放区以面板为准居中，缩放后重新定位，拖动结束关闭', () => {
  const api = clientApi()
  const task = { id: 't', title: '任务', status: 'todo', startDate: '2026-12-30', endDate: '2026-12-30',
    startTime: '00:00', endTime: '23:59' }
  const props = { period: api.range(task.startDate, 'list'), tasks: [task], plans: [], layout: 'agenda' }
  const view = api.renderList(props)
  api.effects.length = 0
  const root = { setPointerCapture() {}, ownerDocument: { elementFromPoint: () => null } }
  const source = { closest: s => s === '.pt-list' ? root : null, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 900, top: 250, width: 320 }) }
  const event = { pointerId: 1, isPrimary: true, button: 0, clientX: 950, clientY: 260 }
  withClass(view, 'pt-list-card')[0].props.onPointerDown({ ...event, currentTarget: source })
  view.props.onPointerMove({ ...event, clientY: 300 })
  api.paint()
  let open = false, resize, disconnected = false
  const box = { left: 900, bottom: 760, width: 340, height: 700 }
  const pane = { getBoundingClientRect: () => box }
  const win = { innerHeight: 800, addEventListener() {}, removeEventListener() {},
    ResizeObserver: class {
      constructor(fn) { resize = fn }
      observe(el) { assert.equal(el, pane) }
      disconnect() { disconnected = true }
    } }
  const dock = { style: {} }
  const el = { querySelector: () => dock, closest: () => pane, ownerDocument: { defaultView: win },
    showPopover() { open = true }, matches: () => open, hidePopover() { open = false } }
  const drag = api.renderList(props)
  withClass(drag, 'pt-drag-layer')[0].props.ref.current = el
  const cleanups = api.effects.map(start => start())
  assert.equal(open, true)
  assert.deepEqual(dock.style, { left: '1070px', maxWidth: '316px', bottom: '96px' })
  Object.assign(box, { left: 670, width: 570, bottom: 800, height: 800 })
  resize()
  assert.deepEqual(dock.style, { left: '955px', maxWidth: '546px', bottom: '64px' })
  box.height = 320
  resize()
  assert.equal(dock.style.bottom, '32px')
  drag.props.onPointerCancel(event)
  cleanups.forEach(stop => stop?.())
  assert.equal(open, false)
  assert.equal(disconnected, true)
})

test('清单和备忘均不支持拖动切换标签，只有投进回收站才删除原条目', async () => {
  for (const memo of [true, false]) {
    const api = clientApi(undefined, memo ? 'memo' : 'list')
    const tabs = withClass(api.renderBoard(), 'pt-tabs')[0]
    assert.doesNotMatch(JSON.stringify(tabs), /data-to-memo|data-show-list|data-drop-action/)
    const outside = startDockDrag(memo)
    outside.advance(2000)
    outside.release()
    assert.equal(outside.writes.length, 0)
    const drag = startDockDrag(memo)
    const trash = withClass(drag.render(), 'pt-drop-zone').at(-1)
    drag.point(trash)
    assert.equal(drag.writes.length, 0)
    drag.release()
    assert.deepEqual(drag.writes, [{ action: memo ? 'delete_plan' : 'delete_task', id: 'test1', version: 3 }])
    const run = createTasks(memory().table())
    const item = await run(memo ? 'create_plan' : 'create_task', { title: '待删除', note: '内容' })
    const view = api.WeeklyList({ memo, plans: memo ? [item] : [], tasks: memo ? [] : [item],
      period: api.range(item.startDate || '2026-12-31', 'list'), submit: run })
    const deleted = await moveListCard(view, withClass(view, 'pt-list-card')[0], trash)
    assert.equal(deleted.deleted, item.id)
    const { undo } = await run('list_tasks', {}, 'list')
    assert.deepEqual(await run('undo', { token: undo.token }), { ...item, version: item.version + 1 })
  }
})

test('跨天卡片和半天卡片下方的添加按钮各自避开占用行，全天省略时刻，勾选保留排期', () => {
  const api = clientApi()
  const period = api.range('2026-12-31', 'list')
  const task = { id: 'two', title: '两天', note: '', status: 'todo', version: 4, startTime: '00:00',
    endTime: '23:59', startDate: period.from, endDate: '2026-12-29' }
  const tasks = [task, { ...task, id: 'half', status: 'done', endDate: period.from, endTime: '12:00' }]
  let write, edited
  const view = api.WeeklyList({ period, tasks, plans: [], submit(action, args) { write = { action, ...args } },
    edit(item) { edited = item } })
  assert.deepEqual(withClass(view, 'pt-add-row').map(row => row.props.style.gridRow), [4,3,2,2,2,2,2])
  const buttons = withClass(view, 'pt-circle').filter(n => n.tag === 'button')
  assert.equal(buttons.length, 2)
  assert.deepEqual(buttons.map(n => n.props['aria-pressed']), [false, true])
  buttons[1].props.onClick()
  assert.deepEqual(write, { action: 'update_task', id: 'half', version: 4, status: 'todo' })
  buttons[0].props.onClick()
  assert.deepEqual(write, { action: 'update_task', id: 'two', version: 4, status: 'done' })
  const [full, half] = withClass(view, 'pt-list-card')
  assert.equal(nodes(full, n => n.tag === 'small').length, 0)
  assert.equal(nodes(half, n => n.tag === 'small')[0].children[0], '上午')
  full.props.onClick({ detail: 1 })
  assert.equal(edited, task)
})

test('备忘排期保留原卡片，跨年快捷日期及自定义时间在保存后才写入', async () => {
  const api = clientApi()
  const run = createTasks(memory().table())
  const plan = await run('create_plan', { title: '评审', note: '校对' })
  const day = '2026-12-31'
  const view = api.WeeklyList({ memo: true, period: api.range(day, 'list'), today: day, tasks: [], plans: [plan], submit: run })
  const tools = nodes(view, n => n.tag === api.MemoDateButton)[0].props
  const button = () => api.renderDateButton(tools)
  nodes(button(), n => n.props?.title === '安排日期')[0].props.onClick({ currentTarget: {} })
  const props = nodes(button(), n => n.tag === api.MemoSchedule)[0].props
  assert.equal(withClass(view, 'pt-list-card').length, 1)
  assert.equal(nodes(view, n => n.tag === api.InlineEntry).length, 0)
  const picker = clientApi()
  const render = () => picker.renderSchedule(props)
  const click = label => nodes(render(), n => n.tag === 'button' && n.children.includes(label))[0].props.onClick()
  const grid = () => nodes(render(), n => n.tag === picker.DateGrid)[0].props
  assert.equal(grid().start, day)
  assert.equal(nodes(render(), n => n.tag === picker.TimeGrid).length, 0)
  click('明天')
  assert.equal(grid().start, '2027-01-01')
  click('下周一')
  assert.equal(grid().start, '2027-01-04')
  click('设置时间')
  const clock = () => nodes(render(), n => n.tag === picker.TimeGrid)[0].props
  clock().choose('15:30', '00:00', true)
  assert.equal(grid().end, '2027-01-04')
  click('恢复全天')
  click('设置时间')
  assert.equal(clock().endTime, '23:59')
  grid().choose('2027-01-04', '2027-01-05')
  clock().choose('09:30', '14:15', false)
  assert.deepEqual((await run('list_plans', {})).plans, [plan])
  const task = await render().props.onSubmit({ preventDefault() {} })
  assert.equal(task.id, plan.id)
  assert.equal(task.note, plan.note)
  assert.deepEqual([task.startDate, task.endDate, task.startTime, task.endTime, task.status],
    ['2027-01-04', '2027-01-05', '09:30', '14:15', 'todo'])
  assert.equal((await run('list_plans', {})).count, 0)
})

test('备忘排期面板避开窗口边缘，点击外部取消并清理监听', () => {
  const api = clientApi()
  const listeners = {}
  const bus = {
    addEventListener(type, fn) { listeners[type] = fn },
    removeEventListener(type, fn) { if (listeners[type] === fn) delete listeners[type] },
  }
  const win = { ...bus, innerWidth: 1024, innerHeight: 700, ResizeObserver: class {
    observe() {}
    disconnect() {}
  } }
  const root = { getBoundingClientRect: () => ({ left: 200, right: 960 }) }
  const anchor = { ownerDocument: { ...bus, defaultView: win }, closest: () => root,
    contains: node => node === anchor, getBoundingClientRect: () => ({ right: 246, top: 610, bottom: 636 }) }
  const el = { style: {}, focus() {}, showPopover() { this.open = true }, hidePopover() { this.open = false },
    contains: node => node === el, getBoundingClientRect: () => ({ width: 340, height: 420 }) }
  let closed = false
  const form = api.renderSchedule({ anchor, item: { version: 1, title: '周报' }, today: '2026-12-31',
    close() { closed = true } })
  form.props.ref.current = el
  const cleanup = api.effects.map(start => start())
  assert.equal(el.open, true)
  assert.equal(el.style.left, '208px')
  assert.equal(el.style.top, '184px')
  anchor.getBoundingClientRect = () => ({ right: 958, top: 50, bottom: 76 })
  listeners.scroll()
  assert.equal(el.style.left, '612px')
  assert.equal(el.style.top, '82px')
  listeners.pointerdown({ target: el })
  listeners.focusin({ target: anchor })
  assert.equal(closed, false)
  listeners.pointerdown({ target: {} })
  assert.equal(closed, true)
  cleanup.forEach(stop => stop())
  assert.equal(el.open, false)
  assert.deepEqual(listeners, {})
})

test('备忘排期取消不写入，保存后留在备忘，点击查看才切到所选周', async () => {
  const day = '2026-12-31'
  const next = '2027-01-04'
  const item = { id: 'memo', kind: 'plan', version: 1, title: '年会', note: '' }
  const data = { key: '2026-12-28&to=2027-01-03&view=list', today: day, plans: [item], tasks: [] }
  const writes = []
  const api = clientApi(async (_, options) => {
    if (!options.body) return Response.json({ ...data, taskApi: 12, plans: [] })
    const { action, args } = JSON.parse(options.body)
    writes.push(action)
    return Response.json(args)
  }, 'memo', day, data)
  const list = () => nodes(api.renderBoard(), n => n.tag === api.WeeklyList)[0].props
  let closed = 0
  const props = { item, today: day, submit: list().submit, anchor: { focus() {} }, close() { closed++ } }
  const picker = clientApi()
  const render = () => picker.renderSchedule(props)
  render().props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  assert.equal(closed, 1)
  assert.equal(writes.length, 0)
  nodes(render(), n => n.tag === picker.DateGrid)[0].props.choose(next, next)
  await render().props.onSubmit({ preventDefault() {} })
  assert.deepEqual(writes, ['schedule_plan'])
  assert.equal(list().memo, true)
  assert.equal(list().plans.length, 0)
  nodes(api.renderBoard(), n => n.tag === 'button' && n.children.includes('查看清单'))[0].props.onClick()
  assert.equal(list().memo, false)
  assert.equal(list().period.from, next)
})

test('原地编辑已完成任务只有保存按钮，保存不改变状态和时刻', async () => {
  const api = clientApi()
  const run = createTasks(memory().table())
  const item = await run('create_task', { title: '初稿', status: 'done', startDate: '2026-12-30',
    startTime: '13:05', endTime: '14:25' })
  const draft = { item, buffer: { dates: { startDate: item.startDate, endDate: item.endDate,
    startTime: item.startTime, endTime: item.endTime }, text: item.title } }
  const form = api.InlineEntry({ draft, submit: run })
  assert.deepEqual(nodes(form, n => n.props?.type === 'submit').map(n => n.children[0]), ['保存'])
  nodes(form, n => n.tag === 'textarea')[0].props.ref.current = {
    value: '终稿', setCustomValidity() {}, reportValidity: () => true }
  const updated = await form.props.onSubmit({ preventDefault() {} })
  assert.deepEqual(updated, { ...item, version: item.version + 1, title: '终稿' })
})

test('主页面和侧栏共用写入通知，每个视图只刷新一次，关闭后移除监听', async () => {
  const reads = []
  const today = '2026-12-30'
  const api = clientApi(async (url, options) => {
    if (options.body) return Response.json({ id: 'one', startDate: today, endDate: today })
    reads.push(url)
    return Response.json({ taskApi: 12, today, tasks: [], plans: [] })
  })
  function mount(date, side) {
    const { from, to } = api.range(date, 'list')
    const key = from + '&to=' + to + '&view=list'
    const page = { date, snapshot: { today, key, tasks: [], plans: [] } }
    const view = api.renderBoard({ page, side })
    const cleanup = api.effects.splice(0).map(run => run())
    return { list: nodes(view, n => n.tag === api.WeeklyList)[0].props,
      close() { cleanup.forEach(stop => stop?.()) } }
  }
  const main = mount(today, false)
  const side = mount('2027-01-04', true)
  assert.equal(reads.length, 0)
  await main.list.submit('update_task', { id: 'one', status: 'done' })
  assert.equal(reads.length, 2)
  assert.ok(reads.some(url => url.includes('from=2027-01-04')))
  assert.ok(reads.some(url => url.includes('from=2026-12-28')))
  side.close()
  await main.list.submit('update_task', { id: 'one', status: 'todo' })
  assert.equal(reads.length, 3)
  main.close()
})

test('清单输入草稿切换备忘后恢复，Esc 取消不写入', () => {
  const today = '2026-12-30'
  const key = '2026-12-28&to=2027-01-03&view=list'
  const api = clientApi(undefined, 'list', today, { key, today, tasks: [], plans: [] })
  const list = () => nodes(api.renderBoard(), n => n.tag === api.WeeklyList)[0].props
  const tab = mode => nodes(api.renderBoard(), n => n.props?.key === mode)[0].props.onClick()
  const entry = () => api.InlineEntry(nodes(api.WeeklyList(list()), n => n.tag === api.InlineEntry)[0].props)
  list().add('todo', today, today, { startTime: '00:00', endTime: '12:00' })
  const input = { value: '尚未提交', dataset: {}, setCustomValidity() {} }
  nodes(entry(), n => n.tag === 'textarea')[0].props.onInput({ currentTarget: input })
  tab('memo')
  assert.equal(list().memo, true)
  assert.equal(list().draft, undefined)
  tab('list')
  assert.equal(list().draft.buffer.dates.endTime, '12:00')
  assert.equal(nodes(entry(), n => n.tag === 'textarea')[0].props.defaultValue, input.value)
  entry().props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  assert.equal(list().draft, null)
})

function weekHover() {
  const api = clientApi()
  const item = { id: 'task', version: 1, title: '跨年', note: '', status: 'todo',
    startDate: '2026-12-29', startTime: '12:00', endDate: '2026-12-31', endTime: '09:30' }
  const jumps = [], writes = []
  const props = { tasks: [item], plans: [], period: api.range(item.startDate, 'list'),
    showWeek(day) { jumps.push(day); props.period = api.range(day, 'list'); props.tasks = [] },
    submit(action, args, done) { writes.push({ action, ...args }); done?.() } }
  const render = () => api.renderList(props)
  const view = render()
  const grid = { getBoundingClientRect: () => ({ left: 0, width: 700 }) }
  let captured = false
  const root = {
    contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }),
    setPointerCapture(id) { assert.equal(id, 9); captured = true },
    ownerDocument: { elementFromPoint: x => ({ closest(selector) {
      if (selector === '.pt-log-grid' && x >= 0) return grid
      if (selector === '.pt-week-transfer' && x < 0) return { dataset: { week: x === -1 ? '-1' : '1' } }
      return null
    } }) },
  }
  const source = {
    closest: selector => selector === '.pt-list' ? root : grid,
    setPointerCapture() {}, getBoundingClientRect: () => ({ left: 156, top: 10, width: 188 }),
  }
  const event = x => ({ pointerId: 9, isPrimary: true, button: 0, clientX: x, clientY: 20, currentTarget: root, target: root })
  // Grab the middle day (Wednesday) rather than the start of this task.
  withClass(view, 'pt-list-card')[0].props.onPointerDown({ ...event(250), currentTarget: source })
  return {
    jumps, writes, render, advance: api.advance,
    move(x) {
      const list = render().props
      list.onPointerMove(event(x))
      assert.ok(captured)
      list.onLostPointerCapture({ ...event(x), target: source })
      api.paint()
    },
    release(x) { render().props.onPointerUp(event(x)) },
    cancel() { render().props.onPointerCancel(event(0)) },
  }
}

test('悬停满一秒才切周，原卡片消失后继续拖动，最终只提交一次', () => {
  const drag = weekHover()
  drag.move(-2)
  drag.advance(999)
  assert.deepEqual(drag.jumps, [])
  drag.move(-2)
  drag.advance(1)
  assert.deepEqual(drag.jumps, ['2027-01-04'])
  const next = drag.render()
  assert.equal(withClass(next, 'pt-log-item').length, 0)
  assert.equal(next.props['data-dragging'], true)
  assert.equal(withClass(next, 'pt-log-day')[0].props['aria-label'], '2027-01-04')
  drag.move(-2)
  drag.advance(4000)
  assert.equal(drag.jumps.length, 1)
  drag.move(450)
  const highlighted = withClass(drag.render(), 'pt-log-day').filter(n => n.props['data-drop'])
  assert.deepEqual(highlighted.map(n => n.props['aria-label']), ['2027-01-07', '2027-01-08', '2027-01-09'])
  assert.equal(drag.writes.length, 0)
  drag.release(450)
  assert.equal(drag.render().props['data-dragging'], false)
  assert.deepEqual(drag.writes, [{ action: 'update_task', id: 'task', version: 1,
    startDate: '2027-01-07', endDate: '2027-01-09', startTime: '12:00', endTime: '09:30' }])
})

test('切到上周后在原按钮松手不会多移一周，离开再悬停可以继续翻周', () => {
  const drag = weekHover()
  drag.move(-1)
  drag.advance(1000)
  drag.release(-1)
  assert.deepEqual(drag.jumps, ['2026-12-21'])
  assert.equal(drag.writes[0].startDate, '2026-12-22')
  const more = weekHover()
  more.move(-2)
  more.advance(1000)
  more.move(250)
  more.move(-2)
  more.advance(1000)
  more.release(250)
  assert.deepEqual(more.jumps, ['2027-01-04', '2027-01-11'])
  assert.equal(more.writes.length, 1)
  assert.equal(more.writes[0].startDate, '2027-01-12')
})

test('提前移开或取消拖动会清除切周计时，提前松手保留直接移周', () => {
  const drag = weekHover()
  drag.move(-1)
  drag.advance(900)
  drag.move(220)
  drag.advance(2000)
  drag.move(-2)
  drag.advance(750)
  drag.cancel()
  drag.advance(2200)
  assert.deepEqual(drag.jumps, [])
  assert.deepEqual(drag.writes, [])
  const quick = weekHover()
  quick.move(-2)
  quick.advance(500)
  quick.release(-2)
  quick.advance(3000)
  assert.deepEqual(quick.jumps, ['2027-01-04'])
  assert.equal(quick.writes.length, 1)
  assert.equal(quick.writes[0].startDate, '2027-01-05')
})

test('切周加载期间保留清单组件和待规划内容，清空上一周的排期', () => {
  const api = clientApi(undefined, 'list', '2026-12-30', {
    key: '2026-12-28&to=2027-01-03&view=list', tasks: [{ title: '上周任务' }], plans: [{ title: '待规划' }],
  })
  const list = () => nodes(api.renderBoard(), n => n.tag === api.WeeklyList)[0].props
  list().showWeek('2027-01-04')
  const loading = list()
  assert.equal(loading.period.from, '2027-01-04')
  assert.equal(loading.plans.length, 1)
  assert.equal(loading.tasks.length, 0)
})

test('清单向前后周移动保留状态、时间和时长，跨年落点正确', async () => {
  const api = clientApi()
  const run = createTasks(memory().table())
  const period = api.range('2026-12-30', 'list')
  const render = item => api.WeeklyList({ tasks: [item], plans: [], period, submit: run })
  for (const status of ['todo', 'done']) {
    const task = await run('create_task', { status, title: '跨夜', startDate: '2026-12-30', endDate: '2026-12-31',
      startTime: '23:18', endTime: '02:07' })
    const view = render(task)
    const moved = await moveListCard(view, withClass(view, 'pt-list-card')[0], toolbarTarget('data-week', 1), 250)
    assert.deepEqual(moved, { ...task, version: 2, startDate: '2027-01-06', endDate: '2027-01-07' })
    const next = api.WeeklyList({ tasks: [moved], plans: [], period: api.range(moved.startDate, 'list'), submit: run })
    const back = await moveListCard(next, withClass(next, 'pt-list-card')[0], toolbarTarget('data-week'), 250)
    assert.deepEqual(back, { ...task, version: 3 })
  }
})

test('旧任务忽略导入日、额外标记及旧版本号，按日期范围显示，完成查询取末日', async () => {
  const api = clientApi()
  const rows = new Map()
  const run = createTasks(rows)
  for (const version of [1, 2, 3, 21]) {
    const id = String(version)
    rows.set(id, { id, version, title: '请假', note: '历史导入', startDate: '2026-05-06', endDate: '2026-05-09',
      startTime: '', endTime: '', completedOn: '2026-12-29', explicitCompletion: true, status: 'done',
      createdAt: new Date(2026, 11, 29).getTime() })
  }
  const legacy = spec.tables.tasks.valueSchema.parse(rows.get('3'))
  assert.equal('completedOn' in legacy, false)
  assert.equal('explicitCompletion' in legacy, false)
  const store = memory().table()
  await store.put('3', rows.get('3'))
  const save = createTasks(store)
  await save('update_task', { id: '3', title: '修改' })
  assert.deepEqual(Object.keys(store.get('3')).sort(),
    ['endDate', 'endTime', 'id', 'note', 'startDate', 'startTime', 'status', 'title', 'version'])
  const plan = await save('unplan_task', { id: '3', version: 4 })
  assert.deepEqual(Object.keys(store.get('3')).sort(), ['id', 'kind', 'note', 'title', 'version'])
  await save('delete_plan', { id: '3', version: plan.version })
  const list = (from, to) => run('list_tasks', { from, to }, 'list')
  assert.equal((await list('2026-12-28', '2027-01-03')).count, 0)
  const may = await list('2026-05-04', '2026-05-10')
  assert.equal(may.count, 4)
  const view = api.WeeklyList({ ...may, period: api.range('2026-05-06', 'list') })
  assert.deepEqual(withClass(view, 'pt-log-item').map(n => n.props.style.gridColumn), Array(4).fill('5 / 13'))
  assert.equal((await run('list_tasks', { dateBy: 'completed', to: '2026-05-08' })).count, 0)
  assert.equal((await run('list_tasks', { dateBy: 'completed', from: '2026-05-09', to: '2026-05-09' })).count, 4)
  await assert.rejects(run('update_task', { id: '3', completedOn: '2026-12-29' }), /不支持/)
})

test('清单已有任务从周一移动到周二，拖到待规划，取消和原位释放不写入', async () => {
  const api = clientApi()
  const run = createTasks(memory().table())
  const period = api.range('2026-12-28', 'list')
  const task = await run('create_task', { title: '123123123', status: 'done', startDate: period.from })
  const render = t => api.WeeklyList({ tasks: [t], plans: [], period, submit: run,
    edit() { assert.fail('拖动后不应打开编辑框') } })
  const view = render(task)
  const card = withClass(view, 'pt-list-card')[0]
  const [monday, tuesday] = withClass(view, 'pt-log-day')
  assert.equal(moveListCard(view, card, tuesday, 50, true), undefined)
  assert.equal(moveListCard(view, card, monday, 50), undefined)
  const moved = await moveListCard(view, card, tuesday, 50)
  assert.deepEqual(moved, { ...task, startDate: '2026-12-29', endDate: '2026-12-29', version: 2 })
  const next = render(moved)
  const plan = await moveListCard(next, withClass(next, 'pt-list-card')[0], memoTarget(), 150)
  assert.deepEqual(plan, { id: task.id, version: 3, kind: 'plan', title: task.title, note: '' })
})

function resizeListEdge(view, side, boundary, cancel = false) {
  const edge = withClass(view, 'pt-resize-' + side)[0].props
  assert.match(edge.title, /半天/)
  const grid = { getBoundingClientRect: () => ({ left: 20, width: 700 }) }
  const columns = withClass(view, 'pt-log-item')[0].props.style.gridColumn.split(' / ').map(Number)
  const origin = columns[side === 'start' ? 0 : 1] - 1
  const e = { currentTarget: { closest: () => grid, setPointerCapture() {} }, clientX: 20 + origin * 50,
    pointerId: 3, isPrimary: true, button: 0, preventDefault() {} }
  edge.onPointerDown(e)
  const destination = { ...e, clientX: 20 + boundary * 50 }
  edge.onPointerMove(destination)
  if (cancel) edge.onPointerCancel(destination)
  return edge.onPointerUp(destination)
}

test('清单边缘按半天伸缩，支持同日并排、跨年和精确时刻，不能越过另一端', async () => {
  const api = clientApi()
  const run = createTasks(memory().table())
  const period = api.range('2026-12-31', 'list')
  const render = (...tasks) => api.WeeklyList({ tasks, plans: [], period, submit: run })
  const task = await run('create_task', { title: '全天', startDate: '2026-12-31', status: 'done' })
  const morning = await resizeListEdge(render(task), 'end', 7)
  assert.deepEqual(morning, { ...task, version: 2, endTime: '12:00' })
  assert.equal(resizeListEdge(render(morning), 'start', 12), undefined)
  const extended = await resizeListEdge(render(morning), 'end', 9)
  assert.deepEqual(extended, { ...morning, version: 3, endDate: '2027-01-01' })
  const afternoon = await resizeListEdge(render(extended), 'start', 7)
  assert.deepEqual(afternoon, { ...extended, version: 4, startTime: '12:00' })
  const short = await resizeListEdge(render(afternoon), 'end', 0)
  assert.deepEqual(short, { ...afternoon, version: 5, endTime: '00:00' })
  const bars = withClass(render({ ...morning, id: 'morning' }, short), 'pt-log-item')
  assert.deepEqual(bars.map(n => n.props.style.gridColumn), ['7 / 8', '8 / 9'])
  assert.deepEqual(bars.map(n => n.props.style.gridRow), [2, 2])
  assert.deepEqual(nodes(bars, n => n.tag === 'small').map(n => n.children[0]), ['上午', '下午'])
  const precise = await run('create_task', { title: '分钟', startDate: period.from, startTime: '09:27', endTime: '17:45' })
  assert.equal(resizeListEdge(render(precise), 'start', 0.04), undefined)
  assert.equal(resizeListEdge(render(precise), 'end', 1.4), undefined)
  const pm = await resizeListEdge(render(precise), 'start', 1)
  assert.deepEqual(pm, { ...precise, version: 2, startTime: '12:00' })
  const sunday = await resizeListEdge(render(pm), 'end', 15)
  assert.deepEqual(sunday, { ...pm, version: 3, endDate: '2027-01-04', endTime: '00:00' })
  assert.equal(withClass(render(sunday), 'pt-log-item')[0].props.style.gridColumn, '2 / 15')
})

test('清单跨周分段，拖动卡片平移整段，拉动左右边缘伸缩且支持取消', async () => {
  const api = clientApi()
  const run = createTasks(memory().table())
  const period = api.range('2026-12-29', 'list')
  const week = t => api.WeeklyList({ tasks: [t], plans: [], period, submit: run })
  const resize = (t, side, boundary, cancel) => resizeListEdge(week(t), side, boundary, cancel)
  const t = await run('create_task', { title: '单日', startDate: period.from, status: 'done' })
  assert.equal(resize(t, 'end', 4, true), undefined)
  const two = await resize(t, 'end', 4)
  assert.deepEqual(two, { ...t, version: 2, endDate: '2026-12-29' })
  assert.equal(withClass(week(two), 'pt-log-item')[0].props.style.gridColumn, '1 / 5')
  await assert.rejects(resize(t, 'end', 6), /修改/)
  const view = week(two)
  const moved = await moveListCard(view, withClass(view, 'pt-list-card')[0], withClass(view, 'pt-log-day')[4], 150)
  assert.deepEqual([moved.startDate, moved.endDate], ['2026-12-31', '2027-01-01'])
  const wider = await resize(moved, 'start', 2)
  assert.equal(wider.startDate, '2026-12-29')
  const shorter = await resize(wider, 'end', 0)
  assert.equal(shorter.endDate, shorter.startDate)
  const midnight = await run('create_task', { title: '跨周', startDate: '2026-12-27', endDate: '2026-12-30',
    startTime: '21:15', endTime: '00:00', status: 'done' })
  assert.equal(withClass(week(midnight), 'pt-resize-start').length, 0)
  assert.equal(withClass(week(midnight), 'pt-log-item')[0].props.style.gridColumn, '1 / 5')
  const next = await resize(midnight, 'end', 8)
  assert.deepEqual(next, { ...midnight, endDate: '2027-01-01', version: 2 })
  assert.equal((await run('list_tasks', { id: next.id, dateBy: 'completed', from: '2027-01-01' })).count, 0)
  assert.equal((await run('list_tasks', { id: next.id, dateBy: 'completed', from: '2026-12-31' })).count, 1)
})

test('清单预览逐帧跟随指针，同一列内连续移动，松手按最终位置保存并取消待绘制帧', () => {
  const api = clientApi()
  const period = api.range('2026-12-29', 'list')
  const item = { id: 't', title: '示例', note: '', version: 1, status: 'done',
    startDate: period.from, endDate: period.from, startTime: '00:00', endTime: '23:59' }
  let saved, clicked = 0
  const view = api.WeeklyList({ period, plans: [], tasks: [item], edit() { clicked++ },
    submit(action, change) { saved = { action, ...change } } })
  const ghost = withClass(view, 'pt-drag-ghost')[0].props
  assert.equal(ghost['aria-hidden'], true)
  const style = {}
  ghost.ref.current = { style }
  const grid = { getBoundingClientRect: () => ({ left: 200, width: 700 }) }
  const root = { setPointerCapture() {}, contains: () => true, ownerDocument: { elementFromPoint: () => ({ closest: () => grid }) },
    getBoundingClientRect: () => ({ left: 10, top: 20 }) }
  const currentTarget = { closest: selector => selector === '.pt-list' ? root : grid, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 210, top: 80, width: 80 }) }
  const card = { ...withClass(view, 'pt-list-card')[0].props, ...view.props }
  const e = { pointerId: 7, isPrimary: true, button: 0, currentTarget, clientX: 250, clientY: 100 }
  card.onPointerDown(e)
  card.onPointerMove({ ...e, clientX: 252 })
  card.onPointerUp(e)
  card.onClick({ detail: 1 })
  assert.equal(clicked, 1)
  assert.deepEqual(style, {})
  assert.equal(api.paint(), 0)
  card.onPointerDown(e)
  card.onPointerMove({ ...e, clientX: 320 })
  card.onPointerMove({ ...e, clientX: 350 })
  assert.equal(api.paint(), 1)
  assert.equal(style.transform, 'translate3d(310px,80px,0)')
  assert.equal(style.width, '80px')
  card.onPointerMove({ ...e, clientX: 355, clientY: 110 })
  assert.equal(api.paint(), 1)
  assert.equal(style.transform, 'translate3d(315px,90px,0)')
  card.onPointerMove({ ...e, clientX: 399 })
  api.paint()
  assert.equal(style.transform, 'translate3d(359px,80px,0)')
  card.onPointerMove({ ...e, clientX: 401 })
  api.paint()
  assert.equal(style.transform, 'translate3d(361px,80px,0)')
  assert.equal(saved, undefined)
  card.onPointerMove({ ...e, clientX: 365 })
  card.onPointerUp({ ...e, clientX: 355, clientY: 110 })
  assert.equal(api.paint(), 0)
  card.onClick({ detail: 1 })
  assert.equal(clicked, 1)
  assert.equal(saved.startDate, '2026-12-29')
  assert.equal(saved.action, 'update_task')
})

test('宽屏拖动三天任务时保留三列宽度，预览日期和落点一致，跨周标出完整范围', () => {
  const api = clientApi()
  const period = api.range('2026-12-29', 'list')
  const item = { id: 't', title: '三天任务', note: '', version: 1, status: 'todo',
    startDate: period.from, endDate: '2026-12-30', startTime: '00:00', endTime: '23:59' }
  let saved
  const props = { period, plans: [], tasks: [item], submit(_, changes) { saved = changes } }
  const view = api.renderList(props)
  const style = {}
  withClass(view, 'pt-drag-ghost')[0].props.ref.current = { style }
  const grid = { getBoundingClientRect: () => ({ left: 210, width: 1120 }) }
  const root = { setPointerCapture() {}, contains: () => true, ownerDocument: { elementFromPoint: x => x < 210 ? null : { closest: () => grid } },
    getBoundingClientRect: () => ({ left: 10, top: 20 }) }
  const currentTarget = { closest: selector => selector === '.pt-list' ? root : grid, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 216, top: 80, width: 468 }) }
  const card = { ...withClass(view, 'pt-list-card')[0].props, ...view.props }
  const e = { pointerId: 7, isPrimary: true, button: 0, currentTarget, clientX: 450, clientY: 100 }
  card.onPointerDown(e)
  card.onPointerMove({ ...e, clientX: 180 })
  api.paint()
  assert.equal(style.width, '468px')
  // Grab Tuesday, hover Thursday. The new card runs Wednesday to Friday.
  card.onPointerMove({ ...e, clientX: 740 })
  api.paint()
  assert.equal(style.width, '468px')
  assert.equal(style.transform, 'translate3d(506px,80px,0)')
  const preview = api.renderList(props)
  const ghost = withClass(preview, 'pt-drag-ghost')[0]
  assert.match(nodes(ghost, n => n.tag === 'small')[0].children[0], /2026-12-30.*2027-01-01/)
  const highlighted = view => withClass(view, 'pt-log-day').filter(n => n.props['data-drop']).map(n => n.props['aria-label'])
  assert.deepEqual(highlighted(preview), ['2026-12-30', '2026-12-31', '2027-01-01'])
  card.onPointerMove({ ...e, clientX: 1230 })
  api.paint()
  const sunday = api.renderList(props)
  assert.equal(style.width, '468px')
  assert.deepEqual(highlighted(sunday), ['2027-01-02', '2027-01-03'])
  assert.equal(withClass(sunday, 'pt-drag-dates')[0].children.join(''), '01/02 – 01/04')
  card.onPointerUp({ ...e, clientX: 1230 })
  assert.equal(saved.startDate, '2027-01-02')
  assert.equal(saved.endDate, '2027-01-04')
})

test('半天卡片拖到下午仍占半列，次日零点不多占一天', () => {
  const api = clientApi()
  const period = api.range('2026-12-29', 'list')
  const item = { id: 't', title: '下午', note: '', version: 1, status: 'todo',
    startDate: period.from, endDate: '2026-12-29', startTime: '12:00', endTime: '00:00' }
  const props = { period, plans: [], tasks: [item] }
  const view = api.renderList(props)
  const style = {}
  withClass(view, 'pt-drag-ghost')[0].props.ref.current = { style }
  const grid = { getBoundingClientRect: () => ({ left: 100, width: 1120 }) }
  const root = { setPointerCapture() {}, contains: () => true, ownerDocument: { elementFromPoint: () => ({ closest: () => grid }) },
    getBoundingClientRect: () => ({ left: 0, top: 0 }) }
  const currentTarget = { closest: selector => selector === '.pt-list' ? root : grid, setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 183, top: 80, width: 74 }) }
  const card = { ...withClass(view, 'pt-list-card')[0].props, ...view.props }
  const e = { pointerId: 1, isPrimary: true, button: 0, currentTarget, clientX: 210, clientY: 100 }
  card.onPointerDown(e)
  card.onPointerMove({ ...e, clientX: 280 })
  api.paint()
  assert.equal(style.width, '74px')
  assert.equal(style.transform, 'translate3d(253px,80px,0)')
  const preview = withClass(api.renderList(props), 'pt-drag-ghost')[0]
  assert.equal(preview.props['data-half'], true)
  assert.equal(nodes(preview, n => n.tag === 'small')[0].children[0], '下午')
  card.onPointerMove({ ...e, clientX: 310 })
  card.onPointerCancel(e)
  assert.equal(api.paint(), 0)
})

test('任务弹窗共用月历，支持反向、跨行、跨年、单日、跨月延长与取消拖选', () => {
  const api = clientApi()
  const start = '2026-12-01'
  const end = '2026-12-04'
  for (const form of [api.Editor({ date: start, until: end }),
    api.Editor({ item: { title: '旧任务', startDate: start, endDate: end, status: 'done' } })]) {
    assert.equal(nodes(form, n => n.props?.type === 'date' || n.props?.name === 'completedOn').length, 0)
    assert.equal(nodes(form, n => n.tag === api.DateGrid).length, 1)
  }
  let result
  const view = api.DateGrid({ start, end, choose(...days) { result = days } })
  const cells = withClass(view, 'pt-date-cells')[0]
  const dates = nodes(cells, n => n.tag === 'button')
  assert.equal(dates.length, 35)
  for (const [date, count] of [['2027-02-01', 28], ['2026-08-01', 42]]) {
    const grid = api.DateGrid({ start: date, end: date })
    assert.equal(nodes(grid, n => n.props?.['aria-pressed'] !== undefined).length, count)
  }
  assert.equal(dates.filter(n => n.props['aria-pressed']).length, 4)
  const currentTarget = { setPointerCapture() {}, getBoundingClientRect: () => ({ left: 20, top: 30, width: 700, height: 150 }) }
  const pointer = index => ({ currentTarget, pointerId: 1, isPrimary: true, button: 0,
    clientX: 70 + index % 7 * 100, clientY: 45 + Math.floor(index / 7) * 30 })
  const { onPointerDown, onPointerMove, onPointerCancel, onPointerUp } = cells.props
  onPointerDown(pointer(2))
  onPointerCancel(pointer(2))
  onPointerUp(pointer(6))
  assert.equal(result, undefined)
  onPointerDown(pointer(32))
  onPointerMove(pointer(30))
  onPointerUp(pointer(26))
  assert.deepEqual(result, ['2026-12-26', '2027-01-01'])
  onPointerDown(pointer(1))
  onPointerUp(pointer(1))
  assert.deepEqual(result, [start, start])
  onPointerDown({ ...pointer(34), shiftKey: true })
  onPointerUp(pointer(34))
  assert.deepEqual(result, [start, '2027-01-03'])
})

test('弹窗时间条半小时吸附，允许分钟输入，午夜只占前一天', () => {
  const api = clientApi()
  const date = '2026-12-31'
  const form = api.Editor({ date, until: '2027-01-01', times: { startTime: '13:17', endTime: '00:00' } })
  assert.equal(nodes(form, n => n.tag === api.DateGrid)[0].props.end, date)
  assert.equal(nodes(form, n => n.props?.type === 'time').length, 0)
  let result
  const time = api.TimeGrid({ ...nodes(form, n => n.tag === api.TimeGrid)[0].props, choose(...times) { result = times } })
  const inputs = nodes(withClass(time, 'pt-time-inputs')[0], n => n.props?.type === 'time')
  assert.deepEqual(inputs.map(n => [n.props.value, n.props.step]), [['13:17', 60], ['00:00', 60]])
  inputs[0].props.onChange({ target: { value: '08:37' } })
  assert.deepEqual(result, ['08:37', '00:00', true])
  inputs[1].props.onChange({ target: { value: '19:08' } })
  assert.deepEqual(result, ['13:17', '19:08', false])
  const track = withClass(time, 'pt-time-track')[0].props
  const currentTarget = { setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, width: 480 }) }
  const pointer = clientX => ({ currentTarget, clientX, pointerId: 1, isPrimary: true, button: 0 })
  for (const [a, b, expected] of [[232, 179, ['09:00', '11:30', false]], [450, 480, ['22:30', '00:00', true]],
    [240, 240, ['12:00', '12:30', false]], [0, 480, ['00:00', '23:59', false]]]) {
    track.onPointerDown(pointer(a))
    track.onPointerMove(pointer(b))
    track.onPointerUp(pointer(b))
    assert.deepEqual(result, expected)
  }
})

test('新增及编辑通过两枚提交按钮决定状态，日历任务删除保留二次确认', () => {
  const api = clientApi()
  const item = { id: 't1', title: '测试', status: 'todo', version: 3, startDate: '2026-11-11', endDate: '2026-11-12' }
  for (const props of [{ date: item.startDate, status: 'todo' }, { date: item.startDate, status: 'done' }, { item }]) {
    let saved
    const form = api.Editor({ ...props, submit(name, args) { saved = { name, ...args } } })
    assert.equal(nodes(form, n => ['checkbox', 'radio'].includes(n.props?.type)).length, 0)
    const buttons = nodes(form, n => n.props?.type === 'submit')
    assert.deepEqual(buttons.map(n => n.props.className), ['pt-todo', 'pt-done'])
    assert.equal(nodes(form, n => n.tag === 'button' && n.children.includes('取消')).length, 0)
    assert.deepEqual(buttons.map(r => r.children[0]), props.item ? ['保存为待办', '保存为已完成'] : ['添加待办', '添加已完成'])
    for (const button of buttons) {
      nodes(form, n => n.tag === 'form')[0].props.onSubmit({ preventDefault() {}, currentTarget: { text: '事项' },
        nativeEvent: { submitter: button.props } })
      assert.equal(saved.status, button.props.value)
      assert.equal(saved.name, props.item ? 'update_task' : 'create_task')
      assert.deepEqual([saved.startTime, saved.endTime], ['00:00', '23:59'])
    }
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
    assert.equal(controls[0].props.role, 'switch')
    assert.equal(controls[0].props.checked, enabled)
    controls[0].props.onChange()
    assert.deepEqual(submitted, ['mcp', !enabled])
  }
})

test('MCP 连接异常时可在开关所在行直接重试', () => {
  for (const state of ['failed', 'closed']) {
    let action
    const view = clientApi().Settings({ mcp: { enabled: true, state }, submit(name) { action = name } })
    const rows = nodes(view, n => n.props?.className === 'pt-setting')
    assert.equal(rows.length, 1)
    assert.equal(nodes(rows[0], n => n.props?.role === 'switch').length, 1)
    nodes(rows[0], n => n.tag === 'button' && n.children.includes('重新连接'))[0].props.onClick()
    assert.equal(action, 'retry')
  }
})

function dragAndSave(date, left, right) {
  const api = clientApi()
  const tasks = createTasks(memory().table())
  let save
  function add(status, date, until, times) {
    const editor = api.Editor({
      status, date, until, times,
      submit(action, args) { save = tasks(action, JSON.parse(JSON.stringify(args))) },
    })
    const form = nodes(editor, node => node.tag === 'form')[0]
    assert.equal(nodes(form, node => node.props?.type === 'checkbox').length, 0)
    assert.equal(nodes(form, node => node.tag === api.TimeGrid).length, 1)
    form.props.onSubmit({ preventDefault() {}, currentTarget: { text: '123\n123', status } })
  }
  const view = api.WeeklyList({ tasks: [], plans: [], period: api.range(date, 'list'), add })
  const track = withClass(view, 'pt-log-grid')[0].props
  const target = { setPointerCapture() {}, getBoundingClientRect: () => ({ left: 20, width: 700 }) }
  const pointer = x => ({ target: { closest: () => null }, currentTarget: target, clientX: x + 20, pointerId: 2, button: 0, isPrimary: true })
  track.onPointerDown(pointer(left))
  track.onPointerMove(pointer(right))
  track.onPointerUp(pointer(right))
  return save
}

test('清单空白处单击或轻微抖动不新建，格内拖动选半天，支持反向跨日和整日', async () => {
  const day = '2026-12-30'
  for (const [left, right] of [[225,225], [275,277], [299,301], [675,675]]) {
    assert.equal(await dragAndSave(day, left, right), undefined)
  }
  for (const [left, right, from, to, begin, end] of [
    [225, 235, day, day, '00:00', '12:00'],
    [275, 285, day, '2026-12-31', '12:00', '00:00'],
    [325, 275, day, '2026-12-31', '12:00', '12:00'],
    [225, 375, day, '2026-12-31', '00:00', '23:59'],
    [675, 665, '2027-01-03', '2027-01-04', '12:00', '00:00'],
  ]) {
    const saved = await dragAndSave(day, left, right)
    assert.deepEqual([saved.startDate, saved.endDate, saved.startTime, saved.endTime], [from, to, begin, end])
  }
  const run = createTasks(memory().table())
  const task = await run('create_task', { title: '跨年', startDate: '2026-12-31', endDate: '2027-01-01',
    startTime: '12:00', endTime: '00:00' })
  assert.equal((await run('list_tasks', { from: '2027-01-01' })).count, 0)
  assert.equal((await run('list_tasks', { to: '2026-12-31' })).count, 1)
  const api = clientApi()
  assert.equal(api.barSpan(task, ['2027-01-01']), null)
  assert.match(JSON.stringify(api.Editor({ item: task })), /2026-12-31 24:00，不占用次日/)
})

test('旧服务响应在打开表单前提示完整重启，兼容服务可正常读取', async () => {
  const api = clientApi(async () => Response.json({ tasks: [], running: null }))
  await assert.rejects(api.request('?from=2026-12-30&to=2026-12-31'), /完全退出/)
  const old = clientApi(async () => Response.json({ taskApi: 11, tasks: [] }))
  await assert.rejects(old.request(''), /完全退出/)
  const current = clientApi(async () => Response.json({ taskApi: 12, tasks: [] }))
  assert.equal((await current.request('')).taskApi, 12)
})

test('月历隐藏零点前缀，其他时刻保留', () => {
  const api = clientApi()
  const startDate = '2026-12-29'
  const tasks = ['00:00', '08:45'].map((startTime, id) => ({ id, title: '测试', startDate, endDate: startDate,
    startTime, endTime: '23:59', status: 'todo' }))
  const view = api.Calendar({ tasks, period: api.range(startDate, 'month'), filter: 'all' })
  assert.deepEqual(withClass(view, 'pt-event').map(n => n.children[0].children[0]), ['测试', '08:45 测试'])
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
