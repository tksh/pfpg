import {
  getStateUrlsOfImageCustomization,
  getStateUrlsOfSvgOptimization,
  getStateUrlsOfUiConfiguration,
  removeUrlParams,
} from "state/url-state-manager";
import { type FavoritesStorage } from "favorites/storage";

export function initResetSettings(favorites: FavoritesStorage | null): void {
  const resetButton = document.getElementById("reset-settings");
  if (resetButton === null) {
    throw new Error("initResetSettings: missing element #reset-settings");
  }
  const imageCustomCheckbox = document.getElementById("image-custom") as
    | HTMLInputElement
    | null;
  if (imageCustomCheckbox === null) {
    throw new Error("initResetSettings: missing element #image-custom");
  }
  const uiConfigCheckbox = document.getElementById("ui-config") as
    | HTMLInputElement
    | null;
  if (uiConfigCheckbox === null) {
    throw new Error("initResetSettings: missing element #ui-config");
  }
  const svgOptimizeCheckbox = document.getElementById("svg-optimize") as
    | HTMLInputElement
    | null;
  if (svgOptimizeCheckbox === null) {
    throw new Error("initResetSettings: missing element #svg-optimize");
  }
  const favoritesCheckbox = document.getElementById("favorites") as
    | HTMLInputElement
    | null;
  if (favoritesCheckbox === null) {
    throw new Error("initResetSettings: missing element #favorites");
  }
  const errorElement = document.getElementById("reset-error");
  if (errorElement === null) {
    throw new Error("initResetSettings: missing element #reset-error");
  }

  // リセットボタンのイベントリスナー
  resetButton.addEventListener("click", async function () {
    const paramsToReset: string[] = [];

    if (imageCustomCheckbox.checked) {
      paramsToReset.push(
        ...Array.from(getStateUrlsOfImageCustomization().keys()) as string[],
      );
    }

    if (uiConfigCheckbox.checked) {
      paramsToReset.push(
        ...Array.from(getStateUrlsOfUiConfiguration().keys()) as string[],
      );
    }

    if (svgOptimizeCheckbox.checked) {
      paramsToReset.push(
        ...Array.from(getStateUrlsOfSvgOptimization().keys()) as string[],
      );
    }

    //console.log("paramsToReset: ", paramsToReset)  // e.g.: (3) ['groupColors', 'shapeToTrim', 'themeColor']
    removeUrlParams(paramsToReset);

    // The saved works are not in the URL, so the list is cleared here. The
    // two are separate systems, and the reload waits for both of them.
    if (favoritesCheckbox.checked && favorites !== null) {
      try {
        await favorites.clear();
      } catch (error) {
        // The reset did not finish, so the page must not reload: a reload
        // would show a cleared list that is still on disk, and the reader
        // would take the works for deleted.
        console.error("reset: cannot clear the favorites", error);
        errorElement.hidden = false;
        return;
      }
    }

    // ページをリロード
    globalThis.location.reload();
  });
}
