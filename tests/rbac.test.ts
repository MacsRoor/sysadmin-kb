import { describe, expect, it } from 'vitest'
import {
  type Actor, type EntryRef, ForbiddenError, MATRIX, PERMISSIONS, ROLES, allowedActions, assertCan, can, canOnEntry, canTransition, permissionsOf,
} from '../src/rbac'

const actor = (role: string, userId: number | null = 1): Actor => ({ userId, role, via: 'session', sessionId: 1, email: null })
const entry = (status: EntryRef['status'], authorId: number | null = 1, deletedAt: string | null = null): EntryRef => ({ status, authorId, deletedAt })

describe('RBAC matrix: deny by default', () => {
  it('unknown roles, unknown permissions and missing actors are refused', () => {
    expect(can(null, 'cms.access')).toBe(false)
    expect(can(undefined, 'cms.access')).toBe(false)
    expect(can(actor('root'), 'cms.access')).toBe(false)
    expect(can(actor('SUPER_ADMIN'), 'cms.access')).toBe(false)
    expect(can(actor('super_admin'), 'entry.delete.everything')).toBe(false)
    expect(can(actor('super_admin'), '__proto__')).toBe(false)
    expect(permissionsOf('constructor')).toEqual([])
  })

  it('assertCan throws a generic ForbiddenError (no role or permission names)', () => {
    expect(() => assertCan(actor('viewer'), 'users.manage')).toThrow(ForbiddenError)
    expect(() => assertCan(actor('viewer'), 'users.manage')).toThrow(/^forbidden$/)
    expect(() => assertCan(actor('super_admin'), 'users.manage')).not.toThrow()
  })

  it('only known permissions appear in the matrix, and the matrix is frozen', () => {
    for (const role of ROLES) for (const p of MATRIX[role]) expect(PERMISSIONS).toContain(p)
    expect(Object.isFrozen(MATRIX)).toBe(true)
  })

  it.each([
    ['users.manage', ['super_admin']],
    ['audit.read', ['super_admin']],
    ['entry.purge', ['super_admin']],
    ['entry.author.change', ['super_admin']],
    ['entry.publish', ['super_admin', 'editor']],
    ['entry.read.any', ['super_admin', 'editor']],
    ['entry.slug.published', ['super_admin', 'editor']],
    ['cms.access', ['super_admin', 'editor', 'author', 'contributor']],
    ['sessions.own', ['super_admin', 'editor', 'author', 'contributor', 'viewer']],
  ])('%s is granted exactly to %j', (permission, roles) => {
    expect(ROLES.filter((role) => can(actor(role), permission, entry('draft')))).toEqual(roles)
  })
})

