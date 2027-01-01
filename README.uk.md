# Опорник — база знань сисадміна

[English](README.md) | **Українська**

Динамічна база знань для системних адміністраторів: шпаргалки, перевірені конфіги та інтерактивні
runbook'и для інцидентів. Працює повністю на **Cloudflare Workers Free** + **D1**.

**v1.2.5** · прод: https://opornyk.fyi · [![CI](https://github.com/MacsRoor/sysadmin-kb/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/MacsRoor/sysadmin-kb/actions/workflows/ci.yml)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Ліцензії:** код — [MIT](LICENSE) · тексти бази знань — CC BY-SA 4.0 · сторонні компоненти —
[`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md) · на сайті: https://opornyk.fyi/licenses ·
знімок стану проєкту для повернення до коду: [`docs/HANDOFF.md`](docs/HANDOFF.md)

**Документація DevSecOps:** [модель загроз (STRIDE + OWASP API Top 10)](docs/THREAT-MODEL.md) ·
[політика безпеки](SECURITY.md) · архітектурні рішення: [ADR 001 — $0 OPEX на Cloudflare](docs/adr/001-zero-opex-cloudflare-edge.md),
[ADR 002 — Lean 4 і conformance](docs/adr/002-lean4-formal-conformance.md),
[ADR 003 — IAM, break-glass і незмінний аудит](docs/adr/003-iam-break-glass-and-append-only-audit.md),
[ADR 004 — нативні ES-модулі й cache-first SW](docs/adr/004-native-esm-and-cache-first-sw.md) ·
[скріншоти](docs/screenshots/)

## Можливості

- Розділи: Linux & Systemd, Мережі/DNS/nftables, Docker, Безпека/SSH, Troubleshooting & Runbooks.
- Миттєвий повнотекстовий пошук (SQLite FTS5, кирилиця + латиниця) — один, у шапці (`Ctrl+K`).
- Бібліотека одразу відкривається щільним списком записів (як GitHub Issues / Linear) з перемиканням на сітку;
  фільтри за розділом, типом, критичністю, тегами і сортування — в одному рядку.
- Мультивибір тегів (логіка AND, до 5 тегів): поповер «Теги» з пошуком, лічильниками й навігацією з клавіатури,
  вибрані теги — чипами `#docker ×`; клік по `#тегу` в рядку додає/знімає його у фільтрі. API: `?tag=docker,nginx`.
- Усі фільтри (розділ, тип, критичність, теги, сортування) — кастомні поповери в єдиному дизайні (світла й темна теми):
  активний фільтр підсвічено, у критичності кольорові крапки; відкритий лише один поповер, `Ctrl+K` / `Esc` закривають,
  клавіатура `↑ ↓ Enter Space Esc Tab` і ARIA (`listbox` / `option`), меню не виходять за межі екрана на телефонах.
- «Довідники» (`/guides`): коротка практична інструкція для читачів, авторів і редакторів (з таблицею прав ролей) та суперадміна.
- Палітра `Ctrl+K` / `/`, навігація з клавіатури (`g h`, `g r`, `g t`, `j`/`k`, `c`, `?`).
- Стриманий інженерний інтерфейс: світла тема за замовчуванням, темна — за системою або перемикачем;
  sans для інтерфейсу, моноширинний лише для коду, тегів і дат; критичність — кольорова крапка + текст.
- Підсвітка коду, копіювання в один клік, перенос довгих рядків.
- Інтерактивні runbook'и: галочки з часом, прогрес, таймер інциденту, нотатка інженера й експорт звіту інциденту
  в Markdown одним кліком (кроки `[x]`/`[ ]`, час локальний + UTC, параметри, посилання).
- Змінні підстановки в командах: `{{domain}}` / `{{domain|example.com}}` у коді статей і кроків → панель полів над
  записом; команди оновлюються на льоту й копіюються з підставленими значеннями (лише `textContent`, без XSS).
- Клієнтські міні-інструменти (0 навантаження на Worker): `chmod`, CIDR/підмережі, конструктор `cron`, а також:
  - генератор **systemd-юніта** (User/Group, ExecStart, Restart, EnvironmentFile, hardening, команди встановлення);
  - генератор **nginx reverse proxy** (HTTPS/HSTS, WebSocket, ліміт тіла, таймаути, proxy-заголовки, `nginx -t`);
  - конструктор команд **tar / rsync / find** (шаблони, прапорці з поясненнями, коректне екранування для shell);
  - **декодер TLS-сертифіката (PEM)** на чистому JS: Subject/Issuer, SAN, терміни й статус, SHA-256, ланцюжки.
  Поля генераторів перевіряються за allow-list — перенос рядка чи `;` не додадуть директиву.
- **Офлайн-режим (PWA):** сайт встановлюється як застосунок; інтерфейс, усі інструменти й раніше відкриті
  публічні записи працюють без мережі. Service Worker кешує лише публічні GET з `Cache-Control: public`
  (ніколи — адмінку, авторизацію, `Authorization`/`X-KB-Fresh`, `private`/`no-store`) і очищає копію
  записів після змін в адмінці та виходу з неї.
- CMS з ролями (RBAC, deny by default): `super_admin`, `editor`, `author`, `contributor`, `viewer`; життєвий цикл
  записів чернетка → на рев’ю → опубліковано → архів, кошик із відновленням; редактор із превʼю й автодоповненням
  тегів. Публічно видно лише опубліковане (API, пошук, SEO-сторінки, sitemap, лічильники). Вхід через
  **Google OAuth2** (OIDC: state + nonce, лише за запрошенням); для гостей усі адмін-елементи приховані.
  Окремо є необовʼязковий аварійний вхід власника (див. «Аварійний вхід» нижче).
- IAM: запрошення, зміна ролі, блокування й анонімізація користувачів (будь-яка зміна завершує їхні сесії; останнього
  `super_admin` змінити не можна), «Мої сесії» з завершенням інших пристроїв, незмінний аудит-лог дій CMS.
- **Чисті URL і SEO:** `/entry/:slug`, `/tools/:tool`, `/privacy`, `/terms`, `/licenses`, `/admin` (History API, без
  перезавантаження; старі посилання `/#/…` автоматично ведуть на нові). Сторінка запису віддається Worker'ом
  з власними `<title>`, description, canonical, Open Graph і JSON-LD (`TechArticle` / `HowTo`); неіснуючий
  запис — справжній `404` з `noindex`. `/sitemap.xml`, `/robots.txt`, `/api/health` для uptime-моніторингу.

## Стек

| Шар | Технологія |
|---|---|
| Бекенд | Cloudflare Workers, TypeScript, [Hono](https://hono.dev), zod |
| База даних | Cloudflare D1 (SQLite) + FTS5 |
| Фронтенд | Статичні HTML/CSS/ES-модулі без збірки, Workers Static Assets |
| Авторизація | Google OIDC (PKCE + state + nonce) або аварійний вхід → серверні сесії в D1 (`__Host-` cookie, у БД лише SHA-256 токена; 24 год простою / 7 днів, ротація) + RBAC-матриця (`src/rbac.ts`) |
| Тести | Vitest + `getPlatformProxy` (справжня локальна D1) |

Ліміти Free: статика й інші сторінки не витрачають квоту Worker'а — він запускається лише для
`/api/*`, `/entry/*`, `/sitemap.xml`, `/robots.txt` (`run_worker_first`); пагінація `LIMIT n+1` без `COUNT(*)`;
FTS замість `LIKE '%…%'`; edge-кеш публічних GET, сторінок записів (10 хв), sitemap (1 год) і robots (1 доба) —
скидається після змін в адмінці; rate limit 120 запитів/хв (публічне) і 60 запитів/хв (адмінка, IAM, сесії, аудит) з однієї IP;
`/api/health` не читає D1.

## Структура

```
docs/                         модель загроз, ADR, HANDOFF.md, скріншоти (англійською)
LICENSE                       MIT (код); THIRD-PARTY-LICENSES.md — сторонні компоненти, CC BY-SA 4.0 для текстів
formal/                       Lean 4-модель правил безпеки з доведеннями й еталонною матрицею (див. «Формальна верифікація»)
migrations/0001_initial.sql   схема D1: sections, entries, tags, entry_tags, runbook_steps, entries_fts
migrations/0002_rbac.sql      users, sessions, audit_logs (append-only тригери); статус, автор, кошик і published_at записів
migrations/0003_break_glass.sql  тип сесії (standard / break_glass) і лічильник спроб аварійного входу (auth_throttle)
seed/content/*.md             стартовий контент (Markdown + frontmatter)
seed/build.mjs                генератор seed.sql (ідемпотентний; оновлює текст лише невідредагованих в адмінці записів)
seed.sql                      згенерований сід (не редагувати вручну)
src/
  index.ts                    Hono-застосунок, маршрути, заголовки безпеки (API і сторінки Worker'а), /api/health
  site.ts                     VERSION (= package.json), канонічний origin, шляхи Worker'а (= run_worker_first)
  rbac.ts                     єдина RBAC-матриця (5 ролей × дозволи), переходи статусів, can / assertCan, дії над записом
  routes/public.ts            GET /api/meta, /api/entries, /api/entries/:slug (+ edge-кеш; лише published і не в кошику)
  routes/admin.ts             CMS /api/admin/entries: список зі статусами, створення, редагування, transition, кошик,
                              restore, purge, зміна автора (BOLA → 404, BFLA → 403, стан → 409; скидання edge-кешу)
  mail/mailtrap.ts            листи через Mailtrap Email Sending API (fetch, регіон global / eu з allow-list, таймаут 8 с, fail-safe: sent / disabled / failed + код)
  mail/invite.ts              текст і HTML листа-запрошення (усі змінні екрановані, без токенів; адреса чистим текстом без трекінгу)
  mail/throttle.ts            ліміти листів: 1 / 5 хв на людину, 20 / год і 100 / добу на сайт (D1, атомарно; Mailtrap Free — 150 / добу)
  routes/users.ts             /api/users: запрошення, роль, блокування, анонімізація, завершення сесій (users.manage)
  routes/sessions.ts          /api/sessions (мої сесії) і /api/audit (журнал з фільтрами й курсором)
  routes/auth.ts              /api/auth/google, /callback (OIDC state + nonce, bootstrap / invite-only), /me, /status, /logout
  routes/recovery.ts          POST /api/auth/recovery: аварійний вхід (404 без секрету, 5 спроб / 15 хв, сесія на 30 хв)
  auth/break-glass.ts         хеш токена, HMAC-кошики IP (IPv6 — за /64), атомарний лічильник спроб, ліміт аудиту невдач
  auth/compare.ts             порівняння за сталий час (OAuth state, хеш аварійного токена)
  routes/json-body.ts         розбір JSON-тіла (415 / 413 / 400) і перевірка id
  routes/pages.ts             GET /entry/:slug: index.html + SEO-теги (екрановані), 404 з noindex
  routes/seo.ts               GET /robots.txt, /sitemap.xml
  edge-cache.ts               edge-кеш: ключі API й сторінок (з версією релізу), скидання після змін, X-KB-Fresh
  auth/google.ts              OAuth-URL, PKCE, обмін коду, перевірка id_token (iss, aud, exp, nonce, email_verified)
  auth/session.ts             `__Host-` cookie сесії, allowlist bootstrap, читання сесії з D1
  middleware/auth.ts          requireActor (сесія + CSRF-перевірка Origin), requirePermission, rate limit
  db/entries.ts, db/search.ts публічний репозиторій D1 (фільтр PUBLIC_WHERE) і безпечний FTS5-запит
  db/cms-entries.ts           CMS-репозиторій: статуси, кошик, умовні (TOCTOU-безпечні) оновлення разом з аудитом
  db/users.ts, db/sessions.ts користувачі (захист останнього super_admin у самому UPDATE) і серверні сесії (SHA-256)
  db/audit.ts                 append-only аудит-лог (без PII), запис у тому ж batch, що й дія
  schemas.ts                  суворі zod-схеми запитів (невідомі поля → 400)
public/
  index.html, css/app.css     оболонка і стилі (світла тема + темна за системою/перемикачем)
  js/main.js                  навігація (History API, перехоплення посилань), сайдбар, гарячі клавіші, копіювання; статично лише головна, решта сторінок через import()
  js/router.js                чисті маршрути, список інструментів, редірект старих `#/…`, правила перехоплення кліків (без DOM)
  js/auth-state.js            стан авторизації: роль і дозволи (показ/приховування адмін-елементів)
  js/editor-rules.js          правила редактора: slug (автозаповнення), кроки runbook без назви, валідація перед збереженням
  js/views/*.js               сторінки: home, entry, runbook, tools, admin, legal
  js/views/admin*.js          адмінка: оболонка з вкладками за дозволами (admin.js), записи зі статусами (admin-entries),
                              редактор + кнопки переходів (admin-editor), користувачі, аудит, мої сесії, admin-ui
  js/tag-suggest.js           автодоповнення тегів у редакторі (з /api/meta, без бібліотек, клавіатура)
  js/views/guides.js          «Довідники» (/guides): користувачам, авторам і редакторам, суперадміну; таблиця прав = RBAC-матриця; 0 запитів
  js/views/admin-access.js    форма аварійного входу (без посилань на неї) і банер аварійної сесії з відліком
  js/views/entry-item.js      рядок запису для списку й сітки (бібліотека, «Поруч у розділі»)
  js/views/popover-core.js    спільне ядро поповерів: один відкритий, розміщення в межах екрана, Esc / Ctrl+K
  js/views/select-popover.js  поповер одиночного вибору (розділ, тип, критичність, сортування)
  js/views/select-field.js    єдиний випадаючий список сайту: кожен <select> (адмінка, аудит, ролі, інструменти) → тригер і список у стилі фільтрів; нативне поле лишається у формі
  js/views/tag-popover.js     поповер «Теги»: пошук, мультивибір, клавіатура, застосування при закритті
  js/views/legal.js           `/privacy`, `/terms`, `/licenses` (панель вкладок); 0 запитів до Worker/D1
  js/views/not-found.js       сторінка 404 (невідомі маршрути й записи): лише DOM + textContent, noindex, 0 запитів до API
  js/template-vars.js         змінні `{{var|default}}`: пошук у коді, очищення значень, підстановка
  js/views/vars-panel.js      панель «Змінні підстановки»: живе оновлення коду, збереження в localStorage
  js/tag-filter.js            чиста логіка фільтра тегів (розбір, ліміт 5, порядок у поповері)
  js/views/tools.js           сторінка інструментів: вкладки + активний інструмент; код кожного інструмента — окремим import()
  js/lazy.js                  ліниві модулі через нативний import(): один запит на модуль, повтор після збою,
                              сторінка рендериться лише якщо перехід ще актуальний (main.js, tools.js, admin.js)
  js/views/tools/*.js         UI кожного інструмента (chmod, cidr, cron, systemd, nginx, commands, x509) + ui.js
                              (живі код-блоки, поля форм; значення лише через textContent)
  js/tools/*.js               чиста логіка без DOM (unit-тести):
                                chmod / cidr / cron
                                systemd-unit.js, nginx-proxy.js, config-fields.js (allow-list полів)
                                cmd-builder.js (tar / rsync / find, shellQuote)
                                asn1.js, x509.js (DER/PEM з лімітами глибини й розміру, SHA-256 через Web Crypto)
  manifest.webmanifest        PWA-маніфест (standalone, іконки, shortcuts)
  icons/                      іконки застосунку: SVG, PNG 192/512, maskable 512, apple-touch
  sw.js                       Service Worker (модуль): паралельний прекеш оболонки (по 6 файлів), cache-first для
                              JS/CSS/іконок без фонових перевірок, network-first для публічного API, офлайн-копія,
                              самовідновлення кешу; VERSION = версія релізу (нова версія = нові кеші, тож піднімати щоразу)
  js/sw-policy.js             чисті правила кешування (allow-list, Cache-Control, очищення, список прекешу; код адмінки
                              не прекешується — він потрібен лише онлайн і кешується при першому відкритті)
  js/offline.js               реєстрація SW після load, індикатор офлайну, очищення API-кешу після мутацій / виходу
  _headers                    CSP (+ worker-src / manifest-src), HSTS, Referrer/Permissions-Policy;
                              CSS/JS з `max-age=0, must-revalidate`, /sw.js з `no-cache`
tests/                        584 тести: відповідність формальній моделі (кожен рядок formal/spec-matrix.json проти реального коду й D1), єдиний домен opornyk.fyi (жодних згадок старого домену в репозиторії, маршрут лише на opornyk.fyi), листи-запрошення (одне https-посилання — кнопка, адреса чистим текстом, Mailtrap: вимкнено без токена, регіони global / eu і відмова на чужому, Bearer і JSON-тіло, екранування, 401 / 422 / 429, 500 / таймаут, повторна відправка: RBAC, 409, ліміти 429, аудит без PII), випадаючі списки (повторний клік згортає, один відкритий, вибір → change / dirty, клавіатура), сторінка 404 (шлях лише як текст, noindex, швидкі дії), регресії незалежного аудиту (ін’єкція в посиланнях Markdown, slug, кроки runbook, керівні символи, тригер аудиту, підсвітка, інструменти, заголовки API, палітра), «Довідники» (маршрут, sitemap, прекеш, таблиця прав проти RBAC), аварійний вхід (404 без секрету, робота без Google, однаковий 401, ліміт спроб із IPv6 /64, ліміт аудиту невдач, 30-хвилинна сесія, аудит, прихованість), RBAC-матриця, життєвий цикл записів по ролях, BOLA / BFLA / BOPLA, ізоляція чернеток від публічних API, IAM (Joiner / Mover / Leaver, останній super_admin, анонімізація), сесії й аудит, OIDC (state, nonce, aud), чисті URL і редірект старих `#/…`, SEO-сторінки записів (екранування, JSON-LD, 404 + noindex, заголовки безпеки), sitemap/robots, /api/health без D1, скидання edge-кешу сторінок; правила кешування Service Worker (allow-list, private/no-store, адмінка, очищення після мутацій і виходу, синхронність прекешу з public/ і версії з package.json; сам sw.js у симуляції Cache Storage: cache-first без жодного fetch(), паралельний прекеш по 6 файлів з ізоляцією помилок, видалення кешів попередньої версії), ліниве завантаження сторінок (захист від гонок при швидкому перемиканні, повтор після збою, кожен модуль публічної сторінки є в прекеші), генератори systemd/nginx (інʼєкція директив), tar/rsync/find (екранування), декодер X.509 (валідні, прострочені, ланцюжки, пошкоджені й зловмисні PEM; фікстури в tests/fixtures/certs), API, HSTS, змінні підстановки й звіт інциденту, сид проти API-валідації, юридичні сторінки (`/privacy`, `/terms`, `/licenses`: вкладки, ліцензії проти package.json, офлайн), рік копірайту у футері (клієнт + SSR, захист від годинника в минулому), мультитеги (AND), адмінка, OAuth, bfcache-кнопка Google, захист квот і CSP, edge-кеш після змін, поповери, клієнтська логіка
wrangler.jsonc                конфіг Worker'а, D1, assets, rate limits
```

## Секрети

Шаблон — [`.dev.vars.example`](.dev.vars.example). Локально скопіюйте його в `.dev.vars` (файл у `.gitignore`).
У продакшені кожен секрет задається через `npx wrangler secret put <NAME>`.

| Змінна | Призначення |
|---|---|
| `BREAK_GLASS_TOKEN_HASH` | Необовʼязковий: SHA-256 аварійного токена (див. «Аварійний вхід» нижче); не задано = вимкнено |
| `GOOGLE_CLIENT_ID` | OAuth-клієнт Google (тип Web application) |
| `GOOGLE_CLIENT_SECRET` | Секрет OAuth-клієнта Google |
| `MAILTRAP_API_TOKEN` | Необовʼязковий: API-токен Mailtrap Email Sending (домен відправника, Sending) для листів-запрошень; не задано = запрошення створюються без листа (у UI — «Скопіювати текст запрошення») |
| `ALLOWED_ADMIN_EMAIL` | Лише bootstrap: Google-адреси (через `,` або `;`), які можуть стати першим `super_admin`, поки активного `super_admin` немає; решта входить тільки за запрошенням |

Google-вхід вмикається, коли задані `GOOGLE_CLIENT_ID` і `GOOGLE_CLIENT_SECRET`; `SESSION_SECRET` більше не потрібен (сесії серверні) — старий секрет можна видалити: `npx wrangler secret delete SESSION_SECRET`. Redirect URI в Google Cloud Console:
`https://opornyk.fyi/api/auth/google/callback` (Authorized JavaScript origin: `https://opornyk.fyi`) і `http://localhost:8787/api/auth/google/callback`.

**Листи-запрошення (Mailtrap).** `POST /api/users` спершу створює користувача й пише аудит, а вже потім (якщо задано `MAILTRAP_API_TOKEN`) надсилає лист через Mailtrap Email Sending API: `POST https://send.api.mailtrap.io/api/send` (або `https://send.api.eu.mailtrap.io/api/send` при `MAILTRAP_REGION=eu`; будь-яке інше значення означає `failed` / `config` без запиту). Це чистий `fetch` з `Authorization: Bearer …` і таймаутом 8 с. Відповідь містить `email: { status: 'sent' | 'disabled' | 'failed' }`; збій Mailtrap ніколи не скасовує запрошення, а токен і сире тіло відповіді Mailtrap нікуди не потрапляють. Повторна відправка: `POST /api/users/:id/resend-invite` (лише `super_admin`, лише для активних, які ще не входили; інакше `409`). Ліміти: 1 лист на людину за 5 хв (невдала спроба знімає ліміт, тож «Повторити» працює одразу), 20 на годину й 100 на добу на весь сайт (`429` + `Retry-After`). Це з запасом нижче за Mailtrap Free: 150 / добу (жорсткий ліміт), 150 / год і 4 000 / міс, бо 100 / добу дає ≤ 3 100 / міс. В аудиті з'являються `user.invite_email_sent` / `user.invite_email_failed`, причому лише `target_id` і код причини, без email. Відправник за замовчуванням `support@opornyk.fyi` («Опорник»), `Reply-To` — `support@opornyk.fyi`; перевизначити відправника можна звичайними змінними `EMAIL_FROM` / `EMAIL_FROM_NAME`. Домен відправника має бути підтверджений у Mailtrap (SPF/DKIM/DMARC). На Free click tracking вимкнено, а open tracking варто вимкнути в налаштуваннях домену: тоді кнопка в листі веде прямо на `https://opornyk.fyi/admin`.

```bash
npx wrangler secret put MAILTRAP_API_TOKEN     # вимкнути: npx wrangler secret delete MAILTRAP_API_TOKEN
# необовʼязково, для EU-регіону: "vars": { "MAILTRAP_REGION": "eu" } у wrangler.jsonc
```

Згенерувати випадкове значення: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`

### Аварійний вхід (break-glass)

Резервний вхід `super_admin`, коли Google OAuth недоступний або власника заблоковано. Сторінка форми ніде не
згадується (навігація, футер, `Ctrl+K`, «Довідники», sitemap); захищає її не прихованість, а криптографія й ліміти:

- вимкнено за замовчуванням: без секрету `BREAK_GLASS_TOKEN_HASH` `POST /api/auth/recovery` відповідає `404`, як неіснуючий маршрут;
- сервер знає лише SHA-256 токена (32 випадкові байти) і порівнює хеші за сталий час; email має належати активному
  `super_admin` або адресі з `ALLOWED_ADMIN_EMAIL` (тоді обліковий запис відновлюється як `super_admin`);
- щонайбільше 5 спроб за 15 хвилин з одного клієнта (IPv4-адреса або IPv6-підмережа `/64`; у D1 — лише HMAC);
  будь-яка невідповідність — однаковий `401`;
- успіх дає звичайну серверну сесію з жорстким строком 30 хвилин без продовження й банером у адмінці;
  кожна спроба (`auth.break_glass_login` / `auth.break_glass_failed`) — в аудит-лозі, без токена й email
  (невдалих — щонайбільше 20 записів за 15 хвилин на весь сайт, щоб журнал не можна було засмітити);
- працює й без Google OAuth: якщо задано лише `BREAK_GLASS_TOKEN_HASH` (і `ALLOWED_ADMIN_EMAIL`), адмінка повністю доступна.

Увімкнути (токен зберігайте офлайн, наприклад у менеджері паролів; у репозиторій і Cloudflare він не потрапляє):

```bash
node -e "const c=require('crypto');const t=c.randomBytes(32).toString('base64url');console.log('token:',t);console.log('sha256:',c.createHash('sha256').update(t).digest('hex'))"
npx wrangler secret put BREAK_GLASS_TOKEN_HASH     # вставте рядок sha256
```

Миттєво вимкнути: `npx wrangler secret delete BREAK_GLASS_TOKEN_HASH`. Після кожного використання згенеруйте
новий токен і замініть хеш — так токен фактично одноразовий.

## Локальний запуск

```bash
npm install
cp .dev.vars.example .dev.vars      # заповніть значення
npm run db:migrate:local            # схема в локальну D1
npm run db:seed:local               # стартовий контент
npm run dev                         # http://localhost:8787
```

Перевірки: `npm run typecheck`, `npm test`, `npm run coverage`.
Після зміни `seed/content/*.md` — `npm run seed:build`.

## CI

GitHub Actions (`.github/workflows/ci.yml`) перевіряє кожен push у `main`, кожен pull request у `main` і ручний запуск
(`workflow_dispatch`): `npm ci` на Node.js 22 з npm 11.20 (тим самим, що пише `package-lock.json`) → `npm run typecheck` → `npm test` (усі тести, включно з доменом,
прекешем `sw.js` і синхронністю версій) → `npx wrangler deploy --dry-run` → гігієна репозиторію (у git немає
`.dev.vars`, `.wrangler/`, `backups/`, `legacy/`, а в `src/` і `public/js/` немає `console.log`).
Сторонні actions закріплені за повним 40-символьним commit SHA (захист від переписаних тегів), окремий крок
`npm audit --omit=dev --audit-level=high` перевіряє runtime-залежності, а Dependabot (`.github/dependabot.yml`) щомісяця
пропонує згруповані оновлення npm і GitHub Actions (без мажорних версій), а security-фікси надходять одним згрупованим PR. Права лише `contents: read`, секретів немає, нові push у ту саму гілку чи PR скасовують старий прогін (окрім `main`).
CI **нічого не деплоїть**: реліз на Cloudflare лишається ручним (розділ нижче).
Паралельна джоба `formal` перевіряє Lean-доведення (`leanprover/lean-action` з axiom-audit) і що
`lake exe export-spec` дає байт у байт `formal/spec-matrix.json`.

### Формальна верифікація

`formal/` — ізольований Lake-пакет на чистому Lean 4 (`v4.36.0`, без Mathlib), що не впливає на збірку Worker.
У ньому механічно доведено (без `sorry`, `admit`, `axiom`, `native_decide`): RBAC з deny by default і критичними
діями лише для `super_admin`; що жодна прийнята мутація не лишає сайт без активного `super_admin`; що публічно
видно лише `published` поза кошиком; що приватні маршрути й `/api/health` отримують `no-store` і не кешуються
Service Worker; що `audit_logs` лише доповнюється; allow-list регіонів Mailtrap і ліміти листів у межах Mailtrap Free.
Міст до коду — `tests/formal-conformance.test.ts`: на кожному `npm test` (Lean не потрібен) кожен рядок
`formal/spec-matrix.json` звіряється з реальними функціями, заголовками, SQL-guard і тригерами локальної D1.
Деталі й команди (`lake build`, `lake exe export-spec`) — у [`formal/README.md`](formal/README.md).

## Деплой

Один раз:

```bash
npx wrangler login
npx wrangler d1 create sysadmin-kb          # вставте database_id у wrangler.jsonc
npm run db:migrate:remote
npm run db:seed:remote
npx wrangler secret put GOOGLE_CLIENT_ID    # і решта секретів з таблиці вище
```

Кожен реліз:

```bash
npm run typecheck && npm test
npx wrangler deploy
curl -s https://opornyk.fyi/api/health     # {"ok":true,"version":"<нова версія>"}
```

Реліз із новою міграцією (наприклад, `0002_rbac.sql` у v0.8.0): спочатку бекап (нижче), потім
`npm run db:migrate:remote`, і лише після цього `npx wrangler deploy`. Міграція 0002 лише додає таблиці й колонки:
наявні записи стають `published` і лишаються публічними, тож старий код v0.7 працює з нею, доки немає чернеток (див. «Відкат нижче v0.8.0»).
Після деплою перший вхід адреси з `ALLOWED_ADMIN_EMAIL` створює `super_admin` (bootstrap), решту запрошують в адмінці.

## Операції: бекап D1 і відкат релізу

**Бекап.** Повний `d1 export` не працює з віртуальними таблицями (FTS5), тому вивантажуються лише дані
звичайних таблиць; схему й пошуковий індекс відтворює міграція. Таблиця `sessions` навмисно не вивантажується
(короткоживучі хеші токенів; після відновлення всі просто входять знову). Файли `backups/` не комітяться (`.gitignore`).

```bash
mkdir -p backups
npx wrangler d1 export sysadmin-kb --remote --no-schema \
  --table users --table sections --table entries --table tags --table entry_tags --table runbook_steps \
  --table audit_logs \
  --output backups/sysadmin-kb-$(date +%F).sql
```

**Перевірка бекапу / відновлення в окрему локальну D1** (робоча `.wrangler/` не зачіпається):

```bash
npx wrangler d1 migrations apply sysadmin-kb --local --persist-to .restore-test   # схема + FTS + тригери
npx wrangler d1 execute sysadmin-kb --local --persist-to .restore-test --file backups/sysadmin-kb-YYYY-MM-DD.sql
npx wrangler d1 execute sysadmin-kb --local --persist-to .restore-test \
  --command "SELECT COUNT(*) AS entries, (SELECT COUNT(*) FROM entries_fts) AS fts FROM entries"
```

Тригери заповнюють `entries_fts` під час імпорту, тож пошук працює одразу. Для повного відновлення продакшену
краще **Time Travel** (точка в часі за останні 7 днів на Free, без ручних файлів):

```bash
npx wrangler d1 time-travel info sysadmin-kb                                  # поточний bookmark
npx wrangler d1 time-travel restore sysadmin-kb --timestamp=2026-12-26T10:00:00Z
```

**Відкат релізу.** Worker і статика версіонуються разом; відкат не змінює дані D1.

> **Відкат нижче v0.8.0.** Код v0.7 не знає про статуси й кошик: після відкату він покаже публічно **всі** записи,
> зокрема чернетки, записи на рев’ю, в архіві й у кошику. Перед таким відкатом перевірте
> `SELECT slug, status, deleted_at FROM entries WHERE status <> 'published' OR deleted_at IS NOT NULL` і, якщо є
> рядки, спершу видаліть або опублікуйте їх (або відкотіть лише до збірки v0.8.x).

```bash
npx wrangler deployments list                       # знайти попередню версію
npx wrangler rollback <VERSION_ID> --message "rollback: <причина>"
curl -s https://opornyk.fyi/api/health            # version — попередня
curl -sI https://opornyk.fyi/ | grep -iE "^HTTP|strict-transport|content-security"
curl -s https://opornyk.fyi/ | grep -o 'brand-tag">v[0-9.]*'
```

Service Worker має `VERSION` у `sw.js`, тож після відкату браузери самі встановлять попередню версію
й перебудують кеш. Якщо реліз змінював схему D1 — відкат коду не відкочує міграцію: відновіть дані
через Time Travel або підготуйте зворотну міграцію.
