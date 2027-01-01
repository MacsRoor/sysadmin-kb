# Third-Party Licenses

Opornyk's own source code is licensed under the [MIT License](LICENSE). This file lists every third-party
component the project uses, says where each one runs, and gives its license. Versions are the ones pinned in
`package-lock.json` and `formal/lean-toolchain` at `v1.2.5`.

## Runtime dependencies (bundled into the Cloudflare Worker)

These two packages are the project's only production dependencies (`dependencies` in `package.json`).
`npm ls --omit=dev --all` shows no transitive packages. Both run only on the server, inside the Worker.

| Package | Version | License | Used for |
|---|---|---|---|
| [Hono](https://github.com/honojs/hono) | 4.13.28 | MIT | HTTP routing and middleware in the Worker |
| [Zod](https://github.com/colinhacks/zod) | 4.6.7 | MIT | Strict validation of API request bodies |

## Client (`public/`): zero third-party runtime JavaScript

The browser gets **no third-party JavaScript libraries, frameworks, CDN scripts, web fonts or trackers**.
Everything under `public/` is the project's own code and is covered by the MIT License:

- **UI:** native ES modules with no bundler or framework, plus route-level `import()`.
- **Markdown renderer:** written in-house (`public/js/markdown.js`).
- **ASN.1 / X.509 certificate decoder:** written in-house (`public/js/tools/asn1.js`, `public/js/tools/x509.js`).
  It decodes PEM/DER locally in the browser.
- **Service worker and offline cache policy:** `public/sw.js` and `public/js/sw-policy.js`.
- **Icons:** the project's own SVG and PNG files. **Fonts:** the system font stack, nothing downloaded.

The Content Security Policy (`script-src 'self'`) enforces this rule at runtime.

## Build, test and verification tools (not shipped)

These tools are `devDependencies` or toolchains. None of them is included in the deployed Worker or sent to
the browser.

| Tool | Version | License | Used for |
|---|---|---|---|
| [Cloudflare Wrangler](https://github.com/cloudflare/workers-sdk) | 4.177.0 | MIT OR Apache-2.0 | Local dev (`workerd`), bundling, D1 migrations, deploy |
| [@cloudflare/workers-types](https://github.com/cloudflare/workerd) | 5.20261225.1 | MIT OR Apache-2.0 | Worker runtime type definitions |
| [TypeScript](https://github.com/microsoft/TypeScript) | 5.9.3 | Apache-2.0 | Type checking (`tsc --noEmit`) |
| [Vitest](https://github.com/vitest-dev/vitest) | 5.1.2 | MIT | Unit, integration and conformance tests |
| [@vitest/coverage-v8](https://github.com/vitest-dev/vitest) | 5.1.2 | MIT | Coverage reports |
| [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped) | 22.20.8 | MIT | Node.js type definitions for tests |
| [Lean 4](https://github.com/leanprover/lean4) | v4.36.0 | Apache-2.0 | Formal specification and proofs in `formal/` (core library only: the Lake manifest lists no packages) |

CI uses GitHub Actions (`actions/checkout`, `actions/setup-node` and `leanprover/lean-action`), pinned by commit
SHA in `.github/workflows/ci.yml`.

## Knowledge-base content: CC BY-SA 4.0

The knowledge-base **texts** are licensed separately from the code, under
[Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/).
This covers entries, cheat sheets, configuration write-ups, runbooks (`seed/content`, `seed.sql`, live D1
content) and the in-app guides text.

- **Attribution:** credit "Opornyk, opornyk.fyi", link the license and indicate any changes.
- **ShareAlike:** distribute adapted material under the same license.
- **Snippets:** individual commands and configuration snippets may be pasted into your own scripts and systems
  freely.

## Hosting

The site runs on the Cloudflare platform (Workers, D1, Static Assets). This is a hosted service under
Cloudflare's own terms, not a software component redistributed with this repository.
