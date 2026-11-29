import { initFavoritesActions } from "favorites/actions";
import { initFavoritesGrid, renderFavoritesGrid } from "favorites/grid";
import { type FavoritesStorage, openFavoritesStorage } from "favorites/storage";

export { favoritesStorage, initFavorites };

let storage: FavoritesStorage | null = null;

/**
 * Open the favorites database and draw the list it holds.
 *
 * The storage is null when IndexedDB is not available, which happens in some
 * private browsing modes. Saving is then disabled rather than silently lost.
 *
 * The grid is drawn whatever the panel shows, so switching to the favorites
 * panel does not have to wait for the database.
 */
async function initFavorites(): Promise<void> {
  storage = await openFavoritesStorage();
  initFavoritesGrid();
  initFavoritesActions(storage);
  await renderFavoritesGrid(storage);
}

/**
 * The opened storage, or null when the browser cannot keep favorites.
 */
function favoritesStorage(): FavoritesStorage | null {
  return storage;
}
