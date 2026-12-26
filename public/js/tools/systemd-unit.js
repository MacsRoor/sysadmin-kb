// systemd service unit generator. Pure logic: validate → build text. Every value is allow-listed
// (see config-fields.js); '%' is escaped to '%%' (systemd specifiers) and ';' / trailing '\' are refused,
// so a field can never add or swallow a directive.
import { collectErrors, fieldError, intError } from './config-fields.js'

export const RESTART = ['on-failure', 'always', 'on-abnormal', 'no']
export const TYPES = ['simple', 'exec', 'notify', 'forking', 'oneshot']

/** [key, directive line(s), short Ukrainian explanation] — order matters for the generated file. */
export const HARDENING = [
  ['NoNewPrivileges', ['NoNewPrivileges=true'], 'процес і нащадки не можуть отримати нові привілеї (setuid, capabilities)'],
  ['ProtectSystem', ['ProtectSystem=strict'], 'уся ФС лише для читання, окрім ReadWritePaths='],
  ['ProtectHome', ['ProtectHome=true'], '/home, /root і /run/user недоступні'],
  ['PrivateTmp', ['PrivateTmp=true'], 'власний ізольований /tmp'],
  ['PrivateDevices', ['PrivateDevices=true'], 'немає доступу до фізичних пристроїв у /dev'],
  ['ProtectKernel', ['ProtectKernelTunables=true', 'ProtectKernelModules=true', 'ProtectKernelLogs=true'], 'заборона змінювати sysctl, вантажити модулі ядра й читати kmsg'],
  ['ProtectControlGroups', ['ProtectControlGroups=true'], 'cgroups лише для читання'],
  ['RestrictSUIDSGID', ['RestrictSUIDSGID=true'], 'не можна створювати setuid/setgid-файли'],
  ['LockPersonality', ['LockPersonality=true'], 'заборона змінювати execution domain'],
  ['RestrictRealtime', ['RestrictRealtime=true'], 'заборона realtime-планування'],
]

export const UNIT_DEFAULTS = {
  name: 'myapp', description: 'My application', type: 'simple', user: 'myapp', group: 'myapp',
  workingDirectory: '/opt/myapp', execStart: '/opt/myapp/bin/server --port 8080', environmentFile: '',
  restart: 'on-failure', restartSec: '5', readWritePaths: '/var/lib/myapp', afterNetwork: true,
  hardening: Object.fromEntries(HARDENING.map(([key]) => [key, true])),
}

const escapePercent = (text) => text.replace(/%/g, '%%')

export function validateUnit(input) {
  const name = String(input.name ?? '').replace(/\.service$/, '')
  const exec = String(input.execStart ?? '')
  return collectErrors({
    name: fieldError(name, 'unitName', { label: 'Імʼя сервісу', required: true }),
    description: fieldError(input.description, 'text', { label: 'Опис', required: true }),
    user: fieldError(input.user, 'user', { label: 'User' }),
    group: fieldError(input.group, 'user', { label: 'Group' }),
    workingDirectory: fieldError(input.workingDirectory, 'absPath', { label: 'WorkingDirectory' }),
    execStart: fieldError(exec, 'command', { label: 'ExecStart', required: true })
      || (exec.includes(';') ? 'ExecStart: «;» заборонено — для кількох команд використайте скрипт-обгортку.' : '')
      || (/\\\s*$/.test(exec) ? 'ExecStart: «\\» у кінці склеїть наступний рядок юніта.' : ''),
    environmentFile: fieldError(input.environmentFile, 'optPath', { label: 'EnvironmentFile' }),
    // Control characters are refused BEFORE splitting on whitespace (a newline must not pass as a separator).
    readWritePaths: /[\u0000-\u001f\u007f]/.test(String(input.readWritePaths ?? ''))
      ? 'ReadWritePaths: переноси рядка й керівні символи заборонені — розділяйте шляхи пробілом.'
      : (String(input.readWritePaths ?? '').split(' ').filter(Boolean)
        .map((p) => fieldError(p, 'absPath', { label: 'ReadWritePaths' })).find(Boolean) ?? ''),
    type: TYPES.includes(input.type) ? '' : 'Type: невідоме значення.',
    restart: RESTART.includes(input.restart) ? '' : 'Restart: невідоме значення.',
    restartSec: input.restart === 'no' ? '' : intError(input.restartSec, { label: 'RestartSec', min: 0, max: 3600 }),
  })
}

/** Non-blocking advice shown under the unit. */
export function unitWarnings(input) {
  const out = []
  if (!input.user) out.push(`User не задано — сервіс працюватиме від root. Створіть окремого користувача: sudo useradd --system --no-create-home --shell /usr/sbin/nologin ${String(input.name || 'myapp').replace(/[^A-Za-z0-9_.@-]/g, '').slice(0, 32)}`)
  if (input.hardening?.ProtectSystem && !String(input.readWritePaths ?? '').trim()) out.push('ProtectSystem=strict без ReadWritePaths= — сервіс не зможе нічого записати на диск.')
  if (input.hardening?.ProtectHome && /^\/(home|root)\//.test(String(input.workingDirectory ?? ''))) out.push('ProtectHome=true, але WorkingDirectory у /home чи /root — сервіс не запуститься.')
  if (input.type === 'oneshot' && input.restart === 'always') out.push('Type=oneshot не підтримує Restart=always.')
  return out
}

/** → { errors, filename, unit, install }. With errors, unit/install are empty strings. */
export function buildUnit(input) {
  const errors = validateUnit(input)
  const name = String(input.name ?? '').replace(/\.service$/, '')
  if (errors.length) return { errors, filename: '', unit: '', install: '' }
  const filename = `/etc/systemd/system/${name}.service`
  const hard = HARDENING.filter(([key]) => input.hardening?.[key]).flatMap(([, lines]) => lines)
  const rw = String(input.readWritePaths ?? '').split(' ').filter(Boolean)
  const lines = [
    `# ${filename}`,
    '[Unit]',
    `Description=${escapePercent(input.description)}`,
    ...(input.afterNetwork ? ['Wants=network-online.target', 'After=network-online.target'] : []),
    '',
    '[Service]',
    `Type=${input.type}`,
    ...(input.user ? [`User=${input.user}`] : []),
    ...(input.group ? [`Group=${input.group}`] : []),
    ...(input.workingDirectory ? [`WorkingDirectory=${input.workingDirectory}`] : []),
    ...(input.environmentFile ? [`EnvironmentFile=${input.environmentFile}`] : []),
    `ExecStart=${escapePercent(input.execStart)}`,
    `Restart=${input.restart}`,
    ...(input.restart === 'no' ? [] : [`RestartSec=${Number(input.restartSec)}`]),
    ...(hard.length || rw.length ? ['', '# Hardening (перевірка: systemd-analyze security ' + name + '.service)', ...hard, ...(rw.length ? [`ReadWritePaths=${rw.join(' ')}`] : [])] : []),
    '',
    '[Install]',
    'WantedBy=multi-user.target',
  ]
  const install = [
    `sudoedit ${filename}            # вставте юніт і збережіть`,
    `sudo systemd-analyze verify ${filename}`,
    'sudo systemctl daemon-reload',
    `sudo systemctl enable --now ${name}.service`,
    `systemctl status ${name}.service --no-pager`,
    `journalctl -u ${name}.service -n 50 --no-pager`,
  ].join('\n')
  return { errors, filename, unit: lines.join('\n'), install }
}
