/**
 * Role-based access control: ONE declarative matrix, deny by default.
 * Anything not listed — an unknown role, an unknown permission, a missing actor — is refused.
 * Ownership-scoped permissions (`*.own*`) additionally require `resource.authorId === actor.userId`.
 */

export const ROLES = ['super_admin', 'editor', 'author', 'contributor', 'viewer'] as const
export type Role = (typeof ROLES)[number]

export const ENTRY_STATUSES = ['draft', 'in_review', 'published', 'archived'] as const
export type EntryStatus = (typeof ENTRY_STATUSES)[number]

export const PERMISSIONS = [
  'cms.access', //               open the CMS (entries tab) at all
  'entry.read.own', //           read own unpublished entries
  'entry.read.any', //           read everybody's unpublished entries
  'entry.create', //             create a draft
  'entry.edit.own.draft', //     edit own entry while it is a draft
  'entry.edit.own.review', //    edit own entry while it waits for review
  'entry.edit.any', //           edit any entry in any status
  'entry.submit.own', //         own draft → in_review
  'entry.withdraw.own', //       own in_review → draft
  'entry.review', //             any in_review → draft (send back)
  'entry.publish', //            → published, published → draft (unpublish)
  'entry.archive', //            → archived, archived → draft
  'entry.slug.published', //     rename a published entry (breaks public URLs)
  'entry.author.change', //      reassign author_id
  'entry.trash.own', //          soft-delete own unpublished entry
  'entry.trash.any', //          soft-delete any entry
  'entry.restore.own', //        restore own entry from the trash
  'entry.restore.any', //        restore any entry from the trash
  'entry.purge', //              irreversible delete (only from the trash)
  'users.manage', //             invite, change role, block, anonymize, revoke sessions
  'audit.read', //               read the audit log
  'sessions.own', //             list / end own sessions
] as const
export type Permission = (typeof PERMISSIONS)[number]

const AUTHOR_BASE: Permission[] = [
  'cms.access', 'sessions.own', 'entry.read.own', 'entry.create', 'entry.edit.own.draft', 'entry.submit.own',
]

export const MATRIX: Readonly<Record<Role, readonly Permission[]>> = Object.freeze({
  super_admin: PERMISSIONS,
  editor: [
    'cms.access', 'sessions.own', 'entry.read.own', 'entry.read.any', 'entry.create', 'entry.edit.own.draft',
    'entry.edit.own.review', 'entry.edit.any', 'entry.submit.own', 'entry.withdraw.own', 'entry.review',
    'entry.publish', 'entry.archive', 'entry.slug.published', 'entry.trash.own', 'entry.trash.any',
    'entry.restore.own', 'entry.restore.any',
  ],
  author: [...AUTHOR_BASE, 'entry.edit.own.review', 'entry.withdraw.own', 'entry.trash.own', 'entry.restore.own'],
  contributor: AUTHOR_BASE,
  viewer: ['sessions.own'],
})

export interface Actor {
  /** Always a signed-in user: the only credential is a D1 session (Google or break-glass login). */
  userId: number
  role: string
  sessionId: number
  email: string
  /** Set for cookie sessions: a 'break_glass' (recovery) one ends at expiresAt and is flagged in the UI. */
  session?: { kind: 'standard' | 'break_glass'; expiresAt: string }
}

export interface EntryRef {
  authorId: number | null
  status: EntryStatus
  deletedAt: string | null
}

export const isRole = (value: unknown): value is Role => typeof value === 'string' && (ROLES as readonly string[]).includes(value)

/** Every permission of a role; [] for anything unknown. */
export function permissionsOf(role: unknown): readonly Permission[] {
  return isRole(role) ? MATRIX[role] : []
}

const OWNED = /\.own(\.|$)/
const owns = (actor: Actor, resource?: EntryRef) => resource?.authorId === actor.userId

/** The single check. Unknown role / permission → false. Ownership permissions need a resource the actor owns. */
export function can(actor: Actor | null | undefined, permission: string, resource?: EntryRef): boolean {
  if (!actor) return false
  const granted = permissionsOf(actor.role) as readonly string[]
  if (!(PERMISSIONS as readonly string[]).includes(permission) || !granted.includes(permission)) return false
  return OWNED.test(permission) && permission !== 'sessions.own' ? owns(actor, resource) : true
}

