// On-demand route / tool / admin-tab modules: memoized loads, retry after a failure, and no stale render when the
// visitor navigates on before a slow import() finishes. Also the SW's batched download helper.
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error plain JS module without types
import { ModuleLoadError, isModuleLoadError, lazyModule, lazyView } from '../public/js/lazy.js'
// @ts-expect-error plain JS module without types
import { PRECACHE_CONCURRENCY, eachLimited } from '../public/js/sw-policy.js'
// @ts-expect-error plain JS module without types
import { whenLoaded } from '../public/js/offline.js'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

/** A promise plus its resolve, to finish "downloads" in a chosen order. */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('lazyModule', () => {
  it('downloads a module once, however many times the route opens', async () => {
    const load = vi.fn(async () => ({ render: 'x' }))
    const get = lazyModule(load)
    const [a, b] = await Promise.all([get(), get()])
    await get()
    expect(a).toBe(b)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('a failed download becomes a ModuleLoadError and is not remembered: the next open retries', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValueOnce({ ok: true })
    const get = lazyModule(load)
    const error = await get().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ModuleLoadError)
    expect(isModuleLoadError(error)).toBe(true)
    expect((error as { cause: Error }).cause).toBeInstanceOf(TypeError)
    await expect(get()).resolves.toEqual({ ok: true })
    expect(load).toHaveBeenCalledTimes(2)
    expect(isModuleLoadError(new Error('api'))).toBe(false)
  })

  it('a loader that throws synchronously is still a ModuleLoadError (never an uncaught exception)', async () => {
    const get = lazyModule(() => { throw new Error('boom') })
    await expect(get()).rejects.toBeInstanceOf(ModuleLoadError)
  })
})

describe('lazyView: fast route switching', () => {
  it('renders when the navigation is still current, passing the route arguments through', async () => {
    const view = lazyView(async () => ({ name: 'tools' }), (m: { name: string }, a: number, b: string) => `${m.name}:${a}:${b}`)
    await expect(view(new AbortController().signal, 1, 'cron')).resolves.toBe('tools:1:cron')
  })

  it('a slow page the visitor already left never paints over the page they are on', async () => {
    const painted: string[] = []
    const slow = deferred<{ name: string }>()
    const fast = deferred<{ name: string }>()
    const adminView = lazyView(() => slow.promise, (m: { name: string }) => { painted.push(m.name); return () => {} })
    const toolsView = lazyView(() => fast.promise, (m: { name: string }) => { painted.push(m.name); return null })

    // /admin starts loading, then the visitor clicks /tools/cron: the router aborts the first navigation.
    const first = new AbortController()
    const pendingAdmin = adminView(first.signal)
    first.abort()
    const pendingTools = toolsView(new AbortController().signal)

    fast.resolve({ name: 'tools' }) // the newer page arrives first…
    await expect(pendingTools).resolves.toBeNull()
    slow.resolve({ name: 'admin' }) // …the older one later: it must not render at all
    await expect(pendingAdmin).resolves.toBeNull()
    expect(painted).toEqual(['tools'])
  })

  it('the same holds when the stale page arrives first', async () => {
    const painted: string[] = []
    const view = (name: string, gate: Promise<unknown>) => lazyView(async () => { await gate; return { name } }, (m: { name: string }) => painted.push(m.name))
    const a = deferred<void>()
    const b = deferred<void>()
    const first = new AbortController()
    const p1 = view('guides', a.promise)(first.signal)
    first.abort()
    const p2 = view('privacy', b.promise)(new AbortController().signal)
    a.resolve()
    await p1
    expect(painted).toEqual([])
    b.resolve()
    await p2
    expect(painted).toEqual(['privacy'])
  })

  it('a load failure reaches the router as ModuleLoadError (it shows the retry / offline state)', async () => {
    const view = lazyView(lazyModule(async () => { throw new TypeError('offline') }), () => 'never')
    await expect(view(new AbortController().signal)).rejects.toBeInstanceOf(ModuleLoadError)
  })
})

