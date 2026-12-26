// Admin: token login (sessionStorage only), entry list with two-step delete, editor with live preview.
import { adminToken, api } from '../api.js'
import { checkAuth, setLoggedOut } from '../auth-state.js'
import { GOOGLE_LABEL, isGoogleBusy, markGoogleBusy } from '../google-login.js'
import { $, debounce, esc, KIND_LABEL, kindBadge, severityBadge, slugify, toast } from '../dom.js'
import { renderMarkdown } from '../markdown.js'
import { entryVars } from '../template-vars.js'
import { clearApiCache } from '../offline.js'

const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical']
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FIELD_LABELS = { title: 'Заголовок', slug: 'Slug', section: 'Розділ', kind: 'Тип', severity: 'Критичність', tags: 'Теги', summary: 'Короткий опис', body: 'Текст', steps: 'Кроки' }

/** Client-side checks mirroring the server schema, so most mistakes never leave the browser. */
function validate(payload) {
  if (payload.title.length < 3) return { field: 'title', message: 'мінімум 3 символи' }
  if (!SLUG_RE.test(payload.slug) || payload.slug.length < 2) return { field: 'slug', message: 'лише a-z, 0-9 і дефіси між ними, напр. nginx-502' }
  if (payload.kind === 'runbook' && payload.steps.length === 0) return { field: 'steps', message: 'runbook має містити хоча б один крок із назвою' }
  return null
}

/** Maps "title: …", "steps.0.title: …" or HTTP 409 to a field, marks it invalid and focuses it. */
function showFieldError(form, { field, message, status }) {
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'))
  let name = field
  let text = message
  let stepRef = null
  const parsed = !field && message.match(/^([a-z]+)(?:\.(\d+)\.(\w+))?:\s*(.*)$/)
  if (parsed) { [, name, , , text] = parsed; stepRef = parsed[2] !== undefined ? [parsed[2], parsed[3]] : null }
  if (!name && status === 409) name = 'slug'
  const label = FIELD_LABELS[name]
  if (label) text = text.replace(new RegExp(`^${label}:\\s*`, 'i'), '')
  const target = stepRef
    ? form.querySelector(`.step-row[data-i="${stepRef[0]}"] [data-k="${stepRef[1]}"]`)
    : name === 'steps' ? form.querySelector('#add-step') : name && form.elements.namedItem(name)
  form.querySelectorAll('.field-error').forEach((el) => el.remove())
  if (target && name !== 'steps') {
    target.setAttribute('aria-invalid', 'true')
    // Inline message right under the field (the form-level message can be far away on mobile).
    const hint = document.createElement('div')
    hint.className = 'field-error'
    hint.id = `err-${name}`
    hint.textContent = text
    target.insertAdjacentElement('afterend', hint)
    target.setAttribute('aria-describedby', hint.id)
  }
  target?.focus()
  return label ? `${label}: ${text}` : text
}

const AUTH_ERRORS = {
  denied: 'Вхід через Google скасовано.',
  state: 'Сесія входу застаріла або підроблена — спробуйте ще раз.',
  google: 'Google не підтвердив вхід. Спробуйте ще раз.',
  unverified: 'Email цього Google-акаунта не підтверджено.',
  forbidden: 'Цей Google-акаунт не має доступу до адмінки.',
  not_configured: 'Вхід через Google не налаштовано на сервері.',
}

const GOOGLE_ICON = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>'

