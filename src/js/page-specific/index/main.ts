import { initDownloadButtons } from "button/init-download-buttons";
import { initButtonActionSelect } from "button/update-button-text";
import { LOCALE_URL_PARAM, UI_CONFIG_DEFAULTS } from "constants";
import { getUrlParamsExceptsStates } from "common-utils/read-url-params";
import {
  parseStartupUrl,
  validateArtworkConstraints,
} from "state/param-validator";
import {
  currentArtwork,
  loadArtwork,
  renderCurrentSvg,
} from "state/render-state";
import {
  adjustLayoutIfNotMobile,
  initViewportLister,
} from "init/adjust-layout";
import { initTabs } from "init/tab-setup";
import { applyLocaleFromUrl, initLanguageSelector } from "i18n/i18n";
import {
  initImageOptimizationModalToggle,
  initSvgOptimizationModalToggle,
} from "modal/modal-toggle";
import { initImageOptimization } from "modal/optimize-image";
import { initSvgOptimization } from "modal/optimize-svg";
import { initResetSettings } from "modal/reset-settings";
import {
  applyImageCustomization,
  applyUiConfiguration,
} from "state/apply-url-state";
import { svg2pngOption } from "state/resvg-option";
import { getState, updateState } from "state/url-state-manager";
import { executeSvg2png } from "svg-to-png";
import {
  initCropSideMarginsCheckbox,
  initShapeToTrimSelect,
  initTopHeavyRatioSelect,
  initWidthNarrownessSelect,
} from "tab-canvas/shape-to-trim-listener";
import { favoritesStorage, initFavorites } from "favorites/init";
import { withSharedHash } from "favorites/share-url";
import { initColorFormatSelect } from "tab-lines/color-format";
import { initOptionDetailsToggleListener } from "tab-lines/details-toggle-listener";
import { initGroupColorsInputs } from "tab-lines/group-colors-listener";
import { initOpacityStepsSelect } from "tab-lines/opacity-steps";
import { initPathModeSelect } from "tab-lines/path-mode";
import { initRandomizeGroupColors } from "tab-lines/randomize-group-colors";
import { initHeightPixelSizeInputElements } from "tab-render/height-pixel-size";
import { initShapeRenderingSelect } from "tab-render/shape-rendering";
import { initImageFormatSelect } from "tab-render/image-format";
import { initCheckerboardBgCheckbox } from "tab-ui/checkerboard-bg";
import { initSidePanelSelect } from "tab-ui/side-panel";
import { initTextWrappingCheckbox } from "tab-ui/text-wrapping";
import {
  getDefaultThemeViaPrefersColorScheme,
  initThemeColorSelect,
} from "tab-ui/theme-color";
import { initViewScalingSelect } from "tab-ui/view-scaling";

// Parse first: nothing may rewrite the URL or the DOM until every URL value
// has passed Stage 1. A rejected URL reaches #decode-error byte-for-byte as it
// was typed, so the error screen names the real offending input.
let startupFailed = false;
const startupPromise = (async function (): Promise<void> {
  const originalSearch = globalThis.location.search;
  const { validated, normalizedSearch } = parseStartupUrl(originalSearch);

  // Schema passed. Locale and URL normalization are now safe.
  applyLocaleFromUrl();
  if (normalizedSearch !== originalSearch.slice(1)) {
    const search = normalizedSearch === "" ? "" : `?${normalizedSearch}`;
    globalThis.history.replaceState(
      {},
      "",
      `${globalThis.location.pathname}${search}${globalThis.location.hash}`,
    );
  }

  // Initialize sample artwork data.

  // If no artwork URL parameters are present (e.g., on initial page load),
  // select a random artwork from the .artwork-item in 'Showcase' section and update the URL.
  // App-configuration params like `lang` are not artwork params, so a URL
  // carrying only `?lang=ja` counts as "no artwork URL params" here.
  if (getUrlParamsExceptsStates().toString() === "") {
    // Retrieve query strings from showcase artwork links.
    const hrefArray = Array.from(
      document.querySelectorAll("figure .artworks-container .artwork-item a"),
    )
      .map((a: Element) => {
        const url = new URL((a as HTMLAnchorElement).href);
        return url.search; // Extract the query string (including the '?').
      });
    // e.g.: Array ["?bits=~7&title=~202401_001&desc=001kObPF...jpKYE_m9iQ", ..., "?bits=~5&title=~202412_001&B=~231b...6jCW"]

    // Select a random query string.
    const randomIndex = Math.floor(Math.random() * hrefArray.length);
    const randomQueryString = hrefArray[randomIndex];
    if (randomQueryString === undefined) {
      throw new Error("No artwork query string found in showcase");
    }

    // Update the browser's history and URL with the selected query string.
    // Only the artwork changes: the app's own settings describe how the page
    // should look, not which drawing is shown, so they are carried over.
    // `lang` is app configuration as well, and it is not part of
    // UI_CONFIG_DEFAULTS.
    const artworkUrl = new URL(randomQueryString, globalThis.location.href);
    const currentParams = new URLSearchParams(globalThis.location.search);
    for (
      const key of [...UI_CONFIG_DEFAULTS.keys(), LOCALE_URL_PARAM]
    ) {
      const value = currentParams.get(key);
      if (value !== null) {
        artworkUrl.searchParams.set(key, value);
      }
    }
    globalThis.history.pushState(
      {},
      "",
      withSharedHash(
        globalThis.location.pathname,
        artworkUrl.search,
        globalThis.location.hash,
      ),
    );
  }

  // Initial decoding from url param to svg

  // Get the path-mode value
  // - If there is no url param of 'pathMode', use 'absoluteSeparated' as default.
  const isRelative = getState("pathMode") === "relativeMerged";
  const pathModeSelect = document.getElementById("path-mode");
  if (!pathModeSelect) throw new Error("Element 'path-mode' not found");
  (pathModeSelect as HTMLSelectElement).value = isRelative
    ? "relativeMerged"
    : "absoluteSeparated";

  // Decode the artwork once. Every later change re-renders from this and the
  // URL settings, without touching the codec again.
  await loadArtwork();
  // Stage 2 needs the decoded artwork: excess colors or an oversized render
  // must stop startup before any customization is applied.
  validateArtworkConstraints(currentArtwork(), validated);

  // URLに themeColor が既にある場合はそれを尊重し、ブラウザ設定による検知・上書きは行わない
  const existingThemeColor = getState("themeColor");
  const themeColor = existingThemeColor ??
    getDefaultThemeViaPrefersColorScheme();
  if (!existingThemeColor) {
    updateState("themeColor", themeColor);
  }

  // Build the controls that mirror the URL settings, then render.
  // `applyImageCustomization()` now only syncs the UI; the SVG itself comes
  // from the shared renderer.
  applyImageCustomization(svg2pngOption);

  const svgString = renderCurrentSvg();

  // Initial rendering. The rasterizer loads its Wasm module on the first
  // render, and the render path points it at the vendored binary, so there is
  // no separate initialization step here.
  executeSvg2png({ target: { value: svgString } }, svg2pngOption);

  // Insert the SVG string to textarea
  const svgTextarea = document.querySelector("#svg-string");
  if (!svgTextarea) throw new Error("Element '#svg-string' not found");
  (svgTextarea as HTMLTextAreaElement).value = svgString;

  // Startup layout initialization process must be executed before 'DOMContentLoaded'
  adjustLayoutIfNotMobile();
})().catch((error: unknown) => {
  startupFailed = true;
  console.error("Unable to render URL", error);
  const errorScreen = document.getElementById("decode-error");
  if (errorScreen) errorScreen.hidden = false;
  const header = document.querySelector("body > header");
  if (header) (header as HTMLElement).hidden = true;
  const main = document.querySelector("body > main");
  if (main) (main as HTMLElement).hidden = true;
});

