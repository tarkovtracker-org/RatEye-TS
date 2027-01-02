# RatEye-TS

`@tarkovtracker/rateye-ts` recognizes Escape from Tarkov inventory items from packed, row-major RGB pixels. It runs in a browser worker or another JavaScript runtime and has zero runtime dependencies.

```ts
import {
  addCatalogIcon,
  createIconIndex,
  detectGrid,
  recognizeRegion,
} from '@tarkovtracker/rateye-ts';

const index = createIconIndex();
for (const icon of catalogIcons) addCatalogIcon(index, icon);

const { cells } = detectGrid(image);
const results = cells.map((cell) => ({
  ...cell,
  ...recognizeRegion(image, cell, index),
}));
```

Each catalog icon has an item ID, short name, slot width and height, and decoded grid image. Consumers with precomputed features can load them via `addTemplate`; `FEATURE_VERSION` identifies the feature layout. To rescan an edited region, pass its pixel bounds and slot dimensions directly to `recognizeRegion`.

Candidates are ordered by similarity and include separate artwork and short-name scores. Use the score margin and the available candidates for review. A true `fir` reports a visible Found in Raid checkmark, while false leaves FIR status unknown. A null `stack` means the region is empty or its quantity is unreadable. Hosts own capture, image decoding, catalog retrieval, review, and progress updates.

For optional background evidence, pass `{ backgroundColors }` as the fourth argument to
`recognizeRegion`, where `backgroundColors` is a read-only map of item IDs to upstream
`backgroundColor` strings. A confidently observed dark blue background can put a strong
blue candidate ahead of a yellow candidate on the existing shortlist. Candidates retain
their original similarity scores, and color preserves the order of candidates with the
same tint. Use `backgroundReranked` to require manual review when color separated a blue
candidate from a yellow one, even if similarity already ranked blue first. Do so also when the host uses artwork or label scores on their own. In that case `margin`
is zero. Missing metadata and inconclusive pixels fall back to similarity. Catalog
metadata travels separately from feature vectors, so existing shards can be reused.

Pass `{ lockOverlay: true }` to `recognizeRegion` to check for a centered padlock
and diagonal stripes. This can be combined with `backgroundColors`. For square
slots at least 48 pixels across, a detected overlay sets `result.lockOverlay`
and restores label contrast before matching. The matcher compares visible art
outside the padlock against same-size templates, including rotated ones, using
existing version 2 shards. FIR and quantity use the original pixels. Keep the
usual review rules for ambiguous candidates. A lock alone gives no identity
or confidence bonus. A locked cell gets no second hover-cleaned reading,
because the cleanup would also erase its dimmed label.

Pass `{ iconPlacement: true }` to handle icons the game draws smaller or off-centre compared
with their catalog picture. It applies when the first reading's label fits but its art does not:
the art is rescored over smaller and offset placements of the same cell. Only that item can gain,
and only if its art then matches (0.95) and leads every other item at any placement by 0.2.
`result.iconPlaced` marks such readings. The label score is unchanged. Readings with a weak
label, such as blurred or strongly compressed text, and padlocked cells are left as they were.
Omit the option to retain the original behavior.

The initial implementation comes from TarkovTracker’s stash scanner and includes MIT-licensed code adapted from Cultist Circle. See [LICENSE](LICENSE) and [third-party notices](THIRD-PARTY-NOTICES.txt). Native RatEye is the Windows accuracy reference. Compare both engines on the same labeled screenshots before changing recognition thresholds or adding new matching paths.

Within TarkovTracker, run `pnpm --filter @tarkovtracker/rateye-ts test` and `pnpm --filter @tarkovtracker/rateye-ts build` from the workspace root. In a standalone checkout, run `pnpm install` and `pnpm test`. Run `pnpm pack` in the package directory to produce JavaScript and TypeScript declarations in an installable tarball.

## Label-only matching

`matchLabel(image, rect, templates)` reads only the short name at the top right of a region and
compares it across template widths. Use it for items whose footprint differs from the catalog
picture, and pass only templates of items that can change size. It returns every ID drawn with the
winning label, or nothing when the reading is weak or another label is close. A result is a
suggestion: keep it in manual review.

## Optional second readings

Use `checkDetails` for uncertain cells. It can mask a bright wishlist rim or a rotated label,
compare local artwork gradients, or cross-check the printed word or final digit. A
`corroborated` result applies to the first candidate and only the supplied templates. Check for
missing rivals in the catalog before accepting it. A placed icon needs independent word evidence
and a complete single-slot catalog. Color reranking and padlocks never receive this signal.
Pass `currencyIds` to enable green amounts for known currency items. Incomplete glyphs or
conflicting evidence leave the amount unreadable.

`matchSeasonLabel` reads a separate S1 or S2 suffix on large slots and compares the remaining name
and artwork with the index. The host must verify the document family and map the season to a real ID.
With `detectGrid(image, { clippedBottom: true })`, additional multi-slot rectangles may be proposed
where the viewport cuts off the bottom of a row. Verify their dimensions against art and text.
Recognition reports no FIR evidence or count for these rectangles.