function renderLogin(main, onSuccess, { message = '', google = false } = {}) {
  main.innerHTML = `<section class="panel login-panel">
    <div class="admin-head"><h1>Вхід в адмінку</h1></div>
    <div class="login-grid">
      <div class="form-stack">
        <div class="side-title">Google-акаунт</div>
        ${google
          ? `<a class="btn google-btn" href="/api/auth/google">${GOOGLE_ICON}<span>${GOOGLE_LABEL}</span></a>
             <p class="muted small-note">Лише для облікових записів адміністраторів. Сесія діє 7 днів.</p>`
          : '<p class="muted small-note">Вхід через Google не налаштовано на сервері.</p>'}
      </div>
      <form id="login" class="form-stack">
        <div class="side-title">Або токен доступу</div>
        <label class="field">Токен доступу<input id="token" type="password" autocomplete="current-password" required placeholder="Вставте токен"></label>
        <div class="form-actions"><button class="btn primary">Увійти</button><span class="muted small-note">Токен зберігається лише до закриття вкладки.</span></div>
      </form>
    </div>
    <div class="error-text" role="alert">${esc(message)}</div>
  </section>`
  $('#login', main).addEventListener('submit', (event) => {
    event.preventDefault()
    const token = $('#token', main).value.trim()
    if (!token) { $('#token', main).setAttribute('aria-invalid', 'true'); $('#token', main).focus(); return }
    setBusy(event.submitter ?? $('#login button', main), true, 'Перевіряю…')
    adminToken.set(token)
    onSuccess()
  })
  $('.google-btn', main)?.addEventListener('click', (event) => {
    const link = event.currentTarget
    if (isGoogleBusy(link)) { event.preventDefault(); return } // no double navigation
    markGoogleBusy(link) // undone by the global pageshow handler if the user comes Back (bfcache)
  })
  return null
}

/** Disables a button and shows a spinner + label while an async action runs (no double submit). */
function setBusy(button, busy, label) {
  if (!button) return
  if (busy) {
    button.dataset.label = button.textContent
    button.textContent = label
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
  } else {
    button.textContent = button.dataset.label ?? button.textContent
    button.disabled = false
    button.removeAttribute('aria-busy')
  }
}

/** Pending "disarm" timers of two-step delete buttons (cleared once the delete is confirmed). */
const disarmTimers = new WeakMap()

