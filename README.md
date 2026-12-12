# AI Locator Generator

AI-assisted locator identification and automation-code generation for SDET/QA engineers.
Architecture: [AI_Locator_Generator_Extension_Architecture.md](AI_Locator_Generator_Extension_Architecture.md).

## Repository layout

```text
packages/shared     Versioned contracts: TypeScript types + Zod schemas (REST + extension messages)
apps/companion      Local REST API (Fastify) on 127.0.0.1:47615 - engines, settings, secrets
apps/extension      Chromium MV3 side-panel extension (React + Vite)
docs/               Threat model, ADRs, Postman collections
```

## Requirements

Node.js ≥ 22.12 (developed on 24), npm ≥ 10, Chrome ≥ 116.

## Commands

| Command                   | Purpose                                                                  |
| ------------------------- | ------------------------------------------------------------------------ |
| `npm install`             | Install dependencies                                                     |
| `npm run verify`          | Format check, lint, typecheck, tests, build and audit (the release gate) |
| `npm run companion:start` | Build and start the companion API                                        |
| `npm run companion:dev`   | Start the companion with live reload                                     |
| `npm run companion:token` | Print the bearer token (`-- --rotate` issues a new one)                  |
| `npm run build`           | Build everything; the extension is written to `apps/extension/dist`      |
| `npm run fixtures:serve`  | Serve test pages on `127.0.0.1:8080` and `localhost:8081` (cross-origin) |

Test pages: `http://127.0.0.1:8080/` (Phase 1) and `http://127.0.0.1:8080/phase-2-test-page.html` (Phase 2).
Postman collections: `docs/postman/`.

## Configuration

Copy `apps/companion/.env.example` to `apps/companion/.env`. The only value you need to set is
`COMPANION_ALLOWED_ORIGINS=chrome-extension://<your extension id>`.
Never put secrets in `.env`.

## Status

| Phase | Scope                                                                | Status  |
| ----- | -------------------------------------------------------------------- | ------- |
| 0     | Foundation: MV3 skeleton, contracts, companion security baseline, CI | Done    |
| 1     | DOM inspection: picker, multi/area select, redaction, manual HTML    | Done    |
| 2     | Locator generation, scoring, validation and locator library          | Done    |
| 3     | AI Gateway and instruction engine                                    | Planned |

Security: see [docs/threat-model.md](docs/threat-model.md) and [docs/decisions](docs/decisions).
