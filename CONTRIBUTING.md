# Contributing to DinkusKit

DinkusKit is mainstream, portable, self-hosted, peer-composable, agent-operable
commerce built on [EmDash](https://github.com/emdash-cms/emdash). Start with the
[vision](VISION.md), [scope and planning](ROADMAP.md), and the owning
repository's `AGENTS.md` for architecture, contracts, and code patterns.

## Where to contribute

File issues and pull requests in the repository that owns the surface:

| Repository | Package(s) | Owns |
| --- | --- | --- |
| [`dinkuskit/commerce`](https://github.com/dinkuskit/commerce) | `@dinkuskit/commerce` | Products, prices, cart, checkout, orders, receipts, fulfillment status |
| [`dinkuskit/payments`](https://github.com/dinkuskit/payments) | `@dinkuskit/payments` | Direct self-hosted card payments (merchant-owned Stripe & Authorize.net keys) |
| [`dinkuskit/ship`](https://github.com/dinkuskit/ship) | `@dinkuskit/ship` | USPS label quotes, purchase, printing, and tracking (plugin + hosted service) |
| [`dinkuskit/inventory`](https://github.com/dinkuskit/inventory) | `@dinkuskit/inventory` | Local single-store stock ledger, locations, reservations, and movements |
| [`dinkuskit/email`](https://github.com/dinkuskit/email) | `@dinkuskit/email` | Storefront transactional emails via the store's EmDash email sender |
| [`dinkuskit/courier`](https://github.com/dinkuskit/courier) | `@dinkuskit/courier` | Scheduled in-store event delivery between sandboxed EmDash plugins |
| [`dinkuskit/template-store`](https://github.com/dinkuskit/template-store) | `@dinkuskit/host` (`packages/host`) | Neutral starter storefront, Cloudflare Workers deploy flow, and store Worker host glue |
| [`dinkuskit/create`](https://github.com/dinkuskit/create) | `@dinkuskit/create` | `npm create @dinkuskit@latest` store scaffolder |
| [`dinkuskit/.github`](https://github.com/dinkuskit/.github) | — | Org-wide direction, shared CI workflows, cross-repo decisions with no single owner |

Keep cross-repository decisions in one primary issue and link affected repos
instead of opening duplicate threads.

## Fix real problems

| Change type | Process |
| --- | --- |
| **Bug fixes** | Open a PR directly with a real reproduced failure (or link a maintainer-accepted issue) and a regression test. |
| **Docs / typos** | Open a PR directly. |
| **New features** | Open an issue in the owning repo and wait for maintainer agreement before writing code. |
| **Cross-plugin contract changes** | Open an issue first (for example, D10 HMAC proof contracts or anything affecting a Registry plugin's release reserve or the 128 KiB per-file Registry limit). |
| **Refactor-only / cleanup PRs** | Do not open drive-by refactor-only, speculative cleanup, or bulk/spray PRs unless a maintainer asked for them. |

Research and upstream findings are welcome on relevant issues—state what the
evidence proves, what remains uncertain, and keep public proposals free of
credentials or private business data.

## AI-assisted contributions

Contributions built with AI tools are welcome and held to the same bar as
human-written code:

- **Human accountability:** You are responsible for the diff. Inspect every
  change, run the checks, and exercise changed behavior yourself before opening
  a PR.
- **Brief disclosure:** Note material AI assistance and name the tool/model
  (e.g. Claude, Codex, Gemini) in the PR body.
- **Human-verified issues:** Reproduce a bug yourself before opening an issue.
  Logs, screenshots, or agent analysis alone do not replace human reproduction.
- **No autonomous bot traffic:** Do not use autonomous agents to scan repos for
  unsolicited PRs or to post comments and replies on issues, pull requests, or
  discussions (configured repository review bots are the only exception).

## Making PRs reviewable

- **Runtime:** Use **Node 24** matching the repository's `.nvmrc` (e.g.
  `24.22.0`) and the repository's pinned package manager (`pnpm`).
- **Verify before pushing:** Run the owning repository's check/verify command
  before pushing (such as `pnpm verify:quick` / `pnpm verify:full`,
  `bin/verify-web`, or `pnpm typecheck && pnpm test` — check the repo's
  `AGENTS.md` and `package.json`).
- **Real-runtime proof:** Prefer real SQLite, the real EmDash plugin sandbox,
  and local `workerd`/D1 over mocks. Summarize what you verified and any limits.
- **UI screenshots:** Include before/after screenshots for storefront or admin
  UI changes.
- **Changesets:** Add a `.changeset/` entry (`pnpm changeset`) on published
  packages for user-facing changes (skip for docs-only, test-only, or CI
  changes). Write a plain-language upgrade note for users, not a diff summary.
- **Stay focused:** Keep one concern per PR and separate what is proposed,
  implemented, tested, and released.

## Registry plugin release reserves

Keep a deliberate release reserve inside each EmDash Registry plugin so an
urgent merchant fix can ship without first rewriting unrelated code. This
section states the shared policy; it does not prove packaged or runtime
behavior, which must be verified by the owning repository's checks against the
measured artifact.

- **Pilot budgets:** The two initial pilots—`dinkuskit/commerce` and
  `dinkuskit/payments`—retain an internal per-file target of **120 KiB
  (122,880 bytes)**, leaving an **8 KiB (8,192 bytes)** emergency reserve below
  the **128 KiB (131,072 bytes)** [EmDash Registry per-file
  limit](https://docs.emdashcms.com/plugins/creating-plugins/publishing/#validation).
  Other Registry plugins keep their existing checks until both pilots are
  reviewed and per-plugin reserves are chosen from measured needs.
- **Internal target vs. upstream ceiling:** Treat the internal target as
  separate from the upstream Registry ceiling. The [EmDash
  CLI](https://github.com/emdash-cms/emdash/blob/e40f24f6706db2d86d4160c23bdf2b01e6f0280d/packages/plugin-cli/src/bundle/utils.ts#L26-L32)
  enforces **decompressed** size limits: **128 KiB (131,072 bytes)** per file,
  **256 KiB (262,144 bytes)** total bundle size, and **20 files** maximum. All
  upstream per-file, aggregate size, and file-count checks always apply.
- **Separate reporting:** Pilot checks and PRs report the measured packaged
  artifact (such as packaged `backend.js`), exact decompressed bytes, change
  from baseline, remaining internal budget (to 122,880 bytes), and remaining
  Registry capacity (to 131,072 bytes) as separate values alongside aggregate
  bundle size and file-count results.
- **Scoped exceptions and recovery:** Using part of the emergency reserve
  requires explicit maintainer approval and must stay within all upstream
  Registry limits. Each exception is bound to the named **plugin**, specific
  **release**, and exact measured **artifact**, and must record the **extra
  bytes** above the internal target, clear **merchant benefit**, **alternatives**
  tried, **emergency room left** below 131,072 bytes, **approving maintainer**,
  and a **dated recovery owner** responsible for reclaiming the space. Any
  change to the measured artifact invalidates the approval and requires fresh
  maintainer review. Exceptions never raise the normal internal target or allow
  a blanket override, and this policy grants no exception.
- **Tracking PRs:** Link pilot PRs and follow-up reserve changes to the shared
  tracking issue [`dinkuskit/.github#33`](https://github.com/dinkuskit/.github/issues/33)
  using a non-closing reference (for example, `Refs dinkuskit/.github#33`) so
  cross-repository decisions and pilot reviews stay in one place.

## Security and release boundaries

- Report security vulnerabilities privately per [SECURITY.md](SECURITY.md).
  Never post exploit details, credentials, customer data, or production config
  in public issues or PRs.
- Merging a PR does **not** automatically publish packages to npm or the EmDash
  Registry, deploy services, or authorize production changes. Publishing and
  deployment remain separate human-approved release gates.
