// A tiny DOM for client-component tests (no jsdom dependency): elements, capture/bubble events, focus with
// focusout/relatedTarget, and a <select>. `user.click()` replays the real pointerdown → focus move → click order,
// which is exactly where the "repeat click reopens the dropdown" bug lived.
type Listener = { fn: (event: FakeEvent) => void; capture: boolean }

export class FakeEvent {
  defaultPrevented = false
  propagationStopped = false
  target: FakeElement | null = null
  constructor(public type: string, init: { bubbles?: boolean; key?: string; relatedTarget?: FakeElement | null } = {}) {
    this.bubbles = init.bubbles ?? false
    this.key = init.key
    this.relatedTarget = init.relatedTarget ?? null
  }
  bubbles: boolean
  key?: string
  relatedTarget: FakeElement | null
  ctrlKey = false
  metaKey = false
  altKey = false
  preventDefault() { this.defaultPrevented = true }
  stopPropagation() { this.propagationStopped = true }
}

class ClassList {
  constructor(private el: FakeElement) {}
  private get list() { return this.el.className.split(/\s+/).filter(Boolean) }
  contains(c: string) { return this.list.includes(c) }
  add(...cs: string[]) { this.el.className = [...new Set([...this.list, ...cs])].join(' ') }
  remove(...cs: string[]) { this.el.className = this.list.filter((c) => !cs.includes(c)).join(' ') }
  toggle(c: string, on?: boolean) { (on ?? !this.contains(c)) ? this.add(c) : this.remove(c) }
}

/** A text node: strings appended to an element keep their place among its children (like the real DOM). */
export class FakeText {
  parent: FakeElement | null = null
  constructor(public textContent: string) {}
  get nodeType() { return 3 }
}

export class FakeElement {
  nodes: Array<FakeElement | FakeText> = []
  parent: FakeElement | null = null
  attributes = new Map<string, string>()
  listeners: Record<string, Listener[]> = {}
  style: Record<string, string> = {}
  dataset: Record<string, string> = {}
  className = ''
  id = ''
  type = ''
  tabIndex = -1
  disabled = false
  offsetWidth = 120
  classList = new ClassList(this)
  constructor(public tagName: string, public ownerDocument: FakeDocument) {}
  /** Element children only (like the DOM); text nodes live in `nodes` / `childNodes`. */
  get children(): FakeElement[] { return this.nodes.filter((n): n is FakeElement => n instanceof FakeElement) }
  get textContent(): string { return this.nodes.map((c) => c.textContent).join('') }
  set textContent(value: string) { this.nodes.forEach((c) => { c.parent = null }); this.nodes = value ? [new FakeText(value)] : [] }
  get childNodes(): Array<FakeElement | FakeText> { return [...this.nodes] }
  get nodeType() { return 1 }
  get isConnected(): boolean { let n: FakeElement | null = this; while (n) { if (n === this.ownerDocument.body) return true; n = n.parent } return false }
  set innerHTML(_v: string) { throw new Error('innerHTML is not allowed in dropdown components') }
  setAttribute(n: string, v: string) { this.attributes.set(n, String(v)) }
  getAttribute(n: string) { return this.attributes.get(n) ?? null }
  hasAttribute(n: string) { return this.attributes.has(n) }
  removeAttribute(n: string) { this.attributes.delete(n) }
  append(...items: Array<FakeElement | FakeText | string>) {
    for (const item of items) {
      const n = typeof item === 'string' ? new FakeText(item) : item
      n.parent?.nodes.splice(n.parent.nodes.indexOf(n), 1)
      n.parent = this
      this.nodes.push(n)
    }
  }
  replaceChildren(...items: Array<FakeElement | FakeText | string>) { this.nodes.forEach((c) => { c.parent = null }); this.nodes = []; this.append(...items) }
  before(node: FakeElement) { const p = this.parent!; node.parent?.nodes.splice(node.parent.nodes.indexOf(node), 1); node.parent = p; p.nodes.splice(p.nodes.indexOf(this), 0, node) }
  remove() { if (this.parent) { this.parent.nodes.splice(this.parent.nodes.indexOf(this), 1); this.parent = null } }
  contains(node: FakeElement | FakeText | null): boolean { let n: FakeElement | FakeText | null = node; while (n) { if (n === this) return true; n = n.parent } return false }
  matches(sel: string): boolean {
    if (sel.startsWith('.')) return this.classList.contains(sel.slice(1))
    const attr = sel.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/)
    if (attr) return attr[2] === undefined ? this.hasAttribute(attr[1]) : this.getAttribute(attr[1]) === attr[2]
    return this.tagName.toLowerCase() === sel.toLowerCase()
  }
  all(): FakeElement[] { return this.children.flatMap((c) => [c, ...c.all()]) }
  querySelectorAll(sel: string) { return this.all().filter((e) => sel.split(',').some((s) => e.matches(s.trim()))) }
  querySelector(sel: string) { return this.querySelectorAll(sel)[0] ?? null }
  closest(sel: string) { let n: FakeElement | null = this; while (n) { if (sel.split(',').some((s) => n!.matches(s.trim()))) return n; n = n.parent } return null }
  addEventListener(type: string, fn: (e: FakeEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    (this.listeners[type] ??= []).push({ fn, capture })
  }
  removeEventListener(type: string, fn: (e: FakeEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l.fn !== fn || l.capture !== capture)
  }
  dispatchEvent(event: FakeEvent) { return this.ownerDocument.dispatch(this, event) }
  focus() { this.ownerDocument.moveFocus(this) }
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 10, top: 10, bottom: 40, right: 130, width: 120, height: 30 } }
}

