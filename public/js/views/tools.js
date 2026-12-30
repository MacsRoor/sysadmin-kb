// Tools page shell: tabs + the active tool. Every tool is client-only (0 requests to the Worker / D1);
// each lives in its own module under views/tools/ (pure logic under js/tools/) and is downloaded only when that
// tool is opened: /tools/cron never pulls the X.509 / ASN.1 decoder. All of them stay precached for offline use.
import { $, esc } from '../dom.js'
import { lazyModule } from '../lazy.js'
import { TOOL_TABS } from '../router.js'

export { TOOL_TABS }

/** [id, loader] — same ids and order as TOOL_TABS (a test keeps them in sync). */
export const TOOL_LOADERS = [
  ['chmod', lazyModule(() => import('./tools/chmod.js').then((m) => m.chmodTool))],
  ['cidr', lazyModule(() => import('./tools/cidr.js').then((m) => m.cidrTool))],
  ['cron', lazyModule(() => import('./tools/cron.js').then((m) => m.cronTool))],
  ['systemd', lazyModule(() => import('./tools/systemd.js').then((m) => m.systemdTool))],
  ['nginx', lazyModule(() => import('./tools/nginx.js').then((m) => m.nginxTool))],
  ['commands', lazyModule(() => import('./tools/commands.js').then((m) => m.commandsTool))],
  ['x509', lazyModule(() => import('./tools/x509.js').then((m) => m.x509Tool))],
]
const LOADER = Object.fromEntries(TOOL_LOADERS)

/** Tabs at once, the tool when its module is in; a newer navigation (`signal`) wins over a slow download. */
export async function renderTools(main, active, signal) {
  const [id] = TOOL_TABS.find(([toolId]) => toolId === active) ?? TOOL_TABS[0]
  main.innerHTML = `<div class="page-head"><h1>Інструменти</h1></div>
    <div class="tabs" role="tablist">${TOOL_TABS.map(([tabId, label]) => `<a class="chip" role="tab" href="/tools/${tabId}" aria-pressed="${tabId === id}" aria-selected="${tabId === id}">${esc(label)}</a>`).join('')}</div>
    <div id="tool-host"><div class="skeleton"></div></div>`
  const tool = await LOADER[id]()
  if (signal?.aborted) return null
  tool($('#tool-host', main))
  return null
}
