import { assert, assertEquals } from "@std/assert";
import {
  addCurrentToFavorites,
  favoritesActionIsActive,
  initFavoritesActions,
  removeCurrentFromFavorites,
  runFavoritesAction,
  syncFavoritesButtonState,
} from "favorites/actions";
import { computeCanonicalId } from "favorites/canonical-id";
import { type FavoriteEntry } from "favorites/favorite-entry";
import { renderFavoritesGrid, setActiveFavoriteId } from "favorites/grid";
import { type FavoritesStorage } from "favorites/storage";
import { applySidePanel } from "tab-ui/side-panel";

// The favorites panel gives the SVG action button a different job: it adds
// the work on screen to the list, or takes it out again. These tests check
// that the button says what the click will do, that the click does it, and
// that the SVG panel keeps the download action.
//
// The DOM is stubbed the way `favorites_grid_test.ts` does it: the button and
// the grid are built with `document.createElement` and filled into the
// elements the script finds by id.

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
  };
  return element;
}

const SVG_STRING =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"></svg>';

const ELEMENT_IDS = [
  "svg-action-button",
  "png-action-button",
  "button-action",
  "panel-info",
  "png-info",
  "favorites-grid",
  "favorites-empty",
  "favorites-pagination",
  "favorites-page-indicator",
  "favorites-prev-page",
  "favorites-next-page",
  "svg-panel",
  "favorites-panel",
  "svg-string",
] as const;

