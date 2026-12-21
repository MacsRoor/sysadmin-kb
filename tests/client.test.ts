import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { parseOctal, toOctal, toSymbolic, toChmodSymbolic, toggle, warnings } from '../public/js/tools/chmod.js'
// @ts-expect-error plain JS module without types
import { parseCidr, splitSubnet, ipToInt, intToIp } from '../public/js/tools/cidr.js'
// @ts-expect-error plain JS module without types
import { parseCron, describeCron, nextRuns } from '../public/js/tools/cron.js'
// @ts-expect-error plain JS module without types
import { renderMarkdown } from '../public/js/markdown.js'
// @ts-expect-error plain JS module without types
import { highlight } from '../public/js/highlight.js'
// @ts-expect-error plain JS module without types
import { buildReport, formatDuration } from '../public/js/views/runbook.js'
// @ts-expect-error plain JS module without types
import { slugify, esc } from '../public/js/dom.js'

describe('chmod', () => {
  it('converts between octal, symbolic and chmod forms', () => {
    const mode = parseOctal('755')
    expect(toSymbolic(mode)).toBe('-rwxr-xr-x')
    expect(toChmodSymbolic(mode)).toBe('u=rwx,g=rx,o=rx')
    expect(toOctal(toggle(mode, 'group', 2))).toBe('775')
    expect(toSymbolic(parseOctal('4755'))).toBe('-rwsr-xr-x')
    expect(toSymbolic(parseOctal('2770'))).toBe('-rwxrws---')
    expect(toSymbolic(parseOctal('1777'))).toBe('-rwxrwxrwt')
    expect(toSymbolic(parseOctal('1776'))).toBe('-rwxrwxrwT')
    expect(toOctal(parseOctal('0644'))).toBe('644')
  })
  it('rejects invalid input and warns about risky modes', () => {
    expect(() => parseOctal('789')).toThrow()
    expect(() => parseOctal('12')).toThrow()
    expect(warnings(parseOctal('777')).length).toBe(2)
    expect(warnings(parseOctal('644'))).toEqual([])
  })
})

describe('cidr', () => {
  it('computes network facts', () => {
    expect(parseCidr('192.168.10.77/26')).toMatchObject({ network: '192.168.10.64', broadcast: '192.168.10.127', netmask: '255.255.255.192', hosts: 62, firstHost: '192.168.10.65', lastHost: '192.168.10.126', type: 'Приватна (RFC 1918)' })
    expect(parseCidr('10.0.0.1 255.255.255.0')).toMatchObject({ prefix: 24, network: '10.0.0.0' })
    expect(parseCidr('8.8.8.8')).toMatchObject({ prefix: 32, hosts: 1, type: 'Публічна' })
    expect(parseCidr('10.0.0.0/31')).toMatchObject({ hosts: 2, firstHost: '10.0.0.0', lastHost: '10.0.0.1' })
    expect(parseCidr('0.0.0.0/0')).toMatchObject({ size: 4294967296, broadcast: '255.255.255.255' })
    expect(parseCidr('100.64.1.1/10').type).toBe('CGNAT (RFC 6598)')
    expect(intToIp(ipToInt('255.255.255.255'))).toBe('255.255.255.255')
  })
  it('splits and validates', () => {
    expect(splitSubnet('10.0.0.0/24', 26)).toEqual(['10.0.0.0/26', '10.0.0.64/26', '10.0.0.128/26', '10.0.0.192/26'])
    expect(() => splitSubnet('10.0.0.0/24', 24)).toThrow()
    expect(() => parseCidr('300.1.1.1/24')).toThrow()
    expect(() => parseCidr('10.0.0.1/33')).toThrow()
    expect(() => parseCidr('10.0.0.1 255.0.255.0')).toThrow(/неперервною/)
    expect(() => parseCidr('10.0.0.1/24/x')).toThrow(/Формат/)
  })
})

