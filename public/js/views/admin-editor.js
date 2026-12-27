// CMS editor: content form + live preview, status bar with the transitions the server allows, tag autocomplete.
import { api } from '../api.js'
import { can } from '../auth-state.js'
import { $, debounce, esc, KIND_LABEL, toast } from '../dom.js'
import { collectSteps, isValidSlug, slugAutofill, validate } from '../editor-rules.js'
import { renderMarkdown, unsafeLinks } from '../markdown.js'
import { applyTag, nextIndex, suggestTags } from '../tag-suggest.js'
import { entryVars } from '../template-vars.js'
import { STATUS_LABEL, TRANSITION_LABEL, setBusy, statusBadge } from './admin-ui.js'

const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical']
const FIELD_LABELS = { title: 'Заголовок', slug: 'Slug', section: 'Розділ', kind: 'Тип', severity: 'Критичність', tags: 'Теги', summary: 'Короткий опис', body: 'Текст', steps: 'Кроки' }

/**
 * Maps a client problem ({ field } / { step }), "title: …", "steps.0.title: …" or HTTP 409 (slug taken) to a field,
 * marks it invalid, puts the message right under it and focuses it.
 */
function showFieldError(form, { field, step, message, status }) {
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'))
  let name = step ? 'steps' : field
  let text = message
  let stepRef = step ? [step.index, step.key] : null
  const parsed = !field && !step && message.match(/^([a-z]+)(?:\.(\d+)\.(\w+))?:\s*(.*)$/)
  if (parsed) { [, name, , , text] = parsed; stepRef = parsed[2] !== undefined ? [parsed[2], parsed[3]] : null }
  if (!name && status === 409 && /slug/.test(message)) name = 'slug'
  const label = FIELD_LABELS[name]
  if (label) text = text.replace(new RegExp(`^${label}:\\s*`, 'i'), '')
  const target = stepRef
    ? form.querySelector(`.step-row[data-i="${stepRef[0]}"] [data-k="${stepRef[1]}"]`)
    : name === 'steps' ? form.querySelector('#add-step') : name && form.elements.namedItem(name)
  form.querySelectorAll('.field-error').forEach((el) => el.remove())
  if (target && (name !== 'steps' || stepRef)) {
    target.setAttribute('aria-invalid', 'true')
    const hint = document.createElement('div')
    hint.className = 'field-error'
    hint.id = stepRef ? `err-step-${stepRef[0]}-${stepRef[1]}` : `err-${name}`
    hint.textContent = text
    target.insertAdjacentElement('afterend', hint)
    target.setAttribute('aria-describedby', hint.id)
  }
  target?.focus()
  if (stepRef) return `Крок ${Number(stepRef[0]) + 1}: ${text}`
  return label ? `${label}: ${text}` : text
}

function stepRow(step, i, total) {
  return `<div class="step-row" data-i="${i}">
    <span class="num">${String(i + 1).padStart(2, '0')}</span>
    <div class="fields">
      <input data-k="title" name="step-${i}-title" value="${esc(step.title)}" placeholder="Що зробити" aria-label="Крок ${i + 1}: назва" required>
      <textarea data-k="details" name="step-${i}-details" rows="2" placeholder="Пояснення (необов'язково)" aria-label="Крок ${i + 1}: пояснення">${esc(step.details)}</textarea>
      <textarea data-k="command" name="step-${i}-command" rows="2" placeholder="Команда (необов'язково)" spellcheck="false" aria-label="Крок ${i + 1}: команда">${esc(step.command)}</textarea>
    </div>
    <div class="controls">
      <button type="button" class="btn small" data-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="Вгору">↑</button>
      <button type="button" class="btn small" data-move="1" ${i === total - 1 ? 'disabled' : ''} aria-label="Вниз">↓</button>
      <button type="button" class="btn small danger" data-remove aria-label="Видалити крок">×</button>
    </div></div>`
}

/**
 * Combobox autocomplete for the comma-separated tag field: suggestions from /api/meta (public tags), ↓/↑ to move,
 * Enter/Tab to pick, Esc to close; mouse/touch works too. No library, no network per keystroke.
 */
