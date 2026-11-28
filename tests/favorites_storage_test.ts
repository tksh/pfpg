import { assert, assertEquals } from "@std/assert";
import {
  createFavoritesStorage,
  type FavoritesDatabase,
} from "favorites/storage";
import type { FavoriteEntry } from "favorites/favorite-entry";

// The storage is written against a narrow database port, so the tests can
// run without IndexedDB: Deno has no `indexedDB` global.

class InMemoryDatabase implements FavoritesDatabase {
  readonly entries = new Map<string, FavoriteEntry>();

  put(entry: FavoriteEntry): Promise<void> {
    this.entries.set(entry.id, { ...entry });
    return Promise.resolve();
  }

  get(id: string): Promise<FavoriteEntry | undefined> {
    const entry = this.entries.get(id);
    return Promise.resolve(entry === undefined ? undefined : { ...entry });
  }

  getAll(): Promise<FavoriteEntry[]> {
    return Promise.resolve([...this.entries.values()].map((e) => ({ ...e })));
  }

  delete(id: string): Promise<void> {
    this.entries.delete(id);
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.entries.clear();
    return Promise.resolve();
  }
}

Deno.test("a saved work is stored and read back", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7&title=~202401_001");

  const entry = await storage.get("id-1");
  assert(entry !== undefined);
  assertEquals(entry.id, "id-1");
  assertEquals(entry.params, "bits=~7&title=~202401_001");
});

Deno.test("the timestamp is an ISO 8601 UTC instant", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7");
  const entry = await storage.get("id-1");
  assert(entry !== undefined);
  assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.ts));
});

Deno.test("an unknown id is not found", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  assertEquals(await storage.get("missing"), undefined);
});

Deno.test("the list holds every saved work", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7");
  await storage.add("id-2", "bits=~5");
  const list = await storage.list();
  assertEquals(list.map((entry) => entry.id).sort(), ["id-1", "id-2"]);
});

Deno.test("saving a work twice keeps the first registration", async () => {
  // The params and the timestamp of the first save are the ones the reader
  // can come back to.
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7");
  const first = await storage.get("id-1");
  await storage.add("id-1", "bits=~5&title=~202412_001");
  const second = await storage.get("id-1");

  assert(first !== undefined);
  assert(second !== undefined);
  assertEquals(second.params, first.params);
  assertEquals(second.ts, first.ts);
  assertEquals((await storage.list()).length, 1);
});

Deno.test("a work is removed", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7");
  await storage.remove("id-1");
  assertEquals(await storage.get("id-1"), undefined);
  assertEquals((await storage.list()).length, 0);
});

Deno.test("removing a work that is not there changes nothing", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7");
  await storage.remove("missing");
  assertEquals((await storage.list()).length, 1);
});

Deno.test("every work is removed at once", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7");
  await storage.add("id-2", "bits=~5");
  await storage.clear();
  assertEquals((await storage.list()).length, 0);
});
