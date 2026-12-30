import { randomUUID } from 'node:crypto'
import { assistantDefaults, check, day, validDay } from './tasks.js'
import { callTool, tools } from './mcp.js'

const prefix = 'session-personal-tasks-'
const belongs = session => session?.header?.origin === 'side' && session.id.startsWith(prefix)

function boardPeriod({ from, to, date }) {
  check(validDay(from) <= validDay(date) && date <= validDay(to), '看板日期范围无效')
  return { from, to, date }
}

export function taskAssistant(ctx, settings, execute) {
  const periods = new Map()
  const handles = new Map()
  const local = new Map()

  // When global MCP is off, install the same four operations in this agent's
  // tool registry only. Other DSH tools and permission policies stay intact.
  function unregister(agent) {
    const disposers = local.get(agent)
    local.delete(agent)
    for (const dispose of disposers ?? []) dispose()
  }
  function connect(agent) {
    if (!belongs(agent.session)) return
    if (settings().enabled) return unregister(agent)
    if (local.has(agent)) return
    const disposers = []
    local.set(agent, disposers)
    try {
      for (const tool of tools) {
        disposers.push(agent.ctx.tools.register({
          name: 'personal_tasks_' + tool.name, description: tool.description,
          host: 'independent', parameters: tool.inputSchema,
          output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
          async execute(args, exec) {
            check(exec.agent?.session === agent.session && !settings().enabled, '任务工具已切换，请重新查询')
            return JSON.stringify(await callTool((name, fields) => execute(name, fields, exec.signal), tool.name, args))
          },
        }))
      }
    } catch (error) {
      unregister(agent)
      throw error
    }
  }

  ctx.on('agent/created', ({ agent }) => { connect(agent) })
  ctx.on('agent/disposed', ({ agent }) => {
    unregister(agent)
    handles.delete(agent.id)
    periods.delete(agent.id)
  })
  function refreshTools() {
    for (const agent of ctx.agents.list()) connect(agent)
  }
  refreshTools()
  ctx.systemPrompt.context({
    name: 'personal-tasks-assistant', order: 300, required: true, interpolate: false,
    text({ session }) {
      if (!belongs(session)) return ''
      const { assistant = assistantDefaults } = settings()
      const period = periods.get(session.id)
      return [
        assistant.prompt,
        '本地今天为 ' + day() + '。' + (period ? '看板选中日期 ' + period.date + '，范围 ' + period.from + ' 至 ' + period.to + '。' : ''),
        '操作个人看板请使用 personal_tasks 的 list_tasks、create_task、update_task、delete_task 工具。' +
        '待规划使用 kind=plan，不带状态和日期。已排期任务使用 kind=task，状态为 todo 或 done，全天为 00:00 至 23:59。' +
        '不要直接操作任务存储文件。工具未连接时说明情况。',
      ].filter(Boolean).join('\n\n')
    },
  })

  async function workspace() {
    // Existing DSH profiles can have sessions but no first-use workspace.
    // Match DSH session.create when neither workspaceId nor cwd is specified.
    const result = await ctx.workspaceController.initializeDefault(AbortSignal.timeout(15000))
    return { path: result?.workspace?.path || process.cwd() }
  }

  async function create(args) {
    const period = boardPeriod(args)
    const { path: cwd } = await workspace()
    const sessionId = prefix + randomUUID()
    const presets = ctx.get('agentPresets')
    const preset = await presets?.resolve()
    const defaults = ctx.agentDefaultModel
    periods.set(sessionId, period)
    try {
      // No workspace.attachSession or main-view navigation. The native
      // catalog still supplies title, activity, content and resume by ID.
      const handle = await ctx.agents.create({
        sessionId, meta: { origin: 'side', cwd, ...(preset && { agentPreset: preset.id }) },
        agentOptions: {
          get provider() { return defaults.currentSelection().provider },
          get model() { return defaults.currentSelection().model },
          get reasoningEffort() { return defaults.currentSelection().reasoningEffort },
        },
        async setup(scope) {
          if (preset) await presets.mount(scope, preset.id)
        },
      })
      handles.set(sessionId, handle)
      return { sessionId }
    } catch (error) {
      periods.delete(sessionId)
      throw error
    }
  }
  return {
    create, workspace, refreshTools,
    select(args) {
      check(typeof args.sessionId === 'string' && args.sessionId.startsWith(prefix), '任务对话无效')
      periods.set(args.sessionId, boardPeriod(args))
      return { sessionId: args.sessionId }
    },
    async close() {
      for (const agent of local.keys()) unregister(agent)
      await Promise.allSettled([...handles.values()].map(handle => handle.dispose()))
      handles.clear()
      periods.clear()
    },
  }
}
