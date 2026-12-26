import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { Asn1Error, MAX_BLOCKS, MAX_PEM_CHARS, parseDer, pemBlocks } from '../public/js/tools/asn1.js'
// @ts-expect-error plain JS module without types
import { certStatus, decodeCertificate, decodePem, sha256Fingerprint } from '../public/js/tools/x509.js'

// Fixtures generated with OpenSSL 3.5 (keys discarded); expected values are openssl's own output.
const pem = (name: string) => readFileSync(new URL(`./fixtures/certs/${name}`, import.meta.url), 'utf8')
const DAY = 86_400_000
const lengthBytes = (len: number) => (len < 128 ? [len] : len < 256 ? [0x81, len] : [0x82, len >> 8, len & 0xff])
const nest = (n: number): number[] => {
  let inner = [0x05, 0x00]
  for (let i = 0; i < n; i += 1) inner = [0x30, ...lengthBytes(inner.length), ...inner]
  return inner
}

describe('X.509 decoder: valid certificates (values match openssl x509 -noout -text)', () => {
  it('RSA with DNS + IPv4 + IPv6 SAN', async () => {
    const [block] = decodePem(pem('rsa-valid.pem'))
    const { cert } = block
    expect(cert.subject.cn).toBe('valid.test')
    expect(cert.subject.o).toBe('Opornyk QA')
    expect(cert.subject.text).toBe('C=UA, O=Opornyk QA, CN=valid.test')
    expect(cert.issuer.text).toBe('C=UA, O=Opornyk QA, CN=valid.test')
    expect(cert.selfSigned).toBe(true)
    expect(cert.serial).toBe('3C5676B48018B4179ED469553E0825F1D82156A7')
    expect(cert.notBefore.toISOString()).toBe('2026-01-01T00:00:00.000Z')
    expect(cert.notAfter.toISOString()).toBe('2036-01-01T00:00:00.000Z')
    expect(cert.san.dns).toEqual(['valid.test', 'www.valid.test'])
    expect(cert.san.ips).toEqual(['127.0.0.1', '::1'])
    expect(cert.signature).toBe('SHA-256 з RSA')
    expect(cert.key).toBe('RSA 2048 біт')
    expect(cert.version).toBe(3)
    expect(await sha256Fingerprint(block.der)).toBe('E9:F5:52:DE:32:FE:D3:31:E9:4C:A7:A7:8D:2C:EE:4E:69:18:20:5E:4B:5D:14:4C:CA:F9:ED:EF:A1:71:93:36')
  })

  it('Ed25519 with a GeneralizedTime expiry (year ≥ 2050)', async () => {
    const [{ cert, der }] = decodePem(pem('ed25519-2060.pem'))
    expect(cert.subject.cn).toBe('far.test')
    expect(cert.notAfter.toISOString()).toBe('2060-01-01T00:00:00.000Z')
    expect(cert.key).toBe('Ed25519')
    expect(cert.signature).toBe('Ed25519')
    expect(cert.san.dns).toEqual([])
    expect(await sha256Fingerprint(der)).toBe('05:C6:71:40:32:83:E4:75:9F:81:3C:64:9C:9B:BF:CB:10:37:B4:32:A1:5F:16:2E:67:AB:9B:59:5D:72:7E:EB')
  })

  it('status: valid / soon / expired / not yet valid', () => {
    const { cert } = decodePem(pem('rsa-valid.pem'))[0]
    const end = cert.notAfter.getTime()
    expect(certStatus(cert, Date.UTC(2026, 11, 26))).toEqual({ state: 'valid', daysLeft: 3293 })
    expect(certStatus(cert, end - 10 * DAY)).toEqual({ state: 'soon', daysLeft: 10 })
    expect(certStatus(cert, end + DAY)).toEqual({ state: 'expired', daysLeft: -1 })
    expect(certStatus(cert, Date.UTC(2025, 0, 1)).state).toBe('not-yet')
  })

  it('an expired EC P-256 certificate', () => {
    const [{ cert }] = decodePem(pem('ec-expired.pem'))
    expect(cert.subject.cn).toBe('expired.test')
    expect(cert.key).toBe('EC P-256')
    expect(cert.signature).toBe('ECDSA з SHA-256')
    expect(cert.notAfter.toISOString()).toBe('2021-01-01T00:00:00.000Z')
    expect(certStatus(cert, Date.UTC(2026, 11, 26)).state).toBe('expired')
  })

  it('a chain (leaf + CA): every block is decoded in order', async () => {
    const blocks = decodePem(pem('chain.pem'))
    expect(blocks).toHaveLength(2)
    const [leaf, ca] = blocks.map((b: { cert: unknown }) => b.cert)
    expect(leaf.subject.cn).toBe('leaf.test')
    expect(leaf.issuer.cn).toBe('Opornyk Test CA')
    expect(leaf.selfSigned).toBe(false)
    expect(leaf.serial).toBe('1234ABCD')
    expect(leaf.signature).toBe('ECDSA з SHA-384')
    expect(leaf.ca).toBe(false)
    expect(ca.ca).toBe(true)
    expect(ca.key).toBe('EC P-384')
    expect(await sha256Fingerprint(blocks[0].der)).toBe('56:9C:78:3E:83:43:29:29:64:A1:F6:D1:DF:3E:0B:DB:52:CF:4F:0F:B2:FE:FB:8A:D2:26:FA:49:0D:A0:C7:FE')
  })
})

