import { assertEquals, assertThrows } from "@std/assert";
import { excludeStateKeys } from "common-utils/read-url-params";
import { getSharedImageKeyHash } from "shared-image/shared-image-key";
import { applySidePanel } from "tab-ui/side-panel";
import { parseSidePanel } from "state/ui-settings";

// The side panel chooses what the square frame next to the PNG output shows.
// The setting is a URL value like any other, so it has the same closed domain
// and the same present-but-invalid rule.
//
// The mode switch itself only toggles the `hidden` attribute of the two panels,
// so the listener's DOM is stubbed the same way `svg_optimization_ui_test.ts`
// does it.

interface FakePanel {
  hidden: boolean;
}

function withPanels(
  run: (panels: Map<string, FakePanel>) => void,
  present: readonly string[] = ["svg-panel", "favorites-panel"],
): void {
  const panels = new Map<string, FakePanel>([
    ["svg-panel", { hidden: false }],
    ["favorites-panel", { hidden: true }],
  ]);
  const original = globalThis.document;

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      getElementById(id: string) {
        return present.includes(id) ? panels.get(id) ?? null : null;
      },
    },
  });

  try {
    run(panels);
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
  withPanels((panels) => {
    applySidePanel("svg");
    assertEquals(panels.get("svg-panel")!.hidden, false);
    assertEquals(panels.get("favorites-panel")!.hidden, true);
  });
});

Deno.test("applySidePanel shows the favorites panel and hides the SVG one", () => {
  withPanels((panels) => {
    applySidePanel("favorites");
    assertEquals(panels.get("svg-panel")!.hidden, true);
    assertEquals(panels.get("favorites-panel")!.hidden, false);
  });
});

Deno.test("applySidePanel fails when a panel is missing", () => {
  withPanels(() => {
    assertThrows(() => applySidePanel("svg"), Error, "svg-panel");
  }, ["favorites-panel"]);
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
