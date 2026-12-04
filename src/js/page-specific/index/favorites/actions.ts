import {
  refreshActionButton,
  setSvgButtonLabelProvider,
} from "button/update-button-text";
import { computeCanonicalId } from "favorites/canonical-id";
import { extractFavoriteParams } from "favorites/favorite-entry";
import { renderFavoritesGrid, setActiveFavoriteId } from "favorites/grid";
import { type FavoritesStorage } from "favorites/storage";
import { t } from "i18n/i18n";
import { uploadFavoriteImage } from "shared-image/generate-and-upload";
import { onRender } from "svg-to-png";
import { currentSidePanel, onSidePanelChange } from "tab-ui/side-panel";

export {
  addCurrentToFavorites,
  favoritesActionIsActive,
  initFavoritesActions,
  removeCurrentFromFavorites,
  runFavoritesAction,
  syncFavoritesButtonState,
};

/**
 * Uploads the image of a saved work.
 *
 * The upload needs the network, so the tests replace it with a stand-in.
 */
type FavoriteImageUploader = (canonicalId: string) => Promise<string>;

// The opened storage, or null when the browser cannot keep favorites.
let storage: FavoritesStorage | null = null;

// Uploads the image of a saved work.
let uploadImage: FavoriteImageUploader = uploadFavoriteImage;

// The works whose image was uploaded already. The same work is uploaded once:
// a reader who saves the same picture twice does not need a second copy of it.
const uploadedIds = new Set<string>();

// Whether the work on screen is one of the saved ones. The answer comes from
// the database, so it is read asynchronously; the button shows the answer it
// has.
let currentWorkIsSaved = false;

// The sync that is running now. A render can start a new one before the
// previous one answered, and only the newest answer describes the screen.
let syncGeneration = 0;

/**
 * Register the favorites action.
 *
 * The favorites panel gives the SVG action button a different job: it adds
 * the work on screen to the list, or takes it out again. The button's label
 * and its click follow the panel, so this module owns both.
 */
function initFavoritesActions(
  favoritesStorage: FavoritesStorage | null,
  uploader: FavoriteImageUploader = uploadFavoriteImage,
): void {
  storage = favoritesStorage;
  uploadImage = uploader;

  // A new session starts with an empty memory: the works of the previous
  // session may have been uploaded already, but this session cannot know it.
  uploadedIds.clear();

  onSidePanelChange((sidePanel) => {
    if (sidePanel === "favorites") {
      setSvgButtonLabelProvider(favoritesButtonLabel);
    } else {
      setSvgButtonLabelProvider(null);
    }
    refreshActionButton("svg-action-button");
    updateButtonAvailability();
  });

  // The panel was applied before this ran, so the first label is set here.
  if (favoritesActionIsActive()) {
    setSvgButtonLabelProvider(favoritesButtonLabel);
  }
  refreshActionButton("svg-action-button");
  updateButtonAvailability();

  // The work on screen may already be saved; the button says so.
  syncFavoritesButtonState();

  // The work on screen changes with every render, and so does the answer.
  onRender(() => {
    syncFavoritesButtonState();
  });
}

/**
 * Whether the button is doing the favorites action.
 *
 * The favorites action belongs to the favorites panel. In the SVG panel the
 * button downloads or copies the SVG as it always did.
 */
function favoritesActionIsActive(): boolean {
  return currentSidePanel() === "favorites";
}

/**
 * The label of the button in the favorites panel.
 *
 * It says what the click will do: add the work on screen, or take it out
 * again.
 */
function favoritesButtonLabel(): string {
  return currentWorkIsSaved ? t("favorites.remove") : t("favorites.add");
}

/**
 * Disable the button when the browser cannot keep favorites.
 *
 * A save that cannot be saved must not look like it worked. The SVG action
 * still works, so the button is only disabled while it is the favorites
 * action.
 */
function updateButtonAvailability(): void {
  const button = document.getElementById("svg-action-button");
  if (button === null) {
    throw new Error(
      "updateButtonAvailability: missing element #svg-action-button",
    );
  }
  (button as HTMLButtonElement).disabled = storage === null &&
    favoritesActionIsActive();
}

/**
 * The work on screen: its id and the params that describe it.
 *
 * The params are checked on the way: a work that cannot be drawn is not a
 * work, and the reason is reported rather than swallowed.
 */
interface CurrentWork {
  id: string;
  params: string;
}