describe('router wiring (main.js, tools.js, admin.js)', () => {
  it('every route except home is lazy, and each view receives the navigation signal first', () => {
    const main = read('public/js/main.js')
    for (const page of ['entry', 'tools', 'legal', 'guides', 'admin', 'not-found']) {
      expect(main, page).toContain(`import('./views/${page}.js')`)
      expect(main, page).not.toMatch(new RegExp(`from '\\./views/${page}\\.js'`))
    }
    expect(main).toMatch(/VIEWS\[found\.name\]\(signal, found\.params, query\)/)
    expect(main).toMatch(/if \(signal\.aborted\) \{ if \(typeof result === 'function'\) result\(\); return \}/)
    expect(main).toMatch(/if \(isModuleLoadError\(error\)\) renderLoadError\(\)/)
    // The entry request starts before entry.js has arrived (no request waterfall).
    expect(main).toMatch(/const pending = api\.entry\(slug, \{ fresh \}\)[\s\S]*return openEntry\(signal, slug, query, pending\)/)
    // The new error state is built from DOM nodes.
    const errorState = main.slice(main.indexOf('function renderLoadError'), main.indexOf('function parseLocation'))
    expect(errorState).not.toMatch(/innerHTML/)
  })

  it('tools.js imports no tool statically; admin.js imports no tab module statically', () => {
    expect(read('public/js/views/tools.js')).not.toMatch(/from '\.\/tools\//)
    const admin = read('public/js/views/admin.js')
    for (const tab of ['entries', 'editor', 'users', 'audit', 'sessions']) {
      expect(admin, tab).toContain(`import('./admin-${tab}.js')`)
      expect(admin, tab).not.toMatch(new RegExp(`from '\\./admin-${tab}\\.js'`))
    }
    expect(admin).toMatch(/if \(ctx\.signal\?\.aborted\) return null \/\/ left \/admin/)
  })
})

describe('eachLimited (precache / self-heal batches)', () => {
  it('never runs more than the limit at once, and does run that many in parallel', async () => {
    let active = 0
    let peak = 0
    const items = Array.from({ length: 53 }, (_, i) => i)
    const failed = await eachLimited(items, PRECACHE_CONCURRENCY, async () => {
      active += 1
      peak = Math.max(peak, active)
      await tick()
      active -= 1
    })
    expect(failed).toEqual([])
    expect(PRECACHE_CONCURRENCY).toBeGreaterThanOrEqual(6)
    expect(PRECACHE_CONCURRENCY).toBeLessThanOrEqual(8)
    expect(peak).toBe(PRECACHE_CONCURRENCY)
  })

  it('a failing item is isolated: the others still run; failures come back in input order', async () => {
    const done: string[] = []
    const failed = await eachLimited(['a', 'b', 'c', 'd', 'e'], 2, async (item: string) => {
      await tick()
      if (item === 'b' || item === 'd') throw new Error(item)
      done.push(item)
    })
    expect(failed).toEqual(['b', 'd'])
    expect(done.sort()).toEqual(['a', 'c', 'e'])
  })

  it('an empty list resolves at once', async () => {
    const task = vi.fn()
    await expect(eachLimited([], 6, task)).resolves.toEqual([])
    expect(task).not.toHaveBeenCalled()
  })
})

describe('service worker registration waits for load', () => {
  it('runs at once when the page already loaded, otherwise on the load event only', () => {
    const fn = vi.fn()
    whenLoaded(fn, { readyState: 'complete' }, { addEventListener: () => { throw new Error('not expected') } })
    expect(fn).toHaveBeenCalledTimes(1)

    let onLoad: (() => void) | null = null
    const win = {
      addEventListener: (type: string, cb: () => void, opts: { once: boolean }) => {
        expect(type).toBe('load')
        expect(opts.once).toBe(true)
        onLoad = cb
      },
    }
    const later = vi.fn()
    whenLoaded(later, { readyState: 'interactive' }, win)
    expect(later).not.toHaveBeenCalled()
    onLoad!()
    expect(later).toHaveBeenCalledTimes(1)
  })
})
