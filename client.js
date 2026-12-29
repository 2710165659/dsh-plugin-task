window.__ModuleLoader__.load({
  id: '@local/dsh-plugin-task',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const ID = 'personal-tasks'
    const ROUTE = '/personal-tasks'
    const columns = { todo: '待办', doing: '进行中', done: '已完成' }
    const modes = { day: '日', week: '周', month: '月' }
    const icons = {
      tasks: 'M3 6l2 2 4-5 M12 6h9 M3 14l2 2 4-5 M12 14h9 M3 21h18',
      plus: 'M12 5v14 M5 12h14',
      spark: 'M10 4Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 4Z M19 2v6 M16 5h6',
      sliders: 'M3 7h3m5 0h10M3 17h10m5 0h3 M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0 M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
      start: 'M7 4.5 19 12 7 19.5Z',
      finish: 'M4 12.5 9.5 18 20 6.5',
      left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', close: 'M6 6l12 12 M6 18L18 6',
      plug: 'M9 2v5m6-5v5M5 7h14M7 7v4a5 5 0 0 0 10 0V7m-5 9v6',
      search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M15 15l6 6',
    }
    function icon(name, size = 16) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', stroke: 'currentColor',
        strokeWidth: 1.8, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
      h('path', { d: icons[name] }))
    }
    function button(title, glyph, onClick, options = {}) {
      return h('button', { type: 'button', title, 'aria-label': title, onClick, ...options }, icon(glyph))
    }

    const pad = value => String(value).padStart(2, '0')
    const iso = d => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
    const asDate = key => new Date(key + 'T12:00:00')
    const short = key => key.slice(5).replace('-', '/')
    function move(key, mode, delta) {
      const d = asDate(key)
      if (mode === 'month') d.setMonth(d.getMonth() + delta, 1)
      else d.setDate(d.getDate() + delta * (mode === 'week' ? 7 : 1))
      return iso(d)
    }
    function range(key, mode) {
      const d = asDate(key)
      const yearMonth = d.getFullYear() + '年' + (d.getMonth() + 1) + '月'
      if (mode === 'month') {
        const from = move(key, 'month', 0)
        return { from, to: move(move(key, 'month', 1), 'day', -1), label: yearMonth }
      }
      if (mode === 'week') {
        const from = move(key, 'day', -((d.getDay() + 6) % 7))
        const to = move(from, 'day', 6)
        return { from, to, label: from.slice(0, 4) + '年 ' + short(from) + ' – ' + short(to) }
      }
      return { from: key, to: key, label: yearMonth + d.getDate() + '日 周' + '日一二三四五六'[d.getDay()] }
    }
    function lastDay(item) {
      return item.endTime === '00:00' && item.startDate < item.endDate ? move(item.endDate, 'day', -1) : item.endDate
    }
    function schedule(item) {
      const { startDate, startTime } = item
      const endDate = lastDay(item)
      const endTime = endDate !== item.endDate ? '24:00' : item.endTime
      const format = startDate.slice(0, 4) === endDate.slice(0, 4) ? short : v => v
      const dates = startDate === endDate ? short(startDate) : format(startDate) + ' – ' + format(endDate)
      if (startTime && !endTime) return dates + ' · ' + startTime + ' 开始'
      if (!startTime && endTime) return dates + ' · ' + endTime + ' 完成'
      if (startDate === endDate) return dates + (startTime ? ' ' + startTime + ' – ' + endTime : ' 全天')
      return [format(startDate), startTime, '–', format(endDate), endTime].filter(Boolean).join(' ')
    }

    function daysIn(period) {
      const days = []
      for (let d = period.from; d <= period.to; d = move(d, 'day', 1)) days.push(d)
      return days
    }

    // CSS grid indexes are one-based and the ending grid line is exclusive.
    function barSpan(item, days) {
      const first = days.findIndex(d => d >= item.startDate)
      const endDate = lastDay(item)
      const after = days.findIndex(d => d > endDate)
      if (first < 0 || after === 0) return null
      return [first + 1, after < 0 ? days.length + 1 : after + 1]
    }

    // One day on the weekly grid has two tracks. Noon belongs to the afternoon.
    function halfDaySpan(item, days) {
      const span = barSpan(item, days)
      if (!span) return null
      const [first, after] = span
      // Button times describe progress, not a change to the all-day schedule.
      if (item.autoTime) return [2 * first - 1, 2 * after - 1]
      const startsPm = item.startDate >= days[0] && item.startTime >= '12:00'
      const endsAm = item.endDate <= days.at(-1) && item.endTime > '00:00' && item.endTime <= '12:00'
      return [2 * first - 1 + Number(startsPm), 2 * after - 1 - Number(endsAm)]
    }

    const restartHint = '任务页面与后台版本不一致，请完全退出 DeepSeek Harness Desktop 后重新打开。'
    async function request(path, body) {
      const options = body ? { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body) } : { cache: 'no-store' }
      const response = await fetch(ROUTE + path, { ...options, signal: AbortSignal.timeout(10000) })
      const value = await response.json().catch(() => null)
      if (value?.error === '操作或参数无效' || (response.ok && !body && value?.taskApi !== 7)) {
        throw new Error(restartHint)
      }
      if (!response.ok || !value) throw new Error(value?.error || '未能连接任务管理服务，请检查插件状态')
      return value
    }

    function Modal({ title, close, busy, children }) {
      const ref = useRef(null)
      useEffect(() => {
        const dialog = ref.current
        dialog.showModal()
        return () => dialog.close()
      }, [])
      return h('dialog', { ref, 'aria-label': title, onCancel: e => { e.preventDefault(); if (!busy) close() } },
        h('div', { className: 'pt-line pt-heading' }, h('h3', null, title),
          button('关闭', 'close', close, { disabled: busy })), children)
    }

    function Editor({ item, date, until, times, status, close, submit, busy, error }) {
      const [deleting, setDeleting] = useState(false)
      const [startDate, setStart] = useState(item?.startDate || date)
      const [endDate, setEnd] = useState(item?.endDate || until || date)
      const [timed, setTimed] = useState(!!(item?.startTime || item?.endTime || times))
      const [startTime, setStartTime] = useState(item?.autoTime ? item.startTime : item?.startTime || times?.startTime || '09:00')
      const [endTime, setEndTime] = useState(item?.autoTime ? item.endTime : item?.endTime || times?.endTime || '10:00')
      const automatic = item?.autoTime && item.startTime === startTime && item.endTime === endTime
      const invalid = startDate > endDate || (timed && startDate === endDate && startTime && endTime &&
        (startTime > endTime || (!automatic && startTime === endTime)))
      function save(e) {
        e.preventDefault()
        if (invalid) return
        const form = new FormData(e.currentTarget)
        const args = {
          title: form.get('title'), note: form.get('note'), status: form.get('status'),
          startDate, endDate, startTime: timed ? startTime : '', endTime: timed ? endTime : '',
        }
        if (item) Object.assign(args, { id: item.id, version: item.version })
        submit(item ? 'update_task' : 'create_task', args, close)
      }
      return h(Modal, { title: deleting ? '删除任务' : item ? '编辑任务' : '新建任务', close, busy },
        h('form', { onSubmit: save, hidden: deleting },
          h('label', null, '任务名称', h('input', { name: 'title', required: true, autoFocus: true,
            placeholder: '准备完成什么？', maxLength: 160, defaultValue: item?.title })),
          h('div', { className: 'pt-fields' },
            h('label', null, '开始日期', h('input', { type: 'date', required: true, value: startDate,
              onChange: e => {
                const value = e.target.value
                if (value && (startDate === endDate || value > endDate)) setEnd(value)
                setStart(value)
              } })),
            h('label', null, '结束日期', h('input', { type: 'date', required: true, min: startDate, value: endDate,
              onChange: e => setEnd(e.target.value) }))),
          h('label', { className: 'pt-timed' }, h('input', { type: 'checkbox', checked: timed,
            onChange: e => setTimed(e.target.checked) }), '指定起止时刻'),
          !timed && h('p', null, '留空时，点击「开始」和「完成」会自动填入对应时刻。'),
          timed && h('div', { className: 'pt-fields' },
            h('label', null, '开始时间', h('input', { type: 'time', required: !automatic, value: startTime,
              onChange: e => setStartTime(e.target.value) })),
            h('label', null, '结束时间', h('input', { type: 'time', required: !automatic, value: endTime,
              onChange: e => setEndTime(e.target.value) }))),
          timed && automatic && !endTime && h('p', null, '完成任务时自动填写结束时间。'),
          timed && automatic && !startTime && h('p', null, '未点击「开始」，开始时间已留空。'),
          timed && endTime === '00:00' && startDate && startDate < endDate &&
            h('p', null, '任务截至 ' + move(endDate, 'day', -1) + ' 24:00，不占用次日。'),
          invalid && h('p', { role: 'alert' }, '结束时间必须晚于开始时间'),
          h('fieldset', { className: 'pt-choices' },
            h('legend', null, '任务状态'),
            Object.entries(columns).map(([key, name]) =>
              h('label', { key, className: 'pt-' + key },
                h('input', { type: 'radio', name: 'status', value: key,
                  defaultChecked: key === (item?.status || status || 'todo'), required: true }), name))),
          h('label', null, '备注', h('textarea', { name: 'note', rows: 3, maxLength: 4000,
            defaultValue: item?.note, placeholder: '补充任务内容或验收要求' })),
          h('div', { className: 'pt-actions' },
            item && h('button', { type: 'button', className: 'pt-danger', disabled: busy,
              onClick: () => setDeleting(true) }, '删除任务'),
            h('button', { type: 'button', disabled: busy, onClick: close }, '取消'),
            h('button', { type: 'submit', className: 'pt-primary', disabled: busy || invalid }, item ? '保存' : '创建任务'))),
        deleting && h('div', null, h('p', null, '将永久删除「' + item.title + '」，无法恢复。'),
          h('div', { className: 'pt-actions' },
            h('button', { disabled: busy, onClick: () => setDeleting(false) }, '返回'),
            h('button', { disabled: busy, className: 'pt-delete', onClick: () =>
              submit('delete_task', { id: item.id, version: item.version }, close) }, '确认删除'))),
        error && h('p', { role: 'alert' }, error))
    }

    const states = {
      disabled: '未启用', connecting: '连接中', connected: '已连接', reconnecting: '重新连接中',
      failed: '连接失败', closed: '连接已关闭',
    }
    function Settings({ mcp, close, submit, busy, error }) {
      const { enabled, state, count } = mcp
      return h(Modal, { title: 'MCP 设置', close, busy },
        h('div', { className: 'pt-line' }, h('strong', null, '任务管理 MCP'),
          h('span', { className: 'pt-status', 'data-state': state }, states[state] || state,
            state === 'connected' && ' · ' + count + ' 个工具')),
        h('p', null, '开启后，所有会话中的 AI 可查询、新增、修改和删除个人任务。重启后自动连接。'),
        h('div', { className: 'pt-line pt-setting' }, h('strong', null, '在所有会话中启用'),
          enabled
            ? h('input', { type: 'checkbox', role: 'switch', 'aria-label': '在所有会话中启用', checked: true, disabled: busy,
              onChange: () => submit('mcp', { enabled: false }) })
            : h('button', { className: 'pt-primary', disabled: busy, onClick: () => submit('mcp', { enabled: true }) }, '一键添加 MCP')),
        enabled && h('p', null, '可以试着问 AI「本周完成了哪些任务？还有哪些待办？」'),
        enabled && ['failed', 'closed'].includes(state) &&
          h('button', { className: 'pt-primary', disabled: busy, onClick: () => submit('retry', {}) }, '重新连接'),
        error && h('p', { role: 'alert' }, error))
    }

    function SyncSettings({ sync, close, submit, busy, error }) {
      function save(e) {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const examples = form.get('examples').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
        submit('sync_settings', { prompt: form.get('prompt'), examples }, close)
      }
      return h(Modal, { title: 'AI 同步设置', close, busy },
        h('form', { className: 'pt-sync-form', onSubmit: save },
          h('p', null, '点击示例后，新会话只发送所选问题。提示词和看板日期范围可在「已注入上下文」中展开查看，请勿填写密钥。'),
          h('label', null, '提示词', h('textarea', { name: 'prompt', rows: 9, maxLength: 8000,
            defaultValue: sync.prompt, placeholder: '填写多维表格链接、字段映射、状态对应和去重规则' })),
          h('label', null, '示例提问', h('textarea', { name: 'examples', rows: 4,
            defaultValue: sync.examples.join('\n'), placeholder: '例如：只对比本地和飞书的差异' }),
          h('small', null, '每行一个，最多 12 个，每个最多 400 字。清空后隐藏示例。')),
          error && h('p', { role: 'alert' }, error),
          h('div', { className: 'pt-actions' },
            h('button', { type: 'button', disabled: busy, onClick: close }, '取消'),
            h('button', { type: 'submit', className: 'pt-primary', disabled: busy }, '保存'))))
    }

    async function askAI(ctx, question, { from, to }) {
      // A fresh session keeps unrelated conversations and unsent drafts untouched.
      const id = await ctx.sessions.create()
      await ctx.sessions.using(id, { source: 'controllerOperation' }, async reference => {
        const session = reference.binding.session
        const state = session.getSnapshot()
        if (state.openState !== 'open') throw new Error(state.openError?.message || '无法打开 AI 会话')
        const { requestId } = await request('', {
          action: 'prepare_sync', args: { sessionId: id, question, from, to },
        })
        if (!requestId) throw new Error('同步上下文未就绪，请重试')
        const result = await session.prompt([{ type: 'text', text: question }], 'queue', undefined, requestId)
        if (!result.ok) throw new Error(result.error?.message || 'AI 未接收提问')
        try {
          ctx.uiWorkspace.openSession(id)
        } catch {
          throw new Error('提问已发送，请从会话列表查看结果，无需重复发送。')
        }
      })
    }

    function taskAction(item, submit, busy) {
      if (item.status === 'done') return null
      const [glyph, text] = item.status === 'todo' ? ['start', '开始'] : ['finish', '完成']
      const label = text + '任务 · ' + item.title
      return h('button', { type: 'button', className: 'pt-action pt-' + glyph, disabled: busy,
        title: label, 'aria-label': label,
        onClick: () => submit('advance_task', { id: item.id, version: item.version }) },
      icon(glyph, 14), h('span', null, text))
    }

    function TaskLabel({ item, edit, submit, busy, compact }) {
      const done = item.status === 'done'
      return h('div', { className: 'pt-card-title', 'data-done': done },
        h('button', { className: 'pt-edit', disabled: busy, onClick: () => edit(item),
          title: item.title + ' · ' + columns[item.status] + ' · ' + schedule(item) },
          h('strong', null, item.title),
          !compact && item.note && h('p', null, item.note),
          h('span', { className: 'pt-dates' }, schedule(item))),
        taskAction(item, submit, busy))
    }

    function DayBoard({ tasks, add, query, ...actions }) {
      return h('div', { className: 'pt-board' }, Object.entries(columns).map(([id, label]) => {
        const items = tasks.filter(t => t.status === id)
        return h('section', { key: id, className: 'pt-column pt-' + id, 'aria-label': label },
          h('div', { className: 'pt-line' }, h('strong', null, label, h('small', null, items.length)),
            button('新增' + label + '任务', 'plus', () => add(id), { disabled: actions.busy })),
          items.length ? items.map(item => h('article', { key: item.id, className: 'pt-card' },
            h(TaskLabel, { ...actions, item })))
            : query ? h('p', null, '没有匹配的任务')
              : h('button', { className: 'pt-empty', onClick: () => add(id), disabled: actions.busy }, icon('plus'), '添加任务'))
      }))
    }

    // Date selections include both cells. A daily selection snaps to half-hour boundaries.
    function useDragRange(count, busy, accept, timed = false) {
      const [selection, setSelection] = useState(null)
      const anchor = useRef(null)
      function index(e) {
        const box = e.currentTarget.getBoundingClientRect()
        const pos = (e.clientX - box.left) * count / box.width
        return Math.max(0, Math.min(timed ? count : count - 1, timed ? Math.round(pos) : Math.floor(pos)))
      }
      function bounds(e) {
        const start = anchor.current.slot
        const end = index(e)
        if (timed && start === end && start === count) return [count - 1, count]
        return [Math.min(start, end), Math.max(start, end) + (!timed || start === end ? 1 : 0)]
      }
      function owns(e) { return anchor.current !== null && anchor.current.id === e.pointerId }
      function dragged(e) { return Math.abs(e.clientX - anchor.current.x) >= 4 }
      function reset(e) {
        if (!owns(e)) return
        anchor.current = null
        setSelection(null)
      }
      const handlers = {
        onPointerDown: e => {
          if (busy || e.button !== 0 || !e.isPrimary) return
          e.currentTarget.setPointerCapture(e.pointerId)
          anchor.current = { id: e.pointerId, slot: index(e), x: e.clientX }
        },
        onPointerMove: e => { if (owns(e)) setSelection(dragged(e) ? bounds(e) : null) },
        onPointerCancel: reset, onLostPointerCapture: reset,
        onPointerUp: e => {
          if (!owns(e)) return
          const [start, after] = dragged(e) ? bounds(e) : [anchor.current.slot, null]
          reset(e)
          if (!busy) accept(start, after)
        },
      }
      return { selection, handlers }
    }

    const slotTime = slot => pad(Math.floor(slot / 2)) + (slot % 2 ? ':30' : ':00')
    const halfName = index => index % 2 ? '下午' : '上午'
    const weekday = date => '周' + '日一二三四五六'[asDate(date).getDay()]

    function RangePicker({ mode, period, add, busy, today }) {
      const weekly = mode === 'week'
      const days = daysIn(period)
      const count = weekly ? 14 : 48
      const { selection, handlers } = useDragRange(count, busy, (start, after) => {
        if (after === null) {
          const date = weekly ? days[Math.floor(start / 2)] : period.from
          return add('todo', date, date)
        }
        if (weekly) {
          const begin = days[Math.floor(start / 2)]
          const last = days[Math.floor((after - 1) / 2)]
          if (start % 2 === 0 && after % 2 === 0) return add('todo', begin, last)
          add('todo', begin, after % 2 ? last : move(last, 'day', 1), {
            startTime: start % 2 ? '12:00' : '00:00', endTime: after % 2 ? '12:00' : '00:00',
          })
        } else {
          add('todo', period.from, after === 48 ? move(period.from, 'day', 1) : period.from,
            { startTime: slotTime(start), endTime: slotTime(after % 48) })
        }
      }, !weekly)
      const halfLabel = i => weekday(days[Math.floor(i / 2)]) + halfName(i)
      const caption = !selection ? '单击只选日期 · ' + (weekly ? '每格半天' : '每格 30 分钟')
        : weekly ? halfLabel(selection[0]) + ' – ' + halfLabel(selection[1] - 1)
          : selection.map(slotTime).join(' – ')
      return h('section', { className: 'pt-day-range', 'aria-label': '按时段新建任务' },
        h('div', { className: 'pt-line' }, h('strong', null, '拖选时段新建任务'), h('span', null, caption)),
        h('div', { className: 'pt-scale-scroll' },
          h('div', { className: 'pt-scale' },
            weekly
              ? h('div', { className: 'pt-week-ticks' }, days.map(d =>
                h('span', { key: d, 'data-today': d === today }, weekday(d) + ' ' + short(d))))
              : h('div', { className: 'pt-ticks' }, Array.from({ length: 13 }, (_, i) =>
                h('span', { key: i }, slotTime(i * 4)))),
            h('div', { className: 'pt-pick pt-hours', style: { '--slots': count }, ...handlers },
              weekly && Array.from({ length: count }, (_, i) =>
                h('span', { key: i, style: { gridColumn: i + 1 }, 'data-selected': !!selection &&
                  i >= selection[0] && i < selection[1] }, halfName(i))),
              selection && h('i', { style: { gridColumn: (selection[0] + 1) + ' / ' + (selection[1] + 1) } })))))
    }

    function WeekTimeline({ tasks, period, today, openDay, query, filter, setFilter, ...actions }) {
      const days = daysIn(period)
      const scroll = useRef(null)
      useEffect(() => {
        const frame = scroll.current
        const marker = frame.querySelector('.pt-cal .pt-today')
        if (!marker) return
        const left = frame.querySelector('.pt-fixed').getBoundingClientRect().right
        const right = frame.getBoundingClientRect().right
        const bounds = marker.getBoundingClientRect()
        if (bounds.left < left || bounds.right > right) {
          frame.scrollLeft += (bounds.left + bounds.right - left - right) / 2
        }
      }, [period.from, today])
      const rows = tasks.filter(item => filter === 'all' || item.status === filter)
      const grid = days.map(d => {
        const weekDay = asDate(d).getDay()
        return { d, name: '日一二三四五六'[weekDay], className: d === today ? 'pt-today'
          : weekDay === 0 || weekDay === 6 ? 'pt-weekend' : '' }
      })
      return h('section', { className: 'pt-timeline', 'aria-label': '周任务时间轴' },
        h(StatusFilters, { tasks, filter, setFilter }),
        h('div', { className: 'pt-scroll', ref: scroll, tabIndex: 0 },
          h('div', { className: 'pt-sheet', style: { '--days': days.length } },
            h('div', { className: 'pt-row pt-cal' },
              h('div', { className: 'pt-fixed' }, '任务名称', h('small', null, rows.length + ' 项')),
              h('div', { className: 'pt-grid' }, grid.map(({ d, name, className }) =>
                h('button', { key: d, className, title: '查看 ' + d, disabled: actions.busy,
                  onClick: () => openDay(d) }, h('span', null, '周' + name),
                h('b', null, Number(d.slice(-2))))))),
            rows.map(item => {
              const [first, after] = halfDaySpan(item, days)
              const description = item.title + ' · ' + columns[item.status] + ' · ' + schedule(item)
              return h('div', { key: item.id, className: 'pt-row pt-' + item.status },
                h('div', { className: 'pt-fixed' }, h(TaskLabel, { ...actions, item, compact: true })),
                h('div', { className: 'pt-grid pt-halves' },
                  grid.map(({ d, className }, i) => h('i', { key: d, className, style: { gridColumn: (2 * i + 1) + ' / span 2' } })),
                  h('button', { className: 'pt-bar', style: { gridColumn: first + ' / ' + after },
                    title: description, 'aria-label': description, disabled: actions.busy,
                    'data-before': item.startDate < period.from, 'data-after': lastDay(item) > period.to,
                    onClick: () => actions.edit(item) },
                  h('span', null, item.title))))
            }))),
        !rows.length && h('p', { className: 'pt-empty-msg' },
          query || filter !== 'all' ? '没有符合筛选条件的任务' : '本周还没有任务，可在上方拖选时段新建。'))
    }

    // Allocate a continuous lane for each visible segment, with day-specific overflow.
    function calendarWeeks(period, tasks) {
      const start = range(period.from, 'week').from
      const end = range(period.to, 'week').to
      const weeks = []
      for (let day = start; day <= end; day = move(day, 'week', 1)) {
        const days = Array.from({ length: 7 }, (_, i) => move(day, 'day', i))
        const lanes = []
        const hidden = Array(7).fill(0)
        const segments = []
        for (const task of tasks) {
          const span = barSpan(task, days)
          if (!span) continue
          const [first, after] = span
          let lane = lanes.findIndex(free => free <= first)
          if (lane < 0) lane = lanes.length
          lanes[lane] = after
          if (lane < 3) segments.push({ task, first, after, lane })
          else for (let i = first - 1; i < after - 1; i++) hidden[i]++
        }
        weeks.push({ days, segments, hidden })
      }
      return weeks
    }

    function StatusFilters({ tasks, filter, setFilter }) {
      return h('div', { className: 'pt-filters' }, Object.entries({ all: '全部', ...columns }).map(([id, label]) =>
        h('button', { key: id, className: 'pt-' + id, 'aria-pressed': filter === id, onClick: () => setFilter(id) },
          id !== 'all' && h('i'), label, h('span', null, id === 'all' ? tasks.length : tasks.filter(t => t.status === id).length))))
    }

    function Calendar({ tasks, period, today, filter, setFilter, open, add, edit, busy }) {
      const visible = tasks.filter(t => filter === 'all' || t.status === filter)
      const weeks = calendarWeeks(period, visible)
      return h('section', { 'aria-label': '任务月历' },
        h(StatusFilters, { tasks, filter, setFilter }),
        h('div', { className: 'pt-month-scroll' },
          h('div', { className: 'pt-calendar' },
            h('div', { className: 'pt-weekdays' }, Array.from('一二三四五六日', name =>
              h('span', { key: name }, '周' + name))),
            weeks.map(({ days, segments, hidden }) => h('div', { key: days[0], className: 'pt-week-row' },
              days.map((day, i) => {
                const outside = day < period.from || day > period.to
                return h('button', { key: day, type: 'button', className: 'pt-cell',
                  'data-today': day === today, disabled: outside || busy, title: outside ? day : '查看 ' + day + ' 的任务',
                  style: { gridColumn: i + 1 }, onClick: () => open({ day }) },
                h('b', null, Number(day.slice(-2))),
                hidden[i] > 0 && h('span', null, '+' + hidden[i] + ' 项'))
              }),
              days.map((day, i) => day >= period.from && day <= period.to &&
                button('在 ' + day + ' 新建任务', 'plus', () => add('todo', day), {
                  key: 'add-' + day, className: 'pt-day-add', disabled: busy, style: { gridColumn: i + 1 },
                })),
              segments.map(({ task, first, after, lane }) => {
                const continues = task.startDate < days[0]
                const label = (task.startTime && !continues ? task.startTime + ' ' : '') + task.title
                return h('button', { key: task.id, className: 'pt-event pt-' + task.status,
                  style: { gridColumn: first + ' / ' + after, gridRow: lane + 2 },
                  'data-before': continues, 'data-after': lastDay(task) > days[6],
                  title: task.title + ' · ' + columns[task.status] + ' · ' + schedule(task),
                  disabled: busy, onClick: () => edit(task) },
                h('span', null, label))
              }))))))
    }

    function DayDetails({ day, tasks, filter, edit, add, close, submit, busy, error }) {
      const items = tasks.filter(t => t.startDate <= day && day <= lastDay(t) && (filter === 'all' || filter === t.status))
      return h(Modal, { title: range(day, 'day').label, close, busy },
        error && h('p', { role: 'alert' }, error),
        items.length === 0 && h('p', null, '当天没有符合条件的任务'),
        items.map(task => h('div', { key: task.id, className: 'pt-day-item' },
          h('button', { className: 'pt-read pt-' + task.status, disabled: busy,
            title: '编辑任务', onClick: () => edit(task) },
            h('span', { className: 'pt-line' }, h('strong', null, task.title), h('span', null, columns[task.status])),
            h('span', null, schedule(task)), task.note && h('span', null, task.note)),
          taskAction(task, submit, busy))),
        h('div', { className: 'pt-actions' },
          h('button', { className: 'pt-primary', disabled: busy, onClick: () => add('todo', day) }, icon('plus'), '新建任务')))
    }

    function Board({ ask } = {}) {
      const [mode, setMode] = useState('week')
      const [date, setDate] = useState(() => iso(new Date()))
      const [snapshot, setSnapshot] = useState(null)
      const [search, setSearch] = useState('')
      const [filter, setFilter] = useState('all')
      const [modal, setModal] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [readError, setReadError] = useState('')
      const sequence = useRef(0)
      const sending = useRef(false)
      const [asking, setAsking] = useState(null)
      const period = range(date, mode)
      const key = period.from + '&to=' + period.to
      const data = snapshot?.key === key ? snapshot : null
      const today = iso(new Date())

      async function refresh() {
        const ticket = ++sequence.current
        try {
          const next = await request('?from=' + key)
          if (ticket !== sequence.current) return
          setSnapshot({ ...next, key })
          setReadError('')
        } catch (e) {
          if (ticket !== sequence.current) return
          if (e.message === restartHint) {
            setSnapshot(null)
            setModal(null)
          }
          setReadError(e.message)
        }
      }
      useEffect(() => {
        refresh()
        const poll = setInterval(() => { if (!document.hidden) refresh() }, 10000)
        window.addEventListener('focus', refresh)
        return () => { sequence.current++; clearInterval(poll); window.removeEventListener('focus', refresh) }
      }, [key])

      function open(value) { setModal(value); setError('') }
      const close = () => open(null)
      async function submit(action, args, onSuccess) {
        if (busy) return
        setBusy(true)
        setError('')
        try {
          const saved = await request('', { action, args })
          onSuccess?.()
          if (action === 'create_task') {
            setSearch('')
            setFilter('all')
          }
          if ((action === 'create_task' || action === 'update_task' || action === 'advance_task')
            && (saved.startDate > period.to || lastDay(saved) < period.from)) {
            setDate(saved.startDate)
            return
          }
          await refresh()
        } catch (e) {
          setError(e.message)
          await refresh()
        } finally { setBusy(false) }
      }

      function add(status, start, end, times) {
        const fallback = today >= period.from && today <= period.to ? today : date
        open({ status, date: start || fallback, until: end, times })
      }
      function edit(item) { open({ item }) }
      async function askQuestion(question) {
        if (busy || sending.current) return
        sending.current = true
        setAsking(question)
        setBusy(true)
        setError('')
        try {
          await ask(question, period)
        } catch (e) {
          setError(e?.message || '无法发送提问，请检查 DSH 会话连接。')
        } finally {
          sending.current = false
          setAsking(null)
          setBusy(false)
        }
      }
      const query = search.trim().toLowerCase()
      const filtered = data?.tasks.filter(t => (t.title + '\n' + t.note).toLowerCase().includes(query)) || []
      const shared = { busy, submit, close, error }
      const board = { tasks: filtered, add, edit, submit, busy, query }
      return h('div', { className: 'pt-root' },
        h('div', { className: 'pt-page' },
          h('div', { className: 'pt-line pt-top' },
            h('h2', null, '任务管理'),
            h('div', { className: 'pt-actions' },
              h('button', { type: 'button', className: 'pt-outline pt-status', 'data-state': data?.mcp.state,
                disabled: !data || busy, title: 'MCP 设置', onClick: () => open({ settings: true }) },
              icon('plug'), 'MCP 设置'),
              h('button', { className: 'pt-primary', disabled: busy || !data, onClick: () => add('todo') },
                icon('plus'), '新建任务'))),
          h('div', { className: 'pt-toolbar' },
            h('div', { className: 'pt-tabs' }, Object.entries(modes).map(([id, label]) =>
              h('button', { key: id, 'aria-pressed': mode === id, disabled: busy, onClick: () => setMode(id) }, label))),
            h('div', { className: 'pt-nav' },
              button('上一' + modes[mode], 'left', () => setDate(move(date, mode, -1)), { disabled: busy }),
              h('label', { title: '选择日期' }, period.label,
                h('input', { type: 'date', value: date, 'aria-label': '选择日期', disabled: busy,
                  onChange: e => { if (/^[1-9]\d{3}-/.test(e.target.value)) setDate(e.target.value) } })),
              button('下一' + modes[mode], 'right', () => setDate(move(date, mode, 1)), { disabled: busy })),
            h('button', { className: 'pt-outline', disabled: busy, onClick: () => setDate(today) },
              { day: '今天', week: '本周', month: '本月' }[mode])),
          readError && h('div', { role: 'alert', className: 'pt-line' }, readError, h('button', { onClick: refresh }, '重试')),
          !data && !readError && h('p', null, '正在读取任务…'),
          !modal && error && h('div', { role: 'alert', className: 'pt-line' }, error, button('关闭提示', 'close', () => setError(''))),
          data?.sync && h('section', { className: 'pt-sync', 'aria-label': 'AI 同步' },
            h('div', { className: 'pt-questions' },
              h('strong', null, icon('spark'), '示例提问'),
              data.sync.examples.map(question => h('button', {
                key: question, type: 'button', className: 'pt-question', disabled: busy,
                title: '在新会话中提问：' + question, onClick: () => askQuestion(question),
              }, h('span', null, asking === question ? '正在发送…' : question))),
              !data.sync.examples.length && h('small', null, '在同步设置中添加常用提问'),
              h('button', { type: 'button', className: 'pt-sync-config', disabled: busy,
                onClick: () => open({ sync: data.sync }) }, icon('sliders'), '同步设置')),
            data.sync.examples.length > 0 && data.mcp.state !== 'connected' &&
              h('p', null, '同步本地任务需要先在「MCP 设置」中连接任务工具。')),
          data && h('div', { className: 'pt-line pt-heading' },
            h('h3', null, mode === 'month' ? '任务日历' : '任务看板', h('small', null, filtered.length + ' 项')),
            h('label', { className: 'pt-search' }, icon('search'), h('input', { type: 'search', value: search,
              'aria-label': '搜索任务', placeholder: '搜索任务', onChange: e => setSearch(e.target.value) }))),
          data && mode !== 'month' && h(RangePicker, { key: mode + period.from, mode, period, add, busy, today: data.today }),
          data && (mode === 'month' ? h(Calendar, { ...board, period, filter, setFilter, today: data.today, open })
            : mode === 'day' ? h(DayBoard, board)
            : h(WeekTimeline, { ...board, period, filter, setFilter, today: data.today,
              openDay: key => { setDate(key); setMode('day') } })),
          modal && (modal.day ? h(DayDetails, { ...board, day: modal.day, filter, close, error })
            : modal.sync ? h(SyncSettings, { ...shared, sync: modal.sync })
            : modal.settings
            ? h(Settings, { ...shared, mcp: data.mcp })
            : h(Editor, { ...shared, ...modal }))))
    }

    const css = `
.pt-root {
  --ink: var(--dsw-alias-label-primary, #1e2535);
  --muted: var(--dsw-alias-label-secondary, #6b7280);
  --line: var(--dsw-alias-border-l3, #e2e6ef);
  --paper: var(--dsw-alias-bg-base, #fff);
  --blue: var(--dsw-alias-state-business-primary, #3669e7);
  --shade: color-mix(in srgb, var(--ink) 4%, var(--paper));
  --tint: color-mix(in srgb, var(--blue) 8%, var(--paper));
  --green: #19a579;
  --red: var(--dsw-alias-state-error-primary, #d54141);
  container-type:inline-size;
  height:100%;width:100%;min-height:0;overflow:auto;scrollbar-gutter:stable;
  color:var(--ink);background:var(--paper);font-size:14px;line-height:1.55;
}
.pt-root * {box-sizing:border-box}
.pt-root :is(h2,h3,p) {margin:0}
.pt-root h2 {font-size:22px;font-weight:600}
.pt-root h3 {font-size:16px;font-weight:600}
.pt-root small {font-size:12px;font-weight:400;color:var(--muted);margin-left:8px}
.pt-root strong {font-weight:550}
.pt-root svg {flex:none}
.pt-root p {color:var(--muted);font-size:13px;overflow-wrap:anywhere}
.pt-root :is(button,input,textarea) {font:inherit;color:inherit;margin:0;accent-color:var(--blue)}
.pt-root :is(input:not([type=checkbox],[type=radio]),textarea) {
  padding:7px 10px;border:1px solid var(--line);background:var(--paper);border-radius:8px;min-width:0;width:100%;
}
.pt-root :focus-visible {outline:2px solid var(--blue);outline-offset:1px}
.pt-root button {
  display:inline-flex;align-items:center;justify-content:center;gap:6px;font-size:13px;
  border:1px solid transparent;border-radius:8px;padding:0 10px;min-height:32px;background:none;cursor:pointer;
}
.pt-root button[aria-label] {padding:0;min-width:28px;min-height:28px;color:var(--muted)}
.pt-root button:disabled {opacity:.55;cursor:default}
.pt-root button:enabled:hover {background:var(--shade);color:var(--blue)}
.pt-root .pt-outline {border-color:var(--line)}
.pt-root .pt-primary,.pt-root .pt-delete {background:var(--blue);color:white;padding:0 14px}
.pt-root .pt-delete {background:var(--red)}
.pt-root :is(.pt-primary,.pt-delete):enabled:hover {background:var(--blue);color:white;filter:brightness(.95)}
.pt-root .pt-delete:enabled:hover {background:var(--red)}
.pt-root [role=alert],.pt-root .pt-danger {color:var(--red)}
.pt-root [role=alert] {margin:12px 0}
.pt-page {width:100%;max-width:1420px;padding:calc(28px + var(--dsh-frame-top-clearance,0px)) clamp(16px,4cqw,44px) 48px;margin:auto}
.pt-line,.pt-toolbar,.pt-actions,.pt-tabs,.pt-nav,.pt-search {display:flex;align-items:center;gap:8px}
.pt-line {justify-content:space-between}
.pt-top {margin-bottom:26px;flex-wrap:wrap}
.pt-toolbar {margin-bottom:16px;gap:12px;flex-wrap:wrap}
.pt-sync {border-block:1px solid var(--line);padding:12px 0}
.pt-questions,.pt-questions strong {display:flex;align-items:center;gap:8px}
.pt-questions {flex-wrap:wrap;font-size:13px}
.pt-questions strong {gap:5px;margin-right:4px}
.pt-questions strong svg {color:var(--blue)}
.pt-questions .pt-question {max-width:100%;min-height:29px;background:var(--tint);color:var(--blue);border-radius:16px;padding:4px 12px}
.pt-question span {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-questions .pt-question:enabled:hover {border-color:var(--blue);background:var(--tint)}
.pt-questions .pt-sync-config {margin-left:auto;color:var(--muted);padding:0 6px}
.pt-sync p {margin:6px 0 0;font-size:12px}
.pt-root dialog:has(.pt-sync-form) {width:min(600px,94vw)}
.pt-sync-form textarea {line-height:1.6}
.pt-sync-form small {margin:0}
.pt-tabs {gap:0;background:var(--shade);padding:3px;border-radius:9px}
.pt-tabs button {padding:0 17px;min-height:27px;color:var(--muted);border-radius:6px}
.pt-tabs button[aria-pressed=true] {background:var(--paper);color:var(--blue);box-shadow:0 1px 4px #0001;font-weight:600}
.pt-nav {margin-left:auto;gap:4px}
.pt-nav label {position:relative;font-size:14px;font-weight:550}
.pt-nav input {position:absolute;opacity:0;inset:0;height:100%;cursor:pointer}
.pt-nav input::-webkit-calendar-picker-indicator {position:absolute;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.pt-nav label:focus-within {outline:2px solid var(--blue);border-radius:4px}
.pt-day-range {border:1px solid var(--line);border-radius:12px;padding:12px 16px 16px;margin-bottom:16px;font-size:13px}
.pt-day-range .pt-line span {color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
.pt-scale-scroll,.pt-month-scroll {overflow-x:auto}
.pt-scale {min-width:576px;padding:10px 14px 0}
.pt-ticks {display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin:0 -14px 4px;font-variant-numeric:tabular-nums}
.pt-week-ticks {display:grid;grid-template-columns:repeat(7,1fr);text-align:center;font-size:12px;color:var(--muted);margin-bottom:4px}
.pt-week-ticks [data-today=true] {color:var(--blue);font-weight:600}
.pt-hours {display:grid;grid-template-columns:repeat(var(--slots),minmax(0,1fr));height:36px;border-radius:6px;overflow:hidden;
  background:repeating-linear-gradient(90deg,var(--line) 0 1px,transparent 1px calc(100% / var(--slots))),var(--shade)}
.pt-hours>* {grid-row:1;pointer-events:none}
.pt-hours>span {display:grid;place-items:center;z-index:2;color:var(--muted);font-size:11px}
.pt-hours>span:nth-child(odd):not(:first-child) {border-left:1px solid var(--line)}
.pt-hours>span[data-selected=true] {color:var(--blue);font-weight:600}
.pt-hours.pt-pick>i {height:100%;margin:0}
.pt-month-scroll {border:1px solid var(--line);border-radius:12px}
.pt-calendar {min-width:560px}
.pt-weekdays,.pt-week-row {display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}
.pt-weekdays {text-align:center;background:var(--shade);color:var(--muted);padding:9px 0;font-size:12px}
.pt-week-row {grid-template-rows:32px repeat(3,23px) 21px;border-top:1px solid var(--line)}
.pt-week-row .pt-cell {grid-row:1/-1;padding:5px 7px;align-items:flex-start;flex-direction:column;
  justify-content:space-between;font-size:12px;border-radius:0;border:0;color:var(--muted)}
.pt-cell+.pt-cell {border-left:1px solid var(--line)}
.pt-cell:nth-child(n+6):nth-child(-n+7) {background:color-mix(in srgb,var(--ink) 2%,var(--paper))}
.pt-cell b {display:grid;place-content:center;width:23px;height:23px;border-radius:50%;font-weight:550}
.pt-cell[data-today=true] b {background:var(--blue);color:#fff}
.pt-cell:enabled span {font-size:11px;color:var(--blue)}
.pt-week-row .pt-day-add[aria-label] {grid-row:1;align-self:center;justify-self:end;position:relative;
  margin-right:5px;min-height:23px;min-width:23px;color:var(--muted);opacity:.55}
.pt-week-row .pt-day-add:is(:hover,:focus-visible) {color:var(--blue);background:var(--tint);opacity:1}
.pt-week-row .pt-event {position:relative;min-height:0;min-width:0;justify-content:flex-start;z-index:1;
  border:0;border-left:3px solid var(--dot);border-radius:5px;padding:0 5px;margin:1px 3px;color:var(--ink);font-size:12px;
  background:color-mix(in srgb,var(--dot) 16%,var(--paper))}
.pt-week-row .pt-event:hover {background:color-mix(in srgb,var(--dot) 28%,var(--paper));color:var(--ink)}
.pt-event,.pt-bar {overflow:hidden}
.pt-event span,.pt-bar span {display:block;min-width:0;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
.pt-event.pt-done span {text-decoration:line-through;color:var(--muted)}
.pt-event[data-before=true] {margin-left:0;border-left:0;border-top-left-radius:0;border-bottom-left-radius:0}
.pt-event[data-after=true] {margin-right:0;border-top-right-radius:0;border-bottom-right-radius:0}
.pt-root .pt-read {display:grid;grid-template-columns:minmax(0,1fr);width:100%;text-align:left;
  padding:12px;overflow-wrap:anywhere;border:1px solid var(--line)}
.pt-day-item {display:flex;align-items:center;gap:10px}
.pt-day-item+.pt-day-item {margin-top:8px}
.pt-day-item .pt-read {min-width:0;flex:1}
.pt-read>span:not(.pt-line) {color:var(--muted);white-space:pre-wrap}
.pt-read .pt-line span {font-size:12px;color:var(--muted);white-space:nowrap}
.pt-read .pt-line span::before {content:'';display:inline-block;border-radius:50%;width:7px;height:7px;background:var(--dot);margin-right:5px}
.pt-timeline {--fixed:clamp(218px,25cqw,300px);--cell:58px}
.pt-filters {display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 14px}
.pt-filters button {min-height:28px;color:var(--muted);padding:0 9px}
.pt-filters button[aria-pressed=true] {background:var(--tint);color:var(--blue);font-weight:550}
.pt-filters button span {font-size:12px;font-variant-numeric:tabular-nums}
.pt-filters i {background:var(--dot);border-radius:50%;width:7px;height:7px}
.pt-scroll {overflow:auto;max-height:max(280px,calc(100dvh - 260px));border:1px solid var(--line);border-radius:12px;isolation:isolate}
.pt-sheet {min-width:calc(var(--fixed) + var(--days) * var(--cell))}
.pt-row {display:grid;grid-template-columns:var(--fixed) minmax(0,1fr);--row:var(--paper)}
.pt-row+.pt-row {border-top:1px solid var(--line)}
.pt-row:hover:not(.pt-cal) {--row:color-mix(in srgb,var(--blue) 3%,var(--paper))}
.pt-fixed {display:flex;align-items:center;position:sticky;left:0;z-index:2;background:var(--row);padding:12px 14px;box-shadow:1px 0 var(--line)}
.pt-grid {display:grid;grid-template-columns:repeat(var(--days),minmax(0,1fr));background:var(--row)}
.pt-grid>* {grid-row:1}
.pt-grid>i {border-left:1px solid var(--line)}
.pt-halves {grid-template-columns:repeat(14,minmax(0,1fr))}
.pt-halves>i::after {content:'';display:block;margin-left:50%;height:100%;border-left:1px dashed var(--line)}
.pt-grid>.pt-weekend {background:color-mix(in srgb,var(--ink) 3%,var(--row))}
.pt-grid>.pt-today {background:var(--tint);color:var(--blue)}
.pt-cal {position:sticky;top:0;z-index:3;--row:var(--shade);color:var(--muted);font-size:13px;box-shadow:0 1px var(--line)}
.pt-cal button {flex-direction:column;gap:2px;padding:7px 0;border:0;border-left:1px solid var(--line);border-radius:0;font-size:11px}
.pt-cal button b {display:grid;place-content:center;font-size:13px;line-height:22px;font-weight:550;width:22px;border-radius:50%;color:var(--ink)}
.pt-cal button.pt-today b {background:var(--blue);color:white}
.pt-cal button:enabled:hover {background:var(--tint)}
.pt-fixed .pt-card-title {width:100%}
.pt-fixed .pt-edit {text-align:left;display:block;flex:1;min-width:0;padding:0;border:0}
.pt-fixed .pt-edit:enabled:hover {background:none}
.pt-fixed .pt-edit strong,.pt-fixed .pt-dates {display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pt-dates {display:block;color:var(--muted);font-size:12px;margin-top:4px;font-variant-numeric:tabular-nums}
.pt-timeline .pt-bar[aria-label],.pt-pick>i {
  min-width:0;min-height:26px;align-self:center;z-index:1;justify-content:flex-start;margin:0 3px;
  border-radius:6px;background:color-mix(in srgb,var(--dot) 21%,var(--paper));color:var(--ink);
  border:1px solid color-mix(in srgb,var(--dot) 35%,var(--paper));border-left:3px solid var(--dot);
}
.pt-timeline .pt-bar {justify-self:stretch}
.pt-bar span {padding:0 min(6px, 8%);font-size:12px}
.pt-timeline .pt-bar[data-before=true] {margin-left:0;border-left:0;border-top-left-radius:0;border-bottom-left-radius:0}
.pt-timeline .pt-bar[data-after=true] {margin-right:0;border-right:0;border-top-right-radius:0;border-bottom-right-radius:0}
.pt-timeline .pt-bar:enabled:hover {background:color-mix(in srgb,var(--dot) 32%,var(--paper));color:var(--ink)}
.pt-pick {touch-action:pan-y;cursor:crosshair;user-select:none;--dot:var(--blue)}
.pt-pick:hover {background-color:var(--tint)}
.pt-empty-msg {text-align:center;padding:24px 8px}
.pt-root dialog label.pt-timed {display:flex;align-items:center;gap:8px}
.pt-heading {margin:26px 0 14px}
.pt-search {border-radius:8px;color:var(--muted);background:var(--shade);padding:0 10px;width:min(44%,200px)}
.pt-search input[type=search] {background:none;padding:6px 0;border:0;font-size:13px;color:var(--ink)}
.pt-search:focus-within {outline:1px solid var(--blue)}
.pt-search input:focus-visible {outline:0}
.pt-board {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:start}
.pt-column {display:grid;gap:10px;border-radius:12px;padding:10px 12px 12px;background:var(--shade);min-width:0;--dot:#969fae}
.pt-column>.pt-line {padding-left:4px}
.pt-column>.pt-line strong::before,.pt-status::before {content:'';display:inline-block;width:8px;height:8px;background:var(--dot,#969fae);border-radius:50%;margin-right:8px}
.pt-todo {--dot:#8a97ac}
.pt-doing {--dot:var(--blue)}
.pt-done,.pt-status[data-state=connected] {--dot:var(--green)}
.pt-status[data-state=failed] {--dot:var(--red)}
.pt-status::before {margin-right:2px;width:7px;height:7px}
.pt-status {font-size:13px;color:var(--muted)}
.pt-column>p {text-align:center;padding:12px}
.pt-root .pt-empty {border:1px dashed var(--line);color:var(--muted);min-height:65px}
.pt-card {min-width:0;background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:14px 14px 9px}
.pt-card:hover {border-color:color-mix(in srgb,var(--blue) 35%,var(--line))}
.pt-card-title {display:flex;gap:10px;align-items:center}
.pt-start {--action:var(--blue)}
.pt-finish {--action:var(--green)}
.pt-root .pt-action[aria-label] {flex:none;height:28px;gap:4px;padding:0 8px;border-radius:7px;font-size:12px;
  color:var(--action);background:color-mix(in srgb,var(--action) 10%,var(--paper))}
.pt-start svg {fill:currentColor}
.pt-finish svg {stroke-width:2.5}
.pt-root .pt-action:enabled:hover {background:var(--action);color:white}
.pt-card .pt-edit {display:block;flex:1;min-width:0;min-height:22px;padding:0;text-align:left;overflow-wrap:anywhere;font-size:14px;border:0}
.pt-card .pt-edit:enabled:hover {background:none}
.pt-card .pt-edit p {margin-top:6px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:pre-wrap}
.pt-card-title[data-done=true] strong {color:var(--muted);text-decoration:line-through}
.pt-root dialog {
  box-sizing:border-box;margin:auto;position:fixed;inset:0;width:min(450px,94vw);max-height:90vh;overflow:auto;
  padding:22px 24px;border-radius:16px;background:var(--paper);color:var(--ink);border:1px solid var(--line);box-shadow:0 18px 64px #0002;
}
.pt-root dialog::backdrop {background:rgba(15,22,32,.3)}
.pt-root dialog .pt-heading {margin:0 0 20px}
.pt-root dialog form:not([hidden]) {display:grid;gap:14px}
.pt-root dialog label {font-size:13px;display:grid;gap:6px;min-width:0}
.pt-root .pt-choices {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;
  margin:0;padding:0;border:0;min-width:0;font-size:13px}
.pt-choices legend {padding:0;margin-bottom:6px}
.pt-root dialog .pt-choices label {display:flex;justify-content:center;align-items:center;cursor:pointer;
  min-height:36px;border:1px solid var(--line);border-radius:8px}
.pt-choices input[type=radio] {appearance:auto;width:14px;height:14px;cursor:pointer}
.pt-root dialog .pt-choices label:has(:checked) {border-color:var(--blue);background:var(--tint);color:var(--blue)}
.pt-root dialog textarea {resize:vertical}
.pt-root dialog>.pt-line+p,.pt-root dialog>p {margin:12px 0}
.pt-fields {display:grid;grid-template-columns:1fr 1fr;gap:12px}
.pt-root dialog .pt-actions {justify-content:flex-end;margin-top:12px}
.pt-actions .pt-danger {margin-right:auto;padding:0}
.pt-setting {border-top:1px solid var(--line);padding:16px 0}
.pt-setting input[role=switch] {appearance:none;flex:none;background:#969fae;cursor:pointer;width:36px;height:21px;border:0;border-radius:14px;padding:3px}
.pt-setting input[role=switch]::before {content:'';display:block;height:15px;width:15px;border-radius:100%;background:white}
.pt-setting input[role=switch]:checked {background:var(--blue)}
.pt-setting input[role=switch]:checked::before {transform:translateX(15px)}
@container (max-width:730px) {
  .pt-board {grid-template-columns:minmax(0,1fr)}
  .pt-column {gap:8px}
  .pt-root .pt-empty {min-height:42px}
  .pt-timeline {--fixed:188px}
  .pt-fixed .pt-action[aria-label] {padding:0}
  .pt-fixed .pt-action span {display:none}
  .pt-filters {gap:2px}
  .pt-filters button {padding:0 6px}
  .pt-toolbar {gap:6px}
  .pt-tabs button {padding:0 11px}
}
@container (max-width:490px) {
  .pt-toolbar {justify-content:space-between}
  .pt-nav {order:1;width:100%;justify-content:space-between}
  .pt-top {margin-bottom:16px}
  .pt-root h2 {font-size:18px}
  .pt-actions {gap:4px}
  .pt-actions button {padding:0 8px}
  .pt-timeline {--fixed:150px}
  .pt-fixed {padding:10px 8px}
  .pt-fixed .pt-card-title {gap:5px}
}
`

    return {
      inject: ['slots', 'sessions', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => {
          const tag = document.createElement('style')
          tag.dataset.plugin = '@local/dsh-plugin-task'
          tag.textContent = css
          document.head.appendChild(tag)
          return () => tag.remove()
        }, 'personal tasks: styles')
        const ask = (question, period) => askAI(ctx, question, period)
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: ID }, () => h(Board, { ask })))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: ID, label: () => '任务管理', order: 20,
        }, ({ size }) => icon('tasks', size)))
      },
    }
  },
})
