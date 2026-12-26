// chmod calculator view (moved unchanged from views/tools.js).
import { $, esc } from '../../dom.js'
import { codeBlock } from '../../markdown.js'
import { BITS, SPECIAL, WHO, parseOctal, toChmodSymbolic, toOctal, toSymbolic, toggle, warnings } from '../../tools/chmod.js'

const WHO_LABEL = { owner: 'власник (u)', group: 'група (g)', other: 'інші (o)' }

export function chmodTool(host) {
  let mode = parseOctal('755')
  host.innerHTML = `<section class="tool"><h2>Калькулятор chmod</h2><p>Клацайте права або введіть число — усе синхронізується.</p>
    <div class="tool-grid">
      <div>
        <table class="perm-table"><thead><tr><th></th>${BITS.map(([ch]) => `<th>${ch}</th>`).join('')}</tr></thead>
          <tbody>${WHO.map((who) => `<tr><th>${WHO_LABEL[who]}</th>${BITS.map(([ch, bit]) => `<td><input type="checkbox" name="perm-${who}-${bit}" data-who="${who}" data-bit="${bit}" aria-label="${WHO_LABEL[who]} ${ch}"></td>`).join('')}</tr>`).join('')}
          <tr><th>спецбіти</th>${SPECIAL.map(([name, bit]) => `<td><label class="perm-special"><input type="checkbox" name="perm-special-${bit}" data-who="special" data-bit="${bit}"><span>${name}</span></label></td>`).join('')}</tr></tbody>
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
