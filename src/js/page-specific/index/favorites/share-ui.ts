import {
  clampFavoritesPage,
  FAVORITES_PER_PAGE,
  favoritesPageCount,
  renderFavoritesGrid,
  sortByNewestFirst,
  updatePaginationControls,
} from "favorites/grid";
import { applyThumbnail, renderThumbnail } from "favorites/render-thumbnail";
import {
  applyImport,
  type ImportCounts,
  prepareImport,
} from "favorites/share-import";
import {
  buildShareUrl,
  decodeSharePayload,
  SHARE_HASH_PREFIX,
  sharePageQuery,
} from "favorites/share-url";
import { type FavoritesStorage } from "favorites/storage";
import { t } from "i18n/i18n";
import { currentSidePanel, onSidePanelChange } from "tab-ui/side-panel";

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
let importPageCount = 1;
let receivedUrl = "";

// Whether a save is running. A hashchange is ignored while it is, so the set
// cannot be swapped under a write.
let modalIsRunning = false;

// The abort control of the running save, if there is one.
let abortController: AbortController | null = null;

let noticeTimer: number | undefined;

// How long an import may run before the progress line and the stop control
// appear. A small set closes before this, so its controls never flash.
let abortRevealMs = 300;

// The pending reveal, if an import is running.
let runningRevealTimer: number | undefined;

// The export dialog builds its URL when it opens. A generation number drops a
// result that belongs to an earlier opening.
let exportGeneration = 0;

/**
 * Wire the share dialog and read the fragment the page was opened with.
 *
 * The startup call is not awaited by `initFavorites`: a shared set is a second
 * surface next to the reader's own list, and the favorites panel must not wait
 * for a decode before it draws.
 */
