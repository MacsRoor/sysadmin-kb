import { z } from 'zod'
import { ENTRY_STATUSES, ROLES } from './rbac'
import { KINDS, SEVERITIES, SORTS } from './types'

// Ukrainian messages for every built-in check; the most common ones below get explicit, friendlier text.
z.config(z.locales.uk())

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const MIN_SLUG_LENGTH = 2
export const MAX_SLUG_LENGTH = 80
export const MAX_PAGE_SIZE = 50
export const MAX_FILTER_TAGS = 5
export const MAX_TAG_LENGTH = 32
const TAG_RE = /^[\p{L}\p{N}.+-]+$/u

/** Cheap pre-check for URL slugs: rejects junk before any D1 read (length first, then the pattern). */
export function isValidSlug(value: string): boolean {
  return value.length >= MIN_SLUG_LENGTH && value.length <= MAX_SLUG_LENGTH && SLUG_RE.test(value)
}

export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/[^\p{L}\p{N}.+-]/gu, '')
}

const slug = z
  .string({ error: 'Вкажіть slug' })
  .min(MIN_SLUG_LENGTH, `Мінімум ${MIN_SLUG_LENGTH} символи`)
  .max(MAX_SLUG_LENGTH, `Не більше ${MAX_SLUG_LENGTH} символів`)
  .regex(SLUG_RE, 'Лише латинські літери a-z, цифри 0-9 і дефіси між ними')

/**
 * `?tag=docker,nginx` → ['docker', 'nginx'] (AND filter). Leading "#" and case are normalized and
 * duplicates removed *before* the limit check; every tag is validated here, so a bad list never
 * reaches D1. A single `?tag=linux` keeps working as before.
 */
const tagFilter = z
  .string()
  .max(MAX_FILTER_TAGS * (MAX_TAG_LENGTH + 2), 'Параметр tag задовгий')
  .transform((raw) => [...new Set(raw.split(',').map((t) => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))])
  .superRefine((tags, ctx) => {
    if (tags.length === 0) ctx.addIssue({ code: 'custom', message: 'Вкажіть хоча б один тег' })
    if (tags.length > MAX_FILTER_TAGS) {
      ctx.addIssue({ code: 'custom', message: `Не більше ${MAX_FILTER_TAGS} тегів одночасно (передано ${tags.length})` })
    }
    for (const tag of tags) {
      const shown = tag.length > 40 ? `${tag.slice(0, 40)}…` : tag
      if (tag.length > MAX_TAG_LENGTH) ctx.addIssue({ code: 'custom', message: `Тег «${shown}»: не більше ${MAX_TAG_LENGTH} символів` })
      else if (!TAG_RE.test(tag)) ctx.addIssue({ code: 'custom', message: `Тег «${shown}»: лише літери, цифри та символи . + -` })
    }
  })

const kind = z.enum(KINDS, { error: 'Невідомий тип: очікується article, cheatsheet або runbook' })
const severity = z.enum(SEVERITIES, { error: 'Невідома критичність: info, low, medium, high або critical' })

export const listQuerySchema = z.object({
  q: z.string().trim().max(100, 'Пошуковий запит: не більше 100 символів').optional(),
  section: slug.optional(),
  tag: tagFilter.optional(),
  kind: kind.optional(),
  severity: severity.optional(),
  sort: z.enum(SORTS, { error: 'Сортування: recent, severity або title' }).default('recent'),
  page: z.coerce.number({ error: 'Номер сторінки має бути числом' }).int('Номер сторінки має бути цілим').min(1, 'Сторінки рахуються з 1').max(100, 'Не більше 100 сторінок').default(1),
  limit: z.coerce.number({ error: 'Ліміт має бути числом' }).int('Ліміт має бути цілим').min(1, 'Ліміт: щонайменше 1').max(MAX_PAGE_SIZE, `Ліміт: не більше ${MAX_PAGE_SIZE}`).default(20),
})

export type ListQuery = z.infer<typeof listQuerySchema>

/** C0 control characters and DEL. One-line fields reject all of them; multi-line ones allow \n (and \r\n, \t). */
const CONTROL_ONE_LINE = /[\u0000-\u001f\u007f]/
const CONTROL_MULTI_LINE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const textRule = (label: string, multiLine = false) => ({
  check: (value: string) => !(multiLine ? CONTROL_MULTI_LINE : CONTROL_ONE_LINE).test(value),
  message: `${label}: недопустимі керівні символи`,
})
const titleRule = textRule('Заголовок')
const summaryRule = textRule('Короткий опис', true)
const tagRule = textRule('Тег')
const stepTitleRule = textRule('Назва кроку')

const stepSchema = z.strictObject({
  title: z.string().trim().min(1, 'Назва кроку не може бути порожньою').max(200, 'Назва кроку: не більше 200 символів').refine(stepTitleRule.check, stepTitleRule.message),
  details: z.string().trim().max(2000, 'Пояснення кроку: не більше 2000 символів').default(''),
  command: z.string().trim().max(4000, 'Команда кроку: не більше 4000 символів').default(''),
}, { error: (issue) => (issue.code === 'unrecognized_keys' ? `Невідоме поле кроку: ${issue.keys.join(', ')}` : undefined) })

/**
 * Content fields only — an allow-list. Anything else in the body (status, author_id, role, deleted_at, published_at,
 * id …) is REJECTED with 400 rather than silently dropped (BOPLA / mass assignment): lifecycle and ownership change
 * only through their own endpoints, each with its own permission check.
 */
