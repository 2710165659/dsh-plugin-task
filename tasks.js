import { randomUUID } from 'node:crypto'

export class InputError extends Error {}

export function check(ok, message) {
  if (!ok) throw new InputError(message)
}

export function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function day(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(n => String(n).padStart(2, '0')).join('-')
}

function validDay(value) {
  check(typeof value === 'string' && /^[1-9]\d{3}-\d\d-\d\d$/.test(value)
    && day(new Date(value + 'T12:00:00')) === value, '请填写有效日期 YYYY-MM-DD')
  return value
}

function string(value, limit, required = false) {
  check(typeof value === 'string' && value.length <= limit && (!required || value.trim()),
    '请检查文本是否为空或超过 ' + limit + ' 个字符')
  return value.trim()
}

function validateTask(task) {
  check(object(task) && Number.isSafeInteger(task.version), '任务记录格式错误')
  string(task.id, 64, true)
  string(task.title, 160, true)
  string(task.note, 4000)
  validDay(task.startDate)
  validDay(task.endDate)
  check(task.startDate <= task.endDate, '结束日期不能早于开始日期')
  for (const time of [task.startTime, task.endTime]) {
    check(time === '' || (typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)), '时间应为 HH:mm')
  }
  if (task.autoTime) {
    check(task.status === 'doing' ? task.startTime && !task.endTime : task.status === 'done' && task.endTime,
      '自动填写的时刻与任务状态不符')
  } else {
    check(!!task.startTime === !!task.endTime, '请同时填写开始和结束时间')
  }
  check(!task.startTime || !task.endTime || task.startDate !== task.endDate || task.startTime < task.endTime
    || (task.autoTime && task.startTime === task.endTime), '结束时间必须晚于开始时间')
  check(['todo', 'doing', 'done'].includes(task.status), '任务状态无效')
  check(task.status === 'done' ? !!validDay(task.completedOn) : task.completedOn === null, '完成日期无效')
  return task
}

// Version 1 had a single planned day. Keep past entries private and drop any live timer.
function readTask(raw) {
  // v1.5 recorded a second pair of timestamps. Do not use them as scheduled times.
  if (object(raw) && ('actualStartAt' in raw || 'actualEndAt' in raw)) {
    const { actualStartAt, actualEndAt, ...rest } = raw
    raw = rest
  }
  if (object(raw) && raw.startDate === undefined && raw.date !== undefined) {
    const { date, seconds, startedAt, ...task } = raw
    return validateTask({ ...task, startDate: date, endDate: date, startTime: '', endTime: '',
      ...(seconds && Object.keys(seconds).length ? { legacySeconds: seconds } : {}) })
  }
  return validateTask(raw)
}

function visibleTask({ legacySeconds, ...task }) {
  return task
}

function validateSettings(value) {
  check(object(value) && typeof value.enabled === 'boolean', 'MCP 设置无效')
  // Older settings also carried individual session exclusions.
  return { enabled: value.enabled }
}

// Use the parser interface read by StorageDomain without shipping a schema library.
function schema(parse) {
  return {
    parse,
    safeParse(value) {
      try { return { success: true, data: parse(value) } }
      catch (error) { return { success: false, error } }
    },
  }
}

export const spec = {
  name: 'personal_tasks',
  version: 4,
  compatibleVersions: [1, 2, 3],
  tables: { tasks: { valueSchema: schema(readTask) } },
  global: { schema: schema(validateSettings), initial: { enabled: false } },
}

const editable = ['title', 'note', 'startDate', 'endDate', 'startTime', 'endTime', 'status']
const plannedStart = task => task.autoTime ? '' : task.startTime
const fields = {
  list_tasks: ['from', 'to', 'status', 'query', 'id', 'offset', 'limit', 'dateBy'],
  create_task: editable,
  update_task: ['id', 'version', ...editable],
  advance_task: ['id', 'version'],
  delete_task: ['id', 'version'],
}

