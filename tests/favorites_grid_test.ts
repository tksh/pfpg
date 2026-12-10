import { assert, assertEquals } from "@std/assert";
import { renderFavoritesGrid, setActiveFavoriteId } from "favorites/grid";
import { type FavoriteEntry } from "favorites/favorite-entry";
import { type FavoritesStorage } from "favorites/storage";
import { applySidePanel } from "tab-ui/side-panel";

// The grid is the list of saved works: a link per work, holding the
// thumbnail drawn from the saved params. The list is ordered by the time the
// work was saved, one page holds nine works, and the page buttons are shown
// only while the list needs more than one page.
//
// The DOM is stubbed the way `side_panel_setting_test.ts` does it: the grid
// builds its cells with `document.createElement` and fills the grid element
// it finds by id.

interface FakeClassList {
  add(name: string): void;
  remove(name: string): void;
  contains(name: string): boolean;
}

interface FakeElement {
  hidden: boolean;
  disabled: boolean;
  value: string;
  innerHTML: string;
  textContent: string;
  className: string;
  classList: FakeClassList;
  href: string;
  src: string;
  alt: string;
  attributes: Map<string, string>;
  children: FakeElement[];
  listeners: Map<string, Array<() => void | Promise<void>>>;
  appendChild(child: FakeElement): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void | Promise<void>): void;
  click(): Promise<void>;
}

function makeElement(): FakeElement {
  const children: FakeElement[] = [];
  const attributes = new Map<string, string>();
  const listeners = new Map<string, Array<() => void | Promise<void>>>();
  let innerHTML = "";
  let className = "";
  const classNames = (): Set<string> =>
    new Set(className.split(/\s+/).filter((name) => name !== ""));
  const element: FakeElement = {
    get innerHTML() {
      return innerHTML;
    },
    set innerHTML(value: string) {
      innerHTML = value;
      children.length = 0;
    },
    hidden: false,
    disabled: false,
    value: "",
    textContent: "",
    get className() {
      return className;
    },
    set className(value: string) {
      className = value;
    },
    classList: {
      add(name) {
        const names = classNames();
        names.add(name);
        className = [...names].join(" ");
      },
      remove(name) {
        const names = classNames();
        names.delete(name);
        className = [...names].join(" ");
      },
      contains(name) {
        return classNames().has(name);
      },
    },
    href: "",
    src: "",
    alt: "",
    attributes,
    children,
    listeners,
    appendChild(child: FakeElement) {
      children.push(child);
    },
    setAttribute(name: string, value: string) {
      attributes.set(name, value);
    },
    removeAttribute(name: string) {
      attributes.delete(name);
    },
    addEventListener(type: string, listener: () => void | Promise<void>) {
      const registered = listeners.get(type) ?? [];
      registered.push(listener);
      listeners.set(type, registered);
    },
    async click() {
      // The real DOM ignores what a listener returns, but the test needs the
      // promise the page drawing returns, so it is passed on.
      for (const listener of listeners.get("click") ?? []) {
        await listener();
      }
    },
  };
  return element;
}

const SVG_STRING =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"></svg>';

async function withGrid(
  run: (elements: Map<string, FakeElement>) => Promise<void>,
): Promise<void> {
  const elements = new Map<string, FakeElement>([
    ["favorites-grid", makeElement()],
    ["favorites-empty", makeElement()],
    ["panel-info", makeElement()],
    ["favorites-pagination", makeElement()],
    ["favorites-page-indicator", makeElement()],
    ["favorites-prev-page", makeElement()],
    ["favorites-next-page", makeElement()],
    ["svg-panel", makeElement()],
    ["favorites-panel", makeElement()],
    ["svg-string", makeElement()],
  ]);
  elements.get("svg-string")!.value = SVG_STRING;

  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    "document",
  );
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      getElementById(id: string) {
        return elements.get(id) ?? null;
      },
      querySelector(selector: string) {
        const id = selector.startsWith("#") ? selector.slice(1) : "";
        return elements.get(id) ?? null;
      },
      createElement() {
        return makeElement();
      },
    },
  });

  try {
    await run(elements);
  } finally {
    if (originalDocument === undefined) {
      Reflect.deleteProperty(globalThis, "document");
    } else {
      Object.defineProperty(globalThis, "document", originalDocument);
    }
  }
}

