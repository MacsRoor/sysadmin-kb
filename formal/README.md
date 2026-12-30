# Формальна модель Опорника (Lean 4)

`OpornykSpec.lean` — модель ключових правил безпеки, доведена механічно в **чистому Lean 4**
(`leanprover/lean4:v4.36.0`, без Mathlib і зовнішніх пакетів). Доведення використовують лише
`rfl`, `decide`, `cases`, `split` і `simp`: жодних `sorry`, `admit`, власних `axiom` чи `native_decide`.
У CI це перевіряє axiom-audit (`leanprover/lean-action`), а `tests/formal-conformance.test.ts` додатково
сканує вихідний код.

Тека не впливає на збірку Worker: її не читають ні `tsc`, ні vitest, ні wrangler. `.lake/` в `.gitignore`.

## Що доведено

| Правило | Код | Теореми |
|---|---|---|
| RBAC: 5 ролей × 22 права, deny by default | `src/rbac.ts` | `anonymous_has_no_permission`, `unknown_role_denied`, `unknown_permission_denied`, `ownership_required`, `super_admin_has_every_permission` |
| Критичні дії (запрошення, `resend-invite`, ролі, блокування, анонімізація, сесії інших, аудит, purge, зміна автора) — лише `super_admin` | `src/rbac.ts`, `src/routes/users.ts`, `src/routes/sessions.ts` | `critical_actions_only_super_admin`, `super_admin_can_every_critical_action` |
| Жодна прийнята мутація не лишає сайт без активного `super_admin` | `src/db/users.ts` (`KEEPS_AN_OWNER`) | `last_super_admin_kept`, `last_super_admin_cannot_be_demoted` |
| Публічно видно лише `published` поза кошиком (API, пошук, SSR, sitemap) | `src/db/entries.ts` (`PUBLIC_WHERE`) | `public_iff_published_and_not_trashed`, `unpublished_never_public`, `trashed_never_public` |
| Приватні маршрути й `/api/health`: `no-store`, Service Worker їх не кешує | `public/js/sw-policy.js`, `src/http.ts`, `src/index.ts` | `sensitive_routes_never_cached`, `sensitive_routes_no_store`, `no_store_never_cached` |
| `audit_logs` лише доповнюється: `update` / `delete` / повторний `id` відхилено, старі записи зберігаються | тригери в `migrations/` | `audit_update_rejected`, `audit_delete_rejected`, `audit_replace_rejected`, `audit_append_only` |
| Mailtrap: allow-list регіонів (`global` / `eu`, інше → `none`), ліміти в межах Mailtrap Free | `src/mail/mailtrap.ts`, `src/mail/throttle.ts` | `mailtrap_endpoint_allow_list`, `hourly_below_provider`, `daily_below_provider`, `month_of_31_days_fits`, `hour_within_day` |
| Кнопка листа веде прямо на `https://opornyk.fyi/admin` (без пікселя й редіректу) | `src/mail/invite.ts`, `src/site.ts` | `admin_url_is_canonical`, `invite_goes_straight_to_admin` |

Модель останнього `super_admin` абстрагує лічильник до «чи є ще один активний `super_admin`»: SQL-guard
порівнює `COUNT(*) ≤ 1` з урахуванням самої цілі, тож ця булева величина визначає рішення повністю.

## Міст до реального коду

`lake exe export-spec` (`Export.lean`) друкує таблиці рішень моделі детермінованим JSON (LF, фіксований
порядок ключів). Еталон збережено в `spec-matrix.json`:

- CI (`formal`) падає, якщо вивід Lean хоч на байт відрізняється від `spec-matrix.json`;
- `npm test` (`tests/formal-conformance.test.ts`, Lean не потрібен) звіряє кожен рядок `spec-matrix.json` із
  реальними `can()` / `canOnEntry()`, `classifyRequest()` / `isCacheableResponse()`, заголовками `Cache-Control`,
  SQL-guard останнього власника і тригерами `audit_logs` у локальній D1, `mailtrapEndpoint()` і лімітами.

Змінили правило в коді — оновіть модель, перегенеруйте `spec-matrix.json`, і обидві перевірки знову зелені.

## Локальний запуск

```bash
cd formal
lake build                                            # перевіряє всі доведення
lake exe export-spec > spec-matrix.json               # оновити еталон після зміни моделі
diff -u --strip-trailing-cr spec-matrix.json <(lake exe export-spec)
```

Потрібен [elan](https://github.com/leanprover/elan): він сам поставить версію з `lean-toolchain`.
