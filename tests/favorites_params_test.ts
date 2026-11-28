import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  extractFavoriteParams,
  MAX_FAVORITE_PARAMS_LENGTH,
} from "favorites/favorite-entry";

// A saved work is a query string without the page's own settings. The text
// itself is kept as it was written: the artwork's group keys carry their
// order in the string, and the codec reads them as they are.

const FIXTURES = new URL("./fixtures/", import.meta.url);

function fixtureSearch(name: string): string {
  return Deno.readTextFileSync(new URL(name, FIXTURES)).trim();
}

Deno.test("the extracted params drop the page's own settings", () => {
  const search =
    "?bits=~7&title=~202401_001&themeColor=dark&buttonAction=copy&" +
    "viewScaling=actual&checkerboardBg=false&textWrapping=true&" +
    "sidePanel=svg&lang=ja";
  const params = extractFavoriteParams(search);
  assertEquals(params, "bits=~7&title=~202401_001");
});

Deno.test("the extracted params keep the output format", () => {
  // `imageFormat` belongs to the Render tab: it says how the output is
  // encoded, so a saved work restores it.
  const params = extractFavoriteParams("?bits=~7&imageFormat=webp");
  assertEquals(params, "bits=~7&imageFormat=webp");
});

Deno.test("the extracted params keep the artwork's group keys in order", () => {
  const search = fixtureSearch("showcase-202412_001.search.txt");
  const params = extractFavoriteParams(search);
  assertEquals(params, search.slice(1));
});

Deno.test("the extracted params keep the query string as it was written", () => {
  // `URLSearchParams.toString()` would turn the tilde into `%7E`. The codec
  // reads both, but a restored link is easier to read when it looks like the
  // one that was saved.
  const params = extractFavoriteParams("?bits=~7&title=~202401_001");
  assert(params.includes("bits=~7"));
  assert(!params.includes("%7E"));
});

Deno.test("the extracted params keep repeated keys", () => {
  // The group keys repeat by position, and their order matters.
  const params = extractFavoriteParams("?bits=~7&999CF&3&DDDDD199FF");
  assertEquals(params, "bits=~7&999CF&3&DDDDD199FF");
});

Deno.test("a query string without settings is extracted as it is", () => {
  const search = fixtureSearch("showcase-202401_001.search.txt");
  assertEquals(extractFavoriteParams(search), search.slice(1));
});

Deno.test("an empty query string extracts to an empty string", () => {
  assertEquals(extractFavoriteParams(""), "");
  assertEquals(extractFavoriteParams("?"), "");
});

Deno.test("too long params are rejected", () => {
  const long = `bits=~7&title=${"a".repeat(MAX_FAVORITE_PARAMS_LENGTH)}`;
  assertThrows(() => extractFavoriteParams(long), RangeError, "8192");
});

Deno.test("the length limit counts bytes, not characters", () => {
  // A multi-byte character counts for more than one byte.
  const params = `title=${"あ".repeat(MAX_FAVORITE_PARAMS_LENGTH)}`;
  assertThrows(() => extractFavoriteParams(params), RangeError, "8192");
});
