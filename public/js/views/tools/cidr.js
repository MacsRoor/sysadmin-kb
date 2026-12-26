// IPv4 CIDR / subnet calculator view (moved unchanged from views/tools.js).
import { $, esc } from '../../dom.js'
import { parseCidr, splitSubnet } from '../../tools/cidr.js'

export function cidrTool(host) {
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
