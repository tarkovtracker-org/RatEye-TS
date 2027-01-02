export {
  artCoarsePx,
  artFinePx,
  BADGE_BAND_PX,
  cellFeatures,
  featureShape,
  FEATURE_VERSION,
  TEMPLATE_SLOT_PX,
  TEXT_BAND_PX,
  textHeight,
  textWidthFor,
  type CellFeatures,
} from './features.js';
export { matchLabel, type LabelMatch, type LabelTemplate } from './label.js';
export { detectGrid, type GridCell, type GridDetection, type RgbImage } from './grid.js';
export {
  addCatalogIcon,
  addTemplate,
  createIconIndex,
  matchCell,
  type CatalogIcon,
  type CellMatch,
  type IconIndex,
  type IconTemplate,
  type TemplateFeatures,
} from './matcher.js';
export { recognizeRegion, type RegionRecognition } from './recognize.js';
export type { ObservedBackgroundColor, ScanContext } from './background.js';
export { matchSeasonLabel } from './matcher.js';
