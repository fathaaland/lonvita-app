# Lonvita — konvence pro vývoj

Next.js 16 + Payload 3 (Postgres na Neonu), BullMQ worker na Railway (`worker/`), Valkey/Redis, R2. Kód a komentáře
anglicky, texty pro uživatele česky.

## Vrstvy

- `src/collections/*` — Payload kolekce: pole, access, hooky. Doménová logika patří do `src/lib/<doména>`, ne do kolekcí.
- `src/app/api/*` — tenké routy: auth → `parseJsonBody` → volání `src/lib` → odpověď.
- `src/lib/*` — doménová logika sdílená webem i workerem. Worker nikdy neimportuje z `src/app`.
- `worker/src/processors/*` — jeden processor na typ jobu (`src/lib/queue/contracts.ts`).

## API routy

- Tělo požadavku vždy přes `parseJsonBody(request, schema)` (`src/lib/api/body.ts`): zod schéma, limit velikosti,
  400/413 s `{ error, code }`. Nikdy holé `request.json()`.
- Chyby vracej jako `{ error: 'česká hláška', code? }`; vnitřní detail jen do logu (`logger` z `@/lib/logger`), ne do odpovědi.
- Zápisy z cizích webů s cookie odmítá proxy (`src/lib/security/cross-site.ts`); rate limity jsou v `src/lib/security/rate-limit.ts`.

## Access a hooky

- Hook, který se má obejít pro systémové volání, kontroluje `overrideAccess === true` — nikdy `!== false`
  (REST nechává `overrideAccess` undefined).
- Access funkce omezující obec vrací `where` na `municipality`; `true` napříč obcemi jen pro superadmina.
- Superadmin (`role: 'admin'`) se nikdy nemaže, neanonymizuje ani nedegraduje. `/admin` je jen pro něj.

## Fronty a joby

- Enqueue jen přes funkce v `src/lib/queue/queues.ts`. Oznámení, která se nesmí ztratit, přes outbox
  (`enqueueThroughOutbox` / `enqueueOrPark` v `src/lib/outbox`); vše po commitu přes `afterCommit` (`src/lib/after-commit.ts`).
- Nový typ jobu = `JOB_NAMES` + typ payloadu (`contracts.ts`) + zod schéma (`payload-schemas.ts`) + processor + větev v dispatcheru.
  Patří-li do dedikované fronty, přidej ho do `QUEUE_JOB_TYPES`.
- Změna tvaru payloadu, kterou starý worker nezvládne → zvýšit `JOB_VERSION`.
- Deterministické `jobId` musí přežít reset DB: přidej do něj čas vzniku záznamu, nebo v processoru ověř
  `isFromBeforeRecord` (`worker/src/runtime/stale-job.ts`). Po resetu DB vyčisti fronty `scripts/queues.ts`.
- Processory jsou idempotentní: job se může spustit znovu (retry, ztracený zámek).

## Databáze a migrace

- Schéma se mění jen migrací (`pnpm migrate:create`); CI hlídá drift, `lock_timeout` a destruktivní změny.
- Destruktivní změna ve dvou krocích: nejdřív kód, který sloupec/tabulku nepoužívá, až v dalším release migrace
  (štítek `destructive-ok`).
- Každá nová tabulka má rozhodnutí v `scripts/data-tables.json`: vazba na obec (`municipality_id`) a co ji čistí.
- Transakce mají limity (`src/lib/db/transaction-timeouts.ts`): žádné síťové volání uvnitř transakce.

## Síť a externí služby

- Fetch na cizí URL zadanou uživatelem jen přes `fetchPublic` (`src/lib/import/fetch.ts`, SSRF ochrana, timeout).
- Každý fetch má timeout (`AbortSignal.timeout`). Respektuj robots.txt, nefalšuj User-Agent.
- Do logů a Sentry nejde PII (e-maily, telefony, texty zpráv) — logger je rediguje, nepiš je tam ani do chybových hlášek jobů.

## Kód a testy

- Formátování: Prettier (`.prettierrc.json`), pre-commit hook přes husky + lint-staged formátuje změněné soubory;
  CI kontroluje soubory změněné v PR. `pnpm format` přeformátuje vše.
- Před PR: `pnpm typecheck`, `pnpm exec tsc --noEmit -p tsconfig.worker.json`, `pnpm lint`, `pnpm test:int`
  (potřebuje `docker compose up -d postgres valkey minio`).
- Testy jsou integrační (`tests/int/*.int.spec.ts`) proti skutečné DB; nová logika = nový test.
- Commity a PR ve formátu Conventional Commits (`fix:`, `feat:`, `chore:`) — release-please z nich dělá verze.
- Lokální worker v Dockeru má zapečený zdroják: po změně ve `worker/` nebo `src/lib` přestavět image.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
