import { encodeBase64 } from "@std/encoding/base64";
import { SETTINGS_DEFAULTS, URL_PARAMS_EXCLUDED_FROM_ARTWORK } from "constants";
import { renderParamsToSvg } from "libpfpg/render";
import { resolveRasterSettings } from "libpfpg/settings";
import { extractViewboxValues } from "libpfpg/svg-attrs";
import { type EncodedImage } from "state/image-encoder";
import { rasterizeSvgToPng } from "state/svg-rasterizer";

export {
  applyThumbnail,
  rasterFits,
  renderThumbnail,
  svgToDataUri,
  type Thumbnail,
};

// The keys the app owns on top of the library's render settings. A saved work
// does not carry them — they describe the page, not the drawing — but the
// renderer has to know that they are not artwork data.
const APP_STATE_KEYS = [
  ...SETTINGS_DEFAULTS.keys(),
  ...URL_PARAMS_EXCLUDED_FROM_ARTWORK,
];

/**
 * A drawn thumbnail.
 *
 * `pixelated` is true when `uri` is a low-resolution raster that should be
 * scaled with nearest-neighbor: the callers show it on the `<img>` and cannot
 * tell from the URI alone.
 */
interface Thumbnail {
  uri: string;
  pixelated: boolean;
}

interface ThumbnailDeps {
  /** Replaced in tests so the Wasm rasterizer is not needed. */
  rasterize?: (svg: string, height: number) => Promise<EncodedImage>;
}

// The saved height below which the page's raster is small enough that a
// vector thumbnail would hide the pixel grid. 256 is the setting's default,
// so the common case stays on the cheap SVG path.
const RASTER_THUMBNAIL_MAX_HEIGHT = 255;

// The cell is at most a few hundred pixels wide; a wider raster cannot show
// more detail and only costs memory.
const MAX_RASTER_WIDTH = 1_024;

const THUMBNAIL_CACHE_MAX = 100;
const thumbnailCache = new Map<string, Thumbnail>();

/**
 * Render a saved work into a thumbnail URI.
 *
 * The thumbnail is drawn in the browser from the saved params: no request
 * leaves the page, and the picture is the one the saved work describes, not
 * an image that was uploaded somewhere else.
 *
 * The drawing goes through the same entry point the tests and the OGP
 * endpoint use. `heightPixelSize` is a raster setting and does not change the
 * SVG, so a work saved at a low height is rasterized here to show the same
 * pixel grid the page shows when its link is opened. Above the threshold the
 * SVG is kept: it is downscaled in the cell anyway.
 *
 * Throws when the params cannot be decoded: a saved work that cannot be
 * drawn cannot be shown either.
 */
async function renderThumbnail(
  params: string,
  deps: ThumbnailDeps = {},
): Promise<Thumbnail> {
  // renderParamsToSvg validates this too; reading it here is how the
  // thumbnail knows the height the page would rasterize at.
  const { heightPixelSize } = resolveRasterSettings(
    new URLSearchParams(params),
  );
  const cacheKey = `${heightPixelSize}\u0000${params}`;
  const caching = deps.rasterize === undefined;
  if (caching) {
    const cached = thumbnailCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }

  const svg = await renderParamsToSvg(params, {
    extraStateKeys: APP_STATE_KEYS,
  });
  if (heightPixelSize > RASTER_THUMBNAIL_MAX_HEIGHT) {
    return { uri: svgToDataUri(svg), pixelated: false };
  }

  // A shared item has not passed Stage 2 validation yet, so the width at this
  // height is checked before the rasterizer allocates it.
  const viewbox = extractViewboxValues(svg);
  if (viewbox === null || !rasterFits(heightPixelSize, viewbox)) {
    return { uri: svgToDataUri(svg), pixelated: false };
  }

  try {
    const image = await (deps.rasterize ?? rasterizeSvgToPng)(
      svg,
      heightPixelSize,
    );
    const thumbnail = {
      uri: `data:${image.mimeType};base64,${encodeBase64(image.bytes)}`,
      pixelated: true,
    };
    if (caching) rememberThumbnail(cacheKey, thumbnail);
    return thumbnail;
  } catch (error) {
    // The SVG already drew; losing the cell would be worse than a smooth one.
    console.warn(
      "favorites: cannot rasterize the thumbnail; using the SVG",
      error,
    );
    return { uri: svgToDataUri(svg), pixelated: false };
  }
}

function rememberThumbnail(key: string, thumbnail: Thumbnail): void {
  if (thumbnailCache.size >= THUMBNAIL_CACHE_MAX) {
    const oldest = thumbnailCache.keys().next().value;
    if (oldest !== undefined) thumbnailCache.delete(oldest);
  }
  thumbnailCache.set(key, thumbnail);
}

/**
 * Whether a raster at this height can be shown in the cell.
 *
 * The height alone does not bound the width: a wide artwork can allocate far
 * more pixels than the cell can show. Shared items have not been through Stage
 * 2 validation, so the width is checked before rasterizing.
 */
function rasterFits(
  height: number,
  viewbox: { width: number; height: number },
): boolean {
  return Math.round(height * (viewbox.width / viewbox.height)) <=
    MAX_RASTER_WIDTH;
}

/**
 * Show a thumbnail on an image element.
 *
 * Both the grid and the import preview call this, so the pixelated class
 * cannot drift between them.
 */
function applyThumbnail(image: HTMLImageElement, thumbnail: Thumbnail): void {
  image.src = thumbnail.uri;
  if (thumbnail.pixelated) image.classList.add("is-pixelated");
  else image.classList.remove("is-pixelated");
}

/**
 * Encode an SVG as a data URI.
 *
 * The SVG is percent-encoded rather than base64'd: the result stays readable
 * in the DOM, and the browser decodes it without a round trip.
 */
function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