async function withApp(
  run: (elements: Map<string, FakeElement>) => Promise<void>,
): Promise<void> {
  const elements = new Map<string, FakeElement>(
    ELEMENT_IDS.map((id) => [id, makeElement()]),
  );
  elements.get("svg-string")!.value = SVG_STRING;
  elements.get("button-action")!.value = "download";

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

/** Run with a URL, so the params of the work on screen can be read. */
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

const FIXTURES = new URL("./fixtures/", import.meta.url);

function fixtureParams(name: string): string {
  return Deno.readTextFileSync(new URL(name, FIXTURES)).trim().slice(1);
}

// A real artwork, so the id of the work can be computed.
const PARAMS = fixtureParams("showcase-202401_001.search.txt");

/** A storage that keeps the works in memory and records the calls. */
function storageOf(entries: FavoriteEntry[] = []): FavoritesStorage & {
  entries: FavoriteEntry[];
} {
  const stored = new Map(entries.map((entry) => [entry.id, entry]));
  return {
    entries,
    add(id: string, params: string) {
      if (stored.has(id)) return Promise.resolve();
      const entry = { id, params, ts: "2026-11-29T10:00:00.000Z" };
      stored.set(id, entry);
      this.entries.push(entry);
      return Promise.resolve();
    },
    addMany(entries: FavoriteEntry[]) {
      for (const entry of entries) stored.set(entry.id, entry);
      return Promise.resolve();
    },
    replaceAll(entries: FavoriteEntry[]) {
      stored.clear();
      for (const entry of entries) stored.set(entry.id, entry);
      this.entries.length = 0;
      this.entries.push(...entries);
      return Promise.resolve();
    },
    get(id: string) {
      return Promise.resolve(stored.get(id));
    },
    list() {
      return Promise.resolve([...stored.values()]);
    },
    remove(id: string) {
      stored.delete(id);
      const index = this.entries.findIndex((entry) => entry.id === id);
      if (index >= 0) this.entries.splice(index, 1);
      return Promise.resolve();
    },
    clear() {
      stored.clear();
      this.entries.length = 0;
      return Promise.resolve();
    },
  };
}

/** The text of the button, which is drawn as one span. */
function buttonText(elements: Map<string, FakeElement>): string {
  const button = elements.get("svg-action-button")!;
  // The download message carries a trailing space, so that the size can sit
  // next to it. The label itself has no space at its end.
  return button.children.map((child) => child.textContent).join("").trim();
}

Deno.test("the button offers to add the work that is not saved yet", async () => {
  await withApp(async (elements) => {
    await withLocation(`?${PARAMS}&sidePanel=favorites`, async () => {
      applySidePanel("favorites");
      initFavoritesActions(storageOf());
      await syncFavoritesButtonState();
      assertEquals(buttonText(elements), "Add to favorites");
      assertEquals(elements.get("svg-action-button")!.disabled, false);
    });
  });
});

Deno.test("adding saves the work and uploads its image", async () => {
  await withApp(async (elements) => {
    await withLocation(`?${PARAMS}&sidePanel=favorites`, async () => {
      applySidePanel("favorites");
      const storage = storageOf();
      const uploaded: string[] = [];
      initFavoritesActions(storage, (id) => {
        uploaded.push(id);
        return Promise.resolve("https://example.test/image.png");
      });
      await syncFavoritesButtonState();

      await runFavoritesAction();

      assertEquals(storage.entries.length, 1);
      assertEquals(storage.entries[0]!.params, PARAMS);
      // The upload is named after the work's id.
      assertEquals(uploaded, [storage.entries[0]!.id]);
      assertEquals(uploaded[0]!.length, 32);
      // The list shows the work, and the button offers to take it out.
      assertEquals(elements.get("favorites-grid")!.children.length, 1);
      assertEquals(buttonText(elements), "Remove from favorites");
    });
  });
});

Deno.test("the same work is saved once", async () => {
  await withApp(async (_elements) => {
    await withLocation(`?${PARAMS}&sidePanel=favorites`, async () => {
      applySidePanel("favorites");
      const storage = storageOf();
      const uploaded: string[] = [];
      initFavoritesActions(storage, (id) => {
        uploaded.push(id);
        return Promise.resolve("https://example.test/image.png");
      });
      await syncFavoritesButtonState();

      await addCurrentToFavorites();
      // The work is saved already, so the second click takes it out again.
      await addCurrentToFavorites();

      assertEquals(storage.entries.length, 1);
      // The image of a work is uploaded once, not once per save.
      assertEquals(uploaded.length, 1);
    });
  });
});

Deno.test("removing takes the work out of the list", async () => {
  await withApp(async (elements) => {
    await withLocation(`?${PARAMS}&sidePanel=favorites`, async () => {
      applySidePanel("favorites");
      const storage = storageOf();
      initFavoritesActions(
        storage,
        () => Promise.resolve("https://example.test/image.png"),
      );
      await syncFavoritesButtonState();

      await addCurrentToFavorites();
      assertEquals(storage.entries.length, 1);

      await removeCurrentFromFavorites();
      assertEquals(storage.entries.length, 0);
      assertEquals(elements.get("favorites-grid")!.children.length, 0);
      assertEquals(buttonText(elements), "Add to favorites");
    });
  });
});

Deno.test("the SVG panel keeps the download action", async () => {
  await withApp(async (elements) => {
    await withLocation(`?${PARAMS}&sidePanel=svg`, async () => {
      applySidePanel("svg");
      initFavoritesActions(storageOf());
      await syncFavoritesButtonState();
      assertEquals(buttonText(elements), "Download as SVG");
      assertEquals(favoritesActionIsActive(), false);
    });
  });
});

Deno.test("switching to the favorites panel changes the button", async () => {
  await withApp(async (elements) => {
    await withLocation(`?${PARAMS}&sidePanel=svg`, async () => {
      applySidePanel("svg");
      initFavoritesActions(storageOf());
      await syncFavoritesButtonState();
      assertEquals(buttonText(elements), "Download as SVG");

      applySidePanel("favorites");
      assertEquals(buttonText(elements), "Add to favorites");
      assertEquals(favoritesActionIsActive(), true);

      applySidePanel("svg");
      assertEquals(buttonText(elements), "Download as SVG");
    });
  });
});

Deno.test("a browser that cannot keep favorites disables the button", async () => {
  await withApp(async (elements) => {
    await withLocation(`?${PARAMS}&sidePanel=favorites`, async () => {
      applySidePanel("favorites");
      initFavoritesActions(null);
      await syncFavoritesButtonState();
      assertEquals(elements.get("svg-action-button")!.disabled, true);

      // The SVG action still works, so the button comes back there.
      applySidePanel("svg");
      assertEquals(elements.get("svg-action-button")!.disabled, false);
    });
  });
});

Deno.test("a work that cannot be saved is not saved", async () => {
  await withApp(async (elements) => {
    // The params name more colors than the artwork has groups, so the work
    // cannot be drawn and must not be stored.
    await withLocation(
      `?${PARAMS}&groupColors=FF0000FFFF_00FF00FFFF_0000FFFF_FFFFFFFF&sidePanel=favorites`,
      async () => {
        applySidePanel("favorites");
        const storage = storageOf();
        initFavoritesActions(
          storage,
          () => Promise.resolve("https://example.test/image.png"),
        );
        await syncFavoritesButtonState();

        const originalError = console.error;
        console.error = () => {};
        try {
          await addCurrentToFavorites();
        } finally {
          console.error = originalError;
        }

        assertEquals(storage.entries.length, 0);
        assertEquals(buttonText(elements), "Add to favorites");
      },
    );
  });
});

// Saving and removing also move the mark: the work the button acts on is the
// work on screen. Removing leaves the reader on the same page when it still
// holds works.

Deno.test("adding marks the saved work's cell on the first page", async () => {
  await withApp(async (elements) => {
    await withLocation(`?${PARAMS}&sidePanel=favorites`, async () => {
      applySidePanel("favorites");
      const storage = storageOf();
      initFavoritesActions(
        storage,
        () => Promise.resolve("https://example.test/image.png"),
      );
      await syncFavoritesButtonState();

      await addCurrentToFavorites();

      const cell = elements.get("favorites-grid")!.children[0]!;
      assertEquals(
        cell.attributes.get("data-favorite-id"),
        storage.entries[0]!.id,
      );
      assertEquals(cell.classList.contains("is-active"), true);
      assertEquals(cell.attributes.get("aria-current"), "page");
    });
  });
});

Deno.test("removing clears the mark and keeps the page", async () => {
  await withApp(async (elements) => {
    await withLocation(`?${PARAMS}&sidePanel=favorites`, async () => {
      applySidePanel("favorites");
      const currentId = await computeCanonicalId(PARAMS);
      const entries: FavoriteEntry[] = [];
      for (let i = 0; i < 9; i++) {
        entries.push({
          id: `other-${i}`,
          params: `${PARAMS}&title=~work-${i}`,
          ts: "2026-11-29T11:00:00.000Z",
        });
      }
      entries.push({
        id: currentId,
        params: PARAMS,
        ts: "2026-11-29T10:00:00.000Z",
      });
      for (let i = 0; i < 2; i++) {
        entries.push({
          id: `last-${i}`,
          params: `${PARAMS}&title=~last-${i}`,
          ts: "2026-11-29T09:00:00.000Z",
        });
      }
      const storage = storageOf(entries);
      initFavoritesActions(storage, () => Promise.resolve("image.png"));
      await syncFavoritesButtonState();
      setActiveFavoriteId(currentId);
      await renderFavoritesGrid(storage, 2);
      assert(
        elements.get("favorites-grid")!.children.some((cell) =>
          cell.classList.contains("is-active")
        ),
      );

      await removeCurrentFromFavorites();

      assertEquals(storage.entries.length, 11);
      assertEquals(
        elements.get("favorites-page-indicator")!.textContent,
        "2 / 2",
      );
      assert(
        elements.get("favorites-grid")!.children.every((cell) =>
          !cell.classList.contains("is-active")
        ),
      );
    });
  });
});
