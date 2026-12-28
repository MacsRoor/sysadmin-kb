// «Довідники» (/guides): how to use the site, write content and run it. Static: 0 requests to the Worker / D1.
// ROLE_TABLE mirrors the RBAC matrix in src/rbac.ts — a test fails if a cell disagrees with the server.
import { esc } from '../dom.js'
import { codeBlock } from '../markdown.js'

export const GUIDES_TITLE = 'Довідники'

export const ROLES = [
  ['super_admin', 'Суперадмін', 'SA'],
  ['editor', 'Редактор', 'Ред.'],
  ['author', 'Автор', 'Авт.'],
  ['contributor', 'Дописувач', 'Доп.'],
  ['viewer', 'Глядач', 'Глд.'],
]

/** [what the role may do, permission in src/rbac.ts]. Ownership rules are stated in the text below the table. */
export const ROLE_TABLE = [
  ['Відкрити адмінку (вкладка «Записи»)', 'cms.access'],
  ['Створювати чернетки', 'entry.create'],
  ['Редагувати власну чернетку', 'entry.edit.own.draft'],
  ['Подавати власну чернетку на рев’ю', 'entry.submit.own'],
  ['Редагувати й відкликати своє з рев’ю', 'entry.edit.own.review'],
  ['Бачити чужі неопубліковані записи', 'entry.read.any'],
  ['Редагувати будь-який запис', 'entry.edit.any'],
  ['Публікувати й знімати з публікації', 'entry.publish'],
  ['Архівувати й повертати з архіву', 'entry.archive'],
  ['Змінювати slug опублікованого запису', 'entry.slug.published'],
  ['Класти у кошик власні неопубліковані', 'entry.trash.own'],
  ['Класти у кошик будь-які записи', 'entry.trash.any'],
  ['Відновлювати будь-які записи з кошика', 'entry.restore.any'],
  ['Видаляти з кошика назавжди', 'entry.purge'],
  ['Змінювати автора запису', 'entry.author.change'],
  ['Керувати користувачами й ролями', 'users.manage'],
  ['Читати аудит-лог', 'audit.read'],
  ['Бачити й завершувати власні сесії', 'sessions.own'],
]

/** Granted permissions per role — the same lists as MATRIX in src/rbac.ts (kept in sync by tests/guides.test.ts). */
const AUTHOR_BASE = ['cms.access', 'sessions.own', 'entry.read.own', 'entry.create', 'entry.edit.own.draft', 'entry.submit.own']
export const GRANTS = {
  super_admin: ROLE_TABLE.map(([, permission]) => permission),
  editor: ['cms.access', 'sessions.own', 'entry.create', 'entry.edit.own.draft', 'entry.edit.own.review', 'entry.edit.any', 'entry.submit.own',
    'entry.read.any', 'entry.publish', 'entry.archive', 'entry.slug.published', 'entry.trash.own', 'entry.trash.any', 'entry.restore.any'],
  author: [...AUTHOR_BASE, 'entry.edit.own.review', 'entry.trash.own'],
  contributor: AUTHOR_BASE,
  viewer: ['sessions.own'],
}

export const SECTIONS = [
  ['for-users', 'Для користувачів'],
  ['for-authors', 'Для авторів і редакторів'],
  ['for-admins', 'Для суперадміна'],
]

const TOOLS = [
  ['chmod', 'chmod', 'права доступу rwx ⇄ 755, setuid/setgid/sticky'],
  ['cidr', 'CIDR і підмережі', 'маска, діапазон адрес, кількість хостів'],
  ['cron', 'cron', 'розклад людською мовою і найближчі запуски'],
  ['systemd', 'systemd-юніт', 'сервіс-юніт (.service) із безпечними налаштуваннями пісочниці'],
  ['nginx', 'nginx proxy', 'reverse proxy з HTTPS, HSTS і WebSocket'],
  ['commands', 'tar / rsync / find', 'команди з правильним екрануванням аргументів'],
  ['x509', 'TLS-сертифікат', 'розбір PEM: строк дії, SAN, ланцюжок, відбиток'],
]

