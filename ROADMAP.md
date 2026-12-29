# DinkusKit roadmap

Our [vision](VISION.md) starts with a store a merchant can run independently.
The [v1 baseline](#v1-store-baseline) defines what we must prove first.
These six goals guide experiments and future work without expanding v1.

Use the [EmDash roadmap](https://github.com/orgs/emdash-cms/projects/7/views/1)
to spot opportunities. Start with what our version of EmDash supports.
Build where merchants still need help. Report CMS gaps upstream and
retire workarounds once a tested EmDash release covers the need.

## Run a store you own

- **Reach the first order quickly.** Test on our own stores, then have a new
  merchant [repeat setup](https://github.com/dinkuskit/.github/issues/18)
  in their Cloudflare account. Measure time and manual steps to a TEST order.
- **Add one tool at a time.** Ship useful, standalone plugins in the
  EmDash Registry sandbox. Explain permissions in plain language and
  preserve work on removal. Adopt [release verification](https://github.com/emdash-cms/emdash/issues/5555)
  as the Registry supports it.

**Organize your work across EmDash.** Test [Workspace](https://github.com/dinkuskit/workspace)
as the only plugin on a site. Group pages for a magazine issue and reopen
the project with a teammate. Then link a gallery from a third-party plugin.
Let that plugin check each person’s access when opening the link. Remove the
link and verify the gallery is intact. Offer help that people can skip.

## Shape the storefront together

- **Edit while browsing.** Mark editable blocks on the starter storefront
  so native EmDash Edit mode works without Canvas. Start with the
  homepage headline. Track EmDash’s
  [stable keys for blocks](https://github.com/emdash-cms/emdash/issues/5551)
  so an edit still targets the right block after a reorder.
- **Finish on any device.** Save a draft on a phone. Reopen that exact
  revision from a Workspace project on a laptop. Explore the storefront
  on the infinite board in [Canvas](https://github.com/dinkuskit/canvas).
  Focus a page or compare designs with a teammate. If you choose
  [Pi](https://github.com/dinkuskit/pi), ask what still needs attention
  in the project. Preview the real storefront before publishing in EmDash.

Use EmDash’s [suggestions](https://github.com/emdash-cms/emdash/issues/5546),
[roles](https://github.com/emdash-cms/emdash/issues/5547) and
[revision history](https://github.com/emdash-cms/emdash/issues/5548) as they
ship. Keep approval, draft saving and publication separate.

## Grow without losing control

- **Coordinate several sites.** Track [EmDash Fleet](https://github.com/emdash-cms/emdash/issues/5544)
  for site setup, health checks and updates. As those capabilities ship,
  test them on two independent sites and bring gaps to the EmDash project.
  Keep Workspace useful on one site. Before linking work across sites, verify
  that each site grants access independently and that revoking access on one
  site prevents its linked content from appearing in the project.
- **Move hosts with confidence.** Export records, history, projects and
  reusable checks. Restore them on a fresh installation, verify the links
  and reconnect credentials separately.
  Borrow EmDash’s [import reporting](https://github.com/emdash-cms/emdash/issues/5553)
  idea and list anything missing. Prove this round trip before offering
  managed hosting of the same software.

## v1 store baseline

Established October 10, 2026 and updated for direct self-hosting. These
are acceptance criteria. See [implementation status](#current-implementation-status)
for evidence.

Create the [EmDash starter](https://github.com/dinkuskit/template-store) with [`@dinkuskit/create`](https://github.com/dinkuskit/create)
(`npm create @dinkuskit@latest`). Mount the npm plugins in `sandboxed: [...]`.
[`@dinkuskit/host`](https://github.com/dinkuskit/host) coordinates
them inside the store’s Worker. Deploy with `pnpm run deploy` to the
merchant’s Cloudflare Workers Paid account.

A merchant can run the store from EmDash admin without editing code.

1. **List products.** Add products with Regular and Sale prices, hide and show
   them, and set manual availability (in stock, out of stock, backorder).
2. **Take a paid order.** A guest pays by card. The Payments plugin supports
   Stripe and Authorize.net as adapters. Each store uses one with the
   merchant’s own keys saved in Payments. Checkout, payment confirmation
   and refunds run directly from the store with
   **zero `dinkuskit.com` dependency in checkout**.
   Physical orders require a U.S. delivery address. Offer only free or
   flat-rate shipping within the U.S. at checkout.
3. **Fulfill a U.S. order.** Find the paid order, buy and print a USPS
   label through Ship and see the order marked shipped with tracking.
   Without Ship installed or connected, mark it shipped manually with
   a carrier and tracking number.
4. **Recover.** Diagnose and fix failed or uncertain payments, retries
   and missing orders in admin without editing data by hand.

**Proof.** Run a paid TEST order on that deployment with Commerce, Payments
and Ship using merchant-owned processor keys. Verify zero checkout calls to
`dinkuskit.com`, manual tracking and a USPS label purchase and print in
the carrier’s test environment. Confirm each outcome in admin. TEST orders
appear clearly marked in the normal order list and never trigger real
fulfillment or postage.

**Optional.** Local single-store Inventory, basic Coupons and transactional
Store Emails (`@dinkuskit/email` and `@dinkuskit/courier`). Without them,
use manual availability, omit coupon codes and handle notifications separately.

**Outside the baseline.** International shipping and labels, other carriers,
live rates, weight or zone shipping rates, tax, customer accounts, admin
refunds, bundles and advanced promotions. No release order is implied.

Verify each changed build against EmDash’s current Registry sandbox and size
limits, including Commerce’s 128 KiB budget.

## How work becomes a commitment

**Research** answers a question with evidence. **Accepted design** records
a choice that can wait. **Active work** has an owner, scope and observable
result in the responsible repository. Choose work from real store needs
and feedback from merchants, agencies and developers. Explain tradeoffs
before changing a release. Keep one [primary record](CONTRIBUTING.md)
per cross-repository decision.

## Current implementation status

Check releases and evidence in the owning repositories. Keep implementation
status there. A merge alone does not establish availability. See [which store tools work
together](COMPATIBILITY.md) for requirements, fallbacks and test results.

- **Site tools** — [Pi](https://github.com/dinkuskit/pi) is experimental. [OpenClaw](https://github.com/dinkuskit/openclaw) connects an existing agent to EmDash.
- **Editing and projects** — [Canvas](https://github.com/dinkuskit/canvas) and [Workspace](https://github.com/dinkuskit/workspace) ship as npm libraries. Their separate EmDash plugins are unreleased.
- **Store setup** — [Create](https://github.com/dinkuskit/create), [Template Store](https://github.com/dinkuskit/template-store) and [Host](https://github.com/dinkuskit/host)
- **Store baseline** — [Commerce](https://github.com/dinkuskit/commerce), [Payments](https://github.com/dinkuskit/payments) and [Ship](https://github.com/dinkuskit/ship). Hosted Ship is sandbox-only.
- **Store extensions** — [Inventory](https://github.com/dinkuskit/inventory), [Shopper Accounts](https://github.com/dinkuskit/accounts), [Reviews](https://github.com/dinkuskit/reviews), [Email](https://github.com/dinkuskit/email) and [Courier](https://github.com/dinkuskit/courier). The separate Inventory service has yet to reach production.
- **In development** — [Coupons](https://github.com/dinkuskit/coupons) and [Signifyd](https://github.com/dinkuskit/signifyd) (early preview, alpha)
- **Design proposals** — [Bundles](https://github.com/dinkuskit/bundles) and [Books](https://github.com/dinkuskit/books)
- **Website and documentation** — [DinkusKit website](https://github.com/dinkuskit/dinkuskit) and [DinkusGuide](https://github.com/dinkuskit/dinkus-guide)

## Decisions still to make

Workspace, Canvas and Pi stay optional. Test the shared board in parallel
with native editing. Can a Registry plugin open a merchant-hosted board
through scoped EmDash OAuth and MCP? Can two people reconnect without
overwriting each other’s changes? Can an editor resume a conversation
on another device while keeping personal model access separate from
opt-in store billing?

Can one editor save a recurring check and another run it against current
content after a restart, with the assistant disconnected? Try existing
EmDash features first. The project should remain useful with Pi removed.

Self-hosting optional services such as Ship, shared knowledge storage, detailed
agent permissions and marketing boundaries need separate decisions.

## Evidence and status discipline

- Record exact versions and sanitized proof of admin and storefront results
  on desktop and mobile where relevant.
- Test upgrades with existing data. Read saved work back and verify recovery
  after conflicts and interrupted requests.
- Package publication, deployment, live payments, real postage and other
  production changes each require separate owner approval.

---

This document is licensed under the [MIT License](LICENSE-DOCUMENTS.md).
