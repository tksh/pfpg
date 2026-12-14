import { buildRestoreUrl, type FavoriteEntry } from "favorites/favorite-entry";
import { applyThumbnail, renderThumbnail } from "favorites/render-thumbnail";
import { type FavoritesStorage } from "favorites/storage";
import { t } from "i18n/i18n";
import { onUrlStateChange } from "state/url-state-manager";
import {
  currentSidePanel,
  onSidePanelChange,
  setFavoritesCount,
} from "tab-ui/side-panel";

export {
  clampFavoritesPage,
  FAVORITES_PER_PAGE,
  favoritesPageCount,
  findFavoritePage,
  initFavoritesGrid,
  type PaginationElements,
  renderFavoritesGrid,
  setActiveFavoriteId,
  sortByNewestFirst,
  updatePaginationControls,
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

// The canonical id of the work on screen. The grid marks the cell with this
// id, so the mark follows the artwork rather than the URL text.
let activeFavoriteId: string | null = null;

// The cells on the current page, kept so a change of the work on screen can
// update their marks without drawing the thumbnails again. The params are kept
// too: the restore link is rebuilt from the current URL when the settings
// change.
let renderedCells: Array<
  { element: HTMLAnchorElement; id: string; params: string }
> = [];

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
 * The page that holds a work in a list ordered newest first.
 *
 * `null` means the work is not in the list, so there is no page to open; the
 * caller then keeps the page it already has.
 */
function findFavoritePage(
  works: FavoriteEntry[],
  id: string | null,
): number | null {
  if (id === null) return null;
  const index = works.findIndex((work) => work.id === id);
  if (index === -1) return null;
  return Math.floor(index / FAVORITES_PER_PAGE) + 1;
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

  onSidePanelChange(() => updatePagination());
  // The restore links carry the page's settings, so a setting change has to
  // rebuild them: the cells are not drawn again for a theme or panel change.
  onUrlStateChange(refreshCellLinks);
}

interface RenderFavoritesGridOptions {
  // Open the page that holds the work on screen. Only the first draw asks for
  // this: saving and removing keep the page the reader is looking at.
  focusActiveWork?: boolean;
}

/**
 * Draw the favorites grid.
 *
 * The newest work comes first: the list is ordered by the time it was saved,
 * and saving a work that is already saved keeps the first timestamp, so the
 * order does not jump around when the reader saves a work twice.
 *
 * The page defaults to the one the reader is on. A newly saved work asks for
 * the first page, because that is where it appears. The first draw of a page
 * asks for the work on screen instead, so its marked cell is visible.
 */
async function renderFavoritesGrid(
  storage: FavoritesStorage | null,
  page?: number,
  options: RenderFavoritesGridOptions = {},
): Promise<void> {
  const entries = storage === null ? [] : await storage.list();
  savedWorks = sortByNewestFirst(entries);
  setFavoritesCount(savedWorks.length);
  const focusedPage = options.focusActiveWork
    ? findFavoritePage(savedWorks, activeFavoriteId)
    : null;
  currentPage = page ?? focusedPage ?? currentPage;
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
  renderedCells = [];
  const start = (currentPage - 1) * FAVORITES_PER_PAGE;
  for (const entry of savedWorks.slice(start, start + FAVORITES_PER_PAGE)) {
    const cell = await createFavoriteCell(entry);
    if (cell !== null) {
      gridElement.appendChild(cell);
      renderedCells.push({ element: cell, id: entry.id, params: entry.params });
    }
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
 * Mark the cell of the work on screen.
 *
 * The renderer fires often while settings change. Only the marks are moved
 * here: the thumbnails and the page stay as they are, so editing a colour does
 * not draw nine images again.
 */
function setActiveFavoriteId(id: string | null): void {
  if (id === activeFavoriteId) return;
  activeFavoriteId = id;
  for (const cell of renderedCells) {
    if (cell.id === id) markCellActive(cell.element);
    else clearCellActive(cell.element);
  }
}

function markCellActive(cell: HTMLElement): void {
  cell.classList.add("is-active");
  cell.setAttribute("aria-current", "page");
}

/**
 * Rebuild the restore links from the current URL.
 *
 * The saved params stay first; the page's own settings follow. A theme or
 * side-panel change rewrites the URL without drawing the grid again, so the
 * links would otherwise open the settings that were current at the last draw.
 */
function refreshCellLinks(): void {
  for (const cell of renderedCells) {
    cell.element.href = buildRestoreUrl(
      cell.params,
      globalThis.location.search,
    );
  }
}

function clearCellActive(cell: HTMLElement): void {
  cell.classList.remove("is-active");
  cell.removeAttribute("aria-current");
}

/**
 * Build one cell: a link that opens the saved work, holding its thumbnail.
 *
 * The cell is a plain link. Removing a work from the list is done on the
 * opened page, so the grid has no control of its own to press.
 */
async function createFavoriteCell(
  entry: FavoriteEntry,
): Promise<HTMLAnchorElement | null> {
  let thumbnail;
  try {
    thumbnail = await renderThumbnail(entry.params);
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
  link.setAttribute("data-favorite-id", entry.id);
  link.setAttribute("aria-label", cellLabel(entry));
  if (entry.id === activeFavoriteId) markCellActive(link);

  const image = document.createElement("img");
  image.className = "favorite-thumbnail";
  // The link carries the name of the work; the image itself is the picture.
  image.alt = "";
  applyThumbnail(image, thumbnail);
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
 * The elements of a pagination row.
 */
interface PaginationElements {
  container: HTMLElement;
  indicator: HTMLElement;
  previous: HTMLButtonElement;
  next: HTMLButtonElement;
}

/**
 * Draw a pagination row, or hide it when it has nothing to do.
 *
 * The favorites grid and the shared preview use the same row: one page needs
 * no controls. The grid also hides it while the SVG panel is open, which is
 * why visibility is a parameter rather than a rule inside.
 */
function updatePaginationControls(
  elements: PaginationElements,
  page: number,
  pageCount: number,
  visible = true,
): void {
  elements.container.hidden = !visible || pageCount <= 1;
  elements.indicator.textContent = t("favorites.page", {
    page,
    pages: pageCount,
  });
  elements.previous.disabled = page <= 1;
  elements.next.disabled = page >= pageCount;
}

/**
 * Write the pagination row: the page number and the two buttons.
 *
 * The row belongs to the favorites panel: it is shown while that panel is
 * open, and only when the list needs more than one page.
 */
function updatePagination(): void {
  const paginationElement = document.getElementById("favorites-pagination");
  if (paginationElement === null) {
    throw new Error("updatePagination: missing element #favorites-pagination");
  }
  const indicatorElement = document.getElementById("favorites-page-indicator");
  if (indicatorElement === null) {
    throw new Error(
      "updatePagination: missing element #favorites-page-indicator",
    );
  }
  const prevButton = document.getElementById("favorites-prev-page");
  if (prevButton === null) {
    throw new Error("updatePagination: missing element #favorites-prev-page");
  }
  const nextButton = document.getElementById("favorites-next-page");
  if (nextButton === null) {
    throw new Error("updatePagination: missing element #favorites-next-page");
  }

  updatePaginationControls(
    {
      container: paginationElement,
      indicator: indicatorElement,
      previous: prevButton as HTMLButtonElement,
      next: nextButton as HTMLButtonElement,
    },
    currentPage,
    currentPageCount,
    currentSidePanel() === "favorites",
  );
}
