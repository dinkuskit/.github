# DinkusKit vision

> Build your business on DinkusKit. Own it forever.

DinkusKit builds open-source tools for managing websites and running your own store on
[EmDash](https://github.com/emdash-cms/emdash). Start with one tool and
connect others as your business grows.

Owners can delegate work to people and agents while keeping control of what changes on their sites.

Commerce is our first step toward a business operating system. One person
can oversee several stores and sites with help from employees and contractors.
Agents can take on more routine work as reliability and trust grow.

We test on our own stores. Independent merchants, developers and agencies
shape our priorities. We start with existing small businesses and make it
easy to open a first store. There’s no fixed size ceiling or claim of
enterprise readiness.

## Useful pieces, gradual adoption

> Every DinkusKit plugin should be useful on its own, more powerful together, and removable without taking the merchant's work with it.

Give people a reason to start with any one plugin. A writer should be able
to organize a magazine issue in [Workspace](https://github.com/dinkuskit/workspace)
on a plain EmDash site. A bookseller might start with Commerce to sell
the same magazine.

Workspace brings related work together in projects. When a photographer
links a gallery alongside the articles, the editor can find the photos
where the team is already working. The gallery plugin gains a new way to
reach editors and keeps control of its records, actions and permissions.

Imagine opening the launch project for that issue on your laptop
after starting a draft on your phone. Explore the storefront with a
teammate in [Canvas](https://github.com/dinkuskit/canvas). Ask [Pi](https://github.com/dinkuskit/pi) what still needs attention. The project gives Pi
context about your goal. Pi can only use what you’re allowed to access.
You choose what goes live in EmDash.
Workspace, Canvas and Pi are optional parts of that vision.

For teams running several sites, build on [EmDash Fleet](https://github.com/emdash-cms/emdash/blob/main/proposals/fleet-tooling.md)
as it ships. Fleet is designed to create sites, check their status and
coordinate updates. Workspace organizes the work people do on those sites.
For a magazine launch, Fleet could show which sites need an upgrade while
Workspace keeps the issue’s pages and cover designs together. Each site
decides who may access its content.

Plugins are peers. Merchants can keep existing systems and adopt one tool at
a time, even without Commerce. Name supported integrations and make any
remaining manual work clear. Each responsibility has one authority, which
may be an external provider. Plugins and agents must never quietly create
a second source of truth.

The [v1 scope](ROADMAP.md#v1-store-baseline) stays focused on a working EmDash
store. A merchant must be able to manage products, accept a purchase, fulfill a
U.S. order for physical goods and recover from errors through the admin.

## Packaging and independent operation

Build for self-hosting first. Ship product plugins through the EmDash Registry.
Respect its sandbox and bundle limits, including when mounting plugins through
npm (`sandboxed: [...]`). Reserve native plugin registration for development
and testing. Document any gaps in the Registry build.

The store runs in the merchant’s Cloudflare account (Workers Paid and D1).
[`@dinkuskit/host`](https://github.com/dinkuskit/host) carries signed messages
between sandboxed plugins inside the store’s Worker. Payments go directly to the merchant’s processor.
Checkout has no `dinkuskit.com` dependency. Hosted services such as Ship for
USPS postage are opt-in.

Merchants should be free to move between self-hosting and managed hosting,
switch providers or leave DinkusKit with their records, history, knowledge,
rules and work intact. Portability is a requirement. We don’t yet claim
complete exports or self-hosting support for every optional service.

## Clear ownership

| Component | Kind | Owns | Does not own |
| --- | --- | --- | --- |
| [Commerce](https://github.com/dinkuskit/commerce) | Sandboxed Registry plugin (`@dinkuskit/commerce`) | Products, authoritative prices and sellability, cart, checkout, free or flat-rate shipping charge, orders, receipt records and fulfillment status | A stock ledger, payment processing, postage, email delivery |
| [Payments](https://github.com/dinkuskit/payments) | Direct self-hosted Registry plugin (`@dinkuskit/payments`) | One merchant-owned processor per store (Stripe or Authorize.net keys encrypted in the store), direct provider API calls and webhooks, refunds/voids, and signed settlement evidence—zero `dinkuskit.com` in checkout, no hosted Connect service | Order totals or checkout decisions |
| [Ship](https://github.com/dinkuskit/ship) | Registry plugin (`@dinkuskit/ship`) with a shipping service. Hosted Ship is sandbox-only. | U.S. domestic USPS label quote, purchase, print, cancel and tracking using the merchant's own carrier account (stores without Ship fall back to manual tracking) | Order totals, stock, payment capture |
| [Email](https://github.com/dinkuskit/email) | Sandboxed Registry plugin (`@dinkuskit/email`) | Transactional store emails (`order.paid`, `order.shipped`, `cart.left`) handed to the store's own EmDash email sender, with privacy-preserving logs and retry guards | Order state, SMTP/provider transport, marketing campaigns |
| [Courier](https://github.com/dinkuskit/courier) | Store Worker library (`@dinkuskit/courier`) | Scheduled in-store event delivery between sandboxed EmDash plugins (stopgap until EmDash ships native plugin events) | Plugin business state or external queues |
| [Inventory](https://github.com/dinkuskit/inventory) | Registry plugin (`@dinkuskit/inventory`) with a separate single-store service still in testing | Physical stock truth, pools and locations, reservations, immutable stock movements and reconciliation (local to the store, not hosted on `dinkuskit.com`) | Pricing, checkout or payments |
| [Coupons](https://github.com/dinkuskit/coupons) | Sandboxed plugin in local development (`@dinkuskit/coupons`, private and unreleased) | Coupon codes, rules, limits and redemptions evaluated with Commerce's coupon rules | Order totals beyond the discount it returns |
| [Shopper Accounts](https://github.com/dinkuskit/accounts) | Sandboxed Registry plugin (`dinkus-accounts` / `@dinkuskit/accounts`) | Shopper email-code sign-in, session tokens, and saved delivery address and phone per store | Merchant `dinkuskit.com` accounts, order records, or storefront page UI |
| [Reviews](https://github.com/dinkuskit/reviews) | Sandboxed Registry plugin (`dinkus-reviews`) | Buyer ratings, moderation and review requests | Order records, shopper accounts, or storefront `/review` page rendering |
| [Signifyd](https://github.com/dinkuskit/signifyd) | Sandboxed plugin (`@dinkuskit/signifyd`, early preview (alpha)) | Order screening and webhook verification | Checkout totals, payment capture, or order fulfillment |
| [Host](https://github.com/dinkuskit/host) | Store Worker library (`@dinkuskit/host`) | Signed requests, checkout coordination, webhooks and reconciliation inside the store Worker | Storefront design, catalog or payment processing |
| [Template Store](https://github.com/dinkuskit/template-store) | Starter site (`starter/`) | Neutral Astro storefront starter and Cloudflare Workers deploy flow (`pnpm run deploy`) wired to `@dinkuskit/host` | Duplicate product, price or stock authorities, or `@dinkuskit/host` runtime maintenance |
| [Store Scaffolder](https://github.com/dinkuskit/create) | CLI scaffolder (`@dinkuskit/create`) | `npm create @dinkuskit@latest` pinned, zero-patch store scaffolding and local encryption key setup | Runtime store logic or plugin behavior |
| [Pi](https://github.com/dinkuskit/pi) | Experimental Registry plugin (`dinkus-pi`). Live replies need a companion Worker (`@dinkuskit/pi-worker`) and a connected model. | Prompting a connected model and reviewing suggested edits | Direct page publishing, model hosting, or store checkout |
| [Workspace](https://github.com/dinkuskit/workspace) | Project library (`@dinkuskit/workspace`, EmDash plugin unreleased) | Organizing links to resources by project under existing permissions | Linked records or access to the source resources |
| [Canvas](https://github.com/dinkuskit/canvas) | Embeddable npm library (`@dinkuskit/canvas`, EmDash plugin unreleased) | Visual headline edits on a preview, draft comparison, and saving EmDash drafts on a trusted host | Publishing live pages, storefront hosting, or assistant execution |
| [OpenClaw](https://github.com/dinkuskit/openclaw) | Choose one installation of `@dinkuskit/openclaw`, either the sandboxed Registry plugin (`dinkus-openclaw`) or the native integration | Pairing an existing agent and reviewing suggestions in EmDash | Gateway hosting or publishing decisions |
| [DinkusKit Website](https://github.com/dinkuskit/dinkuskit) | Public website and hosted merchant accounts (`dinkuskit.com`) | Public website, documentation, merchant accounts, store identity, consent, and passes for optional hosted services (such as hosted Ship) | Store content, checkout traffic, order data, or shopper sign-in |
| [DinkusGuide](https://github.com/dinkuskit/dinkus-guide) | Read-only documentation guide and evaluation suite | Source-backed read-only answers over pinned DinkusKit and EmDash documentation | Store administration, CMS writes, or live order operations |
| [Bundles](https://github.com/dinkuskit/bundles) | Design stub (`@dinkuskit/bundles`, unreleased) | Planned mix-and-match product extension for Commerce | Core Commerce line graph or checkout lifecycle |
| [Books](https://github.com/dinkuskit/books) | Design stub (`@dinkuskit/books`, unreleased) | Planned bookkeeping, multi-processor reconciliation, and tax-readiness ledger for EmDash sites | Payment processing, checkout, or order management |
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

Assistants should discover what the site supports and consult relevant
guidance as needed. Help people learn through real work and let them skip
or revisit a walkthrough. A practitioner should be able to turn a recurring
task into a tool the team can keep using without the assistant, and choose
whether to share it with the wider community.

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

- **Grow with EmDash.** Help merchants discover EmDash through everyday use.
  Preserve its identity and conventions. Let EmDash own as much of the
  underlying CMS behavior as possible. Use its editing, drafts, permissions
  and publishing first. Document any gap a plugin has to fill.
- **Make self-hosting approachable.** Can someone with a great business idea
  and no interest in infrastructure set up a store, run it and recover from
  mistakes? Keep setup short and repeatable. Merchants must be able to
  run the store from the admin without changing code.
- **Respect merchant authority.** Request only the permissions necessary for
  each capability. Explain them clearly. Keep merchants in control of what is
  accessed, shared, changed and published.
- People and agents use the same durable, permissioned operations.
- A managed product has one stock authority. Missing or unhealthy stock setup
  must not silently become an invented quantity or a fallback ledger.
- Public storefront facts come from their owning systems, not a second copy in
  page content. Page composition never decides the price.
- A successful operation has durable evidence. Retries, unknown outcomes and
  corrections must be understandable without editing data by hand.
- Prove complete workflows on exact source and dependency pins, including
  admin changes, public results, persistence and recovery.

## Direction, not a release claim

Distinguish research, accepted designs and active work. An urgent question
may need research. A finished design can wait. Choose commitments for the
business problems they solve.

[Scope and planning](ROADMAP.md) explains how we select work and preserves
the v1 baseline. Neither document sets a launch date, declares readiness or
authorizes publication or deployment. Propose product contracts in the owning
repository using the [contributor guidance](CONTRIBUTING.md).

---

This document is licensed under the [MIT License](LICENSE-DOCUMENTS.md).
