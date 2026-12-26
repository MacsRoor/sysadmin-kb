// cron expression builder view (moved unchanged from views/tools.js).
import { $, esc } from '../../dom.js'
import { codeBlock } from '../../markdown.js'
import { PRESETS, describeCron, nextRuns } from '../../tools/cron.js'

export function cronTool(host) {
  const names = ['хвилина', 'година', 'день міс.', 'місяць', 'день тиж.']
  host.innerHTML = `<section class="tool"><h2>Конструктор cron</h2><p>Підтримує <code>*</code>, <code>*/n</code>, діапазони, списки, назви (<code>mon-fri</code>, <code>jan</code>) і макроси <code>@daily</code>, <code>@reboot</code>.</p>
    <div class="form-stack">
      <div class="toolbar-row">${PRESETS.map(([expr, label]) => `<button type="button" class="chip" data-preset="${esc(expr)}">${esc(label)}</button>`).join('')}</div>
      <label class="field">Вираз<input id="cron-expr" value="0 9 * * 1-5" spellcheck="false" autocomplete="off" aria-describedby="cron-error"></label>
      <div class="cron-fields">${names.map((n, i) => `<label class="field">${n}<input name="cron-field-${i}" data-field="${i}" autocomplete="off" spellcheck="false"></label>`).join('')}</div>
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
