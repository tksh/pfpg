import { SETTINGS_DEFAULTS, URL_PARAMS_EXCLUDED_FROM_ARTWORK } from "constants";
import { renderParamsToSvg } from "libpfpg/render";

export { renderThumbnailUri, svgToDataUri };

// The keys the app owns on top of the library's render settings. A saved work
// does not carry them — they describe the page, not the drawing — but the
// renderer has to know that they are not artwork data.
const APP_STATE_KEYS = [
  ...SETTINGS_DEFAULTS.keys(),
  ...URL_PARAMS_EXCLUDED_FROM_ARTWORK,
];

/**
 * Render a saved work into an SVG data URI.
 *
 * The thumbnail is drawn in the browser from the saved params: no request
 * leaves the page, and the picture is the one the saved work describes, not
 * an image that was uploaded somewhere else.
 *
 * The rendering goes through the same entry point the tests and the OGP
 * endpoint use, so a thumbnail cannot differ from the drawing the same params
 * produce on the page.
 *
 * Throws when the params cannot be decoded: a saved work that cannot be
 * drawn cannot be shown either.
 */
async function renderThumbnailUri(params: string): Promise<string> {
  const svg = await renderParamsToSvg(params, {
    extraStateKeys: APP_STATE_KEYS,
  });
  return svgToDataUri(svg);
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
