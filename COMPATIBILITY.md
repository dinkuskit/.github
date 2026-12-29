# Which DinkusKit tools work together?

If you’re starting with [Template Store](https://github.com/dinkuskit/template-store),
you already have Commerce, Payments and Store Email. The starter also includes
two libraries. **Host** coordinates checkout inside your store’s Worker.
**Courier** delivers events between plugins on a schedule.

For a first order, configure Payments and check that Host reports checkout
open. You can sell to guests, track shipments manually and set availability
on a product without adding the other plugins.

## Checkout and fulfillment

| Goal | Starting point | Requirements | If something is missing | Evidence |
| --- | --- | --- | --- | --- |
| Build a storefront | Use the starter’s pages and theme. | The starter mounts pinned plugin builds and configures Host for EmDash. | A missing or mismatched required build stops setup. Check the starter’s lockfile. | [Starter configuration](proof/commerce-compatibility-20261229/PROOF.md#starter) |
| Take an order | Commerce manages products, prices, carts and orders. | Host checks Commerce and Payments before starting checkout. | You can keep editing products if Payments is absent. New card checkouts stay closed. | [Checkout contract](proof/commerce-compatibility-20261229/PROOF.md#checkout) |
| Accept cards | Configure Stripe or Authorize.net in Payments. | Payments verifies provider events. Host passes the result to Commerce, which marks the order paid. | An unconfigured processor or mismatched signing keys blocks new checkout. | [Payment contract](proof/commerce-compatibility-20261229/PROOF.md#checkout) |
| Ship a paid order | Record a carrier and tracking number in Commerce. | To try labels, connect Ship and run Host’s scheduled sync. | Without Ship, keep using manual tracking. Hosted labels are for testing only. They carry no postage. | [Shipping contract](proof/commerce-compatibility-20261229/PROOF.md#checkout) |

[Host’s local tests](proof/commerce-compatibility-20261229/PROOF.md#checkout)
covered Commerce 0.10.0, Payments 0.7.0 and Ship 0.5.0 on EmDash 1.8.0.

## Stock, discounts and shopper accounts

| Goal | Starting point | Requirements | If something is missing | Evidence |
| --- | --- | --- | --- | --- |
| Reserve the last unit | Inventory tracks stock by location through its service. | Managed checkout needs a Commerce build that supports stock and matching reservation routes in Host and Inventory. | The starter uses manual availability. In a managed build, an unavailable provider blocks the sale. | [Local ledger tests](https://github.com/dinkuskit/inventory/blob/b426458b12338e6115aa53d003ee93c517af45fb/docs/checkout-compatibility.md) |
| Apply a discount code | Define offers in a development build of Coupons. | The checkout passes a discount to Commerce. Courier delivers paid orders so Coupons can count uses. | Without Coupons, checkout works without codes. Try codes with a separate local build. | [Development setup](proof/commerce-compatibility-20261229/PROOF.md#discounts) |
| Let shoppers sign in | Accounts handles email codes and saved addresses. | Supply sign-in pages, an EmDash email sender and a way to use the saved address at checkout. | Installing Accounts alone leaves the starter’s `/account` redirect to guest order tracking in place. | [Local plugin tests](https://github.com/dinkuskit/accounts/blob/3081235c4dddf50c196b5ef57a6e20f9a8b12427/docs/checkout-compatibility.md) |

**Before you promise reserved stock or saved addresses**, check the integration.
The Inventory tests cover the ledger.
The Accounts tests cover the plugin in a local EmDash sandbox. Neither test
establishes a complete shopper journey in the starter.

## Messages and reviews

Configure the site’s sender under **Settings → Email**. Accounts and Reviews
use that sender directly. Store Email handles a different job, turning order
and cart events into messages.

| Goal | Starting point | Requirements | If something is missing | Evidence |
| --- | --- | --- | --- | --- |
| Send order updates | Commerce records order events. | Courier delivers them to Store Email, which uses the site sender. | Orders can succeed without email. Check the schedule and sender before promising delivery. | [Delivery contract](proof/commerce-compatibility-20261229/PROOF.md#messages) |
| Remind shoppers about carts | Commerce records abandoned carts. | Enable cart reminders in Store Email with Courier and SMTP. | The Cloudflare sender blocks marketing mail. Transactional messages can still use it. | [Sender limits](proof/commerce-compatibility-20261229/PROOF.md#messages) |
| Collect buyer reviews | Reviews stores ratings and lets staff moderate submissions. | Courier delivers shipped orders. Reviews emails buyers a link to the storefront’s `/review` page. | Without Reviews the starter omits ratings and review links won’t open a form. | [Review workflow](proof/commerce-compatibility-20261229/PROOF.md#messages) |

## Check your versions

This guide covers the [December 29, 2026 source snapshot](proof/commerce-compatibility-20261229/PROOF.md).
Contract and setup links describe how the components connect. Local test links
name the behavior exercised. Check your installed versions before relying on a
pairing. Tax and Bundles are outside this comparison.

See [component ownership](VISION.md#clear-ownership) for where to contribute
and [optional agent integrations](docs/agent-capabilities.md) for how to
expose an operation to an assistant.