function attachTagSuggest(input, known) {
  const box = document.createElement('ul')
  box.className = 'tag-suggest'
  box.id = 'tag-suggest'
  box.setAttribute('role', 'listbox')
  box.setAttribute('aria-label', 'Наявні теги')
  box.hidden = true
  input.insertAdjacentElement('afterend', box)
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', box.id)
  input.setAttribute('aria-expanded', 'false')
  let items = []
  let active = -1

  const close = () => { items = []; active = -1; box.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant') }
  const paint = () => {
    box.innerHTML = items.map((tag, i) => `<li role="option" id="tag-opt-${i}" data-tag="${esc(tag)}" aria-selected="${i === active}">${esc(tag)}</li>`).join('')
    box.hidden = items.length === 0
    input.setAttribute('aria-expanded', String(items.length > 0))
    if (active >= 0) input.setAttribute('aria-activedescendant', `tag-opt-${active}`)
    else input.removeAttribute('aria-activedescendant')
  }
  const refresh = () => { items = suggestTags(known, input.value, input.selectionStart ?? input.value.length); active = -1; paint() }
  const pick = (tag) => {
    const next = applyTag(input.value, input.selectionStart ?? input.value.length, tag)
    input.value = next.value
    input.setSelectionRange(next.caret, next.caret)
    input.dispatchEvent(new Event('input', { bubbles: true })) // marks the form dirty; reopens for the next tag
    close()
    input.focus()
  }

  input.addEventListener('input', refresh)
  input.addEventListener('keydown', (event) => {
    if (box.hidden) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); active = nextIndex(event.key, active, items.length); paint() }
    else if ((event.key === 'Enter' || event.key === 'Tab') && active >= 0) { event.preventDefault(); pick(items[active]) }
    else if (event.key === 'Escape') { event.preventDefault(); close() }
  })
  input.addEventListener('blur', () => setTimeout(close, 150)) // let a click on an option land first
  box.addEventListener('mousedown', (event) => event.preventDefault()) // keep focus in the input
  box.addEventListener('click', (event) => { const li = event.target.closest('[data-tag]'); if (li) pick(li.dataset.tag) })
}

function statusBar(existing) {
  if (!existing) {
    return `<div class="status-bar"><span class="muted">Новий запис буде збережено як <strong>чернетку</strong>${can('entry.publish') ? ' — або одразу опублікуйте' : ''}.</span></div>`
  }
  const transitions = existing.actions.filter((a) => a.startsWith('to:')).map((a) => a.slice(3))
  return `<div class="status-bar" id="status-bar">
    <span>Статус: ${statusBadge(existing)}</span>
    <span class="status-actions">${transitions.map((to) => `<button type="button" class="btn small${to === 'published' ? ' primary' : ''}" data-to="${esc(to)}">${esc(TRANSITION_LABEL[to] ?? to)}</button>`).join('')}</span>
    <span class="field-warning small-note" id="transition-note" role="alert" hidden>Є незбережені зміни: спершу натисніть «Зберегти» — інакше статус зміниться для старої версії.</span>
  </div>`
}

