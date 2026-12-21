import { z } from 'zod'
import { KINDS, SEVERITIES, SORTS } from './types'

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const MAX_PAGE_SIZE = 50

export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/[^\p{L}\p{N}.+-]/gu, '')
}

const slug = z.string().min(2).max(80).regex(SLUG_RE, 'Slug: лише a-z, 0-9 та дефіси')

export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  section: slug.optional(),
  tag: z.string().max(32).transform(normalizeTag).pipe(z.string().min(1)).optional(),
  kind: z.enum(KINDS).optional(),
  severity: z.enum(SEVERITIES).optional(),
  sort: z.enum(SORTS).default('recent'),
  page: z.coerce.number().int().min(1).max(100).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(20),
})

export type ListQuery = z.infer<typeof listQuerySchema>

const stepSchema = z.object({
  title: z.string().trim().min(1).max(200),
  details: z.string().trim().max(2000).default(''),
  command: z.string().trim().max(4000).default(''),
})

export const entryInputSchema = z
  .object({
    slug,
    section: slug,
    kind: z.enum(KINDS),
    severity: z.enum(SEVERITIES).default('info'),
    title: z.string().trim().min(3, 'Заголовок: мінімум 3 символи').max(160),
    summary: z.string().trim().max(400).default(''),
    body: z.string().max(50_000).default(''),
    tags: z
      .array(z.string().max(32))
      .max(12)
      .default([])
      .transform((tags) => [...new Set(tags.map(normalizeTag).filter(Boolean))]),
    steps: z.array(stepSchema).max(60).default([]),
  })
  .refine((e) => e.kind !== 'runbook' || e.steps.length > 0, { message: 'Runbook має містити хоча б один крок', path: ['steps'] })
  .transform((e) => (e.kind === 'runbook' ? e : { ...e, steps: [] }))

export type EntryInput = z.infer<typeof entryInputSchema>

export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'Некоректні дані.'
  const where = issue.path.length ? `${issue.path.join('.')}: ` : ''
  return `${where}${issue.message}`
}
