// Interactive runbook checklist: per-browser progress, incident timer, engineer's note, copyable incident report.
import { $, $$, copyText, debounce, esc, store, toast } from '../dom.js'
import { codeBlock, renderInline } from '../markdown.js'
import { hasVars, substitute } from '../template-vars.js'

const key = (slug) => `kb.runbook.${slug}`
const blank = () => ({ startedAt: null, stoppedAt: null, checked: {}, note: '' })
export const MAX_NOTE_LENGTH = 2000

const pad = (n) => String(n).padStart(2, '0')
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}
const clock = (ts) => new Date(ts).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })

const utc = (ts) => `${new Date(ts).toISOString().slice(0, 19).replace('T', ' ')} UTC`
const stamp = (ts) => `${new Date(ts).toLocaleString('uk-UA')} (${utc(ts)})`

/**
 * Ticket-ready Markdown summary. `options.url` links back to the runbook; `options.vars` lists the
 * substitution values in use ([{ name, value }]). Empty sections are left out.
 */
export function buildReport(entry, state, now = Date.now(), options = {}) {
  const done = entry.steps.filter((s) => state.checked[s.position]).length
  const duration = state.startedAt ? formatDuration((state.stoppedAt ?? now) - state.startedAt) : '—'
  const vars = (options.vars ?? []).filter((v) => v.value)
  const values = Object.fromEntries(vars.map((v) => [v.name, v.value]))
  const title = (s) => substitute(s.title, values)
  const steps = entry.steps.map((s) => {
    const at = state.checked[s.position]
    return at ? `- [x] ${clock(at)} ${title(s)}` : `- [ ] ${title(s)}`
  })
  const note = String(state.note ?? '').trim()
  return [
    `### Інцидент: ${entry.title}`,
    `Початок: ${state.startedAt ? stamp(state.startedAt) : '—'} · Тривалість: ${duration} · Виконано: ${done}/${entry.steps.length}`,
    `Звіт сформовано: ${stamp(now)}`,
    '',
    '#### Кроки',
    ...steps,
    ...(vars.length ? ['', '#### Параметри', ...vars.map((v) => `- \`${v.name}\` = \`${v.value}\``)] : []),
    ...(note ? ['', '#### Нотатка інженера', note] : []),
    ...(options.url ? ['', `Runbook: ${options.url}`] : []),
  ].join('\n')
}

function stepHtml(step, checkedAt) {
  return `<li class="step ${checkedAt ? 'done' : ''}" data-pos="${step.position}">
    <label><input type="checkbox" data-step="${step.position}" ${checkedAt ? 'checked' : ''}>
      <span><span class="step-title"${hasVars(step.title) ? ` data-tpl="${esc(step.title)}"` : ''}>${esc(substitute(step.title))}</span><span class="step-time">${checkedAt ? esc(clock(checkedAt)) : ''}</span></span>
    </label>
    ${step.details ? `<p class="step-details">${renderInline(step.details)}</p>` : ''}
    ${step.command ? codeBlock(step.command, 'bash') : ''}
  </li>`
}

/** Renders into `host`; `getVars` returns the substitution values for the report. Returns a cleanup function. */
export function mountRunbook(host, entry, { getVars = () => [] } = {}) {
  let state = { ...blank(), ...store.get(key(entry.slug), {}) }
  host.innerHTML = `<section class="runbook" aria-label="Чекліст runbook">
    <div class="runbook-head">
      <div class="runbook-title"><span>Інцидент-таймер</span><span class="timer" id="rb-timer">00:00:00</span></div>
      <div class="progress" aria-hidden="true"><span id="rb-bar"></span></div>
      <div class="progress-label" id="rb-label"></div>
      <div class="runbook-actions">
        <button type="button" class="btn small primary" id="rb-start"></button>
        <button type="button" class="btn small" id="rb-report">⧉ звіт</button>
        <button type="button" class="btn small danger" id="rb-reset" title="Скинути галочки, таймер і нотатку">скинути</button>
      </div>
    </div>
    <ol class="steps">${entry.steps.map((s) => stepHtml(s, state.checked[s.position])).join('')}</ol>
    <div class="rb-foot">
      <label class="field rb-note">Нотатка інженера <span class="muted">(зберігається лише в цьому браузері)</span>
        <textarea id="rb-note" name="rb-note" rows="3" maxlength="${MAX_NOTE_LENGTH}" placeholder="Що з’ясували, що зробили, наступні кроки…" spellcheck="true"></textarea>
      </label>
      <button type="button" class="btn primary" id="rb-export">⧉ Скопіювати звіт інциденту</button>
    </div>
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

  const note = $('#rb-note', host)
  note.value = String(state.note ?? '').slice(0, MAX_NOTE_LENGTH)
  const saveNote = debounce(() => save({ ...state, note: note.value.slice(0, MAX_NOTE_LENGTH) }), 300)
  note.addEventListener('input', saveNote)

  const copyReport = async () => {
    const url = `${location.origin}/entry/${encodeURIComponent(entry.slug)}`
    const report = buildReport(entry, { ...state, note: note.value.slice(0, MAX_NOTE_LENGTH) }, Date.now(), { url, vars: getVars() })
    const copied = await copyText(report)
    toast(copied ? 'Звіт скопійовано — вставте в тікет або чат' : 'Не вдалося скопіювати', copied ? 'ok' : 'error')
  }
  $('#rb-report', host).addEventListener('click', copyReport)
  $('#rb-export', host).addEventListener('click', copyReport)

  const resetButton = $('#rb-reset', host)
  resetButton.addEventListener('click', () => {
    if (!resetButton.classList.contains('armed')) {
      resetButton.classList.add('armed')
      resetButton.textContent = 'точно скинути?'
      setTimeout(() => { resetButton.classList.remove('armed'); resetButton.textContent = 'скинути' }, 3000)
      return
    }
    save(blank())
    note.value = ''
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
