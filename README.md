# Опорник — база знань сисадміна

Динамічна база знань для системних адміністраторів: шпаргалки, перевірені конфіги та інтерактивні
runbook'и для інцидентів. Працює повністю на **Cloudflare Workers Free** + **D1**.

**v0.7.0** · прод: https://opornyk.pp.ua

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
- Адмінка (CRUD записів, редактор із превʼю): вхід через **Google OAuth2** або **токен**; для гостей
  усі адмін-елементи приховані.
- **Чисті URL і SEO:** `/entry/:slug`, `/tools/:tool`, `/privacy`, `/terms`, `/admin` (History API, без
  перезавантаження; старі посилання `/#/…` автоматично ведуть на нові). Сторінка запису віддається Worker'ом
  з власними `<title>`, description, canonical, Open Graph і JSON-LD (`TechArticle` / `HowTo`); неіснуючий
  запис — справжній `404` з `noindex`. `/sitemap.xml`, `/robots.txt`, `/api/health` для uptime-моніторингу.

## Стек

| Шар | Технологія |
|---|---|
| Бекенд | Cloudflare Workers, TypeScript, [Hono](https://hono.dev), zod |
| База даних | Cloudflare D1 (SQLite) + FTS5 |
| Фронтенд | Статичні HTML/CSS/ES-модулі без збірки, Workers Static Assets |
| Авторизація | Bearer-токен або Google OAuth2 (PKCE + state) → HMAC-SHA256 cookie-сесія (Web Crypto) |
| Тести | Vitest + `getPlatformProxy` (справжня локальна D1) |

Ліміти Free: статика й інші сторінки не витрачають квоту Worker'а — він запускається лише для
`/api/*`, `/entry/*`, `/sitemap.xml`, `/robots.txt` (`run_worker_first`); пагінація `LIMIT n+1` без `COUNT(*)`;
FTS замість `LIKE '%…%'`; edge-кеш публічних GET, сторінок записів (10 хв), sitemap (1 год) і robots (1 доба) —
скидається після змін в адмінці; rate limit 120 запитів/хв (публічне) і 30 запитів/хв (адмінка) з однієї IP;
`/api/health` не читає D1.

## Структура

```
migrations/0001_initial.sql   схема D1: sections, entries, tags, entry_tags, runbook_steps, entries_fts
seed/content/*.md             стартовий контент (Markdown + frontmatter)
seed/build.mjs                генератор seed.sql (ідемпотентний; оновлює текст лише невідредагованих в адмінці записів)
seed.sql                      згенерований сід (не редагувати вручну)
src/
  index.ts                    Hono-застосунок, маршрути, заголовки безпеки (API і сторінки Worker'а), /api/health
  site.ts                     VERSION (= package.json), канонічний origin, шляхи Worker'а (= run_worker_first)
  routes/public.ts            GET /api/meta, /api/entries, /api/entries/:slug (+ edge-кеш)
  routes/admin.ts             POST/PUT/DELETE /api/admin/entries (скидають edge-кеш meta, запису, його сторінки й sitemap)
  routes/pages.ts             GET /entry/:slug: index.html + SEO-теги (екрановані), 404 з noindex
  routes/seo.ts               GET /robots.txt, /sitemap.xml
  edge-cache.ts               edge-кеш: ключі API й сторінок (з версією релізу), скидання після змін, X-KB-Fresh
  auth/google.ts              /api/auth/google, /callback, /me, /status, /logout
  auth/session.ts             підпис/перевірка cookie-сесії (HMAC-SHA256)
  middleware/auth.ts          requireAdmin (токен або сесія + CSRF-перевірка Origin), rate limit
  db/entries.ts, db/search.ts репозиторій D1 і безпечний FTS5-запит
  schemas.ts                  zod-схеми запитів
public/
  index.html, css/app.css     оболонка і стилі (світла тема + темна за системою/перемикачем)
  js/main.js                  навігація (History API, перехоплення посилань), сайдбар, гарячі клавіші, копіювання
  js/router.js                чисті маршрути, редірект старих `#/…`, правила перехоплення кліків (без DOM)
  js/auth-state.js            стан авторизації (показ/приховування адмін-елементів)
  js/views/*.js               сторінки: home, entry, runbook, tools, admin, legal
  js/views/entry-item.js      рядок запису для списку й сітки (бібліотека, «Поруч у розділі»)
  js/views/popover-core.js    спільне ядро поповерів: один відкритий, розміщення в межах екрана, Esc / Ctrl+K
  js/views/select-popover.js  поповер одиночного вибору (розділ, тип, критичність, сортування)
  js/views/tag-popover.js     поповер «Теги»: пошук, мультивибір, клавіатура, застосування при закритті
  js/views/legal.js           `/privacy`, `/terms`; 0 запитів до Worker/D1
  js/template-vars.js         змінні `{{var|default}}`: пошук у коді, очищення значень, підстановка
  js/views/vars-panel.js      панель «Змінні підстановки»: живе оновлення коду, збереження в localStorage
  js/tag-filter.js            чиста логіка фільтра тегів (розбір, ліміт 5, порядок у поповері)
  js/views/tools.js           сторінка інструментів: вкладки + активний інструмент (список спільний із сайдбаром)
  js/views/tools/*.js         UI кожного інструмента (chmod, cidr, cron, systemd, nginx, commands, x509) + ui.js
                              (живі код-блоки, поля форм; значення лише через textContent)
  js/tools/*.js               чиста логіка без DOM (unit-тести):
                                chmod / cidr / cron
                                systemd-unit.js, nginx-proxy.js, config-fields.js (allow-list полів)
                                cmd-builder.js (tar / rsync / find, shellQuote)
                                asn1.js, x509.js (DER/PEM з лімітами глибини й розміру, SHA-256 через Web Crypto)
  manifest.webmanifest        PWA-маніфест (standalone, іконки, shortcuts)
  icons/                      іконки застосунку: SVG, PNG 192/512, maskable 512, apple-touch
  sw.js                       Service Worker (модуль): прекеш оболонки, network-first для публічного API,
                              офлайн-копія, самовідновлення кешу; VERSION = версія релізу
  js/sw-policy.js             чисті правила кешування (allow-list, Cache-Control, очищення, список прекешу)
  js/offline.js               реєстрація SW, індикатор офлайну, очищення API-кешу після мутацій / виходу
  _headers                    CSP (+ worker-src / manifest-src), HSTS, Referrer/Permissions-Policy;
                              CSS/JS з `max-age=0, must-revalidate`, /sw.js з `no-cache`
tests/                        280+ тестів: чисті URL і редірект старих `#/…`, SEO-сторінки записів (екранування, JSON-LD, 404 + noindex, заголовки безпеки), sitemap/robots, /api/health без D1, скидання edge-кешу сторінок; правила кешування Service Worker (allow-list, private/no-store, адмінка, очищення після мутацій і виходу, синхронність прекешу з public/ і версії з package.json), генератори systemd/nginx (інʼєкція директив), tar/rsync/find (екранування), декодер X.509 (валідні, прострочені, ланцюжки, пошкоджені й зловмисні PEM; фікстури в tests/fixtures/certs), API, HSTS, змінні підстановки й звіт інциденту, сид проти API-валідації, юридичні сторінки (`/privacy`, `/terms`), мультитеги (AND), адмінка, OAuth, bfcache-кнопка Google, захист квот і CSP, edge-кеш після змін, поповери, клієнтська логіка
wrangler.jsonc                конфіг Worker'а, D1, assets, rate limits
```

## Секрети

Шаблон — [`.dev.vars.example`](.dev.vars.example). Локально скопіюйте його в `.dev.vars` (файл у `.gitignore`).
У продакшені кожен секрет задається через `npx wrangler secret put <NAME>`.

| Змінна | Призначення |
|---|---|
| `APP_ACCESS_TOKEN` | Вхід в адмінку токеном (довгий випадковий рядок) |
| `GOOGLE_CLIENT_ID` | OAuth-клієнт Google (тип Web application) |
| `GOOGLE_CLIENT_SECRET` | Секрет OAuth-клієнта Google |
| `SESSION_SECRET` | ≥ 32 випадкових символи для підпису cookie; зміна = вихід усіх сесій |
| `ALLOWED_ADMIN_EMAIL` | Дозволені Google-адреси через `,` або `;` |

Google-вхід вмикається, лише коли задані всі чотири Google-змінні. Redirect URI в Google Cloud Console:
`https://opornyk.pp.ua/api/auth/google/callback` (Authorized JavaScript origin: `https://opornyk.pp.ua`) і `http://localhost:8787/api/auth/google/callback`.

Згенерувати випадкове значення: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`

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

## Деплой

Один раз:

```bash
npx wrangler login
npx wrangler d1 create sysadmin-kb          # вставте database_id у wrangler.jsonc
npm run db:migrate:remote
npm run db:seed:remote
npx wrangler secret put APP_ACCESS_TOKEN    # і решта секретів з таблиці вище
```

Кожен реліз:

```bash
npm run typecheck && npm test
npx wrangler deploy
curl -s https://opornyk.pp.ua/api/health     # {"ok":true,"version":"<нова версія>"}
```

## Операції: бекап D1 і відкат релізу

**Бекап.** Повний `d1 export` не працює з віртуальними таблицями (FTS5), тому вивантажуються лише дані
звичайних таблиць; схему й пошуковий індекс відтворює міграція. Файли `backups/` не комітяться (`.gitignore`).

```bash
mkdir -p backups
npx wrangler d1 export sysadmin-kb --remote --no-schema \
  --table sections --table entries --table tags --table entry_tags --table runbook_steps \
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

```bash
npx wrangler deployments list                       # знайти попередню версію
npx wrangler rollback <VERSION_ID> --message "rollback: <причина>"
curl -s https://opornyk.pp.ua/api/health            # version — попередня
curl -sI https://opornyk.pp.ua/ | grep -iE "^HTTP|strict-transport|content-security"
curl -s https://opornyk.pp.ua/ | grep -o 'brand-tag">v[0-9.]*'
```

Service Worker має `VERSION` у `sw.js`, тож після відкату браузери самі встановлять попередню версію
й перебудують кеш. Якщо реліз змінював схему D1 — відкат коду не відкочує міграцію: відновіть дані
через Time Travel або підготуйте зворотну міграцію.
