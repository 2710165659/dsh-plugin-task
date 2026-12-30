window.__ModuleLoader__.load({
  id: '@local/dsh-plugin-task',
  factory(require) {
    const { createElement: h, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } = require('react')
    const ID = 'personal-tasks'
    const ROUTE = '/personal-tasks'
    const columns = { todo: '待办', done: '已完成' }
    const modes = { list: '清单', memo: '备忘', month: '日历' }
    const icons = {
      memo: 'M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM15 21v-6h6M7 8h10M7 12h6',
      trash: 'M3 6h18M9 6V3h6v3M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7M14 10v7',
      tasks: 'M3 6l2 2 4-5 M12 6h9 M3 14l2 2 4-5 M12 14h9 M3 21h18',
      more: 'M5 12h.1M12 12h.1M19 12h.1',
      calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4M17 3v4M3 10h18',
      grip: 'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1',
      plus: 'M12 5v14 M5 12h14',
      finish: 'M4 12.5 9.5 18 20 6.5',
      left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', close: 'M6 6l12 12 M6 18L18 6',
      settings: 'M4 7h4m4 0h8M4 17h8m4 0h4 M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
      plug: 'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0ZM12 18v3',
      spark: 'M10 4Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 4Z M19 2v6 M16 5h6',
      history: 'M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2',
      eye: 'M2 12Q12-4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
      eyeOff: 'M3 3l18 18M9 4.6Q16 2.5 22 12l-2.6 3.5M6 6Q4 8 2 12Q9 23 18 18M10 10a3 3 0 0 0 4 4',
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

    function shortTime(item) {
      const { startTime, endTime } = item
      const midnight = lastDay(item) !== item.endDate
      if (startTime === '00:00' && (endTime === '23:59' || midnight)) return ''
      if (item.startDate === lastDay(item)) {
        if (startTime === '00:00' && endTime === '12:00') return '上午'
        if (startTime === '12:00' && (midnight || endTime === '23:59')) return '下午'
      }
      return startTime + '–' + (midnight ? '24:00' : endTime)
    }

    function enterToSave(e, save) {
      if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent?.isComposing || e.keyCode === 229) return
      e.preventDefault()
      if (!e.repeat) return save(e.currentTarget)
    }

    function intervalControls(dates, update, busy) {
      const { startDate, endDate, startTime, endTime } = dates
      const midnight = endTime === '00:00' && startDate < endDate
      const end = lastDay(dates)
      const chooseDays = (from, to) => update({ startDate: from, endDate: midnight ? move(to, 'day', 1) : to })
      return {
        end, chooseDays,
        invalid: !startTime || !endTime || startDate > endDate || (startDate === endDate && startTime >= endTime),
        calendar: h(DateGrid, { start: startDate, end, busy, choose: chooseDays }),
        clock: h(TimeGrid, { startTime, endTime, overnight: startDate < endDate, busy,
          choose: (from, to, untilMidnight) => update({
            startTime: from, endTime: to, endDate: untilMidnight ? move(end, 'day', 1) : end,
          }) }),
        allDay: () => update({ startTime: '00:00', endTime: '23:59', endDate: end }),
      }
    }

    function MemoDateButton({ item, today, busy, submit }) {
      const [anchor, setAnchor] = useState(null)
      return h('div', { className: 'pt-date-tool' },
        button('安排日期', 'calendar', e => setAnchor(anchor ? null : e.currentTarget), {
          disabled: busy, 'aria-expanded': !!anchor, 'aria-haspopup': 'dialog',
        }),
        anchor && h(MemoSchedule, { item, today, anchor, busy, submit, close: () => setAnchor(null) }))
    }

    // The picker stays in the top layer, leaving every note in its original row.
    function MemoSchedule({ item, today, anchor, busy, submit, close }) {
      const panel = useRef(null)
      const [originalVersion] = useState(item.version)
      const [dates, setDates] = useState({ startDate: today, endDate: today, startTime: '00:00', endTime: '23:59' })
      const [timed, setTimed] = useState(false)
      const [calendarKey, setCalendarKey] = useState(0)
      const update = next => setDates(previous => ({ ...previous, ...next }))
      const { end, invalid, calendar, clock, allDay, chooseDays } = intervalControls(dates, update, busy)
      const presets = [['今天', today], ['明天', move(today, 'day', 1)], ['下周一', move(range(today, 'week').from, 'week', 1)]]
      useLayoutEffect(() => {
        const el = panel.current
        const doc = anchor.ownerDocument
        const win = doc.defaultView
        const root = anchor.closest('.pt-root')
        function fit() {
          const box = anchor.getBoundingClientRect()
          const { width, height } = el.getBoundingClientRect()
          const bounds = root.getBoundingClientRect()
          const left = Math.max(8, bounds.left + 8)
          const right = Math.min(win.innerWidth, bounds.right) - 8
          const above = box.top > win.innerHeight - box.bottom
          const top = above ? box.top - height - 6 : box.bottom + 6
          el.style.left = Math.max(left, Math.min(box.right - width, right - width)) + 'px'
          el.style.top = Math.max(8, Math.min(top, win.innerHeight - height - 8)) + 'px'
        }
        el.showPopover()
        fit()
        el.focus({ preventScroll: true })
        const observer = new win.ResizeObserver(fit)
        observer.observe(el)
        observer.observe(root)
        win.addEventListener('resize', fit)
        doc.addEventListener('scroll', fit, true)
        return () => {
          observer.disconnect()
          win.removeEventListener('resize', fit)
          doc.removeEventListener('scroll', fit, true)
          el.hidePopover()
        }
      }, [anchor])
      useEffect(() => {
        const doc = anchor.ownerDocument
        function outside(e) {
          if (!busy && !panel.current?.contains(e.target) && !anchor.contains(e.target)) close()
        }
        doc.addEventListener('pointerdown', outside, true)
        doc.addEventListener('focusin', outside, true)
        return () => {
          doc.removeEventListener('pointerdown', outside, true)
          doc.removeEventListener('focusin', outside, true)
        }
      }, [anchor, busy, close])
      function cancel() {
        close()
        anchor.focus({ preventScroll: true })
      }
      const stale = originalVersion !== item.version
      return h('form', { ref: panel, role: 'dialog', tabIndex: -1, popover: 'manual', className: 'pt-picker pt-memo-schedule',
        'aria-label': '安排日期', onKeyDown(e) {
          if (e.key !== 'Escape' || busy) return
          e.stopPropagation()
          e.preventDefault()
          cancel()
        }, onSubmit(e) {
          e.preventDefault()
          if (busy || invalid || stale) return
          return submit('schedule_plan', { id: item.id, version: item.version, ...dates, status: 'todo' }, close)
        } },
        h('div', { className: 'pt-line' }, h('strong', { title: item.title }, item.title),
          button('取消', 'close', cancel, { disabled: busy })),
        h('div', { className: 'pt-presets' }, presets.map(([label, day]) =>
          h('button', { key: day, type: 'button', disabled: busy, 'aria-pressed': dates.startDate === day && end === day,
            onClick() {
              chooseDays(day, day)
              setCalendarKey(n => n + 1)
            } }, label))),
        h('div', { key: calendarKey }, calendar),
        timed && clock,
        (stale || invalid) && h('p', { role: 'alert' }, stale ? '备忘已更改，请重新选择日期' : '请填写有效的起止时间'),
        h('div', { className: 'pt-line' },
          h('button', { type: 'button', className: 'pt-outline', disabled: busy, 'aria-expanded': timed,
            onClick() { if (timed) allDay(); setTimed(!timed) } }, timed ? '恢复全天' : '设置时间'),
          h('button', { type: 'submit', className: 'pt-primary', disabled: busy || invalid || stale }, '保存')))
    }

    // Keep unsaved text and dates with this view, outside the task store.
    function InlineEntry({ draft, busy, close, submit, changeDates }) {
      const { item, buffer } = draft
      const memo = item?.kind === 'plan'
      const [picker, setPicker] = useState(false)
      const dates = buffer.dates
      const input = useRef(null)
      const panel = useRef(null)
      const { startDate } = dates
      const { end, invalid, calendar, clock, allDay } = memo ? {} : intervalControls(dates, update, busy)
      const preferred = item?.status || 'todo'
      function update(next) {
        changeDates({ ...dates, ...next })
      }
      useLayoutEffect(() => {
        const el = panel.current
        if (!el || !picker) return
        const area = el.closest('.pt-log')
        if (!area) return
        function fit() {
          el.style.left = '0px'
          const box = el.getBoundingClientRect()
          const bounds = area.getBoundingClientRect()
          el.style.left = Math.max(bounds.left + 4 - box.left, Math.min(0, bounds.left + area.clientWidth - box.right - 4)) + 'px'
        }
        fit()
        const observer = new ResizeObserver(fit)
        observer.observe(area)
        area.addEventListener('scroll', fit)
        return () => { observer.disconnect(); area.removeEventListener('scroll', fit) }
      }, [picker, startDate, end])
      function save(field, repeat) {
        if (busy || invalid) return
        const identity = item ? { id: item.id, version: item.version } : {}
        validateEntry(field)
        if (!field.reportValidity()) return
        const content = splitEntry(field.value)
        const action = memo ? 'update_plan' : item ? 'update_task' : 'create_task'
        return submit(action, { ...identity, ...content, ...(!memo && { ...dates, status: preferred }) }, saved => {
          if (item || !repeat || startDate !== draft.anchor) return close()
          buffer.text = field.value = ''
          if (saved) field.dataset.createdTask = saved.id
          setPicker(false)
          field.focus()
        })
      }
      return h('form', { className: 'pt-inline', onSubmit(e) {
        e.preventDefault()
        return save(input.current, false)
      }, onKeyDown(e) {
        if (e.key === 'Escape' && !e.nativeEvent?.isComposing && !busy) {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      } },
        h('textarea', { ref: input, autoFocus: true, rows: 3, name: 'text', readOnly: busy, required: true,
            defaultValue: buffer.text, placeholder: '任务标题', 'aria-label': memo ? '编辑备忘' : '任务内容',
            onInput(e) {
              buffer.text = e.currentTarget.value
              delete e.currentTarget.dataset.createdTask
              validateEntry(e.currentTarget)
            },
            onKeyDown: e => enterToSave(e, field => save(field, true)) }),
        !memo && h('button', { type: 'button', className: 'pt-date-chip', disabled: busy, 'aria-expanded': picker,
          title: schedule(dates), onClick: () => setPicker(!picker) }, icon('calendar', 14),
          h('span', null, short(startDate), end !== startDate && '–' + short(end), ' ', shortTime(dates) || '全天')),
        picker && h('div', { className: 'pt-picker', ref: panel },
          calendar, clock,
          h('div', { className: 'pt-line' },
            h('button', { type: 'button', disabled: busy, onClick: allDay }, '全天'),
            h('button', { type: 'button', className: 'pt-outline', onClick: () => setPicker(false) }, '收起'))),
        invalid && h('p', { role: 'alert' }, '请填写有效的起止时间'),
        h('div', { className: 'pt-inline-actions' },
          button('取消', 'close', close, { disabled: busy }),
          h('button', { type: 'submit', className: 'pt-primary', disabled: busy || invalid }, '保存')))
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
      if (key === null || key === 'dock' || key === 'plans' || key === 'trash') return { key, item }
      // Hovering already paged to the target week. Releasing on that same
      // arrow must not add another seven days.
      const weeks = typeof key === 'string' && switched !== key ? Number(key) : 0
      if (item.kind === 'plan' && typeof key !== 'number') return { key, item, weeks }
      const offset = (weekOffset + weeks) * 7 + (typeof key === 'number' ? key - origin : 0)
      const dates = item.kind === 'plan'
        ? { startDate: days[key], endDate: days[key], startTime: '00:00', endTime: '23:59' }
        : shiftSchedule(item, offset)
      const preview = { ...item, ...dates }
      if (item.kind === 'plan') {
        delete preview.kind
        preview.status = 'todo'
      }
      const span = typeof key === 'number' ? halfDaySpan(preview, days) : null
      return { key, item: preview, dates, span, weeks, offset }
    }

    // The list owns the drag after the click threshold. The source card can
    // disappear when the next week is loaded without losing pointer capture.
    const weekHoverMs = 1000
    const dropFinishMs = 200
    function useListDrag(days, busy, submit, showWeek, highlight) {
      const active = useRef(null)
      const ignoreClick = useRef(false)
      const ghost = useRef(null)
      const finishTimer = useRef(null)
      const [drag, setDrag] = useState(null)
      const owns = e => active.current?.pointer === e.pointerId
      function stopTracking() {
        if (active.current?.frame != null) window.cancelAnimationFrame(active.current.frame)
        if (active.current?.timer != null) window.clearTimeout(active.current.timer)
        active.current = null
      }
      function clearFinish() {
        if (finishTimer.current != null) window.clearTimeout(finishTimer.current)
        finishTimer.current = null
      }
      useEffect(() => () => { stopTracking(); clearFinish() }, [])
      function cancel(e) {
        if (!owns(e)) return
        stopTracking()
        highlight?.(null)
        setDrag(null)
      }
      function hitKey(e) {
        const { root, item } = active.current
        const hit = root.ownerDocument.elementFromPoint(e.clientX, e.clientY)
        const page = root.closest?.('.pt-page') || root
        if (!hit || !page.contains(hit)) return null
        const action = hit.closest('[data-drop-action]')?.dataset?.dropAction
        if (action === 'trash' || (action === 'plans' && item.kind !== 'plan')) return action
        const week = hit.closest('.pt-week-transfer')?.dataset?.week
        if (week === '1' || week === '-1') return week
        if (item.kind === 'plan') {
          const index = Number(hit.closest('[data-drop-day]')?.dataset?.dropDay)
          return Number.isInteger(index) && index >= 0 && index < days.length ? index : null
        }
        const grid = hit.closest('.pt-log-grid')
        if (grid) return dayIndex(grid.getBoundingClientRect(), e.clientX)
        const day = hit.closest('.pt-agenda-day')
        if (day) return Number(day.dataset.day)
        return hit.closest('.pt-drop-dock') ? 'dock' : null
      }
      function hover(current, key) {
        if (current.timer != null) window.clearTimeout(current.timer)
        current.timer = null
        current.switched = null
        current.drop = listDrop(current, key)
        highlight?.(current.drop.weeks ? key : null)
        if (!current.drop.weeks || !showWeek) return
        current.timer = window.setTimeout(() => {
          current.timer = null
          if (active.current !== current || hitKey(current) !== key) return
          const delta = current.drop.weeks
          current.weekOffset += delta
          current.days = current.days.map(day => move(day, 'week', delta))
          current.switched = key
          highlight?.(null)
          current.drop = listDrop(current, key)
          setDrag({ item: current.item, drop: current.drop, sourceSpan: current.sourceSpan })
          showWeek(current.days[0])
        }, weekHoverMs)
      }
      function paint() {
        const current = active.current
        if (!current) return
        current.frame = null
        const { item, clientX, clientY, dx, dy, width, drop: previous } = current
        const key = hitKey(current)
        if (previous?.key !== key) hover(current, key)
        // Move the original-size copy continuously. Only the date highlights
        // and caption change in whole-day steps, without snapping the pointer.
        if (ghost.current) {
          if (!previous) {
            ghost.current.style.width = width + 'px'
            ghost.current.style.transformOrigin = dx + 'px ' + dy + 'px'
          }
          ghost.current.style.transform = 'translate3d(' + (clientX - dx) + 'px,' + (clientY - dy) + 'px,0)'
        }
        if (previous !== current.drop) setDrag({ item, drop: current.drop, sourceSpan: current.sourceSpan })
      }
      function source(item, click) {
        return {
          draggable: false,
          onPointerDown(e) {
            if (busy || active.current || !e.isPrimary || e.button !== 0) return
            if (finishTimer.current != null) {
              clearFinish()
              setDrag(null)
            }
            const root = e.currentTarget.closest('.pt-list')
            const grid = e.currentTarget.closest('.pt-log-grid')
            const origin = grid ? dayIndex(grid.getBoundingClientRect(), e.clientX)
              : Number(e.currentTarget.closest('.pt-agenda-day')?.dataset.day || 0)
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
          if (busy || key === null || key === 'dock') return
          // Submit immediately. Keep only a non-interactive visual for the landing.
          if ((key === 'trash' || key === 'plans') && current.drop &&
            !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
            setDrag({ item, drop: { key, item }, landing: true })
            finishTimer.current = window.setTimeout(() => {
              finishTimer.current = null
              setDrag(null)
            }, dropFinishMs)
          }
          const identity = { id: item.id, version: item.version }
          if (key === 'trash') return submit(item.kind === 'plan' ? 'delete_plan' : 'delete_task', identity)
          if (key === 'plans') return submit('unplan_task', identity)
          if (item.kind === 'plan') {
            if (dates) return submit('schedule_plan', { ...identity, ...dates, status: 'todo' })
            return
          }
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
      const key = drag?.drop.key
      const action = ['plans', 'trash', 'dock'].includes(key) ? key : undefined
      return { source, listeners, ghost, dragging: drag?.item, preview: drag?.drop.item, action, landing: drag?.landing,
        sourceSpan: drag?.sourceSpan, hovering: drag?.drop.weeks, span, target }
    }

    // A single top layer keeps the preview and targets in viewport coordinates.
    // Only the dock accepts pointer hits, so dates below the preview remain usable.
    function useDragLayer(visible) {
      const layer = useRef(null)
      useLayoutEffect(() => {
        const el = layer.current
        if (!visible || !el) return
        const dock = el.querySelector('.pt-drop-dock')
        const pane = el.closest('.pt-root')
        const win = el.ownerDocument.defaultView
        function position() {
          const bounds = pane.getBoundingClientRect()
          const inset = Math.round(Math.min(72, Math.max(32, bounds.height * .08)))
          dock.style.left = (bounds.left + bounds.width / 2) + 'px'
          dock.style.bottom = Math.max(12, win.innerHeight - bounds.bottom + inset) + 'px'
          dock.style.maxWidth = Math.max(0, bounds.width - 24) + 'px'
        }
        position()
        el.showPopover()
        const observer = new win.ResizeObserver(position)
        observer.observe(pane)
        win.addEventListener('resize', position)
        return () => {
          observer.disconnect()
          win.removeEventListener('resize', position)
          if (el.matches(':popover-open')) el.hidePopover()
        }
      }, [visible])
      return layer
    }

    function dropDock(drag, days, today, tasks, period) {
      if (!drag.dragging) return null
      const memo = drag.dragging.kind === 'plan'
      function zone(key, glyph, label) {
        return h('div', { className: 'pt-drop-zone', 'data-drop-action': key, ...drag.target(key) },
          icon(glyph, 20), h('strong', null, label))
      }
      function arrow(delta) {
        return h('div', { className: 'pt-week-transfer', 'data-week': delta,
          'data-hovering': drag.hovering === delta, 'aria-label': delta < 0 ? '上一周' : '下一周' },
          icon(delta < 0 ? 'left' : 'right'))
      }
      function miniDay(day, i) {
        const items = tasks.filter(t => t.startDate <= day && lastDay(t) >= day)
        return h('div', { key: day, className: 'pt-mini-day', 'data-drop-day': i, 'data-today': day === today,
          'aria-label': day, ...drag.target(i) },
          h('div', { className: 'pt-mini-label' }, h('strong', null, day === today ? '今天' : weekday(day)),
            h('span', null, short(day))),
          h('div', { className: 'pt-mini-items' },
            items.slice(0, 2).map(t => h('span', { key: t.id, className: 'pt-' + t.status }, t.title)),
            items.length > 2 && h('span', null, '+' + (items.length - 2)),
            !items.length && icon('plus', 14)),
          h('span', { className: 'pt-mini-hint' }, icon('plus', 13), '待办'))
      }
      return h('div', { className: 'pt-drop-dock', 'data-memo': memo, 'data-action': drag.action },
        h('div', { className: 'pt-drop-chip', 'aria-hidden': true }, h('span', null, drag.dragging.title)),
        memo ? h('section', { className: 'pt-mini-week', 'aria-label': '拖到日期添加待办' },
          h('div', { className: 'pt-mini-head' }, arrow(-1),
            h('strong', null, '清单', h('span', null, period.label)), arrow(1)),
          h('div', { className: 'pt-mini-days' }, days.map(miniDay))) : zone('plans', 'memo', '备忘'),
        zone('trash', 'trash', '回收站'))
    }

    function WeeklyList({ plans, tasks, period, today, open, add, edit, busy, query, submit, planDraft, showWeek,
      memo, draft, closeDraft, changeDates, highlight, weekTasks = tasks, layout = 'week', focusDate }) {
      const days = daysIn(period)
      const drag = useListDrag(days, busy, submit, showWeek, highlight)
      const layer = useDragLayer(!!drag.dragging)
      const sourceSpan = drag.sourceSpan
      const compactPreview = sourceSpan && sourceSpan[1] === sourceSpan[0] + 1
      const clipped = drag.span && (drag.preview.startDate < period.from || lastDay(drag.preview) > period.to)
      const resize = useResize(days, busy, submit)
      const [menu, setMenu] = useState(null)
      const log = useRef(null)
      useLayoutEffect(() => {
        const area = log.current
        if (!area || memo || layout === 'week') return
        const index = Math.max(0, days.indexOf(focusDate))
        if (layout === 'agenda') {
          const el = area.children[index]
          if (el) area.scrollTop = el.offsetTop
          area.scrollLeft = 0
        } else {
          area.scrollTop = 0
          area.scrollLeft = Math.max(0, index - 1) * area.clientWidth / 3
        }
      }, [memo, period.from, focusDate, layout])
      const { selection, handlers } = useDragRange(14, busy, (start, after) => {
        if (after === null) return
        const begin = days[Math.floor(start / 2)]
        const last = days[Math.floor((after - 1) / 2)]
        if (start % 2 === 0 && after % 2 === 0) return add('todo', begin, last)
        add('todo', begin, after % 2 ? last : move(last, 'day', 1), {
          startTime: start % 2 ? '12:00' : '00:00', endTime: after % 2 ? '12:00' : '00:00',
        })
      })
      const half = i => weekday(days[Math.floor(i / 2)]) + halfName(i)
      const entry = draft && h(InlineEntry, { key: draft.key, draft, busy, submit, changeDates, close: closeDraft })
      function addPlan(e) {
        return enterToSave(e, input => {
          if (busy || !input.value.trim()) return
          validateEntry(input)
          if (!input.reportValidity()) return
          return submit('create_plan', splitEntry(input.value), saved => {
            input.value = ''
            if (saved) input.dataset.createdPlan = saved.id
            if (planDraft) planDraft.current = ''
          })
        })
      }
      function cardContent(item, caption) {
        const plan = item.kind === 'plan'
        return [
          plan && icon('grip', 15),
          h('span', null, h('span', { className: 'pt-entry-text' }, entryText(item)),
            !plan && caption && h('small', null, caption)),
        ]
      }
      function card(item, day) {
        const plan = item.kind === 'plan'
        const identity = { id: item.id, version: item.version }
        const done = item.status === 'done'
        const key = item.id + '/' + day
        const expanded = menu?.key === key
        const hide = () => setMenu(null)
        const caption = !plan && (layout === 'agenda' && item.startDate !== lastDay(item)
          ? short(item.startDate) + '–' + short(lastDay(item)) + ' ' + shortTime(item) : shortTime(item))
        return h('div', { className: 'pt-card', 'data-expanded': expanded,
          onBlur: e => { if (expanded && !e.currentTarget.contains(e.relatedTarget)) hide() },
          onKeyDown: e => { if (e.key === 'Escape') hide() } },
          !plan && button((done ? '取消完成' : '完成任务') + ' · ' + item.title, 'finish',
            () => submit('update_task', { ...identity, status: done ? 'todo' : 'done' }),
            { className: 'pt-circle', disabled: busy, 'aria-pressed': done }),
          h('button', { type: 'button', className: 'pt-list-card', disabled: busy, 'data-moving': drag.dragging?.id === item.id,
            ...drag.source(item, () => { hide(); edit(item, day) }),
            title: [entryText(item), !plan && columns[item.status] + ' · ' + schedule(item)].filter(Boolean).join('\n') },
            ...cardContent(item, caption)),
          h('div', { className: 'pt-tools' },
            plan && h(MemoDateButton, { item, today, busy, submit }),
            button('更多操作', 'more', () => setMenu(expanded ? null : { key }), { disabled: busy, 'aria-expanded': expanded })),
          expanded && h('div', { className: 'pt-card-menu' },
            menu.confirm ? [
              h('button', { key: 'back', disabled: busy, onClick: hide }, '取消'),
              h('button', { key: 'delete', className: 'pt-delete', disabled: busy, onClick: () =>
                submit(plan ? 'delete_plan' : 'delete_task', identity, hide) }, '确认删除'),
            ] : [
              !plan && h('button', { key: 'memo', disabled: busy, onClick: () => submit('unplan_task', identity, hide) }, '移入备忘'),
              h('button', { key: 'ask', className: 'pt-danger', disabled: busy, onClick: () => setMenu({ key, confirm: true }) }, '删除'),
            ]))
      }
      function memos() {
        return h('section', { className: 'pt-memos', 'aria-label': '备忘' },
          h('textarea', { className: 'pt-quick', rows: 2, readOnly: busy, 'aria-label': '输入备忘',
            defaultValue: planDraft?.current, placeholder: '记一条备忘，回车添加\nShift + Enter 换行补充内容',
            onInput(e) {
              delete e.currentTarget.dataset.createdPlan
              if (planDraft) planDraft.current = e.currentTarget.value
              validateEntry(e.currentTarget)
            }, onKeyDown: addPlan }),
          plans.length ? h('div', { className: 'pt-notes' }, plans.map(item =>
            h('article', { key: item.id, className: 'pt-note' }, draft?.item?.id === item.id ? entry : card(item))))
            : query && h('p', null, '没有匹配的备忘'))
      }
      function header(day, count) {
        const label = day === today ? '今天' : today && day === move(today, 'day', 1) ? '明天' : weekday(day)
        return h('button', { type: 'button', className: 'pt-log-date', title: '查看 ' + day + ' 的任务',
          disabled: busy, onClick: () => open({ day }) }, h('strong', null, label),
          h('span', null, short(day)), h('small', null, count))
      }
      function addButton(day) {
        if (draft && !draft.item && draft.anchor === day) return entry
        return h('button', { type: 'button', className: 'pt-add', disabled: busy,
          onClick: () => add('todo', day, day), title: day + ' 添加任务' }, icon('plus', 15), '添加任务')
      }
      function agenda() {
        return days.map((day, i) => {
          const items = tasks.filter(t => t.startDate <= day && lastDay(t) >= day)
          return h('section', { key: day, className: 'pt-agenda-day', 'data-day': i, 'data-today': day === today,
            ...drag.target(i) }, header(day, items.length),
            items.map(item => h('div', { key: item.id, className: 'pt-log-item pt-' + item.status },
              draft?.item?.id === item.id && draft.anchor === day ? entry : card(item, day))),
            addButton(day))
        })
      }
      function grid() {
        const lanes = []
        const counts = days.map(() => 0)
        const nextRows = days.map(() => 2)
        const bars = []
        // Editors use whole date columns. The saved bar still uses half-day slots.
        const visible = draft && barSpan(draft.buffer.dates, days)
        const anchor = draft ? days.indexOf(draft.anchor) : -1
        const first = visible ? visible[0] - 1 : anchor
        const limit = visible ? visible[1] - 1 : anchor + 1
        for (const item of tasks) {
          const shown = resize.shown(item)
          const span = halfDaySpan(shown, days)
          if (!span) continue
          const [start, after] = span
          const firstDay = Math.floor(start / 2)
          const editing = draft?.item?.id === item.id
          const left = editing ? (visible ? first : firstDay) * 2 : start
          const right = editing ? (visible ? limit : Math.ceil(after / 2)) * 2 : after
          const row = placeBar(lanes, left + 1, right + 1) + 2
          for (let i = firstDay; i * 2 < after; i++) counts[i]++
          for (let i = Math.floor(left / 2); i * 2 < right; i++) {
            nextRows[i] = Math.max(nextRows[i], row + 1)
          }
          const compact = !editing && after === start + 1
          bars.push(h('div', { key: item.id, className: 'pt-log-item pt-' + item.status, 'data-half': compact,
            style: { gridRow: row, gridColumn: (left + 1) + ' / ' + (right + 1) } },
            editing ? entry : card(shown, days[firstDay]),
            !editing && shown.startDate >= period.from && resize.handle(item, 'start'),
            !editing && lastDay(shown) <= period.to && resize.handle(item, 'end')))
        }
        const adding = draft && !draft.item && anchor >= 0
        const entryRow = adding && Math.max(...nextRows.slice(first, limit))
        return h('div', { className: 'pt-log-grid', ...handlers,
          onPointerDown(e) {
            if (!e.target.closest('.pt-log-item, .pt-log-date, .pt-add-row')) handlers.onPointerDown(e)
          },
          style: { gridTemplateRows: '48px repeat(' + (lanes.length + 1) + ',auto) 1fr' } },
          days.map((day, i) => h('div', { key: day, className: 'pt-log-day', 'data-today': day === today,
            style: { gridColumn: (i * 2 + 1) + ' / span 2', gridRow: '1 / -1' }, 'aria-label': day,
            ...drag.target(i) }, header(day, counts[i]))),
          bars,
          days.map((day, i) => {
            const active = adding && i === anchor
            if (adding && !active && i >= first && i < limit && nextRows[i] === entryRow) return null
            return h('div', { key: day, className: 'pt-add-row', style: {
              gridRow: active ? entryRow : nextRows[i],
              gridColumn: active ? (first * 2 + 1) + ' / ' + (limit * 2 + 1) : (i * 2 + 1) + ' / span 2',
            } }, addButton(day))
          }),
          selection && h('div', { className: 'pt-selection', style: {
            left: selection[0] * 100 / 14 + '%', width: (selection[1] - selection[0]) * 100 / 14 + '%',
          } }),
          selection && h('span', { className: 'pt-selection-label', style: {
            left: 'clamp(96px, ' + (selection[0] + selection[1]) * 50 / 14 + '%, 100% - 96px)',
          } }, half(selection[0]), selection[1] > selection[0] + 1 && ' – ' + half(selection[1] - 1)))
      }
      return h('div', { className: 'pt-list', 'data-dragging': !!drag.dragging, ...drag.listeners },
        memo ? memos() : h('section', { className: 'pt-log', ref: log, 'data-layout': layout,
          'aria-label': '按周查看任务' }, layout === 'agenda' ? agenda() : grid()),
        h('div', { ref: layer, className: 'pt-drag-layer', popover: 'manual', 'data-landing': drag.landing,
          'data-action': drag.action },
          dropDock(drag, days, today, weekTasks, period),
          h('div', { ref: drag.ghost, className: 'pt-drag-ghost', 'aria-hidden': true,
            'data-half': !!compactPreview },
            clipped && h('span', { className: 'pt-drag-dates' }, short(drag.preview.startDate), ' – ', short(lastDay(drag.preview))),
            drag.preview && h('div', { className: 'pt-list-card pt-' + (drag.preview.status || 'plan') },
              ...cardContent(drag.preview, drag.preview.startDate && (compactPreview ? shortTime(drag.preview) : schedule(drag.preview)))))))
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
    const assistantPrefix = 'session-personal-tasks-'
    function taskHistory(catalog) {
      return catalog.ids.map(id => catalog.byId[id])
        .filter(row => row?.origin === 'side' && row.id.startsWith(assistantPrefix))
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
      create_plan: '添加备忘', update_plan: '修改备忘', delete_plan: '删除备忘',
      schedule_plan: '安排日期', complete_on: '标记完成', unplan_task: '移回备忘',
    }

    function boardUndoKey(e, root, change) {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.shiftKey ||
        !(e.ctrlKey || e.metaKey) || e.key?.toLowerCase() !== 'z') return false
      const target = e.target
      if (target === document.body || target === document.documentElement) return true
      if (!root?.contains(target)) return false
      // After Enter clears the quick entry there is no draft left to undo.
      if (change.id && !target.value && (
        (change.action === 'create_plan' && target.dataset?.createdPlan === change.id) ||
        (change.action === 'create_task' && target.dataset?.createdTask === change.id))) return true
      return !target.isContentEditable && !target.closest('input,textarea,select,[contenteditable],[role=textbox]')
    }

    // All open surfaces read the same task store. Invalidate cached pages on write.
    const readers = new Map()
    let revision = 0
    let activeBoard = null
    function Board({ native, page = {}, side = false } = {}) {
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
      const [notice, setNotice] = useState(null)
      const [drafts, setDrafts] = useState(page.drafts || {})
      const [hover, setHover] = useState(null)
      const [layout, setLayout] = useState(side ? 'agenda' : 'week')
      const [hideDone, setHideDone] = useState(!!page.hideDone)
      const sequence = useRef(0)
      const visit = useRef(page.visit)
      const root = useRef(null)
      const listing = mode !== 'month'
      const period = range(date, listing ? 'list' : mode)
      const key = period.from + '&to=' + period.to + (listing ? '&view=list' : '')
      const data = snapshot?.key === key ? snapshot : null
      // Keep the list and its pointer capture alive while fetching another
      // week. Memos are shared, but scheduled tasks are week-specific.
      const listData = listing && snapshot?.key?.endsWith('&view=list') ? snapshot : null
      const change = data?.undo
      const undoLabel = change && (undoActions[change.action] + '「' + change.title + '」')
      const today = iso(new Date())

      useLayoutEffect(() => {
        Object.assign(page, { mode, date, search, filter, hideDone, snapshot, drafts, planDraft, visit: visit.current, showAI })
        if (!page.showAI) {
          releaseChat(page)
          page.history = false
        }
      })
      useLayoutEffect(() => {
        const element = root.current
        if (!element) return
        const areas = [element, ...element.querySelectorAll('.pt-log,.pt-month-scroll')]
        if (page.scroll?.key === key) {
          areas.forEach((area, i) => {
            const offset = page.scroll.offsets[i]
            if (offset) [area.scrollLeft, area.scrollTop] = offset
          })
        }
        return () => {
          page.scroll = { key, offsets: areas.map(area => [area.scrollLeft, area.scrollTop]) }
        }
      }, [key, mode, !!data])
      useLayoutEffect(() => {
        const element = root.current
        if (!element) return
        const observer = side && new ResizeObserver(([entry]) => {
          const width = entry.contentRect.width
          if (width) setLayout(width < 600 ? 'agenda' : width <= 1000 ? 'three' : 'week')
        })
        if (observer) observer.observe(element)
        function outside(e) {
          if (activeBoard === element && !element.contains(e.target)) activeBoard = null
        }
        window.addEventListener('pointerdown', outside, true)
        return () => {
          window.removeEventListener('pointerdown', outside, true)
          if (observer) observer.disconnect()
          if (activeBoard === element) activeBoard = null
        }
      }, [side])

      async function refresh() {
        const ticket = ++sequence.current
        const stamp = revision
        try {
          const next = await request('?from=' + key)
          if (ticket !== sequence.current) return
          if (visit.current?.mode !== mode) visit.current = { mode, tasks: new Map() }
          const tasks = keepOrder(visit.current.tasks, next.tasks)
          const plans = next.plans || []
          setSnapshot({ ...next, tasks, plans, key, stamp })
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
        if (!data || (data.stamp ?? 0) !== revision || (visit.current && visit.current.mode !== mode)) refresh()
        readers.set(sequence, refresh)
        const poll = setInterval(() => {
          if (!document.hidden && root.current?.getClientRects().length) refresh()
        }, 10000)
        window.addEventListener('focus', refresh)
        return () => { readers.delete(sequence); sequence.current++; clearInterval(poll); window.removeEventListener('focus', refresh) }
      }, [key, mode])

      function open(value) { setModal(value); setError('') }
      const close = () => open(null)
      function undo() {
        if (!change || busy) return
        return submit('undo', { token: change.token }, restored => {
          setNotice({ label: '已撤销' + undoLabel })
          if (modal?.day && (restored.deleted || restored.kind === 'plan' ||
            restored.startDate > modal.day || lastDay(restored) < modal.day)) close()
          if (restored.kind === 'plan' && !side) {
            switchMode('memo')
            if (!listing) return 'navigated'
          }
          if (restored.startDate && mode === 'memo') switchMode('list')
          if (restored.startDate && (restored.startDate > period.to || lastDay(restored) < period.from)) {
            setDate(restored.startDate)
            return 'navigated'
          }
        })
      }
      useEffect(() => {
        if (!change || busy || (modal && !modal.day)) return
        function keydown(e) {
          if (e.target === document.body || e.target === document.documentElement) {
            if ((activeBoard ? activeBoard !== root.current : side) || root.current?.getClientRects?.().length === 0) return
          }
          if (!boardUndoKey(e, root.current, change)) return
          e.preventDefault()
          e.stopPropagation()
          undo()
        }
        window.addEventListener('keydown', keydown, true)
        return () => window.removeEventListener('keydown', keydown, true)
      }, [change, busy, modal, key, mode])
      useEffect(() => {
        if (!notice) return
        const timer = window.setTimeout(() => setNotice(null), notice.date || notice.id ? 4500 : 2200)
        return () => window.clearTimeout(timer)
      }, [notice])
      async function submit(action, args, onSuccess) {
        if (busy) return
        setBusy(true)
        setError('')
        try {
          const saved = await request('', { action, args })
          revision++
          for (const [owner, read] of readers) if (owner !== sequence) read()
          if (onSuccess?.(saved) === 'navigated') return
          if (action === 'schedule_plan') {
            setNotice({ label: '已安排到 ' + short(saved.startDate), date: saved.startDate })
          }
          if (action === 'delete_task' || action === 'delete_plan') {
            setNotice({ label: action === 'delete_plan' ? '已删除备忘' : '已删除任务', action, id: args.id })
          }
          if (action === 'unplan_task') setNotice({ label: '已移入备忘', action, id: args.id })
          if (action === 'create_task' || action === 'create_plan') {
            setSearch('')
            setFilter('all')
          }
          if (['create_task', 'update_task'].includes(action)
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

      const memo = mode === 'memo'
      const currentDraft = drafts[mode]
      function writeDraft(value) {
        setDrafts(previous => ({ ...previous, [mode]: value }))
      }
      function begin(item, anchor, until, times) {
        close()
        const draftKey = item ? item.id : [anchor, until || anchor, times?.startTime, times?.endTime].join('/')
        if (currentDraft?.key === draftKey && currentDraft.anchor === anchor) {
          root.current?.querySelector('.pt-inline textarea')?.focus()
          return
        }
        const dates = item?.startDate ? shiftSchedule(item, 0) :
          { startDate: anchor, endDate: until || anchor, startTime: '00:00', endTime: '23:59', ...times }
        writeDraft({ key: draftKey, item, anchor, buffer: { dates, text: entryText(item) } })
      }
      function add(status, start, end, times) {
        if (listing) return begin(null, start, end, times)
        const fallback = today >= period.from && today <= period.to ? today : date
        open({ status, date: start || fallback, until: end, times })
      }
      function edit(item, day) {
        if (listing) return begin(item, day || modal?.day || today)
        open({ item })
      }
      function switchMode(next) {
        if (next !== mode) {
          setSearch('')
          setMode(next)
        }
      }
      function navButton(delta) {
        const label = (delta < 0 ? '上' : '下') + (listing ? '一周' : '个月')
        return button(label, delta < 0 ? 'left' : 'right', () => setDate(move(date, mode, delta)), {
          disabled: busy, className: listing ? 'pt-week-transfer' : undefined,
          'data-week': listing ? delta : undefined, 'data-hovering': hover === String(delta),
        })
      }
      const query = search.trim().toLowerCase()
      const matches = t => (t.title + '\n' + t.note).toLowerCase().includes(query)
      const hideCompleted = mode === 'list' && hideDone
      const filtered = data?.tasks.filter(t => (!hideCompleted || t.status !== 'done') && matches(t)) || []
      const plans = listData?.plans?.filter(matches) || []
      const shared = { busy, submit, close, error }
      const board = { tasks: filtered, add, edit, submit, busy, query }
      const searchLabel = memo ? '搜索备忘' : '搜索任务'
      const toggleLabel = hideDone ? '显示已完成' : '隐藏已完成'
      return h('div', { className: 'pt-shell', 'data-side': side },
        h('div', { className: 'pt-root', ref: root, tabIndex: -1,
          onPointerDownCapture: () => { activeBoard = root.current },
          onFocusCapture: () => { activeBoard = root.current } },
        h('div', { className: 'pt-page' },
          h('div', { className: 'pt-header' },
            !side && h('div', { className: 'pt-line pt-top' },
              h('h2', null, '任务管理'),
              h('div', { className: 'pt-actions' },
                h('button', { type: 'button', className: 'pt-outline',
                  disabled: !data || busy, title: '任务管理设置', onClick: () => open({ settings: true }) },
                icon('settings'), '设置'),
                h('button', { type: 'button', className: 'pt-assist-toggle', disabled: !data || busy,
                  'aria-expanded': showAI, onClick: () => setShowAI(!showAI) }, icon('spark'), 'AI 助手'),
                !listing && h('button', { className: 'pt-primary', disabled: busy || !data, onClick: () => add('todo') },
                  icon('plus'), '新建任务'))),
            h('div', { className: 'pt-toolbar' },
              !side && h('div', { className: 'pt-tabs' }, Object.entries(modes).map(([id, label]) =>
                h('button', { key: id, 'aria-pressed': mode === id, disabled: busy, onClick: () => switchMode(id) }, label))),
              h('div', { className: 'pt-search-tools' },
                h('label', { className: 'pt-search' }, icon('search'), h('input', { type: 'search', value: search,
                  'aria-label': searchLabel, placeholder: searchLabel, onChange: e => setSearch(e.target.value) })),
                mode === 'list' && h('button', { type: 'button', className: 'pt-hide-done', title: toggleLabel,
                  'aria-label': '隐藏已完成', 'aria-pressed': hideDone, onClick: () => setHideDone(value => !value) },
                  icon(hideDone ? 'eye' : 'eyeOff'), h('span', null, toggleLabel))),
              !memo && h('div', { className: 'pt-nav' },
                navButton(-1),
                h('label', { title: '选择日期' }, period.label,
                  h('input', { type: 'date', value: date, 'aria-label': '选择日期', disabled: busy,
                    onChange: e => { if (/^[1-9]\d{3}-/.test(e.target.value)) setDate(e.target.value) } })),
                navButton(1),
                h('button', { className: 'pt-outline', disabled: busy, onClick: () => {
                  setDate(today)
                  if (side && date === today) root.current?.querySelector('[data-today=true]')?.scrollIntoView({ block: 'start', inline: 'center' })
                } }, listing ? '本周' : '本月')))),
          readError && h('div', { role: 'alert', className: 'pt-line' }, readError, h('button', { onClick: refresh }, '重试')),
          !data && !listData && !readError && h('p', null, '正在读取任务…'),
          !modal && error && h('div', { role: 'alert', className: 'pt-line' }, error, button('关闭提示', 'close', () => setError(''))),
          listing ? listData && h(WeeklyList, { ...board, plans, period, today: listData.today || today, open, planDraft,
            showWeek: setDate, memo, weekTasks: data?.tasks, highlight: setHover, layout, focusDate: date,
            draft: currentDraft, closeDraft: () => writeDraft(null),
            changeDates: dates => writeDraft({ ...currentDraft, buffer: { ...currentDraft.buffer, dates } }) })
            : data && h(Calendar, { ...board, period, filter, setFilter, today: data.today, open }),
          modal && (modal.day ? h(DayDetails, { ...board, day: modal.day, filter: listing ? 'all' : filter, close, error })
            : modal.settings ? h(Settings, { ...shared, mcp: data.mcp, assistant: data.assistant, defaultPrompt: data.assistantDefaultPrompt })
            : h(Editor, { ...shared, ...modal })))),
        notice && h('div', { className: 'pt-notice', role: 'status' }, notice.label,
          notice.id && notice.id === change?.id && notice.action === change.action &&
            h('button', { type: 'button', disabled: busy, onClick: undo }, '撤销'),
          notice.date && memo && h('button', { type: 'button', disabled: busy, onClick() {
            setNotice(null)
            setDate(notice.date)
            switchMode('list')
          } }, '查看清单')),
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
.pt-notice button {margin-left:12px;color:inherit;background:none;border:0;cursor:pointer;
  pointer-events:auto;font:inherit;text-decoration:underline;text-underline-offset:3px}
.pt-notice {position:absolute;z-index:14;bottom:22px;left:50%;transform:translateX(-50%);max-width:90%;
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
.pt-page {width:100%;max-width:1760px;padding:0 clamp(16px,2.4cqw,36px) 48px;margin:auto}
.pt-header {position:sticky;top:0;z-index:6;padding:calc(28px + var(--dsh-frame-top-clearance,0px)) 0 16px;
  background:var(--paper);overflow-anchor:none}
.pt-line,.pt-toolbar,.pt-actions,.pt-tabs,.pt-nav,.pt-search,.pt-search-tools {display:flex;align-items:center;gap:8px}
.pt-line {justify-content:space-between}
.pt-top {margin-bottom:26px;flex-wrap:wrap}
.pt-toolbar {padding-block:4px;gap:12px;flex-wrap:wrap;align-items:flex-start}
.pt-tabs {flex:none;gap:0;background:var(--shade);padding:3px;border-radius:9px}
.pt-tabs button {width:62px;padding:0;min-height:27px;color:var(--muted);border-radius:6px}
.pt-tabs button[aria-pressed=true] {background:var(--paper);color:var(--blue);box-shadow:0 1px 4px #0001;font-weight:600}
.pt-nav {margin-left:auto;gap:4px;min-height:33px}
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
.pt-search-tools {min-width:0;flex:1 0 240px}
.pt-search {flex:1;min-width:0;max-width:200px;border-radius:8px;color:var(--muted);background:var(--shade);padding:0 10px}
.pt-search-tools button.pt-hide-done {min-height:32px;min-width:32px;padding:0 8px;white-space:nowrap;border-color:var(--line)}
.pt-search-tools button.pt-hide-done[aria-pressed=true] {background:var(--tint);color:var(--blue);border-color:currentColor}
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
.pt-session-toggle {
  display:inline-grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:7px;cursor:pointer;
  background:none;color:var(--dsw-alias-label-secondary,currentColor);-webkit-app-region:no-drag
}
.pt-session-toggle:hover {background:color-mix(in srgb,currentColor 7%,transparent);color:var(--dsw-alias-label-primary,currentColor)}
.pt-shell[data-side=true] .pt-page {padding:12px}
.pt-shell[data-side=true] .pt-root {overflow:hidden;scrollbar-gutter:auto}
.pt-shell[data-side=true] :is(.pt-page,.pt-list) {display:flex;flex-direction:column;min-height:0;height:100%}
.pt-shell[data-side=true] .pt-log {max-height:none;flex:1;min-height:0}
.pt-shell[data-side=true] .pt-log-grid {min-height:100%}
.pt-shell[data-side=true] .pt-header {position:static;flex:none;padding:0 0 12px}
.pt-shell[data-side=true] .pt-toolbar {gap:8px;padding:0}
.pt-shell[data-side=true] .pt-nav {flex-wrap:wrap;justify-content:center}
.pt-shell[data-side=true] .pt-nav label {font-size:13px}
.pt-list {position:relative;min-width:0}
.pt-toolbar button[data-hovering=true] {
  position:relative;overflow:hidden;background:var(--tint);color:var(--blue);box-shadow:inset 0 0 0 1px var(--blue)
}
.pt-week-transfer[data-hovering=true]::after {content:'';position:absolute;inset:auto 0 0;height:3px;
  background:var(--blue);transform-origin:left;animation:pt-week-wait ${weekHoverMs}ms linear}
.pt-week-transfer[data-week="-1"]::after {transform-origin:right}
@keyframes pt-week-wait {from {transform:scaleX(0)} to {transform:scaleX(1)}}
@media (prefers-reduced-motion:reduce) {.pt-week-transfer[data-hovering=true]::after {animation:none}}
.pt-memos {display:grid;gap:18px;grid-template-columns:minmax(0,1fr)}
.pt-memos textarea.pt-quick {padding:14px;line-height:1.8;resize:vertical;border-radius:12px}
.pt-notes {display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(min(248px,100%),1fr));align-items:start}
.pt-note {min-width:0}
.pt-note .pt-card {padding:12px;min-height:100px;background:var(--shade);border:1px solid var(--line);border-radius:12px}
.pt-note .pt-card .pt-list-card {align-items:flex-start;padding:0 0 26px}
.pt-note .pt-entry-text {-webkit-line-clamp:10;line-height:1.7}
.pt-note .pt-tools {opacity:1;top:auto;bottom:5px;right:5px;background:transparent}
.pt-log {position:relative;overflow:auto;max-height:max(360px,calc(100vh - 178px));min-width:0;
  border-block:1px solid var(--line);overscroll-behavior:contain}
.pt-log-grid {position:relative;display:grid;grid-template-columns:repeat(14,minmax(0,1fr));min-width:812px;
  min-height:clamp(320px,64vh,960px);cursor:crosshair;user-select:none;touch-action:pan-y}
.pt-log[data-layout=three] {scroll-snap-type:x proximity}
.pt-log[data-layout=three] .pt-log-grid {min-width:calc(700% / 3)}
.pt-log[data-layout=three] .pt-log-day {scroll-snap-align:start}
.pt-selection,.pt-selection-label {position:absolute;pointer-events:none;border-radius:6px;z-index:2}
.pt-selection {inset-block:48px 4px;background:color-mix(in srgb,var(--blue) 10%,transparent);border:1px solid var(--blue)}
.pt-selection-label {top:54px;transform:translateX(-50%);padding:4px 9px;background:var(--blue);color:white;font-size:12px}
.pt-log-day {min-width:0}
.pt-log-day+.pt-log-day {border-left:1px solid var(--line)}
.pt-log .pt-log-date {position:sticky;top:0;z-index:4;font-size:13px;gap:6px;padding:0 8px;height:44px;width:100%;
  border-radius:0;background:var(--paper);border-bottom:1px solid var(--line);white-space:nowrap;justify-content:flex-start}
.pt-log-date span,.pt-log-date small {font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.pt-log-date small {margin-left:auto}
.pt-log [data-today=true] .pt-log-date {color:var(--blue);background:var(--tint)}
.pt-log [data-today=true] .pt-log-date span {color:inherit}
.pt-log [data-drop=true] .pt-log-date {background:var(--tint);color:var(--blue);box-shadow:inset 0 -3px var(--blue)}
.pt-log-item,.pt-add-row {position:relative;align-self:start;min-width:0;margin:4px 6px}
.pt-log-item:has(.pt-inline),.pt-add-row:has(.pt-inline),.pt-note:has(.pt-inline) {position:relative;z-index:3}
.pt-log .pt-add {width:100%;justify-content:flex-start;padding:0 6px;gap:4px;color:var(--muted)}
.pt-log .pt-add svg {color:var(--blue)}
.pt-agenda-day {padding-bottom:14px}
.pt-agenda-day:last-child {min-height:100%}
.pt-log[data-layout=agenda] .pt-log-item {margin:6px 0}
.pt-list[data-dragging=true],.pt-list[data-dragging=true] .pt-list-card {cursor:grabbing}
.pt-resize {position:absolute;top:0;bottom:0;width:10px;cursor:ew-resize;touch-action:none;user-select:none;z-index:1}
.pt-resize-start {left:-3px}
.pt-resize-end {right:-3px}
.pt-resize::after {content:'';position:absolute;top:24%;bottom:24%;left:4px;width:3px;border-radius:4px;background:var(--dot);opacity:0}
.pt-root .pt-log-item:hover .pt-resize::after {opacity:.75}
.pt-root .pt-resize:hover::after {opacity:1}
.pt-card {display:flex;align-items:flex-start;position:relative;min-width:0;gap:6px}
.pt-log-item .pt-card,.pt-drag-ghost .pt-list-card {padding:9px;border:1px solid color-mix(in srgb,var(--dot) 20%,var(--line));
  background:color-mix(in srgb,var(--dot) 4%,var(--paper));border-radius:9px}
.pt-card:hover {box-shadow:0 2px 8px #0000000c}
.pt-list .pt-list-card {display:flex;justify-content:flex-start;gap:6px;min-width:0;text-align:left;font-size:13px;
  min-height:20px;flex:1;color:var(--ink);cursor:grab;touch-action:none;user-select:none}
.pt-card button.pt-list-card {border:0;padding:0}
.pt-card .pt-list-card:enabled:hover {background:transparent;color:var(--ink)}
.pt-card .pt-circle {display:grid;place-items:center;flex:none;width:15px;height:15px;min-width:0;min-height:0;
  margin:3px 0 0;padding:0;border-radius:50%;color:white;border:1.5px solid var(--dot);background:var(--dot)}
.pt-card button.pt-circle[aria-label] {min-width:15px;min-height:15px;color:white}
.pt-card button.pt-circle[aria-pressed=false] {background:none;color:transparent}
.pt-card button.pt-circle[aria-pressed=false]:enabled:hover {background:var(--dot);color:white}
.pt-card button.pt-circle[aria-pressed=true]:enabled:hover {background:var(--paper);color:var(--dot)}
.pt-circle svg {width:11px;height:11px;stroke-width:3}
.pt-list-card>span {flex:1;min-width:0}
.pt-list-card small {display:block;margin:3px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-entry-text {display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere}
.pt-entry-text::first-line {font-weight:550}
.pt-done .pt-entry-text {text-decoration:line-through;color:var(--muted)}
.pt-list-card svg:first-child {color:var(--muted);stroke-width:3}
.pt-tools {position:absolute;display:flex;right:7px;top:4px;background:var(--paper);border-radius:6px;opacity:0;pointer-events:none}
.pt-card:is(:hover,:focus-within) .pt-tools,.pt-card[data-expanded=true] .pt-tools,.pt-note .pt-tools {opacity:1;pointer-events:auto}
.pt-tools button[aria-label] {min-width:23px;min-height:23px}
.pt-tools>button:last-child svg {stroke-width:3.5}
.pt-card-menu {display:flex;flex-wrap:wrap;gap:3px;flex-basis:100%}
.pt-card-menu button {font-size:12px;padding:0 4px;min-height:26px}
.pt-card[data-expanded=true] {flex-wrap:wrap}
.pt-log-item[data-half=true] {margin-inline:3px}
.pt-log-item[data-half=true] .pt-card {padding:7px;display:block}
.pt-list [data-half=true] .pt-list-card {width:100%;padding-inline:0}
.pt-list [data-half=true] small {font-size:11px}
.pt-list [data-half=true] .pt-entry-text {-webkit-line-clamp:2}
.pt-list [data-half=true] .pt-circle {margin:0 0 4px}
.pt-list [data-half=true] .pt-tools {right:5px}
.pt-list [data-half=true] .pt-card-menu button {white-space:normal;padding:2px;font-size:11px}
.pt-list-card[data-moving=true] {opacity:.38}
.pt-inline {display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:6px;border-radius:10px;cursor:auto;user-select:text;
  background:var(--paper);border:1px solid color-mix(in srgb,var(--blue) 50%,var(--line));box-shadow:0 3px 10px #0001;max-width:420px}
.pt-log-grid .pt-inline {max-width:none;width:100%}
.pt-inline textarea[name=text] {font-size:13px;resize:vertical;min-height:58px;border:0;outline:none;padding:3px}
.pt-inline .pt-date-chip {justify-self:start;max-width:100%;padding:3px 5px;min-height:24px;font-size:11px;
  color:var(--blue);background:var(--tint);gap:3px}
.pt-date-chip span {overflow-wrap:anywhere}
.pt-inline-actions {display:flex;align-items:center;justify-content:flex-end;gap:3px;flex-wrap:wrap}
.pt-inline-actions button {font-size:12px;padding:0 5px;min-height:26px}
.pt-inline-actions button[aria-label] {min-width:21px;min-height:24px;margin-right:auto}
.pt-inline-actions .pt-primary {padding:0 12px}
.pt-picker {position:relative;width:min(330px,90cqw);border:1px solid var(--line);background:var(--paper);
  padding:10px;box-shadow:0 4px 14px #0001;border-radius:10px}
.pt-picker .pt-time-grid {margin:8px 0}
.pt-picker .pt-time-grid>.pt-line {flex-wrap:wrap;gap:3px}
.pt-picker .pt-date-caption small {display:none}
.pt-picker button {font-size:12px}
.pt-picker .pt-ticks {margin:0}
.pt-date-tool {display:flex}
.pt-root .pt-memo-schedule {
  position:fixed;inset:auto;margin:0;max-height:calc(100dvh - 16px);width:min(340px,100cqw - 16px,100vw - 16px);
  overflow:auto;overscroll-behavior:contain;outline:0;padding:12px;border-radius:12px;
  color:var(--ink);box-shadow:0 8px 32px #0002,0 2px 6px #0001
}
.pt-memo-schedule strong {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-memo-schedule>.pt-line:last-child {border-top:1px solid var(--line);padding-top:10px;margin-top:10px}
.pt-presets {display:flex;gap:6px;margin:7px 0 12px}
.pt-presets button {flex:1;min-height:28px;background:var(--shade)}
.pt-presets button[aria-pressed=true] {color:var(--blue);background:var(--tint);border-color:var(--blue)}
.pt-root .pt-drag-layer {
  position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;
  margin:0;padding:0;border:0;background:transparent;color:var(--ink);overflow:hidden;pointer-events:none
}
.pt-drag-layer::backdrop {background:transparent;pointer-events:none}
.pt-root .pt-drop-dock {
  position:absolute;display:flex;transform:translateX(-50%);margin:0;padding:7px;gap:7px;overflow:visible;
  color:var(--ink);background:var(--paper);font-size:13px;user-select:none;cursor:grabbing;pointer-events:auto;
  border:1px solid var(--line);border-radius:16px;box-shadow:0 10px 32px #0002,0 2px 6px #0001;
  animation:pt-dock-in 130ms ease-out
}
.pt-drop-dock[data-memo=false] {width:300px}
.pt-drop-zone {--accent:var(--blue);display:flex;flex:1;align-items:center;justify-content:center;gap:8px;
  min-height:60px;border-radius:10px;background:var(--shade);border:1px dashed var(--line);color:var(--accent);
  transition:background-color 110ms,color 110ms,border-color 110ms,box-shadow 130ms}
.pt-drop-zone[data-drop-action=trash] {--accent:var(--red)}
.pt-drop-zone[data-drop=true] {color:white;background:var(--accent);border-color:var(--accent);
  box-shadow:0 3px 10px color-mix(in srgb,var(--accent) 26%,transparent)}
.pt-drop-zone svg {transition:transform 150ms ease-out}
.pt-drop-zone[data-drop=true] svg {transform:translateY(-1px) scale(1.12)}
.pt-drop-dock[data-memo=true] {z-index:10}
.pt-drop-chip {
  position:absolute;bottom:calc(100% + 9px);left:50%;width:max-content;max-width:48%;padding:6px 10px;
  border-radius:9px;border:1px solid var(--line);background:var(--paper);color:var(--ink);
  box-shadow:0 4px 14px #0002;pointer-events:none;opacity:0;translate:-50% 0;transform:translateY(12px) scale(.85);
  transition:transform 135ms ease-out,opacity 100ms,left 140ms ease-out
}
.pt-drop-chip span {display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-drop-dock[data-action] .pt-drop-chip {opacity:1;transform:translateY(0) scale(1)}
.pt-drop-dock[data-action=plans] .pt-drop-chip {left:26%;border-color:var(--blue)}
.pt-drop-dock[data-action=trash] .pt-drop-chip {left:74%;border-color:var(--red)}
.pt-drop-dock[data-memo=true] .pt-drop-chip {
  left:auto;right:0;max-width:min(200px,65%);translate:0;transform-origin:calc(100% - 42px) center;--travel:84px
}
.pt-drag-layer[data-action] .pt-drag-ghost {opacity:0;scale:.55}
.pt-drag-layer[data-landing=true] .pt-drop-dock {
  pointer-events:none;animation:pt-dock-out 100ms ${dropFinishMs - 100}ms ease-in both
}
.pt-drag-layer[data-landing=true] .pt-drop-zone[data-drop=true] svg {animation:pt-accept 180ms ease-out}
.pt-drag-layer[data-landing=true] .pt-drop-chip {animation:pt-absorb 150ms ease-in forwards}
@keyframes pt-dock-in {from {opacity:0} to {opacity:1}}
@keyframes pt-dock-out {to {opacity:0;translate:0 6px}}
@keyframes pt-absorb {to {opacity:0;transform:translateY(var(--travel,56px)) scale(.28)}}
@keyframes pt-accept {50% {transform:scale(.86)}}
.pt-drop-dock[data-memo=true] {width:800px}
.pt-drop-dock[data-memo=true] .pt-drop-zone {flex:0 0 76px;flex-direction:column}
.pt-mini-week {flex:1;min-width:0}
.pt-mini-head,.pt-mini-label {display:flex;align-items:center;justify-content:space-between;gap:4px}
.pt-mini-head {margin-bottom:5px}
.pt-mini-head span {font-size:12px;color:var(--muted);margin-left:10px;font-weight:400}
.pt-mini-head .pt-week-transfer {position:relative;overflow:hidden;border-radius:7px;width:40px;height:30px;
  display:grid;place-items:center;background:var(--shade);color:var(--muted)}
.pt-mini-head [data-hovering=true] {color:var(--blue);background:var(--tint)}
.pt-mini-days {display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.pt-mini-day {min-width:0;position:relative;padding:6px;border-radius:8px;background:var(--shade);
  font-size:11px;border:1px solid transparent}
.pt-mini-label {white-space:nowrap}
.pt-mini-label span {color:var(--muted);font-variant-numeric:tabular-nums}
.pt-mini-day[data-today=true] {background:var(--tint);color:var(--blue)}
.pt-mini-items {display:flex;flex-direction:column;justify-content:center;gap:2px;height:52px;margin-top:3px;color:var(--muted)}
.pt-mini-items svg {align-self:center}
.pt-mini-items span {overflow:hidden;white-space:nowrap;text-overflow:ellipsis;line-height:15px}
.pt-mini-items span[class] {border-left:3px solid var(--dot);padding-left:3px}
.pt-mini-hint {display:none}
.pt-mini-day[data-drop=true] {background:var(--blue);color:white}
.pt-mini-day[data-drop=true] .pt-mini-label span {color:inherit}
.pt-mini-day[data-drop=true] .pt-mini-items {visibility:hidden}
.pt-mini-day[data-drop=true] .pt-mini-hint {position:absolute;inset:auto 0 0;height:62px;
  display:flex;align-items:center;justify-content:center;gap:2px}
.pt-shell:has(.pt-drop-dock) .pt-notice {visibility:hidden}
@container (max-width:760px) {
  .pt-mini-label {flex-direction:column;gap:0}
  .pt-mini-day {padding:4px 2px}
  .pt-mini-days {gap:2px}
  .pt-drop-dock[data-memo=true] .pt-drop-zone {flex-basis:56px}
}
@container (max-width:480px) {
  .pt-drop-dock[data-memo=true] {flex-direction:column}
  .pt-drop-dock[data-memo=true] .pt-drop-chip {left:50%;right:auto;bottom:52px;translate:-50% 0;
    transform-origin:center;--travel:40px;z-index:1}
  .pt-drop-dock[data-memo=true] .pt-drop-zone {min-height:38px;flex:0 0 38px;flex-direction:row}
  .pt-mini-day[data-drop=true] .pt-mini-hint svg {display:none}
  .pt-mini-items,.pt-mini-day[data-drop=true] .pt-mini-hint {height:36px}
  .pt-mini-head span {margin-left:4px;font-size:11px}
}
.pt-drag-ghost {position:absolute;left:0;top:0;z-index:8;pointer-events:none;will-change:transform;
  transition:scale 125ms ease-out,opacity 90ms ease-out}
.pt-drag-dates {position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);
  white-space:nowrap;padding:3px 7px;border-radius:6px;background:var(--ink);color:var(--paper);font-size:12px}
.pt-drag-ghost:empty {display:none}
.pt-drag-ghost .pt-list-card {--dot:var(--blue);align-items:center;border-radius:8px;box-shadow:0 6px 20px #0002;
  opacity:.94;animation:pt-lift 110ms ease-out}
.pt-drag-ghost .pt-done {--dot:var(--green)}
@keyframes pt-lift {from {opacity:.5} to {opacity:.94}}
@media (prefers-reduced-motion:reduce) {
  .pt-drag-layer .pt-drop-dock,.pt-drag-layer .pt-drop-chip,.pt-drag-layer .pt-drop-zone,
  .pt-drag-layer .pt-drop-zone svg,.pt-drag-ghost,.pt-drag-ghost .pt-list-card {animation:none;transition:none}
}
@container (max-width:850px) {
  .pt-search-tools {flex-basis:175px}
  .pt-search-tools button.pt-hide-done {padding:0}
  .pt-hide-done span {display:none}
}
@container (max-width:730px) {
  .pt-filters {gap:2px}
  .pt-filters button {padding:0 6px}
  .pt-toolbar {gap:6px}
  .pt-tabs button {width:50px}
}
@container (max-width:490px) {
  .pt-search-tools {flex-basis:135px}
  .pt-toolbar {justify-content:space-between}
  .pt-nav {order:1;width:100%;justify-content:space-between}
  .pt-top {margin-bottom:16px}
  .pt-root h2 {font-size:18px}
  .pt-actions {gap:4px}
  .pt-actions button {padding:0 8px}
}
@container (max-width:420px) {
  .pt-top {flex-direction:column;align-items:flex-start}
  .pt-top .pt-actions {min-height:32px}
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
        // Optional on older hosts. A page tab is unique in the active pane.
        ctx.inject(['sidebarRight', 'sidebarRightTabs'], scope => {
          const tabId = '@local/dsh-plugin-task/list'
          scope.effect(() => scope.sidebarRightTabs.register({
            id: tabId, kind: ID, keepMounted: true, title: () => '清单',
          }), 'personal tasks: sidebar type')
          scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
            name: 'sidebar.right.pane.tab', key: tabId,
          }, function TaskTab() {
            const state = useRef({})
            return h(Board, { side: true, page: state.current })
          }))
          scope.slots.inject('conversation.session.header.utilities', () => scope.slots.register({
            name: 'conversation.session.header.utilities', id: ID, order: -20,
          }, ({ sessionId }) => sessionId?.startsWith(assistantPrefix) ? null :
            button('打开任务清单', 'tasks', () => scope.sidebarRight.openTab(ID), { className: 'pt-session-toggle' })))
        })
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: ID, label: () => '任务管理', order: 20,
        }, ({ size }) => icon('tasks', size)))
      },
    }
  },
})