/** Run with a URL, so the restore links carry the page's own settings. */
async function withLocation(
  search: string,
  run: () => Promise<void>,
): Promise<void> {
  const original = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    writable: true,
    value: { search, href: `https://example.test/index.html${search}` },
  });
  try {
    await run();
  } finally {
    if (original === undefined) {
      Reflect.deleteProperty(globalThis, "location");
    } else {
      Object.defineProperty(globalThis, "location", original);
    }
  }
}

/** Run without the error log of a work that cannot be drawn. */
async function withoutErrorLog(run: () => Promise<void>): Promise<void> {
  const original = console.error;
  console.error = () => {};
  try {
    await run();
  } finally {
    console.error = original;
  }
}

function entry(id: string, params: string, ts: string): FavoriteEntry {
  return { id, params, ts };
}

/** A storage that holds the given entries and does nothing else. */
function storageOf(entries: FavoriteEntry[]): FavoritesStorage {
  return {
    add: () => Promise.resolve(),
    addMany: () => Promise.resolve(),
    replaceAll: () => Promise.resolve(),
    get: (id: string) =>
      Promise.resolve(entries.find((item) => item.id === id)),
    list: () => Promise.resolve([...entries]),
    remove: () => Promise.resolve(),
    clear: () => Promise.resolve(),
  };
}

const FIXTURES = new URL("./fixtures/", import.meta.url);

function fixtureParams(name: string): string {
  return Deno.readTextFileSync(new URL(name, FIXTURES)).trim().slice(1);
}

// Two real artworks: the thumbnails have to be drawable, or the grid would
// only ever show empty cells.
const PARAMS = fixtureParams("showcase-202401_001.search.txt");
const OTHER_PARAMS = fixtureParams("showcase-202412_001.search.txt");

/** `count` works, all drawn from the same artwork but with their own title. */
function works(count: number): FavoriteEntry[] {
  const entries: FavoriteEntry[] = [];
  for (let i = 0; i < count; i++) {
    entries.push(
      entry(
        `id-${i}`,
        `${PARAMS}&title=~work-${i}`,
        `2026-11-29T10:00:00.000Z`,
      ),
    );
  }
  return entries;
}

Deno.test("the grid holds one cell per saved work", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(
        storageOf([
          entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z"),
          entry("id-2", OTHER_PARAMS, "2026-11-29T11:00:00.000Z"),
        ]),
        1,
      );
    });
    const grid = elements.get("favorites-grid")!;
    assertEquals(grid.children.length, 2);
    assertEquals(grid.children[0]!.className, "favorite-cell");
  });
});

Deno.test("an empty list shows the message instead of the grid", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(storageOf([]), 1);
    });
    assertEquals(elements.get("favorites-empty")!.hidden, false);
    assertEquals(elements.get("favorites-grid")!.hidden, true);
  });
});

Deno.test("a list with works hides the message", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(
        storageOf([entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z")]),
        1,
      );
    });
    assertEquals(elements.get("favorites-empty")!.hidden, true);
    assertEquals(elements.get("favorites-grid")!.hidden, false);
  });
});

Deno.test("the newest work comes first", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(
        storageOf([
          entry("older", PARAMS, "2026-11-29T10:00:00.000Z"),
          entry("newer", OTHER_PARAMS, "2026-11-29T11:00:00.000Z"),
        ]),
        1,
      );
    });
    const grid = elements.get("favorites-grid")!;
    // The link of the newer work is the one built from its own params.
    assert(grid.children[0]!.href.includes("bits=~5"));
    assert(grid.children[1]!.href.includes("bits=~7"));
  });
});

Deno.test("one page holds nine works", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(storageOf(works(12)), 1);
    });
    assertEquals(elements.get("favorites-grid")!.children.length, 9);
  });
});

Deno.test("the header counts every saved work, not only the page", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(storageOf(works(12)), 1);
    });
    const info = elements.get("panel-info")!;
    assertEquals(info.children.length, 1);
    assertEquals(info.children[0]!.textContent, "Favorites (12)");
  });
});

Deno.test("the cell opens the work and keeps the page's settings", async () => {
  await withGrid(async (elements) => {
    await withLocation("?lang=ja&sidePanel=favorites", async () => {
      await renderFavoritesGrid(
        storageOf([
          entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z"),
        ]),
        1,
      );
    });
    const cell = elements.get("favorites-grid")!.children[0]!;
    assert(cell.href.startsWith(`?${PARAMS}&`));
    assert(cell.href.endsWith("&sidePanel=favorites&lang=ja"));
  });
});

