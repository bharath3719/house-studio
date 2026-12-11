# Sample projects

The projects the Start dialog offers (ADR 0014). Each is a saved house-studio document, `<id>.json`, with a
640 × 360 thumbnail, `<id>.webp`, and a card in `index.ts` (name, facts, description, the view it opens in and
whether the 3D view shows its sun). Opening one replaces the project as one undo step. Each document is its own
chunk, loaded only when it's opened.

Samples are built, never written by hand: a Playwright run draws each one the way a person would, so a sample is
always something the editor makes, in the current schema.

| Sample         | Built by                                                        |
| -------------- | --------------------------------------------------------------- |
| `family-house` | `e2e/demo-m2.spec.ts`: the M2 demo house, the first floor named |
| `city-flat`    | `e2e/sample-flat.spec.ts`                                       |

## Rebuilding them

After a change that alters what the editor saves (a schema version, a commit hook, the furniture catalog), or a
change to a sample's run, from `products/house-studio/apps/web`:

```sh
pnpm exec vite build
WRITE_SAMPLES=1 PW_CHANNEL=chrome pnpm exec playwright test sample-flat demo-m2
pnpm exec vite build
WRITE_SAMPLES=1 PW_CHANNEL=chrome pnpm exec playwright test sample-thumbnails
```

The first run writes the documents (one entity a line, so changes diff well). The second, after a build that
has them in, opens each through the Start dialog and writes its thumbnail from a full HD PNG export; the camera
for each is in `e2e/sample-thumbnails.spec.ts`. Without `WRITE_SAMPLES` the builders are ordinary tests (the M2
demo) or skip (the flat and the thumbnails).

`samples.test.ts` checks that every card has a document and that each document is whole: rooms match walls,
walls match their types, furniture and materials are known, and no imported files are needed. Keep a sample's
facts true when its run changes: the project panel shows its rooms' area.

## Adding one

1. Write a spec that builds it and ends with `writeSample(page, { id, name })` (`e2e/samples.ts`).
2. Add its camera to `e2e/sample-thumbnails.spec.ts` and its card to `index.ts`. Ids are permanent: usage events
   name samples by them.
3. Rebuild as above.
