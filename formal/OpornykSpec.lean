/-!
# OpornykSpec

A model of the security rules of the Opornyk knowledge base, proved in core Lean 4 (no Mathlib).
Every definition mirrors one piece of the real code; `tests/formal-conformance.test.ts` checks the real
TypeScript / JavaScript against the decision tables that `Export.lean` prints from these definitions.

1. RBAC (`src/rbac.ts`): 5 roles, 22 permissions, deny by default, ownership-scoped permissions.
2. The last active `super_admin` (`src/db/users.ts`, SQL guard `KEEPS_AN_OWNER`).
3. CMS public visibility (`src/db/entries.ts`, `PUBLIC_WHERE`).
4. Service worker and HTTP caching (`public/js/sw-policy.js`, `src/http.ts`, `src/index.ts`).
5. The append-only audit log (`audit_logs` triggers in `migrations/`).
6. Mailtrap region allow-list, invite-mail quotas and the invite link (`src/mail/*`, `src/site.ts`).

Proofs use only `rfl`, `decide`, `cases`, `split` and `simp`: no unproved goals, no custom axioms and no
compiled-code evaluation, which the CI axiom audit enforces.
-/

namespace OpornykSpec

/-! ## 1. RBAC -/

inductive Role where
  | superAdmin | editor | author | contributor | viewer
  deriving DecidableEq, Repr

def Role.all : List Role := [.superAdmin, .editor, .author, .contributor, .viewer]

def Role.name : Role → String
  | .superAdmin => "super_admin"
  | .editor => "editor"
  | .author => "author"
  | .contributor => "contributor"
  | .viewer => "viewer"

def parseRole : String → Option Role
  | "super_admin" => some .superAdmin
  | "editor" => some .editor
  | "author" => some .author
  | "contributor" => some .contributor
  | "viewer" => some .viewer
  | _ => none

inductive Permission where
  | cmsAccess | entryReadOwn | entryReadAny | entryCreate | entryEditOwnDraft | entryEditOwnReview
  | entryEditAny | entrySubmitOwn | entryWithdrawOwn | entryReview | entryPublish | entryArchive
  | entrySlugPublished | entryAuthorChange | entryTrashOwn | entryTrashAny | entryRestoreOwn
  | entryRestoreAny | entryPurge | usersManage | auditRead | sessionsOwn
  deriving DecidableEq, Repr

/-- Same order as `PERMISSIONS` in `src/rbac.ts`. -/
def Permission.all : List Permission :=
  [.cmsAccess, .entryReadOwn, .entryReadAny, .entryCreate, .entryEditOwnDraft, .entryEditOwnReview,
   .entryEditAny, .entrySubmitOwn, .entryWithdrawOwn, .entryReview, .entryPublish, .entryArchive,
   .entrySlugPublished, .entryAuthorChange, .entryTrashOwn, .entryTrashAny, .entryRestoreOwn,
   .entryRestoreAny, .entryPurge, .usersManage, .auditRead, .sessionsOwn]

def Permission.name : Permission → String
  | .cmsAccess => "cms.access"
  | .entryReadOwn => "entry.read.own"
  | .entryReadAny => "entry.read.any"
  | .entryCreate => "entry.create"
  | .entryEditOwnDraft => "entry.edit.own.draft"
  | .entryEditOwnReview => "entry.edit.own.review"
  | .entryEditAny => "entry.edit.any"
  | .entrySubmitOwn => "entry.submit.own"
  | .entryWithdrawOwn => "entry.withdraw.own"
  | .entryReview => "entry.review"
  | .entryPublish => "entry.publish"
  | .entryArchive => "entry.archive"
  | .entrySlugPublished => "entry.slug.published"
  | .entryAuthorChange => "entry.author.change"
  | .entryTrashOwn => "entry.trash.own"
  | .entryTrashAny => "entry.trash.any"
  | .entryRestoreOwn => "entry.restore.own"
  | .entryRestoreAny => "entry.restore.any"
  | .entryPurge => "entry.purge"
  | .usersManage => "users.manage"
  | .auditRead => "audit.read"
  | .sessionsOwn => "sessions.own"

