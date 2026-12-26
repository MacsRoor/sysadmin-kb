import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { MAX_VALUE_LENGTH, MAX_VARS, cleanValue, extractVars, substitute } from '../public/js/template-vars.js'
// @ts-expect-error plain JS module without types
import { codeBlock, renderInline, renderMarkdown } from '../public/js/markdown.js'
// @ts-expect-error plain JS module without types
import { highlight, tokens } from '../public/js/highlight.js'
// @ts-expect-error plain JS module without types
import { buildReport } from '../public/js/views/runbook.js'
// @ts-expect-error plain JS module without types
import { loadValues, mergeValues } from '../public/js/views/vars-panel.js'

describe('template variables: parsing', () => {
  it('finds unique {{var}} / {{var|default}} in order; the first default wins', () => {
    const vars = extractVars([
      'ssh {{user|root}}@{{host}} -p {{port|22}}',
      'curl https://{{host|example.com}}:{{port|8080}}/ ; echo {{ user }}',
    ])
    expect(vars).toEqual([
      { name: 'user', fallback: 'root' },
      { name: 'host', fallback: 'example.com' },
      { name: 'port', fallback: '22' },
    ])
  })

  it('ignores Go/Docker templates and malformed placeholders', () => {
    const text = "docker ps --format '{{.Names}}\\t{{json .State}}' {{}} {{ 1abc }} {{a b}} {{x|}}"
    expect(extractVars([text])).toEqual([{ name: 'x', fallback: '' }])
    expect(substitute(text, {})).toContain("'{{.Names}}\\t{{json .State}}'")
  })

  it('caps the number of variables', () => {
    const many = Array.from({ length: MAX_VARS + 5 }, (_, i) => `{{v${i}}}`).join(' ')
    expect(extractVars([many])).toHaveLength(MAX_VARS)
  })

  it('tolerates missing / non-string inputs', () => {
    expect(extractVars([undefined, null, 42, ''])).toEqual([])
    expect(substitute(undefined, {})).toBe('')
  })
})

describe('template variables: substitution', () => {
  it('uses the value, else the default, else keeps the placeholder visible', () => {
    const tpl = 'systemctl restart {{service|nginx}} && curl {{host}}:{{port|80}}'
    expect(substitute(tpl, {})).toBe('systemctl restart nginx && curl {{host}}:80')
    expect(substitute(tpl, { service: 'php8.3-fpm', host: 'api.local', port: '' })).toBe('systemctl restart php8.3-fpm && curl api.local:80')
  })

  it('treats values as plain text: no regex specials, no markup, no line breaks', () => {
    expect(substitute('echo {{x}}', { x: '$& $1 $$' })).toBe('echo $& $1 $$')
    expect(cleanValue('a\nrm -rf /\r\tb\u0000c')).toBe('a rm -rf / b c')
    expect(cleanValue('y'.repeat(MAX_VALUE_LENGTH + 50))).toHaveLength(MAX_VALUE_LENGTH)
    expect(cleanValue(undefined)).toBe('')
    expect(substitute('echo {{x}}', { x: 'a\nb' })).toBe('echo a b')
  })
})

