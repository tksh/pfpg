import { assert, assertEquals } from "@std/assert";
import { renderFavoritesGrid } from "favorites/grid";
import { type FavoriteEntry } from "favorites/favorite-entry";
import { type FavoritesStorage } from "favorites/storage";

// The grid is the list of saved works: a link per work, holding the
// thumbnail drawn from the saved params. The list is ordered by the time the
// work was saved, and one page holds nine works.
//
// The DOM is stubbed the way `side_panel_setting_test.ts` does it: the grid
// builds its cells with `document.createElement` and fills the grid element
// it finds by id.

interface FakeElement {
  innerHTML: string;
  textContent: string;
  className: string;
  href: string;
  src: string;
  alt: string;
  attributes: Map<string, string>;
  children: FakeElement[];
  appendChild(child: FakeElement): void;
  setAttribute(name: string, value: string): void;
}

function makeElement(): FakeElement {
  const children: FakeElement[] = [];
  const attributes = new Map<string, string>();
  let innerHTML = "";
  return {
    get innerHTML() {
      return innerHTML;
    },
    set innerHTML(value: string) {
      innerHTML = value;
      children.length = 0;
    },
    textContent: "",
    className: "",
    href: "",
    src: "",
    alt: "",
    attributes,
    children,
    appendChild(child: FakeElement) {
      children.push(child);
    },
    setAttribute(name: string, value: string) {
      attributes.set(name, value);
    },
  };
}

async function withGrid(
  run: (elements: Map<string, FakeElement>) => Promise<void>,
): Promise<void> {
  const elements = new Map<string, FakeElement>([
    ["favorites-grid", makeElement()],
    ["panel-info", makeElement()],
  ]);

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

Deno.test("the grid holds one cell per saved work", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(storageOf([
        entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z"),
        entry("id-2", OTHER_PARAMS, "2026-11-29T11:00:00.000Z"),
      ]));
    });
    const grid = elements.get("favorites-grid")!;
    assertEquals(grid.children.length, 2);
    assertEquals(grid.children[0]!.className, "favorite-cell");
  });
});

Deno.test("the newest work comes first", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(storageOf([
        entry("older", PARAMS, "2026-11-29T10:00:00.000Z"),
        entry("newer", OTHER_PARAMS, "2026-11-29T11:00:00.000Z"),
      ]));
    });
    const grid = elements.get("favorites-grid")!;
    // The link of the newer work is the one built from its own params.
    assert(grid.children[0]!.href.includes("bits=~5"));
    assert(grid.children[1]!.href.includes("bits=~7"));
  });
});

Deno.test("one page holds nine works", async () => {
  const entries: FavoriteEntry[] = [];
  for (let i = 0; i < 12; i++) {
    entries.push(
      entry(
        `id-${i}`,
        `${PARAMS}&title=~work-${i}`,
        `2026-11-29T10:00:00.000Z`,
      ),
    );
  }
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(storageOf(entries));
    });
    assertEquals(elements.get("favorites-grid")!.children.length, 9);
  });
});

Deno.test("the header counts every saved work, not only the page", async () => {
  const entries: FavoriteEntry[] = [];
  for (let i = 0; i < 12; i++) {
    entries.push(
      entry(
        `id-${i}`,
        `${PARAMS}&title=~work-${i}`,
        `2026-11-29T10:00:00.000Z`,
      ),
    );
  }
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(storageOf(entries));
    });
    const info = elements.get("panel-info")!;
    assertEquals(info.children.length, 1);
    assertEquals(info.children[0]!.textContent, "Favorites (12)");
  });
});

Deno.test("the cell opens the work and keeps the page's settings", async () => {
  await withGrid(async (elements) => {
    await withLocation("?lang=ja&sidePanel=favorites", async () => {
      await renderFavoritesGrid(storageOf([
        entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z"),
      ]));
    });
    const cell = elements.get("favorites-grid")!.children[0]!;
    assert(cell.href.startsWith(`?${PARAMS}&`));
    assert(cell.href.endsWith("&sidePanel=favorites&lang=ja"));
  });
});

Deno.test("the cell's link is named after the work", async () => {
  await withGrid(async (elements) => {
    await withLocation("", async () => {
      await renderFavoritesGrid(storageOf([
        entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z"),
      ]));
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
        await renderFavoritesGrid(storageOf([
          entry(
            "broken",
            `${PARAMS}&groupColors=zz`,
            "2026-11-29T12:00:00.000Z",
          ),
          entry("id-1", PARAMS, "2026-11-29T10:00:00.000Z"),
        ]));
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
      await renderFavoritesGrid(null);
    });
    assertEquals(elements.get("favorites-grid")!.children.length, 0);
    assertEquals(
      elements.get("panel-info")!.children[0]!.textContent,
      "Favorites (0)",
    );
  });
});
