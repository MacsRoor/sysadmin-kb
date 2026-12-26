// X.509 certificate decoder on top of asn1.js. Pure logic (fingerprint uses Web Crypto, available in browsers
// and Node). Never trusts structure: every expected node is checked and failures become Asn1Error messages.
import { Asn1Error, content, parseDer, parseInner, pemBlocks, readIntegerHex, readOid, readString, readTime, toHex } from './asn1.js'

export const SOON_DAYS = 30
const DAY_MS = 86_400_000

const NAME_ATTRS = { '2.5.4.3': 'CN', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.5': 'serialNumber', '1.2.840.113549.1.9.1': 'emailAddress' }
const SIGNATURES = {
  '1.2.840.113549.1.1.5': 'SHA-1 з RSA (застарілий)', '1.2.840.113549.1.1.11': 'SHA-256 з RSA', '1.2.840.113549.1.1.12': 'SHA-384 з RSA',
  '1.2.840.113549.1.1.13': 'SHA-512 з RSA', '1.2.840.113549.1.1.10': 'RSASSA-PSS', '1.2.840.10045.4.3.2': 'ECDSA з SHA-256',
  '1.2.840.10045.4.3.3': 'ECDSA з SHA-384', '1.2.840.10045.4.3.4': 'ECDSA з SHA-512', '1.3.101.112': 'Ed25519', '1.3.101.113': 'Ed448',
}
const CURVES = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384', '1.3.132.0.35': 'P-521' }
const EXT = { SAN: '2.5.29.17', BASIC: '2.5.29.19' }

const expect = (node, tag, what, cls = 0) => {
  if (!node || node.cls !== cls || node.tag !== tag) throw new Asn1Error(`Це не схоже на X.509-сертифікат: очікувалось поле «${what}».`)
  return node
}

function readName(bytes, node) {
  expect(node, 16, 'Name')
  const parts = node.children.flatMap((set) => (set.children ?? []).map((attr) => {
    const [oidNode, valueNode] = attr.children ?? []
    const oid = readOid(bytes, expect(oidNode, 6, 'OID атрибута'))
    return { key: NAME_ATTRS[oid] ?? oid, value: valueNode ? readString(bytes, valueNode) : '' }
  }))
  const get = (key) => parts.filter((p) => p.key === key).map((p) => p.value)
  return { parts, cn: get('CN')[0] ?? '', o: get('O')[0] ?? '', text: parts.map((p) => `${p.key}=${p.value}`).join(', ') }
}

function ipText(data) {
  if (data.length === 4) return Array.from(data).join('.')
  if (data.length === 16) {
    const groups = Array.from({ length: 8 }, (_, i) => ((data[i * 2] << 8) | data[i * 2 + 1]).toString(16))
    return groups.join(':').replace(/(^|:)0(:0)+(:|$)/, '::').replace(/:{3,}/, '::')
  }
  return toHex(data, ':')
}

function readSan(bytes, valueNode) {
  // parseDer on the OCTET STRING's content: child offsets are relative to `inner`, so read from `inner`.
  const inner = content(bytes, expect(valueNode, 4, 'значення SAN'))
  const seq = expect(parseDer(inner), 16, 'SAN')
  const latin1 = (data) => Array.from(data, (b) => String.fromCharCode(b)).join('')
  const out = { dns: [], ips: [], other: [] }
  for (const name of seq.children) {
    if (name.cls !== 2) continue
    const data = content(inner, name)
    if (name.tag === 2) out.dns.push(latin1(data))
    else if (name.tag === 7) out.ips.push(ipText(data))
    else if (name.tag === 1 || name.tag === 6) out.other.push(latin1(data))
  }
  return out
}

function readExtensions(bytes, node) {
  const out = { san: { dns: [], ips: [], other: [] }, ca: null }
  if (!node) return out
  const list = expect(node.children?.[0], 16, 'Extensions')
  for (const ext of list.children) {
    const [oidNode, second, third] = ext.children ?? []
    const oid = readOid(bytes, expect(oidNode, 6, 'OID розширення'))
    const valueNode = second?.tag === 1 && second.cls === 0 ? third : second
    if (oid === EXT.SAN) out.san = readSan(bytes, valueNode)
    else if (oid === EXT.BASIC) {
      const inner = content(bytes, expect(valueNode, 4, 'basicConstraints'))
      const seq = parseDer(inner)
      const flag = seq.children?.find((c) => c.tag === 1 && c.cls === 0)
      out.ca = Boolean(flag && content(inner, flag)[0])
    }
  }
  return out
}

function readKey(bytes, spki) {
  expect(spki, 16, 'SubjectPublicKeyInfo')
  const [alg, bits] = spki.children
  const [oidNode, param] = expect(alg, 16, 'алгоритм ключа').children
  const oid = readOid(bytes, oidNode)
  if (oid === '1.2.840.113549.1.1.1') {
    const rsa = parseInner(bytes, expect(bits, 3, 'ключ RSA'), 1)
    const modulus = content(content(bytes, bits).subarray(1), rsa.children[0])
    const size = (modulus[0] === 0 ? modulus.length - 1 : modulus.length) * 8
    return `RSA ${size} біт`
  }
  if (oid === '1.2.840.10045.2.1') return `EC ${param?.tag === 6 ? (CURVES[readOid(bytes, param)] ?? readOid(bytes, param)) : ''}`.trim()
  if (oid === '1.3.101.112') return 'Ed25519'
  if (oid === '1.3.101.113') return 'Ed448'
  return oid
}

/** DER bytes → plain object with the fields the UI shows. */
export function decodeCertificate(der) {
  const cert = parseDer(der)
  expect(cert, 16, 'Certificate')
  const [tbs, sigAlg] = cert.children
  expect(tbs, 16, 'TBSCertificate')
  const fields = [...tbs.children]
  const version = fields[0]?.cls === 2 && fields[0].tag === 0 ? fields.shift() : null
  const [serial, , issuer, validity, subject, spki, ...rest] = fields
  expect(serial, 2, 'серійний номер')
  expect(validity, 16, 'термін дії')
  const [notBefore, notAfter] = validity.children
  if (![23, 24].includes(notBefore?.tag) || ![23, 24].includes(notAfter?.tag)) throw new Asn1Error('Це не схоже на X.509-сертифікат: некоректний термін дії.')
  const extensions = rest.find((n) => n.cls === 2 && n.tag === 3)
  const subjectName = readName(der, subject)
  const issuerName = readName(der, issuer)
  const sigOid = readOid(der, expect(sigAlg, 16, 'алгоритм підпису').children[0])
  const ext = readExtensions(der, extensions)
  const versionNumber = version ? content(der, version.children[0])[0] + 1 : 1
  return {
    version: versionNumber,
    serial: readIntegerHex(der, serial),
    subject: subjectName,
    issuer: issuerName,
    selfSigned: toHex(der.subarray(subject.start, subject.end)) === toHex(der.subarray(issuer.start, issuer.end)),
    notBefore: readTime(der, notBefore),
    notAfter: readTime(der, notAfter),
    signature: SIGNATURES[sigOid] ?? sigOid,
    key: readKey(der, spki),
    san: ext.san,
    ca: ext.ca,
  }
}

/** 'valid' | 'soon' (≤ 30 days) | 'expired' | 'not-yet', plus whole days left (negative once expired). */
export function certStatus(cert, now = Date.now()) {
  const daysLeft = Math.floor((cert.notAfter.getTime() - now) / DAY_MS)
  if (now < cert.notBefore.getTime()) return { state: 'not-yet', daysLeft }
  if (now > cert.notAfter.getTime()) return { state: 'expired', daysLeft }
  return { state: daysLeft <= SOON_DAYS ? 'soon' : 'valid', daysLeft }
}

export async function sha256Fingerprint(der) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', der)
  return toHex(new Uint8Array(digest), ':')
}

/**
 * Whole PEM text → [{ index, label, cert?, error? }]. Non-certificate blocks (keys, CSRs) are reported, not
 * decoded — a pasted private key never gets parsed or displayed.
 */
export function decodePem(text) {
  return pemBlocks(text).map(({ label, der }, index) => {
    if (label !== 'CERTIFICATE') return { index, label, der: null, error: `Блок «${label}» не є сертифікатом — пропущено.` }
    try {
      return { index, label, der, cert: decodeCertificate(der) }
    } catch (error) {
      return { index, label, der: null, error: error instanceof Asn1Error ? error.message : 'Не вдалося розібрати сертифікат.' }
    }
  })
}
