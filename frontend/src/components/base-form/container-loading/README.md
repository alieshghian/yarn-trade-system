# Stage 2A — offline loading engine

No UI, graphics, network, database or invoice integration. Stage 1 assets and specifications are unchanged.

## Stage 2B integration

1. Call `createContainerSpec(type, verifiedPayloadKg, specVersion)` from `specs.ts`. It converts the existing Stage 1 JSON meters to integer millimeters; missing payload is an error, never unlimited capacity. Persist the full resolved specification with its version when an integration is approved.
2. Build `CargoItem[]` using stable item/invoice-row IDs. Dimensions are outer package bounds in millimeters; weights are gross kilograms. PALLET bounds and weight **already include its own pallet once**, with the pallet breakdown marked `includedInTotals: true`. Cartons/sacks/bales must not contain pallet metadata. No guessed package dimensions.
3. Call `calculateLoading(spec, items)`. For `invalid-input`, show structured `errors` and do not render a calculated plan. Validation rejects the whole request, including more than 500 physical packages; no partial batch is silently accepted.
4. Render returned `placements` as-is: origin is the **closed rear floor**, X toward the doors, Y across width, Z up. Resolve type/product/supplier/subgroup by `itemId`; `packageId` is the stable JSON tuple `[itemId, oneBasedPackageIndex]`. Do not stretch geometry to fill a bitmap. A Stage 2B geometric renderer requires separate approval.
5. Show every `unplaced` package and its reason. `NO_SPACE` means this heuristic found no remaining candidate, not a proof of infeasibility. Do not silently drop or redistribute these packages.

First-fit tries deterministic corner positions ordered X, then Z, then Y, using permitted orientations in caller order. Cargo is sorted by ascending supplied loading order, descending supplied unloading order, then binary stable ID. Ordered groups occupy disjoint length bands: earlier loading goes deeper, earlier unloading goes nearer the doors. Conflicting orders may leave packages unplaced rather than violate the requested order.

Elevated packages need full footprint support from one package. Every supporting ancestor enforces layer count and cumulative descendant weight; immediate support also enforces allowed package categories. No bridging, tipping through doors, compression, maneuver path, axle loading, friction, securing or unloading simulation. This is an advisory planning algorithm, not loading/safety certification or an optimal bin-packing solver.

Operational ratios use **outer package CBM**, requested and actually placed separately. Ratios are fractions (1 = 100%); mixed cargo sums CBM/category capacity. Missing category capacity gives `unconfigured` and null ratios. Only 40HC carton/sack/pallet capacities come from the existing JSON. BALE, 20GP and 40GP have no invented capacities. Remaining geometric CBM is unused bounding volume, not a guarantee of usable free-space shape. Remaining operational ratio is based on placed cargo and may be negative. Optional 1200/400 mm visual reference bands never affect physical dimensions or candidate points.

## Focused checks

From the repository root:

```text
node --test frontend/src/components/base-form/container-loading/engine.test.mjs
frontend/node_modules/.bin/tsc --noEmit -p frontend/src/components/base-form/container-loading/tsconfig.json
```

`example.json` is a reproducible synthetic input/result pair with one placed and one oversized package. Its payload is a test value, not an equipment limit.

## 2026-11-17 — CBM virtual-section adapter and orthographic views

`blockRegistry.ts` reads the supplied versioned manifest in `assets/v1` and container measurements/capacities from the existing Stage 1 JSON. All five original PNGs are copied unchanged; `blocks.test.mjs` verifies every SHA-256 and byte length. Sack artwork is available for in-container use. The plain carton remains **pending owner approval**; the annotated pallet remains **reference-only**, awaiting a separately approved clean sprite. No image was generated, cropped, stretched, filtered or substituted. Other references are retained but never used as cargo sprites.

`planCargoBlocks({rows, verifiedCargoWidthMm, physical?})` accepts independent commercial CBM rows. Integer-length DP catalogs and a 256-state global beam carry signed longitudinal allocation residuals across rows; up to 50 rows and 500 virtual sections are supported. Candidate alternatives are bounded to the nearest 32 reachable lengths per state plus zero. Scoring minimizes final aggregate length deviation, then summed row deviations, then squared distance from nominal, then favors greater allocated length; fixed ID/order iteration resolves remaining ties. This is a bounded heuristic, not a guaranteed global optimum. Only registry-enabled lengths can be emitted. Missing and excess allocations retain their original commercial rows and explicit deviations.

Virtual section coordinates come from `placeVirtualSections` **inside the existing numeric engine**. It places floor-standing assembled sections rear-to-door, respecting order bands, containment and non-overlap; it does not represent rigid packages entering through the door. The unchanged physical `calculateLoading` checks remain separate. Optional physical inputs produce separate physical-package results and bounding CBM; they do not certify assembly of full-height display blocks. No weight, payload, width or package dimensions are fabricated. Unknown verified cargo width stays null: a clearly labeled length/height-only provisional side view is allowed; top view and visual bounding CBM remain unavailable.

`orthographicTransform` maps millimeters to an adaptive viewport scale, with doors left/rear right. `CargoElevation` consumes the returned coordinates unchanged for side/top views. One original sack sprite is repeated with SVG `preserveAspectRatio="xMidYMax meet"`; its aspect ratio is never forced to the geometry rectangle, so letterboxing can remain. No white separator lines, image filters or clipping masks are added. Carton/pallet areas are labeled CAD geometry bounds, **not substitute artwork**. Three.js, perspective-image calibration and 3D are not implemented.

The existing Laboratory container tab receives the saved demo rows. `invoiceLoadingRows` uses only explicit `row.cbm` and registered packaging, preserving row identities. The existing synthetic grid exposes editable CBM and PALLET alongside CARTON/SACK without changing money calculations. Missing CBM is reported rather than inferred from the former demo package-count coefficient. The operational CommercePage, SQL and APIs are untouched. Width input is transient preview configuration; real physical data is not connected. Independent manual move/copy/remove operations and persistence of a revised loading plan are deferred; selection/details are available without modifying invoice quantities or saved designs.

Focused checks also include `blocks.test.mjs`, `render.test.mjs`, the Stage 2A regressions, the module tsconfig and `tsconfig.integration.json` for the three preview/grid integration components. Renderer tests cover 1/5/30 identical approved sprites, aspect preservation, blocked unapproved artwork, entered CBM/pallet options without changing invoice amounts, and geometry invariance across viewport resolutions and side/top transforms. These are automated module/render checks, not owner visual approval or a live-browser save/reopen certification.