def parsePermission : String → Option Permission
  | "cms.access" => some .cmsAccess
  | "entry.read.own" => some .entryReadOwn
  | "entry.read.any" => some .entryReadAny
  | "entry.create" => some .entryCreate
  | "entry.edit.own.draft" => some .entryEditOwnDraft
  | "entry.edit.own.review" => some .entryEditOwnReview
  | "entry.edit.any" => some .entryEditAny
  | "entry.submit.own" => some .entrySubmitOwn
  | "entry.withdraw.own" => some .entryWithdrawOwn
  | "entry.review" => some .entryReview
  | "entry.publish" => some .entryPublish
  | "entry.archive" => some .entryArchive
  | "entry.slug.published" => some .entrySlugPublished
  | "entry.author.change" => some .entryAuthorChange
  | "entry.trash.own" => some .entryTrashOwn
  | "entry.trash.any" => some .entryTrashAny
  | "entry.restore.own" => some .entryRestoreOwn
  | "entry.restore.any" => some .entryRestoreAny
  | "entry.purge" => some .entryPurge
  | "users.manage" => some .usersManage
  | "audit.read" => some .auditRead
  | "sessions.own" => some .sessionsOwn
  | _ => none

/-- `*.own*` permissions also need a resource the actor owns (`sessions.own` is the exception, as in `can`). -/
def ownershipScoped : Permission → Bool
  | .entryReadOwn | .entryEditOwnDraft | .entryEditOwnReview | .entrySubmitOwn | .entryWithdrawOwn
  | .entryTrashOwn | .entryRestoreOwn => true
  | _ => false

def authorBase : List Permission :=
  [.cmsAccess, .sessionsOwn, .entryReadOwn, .entryCreate, .entryEditOwnDraft, .entrySubmitOwn]

/-- `MATRIX` from `src/rbac.ts`. -/
def matrix : Role → List Permission
  | .superAdmin => Permission.all
  | .editor =>
    [.cmsAccess, .sessionsOwn, .entryReadOwn, .entryReadAny, .entryCreate, .entryEditOwnDraft,
     .entryEditOwnReview, .entryEditAny, .entrySubmitOwn, .entryWithdrawOwn, .entryReview,
     .entryPublish, .entryArchive, .entrySlugPublished, .entryTrashOwn, .entryTrashAny,
     .entryRestoreOwn, .entryRestoreAny]
  | .author => authorBase ++ [.entryEditOwnReview, .entryWithdrawOwn, .entryTrashOwn, .entryRestoreOwn]
  | .contributor => authorBase
  | .viewer => [.sessionsOwn]

def granted (r : Role) (p : Permission) : Bool := (matrix r).contains p

/-- `can(actor, permission, resource)`: `none` is a visitor without a session; `owns` = the resource is theirs. -/
def can : Option Role → Permission → Bool → Bool
  | none, _, _ => false
  | some r, p, owns => granted r p && (!ownershipScoped p || owns)

/-- The same check on raw strings, as stored in D1 and sent by routes: anything unknown is refused. -/
def canRaw (role perm : String) (owns : Bool) : Bool :=
  match parseRole role, parsePermission perm with
  | some r, some p => can (some r) p owns
  | _, _ => false

theorem anonymous_has_no_permission (p : Permission) (owns : Bool) : can none p owns = false := rfl

theorem unknown_role_denied (role perm : String) (owns : Bool) (h : parseRole role = none) :
    canRaw role perm owns = false := by
  unfold canRaw
  split <;> simp_all

theorem unknown_permission_denied (role perm : String) (owns : Bool) (h : parsePermission perm = none) :
    canRaw role perm owns = false := by
  unfold canRaw
  split <;> simp_all

theorem super_admin_has_every_permission : ∀ p : Permission, granted .superAdmin p = true := by
  intro p
  cases p <;> decide

theorem ownership_required : ∀ (r : Role) (p : Permission),
    ownershipScoped p = true → can (some r) p false = false := by
  intro r p
  cases r <;> cases p <;> decide

/-- Admin actions that must stay with `super_admin`, and the permission each route checks. -/
inductive CriticalAction where
  | inviteUser | resendInvite | changeRole | blockUser | anonymizeUser | revokeUserSessions
  | readAudit | purgeEntry | changeEntryAuthor
  deriving DecidableEq, Repr

def CriticalAction.all : List CriticalAction :=
  [.inviteUser, .resendInvite, .changeRole, .blockUser, .anonymizeUser, .revokeUserSessions,
   .readAudit, .purgeEntry, .changeEntryAuthor]