async function renderList(main, ctx, identity, onLogout) {
  const who = identity.kind === 'google' ? `<span class="chip" title="Google-сесія">● ${esc(identity.email)}</span>` : '<span class="chip" title="Вхід токеном">● токен</span>'
  main.innerHTML = `<div class="admin-head"><h1>Адмінка</h1>
      <div class="form-actions">${who}<a class="btn primary" href="/admin/new">+ новий запис</a><button class="btn" id="logout">вийти</button></div></div>
    <div class="toolbar-row"><label class="inline-search"><span aria-hidden="true">⌕</span><input id="admin-q" type="search" placeholder="Знайти запис…" autocomplete="off"></label></div>
    <ul class="admin-list" id="admin-list"></ul>
    <div class="load-more"><button class="btn" id="admin-more" hidden>ще ↓</button></div>`
  let page = 1
  let q = ''

  async function load(append = false) {
    const result = await api.list({ q, page, limit: 30, sort: q ? 'recent' : 'title' }, { fresh: true })
    const html = result.data.map((e) => `<li data-slug="${esc(e.slug)}">
        ${kindBadge(e.kind)} ${severityBadge(e.severity)}
        <span class="grow"><strong>${esc(e.title)}</strong><br><span class="slug">${esc(e.slug)} · ${esc(e.section)}</span></span>
        <a class="btn small" href="/entry/${esc(e.slug)}?fresh=1">відкрити</a>
        <a class="btn small" href="/admin/edit/${esc(e.slug)}">✎ редагувати</a>
        <button class="btn small danger" data-delete="${esc(e.slug)}">видалити</button></li>`).join('')
    const list = $('#admin-list', main)
    list.innerHTML = append ? list.innerHTML + html : html || '<li class="muted">Порожньо</li>'
    $('#admin-more', main).hidden = !result.meta.hasMore
  }

  const showLoadError = (error, append) => {
    toast(`Не вдалося завантажити записи: ${error.message}`, 'error')
    if (append) page -= 1 // so the next "ще" retries the same page
    else $('#admin-list', main).innerHTML = `<li class="error-text" role="alert">Не вдалося завантажити записи: ${esc(error.message)}</li>`
  }

  $('#logout', main).addEventListener('click', onLogout)
  $('#admin-q', main).addEventListener('input', debounce((e) => {
    q = e.target.value.trim()
    page = 1
    load().catch((error) => showLoadError(error, false))
  }, 250))
  $('#admin-more', main).addEventListener('click', async (event) => {
    const more = event.currentTarget
    page += 1
    setBusy(more, true, 'завантажую…')
    try {
      await load(true)
    } catch (error) {
      showLoadError(error, true)
    } finally {
      setBusy(more, false)
    }
  })
  $('#admin-list', main).addEventListener('click', async (event) => {
    const button = event.target.closest('[data-delete]')
    if (!button) return
    if (button.getAttribute('aria-busy') === 'true') return
    if (!button.classList.contains('armed')) {
      button.classList.add('armed')
      button.textContent = 'так, видалити'
      disarmTimers.set(button, setTimeout(() => {
        if (button.getAttribute('aria-busy') === 'true') return // request in flight: keep "видаляю…"
        button.classList.remove('armed')
        button.textContent = 'видалити'
      }, 3000))
      return
    }
    clearTimeout(disarmTimers.get(button))
    disarmTimers.delete(button)
    setBusy(button, true, 'видаляю…')
    try {
      await api.remove(button.dataset.delete)
      button.closest('li').remove()
      toast('Видалено')
      await ctx.meta(true)
      ctx.refreshSidebar()
    } catch (error) {
      toast(error.message, 'error')
      setBusy(button, false)
      button.classList.remove('armed')
      button.textContent = 'видалити'
    }
  })
  await load().catch((error) => showLoadError(error, false))
  return null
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

async function renderEditor(main, slug, ctx) {
  const meta = await ctx.meta()
  const existing = slug ? await api.entry(slug, { fresh: true }) : null
  const e = existing ?? { slug: '', section: meta.sections[0]?.id, kind: 'article', severity: 'info', title: '', summary: '', body: '', tags: [], steps: [] }
  let steps = e.steps.map(({ title, details, command }) => ({ title, details, command }))
  let slugTouched = Boolean(existing)

  main.innerHTML = `<div class="crumbs"><a href="/admin">адмінка</a> / ${existing ? `редагування ${esc(existing.slug)}` : 'новий запис'}</div>
    <form id="editor" class="form-stack panel admin-form" novalidate>
      <div class="form-grid">
        <label class="field">Заголовок<input name="title" value="${esc(e.title)}" required maxlength="160"></label>
        <label class="field">Slug (URL)<input name="slug" value="${esc(e.slug)}" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="80"></label>
      </div>
      <div class="form-grid meta-grid">
        <label class="field">Розділ<select name="section">${meta.sections.map((s) => `<option value="${esc(s.id)}" ${s.id === e.section ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}</select></label>
        <label class="field">Тип<select name="kind">${Object.entries(KIND_LABEL).map(([k, l]) => `<option value="${k}" ${k === e.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field">Критичність<select name="severity">${SEVERITIES.map((s) => `<option ${s === e.severity ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label class="field">Теги (через кому)<input name="tags" value="${esc(e.tags.join(', '))}" placeholder="nginx, http"></label>
      </div>
      <label class="field">Короткий опис<textarea name="summary" rows="2" maxlength="400">${esc(e.summary)}</textarea></label>
      <div class="editor-split">
        <label class="field">Текст (Markdown)<textarea name="body" rows="22" spellcheck="false">${esc(e.body)}</textarea></label>
        <div class="field preview-field"><span class="field-label preview-head"><span id="preview-label">Превʼю</span><span class="preview-vars" id="preview-vars" aria-live="polite"></span></span><div class="preview prose" id="preview" role="region" aria-labelledby="preview-label" data-empty="Попередній перегляд з’явиться тут…"></div></div>
      </div>
      <fieldset class="form-stack" id="steps-box"><legend class="side-title">Кроки runbook</legend>
        <div class="step-editor" id="steps"></div>
        <div><button type="button" class="btn small" id="add-step">+ крок</button></div>
      </fieldset>
      <div class="error-text" id="form-error" role="alert"></div>
      <div class="form-actions"><button class="btn primary" id="save">${existing ? 'Зберегти' : 'Створити'}</button><a class="btn" href="/admin" id="cancel">Скасувати</a><span class="muted small-note" id="dirty-note" hidden>є незбережені зміни</span></div>
    </form>`

  const form = $('#editor', main)
  const field = (name) => form.elements.namedItem(name)
  const paintPreview = () => {
    const body = field('body').value
    $('#preview', main).innerHTML = renderMarkdown(body)
    // Placeholders show their defaults in the preview; list them so the author sees what is a variable.
    const vars = entryVars({ markdown: [body, ...steps.map((s) => s.details)], code: steps.flatMap((s) => [s.title, s.command]) })
    const host = $('#preview-vars', main)
    host.innerHTML = vars.length
      ? `змінні: ${vars.map((v) => `<code>{{${esc(v.name)}}}</code>${v.fallback ? ` = ${esc(v.fallback)}` : ' <span class="muted">(без значення)</span>'}`).join(', ')}`
      : ''
    host.title = vars.map((v) => `{{${v.name}}}${v.fallback ? ` = ${v.fallback}` : ''}`).join('\n') // full list on hover
  }
  const paintSteps = () => {
    $('#steps-box', main).hidden = field('kind').value !== 'runbook'
    $('#steps', main).innerHTML = steps.map((s, i) => stepRow(s, i, steps.length)).join('')
  }

  field('title').addEventListener('input', () => { if (!slugTouched) field('slug').value = slugify(field('title').value) })
  field('slug').addEventListener('input', () => { slugTouched = true })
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
    repaintPreview() // step titles/commands/details can add variables
  })
  $('#steps', main).addEventListener('click', (event) => {
    const row = event.target.closest('.step-row')
    const remove = event.target.closest('[data-remove]')
    const move = event.target.closest('[data-move]')
    // Clicks inside a step's fields must NOT re-render: that would destroy the focused input.
    if (!row || (!remove && !move)) return
    const i = Number(row.dataset.i)
    if (remove) steps = steps.filter((_, idx) => idx !== i)
    if (move) {
      const j = i + Number(move.dataset.move)
      steps = steps.map((s, idx) => (idx === i ? steps[j] : idx === j ? steps[i] : s))
    }
    paintSteps()
  })

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    const payload = {
      slug: field('slug').value.trim(), section: field('section').value, kind: field('kind').value,
      severity: field('severity').value, title: field('title').value.trim(), summary: field('summary').value.trim(),
      body: field('body').value, tags: field('tags').value.split(',').map((t) => t.trim()).filter(Boolean),
      steps: field('kind').value === 'runbook' ? steps.filter((s) => s.title.trim()) : [],
    }
    const save = $('#save', main)
    const problem = validate(payload)
    if (problem) { $('#form-error', main).textContent = showFieldError(form, problem); return }
    setBusy(save, true, existing ? 'Зберігаю…' : 'Створюю…')
    $('#form-error', main).textContent = ''
    try {
      const result = existing ? await api.update(existing.slug, payload) : await api.create(payload)
      dirty = false
      toast(existing ? 'Збережено' : 'Створено')
      await ctx.meta(true)
      ctx.refreshSidebar()
      ctx.navigate(`/entry/${result.slug}?fresh=1`)
    } catch (error) {
      $('#form-error', main).textContent = showFieldError(form, { message: error.message, status: error.status })
      setBusy(save, false)
    }
  })

  // Unsaved-changes guard: browser prompt on tab close, two-step confirm on "Скасувати".
  let dirty = false
  const markDirty = () => { dirty = true; $('#dirty-note', main).hidden = false }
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
    if (!dirty || cancel.classList.contains('armed')) return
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

export async function renderAdmin(main, { mode, slug, query }, ctx) {
  const retry = () => renderAdmin(main, { mode, slug }, ctx)
  const authError = query?.get('auth_error')
  if (authError) history.replaceState(null, '', '/admin') // don't keep the error in the URL
  main.innerHTML = '<div class="skeleton"></div>'
  const identity = await checkAuth({ force: true })
  if (ctx.signal?.aborted) return null
  if (!identity.ok) {
    const message = authError ? AUTH_ERRORS[authError] ?? 'Не вдалося увійти.' : identity.message
    return renderLogin(main, retry, { message, google: identity.google })
  }
  const onLogout = async () => {
    try {
      if (identity.kind === 'google') await api.logout()
    } catch (error) {
      toast(error.message, 'error')
    }
    setLoggedOut() // hides «Адмін» + «Редагувати» immediately
    await clearApiCache() // nothing seen during the admin session stays in the offline cache
    toast('Ви вийшли з адмінки')
    renderAdmin(main, { mode: 'list' }, ctx)
  }
  if (mode === 'list') return renderList(main, ctx, identity, onLogout)
  return renderEditor(main, mode === 'edit' ? slug : null, ctx)
}
