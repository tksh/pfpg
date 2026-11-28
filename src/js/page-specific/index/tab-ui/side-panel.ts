import { updateState } from "state/url-state-manager";
import { parseSidePanel, type SidePanel } from "state/ui-settings";

export { applySidePanel, initSidePanelSelect };

const SIDE_PANEL_SELECT_ID = "side-panel";

/**
 * Show one of the two panels that share the side panel's square frame.
 *
 * The panels are swapped with the `hidden` attribute rather than by adding
 * and removing nodes: the SVG textarea keeps the text it was given while the
 * favorites panel is away, and switching does not re-render anything.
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