async function initFavoritesShare(
  favoritesStorage: FavoritesStorage | null,
  options: { abortRevealMs?: number } = {},
): Promise<void> {
  storage = favoritesStorage;
  abortRevealMs = options.abortRevealMs ?? 300;

  wireImportDialog();
  wireExportDialog();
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
  getButton("favorites-import-apply").addEventListener("click", async () => {
    await applyImportChoice();
  });
  for (
    const id of [
      "favorites-import-merge",
      "favorites-import-replace",
      "favorites-import-discard",
    ]
  ) {
    getInput(id).addEventListener("change", () => {
      updateStorageAvailability();
    });
  }
  getButton("favorites-import-abort").addEventListener("click", () => {
    abortController?.abort();
  });

  const dialog = getDialog("favorites-import-modal");
  dialog.addEventListener("close", () => {
    // A draw that is still running must not land in a closed dialog, and the
    // received URL (which may be close to 1 MiB) must not stay in the DOM.
    previewGeneration++;
    sharedItems = [];
    skippedItems = 0;
    importPage = 1;
    receivedUrl = "";
    getInput("favorites-import-url").value = "";
    getElement("favorites-import-preview").innerHTML = "";
  });
  dialog.addEventListener("cancel", (event) => {
    // Escape must not close the dialog while the write is being prepared.
    if (modalIsRunning) event.preventDefault();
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

  // Every new set starts on the safe choice. A replacement must not be one
  // click away because the previous set was left on Replace.
  const defaultChoice = storage === null ? "discard" : "merge";
  getInput("favorites-import-merge").checked = defaultChoice === "merge";
  getInput("favorites-import-replace").checked = false;
  getInput("favorites-import-discard").checked = defaultChoice === "discard";

  const currentCount = await readCurrentCount();
  if (generation !== loadGeneration) return;

  updateImportSummary(currentCount);
  updateStorageAvailability();
  if (generation !== loadGeneration) return;
  // Open first: a page of nine rasterized thumbnails must not keep the
  // dialog away while it is drawn.
  getDialog("favorites-import-modal").showModal();
  await renderImportPreview(generation);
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

  const pageCount = favoritesPageCount(sharedItems.length);
  importPageCount = pageCount;
  importPage = clampFavoritesPage(importPage, pageCount);
  const start = (importPage - 1) * FAVORITES_PER_PAGE;

  for (
    const params of sharedItems.slice(start, start + FAVORITES_PER_PAGE)
  ) {
    const cell = createPreviewCell();
    preview.appendChild(cell.element);
    try {
      const thumbnail = await renderThumbnail(params);
      if (
        token !== previewGeneration || generation !== loadGeneration
      ) {
        return;
      }
      applyThumbnail(cell.image, thumbnail);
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
  importPageCount = pageCount;
  updatePaginationControls(
    {
      container: getElement("favorites-import-pagination"),
      indicator: getElement("favorites-import-page-indicator"),
      previous: getButton("favorites-import-prev"),
      next: getButton("favorites-import-next"),
    },
    importPage,
    pageCount,
  );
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

function wireExportDialog(): void {
  getButton("favorites-share-button").addEventListener("click", async () => {
    await openExportDialog();
  });
  getButton("favorites-export-copy").addEventListener("click", async () => {
    await copyExportUrl();
  });
  getButton("favorites-export-close").addEventListener("click", () => {
    closeExportDialog();
  });

  const dialog = getDialog("favorites-export-modal");
  dialog.addEventListener("close", () => {
    // The URL may be close to 1 MiB; it must not stay in the DOM after the
    // dialog is gone.
    exportGeneration++;
    clearExportResult();
  });

  onSidePanelChange(() => updateShareButtonVisibility());
  updateShareButtonVisibility();
}

function updateShareButtonVisibility(): void {
  const button = getButton("favorites-share-button");
  button.hidden = currentSidePanel() !== "favorites";
  button.disabled = storage === null;
}

/**
 * Build the share URL once, when the dialog opens.
 *
 * Nothing is cached: every opening reads the current list and the current
 * artwork query, so a saved or removed work is always reflected.
 */
async function openExportDialog(): Promise<void> {
  const dialog = getDialog("favorites-export-modal");
  clearExportResult();
  dialog.showModal();
  const generation = ++exportGeneration;

  if (storage === null) {
    setExportStatus(t("favorites.export.storageUnavailable"));
    return;
  }
  if (typeof CompressionStream === "undefined") {
    setExportStatus(t("favorites.export.unsupported"));
    return;
  }

  setExportStatus(t("favorites.export.generating"));
  let entries;
  try {
    entries = sortByNewestFirst(await storage.list());
  } catch (error) {
    if (generation !== exportGeneration) return;
    console.error("favorites: cannot read the list for sharing", error);
    setExportStatus(t("favorites.export.failed"));
    return;
  }
  if (generation !== exportGeneration) return;

  if (entries.length === 0) {
    setExportStatus(t("favorites.export.empty"));
    return;
  }

  try {
    const result = await buildShareUrl(
      globalThis.location.origin + globalThis.location.pathname,
      sharePageQuery(globalThis.location.search),
      entries.map((entry) => entry.params),
    );
    if (generation !== exportGeneration) return;

    setExportStatus("");
    getInput("favorites-export-url").value = result.url;
    getButton("favorites-export-copy").disabled = false;
    getElement("favorites-export-count").textContent = result.included ===
        result.total
      ? t("favorites.export.count", { count: result.included })
      : t("favorites.export.countTruncated", {
        included: result.included,
        total: result.total,
      });
  } catch (error) {
    if (generation !== exportGeneration) return;
    console.error("favorites: cannot build a share URL", error);
    setExportStatus(t("favorites.export.failed"));
  }
}

async function copyExportUrl(): Promise<void> {
  const field = getInput("favorites-export-url");
  const button = getButton("favorites-export-copy");
  try {
    await navigator.clipboard.writeText(field.value);
    button.textContent = t("favorites.export.copied");
    globalThis.setTimeout(() => {
      button.textContent = t("favorites.export.copy");
    }, 1_500);
  } catch (error) {
    // The field stays as the manual fallback.
    console.error("favorites: cannot copy the share URL", error);
  }
}

function setExportStatus(message: string): void {
  getElement("favorites-export-status").textContent = message;
}

function clearExportResult(): void {
  getInput("favorites-export-url").value = "";
  getButton("favorites-export-copy").disabled = true;
  getButton("favorites-export-copy").textContent = t("favorites.export.copy");
  getElement("favorites-export-count").textContent = "";
  setExportStatus("");
}

function closeExportDialog(): void {
  const dialog = getDialog("favorites-export-modal");
  if (dialog.open) dialog.close();
}

function checkedImportChoice(): "merge" | "replace" | "discard" {
  if (getInput("favorites-import-replace").checked) return "replace";
  if (getInput("favorites-import-discard").checked) return "discard";
  return "merge";
}

function updateStorageAvailability(): void {
  const unavailable = storage === null;
  const running = modalIsRunning;
  // A browser without a database cannot merge or replace, but it can still
  // discard the shared part of the URL.
  getInput("favorites-import-merge").disabled = unavailable || running;
  getInput("favorites-import-replace").disabled = unavailable || running;
  getInput("favorites-import-discard").disabled = running;
  getButton("favorites-import-apply").disabled = running ||
    (unavailable && checkedImportChoice() !== "discard");
  getButton("favorites-import-close").disabled = running;
  getButton("favorites-import-prev").disabled = running || importPage <= 1;
  getButton("favorites-import-next").disabled = running ||
    importPage >= importPageCount;
  getElement("favorites-import-storage-note").hidden = !unavailable;
}

async function applyImportChoice(): Promise<void> {
  const choice = checkedImportChoice();
  if (choice === "discard") {
    discardSharedSet();
    return;
  }
  await saveSharedSet(choice);
}

/**
 * Drop the shared set without importing it.
 *
 * The database is untouched. Only this explicit choice removes the fragment:
 * the close control, Escape, and a backdrop click leave it for a later try.
 */
function discardSharedSet(): void {
  if (modalIsRunning) return;
  removeSharedFragment();
  closeImportModal();
  showNotice(t("favorites.import.discarded"));
}

/**
 * Resolve every item, then write the set in one transaction.
 *
 * Nothing is written until every id is resolved, so a cancel or a failure
 * leaves the list as it was. The fragment is removed only after the write
 * succeeds.
 */
async function saveSharedSet(mode: "merge" | "replace"): Promise<void> {
  if (storage === null || modalIsRunning) return;
  const favoritesStorage = storage;
  const controller = new AbortController();
  abortController = controller;
  setRunning(true);
  updateImportProgress(0, sharedItems.length);

  try {
    const prepared = await prepareImport(sharedItems, favoritesStorage, {
      signal: controller.signal,
      onProgress: updateImportProgress,
    });
    if (prepared === null) {
      // The reader cancelled: the database was never touched.
      setRunning(false);
      showNotice(t("favorites.import.aborted"));
      return;
    }
    if (prepared.entries.length === 0) {
      // Every item failed id resolution. A replacement would clear the list
      // and put nothing back, so stop before the write.
      setRunning(false);
      showNotice(t("favorites.import.nothingToImport"));
      return;
    }

    await applyImport(mode, prepared, favoritesStorage);
    await finishImport(mode, prepared.counts, favoritesStorage);
  } catch (error) {
    console.error("favorites: cannot save the shared set", error);
    showNotice(t("favorites.import.saveFailed"));
    setRunning(false);
  } finally {
    abortController = null;
  }
}

async function finishImport(
  mode: "merge" | "replace",
  counts: ImportCounts,
  favoritesStorage: FavoritesStorage,
): Promise<void> {
  removeSharedFragment();
  closeImportModal();
  setRunning(false);

  try {
    await renderFavoritesGrid(favoritesStorage, 1);
  } catch (error) {
    // The list was saved; a redraw failure must not be reported as a failed
    // save.
    console.error("favorites: cannot redraw the saved list", error);
  }

  showNotice(
    mode === "merge"
      ? t("favorites.import.result.added", {
        newly: counts.newly,
        existing: counts.existing,
        invalid: counts.invalid,
        duplicate: counts.duplicate,
      })
      : t("favorites.import.result.replaced", {
        shared: counts.unique,
        newly: counts.newly,
        remaining: counts.remaining,
        invalid: counts.invalid,
        duplicate: counts.duplicate,
      }),
  );
}

function setRunning(running: boolean): void {
  modalIsRunning = running;
  if (runningRevealTimer !== undefined) {
    globalThis.clearTimeout(runningRevealTimer);
    runningRevealTimer = undefined;
  }

  const runningRow = getElement("favorites-import-running");
  runningRow.hidden = true;
  if (running) {
    runningRevealTimer = globalThis.setTimeout(() => {
      runningRevealTimer = undefined;
      if (modalIsRunning) runningRow.hidden = false;
    }, abortRevealMs);
  }
  updateStorageAvailability();
}

function updateImportProgress(done: number, total: number): void {
  getElement("favorites-import-progress").textContent = t(
    "favorites.import.progress",
    { done, total },
  );
}

function removeSharedFragment(): void {
  globalThis.history.replaceState(
    {},
    "",
    `${globalThis.location.pathname}${globalThis.location.search}`,
  );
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
  // Unhide before writing so a live region that ignores hidden changes does
  // not miss the new text.
  notice.hidden = false;
  notice.textContent = message;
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
