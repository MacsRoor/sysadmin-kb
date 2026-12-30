import OpornykSpec

/-!
`lake exe export-spec` prints the decision tables of `OpornykSpec` as deterministic JSON
(fixed key order, LF line endings, one table row per line). CI compares the output with `spec-matrix.json`,
and `tests/formal-conformance.test.ts` compares `spec-matrix.json` with the real code.
All strings below are plain ASCII without quotes or backslashes, so no JSON escaping is needed.
-/

open OpornykSpec

def jstr (s : String) : String := "\"" ++ s ++ "\""

def jbool : Bool → String
  | true => "true"
  | false => "false"

def jopt : Option String → String
  | some s => jstr s
  | none => "null"

def jobj (fields : List (String × String)) : String :=
  "{" ++ ", ".intercalate (fields.map fun (k, v) => jstr k ++ ": " ++ v) ++ "}"

def jinline (items : List String) : String := "[" ++ ", ".intercalate items ++ "]"

/-- A top-level array: one row per line. -/
def jrows (rows : List String) : String :=
  "[\n" ++ ",\n".intercalate (rows.map fun r => "    " ++ r) ++ "\n  ]"

/-- Visitors without a session, the 5 roles, and an unknown role string. -/
def rbacSubjects : List (String × (Permission → Bool → Bool)) :=
  [("anonymous", fun p owns => can none p owns)] ++
  Role.all.map (fun r => (r.name, fun p owns => canRaw r.name p.name owns)) ++
  [("root", fun p owns => canRaw "root" p.name owns)]

def rbacRows : List String :=
  rbacSubjects.flatMap fun (subject, check) => Permission.all.map fun p =>
    jobj [("role", jstr subject), ("permission", jstr p.name),
          ("owner", jbool (check p true)), ("other", jbool (check p false))]

def criticalRows : List String :=
  CriticalAction.all.map fun a =>
    jobj [("action", jstr a.name), ("permission", jstr a.permission.name),
          ("roles", jinline ((Role.all.filter fun r => can (some r) a.permission true).map (jstr ·.name)))]

def lastOwnerRows : List String :=
  Mutation.all.flatMap fun m => Role.all.flatMap fun role => UserStatus.all.flatMap fun status =>
    [false, true].map fun another =>
      jobj [("mutation", jstr m.name), ("role", jstr role.name), ("status", jstr status.name),
            ("anotherOwner", jbool another), ("accepted", jbool (accepted m another ⟨role, status⟩))]

def cmsRows : List String :=
  EntryStatus.all.flatMap fun s => [false, true].map fun inTrash =>
    jobj [("status", jstr s.name), ("inTrash", jbool inTrash), ("visible", jbool (publicVisible s inTrash))]

def swRows : List String :=
  ApiRoute.all.flatMap fun r => CacheControl.all.map fun cc =>
    jobj [("route", jstr r.path), ("sensitive", jbool (sensitive r)),
          ("serverCacheControl", jstr (serverCacheControl r).header), ("swClass", jstr (swClass r).name),
          ("cacheControl", jstr cc.header), ("cacheable", jbool (swStores r cc))]

def auditSample : List AuditRow := [⟨1, "user.invite"⟩]

def auditRows : List String :=
  [("insert_new_id", AuditOp.insert ⟨2, "user.role_change"⟩),
   ("insert_existing_id", AuditOp.insert ⟨1, "user.role_change"⟩),
   ("update", AuditOp.update 1),
   ("delete", AuditOp.delete 1)].map fun (name, op) =>
    jobj [("op", jstr name), ("allowed", jbool (step op auditSample).isSome)]

def regionSamples : List String :=
  ["", "global", "eu", "us", "eu-west", "attacker.example", "send.api.mailtrap.io"]

def mailtrapJson : String :=
  jobj [("regions", jinline (regionSamples.map fun region =>
          jobj [("region", jstr region), ("endpoint", jopt (mailtrapEndpoint region))])),
        ("perUserCooldownSeconds", toString perUserCooldownSeconds),
        ("perHour", toString perHour),
        ("perDay", toString perDay),
        ("providerHourlyLimit", toString providerHourlyLimit),
        ("providerDailyLimit", toString providerDailyLimit),
        ("providerMonthlyLimit", toString providerMonthlyLimit)]

def inviteJson : String :=
  jobj [("href", jstr inviteButton.href), ("trackingPixel", jbool inviteButton.trackingPixel),
        ("redirect", jbool inviteButton.redirect)]

def topLevel (key value : String) : String := "  " ++ jstr key ++ ": " ++ value

def spec : String :=
  "{\n" ++ ",\n".intercalate
    [topLevel "domain" (jstr domain),
     topLevel "siteOrigin" (jstr siteOrigin),
     topLevel "adminUrl" (jstr adminUrl),
     topLevel "roles" (jinline (Role.all.map (jstr ·.name))),
     topLevel "permissions" (jinline (Permission.all.map (jstr ·.name))),
     topLevel "rbac" (jrows rbacRows),
     topLevel "criticalActions" (jrows criticalRows),
     topLevel "lastSuperAdmin" (jrows lastOwnerRows),
     topLevel "cmsPublicVisibility" (jrows cmsRows),
     topLevel "swCachePolicy" (jrows swRows),
     topLevel "auditLog" (jrows auditRows),
     topLevel "mailtrap" mailtrapJson,
     topLevel "invite" inviteJson] ++ "\n}\n"

def main : IO Unit := IO.print spec
