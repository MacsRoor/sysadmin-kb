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
    ['sec', /^\s*\[[^\]\n]+\]/m],
    ['str', /"(?:\\.|[^"\\])*"|'[^']*'/],
    ['key', /^\s*[\w.@/-]+(?=\s*(?:=|:(?!\/)))/m],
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

export function highlight(code, lang = '') {
  const group = LANG_GROUP[lang.toLowerCase()]
  if (!group) return esc(code)
  const re = combined(group)
  let out = ''
  let last = 0
  for (const match of code.matchAll(re)) {
    if (match[0] === '') continue
    const name = Object.keys(match.groups).find((key) => match.groups[key] !== undefined)
    out += esc(code.slice(last, match.index)) + `<span class="tk-${name}">${esc(match[0])}</span>`
    last = match.index + match[0].length
  }
  return out + esc(code.slice(last))
}