Deno.test("the cell's link is named after the work", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(
        storageOf([
          entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z"),
        ]),
        1,
      );
    });
    const cell = elements.get("favorites-grid")!.children[0]!;
    assertEquals(cell.attributes.get("aria-label"), "202401_001");
    // The image is the picture; the link carries the name.
    assertEquals(cell.children[0]!.alt, "");
    assert(
      cell.children[0]!.src.startsWith("data:image/svg+xml;charset=utf-8,"),
    );
  });
});

Deno.test("a work that cannot be drawn is left out, the others stay", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await withoutErrorLog(async () => {
        await renderFavoritesGrid(
          storageOf([
            entry(
              "broken",
              `${PARAMS}&groupColors=zz`,
              "2026-11-29T12:00:00.000Z",
            ),
            entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z"),
          ]),
          1,
        );
      });
    });
    const grid = elements.get("favorites-grid")!;
    assertEquals(grid.children.length, 1);
    assert(grid.children[0]!.href.includes("bits=~7"));
  });
});

Deno.test("without a database the grid is empty", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(null, 1);
    });
    assertEquals(elements.get("favorites-grid")!.children.length, 0);
    assertEquals(
      elements.get("panel-info")!.children[0]!.textContent,
      "Favorites (0)",
    );
  });
});

// The pagination row: shown only while the list needs more than one page,
// and only while the favorites panel is the one on screen.
//
// The panel is applied in each test, because the grid asks the panel module
// which panel is open: the row does not read the URL itself.

Deno.test("a list that fits on one page hides the pagination", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(storageOf(works(9)), 1);
    });
    assertEquals(elements.get("favorites-pagination")!.hidden, true);
  });
});

Deno.test("a list of ten works shows the pagination", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(storageOf(works(10)), 1);
    });
    const pagination = elements.get("favorites-pagination")!;
    assertEquals(pagination.hidden, false);
    assertEquals(
      elements.get("favorites-page-indicator")!.textContent,
      "1 / 2",
    );
  });
});

Deno.test("the first page cannot go back", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(storageOf(works(10)), 1);
    });
    assertEquals(elements.get("favorites-prev-page")!.disabled, true);
    assertEquals(elements.get("favorites-next-page")!.disabled, false);
  });
});

Deno.test("the last page cannot go forward", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(storageOf(works(10)), 2);
    });
    assertEquals(elements.get("favorites-prev-page")!.disabled, false);
    assertEquals(elements.get("favorites-next-page")!.disabled, true);
    assertEquals(
      elements.get("favorites-page-indicator")!.textContent,
      "2 / 2",
    );
  });
});

Deno.test("the page buttons show the next works", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      const { initFavoritesGrid } = await import("favorites/grid");
      initFavoritesGrid();
      applySidePanel("favorites");
      await renderFavoritesGrid(storageOf(works(10)), 1);
    });
    await elements.get("favorites-next-page")!.click();
    const grid = elements.get("favorites-grid")!;
    assertEquals(grid.children.length, 1);
    // The ten works were saved in one moment, so their order is the order
    // they were listed in: the second page holds the last one.
    assert(grid.children[0]!.href.includes("title=~work-9"));
    assertEquals(
      elements.get("favorites-page-indicator")!.textContent,
      "2 / 2",
    );
  });
});

Deno.test("a page past the end falls back to the last one", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(storageOf(works(10)), 5);
    });
    assertEquals(
      elements.get("favorites-page-indicator")!.textContent,
      "2 / 2",
    );
  });
});

Deno.test("the pagination is hidden while the SVG source is on screen", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=svg", async () => {
      applySidePanel("svg");
      await renderFavoritesGrid(storageOf(works(10)), 1);
    });
    assertEquals(elements.get("favorites-pagination")!.hidden, true);
  });
});

Deno.test("the pagination follows the panel switch", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      const { initFavoritesGrid } = await import("favorites/grid");
      initFavoritesGrid();
      applySidePanel("favorites");
      await renderFavoritesGrid(storageOf(works(10)), 1);
      assertEquals(elements.get("favorites-pagination")!.hidden, false);

      applySidePanel("svg");
      assertEquals(elements.get("favorites-pagination")!.hidden, true);

      applySidePanel("favorites");
      assertEquals(elements.get("favorites-pagination")!.hidden, false);
    });
  });
});

// The thumbnails live in the panel that shares the frame with the SVG source.
// The panel is hidden while the source is on screen, and the works are still
// there when the panel comes back: the switch hides a panel, it does not
// empty the list.

