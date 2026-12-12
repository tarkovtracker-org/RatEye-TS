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

The initial implementation comes from TarkovTracker’s stash scanner and includes MIT-licensed code adapted from Cultist Circle. See [LICENSE](LICENSE) and [third-party notices](THIRD-PARTY-NOTICES.txt). Native RatEye is the Windows accuracy reference. Compare both engines on the same labeled screenshots before changing recognition thresholds or adding new matching paths.

Within TarkovTracker, run `pnpm --filter @tarkovtracker/rateye-ts test` and `pnpm --filter @tarkovtracker/rateye-ts build` from the workspace root. In a standalone checkout, run `pnpm install` and `pnpm test`. Run `pnpm pack` in the package directory to produce JavaScript and TypeScript declarations in an installable tarball.
