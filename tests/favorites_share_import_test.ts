import { assert, assertEquals, assertRejects } from "@std/assert";
import { type FavoriteEntry } from "favorites/favorite-entry";
import {
  applyImport,
  type PreparedImport,
  prepareImport,
} from "favorites/share-import";
import { type FavoritesStorage } from "favorites/storage";

// The pipeline resolves ids in memory and only then writes. The tests inject
// the resolver, so they exercise the counting, the abort and the two write
// modes without decoding an artwork or opening IndexedDB.

class RecordingStorage implements FavoritesStorage {
  entries: FavoriteEntry[];

  addManyCalls: FavoriteEntry[][] = [];
  replaceAllCalls: FavoriteEntry[][] = [];

  constructor(entries: FavoriteEntry[]) {
    this.entries = entries;
  }

  add(): Promise<void> {
    return Promise.resolve();
  }

  addMany(entries: FavoriteEntry[]): Promise<void> {
    this.addManyCalls.push(entries);
    return Promise.resolve();
  }

  replaceAll(entries: FavoriteEntry[]): Promise<void> {
    this.replaceAllCalls.push(entries);
    return Promise.resolve();
  }

  get(id: string): Promise<FavoriteEntry | undefined> {
    return Promise.resolve(this.entries.find((entry) => entry.id === id));
  }

  list(): Promise<FavoriteEntry[]> {
    return Promise.resolve([...this.entries]);
  }

  remove(): Promise<void> {
    return Promise.resolve();
  }

  clear(): Promise<void> {
    return Promise.resolve();
  }
}

function entry(id: string, ts: string): FavoriteEntry {
  return { id, params: `bits=${id}`, ts };
}

const EXISTING: FavoriteEntry[] = [
  entry("id-a", "2000-01-01T10:00:00.000Z"),
  entry("id-b", "2000-01-01T11:00:00.000Z"),
  entry("id-c", "2000-01-01T12:00:00.000Z"),
];

const RESOLVED = new Map<string, string>([
  ["p-new", "id-new"],
  ["p-a", "id-a"],
  ["p-new-again", "id-new"],
  ["p-b", "id-b"],
]);

function resolveId(params: string): Promise<string> {
  const id = RESOLVED.get(params);
  if (id === undefined) {
    return Promise.reject(new Error(`unresolved: ${params}`));
  }
  return Promise.resolve(id);
}

const ITEMS = ["p-new", "p-a", "p-new-again", "p-bad", "p-b"];

Deno.test("the counts separate new, existing, invalid and duplicate", async () => {
  const storage = new RecordingStorage(EXISTING);
  const prepared = await prepareImport(ITEMS, storage, { resolveId });

  assert(prepared !== null);
  assertEquals(prepared.counts, {
    total: 5,
    unique: 3,
    newly: 1,
    existing: 2,
    invalid: 1,
    duplicate: 1,
    remaining: 1,
  });
  assertEquals(prepared.entries.map((item) => item.id), [
    "id-new",
    "id-a",
    "id-b",
  ]);
  assertEquals(storage.addManyCalls.length, 0);
  assertEquals(storage.replaceAllCalls.length, 0);
});

Deno.test("progress runs once per shared item", async () => {
  const progress: Array<[number, number]> = [];
  await prepareImport(ITEMS, new RecordingStorage(EXISTING), {
    resolveId,
    onProgress: (done, total) => progress.push([done, total]),
    yieldEvery: 2,
  });
  assertEquals(progress, [[2, 5], [4, 5], [5, 5]]);
});

Deno.test("the batch keeps the shared order and its timestamps descend", async () => {
  const storage = new RecordingStorage(EXISTING);
  const prepared = await prepareImport(ITEMS, storage, { resolveId });
  assert(prepared !== null);

  await applyImport("merge", prepared, storage);

  assertEquals(storage.addManyCalls.length, 1);
  assertEquals(storage.replaceAllCalls.length, 0);
  const written = storage.addManyCalls[0]!;
  assertEquals(written.map((item) => item.id), ["id-new", "id-a", "id-b"]);
  const times = written.map((item) => Date.parse(item.ts));
  assert(times[0]! > times[1]!);
  assert(times[1]! > times[2]!);
});

Deno.test("a merge puts the shared works above every current work", async () => {
  const future = "2999-01-01T00:00:00.000Z";
  const storage = new RecordingStorage([entry("id-a", future)]);
  const prepared = await prepareImport(["p-new", "p-a"], storage, {
    resolveId,
  });
  assert(prepared !== null);

  await applyImport("merge", prepared, storage);

  const written = storage.addManyCalls[0]!;
  assertEquals(
    written[0]!.ts,
    new Date(Date.parse(future) + 2).toISOString(),
  );
  assertEquals(
    written[1]!.ts,
    new Date(Date.parse(future) + 1).toISOString(),
  );
});

Deno.test("a replacement swaps the whole list in the shared order", async () => {
  const storage = new RecordingStorage(EXISTING);
  const prepared = await prepareImport(ITEMS, storage, { resolveId });
  assert(prepared !== null);

  await applyImport("replace", prepared, storage);

  assertEquals(storage.addManyCalls.length, 0);
  assertEquals(storage.replaceAllCalls.length, 1);
  const written = storage.replaceAllCalls[0]!;
  assertEquals(written.map((item) => item.id), ["id-new", "id-a", "id-b"]);
  assert(Date.parse(written[0]!.ts) > Date.parse(written[1]!.ts));
});

Deno.test("an abort returns null and writes nothing", async () => {
  const storage = new RecordingStorage(EXISTING);
  const controller = new AbortController();
  let calls = 0;
  const prepared = await prepareImport(ITEMS, storage, {
    resolveId: async (params: string) => {
      calls++;
      if (calls === 2) controller.abort();
      return await resolveId(params);
    },
    signal: controller.signal,
    yieldEvery: 100,
  });

  assertEquals(prepared, null);
  assertEquals(storage.addManyCalls.length, 0);
  assertEquals(storage.replaceAllCalls.length, 0);
});

Deno.test("an abort at a yield point stops before the next item", async () => {
  const storage = new RecordingStorage(EXISTING);
  const controller = new AbortController();
  let resolved = 0;
  const prepared = await prepareImport(ITEMS, storage, {
    resolveId: async (params) => {
      resolved++;
      return await resolveId(params);
    },
    signal: controller.signal,
    onProgress: (done) => {
      if (done === 2) controller.abort();
    },
    yieldEvery: 2,
  });

  assertEquals(prepared, null);
  assertEquals(resolved, 2);
});

Deno.test("an empty set prepares an empty import", async () => {
  const storage = new RecordingStorage(EXISTING);
  const prepared: PreparedImport | null = await prepareImport([], storage, {
    resolveId,
  });
  assert(prepared !== null);
  assertEquals(prepared.entries, []);
  assertEquals(prepared.counts, {
    total: 0,
    unique: 0,
    newly: 0,
    existing: 0,
    invalid: 0,
    duplicate: 0,
    remaining: EXISTING.length,
  });
});

Deno.test("a replacement with no prepared entry is refused", async () => {
  const storage = new RecordingStorage(EXISTING);
  const prepared: PreparedImport = {
    entries: [],
    counts: {
      total: 2,
      unique: 0,
      newly: 0,
      existing: 0,
      invalid: 2,
      duplicate: 0,
      remaining: 3,
    },
  };

  await assertRejects(
    () => applyImport("replace", prepared, storage),
    Error,
  );
  assertEquals(storage.replaceAllCalls.length, 0);
});
