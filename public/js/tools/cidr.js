// IPv4 CIDR calculator logic. Pure functions, unsigned 32-bit arithmetic via >>> 0.

export function ipToInt(ip) {
  const parts = String(ip).trim().split('.')
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) {
    throw new Error(`Некоректна IPv4-адреса: ${ip}`)
  }
  return parts.reduce((acc, p) => ((acc << 8) | Number(p)) >>> 0, 0)
}

export function intToIp(n) {
  return [24, 16, 8, 0].map((shift) => (n >>> shift) & 255).join('.')
}

export function prefixToMask(prefix) {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
}

function classify(ip) {
  const inRange = (cidr) => {
    const [base, bits] = cidr.split('/')
    const mask = prefixToMask(Number(bits))
    return ((ip & mask) >>> 0) === ipToInt(base)
  }
  if (inRange('10.0.0.0/8') || inRange('172.16.0.0/12') || inRange('192.168.0.0/16')) return 'Приватна (RFC 1918)'
  if (inRange('100.64.0.0/10')) return 'CGNAT (RFC 6598)'
  if (inRange('127.0.0.0/8')) return 'Loopback'
  if (inRange('169.254.0.0/16')) return 'Link-local'
  if (inRange('224.0.0.0/4')) return 'Multicast'
  if (inRange('255.255.255.255/32')) return 'Broadcast (обмежений)'
  if (inRange('240.0.0.0/4')) return 'Зарезервована (Class E, RFC 1112)'
  if (inRange('0.0.0.0/8')) return 'Ця мережа (RFC 1122)'
  return 'Публічна'
}

/** Accepts "10.1.2.3/24", "10.1.2.3 255.255.255.0" or a bare IP (= /32). */
export function parseCidr(input) {
  const text = String(input).trim()
  const parts = text.split(/[\s/]+/)
  if (parts.length > 2) throw new Error('Формат: 10.0.0.1/24 або 10.0.0.1 255.255.255.0')
  const [ipPart, rest] = parts
  const ip = ipToInt(ipPart)
  let prefix = 32
  if (rest !== undefined) {
    if (/^\d{1,3}$/.test(rest)) prefix = Number(rest)
    else {
      const mask = ipToInt(rest)
      const inverted = (~mask) >>> 0
      if ((inverted & (inverted + 1)) !== 0) throw new Error('Маска має бути неперервною, напр. 255.255.255.0')
      prefix = 32 - Math.log2(inverted + 1)
    }
  }
  if (prefix < 0 || prefix > 32) throw new Error('Префікс має бути від 0 до 32')
  const mask = prefixToMask(prefix)
  const network = (ip & mask) >>> 0
  const broadcast = (network | (~mask >>> 0)) >>> 0
  const size = 2 ** (32 - prefix)
  const hosts = prefix >= 31 ? size : size - 2
  const first = prefix >= 31 ? network : network + 1
  const last = prefix >= 31 ? broadcast : broadcast - 1
  return {
    ip: intToIp(ip),
    prefix,
    network: intToIp(network),
    broadcast: intToIp(broadcast),
    netmask: intToIp(mask),
    wildcard: intToIp((~mask) >>> 0),
    firstHost: intToIp(first),
    lastHost: intToIp(last),
    hosts,
    size,
    type: classify(ip),
    binaryMask: intToIp(mask).split('.').map((o) => Number(o).toString(2).padStart(8, '0')).join('.'),
  }
}

/** Splits a network into subnets of a longer prefix (max 256 results). */
export function splitSubnet(cidr, newPrefix) {
  const info = parseCidr(cidr)
  if (newPrefix <= info.prefix || newPrefix > 32) throw new Error(`Новий префікс має бути від /${info.prefix + 1} до /32`)
  const count = 2 ** (newPrefix - info.prefix)
  const step = 2 ** (32 - newPrefix)
  const base = ipToInt(info.network)
  return Array.from({ length: Math.min(count, 256) }, (_, i) => `${intToIp((base + i * step) >>> 0)}/${newPrefix}`)
}
