import {
  initFavoritesActions,
  syncFavoritesButtonState,
} from "favorites/actions";
import { initFavoritesGrid, renderFavoritesGrid } from "favorites/grid";
import { initFavoritesShare } from "favorites/share-ui";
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
  // The shared set is a second surface next to the reader's own list, so its
  // decode does not hold up the grid.
  void initFavoritesShare(storage).catch((error) => {
    console.error("favorites: cannot start the share UI", error);
  });
  // Resolve the work on screen before the first draw: the grid opens on the
  // page that holds it, and its cell is marked from the start.
  await syncFavoritesButtonState();
  await renderFavoritesGrid(storage, undefined, { focusActiveWork: true });
}

/**
 * The opened storage, or null when the browser cannot keep favorites.
 */
function favoritesStorage(): FavoritesStorage | null {
  return storage;
}
