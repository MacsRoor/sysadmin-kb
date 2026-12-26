// nginx reverse-proxy server block generator view.
import { $ } from '../../dom.js'
import { PROXY_DEFAULTS, buildProxy, proxyWarnings } from '../../tools/nginx-proxy.js'
import { checkField, codeFigure, fillList, liveForm, showErrors, textField } from './ui.js'

export function nginxTool(host) {
  host.innerHTML = `<section class="tool tool-wide"><h2>Генератор nginx reverse proxy</h2>
    <p>Домен, бекенд і параметри — на виході готовий <code>server {}</code> із проксі-заголовками та команда перевірки. Значення перевіряються за allow-list: <code>;</code>, <code>{</code> чи перенос рядка не додадуть директиву.</p>
    <div class="gen-split">
      <form class="gen-form" id="proxy-form" novalidate>
        <div class="gen-grid">
          ${textField('domain', 'Домен (server_name)', { wide: true })}
          ${textField('aliases', 'Додаткові імена', { wide: true, placeholder: 'www.app.example.com', hint: 'через пробіл, до 8' })}
          ${textField('upstream', 'Бекенд', { wide: true, hint: '127.0.0.1:8080, [::1]:3000 або unix:/run/app.sock' })}
          ${textField('maxBodyMb', 'client_max_body_size (МБ)', { inputmode: 'numeric', hint: '0 = без ліміту' })}
          ${textField('timeoutSec', 'Таймаути proxy (с)', { inputmode: 'numeric' })}
        </div>
        <fieldset class="checks"><legend>Опції</legend>
          ${checkField('https', 'HTTPS (Let’s Encrypt)', 'редирект 80 → 443, http2, сертифікат з /etc/letsencrypt/live')}
          ${checkField('hsts', 'HSTS', 'Strict-Transport-Security на рік, лише разом з HTTPS')}
          ${checkField('websocket', 'WebSocket', 'Upgrade / Connection через map $http_upgrade')}
        </fieldset>
      </form>
      <div class="gen-out">
        <div class="error-text" id="proxy-error" role="alert"></div>
        <div id="proxy-code"></div>
        <ul class="warn-list" id="proxy-warn"></ul>
        <h3 class="out-title">Увімкнення й перевірка</h3>
        <div id="proxy-check"></div>
      </div>
    </div></section>`
  const form = $('#proxy-form', host)
  const config = codeFigure('nginx', 'nginx')
  const check = codeFigure('bash', 'команди')
  $('#proxy-code', host).append(config.el)
  $('#proxy-check', host).append(check.el)
  liveForm(form, PROXY_DEFAULTS, (state) => {
    form.elements.hsts.disabled = !state.https
    const input = { ...state, hsts: state.https && state.hsts }
    const out = buildProxy(input)
    showErrors(form, out.errors)
    $('#proxy-error', host).textContent = out.errors.length ? 'Конфіг не згенеровано — виправте позначені поля.' : ''
    config.el.hidden = check.el.hidden = Boolean(out.errors.length)
    if (!out.errors.length) { config.set(out.config); check.set(out.check) }
    fillList($('#proxy-warn', host), out.errors.length ? [] : proxyWarnings(input).map((w) => `⚠ ${w}`))
  })
}
