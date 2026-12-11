import { decodeBase64Url } from "@std/encoding/base64url";
import { compressToEncodedURIComponent } from "common-utils/compression-stream";
import {
  extractFavoriteParams,
  MAX_FAVORITE_PARAMS_LENGTH,
} from "favorites/favorite-entry";

export {
  buildShareUrl,
  decodeSharePayload,
  decompressWithLimit,
  encodeShareItems,
  mainArtworkQuery,
  MAX_SHARE_DECODED_BYTES,
  SHARE_HASH_PREFIX,
  SHARE_PAYLOAD_VERSION,
  SHARE_URL_EXPORT_MARGIN,
  SHARE_URL_EXPORT_MAX,
  SHARE_URL_MAX,
  ShareDecodedSizeError,
  ShareDecodeError,
  ShareUrlEmptyError,
  ShareUrlTooLongError,
  withSharedHash,
};

// The fragment that carries a shared favorites set.
const SHARE_HASH_PREFIX = "#fav=";

// Firefox rejects URLs longer than 1 MiB. The export side leaves a margin for
// the browser's own normalization; the import side accepts the full limit
// because a pasted URL may already have been normalized.
const SHARE_URL_MAX = 1_048_576;
const SHARE_URL_EXPORT_MARGIN = 8_192;
const SHARE_URL_EXPORT_MAX = SHARE_URL_MAX - SHARE_URL_EXPORT_MARGIN;

// The most decompressed bytes a payload may produce. A crafted URL must not be
// able to expand without bound.
const MAX_SHARE_DECODED_BYTES = 4 * 1024 * 1024;

// The payload version. An unknown version is rejected rather than guessed at.
const SHARE_PAYLOAD_VERSION = 1;

const textEncoder = new TextEncoder();

/**
 * A payload that cannot be read: bad base64url, bad deflate, bad UTF-8, bad
 * JSON, or a structure that does not match the documented shape.
 */
class ShareDecodeError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ShareDecodeError";
  }
}

/**
 * A payload that decompresses past `MAX_SHARE_DECODED_BYTES`.
 */
class ShareDecodedSizeError extends Error {
  constructor() {
    super(
      `Shared favorites payload exceeds ${MAX_SHARE_DECODED_BYTES} bytes`,
    );
    this.name = "ShareDecodedSizeError";
  }
}

/**
 * An export with no items to put in the URL.
 */
class ShareUrlEmptyError extends Error {
  constructor() {
    super("A share URL needs at least one item");
    this.name = "ShareUrlEmptyError";
  }
}

/**
 * A set that does not fit the export limit even when it is empty.
 */
class ShareUrlTooLongError extends Error {
  constructor() {
    super("Shared favorites URL exceeds the export limit");
    this.name = "ShareUrlTooLongError";
  }
}

/**
 * Turn the items into the fragment value: base64url(deflate(JSON)).
 *
 * The JSON is `{"v":1,"items":[...]}` and keeps the order it was given. The
 * caller is responsible for validating the items.
 */
async function encodeShareItems(items: string[]): Promise<string> {
  return await compressToEncodedURIComponent(
    sharePayloadJson(items),
    "deflate",
  );
}

function sharePayloadJson(items: string[]): string {
  return JSON.stringify({ v: SHARE_PAYLOAD_VERSION, items });
}

/**
 * Read a decompressed stream, stopping at `limit` bytes.
 *
 * The stream is read one chunk at a time and the accumulated size is checked
 * before the chunk is kept, so an expanding stream is cancelled as soon as it
 * passes the limit. Nothing beyond the limit is concatenated into memory.
 */
async function decompressWithLimit(
  stream: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new ShareDecodedSizeError();
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/**
 * Decode a `#fav=` payload.
 *
 * Structural problems fail the whole payload. A single item that does not pass
 * validation is skipped and counted instead, so one bad work does not hide the
 * rest of a set. Duplicate items are dropped after normalization; they are not
 * counted as skipped.
 */
async function decodeSharePayload(
  payload: string,
): Promise<{ items: string[]; skipped: number }> {
  if (textEncoder.encode(payload).length > SHARE_URL_MAX) {
    throw new ShareDecodeError("Shared favorites payload is too long");
  }

  let compressed: Uint8Array;
  try {
    compressed = decodeBase64Url(payload);
  } catch (error) {
    throw new ShareDecodeError("Shared favorites payload is not base64url", {
      cause: error,
    });
  }

  let decompressed: Uint8Array;
  try {
    const stream = new Blob([new Uint8Array(compressed)]).stream().pipeThrough(
      new DecompressionStream("deflate"),
    );
    decompressed = await decompressWithLimit(stream, MAX_SHARE_DECODED_BYTES);
  } catch (error) {
    if (error instanceof ShareDecodedSizeError) throw error;
    throw new ShareDecodeError("Shared favorites payload is not deflate", {
      cause: error,
    });
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(decompressed);
  } catch (error) {
    throw new ShareDecodeError("Shared favorites payload is not UTF-8", {
      cause: error,
    });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ShareDecodeError("Shared favorites payload is not JSON", {
      cause: error,
    });
  }

  const rawItems = readPayloadItems(parsed);
  const items: string[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const rawItem of rawItems) {
    const normalized = normalizeItem(rawItem);
    if (normalized === null) {
      skipped++;
      continue;
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    items.push(normalized);
  }

  if (items.length === 0) {
    throw new ShareDecodeError("Shared favorites payload has no readable item");
  }

  return { items, skipped };
}

function readPayloadItems(parsed: unknown): string[] {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ShareDecodeError("Shared favorites payload is not an object");
  }

  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 2 || keys[0] !== "items" || keys[1] !== "v") {
    throw new ShareDecodeError(
      "Shared favorites payload has unexpected keys",
    );
  }
  if (record.v !== SHARE_PAYLOAD_VERSION) {
    throw new ShareDecodeError(
      "Shared favorites payload has an unknown version",
    );
  }
  if (!Array.isArray(record.items)) {
    throw new ShareDecodeError("Shared favorites payload has no item array");
  }
  for (const item of record.items) {
    if (typeof item !== "string") {
      throw new ShareDecodeError(
        "Shared favorites payload has a non-string item",
      );
    }
  }
  return record.items;
}