const entryShape = {
  slug,
  section: slug,
  kind,
  severity: severity.default('info'),
  title: z.string({ error: 'Вкажіть заголовок' }).trim().min(3, 'Заголовок: мінімум 3 символи').max(160, 'Заголовок: не більше 160 символів').refine(titleRule.check, titleRule.message),
  summary: z.string().trim().max(400, 'Короткий опис: не більше 400 символів').refine(summaryRule.check, summaryRule.message).default(''),
  body: z.string().max(50_000, 'Текст: не більше 50 000 символів').default(''),
  tags: z
    .array(z.string().max(32, 'Тег: не більше 32 символів').refine(tagRule.check, tagRule.message))
    .max(12, 'Не більше 12 тегів')
    .default([])
    .transform((tags) => [...new Set(tags.map(normalizeTag).filter(Boolean))]),
  steps: z.array(stepSchema).max(60, 'Не більше 60 кроків').default([]),
}

const objectError = (issue: { code?: string; keys?: string[]; input?: unknown }) => {
  if (issue.code === 'unrecognized_keys') return `Поле не дозволене: ${(issue.keys ?? []).join(', ')}`
  return issue.input === null || typeof issue.input !== 'object' || Array.isArray(issue.input) ? 'Очікується JSON-обʼєкт запису' : undefined
}

const runbookNeedsSteps = { message: 'Runbook має містити хоча б один крок', path: ['steps'] }

export const entryInputSchema = z
  .strictObject(entryShape, { error: objectError })
  .refine((e) => e.kind !== 'runbook' || e.steps.length > 0, runbookNeedsSteps)
  .transform((e) => (e.kind === 'runbook' ? e : { ...e, steps: [] }))

export type EntryInput = z.infer<typeof entryInputSchema>

/** Create = content + the starting status. Only draft or published; publishing needs entry.publish (checked in the route). */
export const entryCreateSchema = z
  .strictObject({ ...entryShape, status: z.enum(['draft', 'published'], { error: 'status: лише draft або published' }).default('draft') }, { error: objectError })
  .refine((e) => e.kind !== 'runbook' || e.steps.length > 0, runbookNeedsSteps)
  .transform((e) => (e.kind === 'runbook' ? e : { ...e, steps: [] }))

export type EntryCreateInput = z.infer<typeof entryCreateSchema>

const strictError = (label: string) => (issue: { code?: string; keys?: string[] }) =>
  issue.code === 'unrecognized_keys' ? `Поле не дозволене: ${(issue.keys ?? []).join(', ')}` : label

export const transitionSchema = z.strictObject({
  to: z.enum(ENTRY_STATUSES, { error: 'to: draft, in_review, published або archived' }),
}, { error: strictError('Очікується {"to": "<статус>"}') })

export const authorChangeSchema = z.strictObject({
  authorId: z.number({ error: 'authorId: очікується число' }).int().positive(),
}, { error: strictError('Очікується {"authorId": <id>}') })

const role = z.enum(ROLES, { error: 'role: невідома роль' })

export const inviteSchema = z.strictObject({
  email: z.email({ error: 'Некоректний email' }).max(254, 'Email задовгий').transform((e) => e.toLowerCase()),
  role,
  displayName: z.string().trim().max(80, 'Імʼя: не більше 80 символів').default(''),
}, { error: strictError('Очікується {"email", "role"}') })

/**
 * Break-glass login body. Only the shape is checked here; every content mismatch (wrong email, wrong token) gets the
 * same generic 401 from the route. The token is ≥ 32 bytes of randomness, so anything shorter can't be one.
 */
export const recoverySchema = z.strictObject({
  email: z.email({ error: 'Некоректний запит' }).max(254, 'Некоректний запит').transform((e) => e.toLowerCase()),
  token: z.string({ error: 'Некоректний запит' }).min(32, 'Некоректний запит').max(512, 'Некоректний запит'),
}, { error: strictError('Очікується {"email", "token"}') })

export const roleChangeSchema = z.strictObject({ role }, { error: strictError('Очікується {"role": "<роль>"}') })

export const statusChangeSchema = z.strictObject({
  status: z.enum(['active', 'blocked'], { error: 'status: active або blocked' }),
}, { error: strictError('Очікується {"status": "active" | "blocked"}') })

export const ADMIN_LIST_VIEWS = ['all', 'draft', 'in_review', 'published', 'archived', 'trash'] as const

export const adminListSchema = z.object({
  view: z.enum(ADMIN_LIST_VIEWS, { error: 'view: all, draft, in_review, published, archived або trash' }).default('all'),
  q: z.string().trim().max(100, 'Пошуковий запит: не більше 100 символів').optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(30),
})
export type AdminListQuery = z.infer<typeof adminListSchema>

export const auditQuerySchema = z.object({
  action: z.string().trim().regex(/^[a-z_.]{1,40}$/, 'action: некоректне значення').optional(),
  actor: z.coerce.number().int().positive().optional(),
  target_type: z.enum(['entry', 'user', 'session'], { error: 'target_type: entry, user або session' }).optional(),
  target_id: z.string().trim().max(80).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'Некоректні дані.'
  const where = issue.path.length ? `${issue.path.join('.')}: ` : ''
  return `${where}${issue.message}`
}
