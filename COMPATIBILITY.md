# DinkusKit compatibility matrix and role reference

This document tracks verified compatibility across DinkusKit plugins, runtime
helpers, and storefront starters on [EmDash](https://github.com/emdash-cms/emdash).
It is a living developer reference pinned to exact source commits and release tags.

> **Installation does not imply compatibility.** Installing two plugins in the
> same EmDash site does not mean their routes, contracts, permissions, cron
> jobs, or storefront pages are wired together. Use the status labels and
> pinned evidence in this table to see what is actually verified.

## Status labels

Every row and claim in this matrix uses one of five labels:

| Label | Meaning |
| --- | --- |
| `documented` | Described in repository docs, manifests, or contracts; not exercised in this snapshot. |
| `simulated` | Exercised with synthetic stand-ins, unit fixtures, or mock providers. |
| `tested locally` | Verified against real EmDash, sandboxed plugin execution, or a local runtime using synthetic site data. |
| `released` | A published release tag or artifact exists. Release alone does not prove cross-plugin compatibility. |
| `unknown` | Not yet verified at these pins. |

## Scope

- **Included:** Commerce, Payments, Ship, Inventory, Coupons, Accounts, Reviews, Courier, Email, Host (`@dinkuskit/host`), and Template Store (`@dinkuskit/template-store`).
- **Deferred:** Tax and Bundles are intentionally deferred and excluded from this snapshot.

## Pinned source snapshot

Snapshot date: `2026-12-29`

| Component | Repository | Pinned `main` SHA | Package version | Latest GitHub release | EmDash target | Default in `starter/`? |
| --- | --- | --- | --- | --- | --- | --- |
| Commerce | [`dinkuskit/commerce`](https://github.com/dinkuskit/commerce) | `5a42af61` | `0.10.0` | `v0.10.0` (`2026-12-25`) | `1.8.0` | Yes (npm, `sandboxed`) |
| Payments | [`dinkuskit/payments`](https://github.com/dinkuskit/payments) | `5c834326` | `0.7.0` | `v0.7.0` (`2026-12-25`) | `1.8.0` | Yes (npm, `sandboxed`) |
| Ship | [`dinkuskit/ship`](https://github.com/dinkuskit/ship) | `72ad8f99` | `0.5.0` | `v0.5.0` (`2026-12-25`) | `1.8.0` | No (Registry or paired env) |
| Inventory | [`dinkuskit/inventory`](https://github.com/dinkuskit/inventory) | `ff7212ff` | `0.1.1` (`main` is +5 commits ahead) | GH/tag: `v0.1.1` (`b3bd6f0b`, `2026-12-26`) | `1.8.0` | No (root `package.json` pins demo SHA `11c317bf` for `apps/proof` only; excluded from `starter/`) |
| Coupons | [`dinkuskit/coupons`](https://github.com/dinkuskit/coupons) | `d00be1ff` | `0.0.0` (private) | none | `1.7.1` | No (local paired env only) |
| Accounts | [`dinkuskit/accounts`](https://github.com/dinkuskit/accounts) | `6b52db2c` | `0.2.0` (`main` adds breaking `#16`) | GH: `v0.1.0` (`2026-11-23`); tag/Registry: `v0.2.0` (`80cd7f2d`, `2026-12-14`) | `1.8.0` (`requires >=1.7.1`) | No (`/account` redirects to `/track-order`; npm unpublished) |
| Reviews | [`dinkuskit/reviews`](https://github.com/dinkuskit/reviews) | `8490d6ae` | `0.2.0` | `v0.1.0` (`2026-11-23`) | `1.7.1` | No (Registry or paired env; `/review` page exists) |
| Courier | [`dinkuskit/courier`](https://github.com/dinkuskit/courier) | `7da19fa3` | `0.2.3` | `v0.1.0` (`2026-11-22`) | `1.8.0` (`>=1.4.0 <2`) | Yes (npm library) |
| Email | [`dinkuskit/email`](https://github.com/dinkuskit/email) | `3982c48e` | `0.2.3` | `v0.1.0` (`2026-11-23`) | `1.8.0` | Yes (npm, `sandboxed`) |
| Host | [`dinkuskit/host`](https://github.com/dinkuskit/host) | `281bb260` | `0.1.0` | tag: `v0.1.0` (`5d4b2421`; no GH Release) | `1.8.0` | Yes (npm library, `^0.1.0`) |
| Template Store | [`dinkuskit/template-store`](https://github.com/dinkuskit/template-store) | `ccb55979` | `0.0.0` / starter `0.1.0` | none | `1.8.0` | Storefront starter |
| Org Docs | [`dinkuskit/.github`](https://github.com/dinkuskit/.github) | `a800bae9` | — | — | — | Documentation & CI |

### Registry IDs used by `@dinkuskit/host`

Because EmDash isolates sandboxed plugins and assigns opaque `r_...` runtime IDs
derived from `SHA-256(publisher DID + "\n" + slug)`, `@dinkuskit/host` routes
requests using fixed reviewed IDs in `src/contract.ts` rather than display slugs:

| Key | Stable Registry slug | Stable runtime ID | Beta runtime ID |
| --- | --- | --- | --- |
| `commerce` | `dinkus-commerce` | `r_gshdrqaldna3r7sn` | `r_fjzjvld3ssb4j63o` |
| `payments` | `dinkus-payments` | `r_3brsc2on3bu673rn` | `r_sffx6l4z6mpqliki` |
| `ship` | `dinkus-ship` | `r_ehdlg5cxkb3ffqvr` | `r_nhb4yqdnowdmkxyu` |
| `email` | `dinkus-email` | `r_u4r5iuhb2q7onxac` | — |
| `tax` *(deferred)* | `dinkus-tax` | `r_mzfpqg3qrtx5yhul` | — |
| `coupons` | `dinkus-coupons` | `r_7cua2iofljiwi4na` | — |
| `inventory` | `dinkus-inventory` | `r_vtchg6pu25oczbt6` | — |

`accounts` and `reviews` are **not** listed in `@dinkuskit/host` `src/contract.ts`
at `281bb260`.

## Compatibility matrix

### Core checkout and fulfillment workflows

| Workflow / pair | Status | Works alone? | Initiator | State & permission owner | Data exchanged | Optional requirements | Missing-plugin behavior | Tested combination, evidence, date, owner, recheck |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Commerce ↔ Host** (`checkout/host`, `checkout/session`, `checkout/financial-event`, `checkout/addons/start`, `fulfillment`, optional `checkout/cancel`) | `documented` / `released` (`commerce v0.10.0`) | Commerce manages products, prices, cart rules, orders, and receipts without Host, but its public start route cannot verify payment readiness. Host requires Commerce + Payments for live checkout. | Storefront server pages, webhook route, or minute cron calling Host (`startCheckout`, `settleCheckout`, `health`). | **Commerce** owns products, prices, cart state, orders, and payment-state authority. **Host** derives one proof key from `EMDASH_ENCRYPTION_KEY` and enforces an allowlisted route table (`src/contract.ts`) with a 30-call bridge budget (`27` work + `3` reserve). | Private POST routes (refuse signed-in callers) with signed host proof key; checkout start/session/settlement/financial-event payloads and optional `checkout/cancel` capability route. | `EMDASH_SITE_URL` (`https://` origin for return URLs), `EMDASH_ENCRYPTION_KEY`, optional `dinkusMcp()` read-only tools. | Without Commerce under the expected Registry ID, `host.health()` returns `COMMERCE_MISSING` and new checkouts close. | Pins: `commerce 5a42af61` (`0.10.0`), `host 281bb260` (`0.1.0`). Evidence: `host` `src/contract.ts`, `README.md`; `commerce` `emdash-plugin.jsonc`. Date: `2026-12-29`. Owner: `dinkuskit/host` & `dinkuskit/commerce`. Recheck on: `HOST_CONTRACT`, route table, or EmDash sandbox changes. |
| **Payments ↔ Host ↔ Commerce** (`settlement/start`, `verify`, `webhook`, `reverse`, `reconcile`, `ack`, optional `cancel`/`submit`) | `documented` / `released` (`payments v0.7.0`, `commerce v0.10.0`) | Installed Payments still requires Commerce in this release. (A unit-tested internal standalone helper exists in `payments` source, with no standalone route or admin screen.) | Shopper checkout via Host, provider webhooks at `/webhooks/payments/stripe` or `/webhooks/payments/authorize-net`, or minute cron. | **Payments** owns encrypted merchant processor keys (Stripe or Authorize.net, one at a time), provider API calls (`network:request` to `api.stripe.com`, `api.authorize.net`, `apitest.authorize.net`), webhooks, attempts, ledger, and operations. **Commerce** remains sole order-paid authority. | Signed proof key; payment attempt/settlement status; optional Authorize.net `AcceptUI.js` opaqueData descriptors via `settlement/submit`. Events unacknowledged until Commerce accepts them. | `EMDASH_ENCRYPTION_KEY`, merchant Stripe or Authorize.net credentials. | New checkouts close when Payments is missing, unconfigured, or proof keys mismatch; already-captured payments still reconcile when connectivity returns. | Pins: `payments 5c834326` (`0.7.0`), `host 281bb260` (`0.1.0`), `commerce 5a42af61` (`0.10.0`). Evidence: `payments` `emdash-plugin.jsonc` & `README.md`; `host` `src/contract.ts`. Date: `2026-12-29`. Owner: `dinkuskit/payments` & `dinkuskit/host`. Recheck on: processor adapter, `AcceptUI.js`, webhook, or proof-key changes. |
| **Ship ↔ Host ↔ Commerce** (`sync`) | `documented` / `released` (`ship v0.5.0`, `commerce v0.10.0`) | Ship connects to `ship.dinkuskit.com` on its own (`dinkuskit.com`, `ship.dinkuskit.com`), though intake targets Commerce orders. Commerce operates without Ship using manual tracking. | Minute cron via Host (`sync`, 25s timeout) and merchant actions on **Store > Shipments** / **Shipping settings**. | **Hosted Ship service** owns label data, quotes, purchases, and cancellations (plugin keeps `storage: {}`). **Commerce** owns order status and fulfillment tracking fields. | Private `POST sync` handoff of paid orders to Ship and bought labels/tracking back to Commerce (`ship-sync-v1`). | `DINKUS_PAIRED_SHIP_DIR` for local mounting or Registry install; Ship connection credentials. Note: current Registry listing is sandbox labels only (not valid postage). | Without Ship installed or connected, merchants mark orders shipped manually in Commerce with carrier and tracking number. | Pins: `ship 72ad8f99` (`0.5.0`), `host 281bb260` (`0.1.0`), `commerce 5a42af61` (`0.10.0`). Evidence: `ship` `emdash-plugin.jsonc` & `README.md`; `host` `src/contract.ts`. Date: `2026-12-29`. Owner: `dinkuskit/ship` & `dinkuskit/host`. Recheck on: `ship-sync-v1`, `SHIP_STORE_IDS`, or live-postage changes. |
| **Host ↔ Template Store** (wiring, Registry IDs, webhooks, cron, MCP) | `documented` | Template Store starter provides storefront pages, theme tokens, and EmDash config, but relies on Host + mounted plugins for checkout and order routes. | Astro middleware/pages, `/webhooks/payments/[provider]`, Cloudflare Worker `scheduled()` cron, and EmDash `/_emdash/api/mcp`. | **Template Store** owns storefront UI, routes, and deploy config (`wrangler` generated by `build:registry`). **Host** owns runtime contract glue and optional read-only MCP plugins (`dinkus-host-catalog`, `dinkus-host-orders`). | `createStoreServices` request-scoped context; `PLUGIN_IDS`; `dinkusMcp()` granting Editor/Admin read-only catalog/orders tools without PII (names, emails, phones, addresses, tracking, payment details excluded). | Node 24, pnpm 11, Cloudflare Workers Paid + D1/R2 for deploy, `EMDASH_SITE_URL`, `EMDASH_ENCRYPTION_KEY`. | Missing required npm pins fail `publishedPluginDir()` version check; missing `DINKUS_WRANGLER_CONFIG` fails Cloudflare build. | Pins: `template-store ccb55979`, `host 281bb260`, `emdash 1.8.0`. Evidence: `starter/package.json`, `starter/astro.config.mjs`, `starter/scripts/lib/store-plugins.mjs`, `host` `README.md`. Date: `2026-12-29`. Owner: `dinkuskit/template-store` & `dinkuskit/host`. Recheck on: EmDash major/minor upgrade, `dinkusMcp()` changes, or plugin pin bumps. |

### Optional plugin workflows

| Workflow / pair | Status | Works alone? | Initiator | State & permission owner | Data exchanged | Optional requirements | Missing-plugin behavior | Tested combination, evidence, date, owner, recheck |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Inventory ↔ Host ↔ Commerce** (`holds/pin`, `holds/release`, managed SKU ledger) | `tested locally` (`inventory ff7212ff` SQLite ledger) · `released` (`inventory v0.1.1`) · `documented` (contract mismatch) | Inventory plugin exposes admin `/inventory` and raw `GET store-proof` via `dinkuskit.com` / `inventory.dinkuskit.com`. Commerce handles unmanaged manual availability without Inventory. | Host capability check (`holds/pin`, `holds/release`) and admin **Inventory** page. **Live checkout reserve/release transport is not yet wired.** | **Inventory** owns ledger pools, locations, immutable movements, and reservations (`available === onHand - reserved - outgoingTransferCommitted`). **Commerce** owns catalog items, prices, and unmanaged manual availability. | `host` expects `CAPABILITY_ROUTES.inventory = ["holds/pin", "holds/release"]`; current `dinkus-inventory` plugin and hosted Worker expose **neither** HTTP checkout reserve/release nor `holds/pin`+`release`. See [Inventory integration details](#inventory-integration-details). | `dinkus-inventory` Registry install or paired build; Inventory service connection (`connectionSession`). `template-store` root `package.json:93` pins `11c317bf` for `apps/proof` only; `starter/` excludes `@dinkuskit/inventory`. | Unmanaged stock skips Inventory. Disabled inventory (`REGISTRY_BUILD = true`, starter default) compiles out managed-stock/Pack paths and rejects `manageStock: true`. Mounted plugin without hold doors sets `inventoryHolds = false` and Commerce `pinnedHolds = false`. Unavailable configured provider fails closed (`availability-unavailable`, `sellable: false`). | Pins: `inventory ff7212ff` (`+5` ahead of `v0.1.1` `b3bd6f0b`), `commerce 5a42af61` (`v0.10.0` `2a5f39e6`), `host 281bb260` (`v0.1.0` `5d4b2421`), `template-store ccb55979`. Evidence: disposable local SQLite last-unit proof `6/6` pass (`Node 24.22.1`); live Commerce+Payments+Inventory HTTP checkout not run (missing routes & Registry build strips managed stock). Date: `2026-12-29`. Owner: `dinkuskit/inventory`, `dinkuskit/host`, `dinkuskit/commerce`. Recheck on: reserve/release HTTP transport, `holds/pin`+`release` alignment, or next `inventory` release. |
| **Coupons ↔ Host ↔ Commerce** (`holds/pin`, `holds/release`, add-ons door) | `documented` (`0.0.0`, unreleased) | Coupons plugin keeps local coupon definitions, holds, uses, and guesses (`capabilities: []`, no network host), though redemption requires Commerce checkout and Courier news. | Store checkout code asking Coupons and forwarding to Commerce `checkout/addons/start`; Host capability doors (`holds/pin`, `holds/release`); Courier delivering paid news. | **Coupons** owns discount rules, limits, holds, and redemptions. **Commerce** owns final prices, totals, and re-checking every line. | Discount answers submitted to Commerce's add-ons door; optional pinned-hold calls (`holds/pin`, `holds/release`); Courier paid-order event to record uses. | Paired local build in `template-store` (`resolvePairedCouponsDir`), not mounted by default; Courier timer. | Checkout proceeds without coupon codes. | Pins: `coupons d00be1ff` (`0.0.0`, EmDash `1.7.1`), `host 281bb260` (`1.8.0`), `commerce 5a42af61` (`1.8.0`), `template-store ccb55979`. Evidence: `coupons` `emdash-plugin.jsonc` & `README.md`; `host` `src/contract.ts`. Date: `2026-12-29`. Owner: `dinkuskit/coupons`. Recheck on: first release tag, EmDash `1.8.0` bump, or checkout-addon wiring. |
| **Accounts ↔ Email ↔ Template Store ↔ Commerce** (shopper sign-in, saved address) | `tested locally` (`accounts 6b52db2c` plugin) · `simulated` (cross-plugin gaps) · `released` (`v0.1.0` GH / `v0.2.0` Registry) · `documented` (wiring gaps) | Accounts plugin installs cleanly on EmDash `>=1.7.1` with **Shopper accounts** admin page (`email:send` only), but adds **no storefront pages** and has **no npm package** (`E404`). | Storefront server pages calling `sign-in/start`, `sign-in/verify`, `session`, `sign-out`, `account` via HTTP or `handlePluginApiRoute`. | **Accounts** owns hashed 6-digit codes, 30-day sessions, send limits, one delivery address, and phone number. **Storefront** sets `challenge`/`session` cookies (`Max-Age` `600`/`2592000`). **EmDash** owns admin users (separate from shoppers) and email transport. **Commerce** owns catalog, cart, checkout, orders, and guest `orders/lookup` (no `accounts` dependency). | `x-dinkus-accounts-session` header, `challenge`/`code`, `formToken`, and Commerce-shaped `delivery` address (`name`, `line1`, `line2?`, `city`, `region?`, `postalCode`, `country`). | Configured EmDash email sender (`Settings > Email`); storefront `/account` and sign-in pages (not yet wired in `template-store`). `dinkus-email` is **not** a transport; Accounts calls EmDash `ctx.email.send()` directly. | Installing Accounts alone leaves `template-store` `starter/src/pages/account.astro` redirecting `302` to `/track-order` (guest order lookup). Missing email sender returns `EMAIL_UNAVAILABLE` with guest checkout fallback. | Pins: `accounts 6b52db2c` (note: `package.json` still `0.2.0` after breaking `#16`), `email 3982c48e`, `commerce 5a42af61`, `host 281bb260`, `template-store ccb55979`. Evidence: unit `40/40`, workerd/D1 `14/14`, bundle `12,899 B` (`118,173 B` headroom), simulated gap checks `5/5`. Browser storefront UI not run (no pages in starter). Date: `2026-12-29`. Owner: `dinkuskit/accounts` & `dinkuskit/template-store`. Recheck on: `accounts 0.3.0`/npm publish, `host` `PLUGIN_IDS` addition, storefront `/account` PR, or checkout prefill wiring. |
| **Commerce ↔ Courier ↔ Email** (`order.paid`, `order.shipped`, `order.tracking_updated`, `cart.left`) | `documented` / `released` (`email v0.1.0`, `courier v0.1.0`; npm `0.2.3`) | Email plugin offers **Store emails** admin page (`email:send`, `users:read`, `media:read`, `media:bytes:read`), styling, and sample send without Courier. Courier is a stateless Worker library. | Cloudflare Worker `scheduled()` cron running `courierScheduled()` about once a minute; Email scheduler sending up to 10 queued emails/minute. | **Commerce** owns orders and outbox events (held 60s before dispatch). **Courier** owns no state (stopgap until native EmDash plugin events). **Email** owns delivery state (`courier:state` KV bookmark, `emails` queue, privacy-preserving masking). **EmDash** owns configured sender (Cloudflare Email or SMTP). | `POST courier/inbox` (private, refuses signed-in callers) delivering `order.paid`, `order.shipped`, `cart.left`; `GET logo` public route. | EmDash `Settings > Email` sender. Abandoned cart emails require **SMTP** (Cloudflare sender blocks marketing with `MARKETING_BLOCKED`). Manual `sandboxed: [...]` mounts need explicit `senders` map (`SENDER_UNMAPPED` otherwise). | Without Courier or sender, orders still succeed; notifications wait or are handled separately. Unknown handoff outcomes do not auto-retry (prevents duplicates). | Pins: `commerce 5a42af61` (`0.10.0`), `courier 7da19fa3` (`0.2.3`), `email 3982c48e` (`0.2.3`), `template-store ccb55979`. Evidence: `courier` `README.md`, `email` `README.md` & `emdash-plugin.jsonc`. Date: `2026-12-29`. Owner: `dinkuskit/courier` & `dinkuskit/email`. Recheck on: native EmDash plugin events, `order.tracking_updated` payload changes, or sender guard updates. |
| **Reviews ↔ Courier ↔ Email ↔ Template Store** (`order.shipped` intake, `/review`, `rating`, `list`) | `documented` / `released` (`reviews v0.1.0`) | Reviews provides **Reviews** admin page, rating rules, `GET rating`, and `GET list` with zero network host (`email:send` only). Requires Courier + Commerce `order.shipped` to collect buyer reviews. | Courier delivering `order.shipped` to `POST courier/inbox`; buyers opening emailed `/review` link; storefront/feeds reading `GET rating` and `GET list`. | **Reviews** owns reviews, ratings, shipped intake queue, and stop list. **Commerce** owns orders/shipments. **Template Store** owns `/review` route (`starter/src/pages/review.astro`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`). | `order.shipped` event (`orderId`, shipped date, buyer email/name, products); public read-only `GET rating?product=<id>` and `GET list?product=<id>&cursor=<cursor>`. | Commerce `>=0.9.0`, Courier cron, EmDash email sender, and Reviews installed (Registry or paired build via `DINKUS_PAIRED_REVIEWS_DIR`). | Without Reviews, `template-store` `/review` responds that the link does not work and storefronts omit ratings. | Pins: `reviews 8490d6ae` (`0.2.0`, EmDash `1.7.1`), `courier 7da19fa3`, `email 3982c48e`, `template-store ccb55979`. Evidence: `reviews` `emdash-plugin.jsonc` & `README.md`; `template-store` `starter/src/pages/review.astro`. Date: `2026-12-29`. Owner: `dinkuskit/reviews` & `dinkuskit/template-store`. Recheck on: EmDash `1.8.0` bump, next `reviews` release, or storefront rating display updates. |

### EmDash platform boundaries affecting all plugins

| Constraint | Status | Impact | Source |
| --- | --- | --- | --- |
| **No plugin-to-plugin calls in sandbox** | `documented` | Every cross-plugin flow must go through `@dinkuskit/host`, `@dinkuskit/courier`, or storefront server routes. | `host` `README.md`, `courier` `README.md` |
| **Bundle size & file limits** | `documented` | EmDash CLI limits each decompressed file to **128 KiB (131,072 bytes)**, entire bundle to **256 KiB (262,144 bytes)** and **20 files**. Pilot target for `commerce` and `payments` `backend.js` is **120 KiB (122,880 bytes)** leaving an 8 KiB reserve. | `CONTRIBUTING.md` |
| **30-call sandbox budget per route** | `documented` | `@dinkuskit/host` reserves `3` of `30` host-bridge calls (`27` work + `3` reserve). Accounts cleanup caps at `26` calls per 15-minute run. | `host` `src/contract.ts`, `accounts` `README.md` |
| **Opaque Registry IDs vs `sandboxed: [...]`** | `documented` | Plugins mounted in `sandboxed: [...]` have no `_plugin_state.registry_slug` row; Courier requires an explicit `senders` map and Host requires mounting under `PLUGIN_IDS`. | `courier` `README.md`, `host` `README.md` |
| **Static `collections` list for `editorPanels` with draft read/patch** | `tested locally` *(EmDash `1.8.0` / `plugin-cli@0.13.9`)* | Post-install custom collections cannot dynamically gain `draft: { read, patch }` editor panels; only statically declared collections do. | `emdash-plugin.schema.json` (EmDash `1.8.0`) |

## Inventory integration details

Verified at `dinkuskit/inventory` `ff7212ff` (`+5` commits ahead of `v0.1.1`
`b3bd6f0b`, including `#121` and `#122`), `dinkuskit/commerce` `5a42af61`
(`v0.10.0` `2a5f39e6`), `dinkuskit/host` `281bb260` (`v0.1.0` `5d4b2421`), and
`dinkuskit/template-store` `ccb55979` (`2026-12-29`, Node `24.22.1`):

### Ledger vs available-to-sell semantics

- **Conservation invariant** (`documented`, `tested locally`):
  `available === onHand - reserved - outgoingTransferCommitted`
  (`inventory/service/src/domain/opening-balance.ts:104-137`).
- **`reserve`** increments `reserved` and decrements `available` (`onHand`
  unchanged).
- **`stock.pack`** decrements **both** `onHand` and `reserved` (`available`
  unchanged, `version` bumped; `stock-reservation/execute.ts:241-257, 680-725`).
- **`stock.deliver`** is status-only (`packed -> delivered`; balances and
  `version` unchanged; `stock-reservation/execute.ts:965-987`).
- **Storefront availability**
  (`commerce/src/features/storefront-availability/resolve.ts:199-247`) resolves
  single-location `available` from `readSkuStock`. Any missing config/provider
  or schema mismatch fails closed to `availability-unavailable`
  (`sellable: false`).

### Actual routes and contract mismatch

- **`dinkuskit/inventory` EmDash plugin** (`src/plugin.ts:1531-1559`,
  `emdash-plugin.jsonc:1-18`): exposes **only** `admin` (`/inventory` Block UI)
  and `store-proof` (`GET`, public raw). Zero `holds/pin` or `holds/release`
  routes exist.
- **`dinkuskit/inventory` hosted Worker**
  (`service/src/cloudflare/hosted-worker.ts:165-185`) and `InventoryPool` DO
  (`worker.ts:85-330`): expose `/v1/locations`, `/v1/skus`, `/v1/skus/register`,
  `/v1/stock`, `/v1/stock/opening/*`, `/v1/stock/adjust/*`, `/v1/stock/pack`,
  `/v1/receipts`, `/v1/transfers`, and `/v1/stock/transfers`. **Zero** HTTP
  reserve/release/cancel/expire endpoints exist for checkout.
- **`dinkuskit/host`** (`src/contract.ts:20,83`, `src/handshake.ts:238-259`,
  `src/checkout-start.ts:329-376`): expects
  `CAPABILITY_ROUTES.inventory = ["holds/pin", "holds/release"]` on
  `dinkus-inventory`. Mounting the current plugin sets `inventoryHolds = false`,
  reports missing `"inventory:holds/pin+release"`, and sets Commerce
  `pinnedHolds = false` (disabling `canSupersede()`).
- **`dinkuskit/commerce`**: the library build (`REGISTRY_BUILD = false`)
  retains `resolveInventory`, `resolveAvailabilityProvider`, and
  `createInventoryPackTransport` (`POST /v1/stock/pack`), but
  `resolveHostCheckoutServices()` (`src/features/checkout/host-services.ts:53-62`)
  does **not** wire `resolveInventory` or `resolveAvailabilityProvider`. The
  Registry/sandbox build (`REGISTRY_BUILD = true`,
  `src/shared/registry-build.ts:1-10`) strips managed-stock, reserve/release,
  and Pack paths.
- **`dinkuskit/template-store` (`ccb55979`)**: root `package.json:93` pins
  commit `11c317bf` only for `apps/proof` (`MemoryInventoryStore`);
  `starter/package.json` omits `@dinkuskit/inventory` and
  `starter/scripts/lib/starter-archive.mjs:252` explicitly excludes it from
  exported starter archives.

### Three-state contrast

| State | Status | Observed / documented behavior |
| --- | --- | --- |
| **Unmanaged stock** (`mode: "unmanaged"`) | `documented` | Reads `catalogManualAvailability`; skips Inventory entirely (`resolve.ts:309-323`, `quote.ts:45-46`). |
| **Disabled inventory** (`REGISTRY_BUILD = true`, starter default) | `documented` | Managed items return `availability-unavailable`; `manageStock: true` is refused (`MANAGE_STOCK_UNAVAILABLE`, `v1-stock-admission.ts:43,61-62`); reserve/release/Pack compiled out; unmounted plugin skips `inventoryHolds` check (`handshake.ts:239`). |
| **Unavailable configured provider** (`mode: "managed"`, `status: "active"`, missing/throwing) | `documented` / `tested locally` (port mismatch) | Storefront returns `availability-unavailable` (`sellable: false`); checkout stays in `reserving`/`releasing` (fail-closed, never substitutes a local ledger; `orchestrate.ts:421-444`); mounted plugin without hold doors sets `inventoryHolds = false` and `pinnedHolds = false`. |

### Disposable last-unit local SQLite proof (`ff7212ff`, `6/6` pass — `tested locally`)

1. **Reserve → pack → deliver:** `pack` moves `onHand: 1→0`, `reserved: 1→0`,
   `version: 2→3`; `deliver` is status-only (`v3`). Post-pack and post-deliver
   releases are rejected (`reservation_already_packed` /
   `reservation_already_delivered`).
2. **Competing checkouts (`Promise.all`) for last unit:** exactly 1 `reserved`
   and 1 `rejected` (`insufficient_available`); cross-site release rejected
   (`command_id_conflict`).
3. **Cancellation / expiry:** advancing the clock by `+24h` does **not**
   auto-release (no TTL/expiry sweep; also noted in
   `docs/implementation/checkout-inventory.md:40-41,55-56`). Explicit release
   restores `available = 1`, permanently fences the operation
   (`checkout_released`), and allows a new checkout to succeed.
4. **Retries / idempotency:** exact reserve/release replays return identical
   `reservationId`/`receiptId`; mutated replay is rejected
   (`command_id_conflict`); release-before-reserve permanently fences
   (`checkout_released`).
5. **Whole-basket atomicity & fail-closed rejections:** mixed `1 + 0` basket
   leaves zero partial holds; `allowBackorders: true` rejected
   (`unsupported_backorder_policy`); unregistered SKU (`sku_not_registered`);
   archived location (`location_not_active`); binding mismatch (`rejected`).
6. **Normalized SKU ticket order (`#122`):** trimmed caller basket order is
   preserved.

- **Not run:** full `inventory/service` spec runner (dependencies not installed
  in read-only snapshot) and live Commerce + Payments + Inventory HTTP/sandbox
  checkout (blocked by missing reserve/release routes, unwired
  `resolveHostCheckoutServices`, and `REGISTRY_BUILD = true` stripping managed
  stock).

### Earliest unsupported step and smallest next proof

- **Earliest unsupported step:** checkout reserve/release transport between an
  EmDash storefront and `dinkuskit/inventory`.
- **Owning repo:** `dinkuskit/inventory` — expose the frozen reserve/release
  contract over hosted Worker HTTP and align plugin `holds/pin` + `holds/release`
  versus Host-to-Worker HTTP with `dinkuskit/host` and `dinkuskit/commerce`,
  then cut a release including `#121`/`#122`.
- **Smallest next proof:** one local Miniflare/`workerd` round-trip binding
  `InventoryPool` DO reserve/release to `createInstalledCheckoutHandlers`
  (`REGISTRY_BUILD = false`) with a synthetic payment stub before changing
  `template-store/starter`.

## Shopper accounts integration details

Verified at `dinkuskit/accounts` `6b52db2c`, `dinkuskit/commerce` `5a42af61`,
`dinkuskit/host` `281bb260`, `dinkuskit/template-store` `ccb55979`, and
`dinkuskit/email` `3982c48e` (`2026-12-29`, Node `24.22.1`, EmDash `1.8.0`):

### Release and version drift (`dinkuskit/accounts`)

| Artifact / ref | EmDash target | Status | Key difference |
| --- | --- | --- | --- |
| GitHub Release `v0.1.0` (`03543c16`, `2026-11-23`) | `1.5.0` | `released` | Latest GitHub Release object (no GH Release exists for `v0.2.0`). |
| Git tag & Registry `v0.2.0` (`80cd7f2d`, `2026-12-14`) | `1.7.1` | `released` | Adds bodyless `sign-out` and resend rollback fix; **no** `challenge` or `send_limits`. |
| `main` (`6b52db2c`) | `1.8.0` (`requires >=1.7.1`) | `tested locally` | `package.json` still reads `0.2.0` despite breaking `#16` (`6e63616`): requires browser-bound `challenge` on `sign-in/verify`, adds `send_limits` (`5/hr`, `20/day` per email; `30/hr`, `100/day` per IP), and adds `*/15 * * * *` bounded cleanup (`<=26` calls). |
| Open PR `#18` (`fdc28268`) | — | `documented` | Copy/docs-only update to **Shopper accounts** banner and `docs/registry-listing/installation.md` clarifying that storefront pages and **Settings > Email** are required. Same `0.2.0` runtime behavior. |
| npm `@dinkuskit/accounts` | — | `unknown` (unpublished) | Returns `E404`; not yet published to npm. |

### Storefront shoppers vs EmDash admin users

- **Storefront shoppers** live in plugin-private `shoppers` and `sessions`
  tables, authenticate via emailed 6-digit codes, and send
  `x-dinkus-accounts-session` on public uncached (`no-store`) routes.
- **EmDash admin users** use EmDash's own `users` table (`content:edit_any`,
  `role >= 40` in `accounts` `src/admin.ts:5,12`). `admin` rejects `null`,
  roles `10–30`, and `editor-panel`, allowing `admin-page` only for roles
  `40`/`50`.
- **`dinkuskit/email` is a peer consumer, not a transport.** Accounts calls
  EmDash `ctx.email.send()` directly. The Cloudflare sender guard in
  `template-store` (`starter/src/features/store-email/cloudflare-email.ts:21-35`)
  blocks abandoned-cart marketing emails only, not shopper sign-in codes.

### Local verification results

- **`tested locally` (`accounts 6b52db2c`):** `typecheck` pass; Registry bundle
  pass (`12,899 B` decompressed, `118,173 B` headroom under 128 KiB); unit
  tests `40/40` pass; real `workerd`/D1 runtime tests `14/14` pass.
- **`simulated` (in-process contract checks, `5/5` pass):** no order-history
  route exists; missing email sender returns `EMAIL_UNAVAILABLE` with guest
  checkout fallback; `sign-in/verify` without `challenge` fails closed
  (`CODE_INVALID`, `tries: 0`); valid `challenge` + code yields a 30-day
  site-bound hashed session, saves Commerce-shaped `delivery` + `phone` with
  `formToken`, and bodyless `sign-out` revokes immediately; admin role checks
  isolate shoppers from EmDash staff.
- **Not run:** browser storefront sign-in/account/checkout UI (no storefront
  pages in `template-store`), live external email delivery, and direct pull of
  the Registry `0.2.0` tarball.

### Gaps by repository

- **`dinkuskit/accounts`:** `package.json:3` remains `0.2.0` after breaking
  `#16`; no GitHub Release for `v0.2.0`; npm package unpublished; `src/admin.ts:18`
  and `docs/registry-listing/installation.md:1-3` on `main` imply ready sign-in
  (addressed in open PR `#18`); `src/account.ts:9,23,28` validates US
  `region`/ZIP more loosely than `commerce`
  `src/features/checkout-contact/index.ts:171`; past-orders list is deferred
  (`docs/CHARTER.md:36-42`).
- **`dinkuskit/template-store` (`ccb55979`):** does not install or mount
  `accounts` (`starter/package.json:29-48`,
  `starter/scripts/lib/store-plugins.mjs:13-17`); `starter/src/pages/account.astro:4`
  redirects `302` to `/track-order`; header/menu link `/track-order` only;
  checkout SSR does not prefill from `accounts`;
  `starter/docs/registry-git-build.md:83-84` refers to admin auth sign-in links,
  not Accounts 6-digit codes.
- **`dinkuskit/host` (`281bb260`):** `PLUGIN_IDS` (`src/contract.ts:13-21`) has
  no `dinkus-accounts` entry.
- **`dinkuskit/commerce` (`5a42af61`):** intentionally isolated from shopper
  accounts; provides guest `orders/lookup` (`src/features/orders/lookup.ts:15`)
  only, with no shopper order-history route.

### Smallest safe path to a functional shopper journey

1. Merge `dinkuskit/accounts#18`, bump `accounts` (`0.3.0`) for breaking `#16`,
   and publish a GitHub Release, updated Registry artifact, and initial npm
   package.
2. Add `dinkus-accounts` to `PLUGIN_IDS` in `dinkuskit/host`.
3. Add optional SSR `/account` (`HttpOnly; SameSite=Lax` challenge and session
   cookies, `formToken`, bodyless sign-out) and fail-open `/checkout` prefill
   in `dinkuskit/template-store` while keeping `/track-order` guest fallback.
4. Verify end-to-end in a local EmDash `1.8.0` + `workerd`/D1 store using local
   mail capture.

## Component and role reference

These compact role definitions keep public architecture discussions consistent
across EmDash sites, DinkusKit plugins, optional host glue, and optional agent
tooling.

| Component / role | Responsibility |
| --- | --- |
| **EmDash** | Environment and permissions boundary (CMS, content, drafts, roles, plugin sandbox, email sender, MCP endpoint). |
| **Provider** | Owns rules, authoritative data, and actions for its domain (for example, Commerce for prices/orders, Payments for processor charges, Inventory for managed stock). |
| **Resource** | The concrete thing being viewed, organized, or acted on (a product, order, draft entry, media item, or project link). |
| **MCP tool** | A single typed, permissioned operation exposed over `/_emdash/api/mcp` (such as `dinkus-host-catalog__dinkus_catalog_list`). |
| **Docs** | Explain concepts, boundaries, setup, and verified status for humans and agents. |
| **Skill** | Shares reusable procedural know-how without granting extra authority. |
| **Pi extension** | Adds agent capabilities inside an existing assistant harness. |
| **Pi Durable** | Persists long-running agent work across turns and restarts. |
| **Pi** | Assists conversationally within the user's own permissions. |
| **Workspace** | Organizes related work across resources and plugins into projects. |
| **Canvas** | Visual creation and spatial exploration of storefront or site work. |
| **Host** | Trusted coordination layer inside the store Worker (`@dinkuskit/host`) connecting sandboxed plugins over allowlisted private routes. |
| **People** | Supply purpose, judgment, approval, and final authority. |

## Optional EmDash capability convention

When plugins, host integrations, or assistants expose optional capabilities
through standard EmDash conventions (`capabilities`, `editorPanels`, MCP tool
grants, and permissioned plugin API routes), treat the four goals below as
**acceptance goals — not a promise of current availability**:

1. **Open an authorized resource without changing it.** Verify the caller's
   current permission against the owning provider at open time. Viewing or
   inspecting a linked resource must be read-only and must not mutate state,
   publish content, or create hidden copies.
2. **Progressive disclosure.** Start read-only and minimal. Reveal advanced
   configuration, optional integrations, or write controls only when the site
   supports them and the user has the required role and capability grant. Never
   fabricate defaults or pretend an unavailable capability is empty.
3. **Separate effects and explicit review.** Keep reading, drafting, proposing,
   approving, applying, and publishing distinct. Operations with real-world or
   irreversible effects (payments, postage, sending email, publishing content,
   deleting data) require explicit permission checks and review gates.
4. **Independent plugins.** Each plugin should be useful standalone, declare only
   the capabilities and hosts it actually needs, keep one source of truth, and
   be removable without taking the merchant's content or completed work with it.

## Maintaining this matrix

Update `COMPATIBILITY.md` in a focused documentation PR whenever:

- A pinned release or `main` commit changes for a covered plugin, Host, Courier,
  or Template Store.
- A private route, capability door, Registry ID, or EmDash sandbox constraint
  changes.
- A workflow moves between status labels (for example, `documented` →
  `tested locally` or `released`).
- A previously `unknown` cell gains reproducible evidence, or a gap is closed.

For every row update, include:

1. Exact commit SHAs (8+ hex chars) and package/release versions.
2. One of the five status labels (`documented`, `simulated`, `tested locally`,
   `released`, `unknown`).
3. What works alone, what failed or stayed untested, and any missing-plugin
   behavior.
4. Evidence date, owning repository, and the concrete condition that triggers a
   recheck.
5. Public-safe facts only — never credentials, customer records, private URLs,
   or internal operational paths.
