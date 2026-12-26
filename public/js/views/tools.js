// Tools page shell: tabs + the active tool. Every tool is client-only (0 requests to the Worker / D1);
// each lives in its own module under views/tools/, its pure logic under js/tools/.
import { $, esc } from '../dom.js'
import { chmodTool } from './tools/chmod.js'
import { cidrTool } from './tools/cidr.js'
import { commandsTool } from './tools/commands.js'
import { cronTool } from './tools/cron.js'
import { nginxTool } from './tools/nginx.js'
import { systemdTool } from './tools/systemd.js'
import { x509Tool } from './tools/x509.js'

/** [id, tab label, render] — the order of tabs and of the sidebar links. */
export const TOOL_TABS = [
  ['chmod', 'chmod', chmodTool],
  ['cidr', 'CIDR і підмережі', cidrTool],
  ['cron', 'cron', cronTool],
  ['systemd', 'systemd-юніт', systemdTool],
  ['nginx', 'nginx proxy', nginxTool],
  ['commands', 'tar / rsync / find', commandsTool],
  ['x509', 'TLS-сертифікат', x509Tool],
]

export function renderTools(main, active) {
  const tab = TOOL_TABS.find(([id]) => id === active) ?? TOOL_TABS[0]
  main.innerHTML = `<div class="page-head"><h1>Інструменти</h1></div>
    <div class="tabs" role="tablist">${TOOL_TABS.map(([id, label]) => `<a class="chip" role="tab" href="#/tools/${id}" aria-pressed="${id === tab[0]}" aria-selected="${id === tab[0]}">${esc(label)}</a>`).join('')}</div>
    <div id="tool-host"></div>`
  tab[2]($('#tool-host', main))
  return null
}