describe('cron', () => {
  it('describes common expressions in Ukrainian', () => {
    expect(describeCron('*/5 * * * *')).toBe('Кожні 5 хв, щодня')
    expect(describeCron('30 2 * * *')).toBe('Щодня о 02:30')
    expect(describeCron('0 9 * * 1-5')).toBe('У робочі дні о 09:00')
    expect(describeCron('@daily')).toBe('Щодня о 00:00')
    expect(describeCron('@reboot')).toMatch(/завантаження/)
  })
  it('computes next runs, honouring names, steps and DOM/DOW OR-semantics', () => {
    const from = new Date(2026, 11, 25, 10, 0) // Fri 25 Dec 2026, local time
    const weekdays = nextRuns('0 9 * * mon-fri', from, 3)
    expect(weekdays.map((d: Date) => [d.getDate(), d.getHours()])).toEqual([[28, 9], [29, 9], [30, 9]])
    const either = nextRuns('0 0 1 * sun', from, 2)
    expect(either.map((d: Date) => d.getDate())).toEqual([27, 1])
    expect(nextRuns('*/20 * * * *', from, 3).map((d: Date) => d.getMinutes())).toEqual([20, 40, 0])
    expect(nextRuns('@reboot', from)).toEqual([])
  })
  it('validates fields', () => {
    expect(() => parseCron('* * *')).toThrow(/5 полів/)
    expect(() => parseCron('61 * * * *')).toThrow(/поза межами/)
    expect(() => parseCron('5-1 * * * *')).toThrow(/перевернутий/)
    expect(() => parseCron('*/0 * * * *')).toThrow(/крок/)
    expect(parseCron('0 0 * * 7').dow.values).toEqual([0])
  })
  it('treats */n day fields as unrestricted for the DOM/DOW OR rule (Vixie cron)', () => {
    const from = new Date(2026, 11, 25, 10, 0)
    // "*/2" DOM is unrestricted, so this means: every Monday that is also an odd day (AND)
    const runs = nextRuns('0 0 */2 * mon', from, 2)
    expect(runs.every((d: Date) => d.getDay() === 1 && d.getDate() % 2 === 1)).toBe(true)
  })
})

describe('markdown & highlight safety', () => {
  it('escapes HTML everywhere', () => {
    const html = renderMarkdown('# <img src=x onerror=alert(1)>\n\n**<b>x</b>** `<script>`\n\n```bash\necho "<script>alert(1)</script>"\n```\n> <svg onload=1>')
    expect(html).not.toMatch(/<img|<script|<svg|<b>x/)
    expect(html).toContain('&lt;script&gt;')
  })
  it('only links http(s) URLs', () => {
    expect(renderMarkdown('[ok](https://example.com)')).toContain('href="https://example.com"')
    expect(renderMarkdown('[bad](javascript:alert(1))')).not.toContain('href')
  })
  it('renders code blocks with copy buttons and highlighted tokens', () => {
    const html = renderMarkdown('```bash\nsudo systemctl restart nginx # go\n```')
    expect(html).toContain('data-copy')
    expect(html).toContain('<span class="tk-kw">sudo</span>')
    expect(highlight('<x>', 'unknown')).toBe('&lt;x&gt;')
  })
})

describe('runbook report & helpers', () => {
  it('formats durations and builds a ticket-ready report', () => {
    expect(formatDuration(3_723_000)).toBe('01:02:03')
    const entry = { title: 'SSH down', steps: [{ position: 1, title: 'ping' }, { position: 2, title: 'console' }] }
    const t0 = new Date(2026, 0, 1, 10, 0).getTime()
    const report = buildReport(entry, { startedAt: t0, stoppedAt: t0 + 90_000, checked: { 1: t0 + 60_000 } })
    expect(report).toContain('### Інцидент: SSH down')
    expect(report).toContain('Тривалість: 00:01:30')
    expect(report).toContain('Виконано: 1/2')
    expect(report).toMatch(/- \[x\] 10:01 ping/)
    expect(report).toContain('- [ ] console')
  })
  it('slugifies Ukrainian titles and escapes', () => {
    expect(slugify('Сервер не відповідає по SSH!')).toBe('server-ne-vidpovidaie-po-ssh')
    expect(esc(`<a href="x">'`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;')
  })
})

describe('UX helpers added by the audit', () => {
  it('picks the right Ukrainian plural form', async () => {
    // @ts-expect-error plain JS module without types
    const { plural } = await import('../public/js/dom.js')
    const forms = ['запис', 'записи', 'записів']
    expect([0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111].map((n) => plural(n, forms))).toEqual(
      ['записів', 'запис', 'записи', 'записи', 'записів', 'записів', 'записів', 'записів', 'запис', 'записи', 'записів', 'запис', 'записів'])
  })

  it('tells the UI which cron field is invalid', () => {
    try {
      parseCron('0 25 * * *')
      throw new Error('should have thrown')
    } catch (error) {
      expect((error as { fieldIndex?: number }).fieldIndex).toBe(1)
    }
  })

  it('adds a wrap toggle only for long lines and makes code blocks keyboard-focusable', async () => {
    // @ts-expect-error plain JS module without types
    const { codeBlock } = await import('../public/js/markdown.js')
    expect(codeBlock('ls -la', 'bash')).not.toContain('data-wrap')
    expect(codeBlock('x'.repeat(80), 'bash')).toContain('data-wrap')
    expect(codeBlock('ls', 'bash')).toContain('<pre tabindex="0"')
  })
})
