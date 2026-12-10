import { FAVORITES_PER_PAGE } from "favorites/grid";
import { renderThumbnailUri } from "favorites/render-thumbnail";
import { decodeSharePayload, SHARE_HASH_PREFIX } from "favorites/share-url";
import { type FavoritesStorage } from "favorites/storage";
import { t } from "i18n/i18n";

export { initFavoritesShare };

/**
 * The share UI: the import dialog that opens on a `#fav=` fragment.
 *
 * The dialog is the only state. The favorites panel stays on the reader's own
 * list, so the grid and the panel heading keep their behavior.
 */

let storage: FavoritesStorage | null = null;

// The loader is shared by startup and `hashchange`. Each load takes a number,
// and a result that is no longer the newest is discarded.
let loadGeneration = 0;

// The preview is drawn asynchronously, so it has a generation of its own.
let previewGeneration = 0;

let sharedItems: string[] = [];
let skippedItems = 0;
let importPage = 1;
let receivedUrl = "";

// Whether a save is running. A hashchange is ignored while it is, so the set
// cannot be swapped under a write.
const modalIsRunning = false;

let noticeTimer: number | undefined;

/**
 * Wire the share dialog and read the fragment the page was opened with.
 *
 * The startup call is not awaited by `initFavorites`: a shared set is a second
 * surface next to the reader's own list, and the favorites panel must not wait
 * for a decode before it draws.
 */
async function initFavoritesShare(
  favoritesStorage: FavoritesStorage | null,
): Promise<void> {
  storage = favoritesStorage;

  wireImportDialog();
  globalThis.addEventListener("hashchange", handleHashChange);

  await loadSharedFragment(globalThis.location.hash);
}

function wireImportDialog(): void {
  getButton("favorites-import-prev").addEventListener("click", async () => {
    await turnImportPage(-1);
  });
  getButton("favorites-import-next").addEventListener("click", async () => {
    await turnImportPage(1);
  });
  getButton("favorites-import-copy").addEventListener("click", async () => {
    await copyReceivedUrl();
  });
  getButton("favorites-import-close").addEventListener("click", () => {
    closeImportModal();
  });

  const dialog = getDialog("favorites-import-modal");
  dialog.addEventListener("close", () => {
    // A draw that is still running must not land in a closed dialog.
    previewGeneration++;
  });

  updateStorageAvailability();
}

/**
 * Read one fragment.
 *
 * A fragment that is not `#fav=` is ignored: other anchors belong to the
 * browser. An invalid payload leaves the URL alone, tells the reader, and
 * closes the dialog when a save is not running.
 */
async function loadSharedFragment(hash: string): Promise<void> {
  const generation = ++loadGeneration;
  if (!hash.startsWith(SHARE_HASH_PREFIX)) return;

  const payload = hash.slice(SHARE_HASH_PREFIX.length);
  let decoded: { items: string[]; skipped: number };
  try {
    decoded = await decodeSharePayload(payload);
  } catch (error) {
    if (generation !== loadGeneration) return;
    console.warn("favorites: cannot read the shared set", error);
    showNotice(t("favorites.import.loadFailed"));
    if (!modalIsRunning) closeImportModal();
    return;
  }

  if (generation !== loadGeneration) return;
  await openImportDialog(decoded.items, decoded.skipped, generation);
}

async function openImportDialog(
  items: string[],
  skipped: number,
  generation: number,
): Promise<void> {
  sharedItems = items;
  skippedItems = skipped;
  importPage = 1;
  // The received URL is kept as it was when the set was read, so the copy
  // control forwards exactly this set even after the field is clipped.
  receivedUrl = globalThis.location.href;

  const urlField = getInput("favorites-import-url");
  urlField.value = receivedUrl;

  const currentCount = await readCurrentCount();
  if (generation !== loadGeneration) return;

  updateImportSummary(currentCount);
  updateStorageAvailability();
  await renderImportPreview(generation);
  if (generation !== loadGeneration) return;

  getDialog("favorites-import-modal").showModal();
}

async function readCurrentCount(): Promise<number | null> {
  if (storage === null) return null;
  try {
    return (await storage.list()).length;
  } catch (error) {
    console.error("favorites: cannot count the saved works", error);
    return null;
  }
}

