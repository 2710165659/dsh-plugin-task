import { assistantDefaults, check, createTasks, InputError, object, spec, validateAssistant } from './tasks.js'
import { publicNames, readJson, reply, serverName, startMcp } from './mcp.js'
import { taskAssistant } from './assistant.js'

export const inject = ['storageDomain', 'webServer', 'mcpManager', 'tools', 'agents', 'agentDefaultModel', 'workspaceController', 'systemPrompt']

export async function apply(ctx) {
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

  const assistant = taskAssistant(ctx, () => domain.global.get(), (name, args, signal) => serial(() => {
    signal?.throwIfAborted()
    return tasks(name, args)
  }))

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
    if (action === 'assistant_workspace') return assistant.workspace()
    if (action === 'assistant_create') return assistant.create(args)
    if (action === 'assistant_select') return assistant.select(args)
    if (action === 'assistant_settings') {
      const preferences = args.reset === true ? assistantDefaults : validateAssistant(args)
      await domain.global.set({ ...current, assistant: preferences })
      return preferences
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
      assistant.refreshTools()
    }
    return status()
  }

  async function handler(req, res, peer) {
    if (peer?.principal.kind !== 'owner') return reply(res, 403, { error: '仅限本机所有者使用' })
    try {
      if (req.method === 'GET') {
        const params = new URL(req.url, 'http://localhost').searchParams
        const data = await tasks('list_tasks', { from: params.get('from'), to: params.get('to') },
          params.get('view') === 'list' ? 'list' : true)
        const assistant = domain.global.get().assistant ?? assistantDefaults
        return reply(res, 200, { ...data, mcp: status(), assistant,
          ...(assistant.prompt !== assistantDefaults.prompt && { assistantDefaultPrompt: assistantDefaults.prompt }) })
      }
      if (req.method !== 'POST') return reply(res, 405)
      const body = await readJson(req)
      check(object(body) && object(body.args) && typeof body.action === 'string', '请求格式无效')
      const { action, args } = body
      const result = await serial(() => ['mcp', 'retry', 'assistant_workspace', 'assistant_create', 'assistant_select', 'assistant_settings'].includes(action)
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
    await assistant.close()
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
