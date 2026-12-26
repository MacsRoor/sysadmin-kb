import type { Context } from 'hono'
import type { z } from 'zod'
import { jsonError } from '../http'
import { firstIssue } from '../schemas'
import type { AppEnv } from '../types'

export const MAX_BODY_BYTES = 128 * 1024

export type Parsed<T> = { ok: true; data: T } | { ok: false; response: Response }

/** JSON body → schema. Content type, size (header AND actual bytes) and syntax are checked before Zod. */
export async function parseJson<S extends z.ZodType>(c: Context<AppEnv>, schema: S): Promise<Parsed<z.output<S>>> {
  if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return { ok: false, response: jsonError(c, 415, 'Очікується Content-Type: application/json.') }
  }
  if (Number(c.req.header('Content-Length') ?? 0) > MAX_BODY_BYTES) {
    return { ok: false, response: jsonError(c, 413, 'Запит завеликий (максимум 128 КБ).') }
  }
  const text = await c.req.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return { ok: false, response: jsonError(c, 413, 'Запит завеликий (максимум 128 КБ).') }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, response: jsonError(c, 400, 'Некоректний JSON.') }
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) return { ok: false, response: jsonError(c, 400, firstIssue(parsed.error)) }
  return { ok: true, data: parsed.data }
}

/** Positive integer path id, or null (→ 404 without touching D1). */
export function idParam(value: string | undefined): number | null {
  if (!value || !/^[1-9]\d{0,9}$/.test(value)) return null
  return Number(value)
}
