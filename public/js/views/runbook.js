// Interactive runbook checklist: per-browser progress, incident timer, copyable incident report.
import { $, $$, copyText, esc, store, toast } from '../dom.js'
import { codeBlock, renderInline } from '../markdown.js'

const key = (slug) => `kb.runbook.${slug}`
const blank = () => ({ startedAt: null, stoppedAt: null, checked: {} })

const pad = (n) => String(n).padStart(2, '0')
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}
const clock = (ts) => new Date(ts).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })

export function buildReport(entry, state, now = Date.now()) {
  const done = entry.steps.filter((s) => state.checked[s.position]).length
  const started = state.startedAt ? new Date(state.startedAt).toLocaleString('uk-UA') : '—'
  const duration = state.startedAt ? formatDuration((state.stoppedAt ?? now) - state.startedAt) : '—'
  const lines = entry.steps.map((s) => {
    const at = state.checked[s.position]
    return at ? `- [x] ${clock(at)} ${s.title}` : `- [ ] ${s.title}`
  })
  return [
    `### Інцидент: ${entry.title}`,
    `Початок: ${started} · Тривалість: ${duration} · Виконано: ${done}/${entry.steps.length}`,
    '',
    ...lines,
  ].join('\n')
}

function stepHtml(step, checkedAt) {
  return `<li class="step ${checkedAt ? 'done' : ''}" data-pos="${step.position}">
    <label><input type="checkbox" data-step="${step.position}" ${checkedAt ? 'checked' : ''}>
      <span><span class="step-title">${esc(step.title)}</span><span class="step-time">${checkedAt ? esc(clock(checkedAt)) : ''}</span></span>
    </label>
    ${step.details ? `<p class="step-details">${renderInline(step.details)}</p>` : ''}
    ${step.command ? codeBlock(step.command, 'bash') : ''}
  </li>`
}

/** Renders into `host`; returns a cleanup function that stops the timer. */
export function mountRunbook(host, entry) {
  let state = { ...blank(), ...store.get(key(entry.slug), {}) }
  host.innerHTML = `<section class="runbook" aria-label="Чекліст runbook">
    <div class="runbook-head">
      <div class="runbook-title"><span>Інцидент-таймер</span><span class="timer" id="rb-timer">00:00:00</span></div>
      <div class="progress" aria-hidden="true"><span id="rb-bar"></span></div>
      <div class="progress-label" id="rb-label"></div>
      <div class="runbook-actions">
        <button type="button" class="btn small primary" id="rb-start"></button>
        <button type="button" class="btn small" id="rb-report">⧉ звіт</button>
        <button type="button" class="btn small danger" id="rb-reset" title="Скинути галочки й таймер">скинути</button>
      </div>
    </div>
    <ol class="steps">${entry.steps.map((s) => stepHtml(s, state.checked[s.position])).join('')}</ol>
  </section>`

  const save = (next) => { state = next; store.set(key(entry.slug), state) }
  const running = () => Boolean(state.startedAt && !state.stoppedAt)

  function paint() {
    const done = entry.steps.filter((s) => state.checked[s.position]).length
    $('#rb-bar', host).style.width = `${entry.steps.length ? (done / entry.steps.length) * 100 : 0}%`
    $('#rb-label', host).textContent = `${done} з ${entry.steps.length} кроків${done === entry.steps.length && done > 0 ? ' — готово ✓' : ''}`
    const timer = $('#rb-timer', host)
    timer.textContent = state.startedAt ? formatDuration((state.stoppedAt ?? Date.now()) - state.startedAt) : '00:00:00'
    timer.classList.toggle('running', running())
    $('#rb-start', host).textContent = running() ? '■ зупинити' : state.startedAt ? '▶ продовжити' : '▶ почати інцидент'
  }

  host.addEventListener('change', (event) => {
    const box = event.target.closest('input[data-step]')
    if (!box) return
    const position = Number(box.dataset.step)
    const checked = { ...state.checked }
    if (box.checked) checked[position] = Date.now()
    else delete checked[position]
    const startedAt = state.startedAt ?? Date.now()
    save({ ...state, startedAt, checked })
    const li = box.closest('.step')
    li.classList.toggle('done', box.checked)
    $('.step-time', li).textContent = box.checked ? clock(checked[position]) : ''
    paint()
  })

  $('#rb-start', host).addEventListener('click', () => {
    if (running()) save({ ...state, stoppedAt: Date.now() })
    else if (state.startedAt && state.stoppedAt) save({ ...state, startedAt: Date.now() - (state.stoppedAt - state.startedAt), stoppedAt: null })
    else save({ ...state, startedAt: Date.now(), stoppedAt: null })
    paint()
  })

  $('#rb-report', host).addEventListener('click', async () => {
    const copied = await copyText(buildReport(entry, state))
    toast(copied ? 'Звіт скопійовано — вставте в тікет або чат' : 'Не вдалося скопіювати', copied ? 'ok' : 'error')
  })

  const resetButton = $('#rb-reset', host)
  resetButton.addEventListener('click', () => {
    if (!resetButton.classList.contains('armed')) {
      resetButton.classList.add('armed')
      resetButton.textContent = 'точно скинути?'
      setTimeout(() => { resetButton.classList.remove('armed'); resetButton.textContent = 'скинути' }, 3000)
      return
    }
    save(blank())
    $$('input[data-step]', host).forEach((box) => { box.checked = false })
    $$('.step', host).forEach((li) => { li.classList.remove('done'); $('.step-time', li).textContent = '' })
    resetButton.classList.remove('armed')
    resetButton.textContent = 'скинути'
    paint()
  })

  // Floating pill with progress + timer while the checklist header is scrolled out of view.
  const pill = document.getElementById('rb-pill')
  const head = $('.runbook-head', host)
  let headVisible = true
  const paintPill = () => {
    const done = entry.steps.filter((s) => state.checked[s.position]).length
    const timer = state.startedAt ? ` · ${formatDuration((state.stoppedAt ?? Date.now()) - state.startedAt)}` : ''
    pill.textContent = `☑ ${done}/${entry.steps.length}${timer}`
    pill.hidden = headVisible
  }
  const observer = new IntersectionObserver(([item]) => { headVisible = item.isIntersecting; paintPill() })
  observer.observe(head)
  const onPill = () => head.scrollIntoView({ behavior: 'smooth', block: 'start' })
  pill.addEventListener('click', onPill)
  host.addEventListener('change', paintPill)

  paint()
  paintPill()
  const interval = setInterval(() => { if (running()) paint(); if (!headVisible) paintPill() }, 1000)
  return () => {
    clearInterval(interval)
    observer.disconnect()
    pill.removeEventListener('click', onPill)
    pill.hidden = true
  }
}
