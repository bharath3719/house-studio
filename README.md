# Keystone

Home for a portfolio of top-tier software products built on a shared foundation.
Like the keystone of an arch, the shared foundation in `packages/` is the piece every product rests on.

## Products

| Product          | Codename                                          | Status         | One-liner                                                                                                             |
| ---------------- | ------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------- |
| 3D House Builder | [`house-studio`](products/house-studio/README.md) | M2 in progress | Design photoreal 3D houses. Draw from scratch or import floor plans, CAD, BIM and 3D files and get an editable house. |
| _Next idea_      | —                                                 | Idea           | Goes in [docs/IDEAS.md](docs/IDEAS.md)                                                                                |

## Layout

```
products/<codename>/   one folder per product: its docs, apps and product-only code
packages/              shared libraries any product can use (UI, 3D engine, geometry, file I/O, telemetry, auth…)
docs/
  ROADMAP.md           portfolio roadmap: what is now, next, later
  IDEAS.md             idea backlog with a template for new products
  decisions/           Architecture Decision Records (ADRs), numbered
CLAUDE.md              working conventions for Claude Code sessions in this workspace
```

## Getting started

Needs Node 22+ and pnpm (`npm install -g pnpm`).

```sh
pnpm install
pnpm dev      # house-studio editor at http://localhost:5173
pnpm check    # lint, format, typecheck, unit tests, build
pnpm e2e      # end-to-end tests
```

On Windows, keep the repo at a short path (e.g. `C:\dev\Keystone`). Very deep paths break pnpm's and Turborepo's task runners.

## Principles

1. **Top tier or not at all.** Each product should hold up next to the category leader on its core job. Narrow scope beats broad mediocrity.
2. **Share the foundation, not the product.** Anything two products need (3D engine, file import, UI kit, auth, billing) lives in `packages/`. Products never import from each other.
3. **Decide in writing.** Any choice that is expensive to reverse gets an ADR in `docs/decisions/`.
4. **Ship vertical slices.** Each milestone ends with something a real user can use end to end.
5. **Docs stay true.** When scope or a decision changes, the PRD, milestones and ADRs change in the same commit.

## Adding a new product

1. Add it to [docs/IDEAS.md](docs/IDEAS.md) using the template there.
2. When it is greenlit, create `products/<codename>/` with a `README.md` and `docs/PRD.md`. Copy the structure from `house-studio`.
3. Add a row to the table above and an entry in [docs/ROADMAP.md](docs/ROADMAP.md).
4. If it needs something another product already has, move that code into `packages/` first.
