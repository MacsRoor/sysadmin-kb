// tar / rsync / find command builder. Pure logic: state → { errors, command, explain, warnings }.
// Every user value goes through shellQuote (POSIX single quotes), so spaces, quotes, $, ;, |, *, `
// and newlines can never break out of their argument.

const CONTROL = /[\u0000-\u001f\u007f]/
const SAFE = /^[A-Za-z0-9_\/.,:@%+=-]+$/
const MAX_ARG = 1000
const MAX_EXCLUDES = 20

/** One shell word, always: unchanged if made only of safe characters, otherwise single-quoted. */
export function shellQuote(value) {
  const text = String(value ?? '')
  return text && SAFE.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`
}

/** Like shellQuote, but keeps `~/` expandable and stops a path from being read as an option ('-x' → './-x'). */
export function quotePath(path) {
  const text = String(path ?? '')
  if (text === '~') return '~'
  if (text.startsWith('~/')) return text.length > 2 ? `~/${shellQuote(text.slice(2))}` : '~/'
  return shellQuote(text.startsWith('-') ? `./${text}` : text)
}

export const splitList = (text) => String(text ?? '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean)

function argError(value, label, { required = false } = {}) {
  const text = String(value ?? '')
  if (!text.trim()) return required ? `${label}: обовʼязкове поле.` : ''
  if (CONTROL.test(text)) return `${label}: переноси рядка й керівні символи заборонені.`
  return text.length > MAX_ARG ? `${label}: задовге значення.` : ''
}

function excludesError(text) {
  const list = splitList(text)
  if (list.length > MAX_EXCLUDES) return `Виключення: не більше ${MAX_EXCLUDES}.`
  return list.map((p) => argError(p, 'Виключення')).find(Boolean) ?? ''
}

const errorsOf = (checks) => Object.entries(checks).filter(([, m]) => m).map(([field, message]) => ({ field, message }))
const result = (errors, parts, explain, warnings = []) => (errors.length
  ? { errors, command: '', explain: [], warnings: [] }
  : { errors, command: parts.join(' '), explain, warnings })

/* ---------- tar ---------- */
const TAR_COMPRESSION = { gzip: ['z', 'gzip (.tar.gz)'], xz: ['J', 'xz (.tar.xz, щільніше, повільніше)'], zstd: ['--zstd', 'zstd (.tar.zst, швидко й щільно)'], none: ['', 'без стиснення'] }

export function buildTar(s) {
  const errors = errorsOf({
    archive: argError(s.archive, 'Архів', { required: true }),
    source: s.mode === 'create' ? argError(s.source, 'Що архівувати', { required: true }) : '',
    directory: argError(s.directory, 'Каталог (-C)'),
    excludes: s.mode === 'create' ? excludesError(s.excludes) : '',
    compression: TAR_COMPRESSION[s.compression] ? '' : 'Стиснення: невідоме значення.',
    mode: ['create', 'extract', 'list'].includes(s.mode) ? '' : 'Режим: невідоме значення.',
  })
  if (errors.length) return result(errors)
  const [comp, compLabel] = TAR_COMPRESSION[s.compression]
  const op = { create: ['c', 'створити архів'], extract: ['x', 'розпакувати архів'], list: ['t', 'показати вміст архіву'] }[s.mode]
  const letters = [op[0], comp.length === 1 ? comp : '', s.verbose || s.mode === 'list' ? 'v' : '', s.mode === 'extract' && s.preservePerms ? 'p' : ''].join('')
  const explain = [[`-${op[0]}`, op[1]]]
  if (comp) explain.push([comp.length === 1 ? `-${comp}` : comp, `стиснення: ${compLabel}`])
  if (letters.includes('v')) explain.push(['-v', 'виводити імена файлів'])
  if (letters.includes('p')) explain.push(['-p', 'відновити права доступу з архіву (власника — лише від root)'])
  explain.push(['-f', 'шлях до файлу архіву'])
  const parts = ['tar', `-${letters}f`, quotePath(s.archive)]
  if (comp.length > 1) parts.splice(1, 0, comp)
  // GNU tar reads "host:path" as a REMOTE archive (rsh/ssh). A local name with ":" (e.g. a timestamp) needs this.
  const colon = s.archive.includes(':')
  if (colon) { parts.splice(1, 0, '--force-local'); explain.push(['--force-local', 'ім’я архіву з «:» — локальний файл, а не host:шлях']) }
  if (s.mode === 'create') {
    for (const pattern of splitList(s.excludes)) parts.push(`--exclude=${shellQuote(pattern)}`)
    if (splitList(s.excludes).length) explain.push(['--exclude', 'не додавати файли за шаблоном'])
    if (s.excludeVcs) { parts.push('--exclude-vcs'); explain.push(['--exclude-vcs', 'пропустити .git, .svn тощо']) }
    if (s.oneFileSystem) { parts.push('--one-file-system'); explain.push(['--one-file-system', 'не переходити на інші змонтовані ФС']) }
  }
  if (s.directory) { parts.push('-C', quotePath(s.directory)); explain.push(['-C', s.mode === 'create' ? 'перейти в каталог перед архівуванням (у архіві будуть відносні шляхи)' : 'куди розпакувати']) }
  if (s.mode === 'create') parts.push(quotePath(s.source))
  const warnings = [
    ...(s.mode === 'extract' && !s.directory ? ['Без -C архів розпакується в поточний каталог.'] : []),
    ...(colon ? ['В імені архіву є «:»: GNU tar без --force-local вважав би його віддаленим (host:шлях). BSD tar (macOS) цього прапорця не знає — там перейменуйте архів.'] : []),
  ]
  return result(errors, parts, explain, warnings)
}

/* ---------- rsync ---------- */
export function buildRsync(s) {
  const port = String(s.sshPort ?? '').trim()
  const errors = errorsOf({
    source: argError(s.source, 'Джерело', { required: true }),
    dest: argError(s.dest, 'Призначення', { required: true }),
    excludes: excludesError(s.excludes),
    sshPort: port && !(/^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535) ? 'SSH-порт: від 1 до 65535.' : '',
  })
  if (errors.length) return result(errors)
  const short = [s.archive ? 'a' : 'r', s.compress ? 'z' : '', s.hardlinksAclXattr ? 'HAX' : '', s.verbose ? 'v' : ''].join('')
  const explain = [[s.archive ? '-a' : '-r', s.archive ? 'архівний режим: рекурсивно, зі збереженням прав, часу, власника й посилань' : 'рекурсивно (без збереження атрибутів)']]
  if (s.compress) explain.push(['-z', 'стискати під час передачі (корисно для мережі)'])
  if (s.hardlinksAclXattr) explain.push(['-HAX', 'зберегти жорсткі посилання, ACL і розширені атрибути'])
  if (s.verbose) explain.push(['-v', 'детальний вивід'])
  const parts = ['rsync', `-${short}`]
  if (s.delete) { parts.push('--delete'); explain.push(['--delete', 'видалити в призначенні файли, яких немає в джерелі']) }
  if (s.dryRun) { parts.push('--dry-run', '--itemize-changes'); explain.push(['--dry-run', 'лише показати, що буде зроблено (нічого не змінює)']) }
  if (s.progress) { parts.push('--info=progress2'); explain.push(['--info=progress2', 'загальний прогрес передачі']) }
  if (s.partial) { parts.push('--partial'); explain.push(['--partial', 'не видаляти частково передані файли — докачування після обриву']) }
  if (port) { parts.push('-e', shellQuote(`ssh -p ${Number(port)}`)); explain.push(['-e', `SSH на порту ${Number(port)}`]) }
  for (const pattern of splitList(s.excludes)) parts.push(`--exclude=${shellQuote(pattern)}`)
  if (splitList(s.excludes).length) explain.push(['--exclude', 'не синхронізувати файли за шаблоном'])
  parts.push(quotePath(s.source), quotePath(s.dest))
  const warnings = []
  if (s.delete && !s.dryRun) warnings.push('--delete без --dry-run: спершу запустіть із --dry-run і перегляньте список змін.')
  if (!String(s.source).endsWith('/')) warnings.push('Джерело без «/» у кінці: у призначенні буде створено сам каталог. З «/» — копіюється лише його вміст.')
  return result(errors, parts, explain, warnings)
}

/* ---------- find ---------- */
export function buildFind(s) {
  const size = String(s.size ?? '').trim()
  const mtime = String(s.mtime ?? '').trim()
  const depth = String(s.maxdepth ?? '').trim()
  const errors = errorsOf({
    path: argError(s.path, 'Де шукати', { required: true }),
    name: argError(s.name, 'Шаблон імені'),
    size: size && !/^[+-]?\d{1,9}[ckMG]?$/.test(size) ? 'Розмір: напр. +100M, -10k, 0.' : '',
    mtime: mtime && !/^[+-]?\d{1,6}$/.test(mtime) ? 'Змінено (днів): напр. +30 (старші), -1 (новіші).' : '',
    maxdepth: depth && !(/^\d{1,3}$/.test(depth) && Number(depth) <= 100) ? 'Глибина: 0–100.' : '',
    type: ['', 'f', 'd', 'l'].includes(s.type ?? '') ? '' : 'Тип: невідоме значення.',
    action: ['print', 'ls', 'delete'].includes(s.action) ? '' : 'Дія: невідоме значення.',
  })
  if (errors.length) return result(errors)
  const parts = ['find', quotePath(s.path)]
  const explain = []
  if (s.xdev) { parts.push('-xdev'); explain.push(['-xdev', 'не переходити на інші файлові системи']) }
  if (depth) { parts.push('-maxdepth', depth); explain.push(['-maxdepth', `не глибше ${depth} рівнів`]) }
  if (s.type) { parts.push('-type', s.type); explain.push(['-type', { f: 'лише файли', d: 'лише каталоги', l: 'лише символьні посилання' }[s.type]]) }
  if (s.name) { parts.push(s.ignoreCase ? '-iname' : '-name', shellQuote(s.name)); explain.push([s.ignoreCase ? '-iname' : '-name', `імʼя за шаблоном${s.ignoreCase ? ' без урахування регістру' : ''} (лапки обовʼязкові, щоб * не розкрив shell)`]) }
  if (size) { parts.push('-size', size); explain.push(['-size', `розмір ${size.startsWith('+') ? 'більше' : size.startsWith('-') ? 'менше' : 'рівно'} ${size.replace(/^[+-]/, '')}`]) }
  if (mtime) { parts.push('-mtime', mtime); explain.push(['-mtime', mtime.startsWith('+') ? `змінені понад ${mtime.slice(1)} днів тому` : mtime.startsWith('-') ? `змінені за останні ${mtime.slice(1)} днів` : `змінені рівно ${mtime} днів тому`]) }
  if (s.empty) { parts.push('-empty'); explain.push(['-empty', 'порожні файли чи каталоги']) }
  if (s.action === 'ls') { parts.push('-exec', 'ls', '-lh', '{}', '+'); explain.push(['-exec ls -lh {} +', 'показати розмір і дати знайденого (пачками, швидко)']) }
  if (s.action === 'delete') { parts.push('-delete'); explain.push(['-delete', 'ВИДАЛИТИ знайдене']) }
  const warnings = s.action === 'delete' ? ['-delete незворотний: спершу запустіть ту саму команду з дією «показати» і перегляньте список.'] : []
  if (s.action === 'delete' && !s.type && !s.name) warnings.push('-delete без -type чи -name видалить усе в каталозі, включно з підкаталогами.')
  return result(errors, parts, explain, warnings)
}

export const BUILDERS = { tar: buildTar, rsync: buildRsync, find: buildFind }

export const PRESETS = {
  tar: [
    { id: 'tar-backup', label: 'Архів каталогу (.tar.gz)', state: { mode: 'create', compression: 'gzip', archive: '/backup/site.tar.gz', source: 'site', directory: '/var/www', excludes: 'cache, *.log', verbose: false, excludeVcs: true, oneFileSystem: true, preservePerms: false } },
    { id: 'tar-extract', label: 'Розпакувати в каталог', state: { mode: 'extract', compression: 'gzip', archive: 'backup.tar.gz', source: '', directory: '/srv/restore', excludes: '', verbose: true, excludeVcs: false, oneFileSystem: false, preservePerms: true } },
    { id: 'tar-list', label: 'Переглянути вміст', state: { mode: 'list', compression: 'gzip', archive: 'backup.tar.gz', source: '', directory: '', excludes: '', verbose: true, excludeVcs: false, oneFileSystem: false, preservePerms: false } },
  ],
  rsync: [
    { id: 'rsync-ssh', label: 'Синхронізація по SSH', state: { source: '/var/www/site/', dest: 'deploy@server.example.com:/var/www/site/', archive: true, compress: true, delete: true, dryRun: true, progress: true, partial: true, hardlinksAclXattr: false, verbose: false, sshPort: '22', excludes: '.git, node_modules, *.log' } },
    { id: 'rsync-local', label: 'Локальне дзеркало (бекап)', state: { source: '/srv/data/', dest: '/mnt/backup/data/', archive: true, compress: false, delete: true, dryRun: false, progress: true, partial: false, hardlinksAclXattr: true, verbose: false, sshPort: '', excludes: '' } },
    { id: 'rsync-pull', label: 'Забрати логи з сервера', state: { source: 'admin@server.example.com:/var/log/nginx/', dest: './logs/', archive: true, compress: true, delete: false, dryRun: false, progress: true, partial: true, hardlinksAclXattr: false, verbose: false, sshPort: '', excludes: '' } },
  ],
  find: [
    { id: 'find-big', label: 'Великі файли (> 100 МБ)', state: { path: '/var', name: '', ignoreCase: false, type: 'f', size: '+100M', mtime: '', maxdepth: '', xdev: true, empty: false, action: 'ls' } },
    { id: 'find-old-logs', label: 'Старі логи (> 30 днів)', state: { path: '/var/log', name: '*.log', ignoreCase: false, type: 'f', size: '', mtime: '+30', maxdepth: '', xdev: true, empty: false, action: 'print' } },
    { id: 'find-empty', label: 'Порожні каталоги', state: { path: '/srv/data', name: '', ignoreCase: false, type: 'd', size: '', mtime: '', maxdepth: '', xdev: false, empty: true, action: 'print' } },
  ],
}
