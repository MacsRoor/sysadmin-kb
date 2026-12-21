// chmod calculator logic: octal <-> permission bits <-> symbolic notation. Pure functions.

export const WHO = ['owner', 'group', 'other']
export const BITS = [['r', 4], ['w', 2], ['x', 1]]
export const SPECIAL = [['setuid', 4], ['setgid', 2], ['sticky', 1]]

/** @returns {{special:number, owner:number, group:number, other:number}} */
export function parseOctal(input) {
  const text = String(input).trim()
  if (!/^[0-7]{3,4}$/.test(text)) throw new Error('Очікується 3 або 4 вісімкові цифри, напр. 755 або 2775')
  const digits = text.padStart(4, '0').split('').map(Number)
  return { special: digits[0], owner: digits[1], group: digits[2], other: digits[3] }
}

export function toOctal(mode) {
  const base = `${mode.owner}${mode.group}${mode.other}`
  return mode.special ? `${mode.special}${base}` : base
}

function triplet(value, specialOn, specialChar) {
  const r = value & 4 ? 'r' : '-'
  const w = value & 2 ? 'w' : '-'
  const xOn = Boolean(value & 1)
  const x = specialOn ? (xOn ? specialChar : specialChar.toUpperCase()) : xOn ? 'x' : '-'
  return r + w + x
}

/** e.g. {special:0, owner:7, group:5, other:5} -> "-rwxr-xr-x" */
export function toSymbolic(mode, type = '-') {
  return type +
    triplet(mode.owner, Boolean(mode.special & 4), 's') +
    triplet(mode.group, Boolean(mode.special & 2), 's') +
    triplet(mode.other, Boolean(mode.special & 1), 't')
}

/** e.g. "u=rwx,g=rx,o=rx" — the form chmod accepts symbolically. */
export function toChmodSymbolic(mode) {
  const part = (who, value) => `${who}=${BITS.filter(([, bit]) => value & bit).map(([ch]) => ch).join('')}`
  const base = [part('u', mode.owner), part('g', mode.group), part('o', mode.other)]
  const extras = [mode.special & 4 ? 'u+s' : '', mode.special & 2 ? 'g+s' : '', mode.special & 1 ? '+t' : ''].filter(Boolean)
  return [...base, ...extras].join(',')
}

export function toggle(mode, who, bit) {
  return { ...mode, [who]: mode[who] ^ bit }
}

/** Plain-language warnings for risky modes. */
export function warnings(mode) {
  const list = []
  if (mode.other & 2) list.push('Запис для всіх (o+w) — будь-хто в системі може змінити файл.')
  if (mode.special & 4) list.push('setuid: файл виконується з правами власника — небезпечно для скриптів.')
  if (mode.owner === 7 && mode.group === 7 && mode.other === 7) list.push('777 майже ніколи не є правильною відповіддю.')
  return list
}
