import { assert, assertEquals, assertRejects } from "@std/assert";
import { decodeBase64Url, encodeBase64Url } from "@std/encoding/base64url";
import { compressToEncodedURIComponent } from "common-utils/compression-stream";
import {
  buildShareUrl,
  decodeSharePayload,
  decompressWithLimit,
  encodeShareItems,
  MAX_SHARE_DECODED_BYTES,
  SHARE_URL_EXPORT_MAX,
  ShareDecodedSizeError,
  ShareDecodeError,
  sharePageQuery,
  ShareUrlEmptyError,
  ShareUrlTooLongError,
  withSharedHash,
} from "favorites/share-url";

// The codec is the only place that knows the `#fav=` format. These tests use
// the codec itself to build payloads, except where the point is a malformed
// payload or a hand-built JSON shape.

function item(index: number): string {
  return `bits=~7&title=~work-${index}`;
}

async function payloadOfJson(value: unknown): Promise<string> {
  return await compressToEncodedURIComponent(JSON.stringify(value), "deflate");
}

async function payloadOfBytes(
  bytes: Uint8Array<ArrayBuffer>,
): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(
    new CompressionStream("deflate"),
  );
  const compressed = new Uint8Array(
    await new Response(stream).arrayBuffer(),
  );
  return encodeBase64Url(compressed);
}

Deno.test("a set round-trips in order", async () => {
  for (const count of [1, 3, 9, 100, 2_000]) {
    const items = Array.from({ length: count }, (_, index) => item(index));
    const payload = await encodeShareItems(items);
    const decoded = await decodeSharePayload(payload);
    assertEquals(decoded.items, items);
    assertEquals(decoded.skipped, 0);
  }
});

Deno.test("the payload is a versioned object", async () => {
  const payload = await encodeShareItems(["bits=~7"]);
  const text = await payloadText(payload);
  assertEquals(JSON.parse(text), { v: 1, items: ["bits=~7"] });
});

async function payloadText(payload: string): Promise<string> {
  const compressed = decodeBase64Url(payload);
  const stream = new Blob([new Uint8Array(compressed)]).stream().pipeThrough(
    new DecompressionStream("deflate"),
  );
  return await new Response(stream).text();
}

Deno.test("an unknown version is rejected", async () => {
  const payload = await payloadOfJson({ v: 2, items: [] });
  await assertRejects(() => decodeSharePayload(payload), ShareDecodeError);
});

Deno.test("extra keys are rejected", async () => {
  const payload = await payloadOfJson({ v: 1, items: [], extra: true });
  await assertRejects(() => decodeSharePayload(payload), ShareDecodeError);
});

Deno.test("the item list must be an array of strings", async () => {
  for (
    const value of [{ v: 1, items: "bits=~7" }, {
      v: 1,
      items: [1],
    }, []]
  ) {
    const payload = await payloadOfJson(value);
    await assertRejects(() => decodeSharePayload(payload), ShareDecodeError);
  }
});

Deno.test("an item with a fragment, a leading query mark, or no text is skipped", async () => {
  const payload = await payloadOfJson({
    v: 1,
    items: ["bits=~7", "", "?bits=~5", "bits=~5#section", "a".repeat(8_193)],
  });
  const decoded = await decodeSharePayload(payload);
  assertEquals(decoded.items, ["bits=~7"]);
  assertEquals(decoded.skipped, 4);
});

Deno.test("a set with no readable item is rejected", async () => {
  const payload = await payloadOfJson({ v: 1, items: [] });
  await assertRejects(() => decodeSharePayload(payload), ShareDecodeError);

  const allInvalid = await payloadOfJson({ v: 1, items: ["", "?bits=~7"] });
  await assertRejects(() => decodeSharePayload(allInvalid), ShareDecodeError);
});

Deno.test("items are normalized and exact duplicates are dropped", async () => {
  const payload = await payloadOfJson({
    v: 1,
    items: ["bits=~7&lang=ja&sidePanel=svg", "bits=~7"],
  });
  const decoded = await decodeSharePayload(payload);
  assertEquals(decoded.items, ["bits=~7"]);
  assertEquals(decoded.skipped, 0);
});

Deno.test("a payload that is not base64url is rejected", async () => {
  await assertRejects(() => decodeSharePayload("!!!"), ShareDecodeError);
});

Deno.test("a payload that is not deflate is rejected", async () => {
  const payload = encodeBase64Url(new Uint8Array([1, 2, 3, 4]));
  await assertRejects(() => decodeSharePayload(payload), ShareDecodeError);
});

