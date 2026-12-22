// Client-side mini tools (0 Worker load): chmod, CIDR, cron.
import { $, esc } from '../dom.js'
import { codeBlock } from '../markdown.js'
import { BITS, SPECIAL, WHO, parseOctal, toChmodSymbolic, toOctal, toSymbolic, toggle, warnings } from '../tools/chmod.js'
import { parseCidr, splitSubnet } from '../tools/cidr.js'
import { PRESETS, describeCron, nextRuns } from '../tools/cron.js'

const TABS = [['chmod', 'chmod'], ['cidr', 'CIDR і підмережі'], ['cron', 'cron']]
const WHO_LABEL = { owner: 'власник (u)', group: 'група (g)', other: 'інші (o)' }

function chmodTool(host) {
  let mode = parseOctal('755')
  host.innerHTML = `<section class="tool"><h2>Калькулятор chmod</h2><p>Клацайте права або введіть число — усе синхронізується.</p>
    <div class="tool-grid">
      <div>
        <table class="perm-table"><thead><tr><th></th>${BITS.map(([ch]) => `<th>${ch}</th>`).join('')}</tr></thead>
          <tbody>${WHO.map((who) => `<tr><th>${WHO_LABEL[who]}</th>${BITS.map(([ch, bit]) => `<td><input type="checkbox" data-who="${who}" data-bit="${bit}" aria-label="${WHO_LABEL[who]} ${ch}"></td>`).join('')}</tr>`).join('')}
          <tr><th>спецбіти</th>${SPECIAL.map(([name, bit]) => `<td><label class="perm-special"><input type="checkbox" data-who="special" data-bit="${bit}"><span>${name}</span></label></td>`).join('')}</tr></tbody>
        </table>
      </div>
      <div class="form-stack">
        <label class="field">Вісімковий запис<input id="chmod-octal" inputmode="numeric" maxlength="4" value="755" aria-describedby="chmod-error" autocomplete="off"></label>
        <div class="error-text" id="chmod-error" role="alert"></div>
        <div class="big-out" id="chmod-symbolic"></div>
        <div id="chmod-cmd"></div>
        <div id="chmod-warn"></div>
      </div>
    </div></section>`

  function paint({ fromInput = false } = {}) {
    host.querySelectorAll('input[data-who]').forEach((box) => { box.checked = Boolean(mode[box.dataset.who] & Number(box.dataset.bit)) })
    if (!fromInput) $('#chmod-octal', host).value = toOctal(mode)
    $('#chmod-symbolic', host).textContent = toSymbolic(mode)
    $('#chmod-cmd', host).innerHTML = codeBlock(`chmod ${toOctal(mode)} file\nchmod ${toChmodSymbolic(mode)} file`, 'bash')
    $('#chmod-warn', host).innerHTML = warnings(mode).map((w) => `<p class="warn">⚠ ${esc(w)}</p>`).join('')
  }

  host.addEventListener('change', (e) => {
    const box = e.target.closest('input[data-who]')
    if (box) { mode = toggle(mode, box.dataset.who, Number(box.dataset.bit)); paint() }
  })
  $('#chmod-octal', host).addEventListener('input', (e) => {
    try {
      mode = parseOctal(e.target.value)
      $('#chmod-error', host).textContent = ''
      e.target.removeAttribute('aria-invalid')
      paint({ fromInput: true })
    } catch (error) {
      const show = e.target.value.length >= 3
      $('#chmod-error', host).textContent = show ? error.message : ''
      e.target.toggleAttribute('aria-invalid', show)
    }
  })
  paint()
}

function cidrTool(host) {
  host.innerHTML = `<section class="tool"><h2>Калькулятор підмереж CIDR</h2><p>IPv4: адреса з префіксом (<code>10.20.30.40/22</code>) або з маскою (<code>10.0.0.1 255.255.255.0</code>).</p>
    <div class="tool-grid">
      <div class="form-stack">
        <label class="field">Мережа<input id="cidr-input" value="192.168.10.77/26" autocomplete="off" spellcheck="false" inputmode="decimal" aria-describedby="cidr-error"></label>
        <div class="error-text" id="cidr-error" role="alert"></div>
        <label class="field">Поділити на підмережі з префіксом<select id="cidr-split"></select></label>
        <ol class="subnets" id="cidr-subnets"></ol>
      </div>
      <dl class="kv" id="cidr-out"></dl>
    </div></section>`

  function paint() {
    const text = $('#cidr-input', host).value
    try {
      const info = parseCidr(text)
      $('#cidr-error', host).textContent = ''
      $('#cidr-input', host).removeAttribute('aria-invalid')
      const rows = [
        ['Мережа', `${info.network}/${info.prefix}`], ['Маска', info.netmask], ['Wildcard', info.wildcard],
        ['Broadcast', info.broadcast], ['Перший хост', info.firstHost], ['Останній хост', info.lastHost],
        ['Хостів', info.hosts.toLocaleString('uk-UA')], ['Адрес у блоці', info.size.toLocaleString('uk-UA')],
        ['Тип', info.type], ['Маска (bin)', info.binaryMask],
      ]
      $('#cidr-out', host).innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')
      const split = $('#cidr-split', host)
      const keep = Number(split.value)
      const options = Array.from({ length: Math.min(32 - info.prefix, 8) }, (_, i) => info.prefix + i + 1)
      split.innerHTML = '<option value="">—</option>' + options.map((p) => `<option value="${p}" ${p === keep ? 'selected' : ''}>/${p} (${2 ** (p - info.prefix)} шт.)</option>`).join('')
      $('#cidr-subnets', host).innerHTML = split.value ? splitSubnet(text, Number(split.value)).map((s) => `<li>${esc(s)}</li>`).join('') : ''
    } catch (error) {
      $('#cidr-error', host).textContent = error.message
      $('#cidr-input', host).setAttribute('aria-invalid', 'true')
      $('#cidr-out', host).innerHTML = ''
    }
  }
  $('#cidr-input', host).addEventListener('input', paint)
  $('#cidr-split', host).addEventListener('change', paint)
  paint()
}

