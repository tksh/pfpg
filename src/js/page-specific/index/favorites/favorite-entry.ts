import { LOCALE_URL_PARAM, UI_CONFIG_DEFAULTS } from "constants";
import { readLastParam } from "common-utils/read-url-params";

export {
  buildRestoreUrl,
  createFavoriteEntry,
  extractFavoriteParams,
  type FavoriteEntry,
  MAX_FAVORITE_PARAMS_LENGTH,
};

/**
 * A saved work.
 *
 * `id` is the canonical image key: 32 hexadecimal characters that identify
 * the drawing rather than the URL text. `params` is the query string the work
 * was saved with, without the leading "?". `ts` is when it was saved.
 */
interface FavoriteEntry {
  id: string;
  params: string;
  ts: string;
}

/**
 * The largest query string a saved work may have.
 *
 * The limit bounds what the browser has to keep and what a restored link may
 * carry. It says nothing about how many works may be saved: there is no limit
 * on that.
 */
const MAX_FAVORITE_PARAMS_LENGTH = 8192;

/**
 * The settings that describe the page rather than the drawing.
 *
 * A saved work is restored into whatever page the reader is on, so the page's
 * own settings are not part of it.
 *
 * `imageFormat` is the one exception among the UI settings: it belongs to the
 * Render tab and says how the output is encoded, so a saved work restores it.
 */
function excludedParamKeys(): Set<string> {
  const keys = new Set<string>([
    ...UI_CONFIG_DEFAULTS.keys(),
    LOCALE_URL_PARAM,
  ]);
  keys.delete("imageFormat");
  return keys;
}

/**
 * The query string of a work: everything except the page's own settings.
 *
 * The text is kept as it was written. The artwork's group keys carry their
 * order in the string, and re-serializing them through `URLSearchParams`
 * would percent-encode characters the codec reads as they are.
 *
 * Throws a `RangeError` when the result is longer than
 * `MAX_FAVORITE_PARAMS_LENGTH` bytes.
 */
function extractFavoriteParams(search: string): string {
  const excluded = excludedParamKeys();
  const query = search.startsWith("?") ? search.slice(1) : search;
  const params = query
    .split("&")
    .filter((part) => part !== "" && !excluded.has(decodeParamKey(part)))
    .join("&");

  if (new TextEncoder().encode(params).length > MAX_FAVORITE_PARAMS_LENGTH) {
    throw new RangeError(
      `Favorite params exceed ${MAX_FAVORITE_PARAMS_LENGTH} bytes`,
    );
  }
  return params;
}

/**
 * The name of a query parameter, as it is written in the query string.
 *
 * A malformed escape sequence is not one of the excluded names, so it is
 * returned as it is rather than failing the whole extraction.
 */
function decodeParamKey(part: string): string {
  const equals = part.indexOf("=");
  const rawKey = equals === -1 ? part : part.slice(0, equals);
  try {
    return decodeURIComponent(rawKey.replace(/\+/g, " "));
  } catch {
    return rawKey;
  }
}

/**
 * Build the record the database stores.
 *
 * The timestamp is the moment of the save, in ISO 8601 UTC with
 * milliseconds, so the list can be ordered by it.
 */
function createFavoriteEntry(
  id: string,
  params: string,
  ts: string = new Date().toISOString(),
): FavoriteEntry {
  return { id, params, ts };
}

/**
 * The URL that opens a saved work.
 *
 * The saved params come first and keep the order they were saved in: the
 * artwork's group keys are numbered by the position they appear at, so the
 * text must not be rebuilt from a map. The page's own settings follow, so the
 * work opens in the reader's language and in the panel they were looking at.
 *
 * `imageFormat` is left out on purpose: a saved work carries the format it
 * was saved with, and the reader's current format must not override it.
 *
 * The result is a query string only. The link is a normal navigation, so the
 * browser loads the page again with these params.
 */
function buildRestoreUrl(savedParams: string, currentSearch: string): string {
  const current = new URLSearchParams(currentSearch);
  const parts: string[] = [];
  if (savedParams !== "") parts.push(savedParams);

  for (const key of [...UI_CONFIG_DEFAULTS.keys(), LOCALE_URL_PARAM]) {
    if (key === "imageFormat") continue;
    // The last occurrence wins, the same rule the rest of the app follows.
    const value = readLastParam(current, key);
    if (value !== null) {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
    }
  }

  return parts.length === 0 ? "" : `?${parts.join("&")}`;
}