describe('ownership (BOLA at the policy level)', () => {
  it('own-scoped permissions need authorId === userId', () => {
    expect(canOnEntry(actor('author', 1), 'edit', entry('draft', 1))).toBe(true)
    expect(canOnEntry(actor('author', 1), 'edit', entry('draft', 2))).toBe(false)
    expect(canOnEntry(actor('author', 1), 'edit', entry('draft', null))).toBe(false)
    expect(canOnEntry(actor('author', null), 'edit', entry('draft', null))).toBe(false) // null never "owns" null
    expect(canOnEntry(actor('author', 1), 'read', entry('draft', 2))).toBe(false)
    expect(canOnEntry(actor('author', 1), 'read', entry('published', 2))).toBe(true) // public anyway
    expect(canOnEntry(actor('viewer', 1), 'read', entry('published', 1))).toBe(false) // no CMS at all
  })

  it('contributor edits only own drafts; author also own reviews; neither edits published', () => {
    expect(canOnEntry(actor('contributor'), 'edit', entry('in_review'))).toBe(false)
    expect(canOnEntry(actor('author'), 'edit', entry('in_review'))).toBe(true)
    for (const role of ['author', 'contributor']) {
      expect(canOnEntry(actor(role), 'edit', entry('published'))).toBe(false)
      expect(canOnEntry(actor(role), 'edit', entry('archived'))).toBe(false)
    }
    expect(canOnEntry(actor('editor', 9), 'edit', entry('published', 1))).toBe(true)
    expect(canOnEntry(actor('editor', 9), 'edit', entry('draft', 1, '2026-01-01T00:00:00Z'))).toBe(false) // trashed: restore first
  })

  it('trash / restore / purge', () => {
    expect(canOnEntry(actor('author'), 'trash', entry('draft'))).toBe(true)
    expect(canOnEntry(actor('author'), 'trash', entry('published'))).toBe(false)
    expect(canOnEntry(actor('contributor'), 'trash', entry('draft'))).toBe(false)
    expect(canOnEntry(actor('editor', 9), 'trash', entry('published', 1))).toBe(true)
    const trashedPublished = entry('published', 1, '2026-01-01T00:00:00Z')
    expect(canOnEntry(actor('author', 1), 'restore', trashedPublished)).toBe(false) // can't resurrect what an editor took down
    expect(canOnEntry(actor('author', 1), 'restore', entry('draft', 1, '2026-01-01T00:00:00Z'))).toBe(true)
    expect(canOnEntry(actor('editor', 9), 'restore', trashedPublished)).toBe(true)
    expect(canOnEntry(actor('editor', 9), 'purge', trashedPublished)).toBe(false)
    expect(canOnEntry(actor('super_admin'), 'purge', trashedPublished)).toBe(true)
    expect(canOnEntry(actor('super_admin'), 'purge', entry('published'))).toBe(false) // only from the trash
  })
})

describe('status transitions', () => {
  it('follow the graph; impossible moves are refused for everyone', () => {
    expect(canTransition(actor('super_admin'), entry('draft'), 'draft')).toBe(false)
    expect(canTransition(actor('super_admin'), entry('published'), 'in_review')).toBe(false)
    expect(canTransition(actor('super_admin'), entry('archived'), 'in_review')).toBe(false)
    expect(canTransition(actor('super_admin'), entry('draft'), 'deleted')).toBe(false)
    expect(canTransition(actor('super_admin'), entry('draft', 1, '2026-01-01T00:00:00Z'), 'published')).toBe(false)
  })

  it('per role', () => {
    expect(canTransition(actor('contributor'), entry('draft'), 'in_review')).toBe(true)
    expect(canTransition(actor('contributor'), entry('in_review'), 'draft')).toBe(false)
    expect(canTransition(actor('author'), entry('in_review'), 'draft')).toBe(true)
    expect(canTransition(actor('author', 2), entry('draft', 1), 'in_review')).toBe(false)
    for (const role of ['author', 'contributor', 'viewer']) {
      expect(canTransition(actor(role), entry('in_review'), 'published')).toBe(false)
      expect(canTransition(actor(role), entry('published'), 'archived')).toBe(false)
    }
    expect(canTransition(actor('editor', 9), entry('in_review', 1), 'published')).toBe(true)
    expect(canTransition(actor('editor', 9), entry('in_review', 1), 'draft')).toBe(true) // send back
    expect(canTransition(actor('editor', 9), entry('archived', 1), 'published')).toBe(true)
  })

  it('allowedActions lists exactly what the UI may offer', () => {
    expect(allowedActions(actor('contributor'), entry('draft'))).toEqual(['edit', 'to:in_review'])
    expect(allowedActions(actor('author'), entry('in_review'))).toEqual(['edit', 'trash', 'to:draft'])
    expect(allowedActions(actor('viewer'), entry('draft'))).toEqual([])
    expect(allowedActions(actor('editor', 9), entry('published', 1))).toEqual(['edit', 'trash', 'to:draft', 'to:archived'])
    expect(allowedActions(actor('super_admin'), entry('archived', 1, '2026-01-01T00:00:00Z'))).toEqual(['restore', 'purge'])
  })
})
