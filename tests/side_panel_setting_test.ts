import { assertEquals, assertThrows } from "@std/assert";
import { excludeStateKeys } from "common-utils/read-url-params";
import { t } from "i18n/i18n";
import { getSharedImageKeyHash } from "shared-image/shared-image-key";
import { applySidePanel, setFavoritesCount } from "tab-ui/side-panel";
import { parseSidePanel } from "state/ui-settings";

// The side panel chooses what the square frame next to the PNG output shows.
// The setting is a URL value like any other, so it has the same closed domain
// and the same present-but-invalid rule.
//
// The mode switch toggles the `hidden` attribute of the two panels and
// rewrites the header above them, so the listener's DOM is stubbed the same
// way `svg_optimization_ui_test.ts` does it.

interface FakeElement {
  hidden: boolean;
  value: string;
  textContent: string;
  innerHTML: string;
  children: FakeElement[];
  appendChild(child: FakeElement): void;
}

function makeElement(): FakeElement {
  const children: FakeElement[] = [];
  let innerHTML = "";
  const element: FakeElement = {
    hidden: false,
    value: "",
    textContent: "",
    // Writing innerHTML removes the children, the way the real DOM does.
    get innerHTML() {
      return innerHTML;
    },
    set innerHTML(value: string) {
      innerHTML = value;
      children.length = 0;
    },
    children,
    appendChild(child: FakeElement) {
      children.push(child);
    },
  };
  return element;
}

const SVG_STRING =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"></svg>';

const ALL_ELEMENTS = [
  "svg-panel",
  "favorites-panel",
  "panel-info",
  "svg-string",
] as const;

function withPanels(
  run: (elements: Map<string, FakeElement>) => void,
  present: readonly string[] = ALL_ELEMENTS,
): void {
  const elements = new Map<string, FakeElement>([
    ["svg-panel", makeElement()],
    ["favorites-panel", makeElement()],
    ["panel-info", makeElement()],
    ["svg-string", makeElement()],
  ]);
  elements.get("svg-panel")!.hidden = false;
  elements.get("favorites-panel")!.hidden = true;
  elements.get("svg-string")!.value = SVG_STRING;

  const original = globalThis.document;

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      getElementById(id: string) {
        return present.includes(id) ? elements.get(id) ?? null : null;
      },
      querySelector(selector: string) {
        const id = selector.startsWith("#") ? selector.slice(1) : "";
        return present.includes(id) ? elements.get(id) ?? null : null;
      },
      createElement() {
        return makeElement();
      },
    },
  });

  try {
    run(elements);
  } finally {
    if (original === undefined) {
      Reflect.deleteProperty(globalThis, "document");
    } else {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: original,
      });
    }
  }
}

Deno.test("parseSidePanel accepts the two documented panel names", () => {
  assertEquals(parseSidePanel("svg"), "svg");
  assertEquals(parseSidePanel("favorites"), "favorites");
});

Deno.test("parseSidePanel rejects anything else", () => {
  for (const value of ["", "Favorites", "SVG", "history"]) {
    assertThrows(
      () => parseSidePanel(value),
      TypeError,
      "sidePanel",
      `sidePanel=${value} must be rejected`,
    );
  }
});

Deno.test("applySidePanel shows the SVG panel and hides the favorites one", () => {
  withPanels((elements) => {
    applySidePanel("svg");
    assertEquals(elements.get("svg-panel")!.hidden, false);
    assertEquals(elements.get("favorites-panel")!.hidden, true);
  });
});

Deno.test("applySidePanel shows the favorites panel and hides the SVG one", () => {
  withPanels((elements) => {
    applySidePanel("favorites");
    assertEquals(elements.get("svg-panel")!.hidden, true);
    assertEquals(elements.get("favorites-panel")!.hidden, false);
  });
});

Deno.test("applySidePanel fails when a panel is missing", () => {
  withPanels(() => {
    assertThrows(() => applySidePanel("svg"), Error, "svg-panel");
  }, ["favorites-panel", "panel-info", "svg-string"]);
});

// The header above the square frame describes the panel that is open, so it
// follows the mode instead of showing the SVG source's size in both.

Deno.test("the SVG panel describes the source's viewBox", () => {
  withPanels((elements) => {
    applySidePanel("svg");
    const info = elements.get("panel-info")!;
    assertEquals(info.children.length, 2);
    assertEquals(
      info.children[0]!.textContent,
      t("render.sourceSvgViewBoxSize"),
    );
    assertEquals(info.children[1]!.textContent, "256 x 256");
  });
});

Deno.test("the favorites panel describes how many works are saved", () => {
  withPanels((elements) => {
    applySidePanel("favorites");
    const info = elements.get("panel-info")!;
    assertEquals(info.children.length, 1);
    assertEquals(
      info.children[0]!.textContent,
      t("favorites.count", { count: 0 }),
    );
  });
});

Deno.test("switching the panel replaces the header text", () => {
  withPanels((elements) => {
    applySidePanel("favorites");
    applySidePanel("svg");
    const info = elements.get("panel-info")!;
    assertEquals(info.children.length, 2);
    assertEquals(info.children[1]!.textContent, "256 x 256");
  });
});

Deno.test("the saved count reaches the header", () => {
  withPanels((elements) => {
    applySidePanel("favorites");
    setFavoritesCount(3);
    const info = elements.get("panel-info")!;
    assertEquals(info.children.length, 1);
    assertEquals(
      info.children[0]!.textContent,
      t("favorites.count", { count: 3 }),
    );
  });
});

// The panel is a UI setting, so it must not reach the codec: stln-codec
// rejects unknown keys, and the shared-image key must describe pixels, which
// the choice of panel cannot change.
const FIXTURES = new URL("./fixtures/", import.meta.url);

function artworkSearch(): URLSearchParams {
  const search = Deno.readTextFileSync(
    new URL("showcase-202401_001.search.txt", FIXTURES),
  ).trim();
  return new URLSearchParams(search.slice(1));
}

Deno.test("the artwork-param filter drops the panel setting", () => {
  const params = artworkSearch();
  params.set("sidePanel", "svg");
  const artwork = excludeStateKeys(params);
  assertEquals(artwork.get("bits"), "~7");
  assertEquals(artwork.get("sidePanel"), null);
});

Deno.test("the panel setting does not change the shared-image key", async () => {
  const withoutPanel = await getSharedImageKeyHash(artworkSearch());
  const withPanelParams = artworkSearch();
  withPanelParams.set("sidePanel", "favorites");
  const withPanel = await getSharedImageKeyHash(withPanelParams);
  assertEquals(withPanel, withoutPanel);
});