// IIFEの外にDOMContentLoadedイベントリスナーを設定
// - 即時実行関数（IIFE: Immediately Invoked Function Expression）

// DOMContentLoadedイベント
// - HTMLのパースが完了し DOMツリーが構築された時点で発火する

// 'Group colors', 'Opacity steps' などのインプットHTMLタグ要素は
// 最初の即実行関数内のSVGデコード時に URLパラメータのデータから 動的に生成されるので
// それを待ってからイベントリスナーを設定する

document.addEventListener("DOMContentLoaded", async () => {
  await startupPromise;
  if (startupFailed) return;
  const imageUrl =
    "https://res.cloudinary.com/ddoy3pmjg/image/upload/v1734026224/cld-sample-3.jpg";
  const ogImageMeta = document.querySelector('meta[property="og:image"]');
  if (!ogImageMeta) {
    throw new Error("Element 'meta[property=\"og:image\"]' not found");
  }
  (ogImageMeta as HTMLMetaElement).content = imageUrl;

  // Get first tab ('Lines') activated
  initTabs();

  // Tab - Lines
  initGroupColorsInputs();
  initPathModeSelect();
  initOpacityStepsSelect();
  initColorFormatSelect();
  initOptionDetailsToggleListener();
  initRandomizeGroupColors();

  // Tab - Canvas
  initShapeToTrimSelect();
  initWidthNarrownessSelect();
  initTopHeavyRatioSelect();
  initCropSideMarginsCheckbox();

  // Tab - Render
  initShapeRenderingSelect();
  initHeightPixelSizeInputElements();
  initImageFormatSelect();

  // Tab - UI
  initLanguageSelector();
  initViewScalingSelect();
  initCheckerboardBgCheckbox();
  initTextWrappingCheckbox();
  initButtonActionSelect();
  initThemeColorSelect();
  initSidePanelSelect();

  // Apply the UI configuration values retrieved from url params.
  // if there is no url param for specific attr,
  // get the default value from 'SETTINGS_DEFAULTS'
  // or detect the default value from data or environment.
  applyUiConfiguration();

  // Open the favorites database. The list it holds is drawn in the favorites
  // panel; the database itself is separate from the artwork, so it opens
  // whether the panel is shown or not.
  await initFavorites();

  // Buttons for SVG and PNG
  initDownloadButtons();

  // Modal - SVG optimization
  initSvgOptimizationModalToggle();
  initSvgOptimization();

  // Modal - Image optimization. The toggle runs first: it opens the dialog on
  // the click that also starts the conversions.
  initImageOptimizationModalToggle();
  initImageOptimization();

  // Modal - Reset settings
  initResetSettings(favoritesStorage());

  // Add event lister to viewport for continuous resizing the output boxes (PNG and SVG)
  initViewportLister();
});
