import { downloadPngAsFile, downloadSvgAsFile } from "button/download-as-file";
import {
  copyPngToClipboard,
  copySvgToClipboard,
} from "button/copy-to-clipboard";
import { favoritesActionIsActive, runFavoritesAction } from "favorites/actions";

// Initialize download/copy button for SVG and PNG

export function initDownloadButtons(): void {
  const pngActionButton = document.getElementById("png-action-button");
  if (pngActionButton) {
    pngActionButton.addEventListener("click", executeActionForPng);
  }

  const svgActionButton = document.getElementById("svg-action-button");
  if (svgActionButton) {
    svgActionButton.addEventListener("click", executeActionForSvg);
  }
}

// 選択されているアクション を 実行する関数

async function executeActionForSvg(): Promise<void> {
  // In the favorites panel the button adds the work on screen to the list, or
  // takes it out again. The download and copy actions belong to the SVG
  // panel.
  if (favoritesActionIsActive()) {
    await runFavoritesAction();
    return;
  }

  const actionSelect = document.getElementById("button-action") as
    | HTMLSelectElement
    | null;
  if (actionSelect === null) {
    throw new Error("executeActionForSvg: missing element #button-action");
  }
  const selectedAction = actionSelect.value;

  if (selectedAction === "download") {
    downloadSvgAsFile();
  } else if (selectedAction === "copy") {
    copySvgToClipboard();
  }
}

function executeActionForPng(): void {
  const actionSelect = document.getElementById("button-action") as
    | HTMLSelectElement
    | null;
  if (actionSelect === null) {
    throw new Error("executeActionForPng: missing element #button-action");
  }
  const selectedAction = actionSelect.value;

  if (selectedAction === "download") {
    downloadPngAsFile();
  } else if (selectedAction === "copy") {
    copyPngToClipboard();
  }
}
