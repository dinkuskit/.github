<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/dinkuskit/.github/main/profile/assets/banner-dark.jpg">
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/dinkuskit/.github/main/profile/assets/banner-light.jpg">
    <img alt="DinkusKit — Open-source plugins, libraries, and store tools for EmDash" src="https://raw.githubusercontent.com/dinkuskit/.github/main/profile/assets/banner-dark.jpg" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://dinkuskit.com">Website</a> &middot;
  <a href="https://dinkuskit.com/docs">Docs</a> &middot;
  <a href="https://github.com/dinkuskit/.github/blob/main/VISION.md">Vision</a> &middot;
  <a href="https://github.com/dinkuskit/.github/blob/main/ROADMAP.md">Scope &amp; Planning</a> &middot;
  <a href="https://github.com/dinkuskit/.github/blob/main/COMPATIBILITY.md">Compatibility</a> &middot;
  <a href="https://github.com/dinkuskit/.github/blob/main/CONTRIBUTING.md">Contributing</a>
</p>

**Start with a website. Build a business. Create the tools that make it yours.**

DinkusKit is a collection of open-source tools for [EmDash](https://github.com/emdash-cms/emdash).
Start with one task, like revising a headline or taking your first order.

## Work on a site

You can use each of these without a store.

| Try this | Start here |
| --- | --- |
| Ask for a shorter headline and review the suggestion | [Pi](https://github.com/dinkuskit/pi) · [Try a headline](https://dinkuskit.com/docs/developers/pi) |
| Group published pages for the next issue of a magazine | [Workspace](https://github.com/dinkuskit/workspace) · [See a sale project](https://dinkuskit.com/docs/developers/workspace) |
| Compare wording on a page and save a draft | [Canvas](https://github.com/dinkuskit/canvas) · [Preview a mobile headline](https://dinkuskit.com/docs/developers/canvas) |
| Connect your agent and gateway to the EmDash editor | [OpenClaw](https://github.com/dinkuskit/openclaw) |

Pi is experimental and available in the EmDash Registry. Live replies need a companion Worker and a model connection.
Workspace and Canvas are available as npm libraries. You can try their unreleased EmDash plugins locally.

## Run a store

[Create](https://github.com/dinkuskit/create) sets up a store from [Template Store](https://github.com/dinkuskit/template-store), an Astro starter.
[Host](https://github.com/dinkuskit/host) runs inside your Cloudflare Worker and coordinates checkout across plugins.

| What you need | Where to look |
| --- | --- |
| Products, cart and orders | [Commerce](https://github.com/dinkuskit/commerce) |
| Card payments through Stripe or Authorize.net | [Payments](https://github.com/dinkuskit/payments) with Commerce |
| USPS rates and test labels for paid Commerce orders | [Ship](https://github.com/dinkuskit/ship) with a shipping service. Hosted Ship runs in a sandbox. |
| Stock counts and movements | [Inventory](https://github.com/dinkuskit/inventory) with a separate service, still in testing |
| Shopper sign-in and saved addresses | [Accounts](https://github.com/dinkuskit/accounts) with storefront sign-in pages and an email sender |
| Order updates and customer feedback | [Email](https://github.com/dinkuskit/email) and [Reviews](https://github.com/dinkuskit/reviews) need Commerce, Courier and a sender. Reviews also needs a storefront review page. |
| Scheduled delivery of events between plugins | [Courier](https://github.com/dinkuskit/courier), a library for store developers |

[Coupons](https://github.com/dinkuskit/coupons) is in development. [Signifyd](https://github.com/dinkuskit/signifyd) is an early preview (alpha) for fraud screening.
[Bundles](https://github.com/dinkuskit/bundles) and [Books](https://github.com/dinkuskit/books) are design proposals.

## Help build DinkusKit

Start with the [contribution guide](https://github.com/dinkuskit/.github/blob/main/CONTRIBUTING.md)
to find the right repository. For documentation work, see the
[website](https://github.com/dinkuskit/dinkuskit) and [DinkusGuide](https://github.com/dinkuskit/dinkus-guide).
