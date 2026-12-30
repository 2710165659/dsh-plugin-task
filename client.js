window.__ModuleLoader__.load({
  id: '@local/dsh-plugin-task',
  factory(require) {
    const { createElement: h, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = require('react')
    const ID = 'personal-tasks'
    const ROUTE = '/personal-tasks'
    const columns = { todo: '待办', done: '已完成' }
    const modes = { list: '清单', month: '日历' }
    const icons = {
      tasks: 'M3 6l2 2 4-5 M12 6h9 M3 14l2 2 4-5 M12 14h9 M3 21h18',
      grip: 'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1',
      plus: 'M12 5v14 M5 12h14',
      finish: 'M4 12.5 9.5 18 20 6.5',
      left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', close: 'M6 6l12 12 M6 18L18 6',
      settings: 'M4 7h4m4 0h8M4 17h8m4 0h4 M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
      plug: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v3',
      spark: 'M10 4Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 4Z M19 2v6 M16 5h6',
      history: 'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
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
      else d.setDate(d.getDate() + delta * (mode === 'week' || mode === 'list' ? 7 : 1))
      return iso(d)
    }
    function range(key, mode) {
      const d = asDate(key)
      const yearMonth = d.getFullYear() + '年' + (d.getMonth() + 1) + '月'
      if (mode === 'month') {
        const from = move(key, 'month', 0)
        return { from, to: move(move(key, 'month', 1), 'day', -1), label: yearMonth }
      }
      if (mode === 'week' || mode === 'list') {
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
      if (!item.startDate) return '未排期'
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

    const restartHint = '任务页面与后台版本不一致，请完全退出 DeepSeek Harness Desktop 后重新打开。'
    async function request(path, body) {
      const options = body ? { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body) } : { cache: 'no-store' }
      const timeout = ['assistant_create', 'assistant_workspace'].includes(body?.action) ? 30000 : 10000
      const response = await fetch(ROUTE + path, { ...options, signal: AbortSignal.timeout(timeout) })
      const value = await response.json().catch(() => null)
      if (value?.error === '操作或参数无效' || (response.ok && !body && value?.taskApi !== 12)) {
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

    function entryText(item) {
      return item ? [item.title, item.note].filter(Boolean).join('\n') : ''
    }

    function splitEntry(text) {
      const [first, ...rest] = text.split(/\r\n?|\n/)
      return { title: first.trim(), note: rest.join('\n').trim() }
    }

    function validateEntry(input) {
      const { title, note } = splitEntry(input.value)
      input.setCustomValidity(!title ? '请在第一行填写标题' : title.length > 160 ? '标题最多 160 个字符'
        : note.length > 4000 ? '内容最多 4000 个字符' : '')
    }

    function entryField(item) {
      return h('label', null, '任务内容', h('textarea', { name: 'text', rows: 5, required: true,
        autoFocus: true, defaultValue: entryText(item), placeholder: '第一行是标题，换行补充内容',
        onInput: e => validateEntry(e.currentTarget) }))
    }

    function DateGrid({ start, end, choose, busy }) {
      const [month, setMonth] = useState(start.slice(0, 7) + '-01')
      const [preview, setPreview] = useState(null)
      const anchor = useRef(null)
      const first = range(month, 'week').from
      const days = daysIn({ from: first, to: range(range(month, 'month').to, 'week').to })
      const rows = days.length / 7
      const [from, to] = preview || [start, end]
      const today = iso(new Date())
      function pick(e) {
        const box = e.currentTarget.getBoundingClientRect()
        const col = Math.min(6, Math.max(0, Math.floor((e.clientX - box.left) * 7 / box.width)))
        const row = Math.min(rows - 1, Math.max(0, Math.floor((e.clientY - box.top) * rows / box.height)))
        return days[row * 7 + col]
      }
      const bounds = (a, b) => a < b ? [a, b] : [b, a]
      const owns = e => anchor.current?.id === e.pointerId
      function cancel(e) {
        if (!owns(e)) return
        anchor.current = null
        setPreview(null)
      }
      const handlers = {
        onPointerDown(e) {
          if (busy || e.button !== 0 || !e.isPrimary) return
          const day = pick(e)
          e.currentTarget.setPointerCapture(e.pointerId)
          anchor.current = { id: e.pointerId, day: e.shiftKey ? start : day }
          setPreview(bounds(anchor.current.day, day))
        },
        onPointerMove(e) {
          if (owns(e)) setPreview(bounds(anchor.current.day, pick(e)))
        },
        onPointerUp(e) {
          if (!owns(e)) return
          const selected = bounds(anchor.current.day, pick(e))
          cancel(e)
          if (!busy) choose(...selected)
        },
        onLostPointerCapture: cancel, onPointerCancel: cancel,
      }
      return h('section', { className: 'pt-date-grid', 'aria-label': '拖选起止日期' },
        h('div', { className: 'pt-line pt-date-caption' },
          h('strong', null, from === to ? from : from + ' 至 ' + to),
          h('small', null, '拖选日期 · Shift 点击延长')),
        h('div', { className: 'pt-date-nav' },
          button('上个月', 'left', () => setMonth(move(month, 'month', -1)), { disabled: busy }),
          h('input', { type: 'month', 'aria-label': '切换月份', value: month.slice(0, 7), disabled: busy,
            onChange: e => { if (/^[1-9]\d{3}-\d{2}$/.test(e.target.value)) setMonth(e.target.value + '-01') } }),
          button('下个月', 'right', () => setMonth(move(month, 'month', 1)), { disabled: busy })),
        h('div', { className: 'pt-weekdays' }, Array.from('一二三四五六日', d => h('span', { key: d }, d))),
        h('div', { className: 'pt-date-cells', ...handlers }, days.map(day =>
          h('button', { type: 'button', key: day, title: day, disabled: busy,
            'data-outside': day.slice(0, 7) !== month.slice(0, 7), 'data-today': day === today,
            'aria-pressed': day >= from && day <= to, 'data-endpoint': day === from || day === to,
            onClick: e => { if (e.detail === 0) choose(...bounds(e.shiftKey ? start : day, day)) } },
          Number(day.slice(-2))))))
    }

    function TimeGrid({ startTime, endTime, overnight, choose, busy }) {
      const { selection, handlers } = useDragRange(48, busy, (first, after) => {
        if (after === null) {
          first = Math.min(first, 47)
          after = first + 1
        }
        if (first === 0 && after === 48) return choose('00:00', '23:59', false)
        choose(slotTime(first), slotTime(after % 48), after === 48)
      }, true)
      const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
      const start = selection ? selection[0] * 30 : minutes(startTime)
      const end = selection ? selection[1] * 30 : overnight && endTime === '00:00' ? 1440 : minutes(endTime)
      function band(a, b) {
        return h('i', { key: a, style: { left: a / 14.4 + '%', width: (b - a) / 14.4 + '%' } })
      }
      function clockInput(isEnd) {
        const value = isEnd ? endTime : startTime
        const label = isEnd ? '结束时间' : '开始时间'
        const fullDay = selection?.[0] === 0 && selection[1] === 48
        return h('input', { type: 'time', 'aria-label': label, title: label, step: 60, required: true,
          disabled: busy, value: fullDay && isEnd ? '23:59' : selection ? slotTime(selection[isEnd ? 1 : 0] % 48) : value,
          onChange: e => {
            const time = e.target.value
            if (isEnd) choose(startTime, time, time === '00:00')
            else choose(time, endTime, overnight && endTime === '00:00')
          } })
      }
      return h('div', { className: 'pt-time-grid' },
        h('div', { className: 'pt-line' }, h('span', null, '拖选时间 · 每格 30 分钟'),
          h('span', { className: 'pt-time-inputs' }, clockInput(false), '–', clockInput(true))),
        h('div', { className: 'pt-hours pt-time-track', style: { '--slots': 48 }, ...handlers },
          (selection || (startTime && endTime)) && (end >= start ? band(start, end) : [band(start, 1440), band(0, end)])),
        h('div', { className: 'pt-ticks' }, Array.from({ length: 9 }, (_, i) => h('span', { key: i }, pad(i * 3)))))
    }

    function Editor({ item, date, until, times, status, close, submit, busy, error }) {
      const [deleting, setDeleting] = useState(false)
      const [startDate, setStart] = useState(item?.startDate || date)
      const [endDate, setEnd] = useState(item?.endDate || until || date)
      const [startTime, setStartTime] = useState(item?.startTime || times?.startTime || '00:00')
      const [endTime, setEndTime] = useState(item?.endTime || times?.endTime || '23:59')
      const midnight = endTime === '00:00' && startDate < endDate
      const visibleEnd = midnight ? move(endDate, 'day', -1) : endDate
      const invalid = startDate > endDate || (startDate === endDate && startTime && endTime && startTime >= endTime)
      const preferred = item?.status || status || 'todo'
      function save(e) {
        e.preventDefault()
        if (invalid) return
        const form = new FormData(e.currentTarget)
        const args = {
          ...splitEntry(form.get('text')), status: e.nativeEvent?.submitter?.value || preferred,
          startDate, endDate, startTime, endTime,
        }
        if (item) Object.assign(args, { id: item.id, version: item.version })
        submit(item ? 'update_task' : 'create_task', args, close)
      }
      return h(Modal, { title: deleting ? '删除任务' : item ? '编辑任务' : '新建任务', close, busy },
        h('form', { onSubmit: save, hidden: deleting },
          entryField(item),
          h(DateGrid, { start: startDate, end: visibleEnd, busy,
            choose: (from, to) => { setStart(from); setEnd(midnight ? move(to, 'day', 1) : to) } }),
          h(TimeGrid, { startTime, endTime, overnight: endDate > startDate, busy,
            choose: (from, to, untilMidnight) => {
              setStartTime(from)
              setEndTime(to)
              setEnd(untilMidnight ? move(visibleEnd, 'day', 1) : visibleEnd)
            } }),
          midnight &&
            h('p', null, '任务截至 ' + move(endDate, 'day', -1) + ' 24:00，不占用次日。'),
          invalid && h('p', { role: 'alert' }, '结束时间必须晚于开始时间'),
          h('div', { className: 'pt-actions pt-save' },
            item && h('button', { type: 'button', className: 'pt-danger', disabled: busy,
              onClick: () => setDeleting(true) }, '删除任务'),
            Object.entries(columns).map(([key, label]) => h('button', { key, type: 'submit', value: key,
              className: 'pt-' + key, disabled: busy || invalid },
            (item ? '保存为' : '添加') + label)))),
        deleting && h('div', null, h('p', null, '确认删除「' + item.title + '」？'),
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
    function Settings({ mcp, assistant, defaultPrompt, close, submit, busy, error }) {
      const [draft, setDraft] = useState(null)
      const { enabled, state, count } = mcp
      const retry = enabled && ['failed', 'closed'].includes(state)
      const prompt = draft ?? assistant?.prompt
      const original = defaultPrompt ?? assistant?.prompt
      return h(Modal, { title: '任务管理设置', close, busy },
        h('div', { className: 'pt-settings' },
          h('div', { className: 'pt-setting' },
            h('span', { className: 'pt-setting-icon' }, icon('plug', 18)),
            h('strong', null, '全局 MCP'),
            retry ? h('button', { type: 'button', className: 'pt-setting-link', disabled: busy,
              title: states[state], onClick: () => submit('retry', {}) }, '重新连接')
              : enabled && state && h('span', { className: 'pt-status', role: 'status', 'data-state': state,
                title: count ? count + ' 个工具' : undefined }, states[state] || state),
            h('input', { type: 'checkbox', role: 'switch', 'aria-label': '全局 MCP', checked: enabled, disabled: busy,
              onChange: () => submit('mcp', { enabled: !enabled }) })),
          assistant && h('form', { className: 'pt-prompt-editor', onSubmit(e) {
            e.preventDefault()
            submit('assistant_settings', { prompt }, close)
          } },
          h('div', { className: 'pt-setting' },
            h('span', { className: 'pt-setting-icon' }, icon('spark', 18)),
            h('strong', { id: 'pt-prompt-label' }, '助手提示词')),
          h('textarea', { name: 'prompt', rows: 9, maxLength: 8000, value: prompt, readOnly: busy,
            'aria-labelledby': 'pt-prompt-label', onChange: e => setDraft(e.target.value) }),
          h('div', { className: 'pt-actions' },
            h('button', { type: 'button', className: 'pt-restore', disabled: busy || prompt === original,
              onClick: () => setDraft(original) }, '恢复默认'),
            h('button', { className: 'pt-primary', type: 'submit', disabled: busy || prompt === assistant.prompt }, '保存提示词')))),
        error && h('p', { role: 'alert' }, error))
    }

    function taskAction(item, submit, busy) {
      if (item.status === 'done') return null
      const label = '完成任务 · ' + item.title
      return h('button', { type: 'button', className: 'pt-action pt-finish', disabled: busy,
        title: label, 'aria-label': label,
        onClick: () => submit('update_task', { id: item.id, version: item.version, status: 'done' }) },
      icon('finish', 14), h('span', null, '完成'))
    }

    // Shift local dates without changing the time of day across DST.
    function shiftSchedule(item, days) {
      return { startDate: move(item.startDate, 'day', days), endDate: move(item.endDate, 'day', days),
        startTime: item.startTime, endTime: item.endTime }
    }

    function dayIndex({ left, width }, x) {
      return Math.max(0, Math.min(6, Math.floor((x - left) / width * 7)))
    }

    // Zero-based half-day slots, exclusive end. Clip at week boundaries
    // before rounding the visible endpoints out to morning or afternoon.
    function halfDaySpan(item, days) {
      const span = barSpan(item, days)
      if (!span) return null
      let start = (span[0] - 1) * 2
      let after = (span[1] - 1) * 2
      if (item.startDate >= days[0] && item.startTime >= '12:00') start++
      if (item.endDate <= days.at(-1) && item.endTime > '00:00' && item.endTime <= '12:00') after--
      return [start, after]
    }

    function PlanEditor({ item, submit, close, busy, error }) {
      const [deleting, setDeleting] = useState(false)
      const identity = { id: item.id, version: item.version }
      function save(e) {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        return submit('update_plan', { ...identity, ...splitEntry(form.get('text')) }, close)
      }
      return h(Modal, { title: '编辑待规划条目', close, busy },
        h('form', { onSubmit: save, hidden: deleting },
          entryField(item),
          h('div', { className: 'pt-actions' },
            h('button', { type: 'button', className: 'pt-danger', disabled: busy,
              onClick: () => setDeleting(true) }, '删除'),
            h('button', { type: 'button', disabled: busy, onClick: close }, '取消'),
            h('button', { className: 'pt-primary', type: 'submit', disabled: busy }, '保存'))),
        deleting && h('div', null, h('p', null, '确认删除「' + item.title + '」？'),
          h('div', { className: 'pt-actions' },
            h('button', { disabled: busy, onClick: () => setDeleting(false) }, '返回'),
            h('button', { className: 'pt-delete', disabled: busy,
              onClick: () => submit('delete_plan', identity, close) }, '确认删除'))),
        error && h('p', { role: 'alert' }, error))
    }

    function useResize(days, busy, submit) {
      const active = useRef(null)
      const [preview, setPreview] = useState(null)
      const owns = e => active.current?.pointer === e.pointerId
      function cancel(e) {
        if (!owns(e)) return
        active.current = null
        setPreview(null)
      }
      function resize(e) {
        const { item, edge, grid, x, start, after } = active.current
        if (Math.abs(e.clientX - x) < 4) return item
        const { left, width } = grid.getBoundingClientRect()
        const position = (e.clientX - left) * 14 / width
        // A boundary belongs to the half-day inside the dragged interval.
        if (edge === 'start') {
          const slot = Math.max(0, Math.min(after - 1, Math.floor(position)))
          if (slot === start) return item
          return { ...item, startDate: days[Math.floor(slot / 2)], startTime: slot % 2 ? '12:00' : '00:00' }
        }
        const boundary = Math.min(14, Math.max(start + 1, Math.ceil(position)))
        if (boundary === after) return item
        const end = days[Math.floor((boundary - 1) / 2)]
        if (boundary % 2) return { ...item, endDate: end, endTime: '12:00' }
        // Retain the board's full-day convention and exclusive midnight ends.
        if (item.startTime === '00:00' && item.endTime !== '00:00') return { ...item, endDate: end, endTime: '23:59' }
        return { ...item, endDate: move(end, 'day', 1), endTime: '00:00' }
      }
      const listeners = {
        onPointerMove(e) { if (owns(e)) setPreview(resize(e)) },
        onPointerCancel: cancel, onLostPointerCapture: cancel,
        onPointerUp(e) {
          if (!owns(e)) return
          const { item } = active.current
          const next = resize(e)
          cancel(e)
          if (busy) return
          const changes = {}
          for (const key of ['startDate', 'startTime', 'endDate', 'endTime']) {
            if (item[key] !== next[key]) changes[key] = next[key]
          }
          if (Object.keys(changes).length) return submit('update_task', { id: item.id, version: item.version, ...changes })
        },
      }
      function handle(item, edge) {
        const label = edge === 'start' ? '开始' : '结束'
        return h('i', {
          className: 'pt-resize pt-resize-' + edge,
          title: '拖动调整' + label + '时间，每格半天', draggable: false,
          onClick: e => e.stopPropagation(),
          ...listeners,
          onPointerDown(e) {
            if (busy || !e.isPrimary || e.button !== 0) return
            e.preventDefault()
            const grid = e.currentTarget.closest('.pt-log-grid')
            const [start, after] = halfDaySpan(item, days)
            e.currentTarget.setPointerCapture(e.pointerId)
            active.current = { pointer: e.pointerId, item, edge, grid, x: e.clientX, start, after }
          },
        })
      }
      return { handle, shown: item => preview && item.id === preview.id ? preview : item }
    }

    // Visible order can differ from chronological order after a drag. Track all
    // occupied slots in a row, not just the end of its most recent card.
    function placeBar(lanes, first, after) {
      const mask = ((1 << (after - first)) - 1) << (first - 1)
      let lane = lanes.findIndex(used => !(used & mask))
      if (lane < 0) lane = lanes.length
      lanes[lane] = (lanes[lane] || 0) | mask
      return lane
    }

    // Preview and save use the same day offset, including the day grabbed
    // inside a multi-day card. Only the date highlights clip to the week.
    function listDrop({ item, origin, days, weekOffset, switched }, key) {
      if (key === null || key === 'plans') return { key, item }
      // Hovering already paged to the target week. Releasing on that same
      // arrow must not add another seven days.
      const weeks = typeof key === 'string' && switched !== key ? Number(key) : 0
      const offset = (weekOffset + weeks) * 7 + (typeof key === 'number' ? key - origin : 0)
      const dates = item.kind === 'plan'
        ? { startDate: days[key], endDate: days[key], startTime: '00:00', endTime: '23:59' }
        : shiftSchedule(item, offset)
      const preview = { ...item, ...dates }
      if (item.kind === 'plan') {
        delete preview.kind
        preview.status = 'done'
      }
      const span = typeof key === 'number' ? halfDaySpan(preview, days) : null
      return { key, item: preview, dates, span, weeks, offset }
    }

    // The list owns the drag after the click threshold. The source card can
    // disappear when the next week is loaded without losing pointer capture.
    const weekHoverMs = 1000
    function useListDrag(days, busy, submit, showWeek) {
      const active = useRef(null)
      const ignoreClick = useRef(false)
      const ghost = useRef(null)
      const [drag, setDrag] = useState(null)
      const owns = e => active.current?.pointer === e.pointerId
      function stopTracking() {
        if (active.current?.frame != null) window.cancelAnimationFrame(active.current.frame)
        if (active.current?.timer != null) window.clearTimeout(active.current.timer)
        active.current = null
      }
      useEffect(() => stopTracking, [])
      function cancel(e) {
        if (!owns(e)) return
        stopTracking()
        setDrag(null)
      }
      function hitKey(e) {
        const { root, item } = active.current
        const hit = root.ownerDocument.elementFromPoint(e.clientX, e.clientY)
        const inside = hit && root.contains(hit)
        const grid = inside && hit.closest('.pt-log-grid')?.getBoundingClientRect()
        let key = null
        if (grid) key = dayIndex(grid, e.clientX)
        else if (inside && item.kind !== 'plan') {
          key = hit.closest('.pt-tray') ? 'plans' : hit.closest('.pt-week-transfer')?.dataset.week ?? null
        }
        return key
      }
      function hover(current, key) {
        if (current.timer != null) window.clearTimeout(current.timer)
        current.timer = null
        current.switched = null
        current.drop = listDrop(current, key)
        if (!current.drop.weeks || !showWeek) return
        current.timer = window.setTimeout(() => {
          current.timer = null
          if (active.current !== current || hitKey(current) !== key) return
          const delta = current.drop.weeks
          current.weekOffset += delta
          current.days = current.days.map(day => move(day, 'week', delta))
          current.switched = key
          current.drop = listDrop(current, key)
          setDrag({ item: current.item, drop: current.drop, sourceSpan: current.sourceSpan })
          showWeek(current.days[0])
        }, weekHoverMs)
      }
      function paint() {
        const current = active.current
        if (!current) return
        current.frame = null
        const { root, item, clientX, clientY, dx, dy, width, drop: previous } = current
        const key = hitKey(current)
        if (previous?.key !== key) hover(current, key)
        // Move the original-size copy continuously. Only the date highlights
        // and caption change in whole-day steps, without snapping the pointer.
        if (ghost.current) {
          const box = root.getBoundingClientRect()
          if (!previous) ghost.current.style.width = width + 'px'
          ghost.current.style.transform = 'translate3d(' + (clientX - box.left - dx) + 'px,' +
            (clientY - box.top - dy) + 'px,0)'
        }
        if (previous !== current.drop) setDrag({ item, drop: current.drop, sourceSpan: current.sourceSpan })
      }
      function source(item, click) {
        return {
          draggable: false,
          onPointerDown(e) {
            if (busy || active.current || !e.isPrimary || e.button !== 0) return
            const root = e.currentTarget.closest('.pt-list')
            const grid = e.currentTarget.closest('.pt-log-grid')
            const origin = grid && dayIndex(grid.getBoundingClientRect(), e.clientX)
            ignoreClick.current = false
            e.currentTarget.setPointerCapture(e.pointerId)
            const rect = e.currentTarget.getBoundingClientRect()
            active.current = { pointer: e.pointerId, root, item, origin, days, weekOffset: 0, x: e.clientX, y: e.clientY,
              sourceSpan: grid && halfDaySpan(item, days),
              dx: e.clientX - rect.left, dy: e.clientY - rect.top, width: rect.width }
          },
          onClick(e) {
            if (ignoreClick.current && e.detail !== 0) return
            click()
          },
        }
      }
      const listeners = {
        onPointerMove(e) {
          if (!owns(e)) return
          const current = active.current
          if (!ignoreClick.current) {
            if (Math.hypot(e.clientX - current.x, e.clientY - current.y) < 5) return
            ignoreClick.current = true
            current.root.setPointerCapture(e.pointerId)
          }
          current.clientX = e.clientX
          current.clientY = e.clientY
          if (current.frame == null) current.frame = window.requestAnimationFrame(paint)
        },
        onPointerCancel: cancel,
        onLostPointerCapture(e) {
          // Ignore the card releasing its capture to the list.
          if (!ignoreClick.current || e.target === e.currentTarget) cancel(e)
        },
        onPointerUp(e) {
          if (!owns(e)) return
          const current = active.current
          const { item } = current
          const { key, dates, weeks, offset } = ignoreClick.current ? listDrop(current, hitKey(e)) : { key: null }
          cancel(e)
          if (busy || key === null) return
          const identity = { id: item.id, version: item.version }
          if (key === 'plans') return submit('unplan_task', identity)
          if (item.kind === 'plan') return submit('complete_on', { ...identity, date: dates.startDate })
          if (!offset) return
          return submit('update_task', { ...identity, ...dates }, weeks && showWeek ? () => {
            showWeek(move(current.days[0], 'week', weeks))
            return 'navigated'
          } : undefined)
        },
      }
      const span = drag?.drop.span
      function target(key) {
        const over = span && typeof key === 'number'
          ? key * 2 < span[1] && key * 2 + 2 > span[0] : drag?.drop.key === key
        return { 'data-drop': over || undefined }
      }
      return { source, listeners, ghost, dragging: drag?.item, preview: drag?.drop.item,
        sourceSpan: drag?.sourceSpan, hovering: drag?.drop.weeks, span, target }
    }

    function WeeklyList({ plans, tasks, period, today, open, add, edit, busy, query, submit, planDraft, showWeek }) {
      const days = daysIn(period)
      const drag = useListDrag(days, busy, submit, showWeek)
      const sourceSpan = drag.sourceSpan
      const compactPreview = sourceSpan && sourceSpan[1] === sourceSpan[0] + 1
      const clipped = drag.span && (drag.preview.startDate < period.from || lastDay(drag.preview) > period.to)
      const resize = useResize(days, busy, submit)
      const { selection, handlers } = useDragRange(14, busy, (start, after) => {
        const begin = days[Math.floor(start / 2)]
        if (after === null) return add('todo', begin, begin)
        const last = days[Math.floor((after - 1) / 2)]
        if (start % 2 === 0 && after % 2 === 0) return add('todo', begin, last)
        add('todo', begin, after % 2 ? last : move(last, 'day', 1), {
          startTime: start % 2 ? '12:00' : '00:00', endTime: after % 2 ? '12:00' : '00:00',
        })
      })
      const half = i => weekday(days[Math.floor(i / 2)]) + halfName(i)
      const lanes = []
      const occupied = new Set()
      const bars = []
      for (const item of tasks) {
        const shown = resize.shown(item)
        const span = halfDaySpan(shown, days)
        if (!span) continue
        const [start, after] = span
        const lane = placeBar(lanes, start + 1, after + 1)
        for (let i = start; i < after; i++) occupied.add(Math.floor(i / 2))
        const compact = after === start + 1
        bars.push(h('div', { key: item.id, className: 'pt-log-item pt-' + item.status, 'data-half': compact,
          style: { gridRow: lane + 2, gridColumn: (start + 1) + ' / ' + (after + 1) } },
          card(shown, compact ? halfName(start) : null),
          shown.startDate >= period.from && resize.handle(item, 'start'),
          lastDay(shown) <= period.to && resize.handle(item, 'end')))
      }
      function addPlan(e) {
        if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent?.isComposing || e.keyCode === 229) return
        e.preventDefault()
        const input = e.currentTarget
        if (busy || e.repeat || !input.value.trim()) return
        validateEntry(input)
        if (!input.reportValidity()) return
        return submit('create_plan', splitEntry(input.value), saved => {
          input.value = ''
          if (saved && input.dataset) input.dataset.createdPlan = saved.id
          if (planDraft) planDraft.current = ''
        })
      }
      function cardContent(item, caption) {
        const plan = item.kind === 'plan'
        return [
          plan && icon('grip', 15),
          h('span', null, h('span', { className: 'pt-entry-text' }, entryText(item)),
            !plan && h('small', null, caption || schedule(item))),
        ]
      }
      function card(item, caption) {
        const plan = item.kind === 'plan'
        return h('button', { key: item.id, type: 'button', className: 'pt-list-card', disabled: busy,
          'data-moving': drag.dragging?.id === item.id,
          ...drag.source(item, () => plan ? open({ plan: true, item }) : edit(item)),
          title: [entryText(item), !plan && columns[item.status] + ' · ' + schedule(item)].filter(Boolean).join('\n') },
          ...cardContent(item, caption))
      }
      function transferWeek(delta) {
        const label = delta < 0 ? '移到上一周' : '移到下一周'
        return h('div', { className: 'pt-week-transfer', 'data-week': delta, 'data-hovering': drag.hovering === delta,
          ...drag.target(String(delta)) }, icon(delta < 0 ? 'left' : 'right'), label)
      }
      return h('div', { className: 'pt-list', 'data-dragging': !!drag.dragging, ...drag.listeners },
        h('div', { className: 'pt-list-left' },
          h('section', { className: 'pt-tray', 'aria-label': '待规划', ...drag.target('plans') },
            h('div', { className: 'pt-line' }, h('strong', null, '待规划', h('small', null, plans.length))),
            plans.length ? h('div', { className: 'pt-stack' }, plans.map(item => card(item))) : query && h('p', null, '没有匹配的条目'),
            h('textarea', { className: 'pt-quick', rows: 2, readOnly: busy, 'aria-label': '输入待规划条目',
              defaultValue: planDraft?.current, placeholder: '输入标题，回车添加\nShift + Enter 换行补充内容',
              onInput(e) {
                if (e.currentTarget.dataset) delete e.currentTarget.dataset.createdPlan
                if (planDraft) planDraft.current = e.currentTarget.value
                validateEntry(e.currentTarget)
              },
              onKeyDown: addPlan })),
          h('div', { className: 'pt-transfers', hidden: !drag.dragging || !!drag.dragging.kind },
            transferWeek(-1), transferWeek(1))),
        h('section', { className: 'pt-log', 'aria-label': '按周查看任务' },
          h('div', { className: 'pt-log-grid', ...handlers,
            onPointerDown(e) {
              if (!e.target.closest('.pt-log-item, .pt-log-date')) handlers.onPointerDown(e)
            },
            style: {
            gridTemplateRows: '60px ' + (lanes.length ? 'repeat(' + lanes.length + ',auto) ' : '') + '1fr' } },
          days.map((day, i) => h('div', { key: day, className: 'pt-log-day', 'data-today': day === today,
            style: { gridColumn: (i * 2 + 1) + ' / span 2', gridRow: '1 / -1' }, 'aria-label': day,
            ...drag.target(i) },
          h('button', { type: 'button', className: 'pt-log-date', title: '查看 ' + day + ' 的任务',
            disabled: busy, onClick: () => open({ day }) }, h('strong', null, weekday(day)), h('span', null, short(day))),
          !occupied.has(i) && h('span', null, query ? '无匹配任务' :
            drag.dragging ? (drag.dragging.kind ? '拖入完成' : '移到这里') : '拖选新建'))),
          bars,
          selection && h('div', { className: 'pt-selection', style: {
            left: selection[0] * 100 / 14 + '%', width: (selection[1] - selection[0]) * 100 / 14 + '%',
          } }),
          selection && h('span', { className: 'pt-selection-label', style: {
            left: 'clamp(96px, ' + (selection[0] + selection[1]) * 50 / 14 + '%, 100% - 96px)',
          } }, half(selection[0]), selection[1] > selection[0] + 1 && ' – ' + half(selection[1] - 1)))),
        h('div', { ref: drag.ghost, className: 'pt-drag-ghost', 'aria-hidden': true,
          'data-half': !!compactPreview },
          clipped && h('span', { className: 'pt-drag-dates' }, short(drag.preview.startDate), ' – ', short(lastDay(drag.preview))),
          drag.preview && h('div', { className: 'pt-list-card pt-' + (drag.preview.status || 'plan') },
            ...cardContent(drag.preview, compactPreview ? halfName(sourceSpan[0]) : null))))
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
          const lane = placeBar(lanes, first, after)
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
                const label = (task.startTime && task.startTime !== '00:00' && !continues ? task.startTime + ' ' : '') + task.title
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

    // Local to a single visit. Refresh task contents without changing row order.
    function keepOrder(order, items) {
      for (const { id } of items) if (!order.has(id)) order.set(id, order.size)
      return items.slice().sort((a, b) => order.get(a.id) - order.get(b.id))
    }

    const chatSlot = 'personal-tasks.conversation'
    function taskHistory(catalog) {
      return catalog.ids.map(id => catalog.byId[id])
        .filter(row => row?.origin === 'side' && row.id.startsWith('session-personal-tasks-'))
        .sort((a, b) => b.updatedAt - a.updatedAt)
    }

    function ChatView({ renderSlot }) {
      return renderSlot('conversation.session', { view: 'chat' })
    }

    function NativeChat({ useSession, renderFactorySlot, onIdle }) {
      const running = useSession(s => s.running)
      const blank = useSession(s => s.blank)
      const last = useRef(running)
      useEffect(() => {
        if (last.current && !running) onIdle()
        last.current = running
      }, [running])
      return h('div', { className: 'pt-native' },
        blank && !running && h('div', { className: 'pt-welcome' }, icon('spark', 25),
          h('strong', null, '今天要记录什么？'),
          h('span', null, '输入工作记录、安排任务，或让助手整理本周进展。')),
        renderFactorySlot('conversation.content', {
          variant: 'embedded', phase: 'active', hero: false,
        }, { slots: { views: ChatView } }))
    }

    function useCatalog(source) {
      return useSyncExternalStore(notify => source.subscribe(notify), () => source.getSnapshot())
    }

    // The main slot is unmounted during navigation. Keep at most one native
    // session reference per plugin instance so DSH can retain the composer.
    function releaseChat(page) {
      page.connection?.ref.release()
      delete page.connection
    }

    function BoundChat({ sessions, sessionId, renderSlot, SessionProvider, page, onIdle, period, date }) {
      const saved = page.connection?.id === sessionId ? page.connection : null
      const [held, setHeld] = useState(saved?.opened ? saved.ref : null)
      const [error, setError] = useState('')
      const [attempt, setAttempt] = useState(0)
      useEffect(() => {
        let active = true
        async function retain() {
          if (page.connection?.id !== sessionId) {
            releaseChat(page)
            const ref = sessions.retain(sessionId, { source: 'personalTasks', facets: { conversation: true } })
            page.connection = { id: sessionId, ref }
          }
          const connection = page.connection
          const binding = await connection.ref.ready
          if (!active || connection !== page.connection) return
          const state = binding.session.getSnapshot()
          if (state.openState !== 'open') throw new Error(state.openError?.message || '无法加载对话')
          connection.opened = true
          setHeld(connection.ref)
        }
        retain().catch(e => { if (active) setError(e.message) })
        return () => { active = false }
      }, [sessionId, attempt])
      const [synced, setSynced] = useState(saved?.period || '')
      const key = [date, period.from, period.to].join('/')
      useEffect(() => {
        const connection = page.connection
        if (!connection || connection.period === key) return
        connection.period = ''
        let active = true
        request('', { action: 'assistant_select', args: { sessionId, date, from: period.from, to: period.to } })
          .then(() => {
            if (!active || connection !== page.connection) return
            connection.period = key
            setSynced(key)
          })
          .catch(e => { if (active) setError(e.message) })
        return () => { active = false }
      }, [sessionId, key, attempt])
      if (error) return h('div', { className: 'pt-chat-notice', role: 'alert' }, error,
        h('button', { className: 'pt-chat-btn', onClick() {
          releaseChat(page)
          setHeld(null); setSynced(''); setError(''); setAttempt(attempt + 1)
        } }, '重试'))
      if (!held || synced !== key) return h('div', { className: 'pt-chat-notice' }, '正在加载对话…')
      return h(SessionProvider, { session: held }, renderSlot(chatSlot, { onIdle }))
    }

    function DrawerHandle({ page, setWidth }) {
      const drag = useRef(null)
      const divider = useRef(null)
      useLayoutEffect(() => {
        const handle = divider.current
        const drawer = handle.parentElement
        const shell = drawer.parentElement
        const observer = new ResizeObserver(() => {
          const width = drawer.getBoundingClientRect().width
          const total = shell.getBoundingClientRect().width
          if (total <= 0) return
          handle.setAttribute('aria-valuenow', Math.round(100 * width / total))
          handle.setAttribute('aria-valuetext', Math.round(width) + ' 像素')
        })
        observer.observe(drawer)
        observer.observe(shell)
        return () => observer.disconnect()
      }, [])
      function resize(target, value) {
        const available = target.parentElement.parentElement.getBoundingClientRect().width
        const max = available > 1100 ? available - 400 : available
        page.width = value == null ? undefined : Math.min(max, Math.max(340, Math.round(value)))
        setWidth(page.width)
      }
      function finish(e) {
        if (drag.current?.id === e.pointerId) drag.current = null
      }
      return h('div', {
        ref: divider, className: 'pt-divider', role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical',
        'aria-label': '调整助手宽度', title: '拖动调整宽度，双击恢复默认',
        onPointerDown(e) {
          if (e.button !== 0 || drag.current) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { id: e.pointerId, x: e.clientX, width: e.currentTarget.parentElement.getBoundingClientRect().width }
        },
        onPointerMove(e) {
          const start = drag.current
          if (start?.id === e.pointerId) resize(e.currentTarget, start.width + start.x - e.clientX)
        },
        onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
        onDoubleClick: e => resize(e.currentTarget, null),
        onKeyDown(e) {
          if (!['ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) return
          e.preventDefault()
          const current = e.currentTarget.parentElement.getBoundingClientRect().width
          resize(e.currentTarget, e.key === 'Enter' ? null : current + (e.key === 'ArrowLeft' ? 24 : -24))
        },
      })
    }

    // A pending open belongs to the page too. Re-entering during creation
    // must not launch a second agent while the catalog is catching up.
    function openChat(page, history, date, period, fresh) {
      if (page.opening) return page.opening
      page.opening = (async () => {
        if (history.length) {
          const workspace = await request('', { action: 'assistant_workspace', args: {} })
          const existing = history.find(item => item.cwd === workspace.path && (!fresh || (item.blank && !item.running)))
          if (existing) return existing.id
        }
        const result = await request('', { action: 'assistant_create', args: { date, from: period.from, to: period.to } })
        return result.sessionId
      })().then(id => {
        page.selected = id
        page.history = false
        return id
      }).finally(() => { delete page.opening })
      return page.opening
    }

    function Assistant({ sessions, page, period, date, close, settings, ...chat }) {
      const catalog = useCatalog(sessions.list)
      const history = taskHistory(catalog)
      const [selected, setSelected] = useState(page.selected || '')
      const [showHistory, setHistory] = useState(!!page.history)
      const [width, setWidth] = useState(page.width)
      const [creating, setCreating] = useState(!!page.opening)
      const [error, setError] = useState('')
      const [delayed, setDelayed] = useState(false)
      const row = history.find(item => item.id === selected)
      const ready = catalog.phase === 'ready'
      const missing = ready && !!selected && !row
      function select(id) {
        page.selected = id
        page.history = false
        setSelected(id)
        setHistory(false)
        setError('')
      }
      function create(fresh) {
        setCreating(true)
        setHistory(false)
        page.history = false
        setError('')
        return openChat(page, history, date, period, fresh)
          .then(select, e => setError(e.message))
          .finally(() => setCreating(false))
      }
      useEffect(() => {
        if (!ready) return
        if (page.opening || !page.selected) create(false)
        else if (creating || selected !== page.selected) {
          // Creation may have finished between remount and catalog readiness.
          select(page.selected)
          setCreating(false)
        }
      }, [ready])
      useEffect(() => {
        setDelayed(false)
        if (!missing) return
        const timer = setTimeout(() => setDelayed(true), 8000)
        return () => clearTimeout(timer)
      }, [missing, selected])
      const title = item => item.title || (item.blank ? '新对话' : '任务对话')
      function toggleHistory() {
        page.history = !showHistory
        setHistory(page.history)
      }
      return h('aside', { className: 'pt-assistant', 'aria-label': 'AI 任务助手',
        style: width ? { '--pt-drawer-width': width + 'px' } : undefined },
        h(DrawerHandle, { page, setWidth }),
        h('div', { className: 'pt-chat-head' },
          icon('spark', 18), h('strong', null, '任务助手'),
          button('历史对话', 'history', toggleHistory, { className: 'pt-chat-btn', disabled: creating, 'aria-pressed': showHistory }),
          button('新建对话', 'plus', () => create(true), { className: 'pt-chat-btn', disabled: !ready || creating || (missing && !delayed) }),
          button('助手设置', 'settings', settings, { className: 'pt-chat-btn' }),
          button('关闭助手', 'close', close, { className: 'pt-chat-btn' })),
        !ready ? h('div', { className: 'pt-chat-notice' }, '正在读取历史对话…')
          : showHistory ? h('div', { className: 'pt-history' },
            h('strong', null, '历史对话'),
            !history.length && h('p', null, '还没有任务对话'),
            history.map(item => h('button', { key: item.id, className: 'pt-chat-btn', 'aria-pressed': item.id === selected,
              onClick: () => select(item.id) },
            h('span', null, title(item)), h('small', null, item.running ? '运行中' : new Date(item.updatedAt).toLocaleString()))))
          : error ? h('div', { className: 'pt-chat-notice', role: 'alert' }, error,
            h('button', { className: 'pt-chat-btn', onClick: () => create(!!selected) }, '重试'),
            row && h('button', { className: 'pt-chat-btn', onClick: () => setError('') }, '返回当前对话'))
          : creating || !selected ? h('div', { className: 'pt-chat-notice' }, '正在打开对话…')
          : !row ? h('div', { className: 'pt-chat-notice' }, delayed
            ? 'DSH 暂未返回这条对话。请查看历史对话，或检查桌面端是否已更新并重启。' : '等待 DSH 加载对话…',
            h('button', { className: 'pt-chat-btn', onClick: toggleHistory }, '查看历史'))
          : h('div', { className: 'pt-chat-caption', title: row.cwd }, h('strong', null, title(row))),
        row && h('div', { className: 'pt-chat-body', hidden: showHistory || !ready || creating || !!error },
          h(BoundChat, { key: row.id, ...chat, page, sessions, sessionId: row.id, date, period })))
    }

    const undoActions = {
      create_task: '新建任务', update_task: '修改任务', delete_task: '删除任务',
      create_plan: '添加待规划', update_plan: '修改待规划', delete_plan: '删除待规划',
      schedule_plan: '安排日期', complete_on: '标记完成', unplan_task: '移回待规划',
    }

    function boardUndoKey(e, root, change) {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.shiftKey ||
        !(e.ctrlKey || e.metaKey) || e.key?.toLowerCase() !== 'z') return false
      const target = e.target
      if (target === document.body || target === document.documentElement) return true
      if (!root?.contains(target)) return false
      // After Enter clears the quick entry there is no draft left to undo.
      if (change.action === 'create_plan' && change.id && target.dataset?.createdPlan === change.id && !target.value) return true
      return !target.isContentEditable && !target.closest('input,textarea,select,[contenteditable],[role=textbox]')
    }

    function Board({ native, page = {} } = {}) {
      const [mode, setMode] = useState(page.mode || 'list')
      const planDraft = useRef(page.planDraft?.current || '')
      const [date, setDate] = useState(() => page.date || iso(new Date()))
      const [snapshot, setSnapshot] = useState(page.snapshot || null)
      const [search, setSearch] = useState(page.search || '')
      const [filter, setFilter] = useState(page.filter || 'all')
      const [modal, setModal] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [readError, setReadError] = useState('')
      const [showAI, setShowAI] = useState(!!page.showAI)
      const [undone, setUndone] = useState(null)
      const sequence = useRef(0)
      const visit = useRef(page.visit)
      const root = useRef(null)
      const period = range(date, mode)
      const listing = mode === 'list'
      const key = period.from + '&to=' + period.to + (listing ? '&view=list' : '')
      const data = snapshot?.key === key ? snapshot : null
      // Keep the list and its pointer capture alive while fetching another
      // week. The planning tray is shared, but scheduled tasks are week-specific.
      const listData = listing && snapshot?.key?.endsWith('&view=list') ? snapshot : null
      const change = data?.undo
      const undoLabel = change && (undoActions[change.action] + '「' + change.title + '」')
      const today = iso(new Date())

      useLayoutEffect(() => {
        Object.assign(page, { mode, date, search, filter, snapshot, planDraft, visit: visit.current, showAI })
        if (!page.showAI) {
          releaseChat(page)
          page.history = false
        }
      })
      useLayoutEffect(() => {
        const element = root.current
        if (!element) return
        const areas = [element, ...element.querySelectorAll('.pt-stack,.pt-log,.pt-month-scroll')]
        if (page.scroll?.key === key) {
          areas.forEach((area, i) => {
            const offset = page.scroll.offsets[i]
            if (offset) [area.scrollLeft, area.scrollTop] = offset
          })
        }
        return () => {
          page.scroll = { key, offsets: areas.map(area => [area.scrollLeft, area.scrollTop]) }
        }
      }, [key, !!data])

      async function refresh() {
        const ticket = ++sequence.current
        try {
          const next = await request('?from=' + key)
          if (ticket !== sequence.current) return
          if (visit.current?.mode !== mode) visit.current = { mode, tasks: new Map(), plans: new Map() }
          const tasks = keepOrder(visit.current.tasks, next.tasks)
          const plans = keepOrder(visit.current.plans, next.plans || [])
          setSnapshot({ ...next, tasks, plans, key })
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
        if (!data) refresh()
        const poll = setInterval(() => { if (!document.hidden) refresh() }, 10000)
        window.addEventListener('focus', refresh)
        return () => { sequence.current++; clearInterval(poll); window.removeEventListener('focus', refresh) }
      }, [key, mode])

      function open(value) { setModal(value); setError('') }
      const close = () => open(null)
      function undo() {
        if (!change || busy) return
        return submit('undo', { token: change.token }, restored => {
          setUndone({ label: undoLabel })
          if (modal?.day && (restored.deleted || restored.kind === 'plan' ||
            restored.startDate > modal.day || lastDay(restored) < modal.day)) close()
          if (restored.kind === 'plan' && !listing) {
            setMode('list')
            return 'navigated'
          }
          if (restored.startDate && (restored.startDate > period.to || lastDay(restored) < period.from)) {
            setDate(restored.startDate)
            return 'navigated'
          }
        })
      }
      useEffect(() => {
        if (!change || busy || (modal && !modal.day)) return
        function keydown(e) {
          if (!boardUndoKey(e, root.current, change)) return
          e.preventDefault()
          e.stopPropagation()
          undo()
        }
        window.addEventListener('keydown', keydown, true)
        return () => window.removeEventListener('keydown', keydown, true)
      }, [change, busy, modal, key])
      useEffect(() => {
        if (!undone) return
        const timer = setTimeout(() => setUndone(null), 2200)
        return () => clearTimeout(timer)
      }, [undone])
      async function submit(action, args, onSuccess) {
        if (busy) return
        setBusy(true)
        setError('')
        try {
          const saved = await request('', { action, args })
          if (onSuccess?.(saved) === 'navigated') return
          if (action === 'create_task' || action === 'create_plan') {
            setSearch('')
            setFilter('all')
          }
          if ((action === 'create_task' || (!listing && action === 'update_task'))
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
      const query = search.trim().toLowerCase()
      const matches = t => (t.title + '\n' + t.note).toLowerCase().includes(query)
      const filtered = data?.tasks.filter(matches) || []
      const plans = listData?.plans?.filter(matches) || []
      const shared = { busy, submit, close, error }
      const board = { tasks: filtered, add, edit, submit, busy, query }
      return h('div', { className: 'pt-shell' },
        h('div', { className: 'pt-root', ref: root },
        h('div', { className: 'pt-page' },
          h('div', { className: 'pt-line pt-top' },
            h('h2', null, '任务管理'),
            h('div', { className: 'pt-actions' },
              h('button', { type: 'button', className: 'pt-outline',
                disabled: !data || busy, title: '任务管理设置', onClick: () => open({ settings: true }) },
              icon('settings'), '设置'),
              h('button', { type: 'button', className: 'pt-assist-toggle', disabled: !data || busy,
                'aria-expanded': showAI, onClick: () => setShowAI(!showAI) }, icon('spark'), 'AI 助手'),
              h('button', { className: 'pt-primary', disabled: busy || !data, onClick: () => add('todo') },
                icon('plus'), '新建任务'))),
          h('div', { className: 'pt-toolbar' },
            h('div', { className: 'pt-tabs' }, Object.entries(modes).map(([id, label]) =>
              h('button', { key: id, 'aria-pressed': mode === id, disabled: busy, onClick: () => setMode(id) }, label))),
            h('div', { className: 'pt-nav' },
              button(listing ? '上一周' : '上个月', 'left', () => setDate(move(date, mode, -1)), { disabled: busy }),
              h('label', { title: '选择日期' }, period.label,
                h('input', { type: 'date', value: date, 'aria-label': '选择日期', disabled: busy,
                  onChange: e => { if (/^[1-9]\d{3}-/.test(e.target.value)) setDate(e.target.value) } })),
              button(listing ? '下一周' : '下个月', 'right', () => setDate(move(date, mode, 1)), { disabled: busy })),
            h('button', { className: 'pt-outline', disabled: busy, onClick: () => setDate(today) },
              listing ? '本周' : '本月')),
          readError && h('div', { role: 'alert', className: 'pt-line' }, readError, h('button', { onClick: refresh }, '重试')),
          !data && !listData && !readError && h('p', null, '正在读取任务…'),
          !modal && error && h('div', { role: 'alert', className: 'pt-line' }, error, button('关闭提示', 'close', () => setError(''))),
          (data || listData) && h('div', { className: 'pt-line pt-heading' },
            h('h3', null, listing ? '任务清单' : '任务日历',
              listing && h('span', { className: 'pt-list-legend' }, h('small', { className: 'pt-todo' }, '待办'),
                h('small', { className: 'pt-done' }, '已完成')),
              !listing && h('small', null, filtered.length + ' 项')),
            h('label', { className: 'pt-search' }, icon('search'), h('input', { type: 'search', value: search,
              'aria-label': '搜索任务', placeholder: '搜索任务', onChange: e => setSearch(e.target.value) }))),
          listing ? listData && h(WeeklyList, { ...board, plans, period, today: listData.today, open, planDraft, showWeek: setDate })
            : data && h(Calendar, { ...board, period, filter, setFilter, today: data.today, open }),
          modal && (modal.day ? h(DayDetails, { ...board, day: modal.day, filter: listing ? 'all' : filter, close, error })
            : modal.plan ? h(PlanEditor, { ...shared, item: modal.item })
            : modal.settings ? h(Settings, { ...shared, mcp: data.mcp, assistant: data.assistant, defaultPrompt: data.assistantDefaultPrompt })
            : h(Editor, { ...shared, ...modal })))),
        undone && h('div', { className: 'pt-undo-notice', role: 'status' }, '已撤销' + undone.label),
        showAI && native && h(Assistant, { ...native, page, period, date,
          settings: () => { if (data) open({ settings: true }) }, onIdle: refresh, close: () => { setShowAI(false); refresh() } }))
    }

    const css = `
.pt-shell {
  --ink: var(--dsw-alias-label-primary, #1e2535);
  --muted: var(--dsw-alias-label-secondary, #6b7280);
  --line: var(--dsw-alias-border-l3, #e2e6ef);
  --paper: var(--dsw-alias-bg-base, #fff);
  --blue: var(--dsw-alias-state-business-primary, #3669e7);
  --shade: color-mix(in srgb, var(--ink) 4%, var(--paper));
  --tint: color-mix(in srgb, var(--blue) 8%, var(--paper));
  --green: #19a579;
  --red: var(--dsw-alias-state-error-primary, #d54141);
  position:relative;display:flex;min-height:0;height:100%;width:100%;overflow:hidden;container:pt-shell / inline-size;
}
.pt-root {
  flex:1;min-width:0;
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
.pt-undo-notice {position:absolute;z-index:14;bottom:22px;left:50%;transform:translateX(-50%);max-width:90%;
  padding:9px 16px;border-radius:10px;background:var(--ink);color:var(--paper);font-size:13px;pointer-events:none;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 4px 18px #0002}
.pt-root .pt-assist-toggle {background:var(--tint);color:var(--blue)}
.pt-root .pt-assist-toggle[aria-expanded=true] {border-color:var(--blue)}
.pt-assistant {position:relative;display:flex;flex:none;flex-direction:column;min-height:0;
  width:var(--pt-drawer-width,clamp(420px,36%,620px));max-width:calc(100% - 400px);
  color:var(--ink);background:var(--paper);border-left:1px solid var(--line);font-size:14px;box-sizing:border-box}
.pt-divider {position:absolute;inset:0 auto 0 -4px;width:9px;cursor:col-resize;touch-action:none;user-select:none;z-index:3}
.pt-divider::before {content:"";position:absolute;inset:0 3px;border-radius:3px}
.pt-divider:is(:hover,:active,:focus-visible)::before {background:var(--blue)}
.pt-chat-head,.pt-chat-caption,.pt-chat-btn {display:flex;align-items:center;gap:8px}
.pt-chat-head {padding:calc(20px + var(--dsh-frame-top-clearance,0px)) 16px 14px;border-bottom:1px solid var(--line)}
.pt-chat-head>strong {flex:1;font-size:16px}
.pt-chat-head>svg,.pt-welcome>svg {color:var(--blue)}
.pt-chat-btn {border:none;border-radius:8px;padding:7px;background:transparent;cursor:pointer;color:inherit;font:inherit}
.pt-chat-btn:hover,.pt-chat-btn[aria-pressed=true] {background:var(--tint);color:var(--blue)}
.pt-chat-btn:disabled {opacity:.5;cursor:default}
.pt-chat-caption {justify-content:space-between;padding:12px 18px 6px;font-size:13px}
.pt-chat-caption strong,.pt-history span {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-chat-body:not([hidden]),.pt-native {min-height:0;flex:1;display:flex;flex-direction:column;position:relative}
.pt-welcome {position:absolute;inset:29% 18px auto;display:grid;justify-items:center;gap:8px;text-align:center;
  pointer-events:none;color:var(--muted);font-size:13px}
.pt-welcome strong {font-size:17px;color:var(--ink)}
.pt-history,.pt-chat-notice {padding:18px;overflow:auto;display:grid;gap:10px;align-content:start;flex:1}
.pt-history {grid-template-columns:minmax(0,1fr)}
.pt-history .pt-chat-btn {display:grid;grid-template-columns:minmax(0,1fr);text-align:left;gap:4px;padding:10px}
.pt-assistant .pt-history :is(p,small) {margin:0;color:var(--muted);overflow-wrap:anywhere;line-height:1.6}
@container pt-shell (max-width:1100px) {
  .pt-assistant {position:absolute;inset:0 0 0 auto;z-index:12;width:var(--pt-drawer-width,540px);max-width:100%;box-shadow:-8px 0 30px #0001}
}
.pt-root .pt-primary,.pt-root .pt-delete {background:var(--blue);color:white;padding:0 14px}
.pt-root .pt-delete {background:var(--red)}
.pt-root :is(.pt-primary,.pt-delete):enabled:hover {background:var(--blue);color:white;filter:brightness(.95)}
.pt-root .pt-delete:enabled:hover {background:var(--red)}
.pt-root [role=alert],.pt-root .pt-danger {color:var(--red)}
.pt-root [role=alert] {margin:12px 0}
.pt-page {width:100%;max-width:1760px;padding:calc(28px + var(--dsh-frame-top-clearance,0px)) clamp(16px,2.4cqw,36px) 48px;margin:auto}
.pt-line,.pt-toolbar,.pt-actions,.pt-tabs,.pt-nav,.pt-search {display:flex;align-items:center;gap:8px}
.pt-line {justify-content:space-between}
.pt-top {margin-bottom:26px;flex-wrap:wrap}
.pt-toolbar {margin-bottom:16px;gap:12px;flex-wrap:wrap}
.pt-tabs {gap:0;background:var(--shade);padding:3px;border-radius:9px}
.pt-tabs button {padding:0 17px;min-height:27px;color:var(--muted);border-radius:6px}
.pt-tabs button[aria-pressed=true] {background:var(--paper);color:var(--blue);box-shadow:0 1px 4px #0001;font-weight:600}
.pt-nav {margin-left:auto;gap:4px}
.pt-nav label {position:relative;font-size:14px;font-weight:550}
.pt-nav input {position:absolute;opacity:0;inset:0;height:100%;cursor:pointer}
.pt-nav input::-webkit-calendar-picker-indicator {position:absolute;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.pt-nav label:focus-within {outline:2px solid var(--blue);border-radius:4px}
.pt-ticks {display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin:0 -14px 4px;font-variant-numeric:tabular-nums}
.pt-month-scroll {overflow-x:auto}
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
.pt-event {overflow:hidden}
.pt-event span {display:block;min-width:0;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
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
.pt-filters {display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:0 0 14px}
.pt-filters button {min-height:28px;color:var(--muted);padding:0 9px}
.pt-filters button[aria-pressed=true] {background:var(--tint);color:var(--blue);font-weight:550}
.pt-filters button span {font-size:12px;font-variant-numeric:tabular-nums}
.pt-filters i {background:var(--dot);border-radius:50%;width:7px;height:7px}
.pt-heading {margin:26px 0 14px}
.pt-search {border-radius:8px;color:var(--muted);background:var(--shade);padding:0 10px;width:min(44%,200px)}
.pt-search input[type=search] {background:none;padding:6px 0;border:0;font-size:13px;color:var(--ink)}
.pt-search:focus-within {outline:1px solid var(--blue)}
.pt-search input:focus-visible {outline:0}
.pt-todo {--dot:var(--blue)}
.pt-done {--dot:var(--green)}
.pt-finish {--action:var(--green)}
.pt-root .pt-action[aria-label] {flex:none;height:28px;gap:4px;padding:0 8px;border-radius:7px;font-size:12px;
  color:var(--action);background:color-mix(in srgb,var(--action) 10%,var(--paper))}
.pt-finish svg {stroke-width:2.5}
.pt-root .pt-action:enabled:hover {background:var(--action);color:white}
.pt-root dialog {
  box-sizing:border-box;margin:auto;position:fixed;inset:0;width:min(450px,94vw);max-height:90vh;overflow:auto;
  padding:22px 24px;border-radius:16px;background:var(--paper);color:var(--ink);border:1px solid var(--line);box-shadow:0 18px 64px #0002;
}
.pt-root dialog::backdrop {background:rgba(15,22,32,.3)}
.pt-root dialog .pt-heading {margin:0 0 20px}
.pt-root dialog form:not([hidden]) {display:grid;gap:14px}
.pt-root dialog:has(.pt-date-grid) {width:min(484px,94vw)}
.pt-root dialog form:has(.pt-date-grid) {gap:10px;grid-template-columns:minmax(0,1fr)}
.pt-root dialog:has(.pt-date-grid) .pt-heading {margin-bottom:12px}
.pt-root dialog:has(.pt-date-grid) textarea {height:84px}
.pt-root dialog:has(.pt-date-grid) .pt-actions {position:sticky;bottom:-22px;background:var(--paper);padding:12px 0;margin:0;z-index:2}
.pt-date-caption {font-size:13px;flex-wrap:wrap;gap:2px}
.pt-date-caption small {margin:0}
.pt-date-nav {display:flex;align-items:center;justify-content:space-between;margin:5px 0}
.pt-root .pt-date-nav input[type=month] {width:140px;border:0;padding:0;font-size:13px;font-weight:550;text-align:center}
.pt-date-grid .pt-weekdays {font-size:12px;padding:3px 0;border-radius:6px}
.pt-date-cells {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));grid-auto-rows:26px;
  touch-action:none;user-select:none;margin-top:4px}
.pt-date-cells button {min-height:0;font-size:12px;border-radius:0;padding:0;cursor:crosshair;font-variant-numeric:tabular-nums}
.pt-date-cells button[data-outside=true] {color:var(--muted)}
.pt-date-cells button[data-today=true] {text-decoration:underline;text-underline-offset:3px}
.pt-date-cells button[aria-pressed=true] {background:var(--tint);color:var(--blue)}
.pt-date-cells button[data-endpoint=true],.pt-date-cells button[data-endpoint=true]:hover {border-radius:6px;color:white;background:var(--blue)}
.pt-time-grid {font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.pt-time-inputs {display:flex;align-items:center;gap:2px;color:var(--blue);font-weight:550}
.pt-root .pt-time-inputs input[type=time] {appearance:none;width:5.3em;padding:2px 3px;min-height:24px;
  border:1px solid transparent;border-radius:5px;background:transparent;text-align:center}
.pt-time-inputs input::-webkit-calendar-picker-indicator {display:none}
.pt-time-inputs input::-webkit-datetime-edit {text-align:center;padding:0}
.pt-root .pt-time-inputs input[type=time]:is(:hover,:focus) {background:var(--tint);border-color:var(--blue);outline:none}
.pt-time-track {position:relative;height:30px;cursor:crosshair;touch-action:none;user-select:none;margin:5px 0;
  background:repeating-linear-gradient(90deg,var(--line) 0 1px,transparent 1px calc(100% / var(--slots))),var(--shade)}
.pt-time-track i {position:absolute;top:0;bottom:0;background:var(--tint);border:1px solid var(--blue);border-radius:4px;pointer-events:none}
.pt-time-grid .pt-ticks {margin:0}
.pt-root dialog label {font-size:13px;display:grid;gap:6px;min-width:0}
.pt-root dialog .pt-save {flex-wrap:wrap;gap:6px}
.pt-root dialog .pt-save button {padding-inline:9px}
.pt-root dialog .pt-save button[type=submit] {background:var(--dot);color:white;padding-inline:14px}
.pt-root dialog .pt-save button[type=submit]:enabled:hover {filter:brightness(.93)}
.pt-root dialog textarea {resize:vertical}
.pt-root dialog>.pt-line+p,.pt-root dialog>p {margin:12px 0}
.pt-root dialog .pt-actions {justify-content:flex-end;margin-top:12px}
.pt-actions .pt-danger {margin-right:auto;padding:0}
.pt-root dialog:has(.pt-settings) {width:min(540px,94vw);padding:18px 22px}
.pt-root dialog:has(.pt-settings) .pt-heading {margin-bottom:8px}
.pt-root .pt-setting {
  display:flex;align-items:center;justify-content:flex-start;gap:10px;width:100%;min-height:60px;padding:10px 0;
  border:0;font-size:14px;text-align:left
}
.pt-setting-icon {display:grid;place-items:center;flex:none;width:32px;height:32px;border-radius:9px;background:var(--tint);color:var(--blue)}
.pt-setting:has(input:not(:checked)) .pt-setting-icon {background:var(--shade);color:var(--muted)}
.pt-setting strong {margin-right:auto}
.pt-status {display:inline-flex;align-items:center;gap:5px;font-size:13px;color:var(--muted)}
.pt-root .pt-setting-link {padding:0 4px;min-height:26px;color:var(--blue)}
.pt-status::before {content:'';width:6px;height:6px;border-radius:50%;background:var(--muted)}
.pt-status[data-state=connected]::before {background:var(--green)}
.pt-setting input[role=switch] {appearance:none;flex:none;background:#969fae;cursor:pointer;width:36px;height:21px;border:0;border-radius:14px;padding:3px}
.pt-setting input[role=switch]::before {content:'';display:block;height:15px;width:15px;border-radius:100%;background:white}
.pt-setting input[role=switch]:checked {background:var(--blue)}
.pt-setting input[role=switch]:checked::before {transform:translateX(15px)}
.pt-setting input[role=switch]:disabled {opacity:.55;cursor:default}
.pt-root dialog form.pt-prompt-editor {border-top:1px solid var(--line);gap:0;grid-template-columns:minmax(0,1fr)}
.pt-root dialog .pt-prompt-editor textarea {padding:10px 12px;line-height:1.65;max-height:42vh}
.pt-root dialog .pt-prompt-editor .pt-actions {flex-wrap:wrap}
.pt-root .pt-prompt-editor .pt-restore {margin-right:auto;color:var(--muted)}
@media (max-width:340px) {
  .pt-setting-icon {display:none}
}
.pt-list {position:relative;display:grid;grid-template-columns:clamp(218px,22%,320px) minmax(0,1fr);gap:16px;align-items:start}
.pt-list-left,.pt-tray,.pt-stack {display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0}
.pt-list-left {gap:14px}
.pt-list-legend small {display:inline-flex;align-items:center;gap:5px;margin-left:14px}
.pt-list-legend small::before {content:'';width:8px;height:8px;background:var(--dot);border-radius:50%}
.pt-transfers:not([hidden]) {display:flex;gap:8px;flex-wrap:wrap}
.pt-week-transfer {display:flex;align-items:center;justify-content:center;gap:4px;flex:1;min-width:95px;
  min-height:54px;border:1px dashed var(--blue);border-radius:9px;color:var(--blue);font-size:13px}
.pt-week-transfer[data-drop] {background:var(--tint);box-shadow:inset 0 0 0 2px var(--blue)}
.pt-week-transfer[data-hovering=true] {position:relative;overflow:hidden}
.pt-week-transfer[data-hovering=true]::after {content:'';position:absolute;inset:auto 0 0;height:4px;
  background:var(--blue);transform-origin:left;animation:pt-week-wait ${weekHoverMs}ms linear}
.pt-week-transfer[data-week="-1"]::after {transform-origin:right}
@keyframes pt-week-wait {from {transform:scaleX(0)} to {transform:scaleX(1)}}
@media (prefers-reduced-motion:reduce) {.pt-week-transfer[data-hovering=true]::after {animation:none}}
.pt-tray,.pt-log {border:1px solid var(--line);border-radius:12px;min-width:0}
.pt-tray {padding:12px;background:var(--shade)}
.pt-stack {max-height:clamp(160px,calc(100vh - 450px),640px);overflow:auto;padding:2px}
.pt-tray>.pt-line {min-height:26px}
.pt-tray>p {padding:14px 0;text-align:center}
.pt-tray textarea.pt-quick {resize:vertical;min-height:62px;font-size:13px;line-height:1.65}
.pt-log {overflow:auto;max-height:max(360px,calc(100vh - 230px))}
.pt-log-grid {position:relative;display:grid;grid-template-columns:repeat(14,minmax(0,1fr));min-width:756px;
  min-height:clamp(320px,58vh,720px);cursor:crosshair;user-select:none;touch-action:pan-y}
.pt-selection,.pt-selection-label {position:absolute;pointer-events:none;border-radius:6px;z-index:2}
.pt-selection {inset-block:60px 4px;background:color-mix(in srgb,var(--blue) 10%, transparent);border:1px solid var(--blue)}
.pt-selection-label {top:64px;transform:translateX(-50%);padding:4px 9px;background:var(--blue);color:white;font-size:12px}
.pt-log-day {min-width:0}
.pt-log-day+.pt-log-day {border-left:1px solid var(--line)}
.pt-log-day .pt-log-date {position:sticky;top:0;z-index:3;display:grid;text-align:center;font-size:13px;gap:1px;padding:9px 0;width:100%;border-radius:0;
  background:var(--shade);border-bottom:1px solid var(--line)}
.pt-log-date span,.pt-log-day>span {font-size:12px;color:var(--muted);text-align:center}
.pt-log-day[data-today=true] .pt-log-date {background:var(--tint);color:var(--blue);box-shadow:inset 0 3px var(--blue)}
.pt-log-day[data-today=true] .pt-log-date span {color:inherit}
.pt-log-day>span {display:block;padding:14px 0}
.pt-log-item {position:relative;align-self:start;min-width:0;margin:4px 6px}
.pt-list[data-dragging=true],.pt-list[data-dragging=true] .pt-list-card {cursor:grabbing}
.pt-resize {position:absolute;top:0;bottom:0;width:12px;cursor:ew-resize;touch-action:none;user-select:none;z-index:1}
.pt-resize-start {left:-3px}
.pt-resize-end {right:-3px}
.pt-resize::after {content:'';position:absolute;top:24%;bottom:24%;left:5px;width:3px;border-radius:4px;background:var(--dot);opacity:0}
.pt-root .pt-log-item:hover .pt-resize::after {opacity:.75}
.pt-root .pt-resize:hover::after {opacity:1}
.pt-list .pt-list-card {display:flex;justify-content:flex-start;gap:7px;min-width:0;padding:9px 10px;text-align:left;font-size:13px;
  background:var(--paper);border:1px solid var(--line);color:var(--ink);cursor:grab;touch-action:none;user-select:none}
.pt-list-card>span {flex:1;min-width:0}
.pt-list-card small {display:block;margin:3px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-entry-text {display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:5;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere}
.pt-entry-text::first-line {font-weight:550}
.pt-list-card svg:first-child {color:var(--muted);stroke-width:3}
.pt-log-item .pt-list-card,.pt-drag-ghost .pt-list-card:not(.pt-plan) {width:100%;padding:8px 11px;background:color-mix(in srgb,var(--dot) 7%,var(--paper));
  border-color:color-mix(in srgb,var(--dot) 28%,var(--line));border-left:3px solid var(--dot)}
.pt-log-item[data-half=true] {margin-inline:3px}
.pt-list [data-half=true] .pt-list-card {padding-inline:4px}
.pt-list [data-half=true] small {font-size:11px}
.pt-list-card[data-moving=true] {opacity:.38}
.pt-drag-ghost {position:absolute;left:0;top:0;z-index:8;pointer-events:none;will-change:transform}
.pt-drag-dates {position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);
  white-space:nowrap;padding:3px 7px;border-radius:6px;background:var(--ink);color:var(--paper);font-size:12px}
.pt-drag-ghost:empty {display:none}
.pt-drag-ghost .pt-list-card {align-items:center;border-radius:8px;box-shadow:0 6px 20px #0002;
  opacity:.94;animation:pt-lift 110ms ease-out}
@keyframes pt-lift {from {opacity:.5} to {opacity:.94}}
@media (prefers-reduced-motion:reduce) {.pt-drag-ghost .pt-list-card {animation:none}}
.pt-list .pt-list-card:hover {border-color:var(--blue);background:var(--tint)}
.pt-root .pt-tray[data-drop=true] {background:var(--tint);box-shadow:inset 0 0 0 2px var(--blue)}
.pt-log-day[data-drop=true] .pt-log-date {background:var(--tint);color:var(--blue);box-shadow:inset 0 -3px var(--blue)}
.pt-log-day[data-drop=true] .pt-log-date span {color:inherit}
@container (max-width:730px) {
  .pt-filters {gap:2px}
  .pt-filters button {padding:0 6px}
  .pt-toolbar {gap:6px}
  .pt-tabs button {padding:0 11px}
}
@container (max-width:490px) {
  .pt-list {grid-template-columns:minmax(0,1fr)}
  .pt-toolbar {justify-content:space-between}
  .pt-nav {order:1;width:100%;justify-content:space-between}
  .pt-top {margin-bottom:16px}
  .pt-root h2 {font-size:18px}
  .pt-actions {gap:4px}
  .pt-actions button {padding:0 8px}
}
`

    return {
      inject: ['slots', 'sessions', 'uiSession', 'uiConversation'],
      apply(ctx) {
        const page = {}
        ctx.effect(() => () => releaseChat(page), 'personal tasks: assistant session')
        ctx.effect(() => {
          const tag = document.createElement('style')
          tag.dataset.plugin = '@local/dsh-plugin-task'
          tag.textContent = css
          document.head.appendChild(tag)
          return () => tag.remove()
        }, 'personal tasks: styles')
        ctx.slots.inject('main', function* () {
          yield ctx.slots.register({ name: 'main', key: ID,
            children: { [chatSlot]: { kind: 'single', scope: 'session' } },
          }, ({ SessionProvider, renderSlot }) => h(Board, { page, native: {
            SessionProvider, renderSlot, sessions: ctx.sessions,
          } }))
          yield ctx.slots.register({ name: chatSlot }, NativeChat)
        })
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: ID, label: () => '任务管理', order: 20,
        }, ({ size }) => icon('tasks', size)))
      },
    }
  },
})
