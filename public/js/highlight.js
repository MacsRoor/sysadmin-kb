// Tiny regex highlighter (no dependencies). Every token and every gap is escaped before
// being wrapped, so highlighting can never inject markup.
import { esc } from './dom.js'

const SHELL_WORDS = 'sudo|if|then|else|elif|fi|for|in|do|done|while|case|esac|function|return|export|local|echo|cd|exit|set|source'

const RULES = {
  shell: [
    ['com', /#(?![!{]).*$/m],
    ['str', /"(?:\\.|[^"\\])*"|'[^']*'/],
    ['var', /\$\{[^}]+\}|\$\(|\$[A-Za-z_][\w]*|\$[0-9@#?*!$-]/],
    ['kw', new RegExp(`\\b(?:${SHELL_WORDS})\\b`)],
    ['flag', /(?<=\s)--?[A-Za-z][\w-]*/],
    ['op', /\|\||&&|[|><]=?|;/],
    ['num', /\b\d+(?:\.\d+)?\b/],
  ],
  config: [
    ['com', /(?:#|;|\/\/).*$/m],
    // [ \t]* (not \s*): \s would run across newlines and make every line rescan the rest — O(n²) on blank lines.
    ['sec', /^[ \t]*\[[^\]\n]+\]/m],
    ['str', /"(?:\\.|[^"\\])*"|'[^']*'/],
    ['key', /^[ \t]*[\w.@/-]+(?=[ \t]*(?:=|:(?!\/)))/m],
    ['var', /\$\{[^}]+\}|\$[A-Za-z_][\w]*|\{\{[^}]+\}\}/],
    ['kw', /\b(?:true|false|yes|no|on|off|accept|drop|reject|policy|table|chain|set|type|hook|priority|define|server|location|listen|upstream|proxy_pass|include|null)\b/],
    ['num', /\b\d+(?:\.\d+)*(?:\/\d+)?[smhdkKMG%]?\b/],
  ],
}

const LANG_GROUP = {
  bash: 'shell', sh: 'shell', shell: 'shell', zsh: 'shell', console: 'shell',
  ini: 'config', conf: 'config', nginx: 'config', nft: 'config', yaml: 'config', yml: 'config',
  json: 'config', toml: 'config', systemd: 'config', dockerfile: 'config', sql: 'config',
}

const compiled = {}
function combined(group) {
  if (!compiled[group]) {
    const source = RULES[group].map(([name, re]) => `(?<${name}>${re.source})`).join('|')
    compiled[group] = new RegExp(source, 'gm')
  }
  return compiled[group]
}

/** Splits code into `{cls, text}` parts (cls '' = plain); joined texts always equal the input. */
export function tokens(code, lang = '') {
  const group = LANG_GROUP[lang.toLowerCase()]
  if (!group) return [{ cls: '', text: code }]
  const parts = []
  let last = 0
  for (const match of code.matchAll(combined(group))) {
    if (match[0] === '') continue
    if (match.index > last) parts.push({ cls: '', text: code.slice(last, match.index) })
    parts.push({ cls: Object.keys(match.groups).find((key) => match.groups[key] !== undefined), text: match[0] })
    last = match.index + match[0].length
  }
  if (last < code.length || !parts.length) parts.push({ cls: '', text: code.slice(last) })
  return parts
}

export function highlight(code, lang = '') {
  return tokens(code, lang).map(({ cls, text }) => (cls ? `<span class="tk-${cls}">${esc(text)}</span>` : esc(text))).join('')
}

/** Same output as highlight(), built with DOM nodes + textContent: for live updates of user-typed values. */
export function highlightInto(element, code, lang = '') {
  const doc = element.ownerDocument
  element.replaceChildren(...tokens(code, lang).map(({ cls, text }) => {
    if (!cls) return doc.createTextNode(text)
    const span = doc.createElement('span')
    span.className = `tk-${cls}`
    span.textContent = text
    return span
  }))
}