def CriticalAction.name : CriticalAction → String
  | .inviteUser => "invite_user"
  | .resendInvite => "resend_invite"
  | .changeRole => "change_role"
  | .blockUser => "block_user"
  | .anonymizeUser => "anonymize_user"
  | .revokeUserSessions => "revoke_user_sessions"
  | .readAudit => "read_audit"
  | .purgeEntry => "purge_entry"
  | .changeEntryAuthor => "change_entry_author"

def CriticalAction.permission : CriticalAction → Permission
  | .inviteUser | .resendInvite | .changeRole | .blockUser | .anonymizeUser | .revokeUserSessions =>
    .usersManage
  | .readAudit => .auditRead
  | .purgeEntry => .entryPurge
  | .changeEntryAuthor => .entryAuthorChange

theorem critical_actions_only_super_admin : ∀ (a : CriticalAction) (r : Role) (owns : Bool),
    can (some r) a.permission owns = true → r = .superAdmin := by
  intro a r owns
  cases a <;> cases r <;> cases owns <;> decide

theorem super_admin_can_every_critical_action : ∀ (a : CriticalAction) (owns : Bool),
    can (some .superAdmin) a.permission owns = true := by
  intro a owns
  cases a <;> cases owns <;> decide

/-! ## 2. The last active super_admin -/

inductive UserStatus where
  | active | blocked | anonymized
  deriving DecidableEq, Repr

def UserStatus.all : List UserStatus := [.active, .blocked, .anonymized]

def UserStatus.name : UserStatus → String
  | .active => "active"
  | .blocked => "blocked"
  | .anonymized => "anonymized"

structure User where
  role : Role
  status : UserStatus
  deriving DecidableEq, Repr

inductive SetStatus where
  | active | blocked
  deriving DecidableEq, Repr

/-- `setUserRole`, `setUserStatus`, `anonymizeUser` from `src/db/users.ts`. -/
inductive Mutation where
  | setRole (r : Role)
  | setStatus (s : SetStatus)
  | anonymize
  deriving DecidableEq, Repr

def Mutation.all : List Mutation :=
  Role.all.map Mutation.setRole ++ [.setStatus .active, .setStatus .blocked, .anonymize]

def Mutation.name : Mutation → String
  | .setRole r => "setRole:" ++ r.name
  | .setStatus .active => "setStatus:active"
  | .setStatus .blocked => "setStatus:blocked"
  | .anonymize => "anonymize"

def applyMutation : Mutation → User → User
  | .setRole r, u => { u with role := r }
  | .setStatus .active, u => { u with status := .active }
  | .setStatus .blocked, u => { u with status := .blocked }
  | .anonymize, u => { u with status := .anonymized }

def isOwner (u : User) : Bool := u.role == .superAdmin && u.status == .active

/-- `allowLastOwner`: promoting to super_admin and re-activating can never remove an owner. -/
def allowLastOwner : Mutation → Bool
  | .setRole r => r == .superAdmin
  | .setStatus s => s == .active
  | .anonymize => false

/--
`KEEPS_AN_OWNER`: the UPDATE is refused when the target is an active super_admin and
`COUNT(active super_admin) ≤ 1`, i.e. when no *other* active super_admin exists (`anotherOwner = false`).
-/
def accepted (m : Mutation) (anotherOwner : Bool) (u : User) : Bool :=
  allowLastOwner m || !(isOwner u && !anotherOwner)

/-- At least one active super_admin: another one, or the target itself. -/
def hasOwner (anotherOwner : Bool) (u : User) : Bool := anotherOwner || isOwner u

theorem last_super_admin_kept : ∀ (m : Mutation) (u : User) (anotherOwner : Bool),
    hasOwner anotherOwner u = true → accepted m anotherOwner u = true →
    hasOwner anotherOwner (applyMutation m u) = true := by
  intro m u anotherOwner
  cases u with
  | mk role status =>
    cases m with
    | setRole r => cases r <;> cases role <;> cases status <;> cases anotherOwner <;> decide
    | setStatus s => cases s <;> cases role <;> cases status <;> cases anotherOwner <;> decide
    | anonymize => cases role <;> cases status <;> cases anotherOwner <;> decide