Deno.test("the favorites panel is hidden while the SVG source is on screen", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(
        storageOf([entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z")]),
        1,
      );
      assertEquals(elements.get("favorites-panel")!.hidden, false);

      applySidePanel("svg");
      assertEquals(elements.get("favorites-panel")!.hidden, true);
      assertEquals(elements.get("svg-panel")!.hidden, false);
    });
  });
});

Deno.test("the works are still there when the favorites panel comes back", async () => {
  await withGrid(async (elements) => {
    await withLocation("?sidePanel=favorites", async () => {
      applySidePanel("favorites");
      await renderFavoritesGrid(
        storageOf([entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z")]),
        1,
      );

      applySidePanel("svg");
      applySidePanel("favorites");

      assertEquals(elements.get("favorites-panel")!.hidden, false);
      const grid = elements.get("favorites-grid")!;
      assertEquals(grid.children.length, 1);
      assertEquals(grid.hidden, false);
    });
  });
});

// The cell of the work on screen carries a mark that says which drawing the
// page is showing. Only that cell has it, and it follows the work across page
// turns and parameter edits without drawing the thumbnails again.

Deno.test("only the cell of the work on screen is marked", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      setActiveFavoriteId("id-1");
      await renderFavoritesGrid(storageOf(works(12)), 1);
    });
    const cells = elements.get("favorites-grid")!.children;
    assertEquals(cells.length, 9);
    for (const [index, cell] of cells.entries()) {
      const active = index === 1;
      assertEquals(cell.classList.contains("is-active"), active);
      assertEquals(
        cell.attributes.get("aria-current"),
        active ? "page" : undefined,
      );
      assertEquals(cell.attributes.get("data-favorite-id"), `id-${index}`);
    }
  });
});

Deno.test("the mark survives a page turn and the way back", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      const { initFavoritesGrid } = await import("favorites/grid");
      initFavoritesGrid();
      setActiveFavoriteId("id-0");
      await renderFavoritesGrid(storageOf(works(10)), 1);

      await elements.get("favorites-next-page")!.click();
      assert(
        elements.get("favorites-grid")!.children.every((cell) =>
          !cell.classList.contains("is-active")
        ),
      );

      await elements.get("favorites-prev-page")!.click();
      assertEquals(
        elements.get("favorites-grid")!.children[0]!.classList.contains(
          "is-active",
        ),
        true,
      );
    });
  });
});

Deno.test("changing the work on screen moves the mark without redrawing", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      setActiveFavoriteId(null);
      await renderFavoritesGrid(storageOf(works(3)), 1);
      const grid = elements.get("favorites-grid")!;
      const children = grid.children;
      const innerHTML = grid.innerHTML;

      setActiveFavoriteId("id-1");
      assertEquals(children[1]!.classList.contains("is-active"), true);
      assertEquals(children[1]!.attributes.get("aria-current"), "page");

      setActiveFavoriteId("id-2");
      assertEquals(children[1]!.classList.contains("is-active"), false);
      assertEquals(children[1]!.attributes.has("aria-current"), false);
      assertEquals(children[2]!.classList.contains("is-active"), true);

      setActiveFavoriteId(null);
      assertEquals(children[2]!.classList.contains("is-active"), false);
      assertEquals(children[2]!.attributes.has("aria-current"), false);

      assert(grid.children === children);
      assertEquals(grid.innerHTML, innerHTML);
    });
  });
});

Deno.test("the first draw opens the page that holds the work on screen", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      setActiveFavoriteId("id-9");
      await renderFavoritesGrid(storageOf(works(10)), undefined, {
        focusActiveWork: true,
      });
    });
    assertEquals(
      elements.get("favorites-page-indicator")!.textContent,
      "2 / 2",
    );
    const cell = elements.get("favorites-grid")!.children[0]!;
    assertEquals(cell.attributes.get("data-favorite-id"), "id-9");
    assertEquals(cell.classList.contains("is-active"), true);
  });
});

Deno.test("the first draw stays on page one for a work outside the list", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      setActiveFavoriteId(null);
      await renderFavoritesGrid(storageOf(works(10)), 1);
      setActiveFavoriteId("missing");
      await renderFavoritesGrid(storageOf(works(10)), undefined, {
        focusActiveWork: true,
      });
    });
    assertEquals(
      elements.get("favorites-page-indicator")!.textContent,
      "1 / 2",
    );
  });
});
