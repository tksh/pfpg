import { buildRestoreUrl, type FavoriteEntry } from "favorites/favorite-entry";
import { renderThumbnailUri } from "favorites/render-thumbnail";
import { type FavoritesStorage } from "favorites/storage";
import { setFavoritesCount } from "tab-ui/side-panel";

export { FAVORITES_PER_PAGE, renderFavoritesGrid };

/**
 * How many works one page of the grid holds: three by three.
 *
 * The grid is one square, so nine square cells fill it exactly.
 */
const FAVORITES_PER_PAGE = 9;

/**
 * Draw the favorites grid.
 *
 * The newest work comes first: the list is ordered by the time it was saved,
 * and saving a work that is already saved keeps the first timestamp, so the
 * order does not jump around when the reader saves a work twice.
 *
 * The whole list is read, but only one page is drawn. The pagination comes
 * with the same grid; until it exists, the first page is the list.
 */
async function renderFavoritesGrid(
  storage: FavoritesStorage | null,
): Promise<void> {
  const gridElement = document.getElementById("favorites-grid");
  if (gridElement === null) {
    throw new Error("renderFavoritesGrid: missing element #favorites-grid");
  }

  const entries = storage === null ? [] : await storage.list();
  const sorted = sortByNewestFirst(entries);
  setFavoritesCount(sorted.length);

  gridElement.innerHTML = "";
  for (const entry of sorted.slice(0, FAVORITES_PER_PAGE)) {
    const cell = await createFavoriteCell(entry);
    if (cell !== null) gridElement.appendChild(cell);
  }
}

/**
 * Order the works by the time they were saved, newest first.
 *
 * The timestamp is an ISO 8601 instant, so comparing the strings compares the
 * instants.
 */
function sortByNewestFirst(entries: FavoriteEntry[]): FavoriteEntry[] {
  return [...entries].sort((a, b) => {
    if (a.ts === b.ts) return 0;
    return a.ts < b.ts ? 1 : -1;
  });
}

/**
 * Build one cell: a link that opens the saved work, holding its thumbnail.
 *
 * The cell is a plain link. Removing a work from the list is done on the
 * opened page, so the grid has no control of its own to press.
 */
async function createFavoriteCell(
  entry: FavoriteEntry,
): Promise<HTMLElement | null> {
  let thumbnailUri: string;
  try {
    thumbnailUri = await renderThumbnailUri(entry.params);
  } catch (error) {
    // One work that cannot be drawn must not take the whole grid down: the
    // reader can still open the others.
    console.error(
      "favorites: cannot render the thumbnail of",
      entry.id,
      error,
    );
    return null;
  }

  const link = document.createElement("a");
  link.className = "favorite-cell";
  link.href = buildRestoreUrl(entry.params, globalThis.location.search);
  link.setAttribute("aria-label", cellLabel(entry));

  const image = document.createElement("img");
  image.className = "favorite-thumbnail";
  // The link carries the name of the work; the image itself is the picture.
  image.alt = "";
  image.src = thumbnailUri;
  link.appendChild(image);

  return link;
}

/**
 * The name of a saved work, for the link that opens it.
 *
 * The artwork's title is the only text a saved work carries, and it is stored
 * the way the codec stores it: a compression flag followed by the text. A
 * plain title starts with "~"; a compressed one cannot be read without
 * decoding the artwork, and the work's id stands in for it.
 */
function cellLabel(entry: FavoriteEntry): string {
  const title = readTitleParam(entry.params);
  return title ?? entry.id;
}

function readTitleParam(params: string): string | null {
  for (const part of params.split("&")) {
    const equals = part.indexOf("=");
    if (equals === -1) continue;
    if (part.slice(0, equals) !== "title") continue;
    const value = part.slice(equals + 1);
    if (!value.startsWith("~")) return null;
    try {
      return decodeURIComponent(value.slice(1));
    } catch {
      return null;
    }
  }
  return null;
}
