import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { check, InputError, object } from './tasks.js'

export const serverName = 'personal_tasks'
const date = { type: 'string', description: '本地日期 YYYY-MM-DD' }
const kind = { type: 'string', enum: ['task', 'plan'], description: '条目类型，默认 task（已排期），plan 表示待规划（未规划）' }
const id = { type: 'string', description: 'list_tasks 返回的条目 ID' }
const version = { type: 'integer', description: '查询返回的版本号。修改或删除待规划、互转类型时必填' }
const search = {
  query: { type: 'string', maxLength: 160, description: '在标题及内容中搜索' },
  offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 },
}
const edit = {
  kind,
  title: { type: 'string', minLength: 1, maxLength: 160 },
  note: { type: 'string', maxLength: 4000 },
  startDate: { ...date, description: '计划开始日期，默认今天' },
  endDate: { ...date, description: '计划结束日期，全天任务含当天。结束时刻为 00:00 时不占用当天。新建时默认与开始日期相同' },
  startTime: { type: 'string', description: '开始时刻 HH:mm，新建时与 endTime 成对提供，全天默认 00:00' },
  endTime: { type: 'string', description: '结束时刻 HH:mm，全天默认 23:59' },
  status: { type: 'string', enum: ['todo', 'done'] },
}
function tool(name, description, properties, required = []) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } }
}

export const tools = [
  tool('list_tasks', '默认查询已排期任务，open 或 todo 表示待办，done 表示已完成。planned 按区间交集，completed 按完成日。查待规划传 kind=plan，仅支持 ID、关键词和分页。默认每页 50 项。', {
    kind, id, from: date, to: date,
    dateBy: { type: 'string', enum: ['planned', 'completed'] },
    status: { type: 'string', enum: ['all', 'open', 'todo', 'done'] },
    ...search,
  }),
  tool('create_task', '新建任务，默认今天全天待办。新增待规划传 kind=plan，只填写标题和可选内容。', edit, ['title']),
  tool('update_task', '按当前类型和 ID 修改条目，省略字段保持原值。待规划仅可编辑标题和内容。互转时只传标识、版本、moveTo 及目标排期。', {
    id, version, ...edit,
    moveTo: { type: 'string', enum: ['task', 'plan'], description: '仅互转时填写。kind=plan 转 task 须给 startDate，默认全天待办。task 转 plan 将清除排期和状态。' },
  }, ['id']),
  tool('delete_task', '按 ID 删除条目，请先查询核对。删除待规划传 kind=plan 和版本号。', { kind, id, version }, ['id']),
]
export const publicNames = tools.map(t => 'mcp__' + serverName + '__' + t.name)

export function reply(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(value === undefined ? undefined : JSON.stringify(value))
}

export async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new InputError('需要 JSON 请求')
  }
  const parts = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > 65536) throw new InputError('请求内容过大')
    parts.push(part)
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')) }
  catch { throw new InputError('JSON 格式无效') }
}

// Keep the board's type and revision checks for every MCP operation.
const planActions = { list_tasks: 'list_plans', create_task: 'create_plan', update_task: 'update_plan', delete_task: 'delete_plan' }

export async function callTool(execute, name, args = {}) {
  check(object(args), '任务参数必须是对象')
  const { kind = 'task', moveTo, ...fields } = args
  check(kind === 'task' || kind === 'plan', '条目类型必须为 task 或 plan')
  if (moveTo !== undefined) {
    check(name === 'update_task' && moveTo === (kind === 'plan' ? 'task' : 'plan'), '仅修改时可转为另一种条目类型')
    return execute(moveTo === 'plan' ? 'unplan_task' : 'schedule_plan', fields)
  }
  if (kind === 'task') return execute(name, fields)
  const result = await execute(planActions[name], fields)
  return name === 'list_tasks' ? { count: result.count, tasks: result.plans } : result
}

async function rpc(message, execute) {
  const { method, id, params } = message
  const fail = (code, message) => ({ error: { code, message } })
  if (method === 'initialize') {
    // The rc.1 SDK probes server/discover first and falls back to initialize on -32601.
    const versions = ['2025-11-25', '2025-06-18', '2025-03-26']
    return { result: {
      protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
      capabilities: { tools: {} }, serverInfo: { name: serverName, version: '0.2.0' },
    } }
  }
  if (method === 'ping') return { result: {} }
  if (method === 'tools/list') return { result: { tools } }
  if (method !== 'tools/call') return fail(-32601, 'Method not found')
  if (id === undefined || !tools.some(tool => tool.name === params?.name)) return fail(-32602, 'Unknown tool')
  try {
    const data = await callTool(execute, params.name, params.arguments)
    return { result: { content: [{ type: 'text', text: JSON.stringify(data) }] } }
  } catch (error) {
    const text = error instanceof InputError ? error.message : '本地任务读写失败，请重试'
    return { result: { isError: true, content: [{ type: 'text', text }] } }
  }
}

// Stateless Streamable HTTP. Only the in-process manager knows this launch's credential.
export async function startMcp(manager, execute) {
  const token = 'Bearer ' + randomBytes(32).toString('hex')
  const server = createServer({ requestTimeout: 15000 }, async (req, res) => {
    if (req.headers.origin !== undefined || req.headers.authorization !== token) return reply(res, 403)
    if (req.url !== '/mcp') return reply(res, 404)
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST')
      return reply(res, 405)
    }
    let message
    try { message = await readJson(req) }
    catch { return reply(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) }
    if (!object(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string'
      || (message.id !== undefined && !['string', 'number'].includes(typeof message.id))) {
      return reply(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } })
    }
    if (message.id === undefined) return reply(res, 202)
    reply(res, 200, { jsonrpc: '2.0', id: message.id, ...await rpc(message, execute) })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const close = () => {
    server.close()
    server.closeAllConnections()
  }
  try {
    const remove = manager.register(serverName, {
      transport: 'streamable-http', url: 'http://127.0.0.1:' + server.address().port + '/mcp',
      headers: { Authorization: token }, toolLoading: 'eager',
    })
    return () => { try { remove() } finally { close() } }
  } catch (error) {
    close()
    throw error
  }
}
