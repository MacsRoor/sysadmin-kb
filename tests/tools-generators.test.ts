import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { HARDENING, UNIT_DEFAULTS, buildUnit, unitWarnings } from '../public/js/tools/systemd-unit.js'
// @ts-expect-error plain JS module without types
import { PROXY_DEFAULTS, buildProxy, proxyWarnings } from '../public/js/tools/nginx-proxy.js'
// @ts-expect-error plain JS module without types
import { fieldError } from '../public/js/tools/config-fields.js'
// @ts-expect-error plain JS module without types
import { PRESETS, buildFind, buildRsync, buildTar, quotePath, shellQuote, splitList } from '../public/js/tools/cmd-builder.js'

type Err = { field: string; message: string }
const fields = (errors: Err[]) => errors.map((e) => e.field)
/** Directive lines only: no comments, no blanks. Used to prove no extra directive was injected. */
const directives = (text: string) => text.split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'))

describe('systemd unit generator', () => {
  it('builds a complete hardened unit and install commands from defaults', () => {
    const { errors, filename, unit, install } = buildUnit(UNIT_DEFAULTS)
    expect(errors).toEqual([])
    expect(filename).toBe('/etc/systemd/system/myapp.service')
    for (const line of ['[Unit]', 'Description=My application', 'After=network-online.target', '[Service]', 'Type=simple', 'User=myapp', 'Group=myapp',
      'WorkingDirectory=/opt/myapp', 'ExecStart=/opt/myapp/bin/server --port 8080', 'Restart=on-failure', 'RestartSec=5', 'NoNewPrivileges=true',
      'ProtectSystem=strict', 'PrivateTmp=true', 'ReadWritePaths=/var/lib/myapp', '[Install]', 'WantedBy=multi-user.target']) {
      expect(unit.split('\n')).toContain(line)
    }
    expect(install).toContain('sudo systemctl daemon-reload')
    expect(install).toContain('sudo systemctl enable --now myapp.service')
    expect(HARDENING.length).toBeGreaterThan(5)
  })

  it('omits optional directives and hardening that is switched off', () => {
    const { unit } = buildUnit({ ...UNIT_DEFAULTS, user: '', group: '', workingDirectory: '', readWritePaths: '', restart: 'no', afterNetwork: false, hardening: {} })
    expect(unit).not.toMatch(/^(User|Group|WorkingDirectory|RestartSec|ReadWritePaths|NoNewPrivileges|After)=/m)
    expect(unit).not.toContain('# Hardening')
    expect(unit).toContain('Restart=no')
  })

  it.each([
    ['description', 'ok\nExecStartPre=/bin/rm -rf /'],
    ['description', 'ok\rUser=root'],
    ['description', 'line continues \\'],
    ['name', 'my app'],
    ['name', '../../etc/passwd'],
    ['user', 'root\nGroup=wheel'],
    ['workingDirectory', '/opt/app\n[Install]'],
    ['workingDirectory', 'relative/path'],
    ['execStart', '/bin/app\nExecStartPost=/bin/sh -c evil'],
    ['execStart', '/bin/true ; /bin/rm -rf /'],
    ['execStart', '/bin/app --flag \\'],
    ['execStart', 'app --no-absolute-path'],
    ['environmentFile', '/etc/env file'],
    ['readWritePaths', '/var/lib/a /tmp\n/x'],
  ])('rejects directive injection in %s: %j', (field, value) => {
    const result = buildUnit({ ...UNIT_DEFAULTS, [field]: value })
    expect(fields(result.errors)).toContain(field)
    expect(result.unit).toBe('')
  })

  it('escapes % (systemd specifiers) and never emits more directive lines than it should', () => {
    const { unit } = buildUnit({ ...UNIT_DEFAULTS, description: 'Load 100% {braces} "quotes" #notacomment', execStart: '/usr/bin/printf %s done' })
    expect(unit).toContain('Description=Load 100%% {braces} "quotes" #notacomment')
    expect(unit).toContain('ExecStart=/usr/bin/printf %%s done')
    expect(directives(unit)).toHaveLength(directives(buildUnit(UNIT_DEFAULTS).unit).length)
  })

  it('accepts .service suffix, allowed prefixes and validates enums/numbers', () => {
    expect(buildUnit({ ...UNIT_DEFAULTS, name: 'web@1.service' }).filename).toBe('/etc/systemd/system/web@1.service')
    expect(buildUnit({ ...UNIT_DEFAULTS, execStart: '-/usr/bin/optional' }).errors).toEqual([])
    expect(buildUnit({ ...UNIT_DEFAULTS, environmentFile: '-/etc/default/myapp' }).unit).toContain('EnvironmentFile=-/etc/default/myapp')
    expect(fields(buildUnit({ ...UNIT_DEFAULTS, restart: 'sometimes' }).errors)).toEqual(['restart'])
    expect(fields(buildUnit({ ...UNIT_DEFAULTS, type: 'daemon' }).errors)).toEqual(['type'])
    expect(fields(buildUnit({ ...UNIT_DEFAULTS, restartSec: '99999' }).errors)).toEqual(['restartSec'])
    expect(fields(buildUnit({ ...UNIT_DEFAULTS, restartSec: '1e3' }).errors)).toEqual(['restartSec'])
  })

  it('warns about root, strict FS without writable paths and home dirs', () => {
    expect(unitWarnings({ ...UNIT_DEFAULTS, user: '' }).join(' ')).toMatch(/від root.*useradd --system/)
    expect(unitWarnings({ ...UNIT_DEFAULTS, readWritePaths: '' }).join(' ')).toMatch(/ReadWritePaths/)
    expect(unitWarnings({ ...UNIT_DEFAULTS, workingDirectory: '/home/me/app' }).join(' ')).toMatch(/ProtectHome/)
    expect(unitWarnings(UNIT_DEFAULTS)).toEqual([])
  })
})

