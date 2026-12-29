import { randomUUID } from 'node:crypto'
import { check, createTasks, defaultSync, InputError, object, spec, validDay, validateSync } from './tasks.js'
import { publicNames, readJson, reply, serverName, startMcp } from './mcp.js'

export const inject = ['storageDomain', 'webServer', 'mcpManager', 'tools', 'agents', 'systemPrompt', 'sessionData']

const syncSection = 'personal-tasks-sync'

// The first inbox admission binds the board request. After admission DSH's
// durable runtime snapshot is the source of truth, including on session resume.
const syncState = {
  key: 'personalTasksSync',
  init: (_, inherited) => ({ inherited, requestId: null, text: '' }),
  apply(state, event) {
    if (state.text || event.seq < state.inherited) return state
    if (event.type === 'agent/inbox/spliced' && state.requestId === null) {
      const input = event.data.inserted.find(message => message.source.kind === 'user')
      if (input) return { ...state, requestId: input.source.rpcId ?? '' }
    }
    if (event.type === 'user/message') {
      const { source } = event.data
      if (source.kind === 'runtime-context' && source.form === 'snapshot') {
        const section = source.sections.find(item => item.name === syncSection)
        if (section) return { ...state, text: section.text }
      }
    }
    return state
  },
}

export async function apply(ctx) {
  const pending = new WeakMap()
  const history = await ctx.sessionData.register(syncState)
  ctx.systemPrompt.context({
    name: syncSection, order: 300, required: true, interpolate: false,
    text({ session }) {
      if (!session) return ''
      const state = history.stateOf(session)
      if (state.text) return state.text
      const entry = pending.get(session)
      return entry && entry.requestId === state.requestId ? entry.text : ''
    },
  })
  const domain = await ctx.storageDomain.open(spec)
  const tasks = createTasks(domain.table('tasks'))
  let stopMcp
  let closed = false
  let tail = Promise.resolve()

  function serial(operation) {
    const result = tail.then(() => {
      check(!closed, '插件已关闭')
      return operation()
    })
    tail = result.catch(() => {})
    return result
  }

  async function connect() {
    if (stopMcp) return ctx.mcpManager.restart(serverName)
    stopMcp = await startMcp(ctx.mcpManager, (name, args) => serial(() => {
      check(stopMcp && domain.global.get().enabled, '任务 MCP 已关闭')
      return tasks(name, args)
    }))
  }

  function disconnect() {
    stopMcp?.()
    stopMcp = undefined
  }

  function status() {
    const { enabled } = domain.global.get()
    const view = stopMcp && ctx.mcpManager.list().find(row => row.name === serverName)
    const state = !enabled ? 'disabled' : !stopMcp ? 'failed' : view?.status.state ?? 'connecting'
    return { enabled, state, count: view?.status.toolCount ?? 0 }
  }

  async function configure(action, args) {
    const current = domain.global.get()
    if (action === 'prepare_sync') {
      const { sessionId, question, from, to } = args
      const sync = current.sync ?? defaultSync
      check(typeof sessionId === 'string' && sessionId.length > 0, '缺少同步会话')
      check(sync.examples.includes(question), '示例提问已变更，请刷新任务页后重试')
      check(validDay(from) <= validDay(to), '看板日期范围无效')
      const agent = ctx.agents.get(sessionId)
      check(agent?.session && agent.status === 'idle', '同步会话未就绪，请返回任务页重试')
      const boundary = ctx.agents.turnBoundaryOf(agent.session)
      check(boundary.lastTurn === 0 && boundary.openTurnStartSeq === null && !pending.has(agent.session),
        '仅允许在新的任务同步会话中注入上下文')
      const requestId = randomUUID()
      const text = [
        sync.prompt,
        '当前看板日期范围：' + from + ' 至 ' + to + '（含首尾两天）',
        '本次提问以用户消息为准。以上规则和日期仅适用于本次任务同步会话。',
        status().state !== 'connected' && '发起提问时本地任务 MCP 尚未连接。如需本地任务，请先确认工具已连接。',
      ].filter(Boolean).join('\n\n')
      pending.set(agent.session, { requestId, text })
      return { requestId }
    }
    if (action === 'sync_settings') {
      const sync = validateSync(args)
      await domain.global.set({ ...current, sync })
      return sync
    }
    if (action === 'retry') {
      check(current.enabled, '请先启用 MCP')
      await connect()
      return status()
    }
    check(typeof args.enabled === 'boolean', '需要指定启用状态')
    if (current.enabled !== args.enabled) {
      if (args.enabled) await connect()
      try {
        await domain.global.set({ ...current, enabled: args.enabled })
      } catch (error) {
        if (args.enabled) disconnect()
        throw error
      }
      if (!args.enabled) disconnect()
    }
    return status()
  }

  async function handler(req, res, peer) {
    if (peer?.principal.kind !== 'owner') return reply(res, 403, { error: '仅限本机所有者使用' })
    try {
      if (req.method === 'GET') {
        const params = new URL(req.url, 'http://localhost').searchParams
        const data = await tasks('list_tasks', { from: params.get('from'), to: params.get('to') }, true)
        return reply(res, 200, { ...data, mcp: status(), sync: domain.global.get().sync ?? defaultSync })
      }
      if (req.method !== 'POST') return reply(res, 405)
      const body = await readJson(req)
      check(object(body) && object(body.args) && typeof body.action === 'string', '请求格式无效')
      const { action, args } = body
      const result = await serial(() => ['mcp', 'retry', 'sync_settings', 'prepare_sync'].includes(action)
        ? configure(action, args) : tasks(action, args))
      return reply(res, 200, result)
    } catch (error) {
      if (error instanceof InputError) return reply(res, 400, { error: error.message })
      ctx.logger.warn('personal-tasks: ' + String(error))
      return reply(res, 500, { error: '操作失败，请检查本地存储或 MCP 服务是否可用' })
    }
  }

  ctx.effect(() => async () => {
    closed = true
    await tail
    disconnect()
    await domain.close()
  }, 'personal tasks: lifetime')

  // Also reject dispatch from a model step whose tool list predates a settings change.
  ctx.tools.guard(exec => {
    if (publicNames.includes(exec.name) && !domain.global.get().enabled) {
      return { reason: '任务管理 MCP 已关闭', info: { name: 'TaskAccessError', code: 'TASK_MCP_DISABLED' } }
    }
  })
  if (domain.global.get().enabled) {
    try { await connect() }
    catch (error) { ctx.logger.warn('personal-tasks: MCP registration failed: ' + String(error)) }
  }
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/personal-tasks', auth: 'required', handler,
  }), 'personal tasks: owner API')
}