theorem last_super_admin_cannot_be_demoted : ∀ r : Role,
    r ≠ .superAdmin → accepted (.setRole r) false ⟨.superAdmin, .active⟩ = false := by
  intro r
  cases r <;> decide

/-! ## 3. CMS public visibility -/

inductive EntryStatus where
  | draft | inReview | published | archived
  deriving DecidableEq, Repr

def EntryStatus.all : List EntryStatus := [.draft, .inReview, .published, .archived]

def EntryStatus.name : EntryStatus → String
  | .draft => "draft"
  | .inReview => "in_review"
  | .published => "published"
  | .archived => "archived"

/-- `PUBLIC_WHERE`: `status = 'published' AND deleted_at IS NULL`. -/
def publicVisible : EntryStatus → Bool → Bool
  | .published, false => true
  | _, _ => false

/-- Every public surface uses the same rule. -/
inductive PublicSurface where
  | apiList | apiEntry | search | ssrEntry | sitemap
  deriving DecidableEq, Repr

def surfaceShows (_ : PublicSurface) (s : EntryStatus) (inTrash : Bool) : Bool := publicVisible s inTrash

theorem public_iff_published_and_not_trashed : ∀ (s : EntryStatus) (inTrash : Bool),
    publicVisible s inTrash = true ↔ (s = .published ∧ inTrash = false) := by
  intro s inTrash
  cases s <;> cases inTrash <;> decide

theorem unpublished_never_public : ∀ (surface : PublicSurface) (inTrash : Bool),
    surfaceShows surface .draft inTrash = false ∧ surfaceShows surface .inReview inTrash = false ∧
    surfaceShows surface .archived inTrash = false := by
  intro surface inTrash
  cases surface <;> cases inTrash <;> decide

theorem trashed_never_public : ∀ (surface : PublicSurface) (s : EntryStatus),
    surfaceShows surface s true = false := by
  intro surface s
  cases surface <;> cases s <;> decide

/-! ## 4. Service worker and HTTP caching -/

/-- One representative request path per API area. -/
inductive ApiRoute where
  | admin | auth | users | resendInvite | sessions | audit | health | siteMeta | entries | entry
  deriving DecidableEq, Repr

def ApiRoute.all : List ApiRoute :=
  [.admin, .auth, .users, .resendInvite, .sessions, .audit, .health, .siteMeta, .entries, .entry]

def ApiRoute.path : ApiRoute → String
  | .admin => "/api/admin/entries"
  | .auth => "/api/auth/me"
  | .users => "/api/users"
  | .resendInvite => "/api/users/1/resend-invite"
  | .sessions => "/api/sessions"
  | .audit => "/api/audit"
  | .health => "/api/health"
  | .siteMeta => "/api/meta"
  | .entries => "/api/entries"
  | .entry => "/api/entries/runbook-disk-full"

/-- `PRIVATE_PREFIXES` plus `/api/health`. -/
def sensitive : ApiRoute → Bool
  | .siteMeta | .entries | .entry => false
  | _ => true

inductive CacheControl where
  | publicShort | noStore | privateNoStore | absent
  deriving DecidableEq, Repr

def CacheControl.all : List CacheControl := [.publicShort, .noStore, .privateNoStore, .absent]

def CacheControl.header : CacheControl → String
  | .publicShort => "public, max-age=60, stale-while-revalidate=600"
  | .noStore => "no-store"
  | .privateNoStore => "private, no-store"
  | .absent => ""

/-- What the Worker sends: `PRIVATE_NO_STORE`, `NO_STORE` for health, `PUBLIC_CACHE` for the public read API. -/
def serverCacheControl : ApiRoute → CacheControl
  | .health => .noStore
  | .siteMeta | .entries | .entry => .publicShort
  | _ => .privateNoStore

inductive SwClass where
  | api | bypass
  deriving DecidableEq, Repr

def SwClass.name : SwClass → String
  | .api => "api"
  | .bypass => "bypass"

/-- `classifyRequest` for a same-origin GET: only the public read API is ever handled by the SW cache. -/
def swClass : ApiRoute → SwClass
  | .siteMeta | .entries | .entry => .api
  | _ => .bypass

/-- `isCacheableResponse` for an API answer (status 200): needs `public`, refuses `private` / `no-store`. -/
def responseCacheable : CacheControl → Bool
  | .publicShort => true
  | _ => false

