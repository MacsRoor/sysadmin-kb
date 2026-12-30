// On-demand modules for routes, tools and admin tabs (native `import()`, no bundler).
// Pure: no DOM, so the race and error rules below are unit-tested (tests/lazy-routes.test.ts).

/** A module that could not be fetched or evaluated (offline and not cached, removed after a release, blocked). */
export class ModuleLoadError extends Error {
  constructor(cause) {
    super('module load failed')
    this.name = 'ModuleLoadError'
    this.cause = cause
  }
}

export const isModuleLoadError = (error) => error instanceof ModuleLoadError

/**
 * Memoized loader: one network fetch per module however often a route opens. A failure is not remembered, so
 * «try again» (or coming back online) really retries instead of replaying the old rejection.
 */
export function lazyModule(load) {
  let pending = null
  return () => {
    pending ??= Promise.resolve().then(load).catch((error) => {
      pending = null
      throw new ModuleLoadError(error)
    })
    return pending
  }
}

/**
 * A route view whose code arrives on demand. Once the module is in, the view renders only if its navigation is
 * still current: a slow `import()` of a page the visitor already left must never paint over the page they are on.
 * Returns whatever the render returns (a cleanup function or null); null when the navigation was superseded.
 */
export function lazyView(load, render) {
  return async (signal, ...args) => {
    const module = await load()
    if (signal?.aborted) return null
    return render(module, ...args)
  }
}