const kbd = (...keys) => keys.map((k) => `<kbd>${esc(k)}</kbd>`).join(' ')
const code = (text) => `<code>${esc(text)}</code>`

function roleTable() {
  const head = ROLES.map(([, label, short]) => `<th scope="col"><abbr title="${esc(label)}">${esc(short)}</abbr></th>`).join('')
  const rows = ROLE_TABLE.map(([label, permission]) => `<tr><th scope="row">${esc(label)}</th>${ROLES.map(([role, roleLabel]) => {
    const yes = GRANTS[role].includes(permission)
    return `<td class="${yes ? 'yes' : 'no'}"><span aria-hidden="true">${yes ? '✓' : '—'}</span><span class="sr-only">${esc(roleLabel)}: ${yes ? 'так' : 'ні'}</span></td>`
  }).join('')}</tr>`).join('')
  return `<div class="role-table-wrap"><table class="role-table"><caption class="sr-only">Права ролей</caption><thead><tr><th scope="col">Дія</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
  <p class="muted small-note">${ROLES.map(([, label, short]) => `${esc(short)} — ${esc(label)}`).join(' · ')}</p>`
}

const USERS = `
  <h3>Пошук</h3>
  <ul>
    <li>Один рядок пошуку в шапці: ${kbd('Ctrl', 'K')} або ${kbd('/')} відкриває палітру — миттєвий повнотекстовий пошук по назві, короткому опису й тексту запису (команди в блоках коду — теж частина тексту), а також швидкі переходи. ${kbd('↑')} ${kbd('↓')} — вибір, ${kbd('Enter')} — відкрити, ${kbd('Esc')} — закрити.</li>
    <li>Пошук працює кирилицею й латиницею; запит від 2 символів. «Показати всі результати» відкриває бібліотеку з цим запитом.</li>
  </ul>
  <h3>Гарячі клавіші</h3>
  <ul>
    <li>${kbd('g')} ${kbd('h')} — бібліотека, ${kbd('g')} ${kbd('r')} — усі runbook'и, ${kbd('g')} ${kbd('t')} — інструменти.</li>
    <li>${kbd('j')} / ${kbd('k')} — наступний / попередній запис у списку, ${kbd('c')} — копіювати перший блок коду, ${kbd('?')} — підказка з усіма клавішами.</li>
  </ul>
  <h3>Фільтри й теги</h3>
  <ul>
    <li>Розділ, тип, критичність, теги й сортування — в одному рядку над списком; стан фільтрів зберігається в URL, тож посиланням можна поділитися.</li>
    <li>Теги вибираються кількома (до 5) і поєднуються логікою <strong>AND</strong>: ${code('#docker')} + ${code('#nginx')} покаже лише записи з обома тегами. Клік по ${code('#тегу')} у рядку додає або знімає його.</li>
  </ul>
  <h3>Змінні підстановки</h3>
  <p>Якщо в командах запису є змінні на кшталт ${code('{{domain}}')}, над ним з’являється панель «Змінні підстановки». Введіть значення — усі команди оновляться одразу й копіюватимуться вже з ним. Значення зберігаються лише у вашому браузері.</p>
  <h3>Runbook'и та звіт інциденту</h3>
  <ul>
    <li>Runbook — покроковий план дій під час інциденту. Позначайте кроки галочками: фіксується час, видно прогрес, працює таймер інциденту.</li>
    <li>У полі «Нотатка інженера» записуйте спостереження. Кнопка «Звіт інциденту» копіює Markdown-звіт: виконані й пропущені кроки, час (локальний і UTC), параметри, посилання.</li>
    <li>Стан чекліста зберігається в браузері; плашка внизу екрана повертає до незавершеного runbook'а.</li>
  </ul>
  <h3>Інструменти</h3>
  <p>Усі сім працюють прямо в браузері — дані нікуди не надсилаються:</p>
  <ul>${TOOLS.map(([id, label, what]) => `<li><a href="/tools/${id}">${esc(label)}</a> — ${esc(what)}.</li>`).join('')}</ul>
  <h3>Офлайн-режим</h3>
  <p>Сайт встановлюється як застосунок (PWA). Оболонка й уже відкриті записи доступні без мережі; угорі з’являється позначка «офлайн», а записи оновлюються, щойно зв’язок повернеться. Адмінка офлайн не працює й нічого не кешує.</p>`