// Only the board action starts an automatic interval. A complete manual interval
// is never replaced, even if the task is reopened.
function updateTimes(next, old, advance, now) {
  if (next.startTime !== old.startTime || next.endTime !== old.endTime) {
    delete next.autoTime
  }
  if (next.status === old.status) return
  if (next.autoTime && next.status !== 'done') {
    next.startTime = next.endTime = ''
    delete next.autoTime
  }
  if (next.status === 'todo' || (!advance && !next.autoTime)) return
  if (!next.autoTime && (next.startTime || next.endTime)) return
  const time = new Date(now).toTimeString().slice(0, 5)
  next.autoTime = true
  if (next.status === 'doing') {
    next.startTime = time
  } else {
    next.endTime = time
    // Keep the selected dates unless the two clock readings cross midnight.
    if (next.startDate === next.endDate && next.startTime > time) {
      const end = new Date(next.endDate + 'T12:00:00')
      end.setDate(end.getDate() + 1)
      next.endDate = day(end)
    }
  }
}

export function createTasks(table, clock = Date.now) {
  function list(args, today, board) {
    const { from, to, status = 'all', query = '', offset = 0, limit = 50, dateBy = 'planned' } = args
    if (from !== undefined) validDay(from)
    if (to !== undefined) validDay(to)
    check(!from || !to || from <= to, '起始日期不能晚于结束日期')
    check(['all', 'todo', 'doing', 'done', 'open'].includes(status), '筛选状态无效')
    check(['completed', 'planned'].includes(dateBy), '日期筛选方式无效')
    check(Number.isSafeInteger(offset) && offset >= 0 && Number.isInteger(limit) && limit > 0 && limit <= 100, '分页参数无效')
    const keyword = string(query, 160).toLowerCase()
    const tasks = []
    for (const [, task] of table.entries()) {
      if (args.id !== undefined && args.id !== task.id) continue
      if (status !== 'all' && (status === 'open' ? task.status === 'done' : task.status !== status)) continue
      if (!(task.title + '\n' + task.note).toLowerCase().includes(keyword)) continue
      const start = dateBy === 'completed' ? task.completedOn : task.startDate
      const end = dateBy === 'completed' ? task.completedOn : task.endDate
      // A timed interval ending at midnight occupies no part of that new day.
      const midnight = dateBy === 'planned' && task.endTime === '00:00' && task.startDate < task.endDate
      if (!start || (from && (end < from || (midnight && end === from))) || (to && start > to)) continue
      tasks.push(visibleTask(task))
    }
    tasks.sort((a, b) => a.startDate.localeCompare(b.startDate) || plannedStart(a).localeCompare(plannedStart(b))
      || a.endDate.localeCompare(b.endDate) || a.createdAt - b.createdAt)
    return { today, count: tasks.length, tasks: board ? tasks : tasks.slice(offset, offset + limit),
      ...(board ? { taskApi: 5 } : {}) }
  }

  // The host serializes commands from both UI and MCP across asynchronous disk commits.
  return async function execute(name, args, board = false) {
    check(typeof name === 'string' && Object.hasOwn(fields, name), '不支持的任务操作，请刷新页面')
    check(object(args), '任务参数必须是对象')
    const unknown = Object.keys(args).find(key => !fields[name].includes(key))
    check(unknown === undefined, '不支持的任务字段「' + unknown + '」，请检查插件版本')
    const now = clock()
    const today = day(new Date(now))
    if (name === 'list_tasks') return list(args, today, board)
    const creating = name === 'create_task'
    const old = creating ? {
      id: randomUUID(), version: 0, title: '', note: '', status: 'todo',
      startDate: today, endDate: args.startDate ?? today, startTime: '', endTime: '',
      completedOn: null, createdAt: now,
    } : table.get(string(args.id, 64, true))
    check(old, '任务不存在或已删除')
    check(args.version === undefined || args.version === old.version, '任务已被修改，请刷新后重试')
    if (name === 'delete_task') {
      await table.delete(old.id)
      return { deleted: old.id }
    }
    const next = { ...old, version: old.version + 1 }
    const advance = name === 'advance_task'
    if (advance) {
      check(args.version !== undefined, '请刷新后重试')
      next.status = { todo: 'doing', doing: 'done', done: 'todo' }[old.status]
    }
    for (const key of editable) {
      if (Object.hasOwn(args, key)) next[key] = args[key]
    }
    next.title = string(next.title, 160, true)
    next.note = string(next.note, 4000)
    updateTimes(next, old, advance, now)
    if (next.status !== old.status) next.completedOn = next.status === 'done' ? today : null
    await table.put(next.id, validateTask(next))
    return visibleTask(next)
  }
}
