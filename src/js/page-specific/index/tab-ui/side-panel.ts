import { t } from "i18n/i18n";
import { extractViewboxValues } from "libpfpg/svg-attrs";
import { getState, updateState } from "state/url-state-manager";
import { parseSidePanel, type SidePanel } from "state/ui-settings";
import { updateDimensionInfo } from "svg-to-png";

export { applySidePanel, initSidePanelSelect, setFavoritesCount };

const SIDE_PANEL_SELECT_ID = "side-panel";

// The favorites store arrives in a later step. Until it exists nothing is
// saved, so the header reports an empty list.
let favoritesCount = 0;

/**
 * Show one of the two panels that share the side panel's square frame.
 *
 * The panels are swapped with the `hidden` attribute rather than by adding
 * and removing nodes: the SVG textarea keeps the text it was given while the
 * favorites panel is away, and switching does not re-render anything.
 *
 * The header above the frame describes what is inside it, so it follows the
 * panel: the source's viewBox, or the number of saved works.
 */
function applySidePanel(sidePanel: SidePanel): void {
  const svgPanelElement = document.getElementById("svg-panel");
  if (svgPanelElement === null) {
    throw new Error("applySidePanel: missing element #svg-panel");
  }
  const favoritesPanelElement = document.getElementById("favorites-panel");
  if (favoritesPanelElement === null) {
    throw new Error("applySidePanel: missing element #favorites-panel");
  }
  svgPanelElement.hidden = sidePanel !== "svg";
  favoritesPanelElement.hidden = sidePanel !== "favorites";

  updatePanelInfo(sidePanel);
}

/**
 * Describe the open panel in the header above the square frame.
 *
 * Both modes share one header element, so the text follows the panel instead
 * of the element being duplicated.
 */
function updatePanelInfo(sidePanel: SidePanel): void {
  if (sidePanel === "svg") {
    const svgString = getSvgString();
    const viewboxValues = extractViewboxValues(svgString);
    if (viewboxValues === null) {
      throw new Error("updatePanelInfo: viewBox not found in SVG string");
    }
    updateDimensionInfo(
      "panel",
      "svg",
      viewboxValues.width,
      viewboxValues.height,
    );
    return;
  }
  setFavoritesCountInfo(favoritesCount);
}

/**
 * Record how many works are saved and show it in the header.
 *
 * The favorites list changes outside the panel switch (a work is added or
 * removed), so the count lives here and the header is rewritten from it.
 * The header only shows the count while the favorites panel is open; the SVG
 * panel describes the source instead.
 */
function setFavoritesCount(count: number): void {
  favoritesCount = count;
  if (getState("sidePanel") !== "favorites") return;
  setFavoritesCountInfo(count);
}

/**
 * Show how many works are saved.
 *
 * The count is one text node because it is a single number, not a label and a
 * value pair like the dimensions above.
 */
function setFavoritesCountInfo(count: number): void {
  const container = document.getElementById("panel-info");
  if (container === null) {
    throw new Error("setFavoritesCountInfo: missing element #panel-info");
  }

  container.innerHTML = "";

  const labelElement = document.createElement("span");
  labelElement.textContent = t("favorites.count", { count });
  container.appendChild(labelElement);
}

function getSvgString(): string {
  const textareaElement = document.getElementById("svg-string");
  if (textareaElement === null) {
    throw new Error("getSvgString: missing element #svg-string");
  }
  return (textareaElement as HTMLTextAreaElement).value;
}

function initSidePanelSelect(): void {
  const selectElement = document.getElementById(SIDE_PANEL_SELECT_ID);
  if (selectElement === null) {
    throw new Error(`side-panel: missing element #${SIDE_PANEL_SELECT_ID}`);
  }
  const sidePanelSelect = selectElement as HTMLSelectElement;

  sidePanelSelect.addEventListener("change", () => {
    // The select offers exactly the two documented options; an unknown value
    // means the markup and the setting disagree, so it fails instead of
    // silently showing the wrong panel.
    const sidePanel = parseSidePanel(sidePanelSelect.value);
    updateState("sidePanel", sidePanel);
    applySidePanel(sidePanel);
  });
}
