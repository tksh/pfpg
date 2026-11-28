import {
  assert,
  assertEquals,
  assertNotEquals,
  assertRejects,
} from "@std/assert";
import { computeCanonicalId } from "favorites/canonical-id";
import { getSharedImageKeyHash } from "shared-image/shared-image-key";

// The id of a saved work is the canonical image key: the key of the drawing
// it renders, not of the URL text. The same key names the Cloudinary asset,
// so the two always agree.

const FIXTURES = new URL("./fixtures/", import.meta.url);

function fixtureSearch(name: string): string {
  return Deno.readTextFileSync(new URL(name, FIXTURES)).trim();
}

function fixtureParams(name: string): string {
  return fixtureSearch(name).slice(1);
}

Deno.test("the id is 32 hexadecimal characters", async () => {
  const id = await computeCanonicalId(
    fixtureParams("showcase-202401_001.search.txt"),
  );
  assert(/^[0-9a-f]{32}$/.test(id));
});

Deno.test("the same params always get the same id", async () => {
  const params = fixtureParams("showcase-202401_001.search.txt");
  const first = await computeCanonicalId(params);
  const second = await computeCanonicalId(params);
  assertEquals(first, second);
});

Deno.test("the id is the shared image key of the same drawing", async () => {
  // The Cloudinary asset is named after the key, so a saved work and its
  // uploaded image must not drift apart.
  const params = fixtureParams("showcase-202401_001.search.txt");
  const id = await computeCanonicalId(params);
  const sharedKey = await getSharedImageKeyHash(new URLSearchParams(params));
  assertEquals(id, sharedKey);
});

Deno.test("a different drawing gets a different id", async () => {
  const first = await computeCanonicalId(
    fixtureParams("showcase-202401_001.search.txt"),
  );
  const second = await computeCanonicalId(
    fixtureParams("showcase-202412_001.search.txt"),
  );
  assertNotEquals(first, second);
});

Deno.test("a different render size is a different work", async () => {
  // The canonical key holds the render size, so changing it makes another
  // drawing and another work.
  const params = fixtureParams("showcase-202401_001.search.txt");
  const base = await computeCanonicalId(params);
  const larger = await computeCanonicalId(`${params}&heightPixelSize=512`);
  assertNotEquals(base, larger);
});

Deno.test("the page's own settings do not change the id", async () => {
  // A UI setting cannot change the pixels, so it must not change the key.
  const params = fixtureParams("showcase-202401_001.search.txt");
  const base = await computeCanonicalId(params);
  const withUi = await computeCanonicalId(`${params}&sidePanel=svg&lang=ja`);
  assertEquals(base, withUi);
});

Deno.test("params that cannot be decoded are rejected", async () => {
  await assertRejects(
    () => computeCanonicalId("bits=~7&title=~202401_001&groupColors=zz"),
    TypeError,
  );
});

Deno.test("params that break a rendering constraint are rejected", async () => {
  // More group colors than the artwork has groups is a constraint, not a
  // schema error, and it is checked after the artwork is decoded. The
  // artwork has three groups.
  const params = fixtureParams("showcase-202401_001.search.txt");
  await assertRejects(
    () =>
      computeCanonicalId(
        `${params}&groupColors=FF0000FFFF_00FF00FFFF_0000FFFF_FFFFFFFF`,
      ),
    TypeError,
  );
});
