import { z } from 'zod'
import { KINDS, SEVERITIES, SORTS } from './types'

// Ukrainian messages for every built-in check; the most common ones below get explicit, friendlier text.
z.config(z.locales.uk())

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const MIN_SLUG_LENGTH = 2
export const MAX_SLUG_LENGTH = 80
export const MAX_PAGE_SIZE = 50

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

const kind = z.enum(KINDS, { error: 'Невідомий тип: очікується article, cheatsheet або runbook' })
const severity = z.enum(SEVERITIES, { error: 'Невідома критичність: info, low, medium, high або critical' })

export const listQuerySchema = z.object({
  q: z.string().trim().max(100, 'Пошуковий запит: не більше 100 символів').optional(),
  section: slug.optional(),
  tag: z.string().max(32, 'Тег: не більше 32 символів').transform(normalizeTag).pipe(z.string().min(1, 'Тег не може бути порожнім')).optional(),
  kind: kind.optional(),
  severity: severity.optional(),
  sort: z.enum(SORTS, { error: 'Сортування: recent, severity або title' }).default('recent'),
  page: z.coerce.number({ error: 'Номер сторінки має бути числом' }).int('Номер сторінки має бути цілим').min(1, 'Сторінки рахуються з 1').max(100, 'Не більше 100 сторінок').default(1),
  limit: z.coerce.number({ error: 'Ліміт має бути числом' }).int('Ліміт має бути цілим').min(1, 'Ліміт: щонайменше 1').max(MAX_PAGE_SIZE, `Ліміт: не більше ${MAX_PAGE_SIZE}`).default(20),
})

export type ListQuery = z.infer<typeof listQuerySchema>

const stepSchema = z.object({
  title: z.string().trim().min(1, 'Назва кроку не може бути порожньою').max(200, 'Назва кроку: не більше 200 символів'),
  details: z.string().trim().max(2000, 'Пояснення кроку: не більше 2000 символів').default(''),
  command: z.string().trim().max(4000, 'Команда кроку: не більше 4000 символів').default(''),
})

export const entryInputSchema = z
  .object({
    slug,
    section: slug,
    kind,
    severity: severity.default('info'),
    title: z.string({ error: 'Вкажіть заголовок' }).trim().min(3, 'Заголовок: мінімум 3 символи').max(160, 'Заголовок: не більше 160 символів'),
    summary: z.string().trim().max(400, 'Короткий опис: не більше 400 символів').default(''),
    body: z.string().max(50_000, 'Текст: не більше 50 000 символів').default(''),
    tags: z
      .array(z.string().max(32, 'Тег: не більше 32 символів'))
      .max(12, 'Не більше 12 тегів')
      .default([])
      .transform((tags) => [...new Set(tags.map(normalizeTag).filter(Boolean))]),
    steps: z.array(stepSchema).max(60, 'Не більше 60 кроків').default([]),
  }, { error: 'Очікується JSON-обʼєкт запису' })
  .refine((e) => e.kind !== 'runbook' || e.steps.length > 0, { message: 'Runbook має містити хоча б один крок', path: ['steps'] })
  .transform((e) => (e.kind === 'runbook' ? e : { ...e, steps: [] }))

export type EntryInput = z.infer<typeof entryInputSchema>

export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'Некоректні дані.'
  const where = issue.path.length ? `${issue.path.join('.')}: ` : ''
  return `${where}${issue.message}`
}
