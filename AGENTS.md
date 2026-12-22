# AGENTS.md

This file provides guidance to AI coding agents when working with code in this repository.

## Project Overview

Kulumasiina v2 is an expense management application built for Fyysikkokilta (Guild of Physics). Users submit expense claims with receipt attachments, and admins review/approve/pay them. Supports both regular expense items and mileage claims. Bilingual (Finnish/English).

## Tech Stack

- **Framework:** Next.js 16 (App Router) with React 19 and React Compiler
- **Language:** TypeScript 5.9 (strict mode)
- **Database:** PostgreSQL with Drizzle ORM (snake_case convention)
- **Styling:** Tailwind CSS 4 + Base UI React components
- **Auth:** Google OAuth 2.0 with JWT sessions (jose)
- **i18n:** next-intl (locales: en, fi) — routes are prefixed `/en/` or `/fi/`
- **Validation:** Zod 4 + next-safe-action for type-safe server actions
- **File Storage:** Pluggable local filesystem or S3/R2 (via S3mini client)
- **Package Manager:** pnpm (enforced, no npm/yarn)

## Common Commands

```bash
pnpm dev              # Start dev server
pnpm build            # Production build
pnpm typegen          # Generate Next.js route types (needed before lint on a fresh checkout)
pnpm lint             # Oxlint, type-aware, includes type checking (run lint --fix for autofix)
pnpm format           # Oxfmt format
pnpm format:check     # Oxfmt check only
pnpm db:generate      # Generate Drizzle migrations from schema
pnpm db:push          # Push schema changes to database
pnpm db:migrate       # Run migrations programmatically
pnpm db:studio        # Open Drizzle Studio GUI
pnpm test:db          # Start throwaway test Postgres (Docker, port 55432)
pnpm test             # Run all Playwright tests (own dev server + test env, ignores .env)
pnpm test tests/admin-actions.spec.ts  # Run a single test file
pnpm test:node        # Node-side tests tagged @node only (no server, no DB)
```

**After editing any code, always run `pnpm lint --fix`, then `pnpm format`.**

## Architecture

### Routing & Pages

- `src/app/[locale]/page.tsx` — Public expense submission form
- `src/app/[locale]/login/page.tsx` — Google OAuth login
- `src/app/[locale]/admin/page.tsx` — Protected admin dashboard (requires auth + ADMIN_EMAILS)
- `src/app/api/` — REST API routes (auth, attachments, single-entry PDF export)

### Key Directories

- `src/lib/actions/` — Server actions using next-safe-action with Zod validation
- `src/lib/env.ts` — Type-safe environment config via @t3-oss/env-nextjs
- `src/lib/storage.ts` — File storage abstraction (local or S3)
- `src/data/` — Data fetching utilities (server-side)
- `src/db/schema.ts` — Drizzle database schema (entries, items, mileages, attachments)
- `src/i18n/` — Internationalization config and message files (en.json, fi.json)
- `src/components/` — React components
- `tests/` — Playwright E2E tests with shared utilities in `tests/utils/`

### Database Schema

Four tables with cascade deletes: `entries` → `items` → `attachments`, and `entries` → `mileages`. Entry status enum: `submitted | approved | paid | denied`.

### Lint and format (oxlint, oxfmt)

- **Import `Link`, `redirect`, `useRouter`, `usePathname` from `@/i18n/routing`** — not from `next/link` or `next/navigation` (enforced by oxlint `no-restricted-imports`)
- **No JSX string literals** — all user-facing text must use i18n; avoid hardcoded strings in JSX
- **Pre-commit:** lint-staged runs `oxlint --fix .` (type-aware, includes type checking) on the whole repo and `oxfmt` on staged files. Styling: Tailwind CSS 4 with oxfmt (experimentalTailwindcss) for class sorting; single quotes, no trailing commas

## Commit Messages

Follow [Conventional Commits](https://www.conventionalcommits.org/): `type: lowercase description` (no period, imperative mood, max 72 chars). Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore.

## Prerequisites

- PostgreSQL database
- Ghostscript (required for PDF compression, installed in Docker/CI)
- Environment variables — see `.env.example` for the full list

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
