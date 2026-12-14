# Contributing to DinkusKit

Start with the [vision](VISION.md), [scope and planning](ROADMAP.md), and the
owning repository's current contributor instructions and product contracts.
Small fixes can stay small; a settled decision does not need a new design
discussion every time it is implemented.

## Choose one place for the conversation

Use issues for actionable bugs and tasks, and also for meaningful ideas or
unsettled product questions. Search existing issues, proposals and pull
requests first. This repository uses issues; follow a component's established
Discussions or proposal process when it provides one.

File component-specific questions in that component's repository. Use
[this repository's issues](https://github.com/dinkuskit/.github/issues) for
organization-wide product principles or questions with no clear component
owner. Give a cross-repository decision one primary record and link its
implications from other repositories. Avoid creating copies of the same
question or a separate decision queue.

Explain the business need, what is already known, the decision still needed,
and relevant evidence. Say whether you are proposing an idea, recording an
accepted design, or taking on active work. An open idea or accepted design is
not automatically a commitment to implement it.

## Use research to answer a question

Bring relevant upstream documentation, observed behavior or experiments to a
specific product or technical decision. State what the evidence establishes
and what remains uncertain. A documented API, a replayed scenario and a live
observation establish different things; none alone proves DinkusKit's behavior.

Research may support adapting an idea, keeping an existing approach, deferring
a decision or declining a feature. Do not turn every discovery into a ticket
or copy another product's backlog. Keep public proposals original and safe to
share; exclude credentials, private business data and private research records.

When a decision remains unclear, link the unresolved question and the evidence
to its primary record. A later relevant design discussion can pick it up.
Usually let unrelated discoveries wait for that discussion instead of
expanding a release in progress.

## Make the result reviewable

Keep changes focused, follow the owning repository's checks, and explain the
result and its limits. Separate what is proposed, implemented, tested and
available to users. For behavior changes, show appropriate proof against the
actual source revision, including failure recovery when relevant.

Preserve existing human approval boundaries for publishing, deployment,
production changes and external actions. A contribution or merged pull request
does not itself authorize them.

## Narrow WHAT / Unconstrained HOW

DinkusKit keeps user- and operator-facing scope (**WHAT**) deliberately small
and runs autonomous optimization, verification, and internal improvements
(**HOW**) freely behind frozen contracts and read-only correctness oracles.

### Hard Admission Gate on WHAT (5 Binary Checks)

Default **NO** to any added or altered merchant-, integrator-, or
operator-facing surface (UI screen/control, setting, CLI flag, environment
variable, public API route/field, wire format, or operator-visible schema).
Merge only when all 5 checks are **YES**:

1. **Evidence of Need:** A linked public issue shows recurring friction or a
   cash, payment, or inventory correctness risk.
2. **Subtract First:** Proven it cannot be solved by deleting, collapsing, or
   fixing an existing screen, workflow, or default.
3. **Zero-Config / Minimum Delta:** Works safely out of the box with zero new
   required settings or knobs; every added surface element is necessary.
4. **Explicit Bounded State & Compatibility:** Finite explicit states; retained
   workflows and rollback/migration recovery paths are tested.
5. **Maintainer Admission:** Explicit maintainer approval of this exact surface
   delta is recorded in `.grilltrack/ledger.json` (and `FEATURE_MAP.md` when
   user- or operator-visible).

### Middle-Ground Rules

- **New shipped config flag or env knob for an optimization:** **Reject by
  default.** Benchmark both paths and hardcode the winner. Any knob exposed to
  operators (even hidden or default-off) **is WHAT**.
- **Purely internal schema or index migration:** **HOW** when it requires zero
  operator steps, creates zero payload diff, and is safe under mixed-version
  deploys and retries.
- **Deleting a screen, setting, or knob (Subtraction):** **Fast-track WHAT**
  (prove retained workflows still pass, provide the transition path, and obtain
  maintainer approval).

### Unconstrained HOW — PDI Route Packet

`HOW`-only PRs do not edit `.grilltrack/ledger.json` and require no mandatory
YAML forms or new CI jobs. Use this packet for bounded optimization loops and
verify mechanically that `git diff` touches **zero** declared read-only oracle
or fixture paths:

```markdown
# PDI Route Packet: <Title>

## 1. Frozen WHAT (Immutable Contract & Boundary)
- **Editable Scope:** `<allowed paths/modules>`
- **Frozen Surface:** Zero changes to public APIs, CLI/env flags, UI flows, wire formats, or operator-visible schemas.
- **State / Invariant Contract:** `<explicit state-machine, property invariants, or precision/compatibility bounds>`

## 2. One Scalar Metric & Ambitious Anchor
- **Primary Metric:** `<single scalar + unit, up or down>` | **Command:** `<deterministic command>`
- **Baseline -> Anchor -> Keep Threshold:** `<B>` -> **`<10x-style PDI anchor>`** | **Keep iff:** `<predeclared repeatable win>` (never make `10x` a hard CI gate).
- **Budget:** `<time or N trials>`

## 3. Hard Anti-Gaming Correctness Oracle (Read-Only Paths)
- **Read-Only Oracle/Fixture Paths:** `<exact paths>` *(keep/revert harness MUST mechanically verify `git diff` touches ZERO of these paths)*.
- **Gate Command (must exit 0):** `<unit + conformance/invariant + negative/retry/concurrency checks>`
- **Held-Out Check:** `<seed or fixture outside inner tuning loop>`

## 4. Forbidden Tactics
- No editing/weakening oracle, benchmark, or fixture files; no new config flags/fallback soup; no silent precision/validation/security cuts; no secrets or private data in public output.

## 5. Keep / Revert / Stop / Escalate
- **Keep** iff oracle exits `0`, zero read-only path edits, metric beats keep threshold repeatably, and complexity stays flat or drops.
- **Revert** immediately on oracle failure, noise wash, or dead scaffolding.
- **Stop & Escalate** at budget exhaustion or if a `>2x` win requires changing `WHAT` (propose the surface change separately; never widen scope mid-run).
```