describe('nginx reverse proxy generator', () => {
  it('HTTPS + HSTS + standard proxy headers + check command', () => {
    const { errors, filename, config, check } = buildProxy(PROXY_DEFAULTS)
    expect(errors).toEqual([])
    expect(filename).toBe('/etc/nginx/sites-available/app.example.com.conf')
    for (const line of ['return 301 https://$host$request_uri;', 'listen 443 ssl;', 'ssl_certificate     /etc/letsencrypt/live/app.example.com/fullchain.pem;',
      'add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;', 'client_max_body_size 10m;', 'proxy_pass http://127.0.0.1:8080;',
      'proxy_set_header Host $host;', 'proxy_set_header X-Real-IP $remote_addr;', 'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
      'proxy_set_header X-Forwarded-Proto $scheme;', 'proxy_read_timeout 60s;', 'proxy_set_header Connection "";']) {
      expect(config.split('\n').map((l: string) => l.trim())).toContain(line)
    }
    expect(check).toContain('sudo nginx -t && sudo systemctl reload nginx')
    expect(check).toContain('certbot certonly --nginx -d app.example.com')
    // Braces balance: every opened block is closed.
    expect((config.match(/{/g) ?? []).length).toBe((config.match(/}/g) ?? []).length)
  })

  it('WebSocket adds the map and Upgrade headers; HTTP-only has no TLS lines; unix socket upstream', () => {
    const ws = buildProxy({ ...PROXY_DEFAULTS, websocket: true }).config
    expect(ws).toContain('map $http_upgrade $connection_upgrade {')
    expect(ws).toContain('proxy_set_header Upgrade $http_upgrade;')
    // map is an http{}-level directive: it must sit at brace depth 0, before (outside) every server {} block.
    for (const https of [true, false]) {
      const text = buildProxy({ ...PROXY_DEFAULTS, websocket: true, https }).config.split('\n').filter((l: string) => !l.trim().startsWith('#')).join('\n')
      const at = text.indexOf('map $http_upgrade')
      const before = text.slice(0, at)
      expect((before.match(/{/g) ?? []).length - (before.match(/}/g) ?? []).length).toBe(0)
      expect(at).toBeLessThan(text.indexOf('server {'))
    }
    expect(ws).toContain('proxy_set_header Connection $connection_upgrade;')
    const plain = buildProxy({ ...PROXY_DEFAULTS, https: false }).config
    expect(plain).not.toMatch(/ssl|Strict-Transport|return 301/)
    expect(buildProxy({ ...PROXY_DEFAULTS, upstream: 'unix:/run/app/app.sock' }).config).toContain('proxy_pass http://unix:/run/app/app.sock:;')
    expect(buildProxy({ ...PROXY_DEFAULTS, upstream: '[::1]:3000', maxBodyMb: '0', timeoutSec: '300' }).config).toMatch(/proxy_pass http:\/\/\[::1\]:3000;[\s\S]*proxy_connect_timeout 75s;/)
    expect(buildProxy({ ...PROXY_DEFAULTS, aliases: 'www.app.example.com' }).config).toContain('server_name app.example.com www.app.example.com;')
  })

  it.each([
    ['domain', 'app.example.com;\n    location /admin { allow all; }'],
    ['domain', 'app.example.com; include /etc/passwd'],
    ['domain', 'evil.com\r\nserver_name x'],
    ['domain', 'app example.com'],
    ['domain', '-bad.example.com'],
    ['aliases', 'ok.example.com bad;name'],
    ['aliases', 'ok.example.com\nother.example.com'],
    ['aliases', 'ok.example.com\tother.example.com'],
    ['upstream', '127.0.0.1:8080; return 200'],
    ['upstream', '127.0.0.1:8080}\nserver {'],
    ['upstream', 'http://127.0.0.1:8080'],
    ['upstream', '127.0.0.1:70000'],
    ['maxBodyMb', '10m; autoindex on'],
    ['timeoutSec', '0'],
  ])('rejects directive injection in %s: %j', (field, value) => {
    const result = buildProxy({ ...PROXY_DEFAULTS, [field]: value })
    expect(fields(result.errors)).toContain(field)
    expect(result.config).toBe('')
  })

  it('warns about wildcard certs, plain HTTP and HSTS scope', () => {
    expect(proxyWarnings({ ...PROXY_DEFAULTS, domain: '*.example.com' }).join(' ')).toMatch(/DNS-01/)
    expect(proxyWarnings({ ...PROXY_DEFAULTS, https: false }).join(' ')).toMatch(/відкритим текстом/)
    expect(fieldError('*.example.com', 'hostname', { label: 'x' })).toBe('')
  })
})

