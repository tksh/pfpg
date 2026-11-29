import { buildRestoreUrl, type FavoriteEntry } from "favorites/favorite-entry";
import { renderThumbnailUri } from "favorites/render-thumbnail";
import { type FavoritesStorage } from "favorites/storage";
import { t } from "i18n/i18n";
import {
  currentSidePanel,
  onSidePanelChange,
  setFavoritesCount,
} from "tab-ui/side-panel";

export {
  clampFavoritesPage,
  FAVORITES_PER_PAGE,
  favoritesPageCount,
  initFavoritesGrid,
  renderFavoritesGrid,
};

/**
 * How many works one page of the grid holds: three by three.
 *
 * The grid is one square, so nine square cells fill it exactly.
 */
const FAVORITES_PER_PAGE = 9;

// The list and the page the reader is on. The page lives in memory: it is a
// view of the list, not a state of the artwork, so it does not belong in the
// URL.
let savedWorks: FavoriteEntry[] = [];
let currentPage = 1;
let currentPageCount = 1;

/**
 * How many pages a list of this many works takes.
 *
 * A list that fits on one page still has one page: the page number is 1 and
 * the pagination row is hidden, but the number is never 0.
 */
function favoritesPageCount(workCount: number): number {
  return Math.max(1, Math.ceil(workCount / FAVORITES_PER_PAGE));
}

/**
 * Keep the page inside the list.
 *
 * The list changes when a work is saved or removed, so a page that was there
 * a moment ago may not exist any more.
 */
function clampFavoritesPage(page: number, pageCount: number): number {
  return Math.min(Math.max(page, 1), pageCount);
}

/**
 * Wire the grid's own controls.
 *
 * The page buttons and the panel switch are the two things that change what
 * the grid shows. The grid asks to be told about the panel switch, so the
 * dependency between the two runs one way.
 */
function initFavoritesGrid(): void {
  const prevButton = document.getElementById("favorites-prev-page");
  if (prevButton === null) {
    throw new Error("initFavoritesGrid: missing element #favorites-prev-page");
  }
  const nextButton = document.getElementById("favorites-next-page");
  if (nextButton === null) {
    throw new Error("initFavoritesGrid: missing element #favorites-next-page");
  }

  prevButton.addEventListener("click", () => turnPage(-1));
  nextButton.addEventListener("click", () => turnPage(1));

  onSidePanelChange(() => updatePaginationVisibility());
}

/**
 * Draw the favorites grid.
 *
 * The newest work comes first: the list is ordered by the time it was saved,
 * and saving a work that is already saved keeps the first timestamp, so the
 * order does not jump around when the reader saves a work twice.
 *
 * The page defaults to the one the reader is on. A newly saved work asks for
 * the first page, because that is where it appears.
 */
async function renderFavoritesGrid(
  storage: FavoritesStorage | null,
  page: number = currentPage,
): Promise<void> {
  const entries = storage === null ? [] : await storage.list();
  savedWorks = sortByNewestFirst(entries);
  setFavoritesCount(savedWorks.length);
  currentPage = page;
  await drawCurrentPage();
}

/**
 * Draw the page the reader is on.
 *
 * The whole list is kept in memory, so turning the page does not read the
 * database again.
 */
async function drawCurrentPage(): Promise<void> {
  const gridElement = document.getElementById("favorites-grid");
  if (gridElement === null) {
    throw new Error("drawCurrentPage: missing element #favorites-grid");
  }

  currentPageCount = favoritesPageCount(savedWorks.length);
  currentPage = clampFavoritesPage(currentPage, currentPageCount);

  gridElement.innerHTML = "";
  const start = (currentPage - 1) * FAVORITES_PER_PAGE;
  for (const entry of savedWorks.slice(start, start + FAVORITES_PER_PAGE)) {
    const cell = await createFavoriteCell(entry);
    if (cell !== null) gridElement.appendChild(cell);
  }

  updateEmptyState(savedWorks.length);
  updatePagination();
}

/**
 * Show the empty message while the list holds no work.
 *
 * The message stands in for the grid rather than joining it: the grid holds
 * the works, and the number of its children has to stay the number of works.
 */
function updateEmptyState(workCount: number): void {
  const gridElement = document.getElementById("favorites-grid");
  if (gridElement === null) {
    throw new Error("updateEmptyState: missing element #favorites-grid");
  }
  const emptyElement = document.getElementById("favorites-empty");
  if (emptyElement === null) {
    throw new Error("updateEmptyState: missing element #favorites-empty");
  }
  const isEmpty = workCount === 0;
  gridElement.hidden = isEmpty;
  emptyElement.hidden = !isEmpty;
}

/**
 * Show the page the reader asked for.
 *
 * The page buttons are disabled at the ends of the list, so this cannot walk
 * past it; the clamp in `drawCurrentPage()` is the second line of defence.
 */
async function turnPage(delta: number): Promise<void> {
  currentPage += delta;
  try {
    await drawCurrentPage();
  } catch (error: unknown) {
    console.error("favorites: cannot draw the page", error);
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

/**
 * Write the pagination row: the page number and the two buttons.
 */
function updatePagination(): void {
  updatePaginationVisibility();

  const indicatorElement = document.getElementById("favorites-page-indicator");
  if (indicatorElement === null) {
    throw new Error(
      "updatePagination: missing element #favorites-page-indicator",
    );
  }
  indicatorElement.textContent = t("favorites.page", {
    page: currentPage,
    pages: currentPageCount,
  });

  const prevButton = document.getElementById("favorites-prev-page");
  if (prevButton === null) {
    throw new Error("updatePagination: missing element #favorites-prev-page");
  }
  (prevButton as HTMLButtonElement).disabled = currentPage <= 1;

  const nextButton = document.getElementById("favorites-next-page");
  if (nextButton === null) {
    throw new Error("updatePagination: missing element #favorites-next-page");
  }
  (nextButton as HTMLButtonElement).disabled = currentPage >= currentPageCount;
}

/**
 * Show the pagination row only when it has something to do.
 *
 * The row belongs to the favorites panel: it is shown while that panel is
 * open, and only when the list needs more than one page.
 */
function updatePaginationVisibility(): void {
  const paginationElement = document.getElementById("favorites-pagination");
  if (paginationElement === null) {
    throw new Error(
      "updatePaginationVisibility: missing element #favorites-pagination",
    );
  }
  const favoritesOpen = currentSidePanel() === "favorites";
  paginationElement.hidden = !favoritesOpen || currentPageCount <= 1;
}
