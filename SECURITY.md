# Security Policy

DinkusKit is pre-release software under active development. We take security
reports seriously and appreciate responsible disclosure.

## Reporting a vulnerability

**Do not open a public GitHub issue, pull request, or discussion** for a
security vulnerability. Public reports must never include exploit details,
credentials, API keys, webhook secrets, customer data, or production
configuration.

Report vulnerabilities privately through **GitHub Security Advisories**:

1. Open the affected repository under `https://github.com/dinkuskit/<repo>`.
2. Go to **Security** -> **Advisories** -> **New draft security advisory**
   (`https://github.com/dinkuskit/<repo>/security/advisories/new`).
3. If the issue spans multiple repositories or you are unsure which repository
   owns it, open a private advisory on
   [`dinkuskit/.github`](https://github.com/dinkuskit/.github/security/advisories/new).

## What to include

Include enough detail for maintainers to verify and fix the issue quickly:

- Affected repository, package name, and version or commit SHA
- Concrete reproduction steps (verified by a human, not raw scanner output)
- Demonstrated security impact and affected boundary (sandbox, auth, payment
  proof, webhook verification, secrets, etc.)
- Suggested fix or mitigation, if you have one

## Pre-release expectations

Because DinkusKit is pre-release:

- There is no bug bounty program or formal response SLA.
- Maintainers triage verified private reports on a best-effort basis and will
  coordinate a fix before public disclosure.
- Please allow reasonable time to investigate and release a fix before sharing
  details publicly.
