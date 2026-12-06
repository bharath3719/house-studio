# Idea backlog

Every product idea starts here. Copy the template, fill in what you know, and leave the rest blank.
Status: `Idea` → `Exploring` → `Greenlit` (gets a `products/` folder) → `Parked`.

---

## Template

```markdown
### <Product name> (`<codename>`)

- **Status:** Idea
- **One-liner:** What it does, for whom, in one sentence.
- **Problem:** What hurts today and who feels it.
- **Who it's for:** Primary user. Secondary user.
- **Top-tier bar:** The category leader we must match or beat, and on what.
- **Wedge:** The one thing we do clearly better.
- **Reuses from packages/:** Which shared foundations it leans on.
- **Big risks:** Technical, market, legal.
- **Notes:**
```

---

## Ideas

### 3D House Builder (`house-studio`)

- **Status:** Greenlit, planning
- **One-liner:** Build top-tier 3D houses in the browser, from scratch or by importing plans, CAD, BIM and 3D files.
- **Problem:** Easy home planners are shallow and can't import real plans. Pro tools (Revit, ArchiCAD, Chief Architect) are expensive, slow to learn and desktop-bound.
- **Who it's for:** v1: homeowners planning a build or renovation, and interior designers. Later: small builders, and architects for early concepts.
- **Top-tier bar:** Ease of Planner 5D, precision of Chief Architect, visuals close to Lumion/Twinmotion.
- **Wedge:** Import anything (photo of a floor plan, PDF, DXF, IFC, 3D models) and get an _editable_ parametric house in minutes.
- **Reuses from packages/:** Founds most of them: ui, engine-3d, geometry, file-io, doc-model.
- **Big risks:** Floor-plan recognition accuracy, DWG licensing, geometry robustness, browser performance on large models.
- **Docs:** [products/house-studio](../products/house-studio/README.md)

### Your next idea

_Add it here with the template above._

---

## Spin-offs the 3D foundation would make cheap

Suggestions only, not commitments. Each reuses most of what house-studio builds.

- **Interior design and furniture AR:** room-level design, brand catalogs, view-in-your-room on phones.
- **Renovation estimator:** model-driven bill of materials and cost estimates for contractors.
- **Landscape and garden designer:** site, terrain, planting, decks and pools.
- **Real-estate 3D listings:** turn listing floor plans into walkable 3D tours.
