// "Змінні підстановки" panel: one field per unique {{var}} in the entry; every templated code element
// under `root` is re-rendered live. User values only ever reach the page via textContent / text nodes.
import { $, $$, debounce, store } from '../dom.js'
import { highlightInto } from '../highlight.js'
import { MAX_VALUE_LENGTH, cleanValue, defaultsOf, substitute } from '../template-vars.js'

export const VARS_KEY = 'kb.vars'
const MAX_STORED = 50

/** Saved values, shared across entries (type a domain once). Anything malformed is dropped. */
export function loadValues(raw = store.get(VARS_KEY, {})) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(Object.entries(raw)
    .filter(([name, value]) => /^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name) && typeof value === 'string')
    .slice(-MAX_STORED)
    .map(([name, value]) => [name, cleanValue(value)]))
}

/** Newest edit last, so the cap keeps the most recently used names; empty values are removed. */
export function mergeValues(saved, name, value) {
  const { [name]: _, ...rest } = saved
  const clean = cleanValue(value)
  const next = clean ? { ...rest, [name]: clean } : rest
  return Object.fromEntries(Object.entries(next).slice(-MAX_STORED))
}

export function applyTemplates(root, values, defaults = {}) {
  for (const element of $$('[data-tpl]', root)) {
    const text = substitute(element.dataset.tpl, values, defaults)
    if (element.closest('pre')) highlightInto(element, text, element.closest('.code')?.dataset.lang ?? '')
    else element.textContent = text
  }
}

function fieldNode(doc, variable, index) {
  const label = doc.createElement('label')
  label.className = 'field var-field'
  const name = doc.createElement('span')
  name.className = 'var-name'
  name.textContent = `{{${variable.name}}}`
  const input = doc.createElement('input')
  Object.assign(input, { name: `var-${variable.name}`, id: `var-${index}`, maxLength: MAX_VALUE_LENGTH, autocomplete: 'off', spellcheck: false, placeholder: variable.fallback || 'значення' })
  input.dataset.var = variable.name
  label.append(name, input)
  return label
}

/**
 * Mounts the panel into `host` for `vars` ([{name, fallback}]) and wires it to templated code under `root`.
 * Returns { values, cleanup }: `values()` gives [{ name, value }] (typed value or default) for reports.
 */
export function mountVarsPanel(host, root, vars) {
  if (!vars.length) return { values: () => [], cleanup: () => {} }
  let saved = loadValues()
  const defaults = defaultsOf(vars)
  const doc = host.ownerDocument
  host.innerHTML = `<section class="vars-panel" aria-labelledby="vars-title">
    <div class="vars-head">
      <h2 id="vars-title">Змінні підстановки</h2>
      <span class="vars-hint">Значення одразу підставляються в усі команди нижче й копіюються разом із ними.</span>
      <button type="button" class="btn small" data-vars-reset>скинути</button>
    </div>
    <div class="vars-grid"></div>
  </section>`
  $('.vars-grid', host).append(...vars.map((v, i) => fieldNode(doc, v, i)))
  const inputs = $$('input[data-var]', host)
  inputs.forEach((input) => { input.value = saved[input.dataset.var] ?? '' })

  const current = () => Object.fromEntries(inputs.map((input) => [input.dataset.var, input.value]))
  const persist = debounce(() => { store.set(VARS_KEY, saved) }, 300)
  const onInput = (event) => {
    const input = event.target.closest('input[data-var]')
    if (!input) return
    saved = mergeValues(saved, input.dataset.var, input.value)
    applyTemplates(root, current(), defaults)
    persist()
  }
  const onReset = (event) => {
    if (!event.target.closest('[data-vars-reset]')) return
    inputs.forEach((input) => { saved = mergeValues(saved, input.dataset.var, ''); input.value = '' })
    store.set(VARS_KEY, saved)
    applyTemplates(root, {}, defaults)
  }
  host.addEventListener('input', onInput)
  host.addEventListener('click', onReset)
  applyTemplates(root, current(), defaults)

  return {
    values: () => vars.map((v) => ({ name: v.name, value: cleanValue(current()[v.name]) || v.fallback })),
    cleanup: () => { host.removeEventListener('input', onInput); host.removeEventListener('click', onReset) },
  }
}
