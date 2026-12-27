// Minimal, defensive DER (ASN.1) reader + PEM unwrapping. Pure JS, no DOM, no dependencies.
// Every length is bounds-checked, recursion depth and node count are capped, indefinite lengths
// (not allowed in DER) are rejected — a hostile or truncated input fails fast with a clear message.

export const MAX_PEM_CHARS = 100_000
export const MAX_BLOCKS = 10
export const MAX_DEPTH = 24
export const MAX_NODES = 5_000

export class Asn1Error extends Error {}

const PEM_RE = /-----BEGIN ([A-Z0-9 ]{1,40})-----([\s\S]*?)-----END \1-----/g
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/

/** All PEM blocks in `text` → [{ label, der: Uint8Array }]. Throws Asn1Error on bad input. */
export function pemBlocks(text) {
  const source = String(text ?? '')
  if (source.length > MAX_PEM_CHARS) throw new Asn1Error(`Завеликий вхід: максимум ${MAX_PEM_CHARS.toLocaleString('uk-UA')} символів.`)
  const blocks = []
  for (const [, label, body] of source.matchAll(PEM_RE)) {
    if (blocks.length >= MAX_BLOCKS) throw new Asn1Error(`Забагато PEM-блоків: максимум ${MAX_BLOCKS}.`)
    const compact = body.replace(/\s+/g, '')
    if (!compact || compact.length % 4 !== 0 || !BASE64_RE.test(compact)) {
      throw new Asn1Error(`Блок ${blocks.length + 1} (${label}): пошкоджений base64 — можливо, PEM обрізано під час копіювання.`)
    }
    const binary = atob(compact)
    blocks.push({ label, der: Uint8Array.from(binary, (ch) => ch.charCodeAt(0)) })
  }
  if (!blocks.length) {
    throw new Asn1Error(/-----BEGIN /.test(source)
      ? 'Не знайдено рядок -----END …-----: PEM-блок обрізано.'
      : 'Не знайдено PEM-блоку. Вставте текст від -----BEGIN CERTIFICATE----- до -----END CERTIFICATE-----.')
  }
  return blocks
}

const UNIVERSAL = { 1: 'BOOLEAN', 2: 'INTEGER', 3: 'BIT STRING', 4: 'OCTET STRING', 5: 'NULL', 6: 'OID', 12: 'UTF8String', 16: 'SEQUENCE', 17: 'SET', 19: 'PrintableString', 20: 'T61String', 22: 'IA5String', 23: 'UTCTime', 24: 'GeneralizedTime', 28: 'UniversalString', 30: 'BMPString' }

/**
 * Parses one TLV at `offset` (and, for constructed types, its children).
 * Node: { cls, constructed, tag, name, start, header, length, end, children? }.
 */
export function parseDer(bytes, { maxDepth = MAX_DEPTH, maxNodes = MAX_NODES } = {}) {
  let nodes = 0
  const read = (offset, limit, depth) => {
    if (depth > maxDepth) throw new Asn1Error('Занадто глибока вкладеність ASN.1 — дані пошкоджені або зловмисні.')
    if (++nodes > maxNodes) throw new Asn1Error('Забагато елементів ASN.1 — дані пошкоджені або зловмисні.')
    if (offset + 2 > limit) throw new Asn1Error('Дані обриваються посередині елемента ASN.1 (обрізаний сертифікат).')
    const first = bytes[offset]
    let tag = first & 0x1f
    let pos = offset + 1
    if (tag === 0x1f) { // high-tag-number form: at most 3 continuation bytes is plenty for X.509
      tag = 0
      for (let i = 0; ; i += 1) {
        if (pos >= limit || i > 3) throw new Asn1Error('Некоректний тег ASN.1.')
        const b = bytes[pos++]
        tag = (tag << 7) | (b & 0x7f)
        if (!(b & 0x80)) break
      }
    }
    if (pos >= limit) throw new Asn1Error('Дані обриваються посередині елемента ASN.1 (обрізаний сертифікат).')
    let length = bytes[pos++]
    if (length === 0x80) throw new Asn1Error('Невизначена довжина ASN.1 не дозволена в DER.')
    if (length & 0x80) {
      const count = length & 0x7f
      if (count > 4) throw new Asn1Error('Завелика довжина елемента ASN.1.')
      if (pos + count > limit) throw new Asn1Error('Дані обриваються посередині елемента ASN.1 (обрізаний сертифікат).')
      length = 0
      for (let i = 0; i < count; i += 1) length = length * 256 + bytes[pos++]
    }
    const end = pos + length
    if (end > limit) throw new Asn1Error('Довжина елемента ASN.1 виходить за межі даних (обрізаний або пошкоджений сертифікат).')
    const cls = first >> 6
    const constructed = Boolean(first & 0x20)
    const node = { cls, constructed, tag, name: cls === 0 ? (UNIVERSAL[tag] ?? `UNIVERSAL ${tag}`) : `[${tag}]`, start: offset, header: pos - offset, length, end }
    if (constructed) {
      const children = []
      for (let at = pos; at < end;) {
        const child = read(at, end, depth + 1)
        children.push(child)
        at = child.end
      }
      node.children = children
    }
    return node
  }
  if (!(bytes instanceof Uint8Array) || bytes.length < 2) throw new Asn1Error('Порожні або некоректні дані DER.')
  const root = read(0, bytes.length, 0)
  if (root.end !== bytes.length) throw new Asn1Error('Після сертифіката є зайві байти — DER пошкоджено.')
  return root
}