describe('shell quoting', () => {
  it.each([
    ['simple', 'simple'], ['/var/www/site/', '/var/www/site/'], ['user@host:/path', 'user@host:/path'], ['', "''"],
    ['my dir', "'my dir'"], ["it's", "'it'\\''s'"], ['$(rm -rf /)', "'$(rm -rf /)'"], ['`id`', "'`id`'"], ['a;b|c&d', "'a;b|c&d'"],
    ['*.log', "'*.log'"], ['a\nb', "'a\nb'"], ['~/x', "'~/x'"],
  ])('shellQuote(%j) → %s', (input, expected) => {
    expect(shellQuote(input)).toBe(expected)
  })

  it('quotePath keeps ~/ expandable and neutralises leading dashes', () => {
    expect(quotePath('~/backups/my site')).toBe("~/'backups/my site'")
    expect(quotePath('~')).toBe('~')
    expect(quotePath('-rf')).toBe('./-rf')
    expect(quotePath('--delete')).toBe('./--delete')
    expect(splitList('a, b\n c,,')).toEqual(['a', 'b', 'c'])
  })
})

describe('tar / rsync / find builders', () => {
  it('every preset builds without errors', () => {
    const builders = { tar: buildTar, rsync: buildRsync, find: buildFind } as Record<string, (s: unknown) => { errors: Err[]; command: string }>
    for (const [tool, presets] of Object.entries(PRESETS as Record<string, { state: unknown }[]>)) {
      for (const preset of presets) {
        const out = builders[tool](preset.state)
        expect(out.errors, tool).toEqual([])
        expect(out.command.startsWith(tool), tool).toBe(true)
      }
    }
  })

  it('tar: create with excludes, extract with -C, zstd as a long flag', () => {
    const create = buildTar(PRESETS.tar[0].state)
    expect(create.command).toBe("tar -czf /backup/site.tar.gz --exclude=cache --exclude='*.log' --exclude-vcs --one-file-system -C /var/www site")
    expect(create.explain.map(([flag]: string[]) => flag)).toEqual(['-c', '-z', '-f', '--exclude', '--exclude-vcs', '--one-file-system', '-C'])
    expect(buildTar(PRESETS.tar[1].state).command).toBe('tar -xzvpf backup.tar.gz -C /srv/restore')
    expect(buildTar({ ...PRESETS.tar[2].state, compression: 'zstd' }).command).toBe('tar --zstd -tvf backup.tar.gz')
    expect(buildTar({ ...PRESETS.tar[1].state, directory: '' }).warnings.join(' ')).toMatch(/поточний каталог/)
  })

  it('tar/rsync/find: spaces, quotes and shell metacharacters stay inside one argument', () => {
    const tar = buildTar({ ...PRESETS.tar[0].state, archive: "/backup/my site's.tar.gz", source: 'a; rm -rf ~', excludes: '$(id), `whoami`' })
    expect(tar.command).toBe("tar -czf '/backup/my site'\\''s.tar.gz' --exclude='$(id)' --exclude='`whoami`' --exclude-vcs --one-file-system -C /var/www 'a; rm -rf ~'")
    const rsync = buildRsync({ ...PRESETS.rsync[0].state, source: '/srv/My Files/', dest: 'u@h:/dst dir/', sshPort: '2222' })
    expect(rsync.command).toContain("-e 'ssh -p 2222'")
    expect(rsync.command.endsWith("'/srv/My Files/' 'u@h:/dst dir/'")).toBe(true)
    const find = buildFind({ ...PRESETS.find[1].state, path: '/var/log dir', name: "*'.log" })
    expect(find.command).toBe("find '/var/log dir' -xdev -type f -name '*'\\''.log' -mtime +30")
  })

  it('rejects newlines/control characters and bad numbers instead of building a broken command', () => {
    expect(fields(buildTar({ ...PRESETS.tar[0].state, source: 'site\nrm -rf /' }).errors)).toEqual(['source'])
    expect(fields(buildRsync({ ...PRESETS.rsync[0].state, dest: 'x\u0000y' }).errors)).toEqual(['dest'])
    expect(fields(buildRsync({ ...PRESETS.rsync[0].state, sshPort: '22; id' }).errors)).toEqual(['sshPort'])
    expect(fields(buildFind({ ...PRESETS.find[0].state, size: '+100M -delete' }).errors)).toEqual(['size'])
    expect(fields(buildFind({ ...PRESETS.find[0].state, mtime: '30 -exec sh' }).errors)).toEqual(['mtime'])
    expect(fields(buildFind({ ...PRESETS.find[0].state, action: 'exec' }).errors)).toEqual(['action'])
    expect(fields(buildTar({ ...PRESETS.tar[0].state, archive: '' }).errors)).toEqual(['archive'])
    expect(buildTar({ ...PRESETS.tar[0].state, archive: '' }).command).toBe('')
  })

  it('rsync and find safety warnings', () => {
    expect(buildRsync({ ...PRESETS.rsync[0].state, dryRun: false }).warnings.join(' ')).toMatch(/--delete без --dry-run/)
    expect(buildRsync({ ...PRESETS.rsync[0].state, source: '/srv/data' }).warnings.join(' ')).toMatch(/без «\/»/)
    const del = buildFind({ ...PRESETS.find[2].state, action: 'delete', type: '' })
    expect(del.command.endsWith('-empty -delete')).toBe(true)
    expect(del.warnings.join(' ')).toMatch(/незворотний.*видалить усе/)
    expect(buildFind({ ...PRESETS.find[0].state, path: '-delete' }).command.startsWith('find ./-delete')).toBe(true)
  })
})