/**
 * The params a shared item stands for, or null when the item is not a work.
 *
 * The item is run through `extractFavoriteParams` so the page's own settings
 * and `lang` are dropped: a shared URL must not set the receiver's UI. A "#"
 * would make the rest of the params a fragment, and a leading "?" would be a
 * second query string, so both are rejected.
 */
function normalizeItem(rawItem: string): string | null {
  if (rawItem === "") return null;
  if (rawItem.startsWith("?")) return null;
  if (rawItem.includes("#")) return null;

  let normalized: string;
  try {
    normalized = extractFavoriteParams(`?${rawItem}`);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  if (normalized === "") return null;
  if (textEncoder.encode(normalized).length > MAX_FAVORITE_PARAMS_LENGTH) {
    return null;
  }
  return normalized;
}

/**
 * Build the share URL for as many of the newest items as fit.
 *
 * `items` is newest first. The URL keeps the artwork query when the caller has
 * one, so OGP and older clients still see a preview; the query is not part of
 * the set. The largest fitting count is found by binary search, and the final
 * choice is checked again because compression need not be strictly monotonic
 * in the number of items.
 */
async function buildShareUrl(
  baseUrl: string,
  mainQuery: string,
  items: string[],
): Promise<{ url: string; included: number; total: number }> {
  if (items.length === 0) throw new ShareUrlEmptyError();

  const candidate = async (count: number): Promise<string | null> => {
    const selected = items.slice(0, count);
    const json = sharePayloadJson(selected);
    if (textEncoder.encode(json).length > MAX_SHARE_DECODED_BYTES) return null;

    const payload = await compressToEncodedURIComponent(json, "deflate");
    const url = composeShareUrl(baseUrl, mainQuery, payload);
    if (textEncoder.encode(url).length > SHARE_URL_EXPORT_MAX) return null;
    return url;
  };

  const total = items.length;
  const all = await candidate(total);
  if (all !== null) return { url: all, included: total, total };

  let low = 0;
  let high = total - 1;
  let best: { url: string; count: number } | null = null;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const url = await candidate(middle);
    if (url === null) {
      high = middle - 1;
    } else {
      best = { url, count: middle };
      low = middle + 1;
    }
  }

  // The compressed size is not guaranteed to grow with every added item. If
  // the binary search found nothing, walk down once rather than give up.
  if (best === null) {
    for (let count = total - 1; count >= 0; count--) {
      const url = await candidate(count);
      if (url !== null) {
        best = { url, count };
        break;
      }
    }
  }

  // An import rejects a set with no readable item, so a URL that carries no
  // item would be a link that cannot be opened. Fail instead of returning it.
  if (best === null || best.count === 0) throw new ShareUrlTooLongError();
  return { url: best.url, included: best.count, total };
}

function composeShareUrl(
  baseUrl: string,
  mainQuery: string,
  payload: string,
): string {
  const query = mainQuery === "" ? "" : `?${mainQuery}`;
  return `${baseUrl}${query}${SHARE_HASH_PREFIX}${payload}`;
}

/**
 * The artwork query of a URL, or an empty string when it cannot be extracted.
 *
 * A query longer than `MAX_FAVORITE_PARAMS_LENGTH` is not an error for a share
 * URL: the set still works without the preview, so the query is dropped.
 */
function mainArtworkQuery(search: string): string {
  try {
    return extractFavoriteParams(search);
  } catch (error) {
    if (error instanceof RangeError) return "";
    throw error;
  }
}

/**
 * Keep a `#fav=` fragment when the page fills in a random artwork.
 *
 * Other anchors keep their old behavior: the startup push drops them. Only a
 * shared set survives, because it is the payload rather than a place on the
 * page.
 */
function withSharedHash(
  pathname: string,
  search: string,
  hash: string,
): string {
  const sharedHash = hash.startsWith(SHARE_HASH_PREFIX) ? hash : "";
  return `${pathname}${search}${sharedHash}`;
}
