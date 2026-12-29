import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { InputError, object } from './tasks.js'

export const serverName = 'personal_tasks'
const date = { type: 'string', description: '本地日期 YYYY-MM-DD' }
const id = { type: 'string', description: 'list_tasks 返回的任务 ID' }
const version = { type: 'integer', description: '查询返回的版本号，用于防止覆盖并发修改' }
const edit = {
  title: { type: 'string', minLength: 1, maxLength: 160 },
  note: { type: 'string', maxLength: 4000 },
  startDate: { ...date, description: '计划开始日期，默认今天' },
  endDate: { ...date, description: '计划结束日期，全天任务含当天。结束时刻为 00:00 时不占用当天。新建时默认与开始日期相同' },
  startTime: { type: 'string', description: '开始时刻 HH:mm，与 endTime 成对提供，全天任务两者均留空字符串' },
  endTime: { type: 'string', description: '结束时刻 HH:mm，全天任务留空字符串' },
  status: { type: 'string', enum: ['todo', 'doing', 'done'] },
}
function tool(name, description, properties, required = []) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } }
}

export const tools = [
  tool('list_tasks', '查询个人任务。open 表示未完成，done 表示已完成。默认不限日期。planned 按计划区间交集，completed 按完成日。startTime、endTime 为本地时刻，空字符串表示未填写。autoTime 为 true 时由看板按钮填写，可能只有一项。', {
    id, from: date, to: date,
    dateBy: { type: 'string', enum: ['planned', 'completed'] },
    status: { type: 'string', enum: ['all', 'open', 'todo', 'doing', 'done'] },
    query: { type: 'string', maxLength: 160, description: '在标题及备注中搜索' },
    offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 100 },
  }),
  tool('create_task', '新建个人任务，可设置跨日计划和具体起止时刻。', edit, ['title']),
  tool('update_task', '按 ID 修改任务，移动整个区间请同时传开始和结束日期。更改状态保留手动指定的时刻。看板已自动填写开始时刻时，完成会补上结束时刻，恢复待办会清空自动填写的时刻。', {
    id, version, ...edit,
  }, ['id']),
  tool('delete_task', '按 ID 永久删除明确指定的任务。请先查询核对任务。', { id, version }, ['id']),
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

async function rpc(message, execute) {
  const { method, id, params } = message
  const fail = (code, message) => ({ error: { code, message } })
  if (method === 'initialize') {
    // The rc.1 SDK probes server/discover first and falls back to initialize on -32601.
    const versions = ['2025-11-25', '2025-06-18', '2025-03-26']
    return { result: {
      protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
      capabilities: { tools: {} }, serverInfo: { name: serverName, version: '0.1.0' },
    } }
  }
  if (method === 'ping') return { result: {} }
  if (method === 'tools/list') return { result: { tools } }
  if (method !== 'tools/call') return fail(-32601, 'Method not found')
  if (id === undefined || !tools.some(tool => tool.name === params?.name)) return fail(-32602, 'Unknown tool')
  try {
    const data = await execute(params.name, params.arguments === undefined ? {} : params.arguments)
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
