import type { Role } from '../rbac'

export type UserStatus = 'active' | 'blocked' | 'anonymized'

export interface User {
  id: number
  email: string
  displayName: string
  role: Role
  status: UserStatus
  createdAt: string
  updatedAt: string
  lastLoginAt: string | null
}

interface UserRow {
  id: number
  email: string
  display_name: string
  role: Role
  status: UserStatus
  created_at: string
  updated_at: string
  last_login_at: string | null
}

export class UserConflictError extends Error {}
/** The change would leave the site without an active super_admin. */
export class LastOwnerError extends Error {}

const COLUMNS = 'id, email, display_name, role, status, created_at, updated_at, last_login_at'
export const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"

const toUser = (row: UserRow): User => ({
  id: row.id,
  email: row.email,
  displayName: row.display_name,
  role: row.role,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  lastLoginAt: row.last_login_at,
})

export const normalizeEmail = (email: string) => email.trim().toLowerCase()

/** Placeholder that keeps the UNIQUE constraint and says nothing about the person. */
export const anonymizedEmail = (id: number) => `anonymized-${id}@users.invalid`

export async function findUserByEmail(db: D1Database, email: string): Promise<User | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM users WHERE email = ?`).bind(normalizeEmail(email)).first<UserRow>()
  return row ? toUser(row) : null
}

export async function findUserById(db: D1Database, id: number): Promise<User | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM users WHERE id = ?`).bind(id).first<UserRow>()
  return row ? toUser(row) : null
}

export async function listUsers(db: D1Database, limit = 500): Promise<User[]> {
  const { results } = await db.prepare(`SELECT ${COLUMNS} FROM users ORDER BY status = 'active' DESC, role, email LIMIT ?`).bind(limit).all<UserRow>()
  return results.map(toUser)
}

/** Uses idx_users_role_status. */
export async function countActiveSuperAdmins(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'super_admin' AND status = 'active'").first<{ n: number }>()
  return row?.n ?? 0
}

export async function createUser(db: D1Database, input: { email: string; role: Role; displayName?: string }): Promise<User> {
  try {
    const row = await db
      .prepare(`INSERT INTO users (email, display_name, role) VALUES (?, ?, ?) RETURNING ${COLUMNS}`)
      .bind(normalizeEmail(input.email), input.displayName ?? '', input.role)
      .first<UserRow>()
    return toUser(row as UserRow)
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed: users\.email/i.test(error.message)) throw new UserConflictError()
    throw error
  }
}

/**
 * The "last active super_admin" guard lives inside the UPDATE itself (one statement = no race):
 * an active super_admin row is only changed while another active super_admin exists.
 */
const KEEPS_AN_OWNER = `NOT (role = 'super_admin' AND status = 'active' AND (SELECT COUNT(*) FROM users WHERE role = 'super_admin' AND status = 'active') <= 1)`

async function guardedUpdate(db: D1Database, id: number, set: string, params: unknown[], { allowLastOwner = false } = {}): Promise<boolean> {
  const exists = await db.prepare('SELECT 1 AS ok FROM users WHERE id = ?').bind(id).first()
  if (!exists) return false
  const guard = allowLastOwner ? '' : ` AND ${KEEPS_AN_OWNER}`
  const result = await db.prepare(`UPDATE users SET ${set}, updated_at = ${NOW_SQL} WHERE id = ?${guard}`).bind(...params, id).run()
  if ((result.meta.changes ?? 0) === 0) throw new LastOwnerError()
  return true
}

/** Promoting to super_admin never needs the guard; demoting the last one is refused. */
export function setUserRole(db: D1Database, id: number, role: Role): Promise<boolean> {
  return guardedUpdate(db, id, 'role = ?', [role], { allowLastOwner: role === 'super_admin' })
}

export function setUserStatus(db: D1Database, id: number, status: 'active' | 'blocked'): Promise<boolean> {
  return guardedUpdate(db, id, 'status = ?', [status], { allowLastOwner: status === 'active' })
}

/** Leaver, permanently: PII wiped, row kept so audit_logs and entries.author_id stay consistent. */
export function anonymizeUser(db: D1Database, id: number): Promise<boolean> {
  return guardedUpdate(db, id, "status = 'anonymized', email = ?, display_name = '', last_login_at = NULL", [anonymizedEmail(id)])
}

/** Bootstrap: make an existing account the owner (only called while no active super_admin exists). */
export async function promoteToOwner(db: D1Database, id: number): Promise<void> {
  await db.prepare(`UPDATE users SET role = 'super_admin', status = 'active', updated_at = ${NOW_SQL} WHERE id = ? AND status <> 'anonymized'`).bind(id).run()
}

export async function touchLogin(db: D1Database, id: number): Promise<void> {
  await db.prepare(`UPDATE users SET last_login_at = ${NOW_SQL} WHERE id = ?`).bind(id).run()
}
