import { assert, assertEquals, assertRejects } from "@std/assert";
import { renderThumbnailUri, svgToDataUri } from "favorites/render-thumbnail";
import { renderParamsToSvg } from "libpfpg/render";

// A thumbnail is the saved work drawn in the browser: the params go through
// the same renderer the page and the OGP endpoint use, and the result is an
// SVG data URI, so no request leaves the page.

const FIXTURES = new URL("./fixtures/", import.meta.url);

function fixtureParams(name: string): string {
  return Deno.readTextFileSync(new URL(name, FIXTURES)).trim().slice(1);
}

/** The SVG inside a data URI. */
function decodeDataUri(uri: string): string {
  const marker = ",";
  const at = uri.indexOf(marker);
  assert(at !== -1, "the data URI has no payload");
  return decodeURIComponent(uri.slice(at + 1));
}

Deno.test("the thumbnail is an SVG data URI", async () => {
  const uri = await renderThumbnailUri(
    fixtureParams("showcase-202401_001.search.txt"),
  );
  assert(uri.startsWith("data:image/svg+xml;charset=utf-8,"));
});

Deno.test("the thumbnail holds the SVG of the saved params", async () => {
  const params = fixtureParams("showcase-202401_001.search.txt");
  const uri = await renderThumbnailUri(params);
  const expected = await renderParamsToSvg(params);
  assertEquals(decodeDataUri(uri), expected);
});

Deno.test("the thumbnail is the drawing, not its text", async () => {
  const uri = await renderThumbnailUri(
    fixtureParams("showcase-202401_001.search.txt"),
  );
  const svg = decodeDataUri(uri);
  assert(svg.startsWith("<svg"));
  assert(svg.includes("<title>202401_001</title>"));
});

Deno.test("the data URI escapes the characters that would break it", () => {
  // A raw "#" would start the fragment of the URI, and the SVG's colours are
  // written that way.
  const uri = svgToDataUri('<svg fill="#ff0000"></svg>');
  assert(!uri.includes("#"));
  assert(uri.includes("%23ff0000"));
});

Deno.test("the data URI keeps the SVG readable", () => {
  const uri = svgToDataUri("<svg><title>202401_001</title></svg>");
  assertEquals(decodeDataUri(uri), "<svg><title>202401_001</title></svg>");
});

Deno.test("params that are too long are rejected", async () => {
  const params = `bits=~7&title=${"a".repeat(9000)}`;
  await assertRejects(() => renderThumbnailUri(params), RangeError, "8192");
});

Deno.test("params that cannot be decoded are rejected", async () => {
  await assertRejects(
    () => renderThumbnailUri("bits=~7&title=~202401_001&groupColors=zz"),
    TypeError,
  );
});

// The artwork constraints (more group colours than the artwork has groups)
// are checked where a work is saved, because the canonical id is computed
// there; a saved work therefore always satisfies them. The thumbnail only
// has to draw what was saved.