export async function renderEditor(main, slug, ctx) {
  const [meta, existing] = await Promise.all([ctx.meta(), slug ? api.cmsEntry(slug) : null])
  if (existing && !existing.actions.includes('edit')) {
    main.innerHTML = `<div class="crumbs"><a href="/admin">адмінка</a> / ${esc(existing.slug)}</div>
      <section class="panel"><p>${statusBadge(existing)} Цей запис не можна редагувати${existing.deletedAt ? ': він у кошику' : ` у статусі «${esc(STATUS_LABEL[existing.status])}»`} з вашою роллю.</p>
      <p><a class="btn" href="/admin">← до списку</a></p></section>`
    return null
  }
  const e = existing ?? { slug: '', section: meta.sections[0]?.id, kind: 'article', severity: 'info', title: '', summary: '', body: '', tags: [], steps: [] }
  let steps = e.steps.map(({ title, details, command }) => ({ title, details, command }))
  const slugFill = slugAutofill({ manual: Boolean(existing) }) // an existing entry's slug is its public URL
  const publishOnCreate = !existing && can('entry.publish')

  main.innerHTML = `<div class="crumbs"><a href="/admin">адмінка</a> / ${existing ? `редагування ${esc(existing.slug)}` : 'новий запис'}</div>
    ${statusBar(existing)}
    <form id="editor" class="form-stack panel admin-form" novalidate>
      <div class="form-grid">
        <label class="field">Заголовок<input name="title" value="${esc(e.title)}" required maxlength="160"></label>
        <label class="field">Slug (URL)<input name="slug" value="${esc(e.slug)}" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="80"></label>
      </div>
      <div class="form-grid meta-grid">
        <label class="field">Розділ<select name="section">${meta.sections.map((s) => `<option value="${esc(s.id)}" ${s.id === e.section ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}</select></label>
        <label class="field">Тип<select name="kind">${Object.entries(KIND_LABEL).map(([k, l]) => `<option value="${k}" ${k === e.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field">Критичність<select name="severity">${SEVERITIES.map((s) => `<option ${s === e.severity ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <div class="field tag-field"><label for="tags-input">Теги (через кому)</label><input id="tags-input" name="tags" value="${esc(e.tags.join(', '))}" placeholder="nginx, http" autocomplete="off" spellcheck="false"></div>
      </div>
      <label class="field">Короткий опис<textarea name="summary" rows="2" maxlength="400">${esc(e.summary)}</textarea></label>
      <div class="editor-split">
        <label class="field">Текст (Markdown)<textarea name="body" rows="22" spellcheck="false">${esc(e.body)}</textarea></label>
        <div class="field preview-field"><span class="field-label preview-head"><span id="preview-label">Превʼю</span><span class="preview-vars" id="preview-vars" aria-live="polite"></span></span><div class="preview prose" id="preview" role="region" aria-labelledby="preview-label" data-empty="Попередній перегляд з’явиться тут…"></div>
          <p class="field-warning" id="link-warning" role="status" hidden></p></div>
      </div>
      <fieldset class="form-stack" id="steps-box"><legend class="side-title">Кроки runbook</legend>
        <div class="step-editor" id="steps"></div>
        <div><button type="button" class="btn small" id="add-step">+ крок</button></div>
      </fieldset>
      <div class="error-text" id="form-error" role="alert"></div>
      <div class="form-actions">
        <button class="btn primary" id="save" value="save">${existing ? 'Зберегти' : 'Зберегти чернетку'}</button>
        ${publishOnCreate ? '<button class="btn" id="save-publish" value="publish">Створити й опублікувати</button>' : ''}
        <a class="btn" href="/admin" id="cancel">Скасувати</a><span class="muted small-note" id="dirty-note" hidden>є незбережені зміни</span>
      </div>
    </form>`

  const form = $('#editor', main)
  const field = (name) => form.elements.namedItem(name)
  const paintPreview = () => {
    const body = field('body').value
    $('#preview', main).innerHTML = renderMarkdown(body)
    const vars = entryVars({ markdown: [body, ...steps.map((s) => s.details)], code: steps.flatMap((s) => [s.title, s.command]) })
    const host = $('#preview-vars', main)
    host.innerHTML = vars.length
      ? `змінні: ${vars.map((v) => `<code>{{${esc(v.name)}}}</code>${v.fallback ? ` = ${esc(v.fallback)}` : ' <span class="muted">(без значення)</span>'}`).join(', ')}`
      : ''
    host.title = vars.map((v) => `{{${v.name}}}${v.fallback ? ` = ${v.fallback}` : ''}`).join('\n')
    // Links the renderer refuses (javascript:, data:, quotes, spaces, code inside the URL…) stay plain text: say so.
    const bad = [...new Set(unsafeLinks([body, ...steps.map((s) => s.details)].join('\n')))]
    const warning = $('#link-warning', main)
    warning.hidden = bad.length === 0
    warning.innerHTML = bad.length
      ? `⚠ ${bad.length === 1 ? 'Посилання не стане клікабельним' : 'Посилання не стануть клікабельними'} (дозволено https://, http://, mailto:, /шлях і #якір; без пробілів і лапок): ${bad.slice(0, 5).map((u) => `<code>${esc(u.slice(0, 80) || '(порожнє)')}</code>`).join(', ')}`
      : ''
  }
  const paintSteps = () => {
    $('#steps-box', main).hidden = field('kind').value !== 'runbook'
    $('#steps', main).innerHTML = steps.map((s, i) => stepRow(s, i, steps.length)).join('')
  }

  attachTagSuggest(field('tags'), meta.tags ?? [])
  // Slug follows the title until edited by hand (emptying it resumes that); its error state follows the value.
  const refreshSlugState = () => {
    const slugInput = field('slug')
    if (isValidSlug(slugInput.value)) {
      slugInput.removeAttribute('aria-invalid')
      if (slugInput.nextElementSibling?.classList.contains('field-error')) slugInput.nextElementSibling.remove()
    } else if (slugInput.value) slugInput.setAttribute('aria-invalid', 'true')
  }
  field('title').addEventListener('input', () => {
    const next = slugFill.onTitle(field('title').value)
    if (next === null) return
    field('slug').value = next
    refreshSlugState()
  })
  field('slug').addEventListener('input', () => { slugFill.onSlug(field('slug').value); refreshSlugState() })
  const repaintPreview = debounce(paintPreview, 200)
  field('body').addEventListener('input', repaintPreview)
  field('kind').addEventListener('change', () => {
    if (field('kind').value === 'runbook' && steps.length === 0) steps = [{ title: '', details: '', command: '' }]
    paintSteps()
  })
  $('#add-step', main).addEventListener('click', () => { steps = [...steps, { title: '', details: '', command: '' }]; paintSteps() })
  $('#steps', main).addEventListener('input', (event) => {
    const row = event.target.closest('.step-row')
    const k = event.target.dataset.k
    if (!row || !k) return
    const i = Number(row.dataset.i)
    steps = steps.map((s, idx) => (idx === i ? { ...s, [k]: event.target.value } : s))
    repaintPreview()
  })
  $('#steps', main).addEventListener('click', (event) => {
    const row = event.target.closest('.step-row')
    const remove = event.target.closest('[data-remove]')
    const move = event.target.closest('[data-move]')
    if (!row || (!remove && !move)) return // clicks inside a step's fields must NOT re-render (focus loss)
    const i = Number(row.dataset.i)
    if (remove) steps = steps.filter((_, idx) => idx !== i)
    if (move) {
      const j = i + Number(move.dataset.move)
      steps = steps.map((s, idx) => (idx === i ? steps[j] : idx === j ? steps[i] : s))
    }
    paintSteps()
    markDirty() // removing / reordering steps is a change too (else «Опублікувати» would ship the old version)
  })

  let dirty = false
  const markDirty = () => { dirty = true; $('#dirty-note', main).hidden = false }
  // In-app navigation, Back/Forward and the palette ask before dropping unsaved changes (tab close: beforeunload).
  ctx.setLeaveGuard?.(() => !dirty || window.confirm('Є незбережені зміни. Вийти без збереження?'))
  const afterChange = async () => { await ctx.meta(true); ctx.refreshSidebar() }

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const publish = event.submitter?.value === 'publish'
    if (!existing) field('slug').value = slugFill.onSave(field('slug').value, field('title').value.trim())
    const payload = {
      slug: field('slug').value.trim(), section: field('section').value, kind: field('kind').value,
      severity: field('severity').value, title: field('title').value.trim(), summary: field('summary').value.trim(),
      body: field('body').value, tags: field('tags').value.split(',').map((t) => t.trim()).filter(Boolean),
      steps: field('kind').value === 'runbook' ? collectSteps(steps).steps : [],
    }
    const button = event.submitter ?? $('#save', main)
    const problem = validate(payload, steps)
    if (problem) { $('#form-error', main).textContent = showFieldError(form, problem); return }
    setBusy(button, true, existing ? 'Зберігаю…' : 'Створюю…')
    $('#form-error', main).textContent = ''
    try {
      const result = existing ? await api.update(existing.slug, payload) : await api.create({ ...payload, status: publish ? 'published' : 'draft' })
      dirty = false
      toast(existing ? 'Збережено' : publish ? 'Створено й опубліковано' : 'Чернетку створено')
      await afterChange()
      ctx.navigate(result.status === 'published' ? `/entry/${result.slug}?fresh=1` : `/admin/edit/${result.slug}`)
    } catch (error) {
      $('#form-error', main).textContent = showFieldError(form, { message: error.message, status: error.status })
      setBusy(button, false)
    }
  })

  $('#status-bar', main)?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-to]')
    if (!button) return
    if (dirty) { $('#transition-note', main).hidden = false; $('#save', main).focus(); return }
    setBusy(button, true, '…')
    try {
      const result = await api.transition(existing.slug, button.dataset.to)
      toast(`Статус: ${STATUS_LABEL[result.status]}`)
      await afterChange()
      ctx.navigate(`/admin/edit/${existing.slug}`, { replace: true, force: true })
    } catch (error) {
      toast(error.message, 'error')
      setBusy(button, false)
    }
  })

  // Unsaved-changes guard: browser prompt on tab close, two-step confirm on "Скасувати".
  form.addEventListener('input', markDirty)
  form.addEventListener('change', markDirty)
  $('#add-step', main).addEventListener('click', markDirty)
  form.addEventListener('input', (event) => {
    if (!event.target.hasAttribute?.('aria-invalid')) return
    event.target.removeAttribute('aria-invalid')
    event.target.nextElementSibling?.classList.contains('field-error') && event.target.nextElementSibling.remove()
  })
  const onBeforeUnload = (event) => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
  window.addEventListener('beforeunload', onBeforeUnload)
  const cancel = $('#cancel', main)
  cancel.addEventListener('click', (event) => {
    if (cancel.classList.contains('armed')) { dirty = false; return } // confirmed here: don't ask twice
    if (!dirty) return
    event.preventDefault()
    cancel.classList.add('armed', 'danger')
    cancel.textContent = 'Так, відкинути зміни'
    setTimeout(() => { cancel.classList.remove('armed', 'danger'); cancel.textContent = 'Скасувати' }, 4000)
  })

  paintPreview()
  paintSteps()
  field('title').focus()
  return () => window.removeEventListener('beforeunload', onBeforeUnload)
}