export const content = (bytes, node) => bytes.subarray(node.start + node.header, node.end)

/** Parses a primitive node's content as nested DER (extensions wrap their value in OCTET/BIT STRING). */
export function parseInner(bytes, node, skip = 0) {
  return parseDer(content(bytes, node).subarray(skip))
}

export function readOid(bytes, node) {
  const data = content(bytes, node)
  if (!data.length) throw new Asn1Error('Порожній OID.')
  const parts = []
  let value = 0
  for (const b of data) {
    value = value * 128 + (b & 0x7f)
    if (value > Number.MAX_SAFE_INTEGER) throw new Asn1Error('Некоректний OID.')
    if (!(b & 0x80)) { parts.push(value); value = 0 }
  }
  const first = parts.shift() ?? 0
  const head = first < 80 ? [Math.floor(first / 40), first % 40] : [2, first - 80]
  return [...head, ...parts].join('.')
}

export const toHex = (data, separator = '') => Array.from(data, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(separator)

/** INTEGER as uppercase hex without the sign-padding zero byte (how openssl prints serials). */
export function readIntegerHex(bytes, node) {
  const data = content(bytes, node)
  const trimmed = data.length > 1 && data[0] === 0 ? data.subarray(1) : data
  return toHex(trimmed)
}

const decoders = {
  12: (data) => new TextDecoder('utf-8', { fatal: false }).decode(data),
  30: (data) => {
    let out = ''
    for (let i = 0; i + 1 < data.length; i += 2) out += String.fromCharCode((data[i] << 8) | data[i + 1])
    return out
  },
  28: (data) => {
    let out = ''
    for (let i = 0; i + 3 < data.length; i += 4) out += String.fromCodePoint((((data[i] << 24) | (data[i + 1] << 16) | (data[i + 2] << 8) | data[i + 3]) >>> 0) % 0x110000)
    return out
  },
}

/** Any ASN.1 string type → JS string (Latin-1 for the legacy single-byte types). */
export function readString(bytes, node) {
  const data = content(bytes, node)
  const decode = decoders[node.tag]
  return decode ? decode(data) : Array.from(data, (b) => String.fromCharCode(b)).join('')
}

/** UTCTime (YYMMDDHHMMSSZ, 50–99 → 19xx) or GeneralizedTime (YYYYMMDDHHMMSSZ) → Date. */
export function readTime(bytes, node) {
  const text = readString(bytes, node)
  const match = node.tag === 23
    ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text)
    : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text)
  if (!match) throw new Asn1Error(`Некоректна дата в сертифікаті: «${text.slice(0, 20)}».`)
  let year = Number(match[1])
  if (node.tag === 23) year += year < 50 ? 2000 : 1900
  const [month, day, hour, minute, second] = match.slice(2).map(Number)
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second))
  // Date.UTC silently rolls over (month 99, 31 February…): the fields must come back unchanged.
  const exact = !Number.isNaN(date.getTime()) && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day && date.getUTCHours() === hour && date.getUTCMinutes() === minute && date.getUTCSeconds() === second
  if (!exact) throw new Asn1Error(`Некоректна дата в сертифікаті: «${text}».`)
  return date
}
