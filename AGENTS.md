# AGENTS.md

## Commands

- `npm install` once after cloning: it only links the workspaces; there are no external dependencies yet.
- `npm test` runs every package's tests with `node --test`.
- Node 24+ runs `.ts` files directly (type stripping). Node does not type-check.

## Rules for TypeScript here

- Only erasable syntax: no `enum`, no `namespace`, no constructor parameter properties.
- Import with the `.ts` extension.

## Where things are

- `docs/milestones.md`: the build order. Work one step at a time; each step gets `docs/build-log/NN-name.md` with its acceptance card.
- `docs/adr/`: approved design decisions. Read ADR 0001 before adding any table.
