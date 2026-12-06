# 0001: One monorepo, products + shared packages

- **Status:** Proposed
- **Date:** 2026-12-01

## Context

We plan to build several top-tier products over time, starting with a 3D house builder. Many will share heavy foundations: a 3D engine layer, geometry, file import/export, a design system, a document/undo model, auth and billing. Rebuilding those per product would waste most of our effort and let quality drift between products.

## Decision

- One repository. Products live in `products/<codename>/`; shared code lives in `packages/<name>/` as `@keystone/*`.
- Tooling: **pnpm workspaces** for dependencies, **Turborepo** for cached, incremental builds and tests.
- Products never import from each other. Shared code is promoted into `packages/` when a second product needs it, or when it is clearly product-agnostic.
- Each package has a public API, tests and a README. Breaking changes update all consumers in the same change.

## Alternatives considered

- **Repo per product:** clean boundaries, but shared code needs publishing and versioning, and cross-product changes become multi-repo coordination. Too slow at our size.
- **Nx instead of Turborepo:** more features (generators, module boundary lint rules), more configuration. Turborepo is simpler; we can enforce boundaries with ESLint rules.

## Consequences

- Easier: reuse, atomic cross-cutting changes, consistent tooling and quality bar.
- Harder: CI must stay fast as the repo grows (rely on Turborepo caching and affected-only runs); access control is repo-wide.
- Watch: packages turning into a dumping ground. Keep each one focused with a clear owner.