describe('X.509 decoder: broken, truncated and hostile input fails fast with a clear message', () => {
  const valid = pem('rsa-valid.pem')

  it('no PEM at all / BEGIN without END', () => {
    expect(() => decodePem('hello')).toThrow(/Не знайдено PEM-блоку/)
    expect(() => decodePem(valid.slice(0, 300))).toThrow(/обрізано/)
  })

  it('bad base64 inside the block', () => {
    expect(() => decodePem(valid.replace(/MII/, 'M!I'))).toThrow(/пошкоджений base64/)
  })

  it('DER cut in the middle (base64 still well-formed)', () => {
    const [{ der }] = pemBlocks(valid)
    const cut = btoa(String.fromCharCode(...der.subarray(0, 402)))
    const [block] = decodePem(`-----BEGIN CERTIFICATE-----\n${cut}\n-----END CERTIFICATE-----`)
    expect(block.cert).toBeUndefined()
    expect(block.error).toMatch(/обрізан|виходить за межі/)
  })

  it('random bytes, absurd lengths and trailing garbage are rejected', () => {
    expect(() => parseDer(Uint8Array.from([0x30, 0x03, 0x02, 0x01, 0x05, 0xff]))).toThrow(/зайві байти/)
    expect(() => parseDer(Uint8Array.from([0x30, 0x84, 0xff, 0xff, 0xff, 0xff]))).toThrow(/виходить за межі/)
    expect(() => parseDer(Uint8Array.from([0x30, 0x80, 0x00, 0x00]))).toThrow(/Невизначена довжина/)
    expect(() => parseDer(Uint8Array.from([0x30, 0x85, 1, 1, 1, 1, 1]))).toThrow(/Завелика довжина/)
    expect(() => parseDer(new Uint8Array(0))).toThrow(Asn1Error)
    expect(() => decodeCertificate(Uint8Array.from([0x02, 0x01, 0x05]))).toThrow(/не схоже на X\.509/)
  })

  it('deep nesting is capped quickly (no stack overflow, no hang)', () => {
    const started = performance.now()
    expect(() => parseDer(Uint8Array.from(nest(60)))).toThrow(/глибока вкладеність/)
    expect(parseDer(Uint8Array.from(nest(20))).name).toBe('SEQUENCE')
    expect(performance.now() - started).toBeLessThan(200)
  })

  it('too many nodes / too much input / too many blocks', () => {
    const count = 6000
    const flat = [0x30, 0x82, (count * 2) >> 8, (count * 2) & 0xff, ...Array.from({ length: count }, () => [0x05, 0x00]).flat()]
    expect(() => parseDer(Uint8Array.from(flat))).toThrow(/Забагато елементів/)
    expect(() => pemBlocks('x'.repeat(MAX_PEM_CHARS + 1))).toThrow(/Завеликий вхід/)
    expect(() => pemBlocks(valid.repeat(MAX_BLOCKS + 1))).toThrow(/Забагато PEM-блоків/)
  })

  it('a private key block is reported, never decoded', () => {
    // Label is assembled at runtime so the repo never contains a key-block header line (secret scanners).
    const label = ['PRIVATE', 'KEY'].join(' ')
    const [block] = decodePem(`-----BEGIN ${label}-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END ${label}-----`)
    expect(block.cert).toBeUndefined()
    expect(block.der).toBeNull()
    expect(block.error).toMatch(/не є сертифікатом/)
  })
})
