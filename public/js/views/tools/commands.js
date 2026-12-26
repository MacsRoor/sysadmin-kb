// tar / rsync / find command builder view: presets, flag checkboxes, live escaped command + flag explanations.
import { $, esc } from '../../dom.js'
import { BUILDERS, PRESETS } from '../../tools/cmd-builder.js'
import { checkField, codeFigure, fillExplain, fillList, liveForm, selectField, showErrors, textField } from './ui.js'

const FORMS = {
  tar: () => `<div class="gen-grid">
      ${selectField('mode', 'Режим', [['create', 'створити архів (-c)'], ['extract', 'розпакувати (-x)'], ['list', 'переглянути вміст (-t)']])}
      ${selectField('compression', 'Стиснення', [['gzip', 'gzip (.tar.gz)'], ['xz', 'xz (.tar.xz)'], ['zstd', 'zstd (.tar.zst)'], ['none', 'без стиснення']])}
      ${textField('archive', 'Файл архіву', { wide: true })}
      ${textField('directory', 'Каталог (-C)', { hint: 'create: звідки брати; extract: куди розпакувати' })}
      ${textField('source', 'Що архівувати', { hint: 'лише для створення; відносно -C' })}
      ${textField('excludes', 'Виключення', { wide: true, placeholder: 'cache, *.log', hint: 'через кому, до 20 шаблонів' })}
    </div>
    <fieldset class="checks"><legend>Прапорці</legend>
      ${checkField('verbose', 'Докладно (-v)', 'виводити імена файлів')}
      ${checkField('preservePerms', 'Зберегти права (-p)', 'при розпакуванні')}
      ${checkField('excludeVcs', 'Без .git/.svn (--exclude-vcs)')}
      ${checkField('oneFileSystem', 'Одна ФС (--one-file-system)', 'не заходити в змонтовані /proc, /mnt…')}
    </fieldset>`,
  rsync: () => `<div class="gen-grid">
      ${textField('source', 'Джерело', { wide: true, hint: '«/» у кінці = вміст каталогу; user@host:/path для віддаленого' })}
      ${textField('dest', 'Призначення', { wide: true })}
      ${textField('sshPort', 'SSH-порт', { inputmode: 'numeric', hint: 'порожньо = за замовчуванням' })}
      ${textField('excludes', 'Виключення', { placeholder: '.git, node_modules', hint: 'через кому, до 20' })}
    </div>
    <fieldset class="checks"><legend>Прапорці</legend>
      ${checkField('archive', 'Архівний режим (-a)', 'права, власник, час, посилання')}
      ${checkField('compress', 'Стиснення (-z)', 'для передачі мережею')}
      ${checkField('dryRun', 'Пробний запуск (--dry-run)', 'показати зміни, нічого не робити')}
      ${checkField('delete', 'Видаляти зайве (--delete)', 'файли, яких немає в джерелі')}
      ${checkField('progress', 'Прогрес (--info=progress2)')}
      ${checkField('partial', 'Докачування (--partial)')}
      ${checkField('hardlinksAclXattr', 'Hardlinks, ACL, xattr (-HAX)')}
      ${checkField('verbose', 'Докладно (-v)')}
    </fieldset>`,
  find: () => `<div class="gen-grid">
      ${textField('path', 'Де шукати', { wide: true })}
      ${textField('name', 'Шаблон імені', { placeholder: '*.log' })}
      ${selectField('type', 'Тип', [['', 'будь-що'], ['f', 'файли (-type f)'], ['d', 'каталоги (-type d)'], ['l', 'посилання (-type l)']])}
      ${textField('size', 'Розмір', { placeholder: '+100M', hint: '+ більше, - менше; k, M, G' })}
      ${textField('mtime', 'Змінено (днів)', { placeholder: '+30', hint: '+30 старші, -1 новіші' })}
      ${textField('maxdepth', 'Глибина (-maxdepth)', { inputmode: 'numeric' })}
      ${selectField('action', 'Дія', [['print', 'показати шляхи'], ['ls', 'показати з розміром (ls -lh)'], ['delete', 'видалити (-delete)']])}
    </div>
    <fieldset class="checks"><legend>Прапорці</legend>
      ${checkField('ignoreCase', 'Без урахування регістру (-iname)')}
      ${checkField('xdev', 'Одна ФС (-xdev)')}
      ${checkField('empty', 'Лише порожні (-empty)')}
    </fieldset>`,
}

const TOOL_LABEL = { tar: 'tar', rsync: 'rsync', find: 'find' }

export function commandsTool(host) {
  let current = 'tar'
  let states = Object.fromEntries(Object.entries(PRESETS).map(([tool, presets]) => [tool, presets[0].state]))
  host.innerHTML = `<section class="tool tool-wide"><h2>Конструктор команд tar / rsync / find</h2>
    <p>Оберіть шаблон або налаштуйте прапорці — команда збирається з правильним екрануванням для shell (пробіли, лапки, <code>$</code>, <code>*</code> не зламають аргумент).</p>
    <div class="seg" role="group" aria-label="Утиліта">${Object.keys(FORMS).map((tool) => `<button type="button" class="chip" data-tool="${tool}">${TOOL_LABEL[tool]}</button>`).join('')}</div>
    <div class="toolbar-row presets" id="cmd-presets" aria-label="Шаблони"></div>
    <div class="gen-split">
      <form class="gen-form" id="cmd-form" novalidate></form>
      <div class="gen-out">
        <div class="error-text" id="cmd-error" role="alert"></div>
        <div id="cmd-code"></div>
        <ul class="warn-list" id="cmd-warn"></ul>
        <h3 class="out-title">Що роблять прапорці</h3>
        <dl class="kv explain" id="cmd-explain"></dl>
      </div>
    </div></section>`
  const figure = codeFigure('bash', 'команда')
  figure.el.classList.add('wrap') // one long line: wrapped by default, the toggle still switches it off
  figure.el.querySelector('[data-wrap]').setAttribute('aria-pressed', 'true')
  $('#cmd-code', host).append(figure.el)

  function mount(tool, state) {
    current = tool
    host.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)))
    $('#cmd-presets', host).innerHTML = PRESETS[tool].map((p) => `<button type="button" class="chip" data-preset="${esc(p.id)}">${esc(p.label)}</button>`).join('')
    const old = $('#cmd-form', host)
    const form = old.cloneNode(false) // fresh element = no listeners from the previous tool
    form.innerHTML = FORMS[tool]()
    old.replaceWith(form)
    liveForm(form, state, (next) => {
      states = { ...states, [tool]: next }
      const out = BUILDERS[tool](next)
      showErrors(form, out.errors)
      $('#cmd-error', host).textContent = out.errors.length ? 'Команду не зібрано — виправте позначені поля.' : ''
      figure.el.hidden = Boolean(out.errors.length)
      if (out.command) figure.set(out.command)
      fillExplain($('#cmd-explain', host), out.explain)
      fillList($('#cmd-warn', host), out.warnings.map((w) => `⚠ ${w}`))
    })
  }

  host.addEventListener('click', (event) => {
    const toolButton = event.target.closest('[data-tool]')
    if (toolButton && toolButton.dataset.tool !== current) { mount(toolButton.dataset.tool, states[toolButton.dataset.tool]); return }
    const preset = event.target.closest('[data-preset]')
    const found = preset && PRESETS[current].find((p) => p.id === preset.dataset.preset)
    if (found) mount(current, found.state)
  })
  mount(current, states[current])
}