Deno.test("a payload that is not UTF-8 is rejected", async () => {
  const payload = await payloadOfBytes(new Uint8Array([0xff, 0xfe]));
  await assertRejects(() => decodeSharePayload(payload), ShareDecodeError);
});

Deno.test("a payload that is not JSON is rejected", async () => {
  const payload = await compressToEncodedURIComponent("not json", "deflate");
  await assertRejects(() => decodeSharePayload(payload), ShareDecodeError);
});

Deno.test("a payload longer than the import limit is rejected before decoding", async () => {
  await assertRejects(
    () => decodeSharePayload("A".repeat(1_048_577)),
    ShareDecodeError,
  );
});

Deno.test("a payload that expands past 4 MiB is rejected", async () => {
  const payload = await encodeShareItems(["a".repeat(MAX_SHARE_DECODED_BYTES)]);
  await assertRejects(
    () => decodeSharePayload(payload),
    ShareDecodedSizeError,
  );
});

Deno.test("an expanding stream is cancelled at the limit", async () => {
  let reads = 0;
  let cancelled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      reads++;
      controller.enqueue(new Uint8Array(1_024));
    },
    cancel() {
      cancelled++;
    },
  });

  await assertRejects(
    () => decompressWithLimit(stream, 4_096),
    ShareDecodedSizeError,
  );
  assertEquals(cancelled, 1);
  assert(reads <= 6, `read ${reads} chunks past a 4 KiB limit`);
});

Deno.test("the shared hash survives the startup fill, other anchors do not", () => {
  assertEquals(
    withSharedHash("/index.html", "?bits=~7", "#fav=eJ"),
    "/index.html?bits=~7#fav=eJ",
  );
  assertEquals(
    withSharedHash("/index.html", "?bits=~7", "#section"),
    "/index.html?bits=~7",
  );
  assertEquals(withSharedHash("/", "", ""), "/");
});

Deno.test("the page query is kept as it is", () => {
  assertEquals(
    sharePageQuery("?bits=~7&lang=ja&sidePanel=svg"),
    "bits=~7&lang=ja&sidePanel=svg",
  );
  assertEquals(sharePageQuery(""), "");
  assertEquals(sharePageQuery("bits=~7"), "bits=~7");
  // The 8 KiB artwork limit does not apply to the page query.
  const long = `?bits=${"a".repeat(9_000)}`;
  assertEquals(sharePageQuery(long), long.slice(1));
});

Deno.test("a set is trimmed newest-first to the export limit", async () => {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const items: string[] = [];
  for (let index = 0; index < 300; index++) {
    const bytes = new Uint8Array(8_000);
    crypto.getRandomValues(bytes);
    let data = "";
    for (const byte of bytes) data += alphabet[byte % alphabet.length];
    items.push(`i=${index}&d=${data}`);
  }

  const result = await buildShareUrl(
    "https://example.test/index.html",
    "",
    items,
  );
  assert(result.included < result.total);
  assert(result.included > 0);
  assert(
    new TextEncoder().encode(result.url).length <= SHARE_URL_EXPORT_MAX,
  );

  const fragment = result.url.slice(result.url.indexOf("#fav=") + 5);
  const decoded = await decodeSharePayload(fragment);
  assertEquals(decoded.items, items.slice(0, result.included));
});

Deno.test("the artwork query is part of the exported URL", async () => {
  const result = await buildShareUrl(
    "https://example.test/index.html",
    "bits=~7&title=~202401_001",
    ["bits=~7"],
  );
  assert(result.url.startsWith("https://example.test/index.html?bits=~7"));
  assertEquals(result.included, 1);
});

Deno.test("an empty set is not a share URL", async () => {
  await assertRejects(
    () => buildShareUrl("https://example.test/", "", []),
    ShareUrlEmptyError,
  );
});

Deno.test("a set that does not fit even with no items is an error", async () => {
  const baseUrl = `https://example.test/${"a".repeat(SHARE_URL_EXPORT_MAX)}`;
  await assertRejects(
    () => buildShareUrl(baseUrl, "", ["bits=~7"]),
    ShareUrlTooLongError,
  );
});

Deno.test("a non-empty set is never exported as zero items", async () => {
  // Make the URL with no items fit exactly, so only the empty candidate fits.
  const emptyPayload = await encodeShareItems([]);
  const base = "a".repeat(SHARE_URL_EXPORT_MAX - 5 - emptyPayload.length);
  await assertRejects(
    () => buildShareUrl(base, "", ["bits=~7"]),
    ShareUrlTooLongError,
  );
});

Deno.test("an encoded payload has no characters that need escaping", async () => {
  const payload = await encodeShareItems(["bits=~7&title=~202401_001"]);
  assert(/^[A-Za-z0-9_-]+$/.test(payload));
});
