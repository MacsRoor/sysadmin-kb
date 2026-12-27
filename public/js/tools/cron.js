// Cron expression parser, Ukrainian description and next-run calculator. Pure functions.

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const MONTHS_UA = ['січ', 'лют', 'бер', 'кві', 'тра', 'чер', 'лип', 'сер', 'вер', 'жов', 'лис', 'гру']
const DAYS_UA = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб']

const FIELDS = [
  { name: 'хвилина', min: 0, max: 59 },
  { name: 'година', min: 0, max: 23 },
  { name: 'день місяця', min: 1, max: 31 },
  { name: 'місяць', min: 1, max: 12, names: MONTHS, offset: 1 },
  { name: 'день тижня', min: 0, max: 7, names: DAYS, offset: 0 },
]

const MACROS = {
  '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *',
}

export const PRESETS = [
  ['*/5 * * * *', 'кожні 5 хвилин'],
  ['0 * * * *', 'щогодини'],
  ['30 2 * * *', 'щодня о 02:30'],
  ['0 9 * * 1-5', 'робочі дні о 09:00'],
  ['0 3 * * 0', 'щонеділі о 03:00'],
  ['0 4 1 * *', '1-го числа о 04:00'],
  ['@reboot', 'після перезавантаження'],
]

function toNumber(token, field) {
  const lower = token.toLowerCase()
  if (field.names) {
    const index = field.names.indexOf(lower)
    if (index !== -1) return index + field.offset
  }
  if (!/^\d+$/.test(token)) throw new Error(`Поле «${field.name}»: незрозуміле значення «${token}»`)
  const value = Number(token)
  if (value < field.min || value > field.max) throw new Error(`Поле «${field.name}»: ${value} поза межами ${field.min}–${field.max}`)
  return value
}

function parseField(text, field) {
  const values = new Set()
  for (const part of text.split(',')) {
    const [range, stepText] = part.split('/')
    const step = stepText === undefined ? 1 : Number(stepText)
    if (!Number.isInteger(step) || step < 1) throw new Error(`Поле «${field.name}»: некоректний крок «${stepText}»`)
    let start = field.min
    let end = field.max
    if (range !== '*') {
      const bounds = range.split('-')
      if (bounds.length > 2 || bounds.some((x) => x === '')) throw new Error(`Поле «${field.name}»: некоректний діапазон «${range}» (формат: початок-кінець)`)
      const [a, b] = bounds
      start = toNumber(a, field)
      end = b === undefined ? (stepText === undefined ? start : field.max) : toNumber(b, field)
      if (end < start) throw new Error(`Поле «${field.name}»: діапазон ${a}-${b} перевернутий`)
    }
    for (let v = start; v <= end; v += step) values.add(v)
  }
  // `star`: Vixie cron treats any field starting with "*" (incl. "*/2") as unrestricted for the DOM/DOW OR rule.
  return { any: text === '*', star: text.startsWith('*'), values: [...values].sort((x, y) => x - y) }
}

export function parseCron(expression) {
  const text = String(expression).trim().toLowerCase()
  if (text === '@reboot') return { reboot: true }
  const expanded = MACROS[text] ?? text
  const parts = expanded.split(/\s+/)
  if (parts.length !== 5) throw new Error('Потрібно 5 полів: хвилина година день місяць день_тижня')
  const [minute, hour, dom, month, dow] = parts.map((p, i) => {
    try {
      return parseField(p, FIELDS[i])
    } catch (error) {
      error.fieldIndex = i // lets the UI highlight exactly which of the 5 inputs is wrong
      throw error
    }
  })
  const dowValues = [...new Set(dow.values.map((d) => (d === 7 ? 0 : d)))].sort((a, b) => a - b)
  return { reboot: false, minute, hour, dom, month, dow: { ...dow, values: dowValues } }
}

function dayMatches(cron, date) {
  const domOk = cron.dom.values.includes(date.getDate())
  const dowOk = cron.dow.values.includes(date.getDay())
  if (!cron.dom.star && !cron.dow.star) return domOk || dowOk   // classic cron OR-semantics
  return domOk && dowOk
}

/** Next `count` run times after `from` (local time). Skips by month/day/hour to stay fast. */
export function nextRuns(expression, from = new Date(), count = 5) {
  const cron = parseCron(expression)
  if (cron.reboot) return []
  const runs = []
  const d = new Date(from.getTime())
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() + 1)
  const limit = new Date(from.getTime())
  limit.setFullYear(limit.getFullYear() + 5)
  while (runs.length < count && d < limit) {
    if (!cron.month.values.includes(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1); d.setHours(0, 0, 0, 0); continue
    }
    if (!dayMatches(cron, d)) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); continue }
    if (!cron.hour.values.includes(d.getHours())) { d.setHours(d.getHours() + 1, 0, 0, 0); continue }
    if (!cron.minute.values.includes(d.getMinutes())) { d.setMinutes(d.getMinutes() + 1, 0, 0); continue }
    runs.push(new Date(d.getTime()))
    d.setMinutes(d.getMinutes() + 1, 0, 0)
  }
  return runs
}

const pad = (n) => String(n).padStart(2, '0')

function stepOf(field, max) {
  const v = field.values
  if (v.length < 2 || v[0] !== 0) return null
  const step = v[1] - v[0]
  return v.every((x, i) => x === i * step) && v[v.length - 1] + step > max ? step : null
}

function describeTime(cron) {
  const { minute, hour } = cron
  if (minute.any && hour.any) return 'щохвилини'
  const minuteStep = stepOf(minute, 59)
  if (hour.any && minuteStep) return `кожні ${minuteStep} хв`
  if (hour.any && minute.values.length === 1) return `щогодини о ${pad(minute.values[0])} хв`
  if (minute.values.length === 1 && hour.values.length <= 4) return `о ${hour.values.map((h) => `${pad(h)}:${pad(minute.values[0])}`).join(', ')}`
  const hourStep = stepOf(hour, 23)
  if (minute.values.length === 1 && hourStep) return `кожні ${hourStep} год о ${pad(minute.values[0])} хв`
  return `хвилини ${minute.values.join(',')} годин ${hour.values.join(',')}`
}

function describeDays(cron) {
  const parts = []
  if (!cron.dom.any) parts.push(`${cron.dom.values.join(', ')}-го числа`)
  if (!cron.dow.any) {
    const days = cron.dow.values
    parts.push(days.join() === '1,2,3,4,5' ? 'у робочі дні' : days.join() === '0,6' ? 'у вихідні' : `у ${days.map((d) => DAYS_UA[d]).join(', ')}`)
  }
  // Vixie cron: DOM and DOW are OR-ed only when both are restricted (neither starts with "*");
  // with "*/n" in one of them the days must satisfy both, so the text says "і".
  const joiner = !cron.dom.star && !cron.dow.star ? ' або ' : ' і '
  const dayText = parts.length ? parts.join(joiner) : 'щодня'
  const monthText = cron.month.any ? '' : `, місяці: ${cron.month.values.map((m) => MONTHS_UA[m - 1]).join(', ')}`
  return dayText + monthText
}

export function describeCron(expression) {
  const cron = parseCron(expression)
  if (cron.reboot) return 'Один раз після кожного завантаження системи'
  const time = describeTime(cron)
  const days = describeDays(cron)
  const text = time.startsWith('щохвилини') || time.startsWith('кожні') || time.startsWith('щогодини')
    ? `${time}, ${days}`
    : `${days} ${time}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}
