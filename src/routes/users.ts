import { Hono, type Context } from 'hono'
import { auditStatement, type AuditAction, type AuditMeta } from '../db/audit'
import { revokeUserSessionsStatement } from '../db/sessions'
import {
  LastOwnerError, UserConflictError, anonymizeUser, createUser, findUserById, listUsers, setUserRole, setUserStatus, type User,
} from '../db/users'
import { jsonError, ok } from '../http'
import { requirePermission } from '../middleware/auth'
import { permissionsOf, type Actor } from '../rbac'
import { inviteSchema, roleChangeSchema, statusChangeSchema } from '../schemas'
import type { AppEnv } from '../types'
import { idParam, parseJson } from './json-body'

/** Joiner / Mover / Leaver. super_admin only (users.manage); everything is audited, without PII in meta. */
export const userRoutes = new Hono<AppEnv>()
userRoutes.use('*', requirePermission('users.manage'))

const LAST_OWNER = 'Не можна залишити сайт без жодного активного super_admin.'
const NOT_FOUND = 'Користувача не знайдено.'

const view = (u: User) => ({
  id: u.id, email: u.email, displayName: u.displayName, role: u.role, status: u.status,
  createdAt: u.createdAt, lastLoginAt: u.lastLoginAt,
})

/** Sessions revoke + audit in one batch: a mover/leaver is out on the very next request. */
async function revokeAndAudit(c: Context<AppEnv>, user: User, action: AuditAction, meta: AuditMeta = {}): Promise<void> {
  const db = c.env.DB
  await db.batch([
    revokeUserSessionsStatement(db, user.id),
    auditStatement(db, c.get('actor'), action, { type: 'user', id: user.id }, meta),
  ])
}

/** A self-change from the CMS is refused: use another owner account (prevents accidental self-lockout). */
const isSelf = (actor: Actor, id: number) => actor.userId === id

async function target(c: Context<AppEnv>): Promise<User | Response> {
  const id = idParam(c.req.param('id'))
  const user = id === null ? null : await findUserById(c.env.DB, id)
  if (!user || user.status === 'anonymized') return jsonError(c, 404, NOT_FOUND)
  return user
}

userRoutes.get('/', async (c) => ok(c, { items: (await listUsers(c.env.DB)).map(view) }))

/** Joiner: invite-only. The account becomes usable on the person's first Google login with that email. */
userRoutes.post('/', async (c) => {
  const input = await parseJson(c, inviteSchema)
  if (!input.ok) return input.response
  let user: User
  try {
    user = await createUser(c.env.DB, input.data)
  } catch (error) {
    if (error instanceof UserConflictError) return jsonError(c, 409, 'Користувач із таким email уже існує.')
    throw error
  }
  await auditStatement(c.env.DB, c.get('actor'), 'user.invite', { type: 'user', id: user.id }, { role: user.role }).run()
  return ok(c, view(user), undefined, 201)
})

/** Mover: new role replaces the old one; all of the user's sessions end immediately. */
userRoutes.put('/:id/role', async (c) => {
  const user = await target(c)
  if (user instanceof Response) return user
  const input = await parseJson(c, roleChangeSchema)
  if (!input.ok) return input.response
  if (isSelf(c.get('actor'), user.id)) return jsonError(c, 409, 'Власну роль змінює інший super_admin.')
  if (input.data.role === user.role) return ok(c, view(user))
  try {
    await setUserRole(c.env.DB, user.id, input.data.role)
  } catch (error) {
    if (error instanceof LastOwnerError) return jsonError(c, 409, LAST_OWNER)
    throw error
  }
  await revokeAndAudit(c, user, 'user.role', { from: user.role, to: input.data.role })
  return ok(c, { ...view(user), role: input.data.role, permissions: permissionsOf(input.data.role) })
})

/** Leaver (reversible): blocked = no login, sessions revoked now. Unblock restores the same role. */
userRoutes.put('/:id/status', async (c) => {
  const user = await target(c)
  if (user instanceof Response) return user
  const input = await parseJson(c, statusChangeSchema)
  if (!input.ok) return input.response
  if (isSelf(c.get('actor'), user.id)) return jsonError(c, 409, 'Себе заблокувати не можна.')
  if (input.data.status === user.status) return ok(c, view(user))
  try {
    await setUserStatus(c.env.DB, user.id, input.data.status)
  } catch (error) {
    if (error instanceof LastOwnerError) return jsonError(c, 409, LAST_OWNER)
    throw error
  }
  await revokeAndAudit(c, user, input.data.status === 'blocked' ? 'user.block' : 'user.unblock')
  return ok(c, { ...view(user), status: input.data.status })
})

/** Leaver (permanent): PII wiped, row kept — audit_logs and entries.author_id stay valid. */
userRoutes.post('/:id/anonymize', async (c) => {
  const user = await target(c)
  if (user instanceof Response) return user
  if (isSelf(c.get('actor'), user.id)) return jsonError(c, 409, 'Себе анонімізувати не можна.')
  try {
    await anonymizeUser(c.env.DB, user.id)
  } catch (error) {
    if (error instanceof LastOwnerError) return jsonError(c, 409, LAST_OWNER)
    throw error
  }
  await revokeAndAudit(c, user, 'user.anonymize')
  return ok(c, { id: user.id, status: 'anonymized' })
})

/** Force sign-out of every device of the user (e.g. a lost laptop). */
userRoutes.delete('/:id/sessions', async (c) => {
  const user = await target(c)
  if (user instanceof Response) return user
  await revokeAndAudit(c, user, 'user.sessions_revoke')
  return ok(c, { id: user.id, revoked: true })
})
