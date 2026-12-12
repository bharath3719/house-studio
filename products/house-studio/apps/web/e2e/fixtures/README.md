# E2E fixtures

Files the Playwright tests import. Keep them few and small; draw synthetic ones in the test instead when a test only needs some lines.

| File                 | What                                                                                                                                                               | Source                                                                                                                                                                         | Rights                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `usda-plan-7048.jpg` | The page of _Farmhouse plans for minimum budgets: expansible, low in cost, convenient_ (USDA, June 1950): the floor plan of Plan No. 7048, scanned, 2746 × 3568 px | Internet Archive item [`farmhouseplansfo287unit`](https://archive.org/details/farmhouseplansfo287unit), page image `n3`, contributed by the USDA National Agricultural Library | A work of the US government, so in the public domain (17 U.S.C. § 105); the archive lists it as not in copyright |

The M3 demo (`demo-m3.spec.ts`) traces `usda-plan-7048.jpg` into a house, and `recognition.spec.ts` finds its walls with Find walls.

`usda-plan-7048.truth.json` is the plan's ground truth for the recognition benchmark (`benchmark/recognition.test.ts`, ADR 0015), drawn by hand from the scan in its own pixels:

- the scale (the 28' front, from outside face to outside face);
- each wall's centreline with the doors and windows in it, as spans along it;
- boxes to ignore: things a person wouldn't model as walls, such as the fireplace, closet fronts and the porch.

When recognition finds something real that the truth leaves out, fix the truth after checking the scan, not the scoring.
