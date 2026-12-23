# DinkusKit scope and planning

Read the [vision](VISION.md) for the destination and product principles. This
file retains the `ROADMAP.md` address for existing links. It records the v1
store baseline and how work is selected; it is not a dated feature schedule.

## How work becomes a commitment

- **Research** answers a specific question with evidence. It may end in an
  experiment, a recommendation or a question that remains open.
- **Accepted design** records a product decision. It can remain inactive
  until there is a reason and capacity to build it.
- **Active work** has an explicit scope, owner and observable completion
  criteria in its owning repository.

A high-priority question may still need research. A fully designed capability
may deliberately wait. Our stores supply the initial operating needs; feedback
from developers, agencies and independent merchants also informs priorities.
Select work for a useful business outcome, its dependencies and the evidence
needed to show it works, rather than trying to reproduce another product's
feature list.

New research normally informs the next relevant decision. It should not
continually expand a release already underway. If a finding justifies changing
active work, make the tradeoff and its effect on scope explicit. Unsettled
questions belong in existing issues or proposals, with one primary record and
cross-repository links; see [contributing](CONTRIBUTING.md).

## v1 store baseline

This baseline was established on October 10, 2026 and updated to reflect the
direct self-hosted starter architecture. The broader business-OS direction
preserves it; the list below is an acceptance contract, not a claim about
today's completion status.

v1 is a working EmDash starter store scaffolded with `@dinkuskit/create`
(`npm create @dinkuskit@latest`), running npm-mounted `sandboxed: [...]`
DinkusKit plugins coordinated by `@dinkuskit/host`, and deployed to the
merchant's own Cloudflare Workers Paid account via `pnpm run deploy`. A
non-technical human runs day-to-day operations from the EmDash admin. It is
done when a shop owner can:

1. **List products.** Add products with Regular and Sale prices, hide and show
   them, and set manual availability (in stock, out of stock, backorder).
2. **Take a paid order.** A shopper checks out as a guest and pays by card
   through the merchant's own Stripe or Authorize.net keys saved in Payments
   (Stripe and Authorize.net are both qualified as pluggable adapters; each
   store uses one). Checkout, payment confirmation and refunds run directly
   from the store with **zero `dinkuskit.com` dependency in checkout**.
   Physical items need a U.S. delivery address (shipping countries set to the
   U.S. only). Free or flat-rate shipping is charged at checkout.
3. **Fulfill it in the U.S.** The owner sees the paid order in admin and can
   buy and print a USPS label through Ship so the order shows as shipped with
   its tracking number—or mark the order shipped manually with a carrier and
   tracking number as a first-class fallback when Ship is not connected or
   installed.
4. **Recover.** Failed or unknown payments, retries and missing orders are
   understandable and fixable from the admin without editing data by hand.

Test orders are kept in the normal order list, clearly marked TEST, and never
trigger real fulfillment or postage.

**Proof that v1 works:** a store scaffolded via `@dinkuskit/create` with
npm-mounted `sandboxed: [...]` Commerce, Payments and Ship plugins and deployed
via `pnpm run deploy` on Cloudflare Workers Paid takes a paid TEST order using
merchant-owned processor keys (with zero `dinkuskit.com` calls in checkout),
verifies manual tracking fulfillment as well as USPS label purchase and print
in the carrier's test environment, and surfaces everything cleanly from the
admin. Publishing packages, deploying and going live with real payments stay
separate go-aheads from the owner.

**Optional for this baseline:** local single-store Inventory (managed stock),
basic Coupons, and transactional Store Emails (`@dinkuskit/email` +
`@dinkuskit/courier`). A store without them uses manual availability, sends no
coupon code at checkout and handles notifications outside the plugin. None
blocks the four steps above.

**Outside this baseline:** international shipping and labels, other carriers,
live postage rates at checkout, weight or zone shipping rates, tax, customer
accounts, refunds from the admin, bundles and advanced promotions. These remain
candidate areas, not a promise of their order or inclusion in the next release.

v1 must fit EmDash's current Registry sandbox and size limits (including
Commerce's 128 KiB Registry budget). Check the actual build when a plugin
changes; an old bundle-size measurement is not present-day proof.

## Current implementation status

Use the owning repositories' documentation, releases and verification evidence:

- [Commerce](https://github.com/dinkuskit/commerce)
- [Payments](https://github.com/dinkuskit/payments)
- [Ship](https://github.com/dinkuskit/ship)
- [Email](https://github.com/dinkuskit/email) and [Courier](https://github.com/dinkuskit/courier)
- [Store Template & `@dinkuskit/host`](https://github.com/dinkuskit/template-store) and [`@dinkuskit/create`](https://github.com/dinkuskit/create)
- [Accounts and hosted service connections](https://github.com/dinkuskit/dinkuskit)
- [Inventory](https://github.com/dinkuskit/inventory) and [Coupons](https://github.com/dinkuskit/coupons)

Historical status snapshots remain available in Git history; duplicating them
here would obscure the owning repositories' newer evidence. Open PRs and merged
code alone do not establish published or deployed behavior.

## Decisions still to make

The [vision](VISION.md) sets direction for independent plugins, portable
knowledge, optional assistants and self-hosted operation in a merchant's own
Cloudflare account. Direct self-hosted checkout (`@dinkuskit/host`, direct
Payments, `pnpm run deploy`), transactional store emails (`@dinkuskit/email`),
and in-store plugin messaging (`@dinkuskit/courier`) now have initial shapes;
self-hosting optional hosted services (such as Ship), shared knowledge storage,
detailed agent permissions and marketing boundaries still need focused
decisions and proof. They are not additions to v1 or a prescribed workflow list.

## Evidence and status discipline

- Distinguish a locked decision, implemented code, an admin capability and a
  proven integrated result. None is a substitute for the next.
- Record exact source/dependency pins and sanitized evidence. UI work needs
  admin and public proof, including desktop/mobile where relevant.
- Verify initialized-state upgrades, durable read-back and failure recovery
  when a slice changes persistence or operation semantics.
- Keep implementation status in the owning repository and link it here rather
  than maintaining a second backlog.
- Publication, deployment, real postage and production changes remain
  separate human gates. This document authorizes none of them.

---

This document is licensed under the [MIT License](LICENSE-DOCUMENTS.md).
