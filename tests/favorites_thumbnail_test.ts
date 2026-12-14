import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  applyThumbnail,
  rasterFits,
  renderThumbnail,
  svgToDataUri,
} from "favorites/render-thumbnail";
import { renderParamsToSvg } from "libpfpg/render";
import { type EncodedImage } from "state/image-encoder";
import { makeElement } from "./fake_dom.ts";

// A thumbnail is the saved work drawn in the browser: the params go through
// the same renderer the page and the OGP endpoint use. Above the raster
// threshold the result is an SVG data URI; at a low height it is a PNG of the
// same drawing, so the saved pixel grid is visible in the cell.

const FIXTURES = new URL("./fixtures/", import.meta.url);
const PARAMS = fixtureParams("showcase-202401_001.search.txt");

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

function rasterizer(
  calls: Array<{ svg: string; height: number }>,
  fail = false,
): (svg: string, height: number) => Promise<EncodedImage> {
  return (svg, height) => {
    calls.push({ svg, height });
    if (fail) return Promise.reject(new Error("raster failed"));
    return Promise.resolve({
      bytes: new Uint8Array([137, 80, 78, 71]),
      mimeType: "image/png",
      extension: "png",
      width: 32,
      height,
    });
  };
}

Deno.test("the default height keeps the SVG data URI", async () => {
  const thumbnail = await renderThumbnail(PARAMS);
  assertEquals(thumbnail.uri, svgToDataUri(await renderParamsToSvg(PARAMS)));
  assertEquals(thumbnail.pixelated, false);
});

Deno.test("the SVG keeps the drawing, not its text", async () => {
  const thumbnail = await renderThumbnail(PARAMS);
  const svg = decodeDataUri(thumbnail.uri);
  assert(svg.startsWith("<svg"));
  assert(svg.includes("<title>202401_001</title>"));
});

Deno.test("a low height rasterizes at that height", async () => {
  const calls: Array<{ svg: string; height: number }> = [];
  const thumbnail = await renderThumbnail(`${PARAMS}&heightPixelSize=32`, {
    rasterize: rasterizer(calls),
  });

  assertEquals(calls.length, 1);
  assertEquals(calls[0]!.height, 32);
  assert(calls[0]!.svg.startsWith("<svg"));
  assert(thumbnail.uri.startsWith("data:image/png;base64,"));
  assertEquals(thumbnail.pixelated, true);
});

Deno.test("255 rasterizes and 256 keeps the SVG", async () => {
  const calls: Array<{ svg: string; height: number }> = [];
  const low = await renderThumbnail(`${PARAMS}&heightPixelSize=255`, {
    rasterize: rasterizer(calls),
  });
  const high = await renderThumbnail(`${PARAMS}&heightPixelSize=256`, {
    rasterize: rasterizer(calls),
  });

  assertEquals(calls.length, 1);
  assertEquals(calls[0]!.height, 255);
  assertEquals(low.pixelated, true);
  assertEquals(high.pixelated, false);
  assert(high.uri.startsWith("data:image/svg+xml"));
});

Deno.test("a one-pixel height is passed through", async () => {
  const calls: Array<{ svg: string; height: number }> = [];
  await renderThumbnail(`${PARAMS}&heightPixelSize=1`, {
    rasterize: rasterizer(calls),
  });
  assertEquals(calls[0]!.height, 1);
});

Deno.test("an extreme aspect ratio is not rasterized", () => {
  assertEquals(rasterFits(255, { width: 127, height: 127 }), true);
  assertEquals(rasterFits(255, { width: 254, height: 127 }), true);
  assertEquals(rasterFits(255, { width: 1_270, height: 127 }), false);
});

Deno.test("a failed raster falls back to the SVG", async () => {
  const calls: Array<{ svg: string; height: number }> = [];
  const thumbnail = await renderThumbnail(`${PARAMS}&heightPixelSize=32`, {
    rasterize: rasterizer(calls, true),
  });
  assert(thumbnail.uri.startsWith("data:image/svg+xml"));
  assertEquals(thumbnail.pixelated, false);
});

Deno.test("applying a thumbnail sets the source and the scaling class", () => {
  const image = makeElement() as unknown as HTMLImageElement;

  applyThumbnail(image, { uri: "data:image/png;base64,AA==", pixelated: true });
  assertEquals(image.src, "data:image/png;base64,AA==");
  assertEquals(image.classList.contains("is-pixelated"), true);

  applyThumbnail(image, {
    uri: "data:image/svg+xml;charset=utf-8,<svg/>",
    pixelated: false,
  });
  assertEquals(image.classList.contains("is-pixelated"), false);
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
  await assertRejects(() => renderThumbnail(params), RangeError, "8192");
});

Deno.test("params that cannot be decoded are rejected", async () => {
  await assertRejects(
    () => renderThumbnail("bits=~7&title=~202401_001&groupColors=zz"),
    TypeError,
  );
});
