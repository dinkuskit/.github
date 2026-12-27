# DinkusKit vision

> Commerce makes it possible to run a store. Workspace makes it easier to run a store. The ecosystem gives everyone else a reason to make DinkusKit better.

Workspace is a proposed, optional way for merchants to pick up work across
devices. A merchant could start a homepage draft on a phone and review the same
draft in the store admin on a laptop.

DinkusKit is mainstream, portable, self-hosted, peer-composable, agent-operable
commerce built on [EmDash](https://github.com/emdash-cms/emdash)—helping one
accountable operator run a business through independently useful, connected
tools, with agents doing more of the routine work as reliability and trust grow.

DinkusKit helps an accountable owner delegate business operations to people and
agents without losing visibility or control.

Commerce is the first proving ground on the path to a broader business operating
system. “One operator” means one accountable person directing the business, with
employees, contractors or agents helping. A business may have several stores and
websites. Small-business needs guide the initial work; there is no fixed
company-size ceiling or claim of enterprise readiness.

Our own stores provide real operating needs and proof. DinkusKit must also be
useful to developers, agencies and independent merchants, whose requests and
priorities should inform its development. Existing businesses come first, with
approachable onboarding for new businesses too.

## Useful pieces, gradual adoption

> Every DinkusKit plugin should be useful on its own, more powerful together, and removable without taking the merchant's work with it.

Plugins are peers. Commerce is not a mandatory hub for every business tool.
A merchant should be able to adopt a useful piece, keep a working existing
system, and change the combination over time.
Integrations with external providers are deliberate supported capabilities,
not a promise to connect to every product.

Each responsibility has one authoritative owner, including when that owner is
an external provider. Neither an agent nor a second plugin silently creates a
competing source of truth. Partial adoption should provide real value and make
remaining human work explicit.

The first release remains a working EmDash store that a non-technical human
can run from the admin: manage products, accept a purchase and fulfill a U.S.
physical order, with understandable recovery. The broader destination does
not automatically expand that [v1 scope](ROADMAP.md#v1-store-baseline).

## Packaging and independent operation

Product plugins ship as sandboxed EmDash Registry plugins (installed from the
Registry or mounted via npm `sandboxed: [...]` entries) and must fit EmDash's
real sandbox and bundle-size limits. Native code-registered plugin entries
remain development and test setups; capabilities missing from a Registry build
must be identified as gaps.

Merchants run their store directly on their own Cloudflare account (Workers Paid
and D1) with zero `dinkuskit.com` dependency in checkout. Payments talk straight
to the merchant's own processor account, and `@dinkuskit/host` runs inside the
store's own Worker to carry signed messages between sandboxed plugins. Optional
hosted services (such as hosted Ship for USPS postage) remain deliberate opt-in
capabilities rather than mandatory checkout intermediaries.

Business records, history, knowledge and rules must remain portable, including
when a merchant leaves DinkusKit. This is a durable product requirement, not a
claim that complete data export or self-hosting of every optional hosted service
already exists today.

## Clear ownership

| Component | Kind | Owns | Does not own |
| --- | --- | --- | --- |
| [Commerce](https://github.com/dinkuskit/commerce) | Sandboxed Registry plugin (`@dinkuskit/commerce`) | Products, authoritative prices and sellability, cart, checkout, free or flat-rate shipping charge, orders, receipt records and fulfillment status | A stock ledger, payment processing, postage, email delivery |
| [Payments](https://github.com/dinkuskit/payments) | Direct self-hosted Registry plugin (`@dinkuskit/payments`) | One merchant-owned processor per store (Stripe or Authorize.net keys encrypted in the store), direct provider API calls and webhooks, refunds/voids, and signed settlement evidence—zero `dinkuskit.com` in checkout, no hosted Connect service | Order totals or checkout decisions |
| [Ship](https://github.com/dinkuskit/ship) | Registry plugin + hosted service (`@dinkuskit/ship`) | U.S. domestic USPS label quote, purchase, print, cancel and tracking using the merchant's own carrier account (stores without Ship fall back to manual tracking) | Order totals, stock, payment capture |
| [Email](https://github.com/dinkuskit/email) | Sandboxed Registry plugin (`@dinkuskit/email`) | Transactional store emails (`order.paid`, `order.shipped`, `cart.left`) handed to the store's own EmDash email sender, with privacy-preserving logs and retry guards | Order state, SMTP/provider transport, marketing campaigns |
| [Courier](https://github.com/dinkuskit/courier) | Store Worker library (`@dinkuskit/courier`) | Scheduled in-store event delivery between sandboxed EmDash plugins (stopgap until EmDash ships native plugin events) | Plugin business state or external queues |
| [Inventory](https://github.com/dinkuskit/inventory) | Local single-store Registry plugin (`@dinkuskit/inventory`) | Physical stock truth, pools and locations, reservations, immutable stock movements and reconciliation (local to the store, not hosted on `dinkuskit.com`) | Pricing, checkout or payments |
| [Coupons](https://github.com/dinkuskit/coupons) | Registry admin plugin (`@dinkuskit/coupons`) | Coupon codes, rules, limits and redemptions evaluated with Commerce's coupon rules | Order totals beyond the discount it returns |
| [Accounts](https://github.com/dinkuskit/dinkuskit) | Hosted service (`dinkuskit.com`) | Public website, merchant accounts, store identity, consent, and passes for optional hosted services (such as hosted Ship) | Store content, checkout traffic or order data |
| [Store Template & Host](https://github.com/dinkuskit/template-store) | Starter site + Worker host library (`@dinkuskit/host` in `packages/host`) | Neutral storefront starter, Cloudflare Workers deploy flow (`pnpm run deploy`), and `@dinkuskit/host` private-route and signed-proof glue between Commerce, Payments, Ship and Courier | Duplicate product, price or stock authorities |
| [Store Scaffolder](https://github.com/dinkuskit/create) | CLI scaffolder (`@dinkuskit/create`) | `npm create @dinkuskit@latest` pinned, zero-patch store scaffolding and local encryption key setup | Runtime store logic or plugin behavior |
| [EmDash](https://github.com/emdash-cms/emdash) | CMS | Content editing, plugin sandbox, email sender configuration and the human administration framework | DinkusKit's commerce, stock, payment or shipping contracts |

These are existing component responsibility boundaries, not a claim that every
listed capability is implemented, published or independently deployable today.
Repository charters and verified feature documentation describe individual
contracts and their current status. New capabilities need their own focused
decisions; marketing and shared knowledge do not yet have a settled package
split.

## Assistants under the operator's control

Support both optional DinkusKit assistants and merchants' chosen agents and
models. A primary operator assistant can be an existing harness that calls on
specialists. Operator, builder and shopper experiences have different purposes;
the current [DinkusGuide](https://github.com/dinkuskit/dinkus-guide) is a
read-only documentation guide, not an implemented business operator.

Assistant access starts read-only. Capabilities and approval modes should be
easy to configure per assistant, per business. First-party assistants receive
no hidden authority beyond the explicit permissions available through the
same supported interfaces. Detailed permission models and selector wording
remain design work.

Keep proactive assistance selective and group related matters. Start with
quiet in-app notices, let users opt into delivery outside the app, and respect
quiet hours and notification preferences. Explain the reason for urgency.
Notification preferences never grant permission to act.

## Knowledge and continuity

Shared business knowledge should be portable and permissioned, with
business-wide information, site-specific information and explicit authorized
site overrides. Approved knowledge can become shared records; private
conversations do not automatically become shared knowledge. Storage, ownership,
shared APIs and detailed privacy controls remain open design questions.

An approved request should persist until completion or a clearly reported
blocker, within the authority granted. Build useful capabilities with
configurable business rules; this does not commit DinkusKit to a fixed workflow
catalog or a general workflow designer.

## Operating principles

- Let EmDash own as much of the underlying CMS behavior as possible. Use its
  editing, drafts, permissions and publishing first. Document any gap a plugin
  has to fill.
- Human admin and agent clients use the same durable, permissioned operations.
- A non-technical human can operate supported capabilities from the admin
  without changing code; agent routes complement that human surface.
- A managed product has one stock authority. Missing or unhealthy stock setup
  must not silently become an invented quantity or a fallback ledger.
- Public storefront facts come from their owning systems, not a second copy in
  page content. Page composition never decides the price.
- A successful operation has durable evidence. Retries, unknown outcomes and
  corrections must be understandable without editing data by hand.
- Prove complete workflows on exact source and dependency pins, including
  admin changes, public results, persistence and recovery.

## Direction, not a release claim

Research evidence, accepted designs and active work are distinct. Priority and
maturity are independent: an important question may need research, and a
finished design may wait. Experiments can be discarded while their useful
conclusions are retained. Research informs a concrete decision; feature counts
or another product's design do not create implementation commitments.

This document records durable product direction. [Scope and planning](ROADMAP.md)
preserves the v1 baseline and explains how work is selected. Neither document
declares a launch date, release readiness or permission to publish or deploy.
Product contracts belong to focused decisions in the owning repository;
[contributor guidance](CONTRIBUTING.md) explains how to raise them.

---

This document is licensed under the [MIT License](LICENSE-DOCUMENTS.md).