describe('template variables: rendering stays XSS-safe', () => {
  it('fenced code shows defaults and keeps the escaped template for live updates', () => {
    const html = codeBlock('curl https://{{host|example.com}}/"<b>"', 'bash')
    expect(html).toContain('data-tpl="curl https://{{host|example.com}}/&quot;&lt;b&gt;&quot;"')
    expect(html).toContain('example.com')
    expect(html).not.toContain('<b>')
  })

  it('inline code gets a template too; code without variables does not', () => {
    expect(renderInline('Порт `{{port|8080}}` і `ls`')).toBe('Порт <code data-tpl="{{port|8080}}">8080</code> і <code>ls</code>')
    expect(renderMarkdown('```bash\nls -la\n```')).not.toContain('data-tpl')
  })

  it('a malicious default never becomes markup', () => {
    const html = renderMarkdown('```bash\necho {{x|<img src=x onerror=alert(1)>}}\n```\n`{{y|"><script>}}`')
    expect(html).not.toMatch(/<img|<script/i)
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('tokens() covers the whole input and matches highlight()', () => {
    const code = 'sudo systemctl restart nginx # go <x>'
    const parts = tokens(code, 'bash')
    expect(parts.map((p: { text: string }) => p.text).join('')).toBe(code)
    expect(parts.some((p: { cls: string }) => p.cls === 'kw')).toBe(true)
    expect(highlight(code, 'bash')).toContain('&lt;x&gt;')
    expect(tokens('<x>', 'unknown')).toEqual([{ cls: '', text: '<x>' }])
  })
})

describe('incident report export', () => {
  const entry = { slug: 'runbook-ssh', title: 'SSH down', steps: [{ position: 1, title: 'ping' }, { position: 2, title: 'console' }] }
  const t0 = Date.UTC(2026, 11, 26, 8, 0, 0)

  it('includes local + UTC time, steps, note, variables and the runbook link', () => {
    const report = buildReport(entry, { startedAt: t0, stoppedAt: t0 + 90_000, checked: { 1: t0 + 60_000 }, note: 'Перезапустили sshd.\nПричина: OOM.' }, t0 + 120_000, {
      url: 'https://opornyk.pp.ua/#/e/runbook-ssh',
      vars: [{ name: 'host', value: 'db1' }],
    })
    expect(report).toContain('### Інцидент: SSH down')
    expect(report).toContain('2026-12-26 08:00:00 UTC')
    expect(report).toContain('Звіт сформовано:')
    expect(report).toContain('2026-12-26 08:02:00 UTC')
    expect(report).toContain('Виконано: 1/2')
    expect(report).toMatch(/- \[x\] \d\d:\d\d ping/)
    expect(report).toContain('- [ ] console')
    expect(report).toContain('#### Нотатка інженера\nПерезапустили sshd.\nПричина: OOM.')
    expect(report).toContain('- `host` = `db1`')
    expect(report).toContain('Runbook: https://opornyk.pp.ua/#/e/runbook-ssh')
  })

  it('omits empty sections and never breaks without a start time', () => {
    const report = buildReport(entry, { startedAt: null, stoppedAt: null, checked: {}, note: '   ' }, t0)
    expect(report).toContain('Початок: —')
    expect(report).not.toContain('Нотатка')
    expect(report).not.toContain('Параметри')
    expect(report).not.toContain('Runbook:')
  })
})

describe('saved substitution values (localStorage kb.vars)', () => {
  it('drops malformed names/values and cleans the rest', () => {
    expect(loadValues({ host: 'db1\n', 'bad name': 'x', port: 22, __proto__x: 'y', ok_1: ' a ' })).toEqual({ host: 'db1', __proto__x: 'y', ok_1: 'a' })
    expect(loadValues(null)).toEqual({})
    expect(loadValues(['x'])).toEqual({})
    expect(loadValues('x')).toEqual({})
  })

  it('merges immutably, removes emptied values and keeps the newest 50', () => {
    const saved = { a: '1', b: '2' }
    const next = mergeValues(saved, 'a', '3')
    expect(saved).toEqual({ a: '1', b: '2' })
    expect(Object.entries(next)).toEqual([['b', '2'], ['a', '3']])
    expect(mergeValues(next, 'b', '   ')).toEqual({ a: '3' })
    let many: Record<string, string> = {}
    for (let i = 0; i < 60; i += 1) many = mergeValues(many, `v${i}`, 'x')
    expect(Object.keys(many)).toHaveLength(50)
    expect(Object.keys(many)[0]).toBe('v10')
  })
})

describe('editor preview: half-typed placeholders, special characters, speed', () => {
  it('half-typed or odd braces render as literal, escaped text', () => {
    for (const partial of ['{{', '{{var|', '{{var|exa', '{{}}', '{{ }}', '{{|x}}', '}}', '{{a}', '{{a|b}']) {
      expect(extractVars([partial]), partial).toEqual([])
      const html = renderMarkdown('```bash\necho ' + partial + '\n```\n`' + partial + '`')
      expect(html, partial).not.toContain('data-tpl')
      expect(html.replace(/<[^>]+>/g, '')).toContain('echo ' + partial)
    }
  })

  it('{{{a}}} uses the inner placeholder and keeps the outer braces', () => {
    expect(extractVars(['{{{a}}}'])).toEqual([{ name: 'a', fallback: '' }])
    expect(substitute('{{{a|1}}}', {})).toBe('{1}')
    expect(substitute('{{{a}}}', { a: 'v' })).toBe('{v}')
  })

  it('quotes, <, >, & and newlines survive the template attribute and the shown text', () => {
    const code = `printf '%s' "{{msg|a<b & c>d}}" > /tmp/'x'\necho "{{msg}}"`
    const html = codeBlock(code, 'bash')
    const attr = /data-tpl="([^"]*)"/.exec(html)?.[1] ?? ''
    const decoded = attr.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    expect(decoded).toBe(code)
    const shown = renderMarkdown('```bash\n' + code + '\n```').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    expect(shown).toContain(`printf '%s' "a<b & c>d" > /tmp/'x'\necho "a<b & c>d"`)
  })

  it('a default given once applies to every later {{name}} in the document (and in the live panel)', () => {
    const html = renderMarkdown('```bash\ncurl https://{{domain|example.com}}/\n```\nДомен: `{{domain}}`\n```bash\ndig {{domain}}\n```')
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('curl https://example.com/')
    expect(text).toContain('Домен: example.com')
    expect(text).toContain('dig example.com')
    expect(substitute('dig {{domain}}', {}, { domain: 'example.com' })).toBe('dig example.com')
    expect(substitute('dig {{domain|own.example}}', {}, { domain: 'example.com' })).toBe('dig own.example')
    expect(substitute('dig {{domain}}', { domain: 'typed.example' }, { domain: 'example.com' })).toBe('dig typed.example')
  })

  it('Docker/Go templates stay verbatim next to real variables', () => {
    const html = renderMarkdown("```bash\ndocker ps --filter name={{name|app}} --format '{{.Names}} {{json .State}}'\n```")
    expect(html).toContain('data-tpl=')
    expect(html.replace(/<[^>]+>/g, '')).toContain("name=app --format &#39;{{.Names}} {{json .State}}&#39;")
  })

  it('renders a 50 000-character body full of braces quickly (no catastrophic backtracking)', () => {
    const body = ('{{a|' + 'x'.repeat(300) + ' {{ {{b {{c|d}} `{{e|f` ').repeat(130).slice(0, 50_000)
    const started = performance.now()
    renderMarkdown('```bash\n' + body + '\n```\n' + body)
    extractVars([body])
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('variables are collected from code only (where they are substituted)', () => {
  // @ts-expect-error plain JS module without types
  const load = () => import('../public/js/template-vars.js')

  it('ignores placeholders in prose, takes fenced and inline code, and raw step commands', async () => {
    const { codeSegments, entryVars } = await load()
    const body = 'Текст {{prose|x}} поза кодом.\n\n```bash\nping {{host|a.example}}\n```\nПорт `{{port|22}}`.\n```'
    expect(codeSegments(body)).toEqual(['ping {{host|a.example}}\n', '{{port|22}}'])
    expect(entryVars({ markdown: [body, 'Крок: `{{user|root}}`'], code: ['ssh {{user}}@{{host}}'] }).map((v: { name: string }) => v.name)).toEqual(['host', 'port', 'user'])
    expect(codeSegments(undefined)).toEqual([])
  })

  it('a prose-only placeholder is shown verbatim and never becomes a default', () => {
    const html = renderMarkdown('{{x|<img src=x onerror=alert(2)>}}\n\n```bash\necho {{x}}\n```')
    expect(html).not.toMatch(/<img/i)
    expect(html.replace(/<[^>]+>/g, '')).toContain('echo {{x}}')
  })
})

describe('runbook step titles take variables too', () => {
  it('the report substitutes step titles with the values in use', () => {
    const entry = { slug: 'rb', title: 'RB', steps: [{ position: 1, title: 'Перевірити {{service|nginx}}' }, { position: 2, title: 'Логи {{service}}' }] }
    const report = buildReport(entry, { startedAt: null, stoppedAt: null, checked: {} }, 0, { vars: [{ name: 'service', value: 'php8.3-fpm' }] })
    expect(report).toContain('- [ ] Перевірити php8.3-fpm')
    expect(report).toContain('- [ ] Логи php8.3-fpm')
  })
})
