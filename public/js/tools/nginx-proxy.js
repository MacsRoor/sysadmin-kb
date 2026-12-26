// nginx reverse-proxy server block generator. Pure logic: validate → build text. Domains and upstream are
// allow-listed (config-fields.js), numbers are range-checked, so no field can close a block or add a directive.
import { collectErrors, fieldError, intError } from './config-fields.js'

export const PROXY_DEFAULTS = {
  domain: 'app.example.com', aliases: '', upstream: '127.0.0.1:8080', https: true, hsts: true,
  websocket: false, maxBodyMb: '10', timeoutSec: '60',
}

const names = (input) => [input.domain, ...String(input.aliases ?? '').split(' ')].filter(Boolean)

export function validateProxy(input) {
  const raw = String(input.aliases ?? '')
  const aliases = raw.split(' ').filter(Boolean)
  return collectErrors({
    domain: fieldError(input.domain, 'hostname', { label: 'Домен', required: true }),
    aliases: /[\u0000-\u001f\u007f]/.test(raw) ? 'Додаткові імена: переноси рядка заборонені — розділяйте пробілом.' : aliases.length > 8 ? 'Додаткові імена: не більше 8.' : (aliases.map((a) => fieldError(a, 'hostname', { label: `Додаткове імʼя «${a.slice(0, 40)}»` })).find(Boolean) ?? ''),
    upstream: fieldError(input.upstream, 'upstream', { label: 'Бекенд', required: true }) || portError(input.upstream),
    maxBodyMb: intError(input.maxBodyMb, { label: 'Ліміт тіла (МБ)', min: 0, max: 10240 }),
    timeoutSec: intError(input.timeoutSec, { label: 'Таймаут (с)', min: 1, max: 3600 }),
  })
}

function portError(upstream) {
  const match = /:(\d{1,5})$/.exec(String(upstream ?? ''))
  if (!match || String(upstream).startsWith('unix:')) return ''
  const port = Number(match[1])
  return port >= 1 && port <= 65535 ? '' : 'Бекенд: порт від 1 до 65535.'
}

const proxyPass = (upstream) => (upstream.startsWith('unix:') ? `http://${upstream}:` : `http://${upstream}`)

function locationBlock(input) {
  const timeout = Number(input.timeoutSec)
  return [
    '    location / {',
    `        proxy_pass ${proxyPass(input.upstream)};`,
    '        proxy_http_version 1.1;',
    '        proxy_set_header Host $host;',
    '        proxy_set_header X-Real-IP $remote_addr;',
    '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
    '        proxy_set_header X-Forwarded-Proto $scheme;',
    ...(input.websocket
      ? ['        proxy_set_header Upgrade $http_upgrade;', '        proxy_set_header Connection $connection_upgrade;']
      : ['        proxy_set_header Connection "";']),
    `        proxy_connect_timeout ${Math.min(timeout, 75)}s;`,
    `        proxy_send_timeout ${timeout}s;`,
    `        proxy_read_timeout ${timeout}s;`,
    '    }',
  ]
}

/** → { errors, filename, config, check }. With errors, config/check are empty strings. */
export function buildProxy(input) {
  const errors = validateProxy(input)
  if (errors.length) return { errors, filename: '', config: '', check: '' }
  const serverName = names(input).join(' ')
  const filename = `/etc/nginx/sites-available/${input.domain.replace(/^\*\./, 'wildcard.')}.conf`
  const body = Number(input.maxBodyMb) === 0 ? '0' : `${Number(input.maxBodyMb)}m`
  const map = input.websocket
    ? ['# WebSocket: map — директива рівня http {} (файл із sites-enabled підключається всередині http {}),', '# тому стоїть поза server {}. Якщо такий map уже є в іншому конфігу — видаліть цей блок.', 'map $http_upgrade $connection_upgrade {', '    default upgrade;', "    ''      close;", '}', '']
    : []
  const common = [`    server_name ${serverName};`, '', `    client_max_body_size ${body};`, '', ...locationBlock(input)]
  const lines = input.https
    ? [
        `# ${filename}`, ...map,
        'server {', '    listen 80;', '    listen [::]:80;', `    server_name ${serverName};`, '    return 301 https://$host$request_uri;', '}', '',
        'server {', '    listen 443 ssl;', '    listen [::]:443 ssl;', '    http2 on;            # nginx ≥ 1.25.1; для старіших: listen 443 ssl http2;',
        `    ssl_certificate     /etc/letsencrypt/live/${input.domain.replace(/^\*\./, '')}/fullchain.pem;`,
        `    ssl_certificate_key /etc/letsencrypt/live/${input.domain.replace(/^\*\./, '')}/privkey.pem;`,
        ...(input.hsts ? ['    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;'] : []),
        ...common, '}',
      ]
    : [`# ${filename}`, ...map, 'server {', '    listen 80;', '    listen [::]:80;', ...common, '}']
  const site = filename.split('/').pop()
  const check = [
    ...(input.https ? [`sudo certbot certonly --nginx ${names(input).filter((n) => !n.startsWith('*.')).map((n) => `-d ${n}`).join(' ')}   # сертифікат до першого reload`] : []),
    `sudo ln -s ${filename} /etc/nginx/sites-enabled/${site}`,
    'sudo nginx -t && sudo systemctl reload nginx',
  ].join('\n')
  return { errors, filename, config: lines.join('\n'), check }
}

export function proxyWarnings(input) {
  const out = []
  if (input.https && names(input).some((n) => n.startsWith('*.'))) out.push('Wildcard-сертифікат certbot --nginx не видасть: потрібен DNS-01 (certbot certonly --manual --preferred-challenges dns).')
  if (!input.https) out.push('Без HTTPS трафік (зокрема паролі й cookie) йде відкритим текстом.')
  if (input.https && input.hsts) out.push('HSTS з includeSubDomains браузери запамʼятовують на рік для всіх піддоменів — вмикайте, коли всі вони працюють по HTTPS.')
  if (Number(input.maxBodyMb) === 0) out.push('client_max_body_size 0 вимикає ліміт тіла запиту.')
  return out
}
