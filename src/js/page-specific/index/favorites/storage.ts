import {
  createFavoriteEntry,
  type FavoriteEntry,
} from "favorites/favorite-entry";

export {
  createFavoritesStorage,
  type FavoritesDatabase,
  type FavoritesStorage,
  openFavoritesStorage,
};

const DATABASE_NAME = "pfpg-favorites";
const DATABASE_VERSION = 1;
const STORE_NAME = "favorites";

/**
 * The database operations the storage needs.
 *
 * Deno has no `indexedDB` global, so the storage is written against this
 * port and the tests inject an in-memory stand-in.
 */
interface FavoritesDatabase {
  put(entry: FavoriteEntry): Promise<void>;
  get(id: string): Promise<FavoriteEntry | undefined>;
  getAll(): Promise<FavoriteEntry[]>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
}

/**
 * What the app stores and reads.
 *
 * `add` keeps the first registration of an id: a work that is saved twice
 * keeps the params and the timestamp of the first save.
 */
interface FavoritesStorage {
  add(id: string, params: string): Promise<void>;
  get(id: string): Promise<FavoriteEntry | undefined>;
  list(): Promise<FavoriteEntry[]>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

function createFavoritesStorage(
  database: FavoritesDatabase,
): FavoritesStorage {
  return {
    async add(id: string, params: string): Promise<void> {
      // The first registration wins: saving a work that is already stored
      // keeps the params the reader can come back to.
      if (await database.get(id)) return;
      await database.put(createFavoriteEntry(id, params));
    },
    get: (id: string) => database.get(id),
    list: () => database.getAll(),
    remove: (id: string) => database.delete(id),
    clear: () => database.clear(),
  };
}

/**
 * Open the favorites database.
 *
 * Returns null when IndexedDB is not available, which happens in some
 * private browsing modes. The caller then disables saving instead of
 * pretending it worked.
 */
async function openFavoritesStorage(): Promise<FavoritesStorage | null> {
  if (!("indexedDB" in globalThis)) {
    console.warn("favorites: IndexedDB is not available; saving is disabled");
    return null;
  }
  try {
    const database = await openDatabase(globalThis.indexedDB);
    return createFavoritesStorage(createIndexedDbDatabase(database));
  } catch (error) {
    console.warn("favorites: cannot open the favorites database", error);
    return null;
  }
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB open failed"));
    request.onblocked = () =>
      reject(new Error("IndexedDB open blocked by another connection"));
  });
}

function createIndexedDbDatabase(database: IDBDatabase): FavoritesDatabase {
  return {
    put: async (entry) => {
      await runTransaction(database, "readwrite", (store) => store.put(entry));
    },
    get: async (id) => {
      // The DOM types leave `get` untyped, so the record's shape is stated
      // here instead of flowing through as `any`.
      const entry = await runTransaction(
        database,
        "readonly",
        (store) => store.get(id) as IDBRequest<FavoriteEntry | undefined>,
      );
      return entry ?? undefined;
    },
    getAll: () =>
      runTransaction(
        database,
        "readonly",
        (store) => store.getAll() as IDBRequest<FavoriteEntry[]>,
      ),
    delete: async (id) => {
      await runTransaction(database, "readwrite", (store) => store.delete(id));
    },
    clear: async () => {
      await runTransaction(database, "readwrite", (store) => store.clear());
    },
  };
}

/**
 * Run one request and wait for the transaction that carries it.
 *
 * The transaction is the unit of work: it commits when the request is done,
 * and it rolls back when the request fails. Waiting for the request alone
 * would report a write that the transaction then discards.
 */
function runTransaction<T>(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let result!: T;
    const transaction = database.transaction(STORE_NAME, mode);
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));

    const request = work(transaction.objectStore(STORE_NAME));
    request.onsuccess = () => {
      result = request.result;
    };
    request.onerror = () => {
      reject(request.error ?? new Error("IndexedDB request failed"));
    };
  });
}
