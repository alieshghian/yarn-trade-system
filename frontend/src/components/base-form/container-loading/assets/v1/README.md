# Global Trade — cargo asset handoff v1

This package contains **real files from this conversation**, not recreated art. The approved sack visual is cropped pixel-for-pixel from the user's accepted five-block image, with no generative edit. The original accepted five-block source is included for comparison. The pallet image reflects the accepted two-tier, six-sack-layer-per-tier look but includes dimension annotations and is **reference-only until a clean sprite is separately approved**. The carton visual is **only a plain-carton candidate, not owner-approved**; do not use a logo-bearing carton from the mixed infographic as the asset.

## Integration instructions

1. Read ASSET_MANIFEST.json and verify SHA-256 hashes on arrival and in regression tests.
2. Preserve these original image files unchanged. Make any transparent background/mask derivatives as separate files; do not mutate master images, and request visual approval if needed.
3. For the sack use `SACK_APPROVED_SINGLE_13_LAYERS.png` as a cropped **single-column image with exactly 13 sacks**. Reference `SACK_APPROVED_FIVE_BLOCKS_REFERENCE.png` to check appearance. Cropping is defined in manifest.
4. `PALLET_APPROVED_TWO_TIERS_6_LAYERS_EACH.png` is the accepted pallet visual but contains arrows and dimension labels: do NOT render these labels inside the shipping container; propose a clean derivative without changing sacks and request owner acceptance.
5. Obtain approval for a clean plain CARTON master before locking carton artwork. The candidate is not a 30cm-calibrated asset.
6. The asset pixel widths do NOT encode 380/390/... or 1100/... mm in 3D. Geometry remains canonical integer mm in source code. No image scaling can establish physical load feasibility.
7. Width and weight must come from verified cargo data; leave unset otherwise. All physical checks must remain independent of the display-block representation.
8. For valid 40HC length-only examples: 40×300 = 12000mm, 30×400=12000mm, 10×1200=12000mm, and 2×300+3×400+2×1200=4200mm. Remaining length for 12000 cases: 32mm. These do not validate door clearance, load paths, payload or width.
9. Keep smaller lengths closer to rear within compatible unloading groups, favor nearby sizes, and carry signed allocation residual across all invoice rows without changing commercial CBM.
10. Start with a narrow inspection of the current local checkout and use the existing Stage 2A engine; do not replace it with a new, incompatible engine.
