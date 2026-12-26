// systemd service unit generator view.
import { $ } from '../../dom.js'
import { HARDENING, RESTART, TYPES, UNIT_DEFAULTS, buildUnit, unitWarnings } from '../../tools/systemd-unit.js'
import { checkField, codeFigure, fillList, liveForm, selectField, showErrors, textField } from './ui.js'

export function systemdTool(host) {
  host.innerHTML = `<section class="tool tool-wide"><h2>Генератор systemd-юніта</h2>
    <p>Заповніть поля — юніт і команди встановлення оновлюються одразу. Значення перевіряються за allow-list: перенос рядка, <code>;</code> чи <code>\\</code> у кінці не додадуть зайвої директиви.</p>
    <div class="gen-split">
      <form class="gen-form" id="unit-form" novalidate>
        <div class="gen-grid">
          ${textField('name', 'Імʼя сервісу', { hint: 'без .service' })}
          ${textField('description', 'Опис (Description)')}
          ${textField('user', 'User', { hint: 'порожньо = root (не радимо)' })}
          ${textField('group', 'Group')}
          ${textField('workingDirectory', 'WorkingDirectory', { wide: true })}
          ${textField('execStart', 'ExecStart', { wide: true, hint: 'абсолютний шлях і аргументи; без ; і &&' })}
          ${textField('environmentFile', 'EnvironmentFile', { wide: true, placeholder: '-/etc/default/myapp', hint: '«-» на початку: не падати, якщо файлу немає' })}
          ${selectField('type', 'Type', TYPES.map((t) => [t, t]))}
          ${selectField('restart', 'Restart', RESTART.map((r) => [r, r]))}
          ${textField('restartSec', 'RestartSec (с)', { inputmode: 'numeric' })}
          ${textField('readWritePaths', 'ReadWritePaths', { hint: 'через пробіл; потрібні при ProtectSystem=strict' })}
        </div>
        ${checkField('afterNetwork', 'Чекати мережу', 'After=network-online.target')}
        <fieldset class="checks"><legend>Hardening</legend>
          ${HARDENING.map(([key, lines, hint]) => checkField(`hardening.${key}`, lines.join(', '), hint)).join('')}
        </fieldset>
      </form>
      <div class="gen-out">
        <div class="error-text" id="unit-error" role="alert"></div>
        <div id="unit-code"></div>
        <ul class="warn-list" id="unit-warn"></ul>
        <h3 class="out-title">Встановлення</h3>
        <div id="unit-install"></div>
      </div>
    </div></section>`
  const form = $('#unit-form', host)
  const unit = codeFigure('ini', 'systemd unit')
  const install = codeFigure('bash', 'команди')
  $('#unit-code', host).append(unit.el)
  $('#unit-install', host).append(install.el)
  liveForm(form, UNIT_DEFAULTS, (state) => {
    const out = buildUnit(state)
    showErrors(form, out.errors)
    $('#unit-error', host).textContent = out.errors.length ? 'Юніт не згенеровано — виправте позначені поля.' : ''
    unit.el.hidden = install.el.hidden = Boolean(out.errors.length)
    if (!out.errors.length) { unit.set(out.unit); install.set(out.install) }
    fillList($('#unit-warn', host), out.errors.length ? [] : unitWarnings(state).map((w) => `⚠ ${w}`))
  })
}
