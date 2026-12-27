// Pure rules of the CMS editor (unit-tested): client-side validation mirroring the server schema, runbook steps,
// slug autofill. No DOM here — admin-editor.js wires these to the form.
import { SLUG_MAX, slugify } from './dom.js'

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const SLUG_MIN = 2

export const isValidSlug = (slug) => slug.length >= SLUG_MIN && slug.length <= SLUG_MAX && SLUG_RE.test(slug)

const blank = (value) => !String(value ?? '').trim()

/**
 * Runbook steps as they will be saved. Only COMPLETELY empty rows (no title, no explanation, no command) are dropped;
 * a row with content but no title is an error — silently dropping it would lose the author's command.
 * @returns {{ steps: Array<{title: string, details: string, command: string}>, missingTitle: number | null }}
 *   `missingTitle` is the index (in the ORIGINAL list, as shown in the form) of the first such row.
 */
export function collectSteps(rows) {
  const missingTitle = rows.findIndex((s) => blank(s.title) && (!blank(s.details) || !blank(s.command)))
  const steps = rows
    .filter((s) => !(blank(s.title) && blank(s.details) && blank(s.command)))
    .map((s) => ({ title: s.title.trim(), details: s.details ?? '', command: s.command ?? '' }))
  return { steps, missingTitle: missingTitle === -1 ? null : missingTitle }
}

/**
 * First problem of a payload, or null. `field` names the input; `step` points at a runbook row's field
 * (`{ index, key }`, index as displayed in the form).
 */
export function validate(payload, rows = []) {
  if (payload.title.length < 3) return { field: 'title', message: 'мінімум 3 символи' }
  if (!isValidSlug(payload.slug)) return { field: 'slug', message: 'лише a-z, 0-9 і дефіси між ними (2–80 символів), напр. nginx-502' }
  if (payload.kind === 'runbook') {
    const { steps, missingTitle } = collectSteps(rows)
    if (missingTitle !== null) return { step: { index: missingTitle, key: 'title' }, message: 'вкажіть назву кроку — у ньому є команда або пояснення' }
    if (steps.length === 0) return { field: 'steps', message: 'runbook має містити хоча б один крок із назвою' }
  }
  return null
}

/**
 * Slug autofill for a NEW entry: follows the title until the author edits the slug by hand; clearing the slug
 * hands it back to the title. An existing entry's slug is never rewritten (it is its public URL).
 */
export function slugAutofill({ manual = false } = {}) {
  let touched = manual
  return {
    /** New slug to show after the title changed, or null to leave the field alone. */
    onTitle: (title) => (touched ? null : slugify(title)),
    /** The author typed in the slug field: a manual slug stops the autofill, an emptied field resumes it. */
    onSlug: (slug) => { touched = slug.trim() !== '' },
    /** On save: an empty slug of a new entry is taken from the title (so "clear → save" just works). */
    onSave: (slug, title) => (slug.trim() || touched ? slug.trim() : slugify(title)),
    get manual() { return touched },
  }
}