export const canAny = (actor: Actor | null | undefined, permissions: string[], resource?: EntryRef) =>
  permissions.some((permission) => can(actor, permission, resource))

export class ForbiddenError extends Error {
  constructor() {
    super('forbidden') // deliberately generic: no role or permission names leak to the client
  }
}

export function assertCan(actor: Actor | null | undefined, permission: string, resource?: EntryRef): void {
  if (!can(actor, permission, resource)) throw new ForbiddenError()
}

// ── Entry-level decisions (what the CMS may do with one entry) ─────────────────────────────────────────

export type EntryAction = 'read' | 'edit' | 'submit' | 'withdraw' | 'publish' | 'unpublish' | 'archive'
  | 'unarchive' | 'rename_published' | 'change_author' | 'trash' | 'restore' | 'purge'

/** Allowed status transitions and the action each one needs. Anything not listed is impossible. */
export const TRANSITIONS: Readonly<Record<EntryStatus, Partial<Record<EntryStatus, EntryAction>>>> = Object.freeze({
  draft: { in_review: 'submit', published: 'publish', archived: 'archive' },
  in_review: { draft: 'withdraw', published: 'publish', archived: 'archive' },
  published: { draft: 'unpublish', archived: 'archive' },
  archived: { draft: 'unarchive', published: 'publish' },
})

export function canOnEntry(actor: Actor | null | undefined, action: EntryAction, entry: EntryRef): boolean {
  const trashed = entry.deletedAt !== null
  switch (action) {
    case 'read':
      if (entry.status === 'published' && !trashed) return can(actor, 'cms.access')
      return can(actor, 'entry.read.any') || can(actor, 'entry.read.own', entry)
    case 'edit':
      if (trashed) return false
      if (can(actor, 'entry.edit.any')) return true
      if (entry.status === 'draft') return can(actor, 'entry.edit.own.draft', entry)
      if (entry.status === 'in_review') return can(actor, 'entry.edit.own.review', entry)
      return false
    case 'submit':
      return !trashed && entry.status === 'draft' && (can(actor, 'entry.submit.own', entry) || can(actor, 'entry.edit.any'))
    case 'withdraw':
      return !trashed && entry.status === 'in_review' && (can(actor, 'entry.withdraw.own', entry) || can(actor, 'entry.review'))
    case 'publish':
    case 'unpublish':
      return !trashed && can(actor, 'entry.publish')
    case 'archive':
    case 'unarchive':
      return !trashed && can(actor, 'entry.archive')
    case 'rename_published':
      return can(actor, 'entry.slug.published')
    case 'change_author':
      return can(actor, 'entry.author.change')
    case 'trash':
      if (trashed) return false
      if (can(actor, 'entry.trash.any')) return true
      return (entry.status === 'draft' || entry.status === 'in_review') && can(actor, 'entry.trash.own', entry)
    case 'restore':
      if (!trashed) return false
      if (can(actor, 'entry.restore.any')) return true
      // Own restore mirrors own trash: an author must not resurrect a published entry an editor took down.
      return (entry.status === 'draft' || entry.status === 'in_review') && can(actor, 'entry.restore.own', entry)
    case 'purge':
      return trashed && can(actor, 'entry.purge')
    default:
      return false
  }
}

/** Can the actor move this entry to `to`? Checks the graph first, then the action's permission. */
export function canTransition(actor: Actor | null | undefined, entry: EntryRef, to: string): boolean {
  const action = TRANSITIONS[entry.status]?.[to as EntryStatus]
  return action !== undefined && canOnEntry(actor, action, entry)
}

/** Actions the UI may offer for this entry (the server re-checks every one of them). */
export function allowedActions(actor: Actor | null | undefined, entry: EntryRef): string[] {
  const actions: string[] = []
  for (const action of ['edit', 'trash', 'restore', 'purge'] as const) if (canOnEntry(actor, action, entry)) actions.push(action)
  for (const to of ENTRY_STATUSES) if (canTransition(actor, entry, to)) actions.push(`to:${to}`)
  return actions
}
