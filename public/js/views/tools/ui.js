// Shared building blocks for the tool views. Static markup (labels, hints) is ours and goes through esc();
// every user-typed value only ever travels via .value / textContent / highlightInto — never innerHTML.
import { esc } from '../../dom.js'
import { highlightInto } from '../../highlight.js'

const WRAP_AT = 60

/** A live `.code` figure (same look and copy/wrap buttons as Markdown code). → { el, set(code) } */
export function codeFigure(lang, label = lang) {
  const el = document.createElement('figure')
  el.className = 'code'
  el.dataset.lang = lang
  const caption = document.createElement('figcaption')
  const name = document.createElement('span')
  name.textContent = label
  const actions = document.createElement('span')
  actions.className = 'code-actions'
  const wrap = document.createElement('button')
  Object.assign(wrap, { type: 'button', className: 'copy wrap-toggle', title: 'Переносити довгі рядки', textContent: '⤶ перенос' })
  wrap.dataset.wrap = ''
  wrap.setAttribute('aria-pressed', 'false')
  const copy = document.createElement('button')
  Object.assign(copy, { type: 'button', className: 'copy', textContent: 'копіювати' })
  copy.dataset.copy = ''
  copy.setAttribute('aria-label', `Копіювати: ${label}`)
  actions.append(wrap, copy)
  caption.append(name, actions)
  const pre = document.createElement('pre')
  pre.tabIndex = 0
  pre.setAttribute('aria-label', label)
  const code = document.createElement('code')
  pre.append(code)
  el.append(caption, pre)
  const set = (text) => {
    highlightInto(code, text, lang)
    wrap.hidden = Math.max(0, ...text.split('\n').map((line) => line.length)) <= WRAP_AT
  }
  return { el, set }
}

const describedBy = (name, hint) => `aria-describedby="err-${esc(name)}${hint ? ` hint-${esc(name)}` : ''}"`

export function textField(name, label, { hint = '', placeholder = '', wide = false, inputmode = '' } = {}) {
  return `<label class="field${wide ? ' wide' : ''}">${esc(label)}
    <input name="${esc(name)}" class="mono" autocomplete="off" spellcheck="false" autocapitalize="off"
      ${placeholder ? `placeholder="${esc(placeholder)}"` : ''} ${inputmode ? `inputmode="${esc(inputmode)}"` : ''} ${describedBy(name, hint)}>
    ${hint ? `<span class="field-hint" id="hint-${esc(name)}">${esc(hint)}</span>` : ''}
    <span class="field-error" id="err-${esc(name)}" data-error-for="${esc(name)}"></span></label>`
}

export function selectField(name, label, options) {
  return `<label class="field">${esc(label)}<select name="${esc(name)}" ${describedBy(name)}>${options.map(([value, text]) => `<option value="${esc(value)}">${esc(text)}</option>`).join('')}</select>
    <span class="field-error" id="err-${esc(name)}" data-error-for="${esc(name)}"></span></label>`
}

export function checkField(name, label, hint = '') {
  return `<label class="check"><input type="checkbox" name="${esc(name)}"><span><span class="check-label">${esc(label)}</span>${hint ? `<span class="check-hint">${esc(hint)}</span>` : ''}</span></label>`
}

/** Puts `state` into the form controls (by name; `group.key` names read nested objects). */
export function fillForm(form, state) {
  for (const control of form.querySelectorAll('[name]')) {
    const [key, sub] = control.name.split('.')
    const value = sub ? state[key]?.[sub] : state[key]
    if (control.type === 'checkbox') control.checked = Boolean(value)
    else control.value = value ?? ''
  }
}

/** Reads the form back into a fresh state object (never mutates the previous one). */
export function readForm(form) {
  let out = {}
  for (const control of form.querySelectorAll('[name]')) {
    const [key, sub] = control.name.split('.')
    const value = control.type === 'checkbox' ? control.checked : control.value
    out = sub ? { ...out, [key]: { ...out[key], [sub]: value } } : { ...out, [key]: value }
  }
  return out
}

export function showErrors(form, errors) {
  const byField = Object.fromEntries(errors.map((e) => [e.field, e.message]))
  for (const slot of form.querySelectorAll('[data-error-for]')) slot.textContent = byField[slot.dataset.errorFor] ?? ''
  for (const control of form.querySelectorAll('[name]')) control.toggleAttribute('aria-invalid', Boolean(byField[control.name]))
}

/** Replaces `list`'s items with plain-text <li>s; hides the list when empty. */
export function fillList(list, items) {
  list.replaceChildren(...items.map((text) => {
    const li = document.createElement('li')
    li.textContent = text
    return li
  }))
  list.hidden = !items.length
}

/** [[flag, text]] → <dt><code>flag</code></dt><dd>text</dd> pairs inside a <dl>. */
export function fillExplain(dl, pairs) {
  dl.replaceChildren(...pairs.flatMap(([flag, text]) => {
    const dt = document.createElement('dt')
    const code = document.createElement('code')
    code.textContent = flag
    dt.append(code)
    const dd = document.createElement('dd')
    dd.textContent = text
    return [dt, dd]
  }))
  dl.hidden = !pairs.length
}

/**
 * Wires a generator form: every input/change rebuilds the output. `paint(state)` does the rendering.
 * Returns nothing; listeners live on `form`, which is dropped with the view on route change.
 */
export function liveForm(form, initial, paint) {
  fillForm(form, initial)
  const update = () => paint(readForm(form))
  form.addEventListener('input', update)
  form.addEventListener('change', update)
  form.addEventListener('submit', (event) => event.preventDefault())
  update()
}
