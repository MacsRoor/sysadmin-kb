# ADR 002: Lean 4 formal model with a conformance bridge to the TypeScript code

- Status: Accepted (added on top of v1.2.1; CI-enforced)

## Context

The security rules that matter most are decision tables:

- RBAC (5 roles × 22 permissions, ownership);
- "never leave the site without an active `super_admin`";
- "only `published` and not trashed is public";
- "private routes are `no-store` and never cached by the service worker";
- "`audit_logs` is append-only";
- mail quotas below the provider limit.

Unit tests cover examples. A proof covers every case, but a proof about a separate model is worthless if the model
drifts from the code. Adding Mathlib would bring a multi-gigabyte dependency and slow CI, for theorems that need
only finite case analysis.

## Decision

- Model the rules in **pure Lean 4** (`formal/OpornykSpec.lean`, toolchain pinned in `formal/lean-toolchain`), with
  no Mathlib and no external packages. Proofs use only `rfl`, `decide`, `cases`, `split` and `simp`. `sorry`,
  `admit`, custom `axiom` and `native_decide` are forbidden, and the CI axiom audit
  (`leanprover/lean-action`, `axiom-audit-root: OpornykSpec`) enforces that.
- `lake exe export-spec` (`formal/Export.lean`) prints every decision table as deterministic JSON. The committed
  copy is `formal/spec-matrix.json`, with 154 RBAC cells, 240 last-owner cells, 40 cache-policy cells, 8 visibility
  cells, 9 critical actions, the audit operations and the mail limits.
- Two checks close the loop:
  1. CI job *Lean 4 proofs and spec matrix*: the Lean output must equal `spec-matrix.json` byte for byte.
  2. `tests/formal-conformance.test.ts` on every `npm test` (no Lean needed): every row of `spec-matrix.json` is
     compared with the real code and data layer:
     - `can()` and `canOnEntry()`;
     - `classifyRequest()`, `isCacheableResponse()` and the actual `Cache-Control` headers;
     - the SQL guard of the last owner and the `audit_logs` triggers in a real local D1;
     - `mailtrapEndpoint()` and the throttle constants.

## Consequences / Trade-offs

- A rule change needs three edits in lockstep: code, model and the regenerated matrix. Otherwise one of the two
  checks fails. That is the point, but it costs time on every policy change.
- The proofs are only as strong as the abstraction. For example, the last-owner model reduces the SQL
  `COUNT(*) ≤ 1` to the boolean "another active owner exists". `formal/README.md` documents such abstractions, and
  the conformance test checks them against real D1.
- No Mathlib keeps a clean build fast and cacheable, but it limits the model to finite, decidable properties. That
  is enough for the current access-control tables.
- Lean is isolated in `formal/` (its own Lake package, `.lake/` ignored) and never enters the Worker build.