function cronTool(host) {
  const names = ['хвилина', 'година', 'день міс.', 'місяць', 'день тиж.']
  host.innerHTML = `<section class="tool"><h2>Конструктор cron</h2><p>Підтримує <code>*</code>, <code>*/n</code>, діапазони, списки, назви (<code>mon-fri</code>, <code>jan</code>) і макроси <code>@daily</code>, <code>@reboot</code>.</p>
    <div class="form-stack">
      <div class="toolbar-row">${PRESETS.map(([expr, label]) => `<button type="button" class="chip" data-preset="${esc(expr)}">${esc(label)}</button>`).join('')}</div>
      <label class="field">Вираз<input id="cron-expr" value="0 9 * * 1-5" spellcheck="false" autocomplete="off" aria-describedby="cron-error"></label>
      <div class="cron-fields">${names.map((n, i) => `<label class="field">${n}<input data-field="${i}"></label>`).join('')}</div>
      <div class="error-text" id="cron-error" role="alert"></div>
      <div class="cron-desc" id="cron-desc"></div>
      <div class="tool-grid"><div><div class="side-title">Наступні запуски (ваш час)</div><ol class="runs" id="cron-runs"></ol></div><div id="cron-line"></div></div>
    </div></section>`

  const exprInput = $('#cron-expr', host)
  const fieldInputs = [...host.querySelectorAll('input[data-field]')]

  function paint({ fromFields = false } = {}) {
    const expr = exprInput.value.trim()
    if (!fromFields) {
      const parts = expr.startsWith('@') ? [] : expr.split(/\s+/)
      fieldInputs.forEach((input, i) => { input.value = parts[i] ?? ''; input.disabled = expr.startsWith('@') })
    }
    try {
      $('#cron-desc', host).textContent = describeCron(expr)
      $('#cron-error', host).textContent = ''
      ;[exprInput, ...fieldInputs].forEach((input) => input.removeAttribute('aria-invalid'))
      const runs = nextRuns(expr)
      const isReboot = expr.toLowerCase() === '@reboot'
      $('#cron-runs', host).innerHTML = runs.length
        ? runs.map((d) => `<li>${esc(d.toLocaleString('uk-UA', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }))}</li>`).join('')
        : `<li>${isReboot ? 'після кожного завантаження' : '⚠ не спрацює жодного разу за 5 років (напр., 30 лютого)'}</li>`
      $('#cron-line', host).innerHTML = codeBlock(`# crontab -e\n${expr} /usr/local/bin/job.sh >> /var/log/job.log 2>&1`, 'bash')
    } catch (error) {
      $('#cron-error', host).textContent = error.message
      exprInput.setAttribute('aria-invalid', 'true')
      fieldInputs.forEach((input, i) => input.toggleAttribute('aria-invalid', i === error.fieldIndex))
      $('#cron-desc', host).textContent = ''
      $('#cron-runs', host).innerHTML = ''
    }
  }

  exprInput.addEventListener('input', () => paint())
  fieldInputs.forEach((input) => input.addEventListener('input', () => {
    exprInput.value = fieldInputs.map((f) => f.value.trim() || '*').join(' ')
    paint({ fromFields: true })
  }))
  host.addEventListener('click', (e) => {
    const preset = e.target.closest('[data-preset]')
    if (preset) { exprInput.value = preset.dataset.preset; paint() }
  })
  paint()
}

const TOOLS = { chmod: chmodTool, cidr: cidrTool, cron: cronTool }

export function renderTools(main, active) {
  main.innerHTML = `<div class="page-head"><h1>Інструменти</h1></div>
    <div class="tabs" role="tablist">${TABS.map(([id, label]) => `<a class="chip" role="tab" href="#/tools/${id}" aria-pressed="${id === active}" aria-selected="${id === active}">${esc(label)}</a>`).join('')}</div>
    <div id="tool-host"></div>`
  TOOLS[active]($('#tool-host', main))
  return null
}