export class FakeOption extends FakeElement {
  constructor(doc: FakeDocument, public value: string, label: string, disabled = false) { super('OPTION', doc); this.textContent = label; this.disabled = disabled }
}

export class FakeSelect extends FakeElement {
  options: FakeOption[] = []
  multiple = false
  size = 0
  ownLabels: FakeElement[] = []
  /** Like a browser: a wrapping <label> labels its FIRST labelable descendant — once a button precedes us, not us. */
  get labels() { return this.ownLabels.filter((l) => l.all().find((e) => e.tagName === 'BUTTON' || e.tagName === 'SELECT') === this) }
  form: FakeElement | null = null
  private index = 0
  get selectedIndex() { return this.index }
  set selectedIndex(i: number) { this.index = i }
  get value() { return this.options[this.index]?.value ?? '' }
  set value(v: string) { this.index = Math.max(-1, this.options.findIndex((o) => o.value === v)) }
}

export class FakeDocument {
  body: FakeElement
  documentElement = { clientWidth: 375 }
  activeElement: FakeElement | null = null
  listeners: Record<string, Listener[]> = {}
  constructor() { this.body = new FakeElement('BODY', this) }
  createElement(tag: string) { return new FakeElement(tag.toUpperCase(), this) }
  createElementNS(_ns: string, tag: string) { return new FakeElement(tag, this) }
  addEventListener(type: string, fn: (e: FakeEvent) => void, opts?: boolean | { capture?: boolean }) { FakeElement.prototype.addEventListener.call(this, type, fn, opts) }
  removeEventListener(type: string, fn: (e: FakeEvent) => void, opts?: boolean | { capture?: boolean }) { FakeElement.prototype.removeEventListener.call(this, type, fn, opts) }
  dispatch(target: FakeElement, event: FakeEvent) {
    event.target = target
    const path: Array<FakeElement | FakeDocument> = []
    for (let n: FakeElement | null = target; n; n = n.parent) path.unshift(n)
    path.unshift(this)
    const run = (node: FakeElement | FakeDocument, capture: boolean) => {
      for (const l of [...(node.listeners[event.type] ?? [])]) if (l.capture === capture && !event.propagationStopped) l.fn(event)
    }
    for (const node of path.slice(0, -1)) run(node, true)
    run(target, true)
    run(target, false)
    if (event.bubbles) for (const node of path.slice(0, -1).reverse()) run(node, false)
    return !event.defaultPrevented
  }
  moveFocus(next: FakeElement | null) {
    const previous = this.activeElement
    if (previous === next) return
    this.activeElement = next
    if (previous) previous.dispatchEvent(new FakeEvent('focusout', { bubbles: true, relatedTarget: next }))
  }
}

/** Real browser order for a mouse click: pointerdown → (focus moves unless prevented) → click. */
export function click(el: FakeElement) {
  const doc = el.ownerDocument
  const down = new FakeEvent('pointerdown', { bubbles: true })
  el.dispatchEvent(down)
  const focusable = el.closest('button') ?? el.closest('[tabindex]')
  if (!down.defaultPrevented) doc.moveFocus(focusable ?? null)
  el.dispatchEvent(new FakeEvent('click', { bubbles: true }))
}

export function key(el: FakeElement, name: string) {
  el.dispatchEvent(new FakeEvent('keydown', { bubbles: true, key: name }))
}

/** Installs the fake as the global document/window (call vi.unstubAllGlobals() after). */
export function installFakeDom(stub: (name: string, value: unknown) => void) {
  const doc = new FakeDocument()
  stub('document', doc)
  stub('window', { innerHeight: 812, addEventListener() {}, removeEventListener() {} })
  stub('Event', FakeEvent)
  stub('MutationObserver', class { observe() {} disconnect() {} })
  return doc
}

export function makeSelect(doc: FakeDocument, { name, label, options, value }: { name: string; label: string; options: Array<[string, string]>; value?: string }) {
  const form = doc.createElement('form')
  const wrap = doc.createElement('label')
  wrap.append(label)
  const select = new FakeSelect('SELECT', doc)
  select.setAttribute('name', name)
  select.options = options.map(([v, l]) => new FakeOption(doc, v, l))
  select.append(...select.options)
  if (value !== undefined) select.value = value
  select.ownLabels = [wrap]
  select.form = form
  wrap.append(select)
  form.append(wrap)
  doc.body.append(form)
  return { form, label: wrap, select }
}