function updateImportSummary(currentCount: number | null): void {
  const summary = getElement("favorites-import-summary");
  summary.textContent = t("favorites.import.summary", {
    shared: sharedItems.length,
    current: currentCount === null ? "—" : currentCount,
  });

  const skipped = getElement("favorites-import-skipped");
  skipped.hidden = skippedItems === 0;
  if (skippedItems > 0) {
    skipped.textContent = t("favorites.import.skipped", {
      count: skippedItems,
    });
  }
}

async function renderImportPreview(generation: number): Promise<void> {
  const token = ++previewGeneration;
  const preview = getElement("favorites-import-preview");
  preview.innerHTML = "";

  const pageCount = Math.max(
    1,
    Math.ceil(sharedItems.length / FAVORITES_PER_PAGE),
  );
  importPage = Math.min(Math.max(importPage, 1), pageCount);
  const start = (importPage - 1) * FAVORITES_PER_PAGE;

  for (
    const params of sharedItems.slice(start, start + FAVORITES_PER_PAGE)
  ) {
    const cell = createPreviewCell();
    preview.appendChild(cell.element);
    try {
      const thumbnailUri = await renderThumbnailUri(params);
      if (
        token !== previewGeneration || generation !== loadGeneration
      ) {
        return;
      }
      cell.image.src = thumbnailUri;
    } catch (error) {
      // One item that cannot be drawn must not hide the others; the cell
      // stays as a placeholder.
      console.error("favorites: cannot draw a shared work", error);
      cell.element.textContent = "?";
      cell.element.classList.add("is-unavailable");
    }
  }

  if (token !== previewGeneration || generation !== loadGeneration) return;
  updateImportPagination(pageCount);
}

function createPreviewCell(): {
  element: HTMLElement;
  image: HTMLImageElement;
} {
  const element = document.createElement("div");
  element.className = "favorite-cell favorite-preview-cell";
  element.setAttribute("aria-hidden", "true");

  const image = document.createElement("img");
  image.className = "favorite-thumbnail";
  image.alt = "";
  element.appendChild(image);

  return { element, image };
}

function updateImportPagination(pageCount: number): void {
  getElement("favorites-import-page-indicator").textContent = t(
    "favorites.page",
    { page: importPage, pages: pageCount },
  );
  getButton("favorites-import-prev").disabled = importPage <= 1;
  getButton("favorites-import-next").disabled = importPage >= pageCount;
}

async function turnImportPage(delta: number): Promise<void> {
  importPage += delta;
  await renderImportPreview(loadGeneration);
}

async function copyReceivedUrl(): Promise<void> {
  try {
    await navigator.clipboard.writeText(receivedUrl);
    showNotice(t("msg.copied"));
  } catch (error) {
    // The field stays as the manual fallback.
    console.error("favorites: cannot copy the received URL", error);
  }
}

function updateStorageAvailability(): void {
  const unavailable = storage === null;
  getButton("favorites-import-add").disabled = unavailable;
  getButton("favorites-import-replace").disabled = unavailable;
  getElement("favorites-import-storage-note").hidden = !unavailable;
}

async function handleHashChange(): Promise<void> {
  if (modalIsRunning) {
    showNotice(t("favorites.import.running"));
    return;
  }
  closeImportModal();
  await loadSharedFragment(globalThis.location.hash);
}

function closeImportModal(): void {
  const dialog = getDialog("favorites-import-modal");
  if (dialog.open) dialog.close();
}

function showNotice(message: string): void {
  const notice = getElement("favorites-share-notice");
  notice.textContent = message;
  notice.hidden = false;
  if (noticeTimer !== undefined) globalThis.clearTimeout(noticeTimer);
  noticeTimer = globalThis.setTimeout(() => {
    notice.hidden = true;
  }, 6_000);
}

function getDialog(id: string): HTMLDialogElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`favorites share: missing element #${id}`);
  }
  return element as HTMLDialogElement;
}

function getElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`favorites share: missing element #${id}`);
  }
  return element;
}

function getInput(id: string): HTMLInputElement {
  return getElement(id) as HTMLInputElement;
}

function getButton(id: string): HTMLButtonElement {
  return getElement(id) as HTMLButtonElement;
}
