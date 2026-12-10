import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  createFavoritesStorage,
  type FavoritesDatabase,
} from "favorites/storage";
import type { FavoriteEntry } from "favorites/favorite-entry";

// The storage is written against a narrow database port, so the tests can
// run without IndexedDB: Deno has no `indexedDB` global.

class InMemoryDatabase implements FavoritesDatabase {
  readonly entries = new Map<string, FavoriteEntry>();
  failOnPut: number | null = null;
  private putCount = 0;

  put(entry: FavoriteEntry): Promise<void> {
    if (this.failOnPut === ++this.putCount) {
      return Promise.reject(new Error("put failed"));
    }
    this.entries.set(entry.id, { ...entry });
    return Promise.resolve();
  }

  addMany(entries: FavoriteEntry[]): Promise<void> {
    const batch = new Set<string>();
    for (const entry of entries) {
      if (this.entries.has(entry.id) || batch.has(entry.id)) continue;
      batch.add(entry.id);
      this.entries.set(entry.id, { ...entry });
    }
    return Promise.resolve();
  }

  replaceAll(entries: FavoriteEntry[]): Promise<void> {
    // Build the replacement first, then swap it in: a failure leaves the old
    // contents in place, like one IndexedDB transaction rolling back.
    const next = new Map<string, FavoriteEntry>();
    for (const entry of entries) {
      if (this.failOnPut === ++this.putCount) {
        return Promise.reject(new Error("put failed"));
      }
      next.set(entry.id, { ...entry });
    }
    this.entries.clear();
    for (const [id, entry] of next) this.entries.set(id, entry);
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

Deno.test("a batch keeps the first registration and skips repeats", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7");
  const first = await storage.get("id-1");

  await storage.addMany([
    { id: "id-1", params: "bits=~5", ts: "2026-11-29T11:00:00.000Z" },
    {
      id: "id-2",
      params: "bits=~5&title=~new",
      ts: "2026-11-29T10:00:00.000Z",
    },
    { id: "id-2", params: "bits=~3", ts: "2026-11-29T09:00:00.000Z" },
  ]);

  assert(first !== undefined);
  assertEquals(await storage.get("id-1"), first);
  const list = await storage.list();
  assertEquals(list.map((entry) => entry.id), ["id-1", "id-2"]);
  assertEquals(list[1]!.params, "bits=~5&title=~new");
});

Deno.test("a replacement swaps the whole list in the given order", async () => {
  const storage = createFavoritesStorage(new InMemoryDatabase());
  await storage.add("id-1", "bits=~7");
  await storage.add("id-2", "bits=~5");

  await storage.replaceAll([
    { id: "id-3", params: "bits=~3", ts: "2026-11-29T12:00:00.000Z" },
    { id: "id-4", params: "bits=~1", ts: "2026-11-29T13:00:00.000Z" },
  ]);

  assertEquals(
    (await storage.list()).map((entry) => entry.id),
    ["id-3", "id-4"],
  );
});

Deno.test("a replacement that fails leaves the old list in place", async () => {
  const database = new InMemoryDatabase();
  database.failOnPut = 2;
  const storage = createFavoritesStorage(database);
  await storage.addMany([
    { id: "id-1", params: "bits=~7", ts: "2026-11-29T10:00:00.000Z" },
    { id: "id-2", params: "bits=~5", ts: "2026-11-29T11:00:00.000Z" },
  ]);

  await assertRejects(
    () =>
      storage.replaceAll([
        { id: "id-3", params: "bits=~3", ts: "2026-11-29T12:00:00.000Z" },
        { id: "id-4", params: "bits=~1", ts: "2026-11-29T13:00:00.000Z" },
      ]),
    Error,
  );

  assertEquals(
    (await storage.list()).map((entry) => entry.id),
    ["id-1", "id-2"],
  );
});
