# AGENTS.md

## Commands

- `npm install` once after cloning. Dev-only dependencies: `typescript`, `@types/node`.
- `npm test` runs every package's tests with `node --test`.
- `npm run typecheck` runs `tsc` (no output files). Node runs `.ts` directly but does not check types, so a test can pass with a type error: run both. CI runs both.

## Rules for TypeScript here

- Only erasable syntax: no `enum`, no `namespace`, no constructor parameter properties.
- Import with the `.ts` extension.

## Where things are

- `docs/milestones.md`: the build order. Work one step at a time; each step gets `docs/build-log/NN-name.md` with its acceptance card.
- `docs/adr/`: approved design decisions. Read ADR 0001 before adding any table.
