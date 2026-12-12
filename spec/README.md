# Protocol specification

This folder holds the **specification** of coredano: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

Use it to design a change before writing validators, and to review changes
against: if the code and the spec disagree, one of them is wrong.

## Conventions

- One document per protocol or feature (e.g. `yieldloan.md`). Add new ones next
  to it and list them below.
- Each document describes **actors**, **assets**, **validators** (parameters,
  datum, redeemer, and the rules they enforce), **transactions** (inputs,
  outputs, mint), and the **invariants** the protocol must keep.
- Keep the spec in step with the code: a pull request that changes a validator
  updates its spec in the same change.
- Formal, machine-checked specifications belong to the formal-methods
  component, not here. This folder is the human-readable source of intent.

## Documents

- [`v1.md`](v1.md): **the source of truth for v1**: the product, the state
  machines, the app, the use cases and the build plan. Shapes:
  `docs/v1/INTERFACES.md`; test checklist: `docs/v1/STATE_MACHINES.md`.
- [`yieldloan.md`](yieldloan.md): the YieldLoan protocol reference (actors,
  assets, validators, invariants), in agreement with `v1.md`.
- [`reward-router.md`](reward-router.md): the reward router, a stake script
  that forwards a lender's staking rewards to a fixed address (roadmap; v1's
  per-position stake script covers the same need).
- [`ylpool.md`](ylpool.md): the minimal USDCx pool that lends through the
  peer to peer core (roadmap).
