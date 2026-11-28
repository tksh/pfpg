import { type FavoritesStorage, openFavoritesStorage } from "favorites/storage";

export { favoritesStorage, initFavorites };

let storage: FavoritesStorage | null = null;

/**
 * Open the favorites database.
 *
 * The storage is null when IndexedDB is not available, which happens in some
 * private browsing modes. Saving is then disabled rather than silently lost.
 */
async function initFavorites(): Promise<void> {
  storage = await openFavoritesStorage();
}

/**
 * The opened storage, or null when the browser cannot keep favorites.
 */
function favoritesStorage(): FavoritesStorage | null {
  return storage;
}
