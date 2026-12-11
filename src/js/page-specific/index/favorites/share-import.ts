import { computeCanonicalId } from "favorites/canonical-id";
import { type FavoriteEntry } from "favorites/favorite-entry";
import { type FavoritesStorage } from "favorites/storage";

export {
  applyImport,
  type ImportCounts,
  type PreparedImport,
  prepareImport,
  type ResolveId,
};

/**
 * What an import would do, counted in the terms the UI reports.
 *
 * `total` is the number of shared items. `unique` is how many of them named a
 * distinct work. `remaining` is how many current works a replacement would
 * drop.
 */
interface ImportCounts {
  total: number;
  unique: number;
  newly: number;
  existing: number;
  invalid: number;
  duplicate: number;
  remaining: number;
}

interface PreparedImport {
  entries: Array<{ id: string; params: string }>;
  counts: ImportCounts;
}

type ResolveId = (params: string) => Promise<string>;

interface PrepareImportOptions {
  resolveId?: ResolveId;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  yieldEvery?: number;
}

/**
 * Resolve every shared item to its canonical id without writing anything.
 *
 * The database is read once for the current ids. Each item is resolved in
 * turn; a work that cannot be resolved is invalid, a work whose id was already
 * seen is a duplicate, and the rest are either new or already saved. The loop
 * yields to the page every few items so progress can be drawn, and an aborted
 * signal returns null with the database untouched.
 */
async function prepareImport(
  items: string[],
  storage: FavoritesStorage,
  options: PrepareImportOptions = {},
): Promise<PreparedImport | null> {
  const resolveId = options.resolveId ?? computeCanonicalId;
  const yieldEvery = options.yieldEvery ?? 16;
  const existingById = new Map<string, FavoriteEntry>(
    (await storage.list()).map((entry) => [entry.id, entry]),
  );

  const seen = new Set<string>();
  const entries: Array<{ id: string; params: string }> = [];
  let newly = 0;
  let existing = 0;
  let invalid = 0;
  let duplicate = 0;

  const reportProgress = (index: number): void => {
    const done = index + 1;
    if (done === items.length || done % yieldEvery === 0) {
      options.onProgress?.(done, items.length);
    }
  };

  for (let index = 0; index < items.length; index++) {
    if (options.signal?.aborted) return null;

    const params = items[index]!;
    let id: string;
    try {
      id = await resolveId(params);
    } catch {
      invalid++;
      reportProgress(index);
      continue;
    }

    if (seen.has(id)) {
      duplicate++;
      reportProgress(index);
      continue;
    }

    seen.add(id);
    entries.push({ id, params });
    if (existingById.has(id)) existing++;
    else newly++;
    reportProgress(index);

    if ((index + 1) % yieldEvery === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (options.signal?.aborted) return null;
    }
  }

  let remaining = 0;
  for (const id of existingById.keys()) {
    if (!seen.has(id)) remaining++;
  }

  return {
    entries,
    counts: {
      total: items.length,
      unique: entries.length,
      newly,
      existing,
      invalid,
      duplicate,
      remaining,
    },
  };
}

/**
 * Write a prepared import in one storage transaction.
 *
 * `merge` keeps the current list and adds the works that are not saved yet.
 * The new works are stamped newest-first above every current work, so the
 * shared order survives sorting. `replace` swaps the entire list.
 */
async function applyImport(
  mode: "merge" | "replace",
  prepared: PreparedImport,
  storage: FavoritesStorage,
): Promise<void> {
  if (mode === "replace" && prepared.entries.length === 0) {
    throw new Error("applyImport: refusing to replace with an empty set");
  }

  if (mode === "replace") {
    const base = Date.now();
    await storage.replaceAll(
      prepared.entries.map((entry, index) => ({
        ...entry,
        ts: timestampFor(base - index),
      })),
    );
    return;
  }

  const latest = (await storage.list()).reduce((newest, entry) => {
    const parsed = Date.parse(entry.ts);
    if (Number.isNaN(parsed)) return newest;
    return Math.max(newest, parsed);
  }, 0);
  const base = Math.max(Date.now(), latest + prepared.entries.length);
  await storage.addMany(
    prepared.entries.map((entry, index) => ({
      ...entry,
      ts: timestampFor(base - index),
    })),
  );
}

/**
 * The stored timestamp for one instant.
 *
 * The plan describes the timestamp as a number, but the stored entry uses an
 * ISO 8601 string; an ISO string can be compared lexicographically to sort the
 * list, which is how the grid reads it.
 */
function timestampFor(milliseconds: number): string {
  return new Date(milliseconds).toISOString();
}
