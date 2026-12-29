# Store integration evidence, 29 December 2026

This is the source record behind the [store compatibility guide](../../COMPATIBILITY.md).
Use it to compare a checkout with the versions below. A manifest version
can stay the same across commits. Verify the actual build before attributing
a behavior to a release.

## Source revisions

| Component | Inspected revision | Version in source |
| --- | --- | --- |
| Commerce | [`5a42af61`](https://github.com/dinkuskit/commerce/blob/5a42af6163dd0ef2511c5730b00ce7b0367a599c/package.json) | 0.10.0 |
| Payments | [`5c834326`](https://github.com/dinkuskit/payments/blob/5c834326896437835b5d4c2ff33c5e9bd8dd5d67/package.json) | 0.7.0 |
| Ship | [`72ad8f99`](https://github.com/dinkuskit/ship/blob/72ad8f992b95bd43c0877a4b6d2191fb767f7e1e/package.json) | 0.5.0 |
| Inventory | [`ff7212ff`](https://github.com/dinkuskit/inventory/blob/ff7212ff71c68fcfd23b2933f771d7312ee81d8a/package.json) | 0.1.1 with later changes |
| Coupons | [`d00be1ff`](https://github.com/dinkuskit/coupons/blob/d00be1fff0713914398d54258706ffba465a6bd0/package.json) | 0.0.0, private |
| Accounts | [`6b52db2c`](https://github.com/dinkuskit/accounts/blob/6b52db2c4467875dc397bb1bf51bda253be1d1d9/package.json) | 0.2.0 with later changes |
| Reviews | [`8490d6ae`](https://github.com/dinkuskit/reviews/blob/8490d6ae82efe7807b0b3e64708f1ac69c719cba/package.json) | 0.2.0 |
| Courier | [`7da19fa3`](https://github.com/dinkuskit/courier/blob/7da19fa3f84de02b2384b3eb0d3257b35acc096b/package.json) | 0.2.3 |
| Store Email | [`3982c48e`](https://github.com/dinkuskit/email/blob/3982c48ed978bd75b983bd310f16618cba194287/package.json) | 0.2.3 |
| Host | [`281bb260`](https://github.com/dinkuskit/host/blob/281bb2604d0ee88a8880a79472c72cd75b6d963e/package.json) | 0.1.0 |
| Template Store | [`ccb55979`](https://github.com/dinkuskit/template-store/blob/ccb559794ee26e27ace5305448d137ba9c789599/starter/package.json) | 0.1.0 starter |

The [original investigation](https://github.com/dinkuskit/.github/blob/2cd23a7bbdae2d852e7c2b8495997e8579ed28d4/COMPATIBILITY.md)
also records release tags, dates, Registry IDs and the full route comparison.
Use the source links below for implementation details. The checks covered
source and local behavior. No live charges, postage, shopper mail or complete
storefront run were part of the documentation pass.

## Starter

[Template Store configuration](https://github.com/dinkuskit/template-store/blob/ccb559794ee26e27ace5305448d137ba9c789599/starter/astro.config.mjs)
uses EmDash 1.8.0. Its [package manifest](https://github.com/dinkuskit/template-store/blob/ccb559794ee26e27ace5305448d137ba9c789599/starter/package.json)
specifies Node 24.15 or later within 24.x, pnpm 11.9.0, exact versions of
Commerce, Payments, Email and Courier, and a range for Host.
[Plugin loading](https://github.com/dinkuskit/template-store/blob/ccb559794ee26e27ace5305448d137ba9c789599/starter/scripts/lib/store-plugins.mjs)
checks versions and built files. For Cloudflare, supply the store’s Wrangler
configuration. A local paired build is a separate setup.

## Checkout

[Host’s contract](https://github.com/dinkuskit/host/blob/281bb2604d0ee88a8880a79472c72cd75b6d963e/src/contract.ts)
lists the accepted plugin IDs and routes. Compare it with the
[handshake](https://github.com/dinkuskit/host/blob/281bb2604d0ee88a8880a79472c72cd75b6d963e/src/handshake.ts) when changing a plugin.
A manual mount under the wrong ID can produce `COMMERCE_MISSING`.
The bridge budgets 27 calls for work and reserves three for finishing a
request. [Registry file budgets](https://github.com/dinkuskit/.github/blob/a800bae9353878151d494355aa0530d15b465383/CONTRIBUTING.md#registry-plugin-release-reserves)
apply separately.

- [Checkout and reconciliation](https://github.com/dinkuskit/host/blob/281bb2604d0ee88a8880a79472c72cd75b6d963e/README.md) coordinate
  Commerce’s cart and order with the payment attempt. Host reports local
  SQLite and workerd tests with EmDash 1.8.0, Commerce 0.10.0, Payments
  0.7.0 and Ship 0.5.0. Recheck required
  routes, proof keys, provider webhooks and the scheduled task on upgrades.
- [Payments](https://github.com/dinkuskit/payments/blob/5c834326896437835b5d4c2ff33c5e9bd8dd5d67/README.md) verifies provider events.
  Its standalone Buy button tests simulated providers. The installed
  checkout still requires Commerce.
- [Ship](https://github.com/dinkuskit/ship/blob/72ad8f992b95bd43c0877a4b6d2191fb767f7e1e/README.md) synchronizes fulfillment and tracking
  with Commerce. The hosted service used a carrier sandbox at this revision.
- [Inventory research](https://github.com/dinkuskit/inventory/blob/b426458b12338e6115aa53d003ee93c517af45fb/docs/checkout-compatibility.md)
  records the six SQLite checks, the missing hold routes and the next test.
  [Commerce’s Registry build](https://github.com/dinkuskit/commerce/blob/5a42af6163dd0ef2511c5730b00ce7b0367a599c/src/shared/registry-build.ts)
  excludes managed stock.
- [Accounts research](https://github.com/dinkuskit/accounts/blob/3081235c4dddf50c196b5ef57a6e20f9a8b12427/docs/checkout-compatibility.md)
  distinguishes the tagged build from later source. The plugin passed 40
  unit tests and 14 local runtime tests. Five simulated checks covered
  additional cases. The [starter page](https://github.com/dinkuskit/template-store/blob/ccb559794ee26e27ace5305448d137ba9c789599/starter/src/pages/account.astro)
  still redirects to order tracking.

## Discounts

[Coupons](https://github.com/dinkuskit/coupons/blob/d00be1fff0713914398d54258706ffba465a6bd0/docs/plugin.md) answers the storefront’s
discount request. Commerce verifies the cart and retains control of totals.
Check the optional hold routes, paid-order delivery and the paired build
when testing another version. The source targeted EmDash 1.7.1. No released
starter pairing was established.

## Messages

[Courier](https://github.com/dinkuskit/courier/blob/7da19fa3f84de02b2384b3eb0d3257b35acc096b/README.md) needs an explicit sender mapping
for manually mounted plugins. Check the mapping and timer if events stop.
[Store Email](https://github.com/dinkuskit/email/blob/3982c48ed978bd75b983bd310f16618cba194287/README.md) handles order and cart events.
[Reviews](https://github.com/dinkuskit/reviews/blob/8490d6ae82efe7807b0b3e64708f1ac69c719cba/README.md) consumes shipped orders and
requests reviews through the site sender. Verify that the
[review form](https://github.com/dinkuskit/template-store/blob/ccb559794ee26e27ace5305448d137ba9c789599/starter/src/pages/review.astro)
is present before enabling invitations.

## Updating the comparison

When a dependency, route or release changes, recheck the affected workflow
with and without its optional plugin. Record the revisions, date, inputs and
result in the owning repository. Link that evidence in the matrix. Keep
simulations, local tests and released behavior distinct.
