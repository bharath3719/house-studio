# Architecture Decision Records

One file per decision that is expensive to reverse. Number them in order and never reuse a number.
To change a decision, write a new ADR and mark the old one `Superseded by NNNN`.

| #                                                                   | Decision                                                                                               | Status   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------- |
| [0001](0001-monorepo-with-shared-packages.md)                       | One monorepo, products + shared packages                                                               | Proposed |
| [0002](0002-web-first-typescript-threejs.md)                        | Web-first TypeScript + Three.js for 3D products; Tauri for desktop                                     | Proposed |
| [0003](0003-plan-view-svg-from-plan-model.md)                       | house-studio's 2D plan view is SVG line art from a pure plan model                                     | Proposed |
| [0004](0004-wall-types-in-the-document.md)                          | house-studio wall types are document entities with layers                                              | Proposed |
| [0005](0005-roofs-from-footprints-by-weighted-skeleton.md)          | house-studio roofs follow their footprint, shaped by a weighted straight skeleton                      | Proposed |
| [0006](0006-stairs-and-slab-openings.md)                            | house-studio stairs climb to the next level and cut openings by polygon booleans                       | Proposed |
| [0007](0007-materials-and-finishes.md)                              | house-studio materials are document entities; surfaces get finishes                                    | Proposed |
| [0008](0008-furniture-from-a-parametric-catalog.md)                 | house-studio furniture comes from a parametric catalog of code                                         | Proposed |
| [0009](0009-lighting-sun-sky-and-light-fittings.md)                 | house-studio lighting: the site's sun and sky, and light fittings                                      | Proposed |
| [0010](0010-underlays-and-project-assets.md)                        | house-studio underlays over images kept as content-addressed assets                                    | Proposed |
| [0011](0011-dxf-drawings-as-underlays.md)                           | house-studio DXF drawings as underlays, with layer roles and walls found in them                       | Proposed |
| [0012](0012-imported-models-and-hdri-skies.md)                      | house-studio imported models as GLB assets placed as furniture; HDRI skies                             | Proposed |
| [0013](0013-exports.md)                                             | house-studio exports from the scene and the plan model: glTF, OBJ, PNG, PDF                            | Proposed |
| [0014](0014-onboarding-samples-and-telemetry.md)                    | house-studio onboarding, samples as saved documents, opt-in crash reports and analytics                | Proposed |
| [0015](0015-floor-plan-recognition-in-the-browser.md)               | house-studio floor-plan recognition in the browser by image analysis, reviewed before anything is made | Proposed |
| [0016](0016-reading-room-names-and-scale-from-a-plans-lettering.md) | house-studio room names and the scale read from a plan's lettering, with no OCR library                | Proposed |

## Template

```markdown
# NNNN: <Decision>

- **Status:** Proposed | Accepted | Superseded by NNNN
- **Date:** YYYY-MM-DD

## Context

What forces are at play and why we need to decide now.

## Decision

What we will do.

## Alternatives considered

Each option and why it lost.

## Consequences

What gets easier, what gets harder, what we must watch.
```