const AUTHORS = `
  <h3>Редактор</h3>
  <ul>
    <li>«Адмінка → + новий запис»: заголовок (slug для URL пропонується автоматично), розділ, тип (стаття, шпаргалка, runbook), критичність, теги, короткий опис і текст у Markdown; поруч — живе превʼю.</li>
    <li>Теги: почніть вводити — з’являться наявні теги (${kbd('↑')} ${kbd('↓')} — вибір, ${kbd('Enter')} / ${kbd('Tab')} — вставити, ${kbd('Esc')} — закрити). Нові теги теж можна, але краще повторно використовувати наявні.</li>
    <li>Кнопки зміни статусу недоступні, поки є незбережені зміни: спершу «Зберегти».</li>
  </ul>
  <h3>Markdown і змінні</h3>
  <ul>
    <li>Заголовки ${code('##')} / ${code('###')}, списки ${code('-')} і ${code('1.')}, ${code('**жирний**')}, ${code('`код`')}, посилання ${code('[текст](https://…)')}, блоки коду з мовою: ${code('```bash')}.</li>
    <li>Змінна в коді: ${code('{{domain}}')} або зі значенням за замовчуванням ${code('{{domain|example.com}}')}. Імена — латиниця, цифри й ${code('_')} (до 32 символів, не з цифри); читач побачить поле для кожної змінної.</li>
  </ul>
  <h3>Кроки runbook'а</h3>
  <p>Кожен крок — коротка назва (що зробити), пояснення (навіщо й що перевірити) і за потреби одна команда. Кроки йдуть у порядку виконання: від безпечної діагностики до змін. Runbook без жодного кроку зберегти не можна.</p>
  <h3>Життєвий цикл запису</h3>
  <p class="lifecycle">${['Чернетка', 'На рев’ю', 'Опубліковано', 'Архів'].map((s) => `<span class="status-badge">${esc(s)}</span>`).join(' → ')} · за правами ролі — у <span class="status-badge">Кошик</span>, звідти відновити або видалити назавжди</p>
  <ul>
    <li>Публічно видно <strong>лише опубліковане</strong>: чернетки, рев’ю, архів і кошик не потрапляють ні в пошук, ні в лічильники, ні в sitemap.</li>
    <li>Дописувач і автор пишуть чернетки й подають їх на рев’ю; редактор повертає на доопрацювання, публікує або архівує.</li>
    <li>«Власні» дії (позначено «власну», «своє») стосуються лише записів, автором яких ви є. Опублікований запис автор не редагує — це робить редактор.</li>
  </ul>
  <h3>Права ролей</h3>
  ${roleTable()}`

const BACKUP = `mkdir -p backups
npx wrangler d1 export sysadmin-kb --remote --no-schema \\
  --table users --table sections --table entries --table tags --table entry_tags --table runbook_steps \\
  --table audit_logs --output backups/sysadmin-kb-$(date +%F).sql`

const RESTORE = `npx wrangler d1 migrations apply sysadmin-kb --local --persist-to .restore-test
npx wrangler d1 execute sysadmin-kb --local --persist-to .restore-test --file backups/sysadmin-kb-YYYY-MM-DD.sql`

const ADMINS = `
  <h3>Облікові записи (Joiner · Mover · Leaver)</h3>
  <ul>
    <li><strong>Запрошення.</strong> «Адмінка → Користувачі та ролі»: email Google-акаунта, роль і (необов’язково) ім’я. Увійти можуть лише запрошені; чужий Google-вхід нічого не записує в базу.</li>
    <li><strong>Лист-запрошення.</strong> Якщо пошту налаштовано (Mailtrap, секрет <code>MAILTRAP_API_TOKEN</code>), людина одразу отримує лист із кнопкою «Відкрити адмін-панель», яка веде прямо на <code>/admin</code>, без трекінг-редиректів; під формою видно, чи лист пішов. Не вийшло — «Повторити» або «Скопіювати текст запрошення» й надіслати його в месенджер. Поки запрошений ще не входив, у списку є «надіслати лист ще раз» (не частіше ніж раз на 5 хвилин на людину).</li>
    <li><strong>Зміна ролі</strong> діє одразу: усі сесії користувача завершуються, наступний вхід — уже з новою роллю.</li>
    <li><strong>Блокування</strong> миттєво завершує всі сесії; розблокування повертає доступ без нового запрошення.</li>
    <li><strong>Анонімізація</strong> (на запит колишнього учасника): email і ім’я видаляються безповоротно, записи й аудит лишаються без персональних даних.</li>
    <li>Останнього активного суперадміна не можна понизити, заблокувати чи анонімізувати — сайт не залишиться без власника. Перший суперадмін створюється входом адреси з ${code('ALLOWED_ADMIN_EMAIL')}, поки жодного активного немає.</li>
  </ul>
  <h3>Сесії</h3>
  <ul>
    <li>Сесія живе 7 днів і завершується після 24 годин без активності. У базі лежить лише SHA-256 токена, тож навіть витік таблиці не дає увійти.</li>
    <li>«Мої сесії» — перелік пристроїв і завершення будь-якої або всіх інших. Для чужого облікового запису — кнопка «Завершити сесії» у списку користувачів.</li>
  </ul>
  <h3>Аудит-лог</h3>
  <p>Кожна дія в адмінці (входи, зміни записів і статусів, керування користувачами) записується в журнал, який не можна змінити чи видалити навіть із бази. Фільтри — за дією, типом об’єкта й ID користувача. Журнал не містить email, імен, IP-адрес і токенів.</p>
  <h3>Бекап і відновлення D1</h3>
  <p>Перед кожним релізом із міграцією — бекап даних (файли в ${code('backups/')} не комітяться):</p>
  ${codeBlock(BACKUP, 'bash')}
  <p>Перевірка бекапу — в окрему локальну базу, робоча не зачіпається:</p>
  ${codeBlock(RESTORE, 'bash')}
  <h3>Безпечний відкат</h3>
  <ul>
    <li>${code('npx wrangler deployments list')} → ${code('npx wrangler rollback <VERSION_ID>')}: відкочується код і статика, дані D1 лишаються як є.</li>
    <li>Не відкочуйте нижче <strong>v0.8.0</strong>, якщо в базі є чернетки, рев’ю, архів чи кошик: старий код показав би їх публічно. Спершу перевірте це SQL-запитом із README.</li>
    <li>Після відкату перевірте ${code('/api/health')} (версія), головну й заголовки безпеки.</li>
  </ul>`

export function guidesPageHtml() {
  const bodies = { 'for-users': USERS, 'for-authors': AUTHORS, 'for-admins': ADMINS }
  return `<article class="legal guides">
    <nav class="crumbs" aria-label="Шлях"><a href="/">Бібліотека</a><span aria-hidden="true">/</span><span>${GUIDES_TITLE}</span></nav>
    <header class="entry-head legal-head">
      <h1>${GUIDES_TITLE}</h1>
      <p class="legal-meta">Коротко й по суті: як користуватися базою, як писати матеріали і як нею керувати.</p>
    </header>
    <nav class="guide-toc" aria-label="Зміст">${SECTIONS.map(([id, title], i) => `<a href="#${id}"><span class="guide-num">${i + 1}</span>${esc(title)}</a>`).join('')}</nav>
    <div class="prose legal-body">${SECTIONS.map(([id, title]) => `<section class="guide-section" id="${id}" aria-labelledby="${id}-title"><h2 id="${id}-title">${esc(title)}</h2>${bodies[id]}<p class="guide-top"><a href="#main">↑ до змісту</a></p></section>`).join('')}</div>
  </article>`
}

export function renderGuides(main) {
  const previousTitle = document.title
  main.innerHTML = guidesPageHtml()
  document.title = `${GUIDES_TITLE} — Опорник`
  return () => { document.title = previousTitle }
}