async function resolveCurrentWork(): Promise<CurrentWork | null> {
  try {
    const params = extractFavoriteParams(globalThis.location.search);
    const id = await computeCanonicalId(params);
    return { id, params };
  } catch (error) {
    console.error("favorites: cannot read the work on screen", error);
    return null;
  }
}

/**
 * Add the work on screen to the favorites.
 *
 * The registration succeeds even when the upload fails: the work is what the
 * reader asked for, the image is a copy of it.
 */
async function addCurrentToFavorites(): Promise<void> {
  if (storage === null) {
    console.error(
      "favorites: cannot save; this browser cannot keep favorites",
    );
    return;
  }

  const work = await resolveCurrentWork();
  if (work === null) return;
  await addWork(storage, work);
}

/**
 * Take the work on screen out of the favorites.
 *
 * The Cloudinary asset is left alone: deleting it is outside the scope of
 * this step, and the id of the work is the name of the asset.
 */
async function removeCurrentFromFavorites(): Promise<void> {
  if (storage === null) {
    console.error(
      "favorites: cannot remove; this browser cannot keep favorites",
    );
    return;
  }

  const work = await resolveCurrentWork();
  if (work === null) return;
  await removeWork(storage, work);
}

/**
 * Do what the button says: add the work on screen, or take it out again.
 *
 * The saved state is read from the database rather than taken from the
 * label: the label is drawn from an answer that may still be on its way, and
 * the click must do what the reader expects.
 */
async function runFavoritesAction(): Promise<void> {
  if (storage === null) {
    console.error(
      "favorites: cannot save; this browser cannot keep favorites",
    );
    return;
  }

  const work = await resolveCurrentWork();
  if (work === null) return;

  const entry = await storage.get(work.id);
  if (entry === undefined) {
    await addWork(storage, work);
    return;
  }
  await removeWork(storage, work);
}

/**
 * Save the work and upload its image.
 */
async function addWork(
  favoritesStorage: FavoritesStorage,
  work: CurrentWork,
): Promise<void> {
  await favoritesStorage.add(work.id, work.params);

  // The new work is the newest one, so it belongs on the first page, and it
  // is the work on screen, so its cell is marked as soon as the page is drawn.
  setActiveFavoriteId(work.id);
  await renderFavoritesGrid(favoritesStorage, 1);
  currentWorkIsSaved = true;
  refreshActionButton("svg-action-button");

  // The upload is a side effect of the save. A failed upload leaves the work
  // saved: the work is what the reader asked for, the image is a copy of it.
  if (!uploadedIds.has(work.id)) {
    try {
      await uploadImage(work.id);
      uploadedIds.add(work.id);
    } catch (error) {
      console.error("favorites: cannot upload the saved work", error);
    }
  }
}

/**
 * Take the work out of the list.
 */
async function removeWork(
  favoritesStorage: FavoritesStorage,
  work: CurrentWork,
): Promise<void> {
  await favoritesStorage.remove(work.id);

  // The work is no longer in the list, so no cell is the current one. The
  // page stays where the reader was, clamped when the list got shorter.
  setActiveFavoriteId(null);
  await renderFavoritesGrid(favoritesStorage);
  currentWorkIsSaved = false;
  refreshActionButton("svg-action-button");
}

/**
 * Read whether the work on screen is saved, and show it.
 *
 * The work on screen changes with every render, and so does the answer, so
 * the check runs again on every render. It is asynchronous: the id of the
 * work is computed from the params, and the list is read from the database.
 * The id is returned so the first draw can open the page that holds the work.
 */
async function syncFavoritesButtonState(): Promise<string | null> {
  const generation = ++syncGeneration;
  let currentWorkId: string | null = null;
  try {
    if (storage === null) {
      if (generation !== syncGeneration) return null;
      currentWorkIsSaved = false;
      setActiveFavoriteId(null);
      return null;
    }
    const params = extractFavoriteParams(globalThis.location.search);
    const id = await computeCanonicalId(params);
    const entry = await storage.get(id);
    if (generation !== syncGeneration) return null;
    currentWorkId = id;
    currentWorkIsSaved = entry !== undefined;
    setActiveFavoriteId(id);
  } catch (error) {
    if (generation !== syncGeneration) return null;
    currentWorkIsSaved = false;
    setActiveFavoriteId(null);
    console.error(
      "favorites: cannot read the saved state of the work on screen",
      error,
    );
  }
  if (favoritesActionIsActive()) {
    refreshActionButton("svg-action-button");
  }
  return currentWorkId;
}