def swStores (r : ApiRoute) (cc : CacheControl) : Bool := swClass r == .api && responseCacheable cc

theorem sensitive_routes_never_cached : ∀ (r : ApiRoute) (cc : CacheControl),
    sensitive r = true → swStores r cc = false := by
  intro r cc
  cases r <;> cases cc <;> decide

theorem sensitive_routes_no_store : ∀ r : ApiRoute,
    sensitive r = true → (serverCacheControl r = .noStore ∨ serverCacheControl r = .privateNoStore) := by
  intro r
  cases r <;> decide

theorem no_store_never_cached : ∀ r : ApiRoute,
    swStores r .noStore = false ∧ swStores r .privateNoStore = false ∧ swStores r .absent = false := by
  intro r
  cases r <;> decide

/-! ## 5. The append-only audit log -/

structure AuditRow where
  id : Nat
  action : String
  deriving DecidableEq, Repr

/-- What SQLite lets through, given the triggers `audit_logs_no_update`, `_no_delete`, `_no_replace`. -/
inductive AuditOp where
  | insert (row : AuditRow)
  | update (id : Nat)
  | delete (id : Nat)

def step : AuditOp → List AuditRow → Option (List AuditRow)
  | .insert row, log => if log.any (fun r => r.id == row.id) then none else some (log ++ [row])
  | .update _, _ => none
  | .delete _, _ => none

theorem audit_update_rejected (id : Nat) (log : List AuditRow) : step (.update id) log = none := rfl

theorem audit_delete_rejected (id : Nat) (log : List AuditRow) : step (.delete id) log = none := rfl

theorem audit_replace_rejected (row : AuditRow) (log : List AuditRow)
    (h : log.any (fun r => r.id == row.id) = true) : step (.insert row) log = none := by
  simp [step, h]

theorem audit_append_only : ∀ (op : AuditOp) (log log' : List AuditRow),
    step op log = some log' → ∀ r, r ∈ log → r ∈ log' := by
  intro op log log' h r hr
  cases op with
  | insert row =>
    simp only [step] at h
    split at h
    · contradiction
    · cases h
      simp [hr]
  | update _ => simp [step] at h
  | delete _ => simp [step] at h

/-! ## 6. Mailtrap, invite quotas and the invite link -/

def domain : String := "opornyk.fyi"
def siteOrigin : String := "https://opornyk.fyi"
def adminUrl : String := "https://opornyk.fyi/admin"

def globalEndpoint : String := "https://send.api.mailtrap.io/api/send"
def euEndpoint : String := "https://send.api.eu.mailtrap.io/api/send"

/-- `mailtrapEndpoint` after trim + lowercase: an allow-list, never a URL built from input. -/
def mailtrapEndpoint (region : String) : Option String :=
  if region = "" ∨ region = "global" then some globalEndpoint
  else if region = "eu" then some euEndpoint
  else none

theorem mailtrap_endpoint_allow_list (region e : String) (h : mailtrapEndpoint region = some e) :
    e = globalEndpoint ∨ e = euEndpoint := by
  unfold mailtrapEndpoint at h
  split at h
  · cases h
    exact Or.inl rfl
  · split at h
    · cases h
      exact Or.inr rfl
    · cases h

def perUserCooldownSeconds : Nat := 300
def perHour : Nat := 20
def perDay : Nat := 100
def providerHourlyLimit : Nat := 150
def providerDailyLimit : Nat := 150
def providerMonthlyLimit : Nat := 4000

theorem hourly_below_provider : perHour < providerHourlyLimit := by decide
theorem daily_below_provider : perDay < providerDailyLimit := by decide
theorem month_of_31_days_fits : perDay * 31 ≤ providerMonthlyLimit := by decide
theorem hour_within_day : perHour ≤ perDay := by decide

/-- The only link in the invite mail. -/
structure InviteButton where
  href : String
  trackingPixel : Bool
  redirect : Bool
  deriving Repr

def inviteButton : InviteButton := { href := adminUrl, trackingPixel := false, redirect := false }

theorem admin_url_is_canonical : adminUrl = "https://opornyk.fyi/admin" := rfl

theorem invite_goes_straight_to_admin :
    inviteButton.href = adminUrl ∧ inviteButton.trackingPixel = false ∧ inviteButton.redirect = false :=
  ⟨rfl, rfl, rfl⟩

end OpornykSpec
