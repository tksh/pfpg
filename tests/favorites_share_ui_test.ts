import { assert, assertEquals } from "@std/assert";
import { type FavoriteEntry } from "favorites/favorite-entry";
import { encodeShareItems } from "favorites/share-url";
import { initFavoritesShare } from "favorites/share-ui";
import { type FavoritesStorage } from "favorites/storage";
import {
  type FakeElement,
  installFakeDocument,
  makeElement,
} from "./fake_dom.ts";

// The share dialog is driven through the DOM the page gives it. The harness
// installs the elements the module looks up by id, a fake location/history,
// a clipboard, and a recorder for the `hashchange` listener.

const FIXTURES = new URL("./fixtures/", import.meta.url);

function fixtureParams(name: string): string {
  return Deno.readTextFileSync(new URL(name, FIXTURES)).trim().slice(1);
}

const PARAMS = fixtureParams("showcase-202401_001.search.txt");

function sharedItems(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `${PARAMS}&title=~work-${index}`,
  );
}

function works(count: number): FavoriteEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `id-${index}`,
    params: `${PARAMS}&title=~work-${index}`,
    ts: "2026-11-29T10:00:00.000Z",
  }));
}

class FakeStorage implements FavoritesStorage {
  entries: FavoriteEntry[];
  listCalls = 0;
  addManyCalls = 0;
  replaceAllCalls = 0;

  constructor(entries: FavoriteEntry[]) {
    this.entries = entries;
  }

  add(): Promise<void> {
    return Promise.resolve();
  }

  addMany(): Promise<void> {
    this.addManyCalls++;
    return Promise.resolve();
  }

  replaceAll(): Promise<void> {
    this.replaceAllCalls++;
    return Promise.resolve();
  }

  get(id: string): Promise<FavoriteEntry | undefined> {
    return Promise.resolve(this.entries.find((entry) => entry.id === id));
  }

  list(): Promise<FavoriteEntry[]> {
    this.listCalls++;
    return Promise.resolve([...this.entries]);
  }

  remove(): Promise<void> {
    return Promise.resolve();
  }

  clear(): Promise<void> {
    return Promise.resolve();
  }
}

interface FakeLocation {
  href: string;
  search: string;
  hash: string;
  pathname: string;
  origin: string;
}

interface Harness {
  elements: Map<string, FakeElement>;
  location: FakeLocation;
  writes: string[];
  historyUrls: string[];
  dispatchHashChange(): Promise<void>;
}

interface Setup {
  hash?: string;
  search?: string;
  storage: FavoritesStorage | null;
  clipboardFails?: boolean;
}

function makeElements(): Map<string, FakeElement> {
  const ids = [
    "favorites-import-modal",
    "favorites-import-summary",
    "favorites-import-skipped",
    "favorites-import-preview",
    "favorites-import-prev",
    "favorites-import-next",
    "favorites-import-page-indicator",
    "favorites-import-url",
    "favorites-import-copy",
    "favorites-import-close",
    "favorites-import-add",
    "favorites-import-replace",
    "favorites-import-abort",
    "favorites-import-storage-note",
    "favorites-import-irreversible",
    "favorites-import-progress",
    "favorites-share-notice",
    "favorites-grid",
    "favorites-empty",
    "panel-info",
    "favorites-pagination",
    "favorites-page-indicator",
    "favorites-prev-page",
    "favorites-next-page",
    "svg-panel",
    "favorites-panel",
    "svg-string",
  ];
  return new Map(ids.map((id) => [id, makeElement()]));
}

function restoreProperty(
  name: string,
  original: PropertyDescriptor | undefined,
): void {
  if (original === undefined) {
    Reflect.deleteProperty(globalThis, name);
  } else {
    Object.defineProperty(globalThis, name, original);
  }
}

async function withShareUi(
  setup: Setup,
  run: (harness: Harness) => void | Promise<void>,
): Promise<void> {
  const elements = makeElements();
  const search = setup.search ?? "";
  const hash = setup.hash ?? "";
  const location: FakeLocation = {
    href: `https://example.test/index.html${search}${hash}`,
    search,
    hash,
    pathname: "/index.html",
    origin: "https://example.test",
  };
  const writes: string[] = [];
  const historyUrls: string[] = [];
  const hashListeners: Array<() => void | Promise<void>> = [];

  const originalLocation = Object.getOwnPropertyDescriptor(
    globalThis,
    "location",
  );
  const originalNavigator = Object.getOwnPropertyDescriptor(
    globalThis,
    "navigator",
  );
  const originalAddEventListener = Object.getOwnPropertyDescriptor(
    globalThis,
    "addEventListener",
  );
  const originalHistory = Object.getOwnPropertyDescriptor(
    globalThis,
    "history",
  );

  const restoreDocument = installFakeDocument(elements);
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    writable: true,
    value: location,
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText(text: string) {
          if (setup.clipboardFails) {
            return Promise.reject(new Error("clipboard denied"));
          }
          writes.push(text);
          return Promise.resolve();
        },
      },
    },
  });
  Object.defineProperty(globalThis, "addEventListener", {
    configurable: true,
    value: (type: string, listener: () => void | Promise<void>) => {
      if (type === "hashchange") hashListeners.push(listener);
    },
  });
  const applyUrl = (url: string): void => {
    const next = new URL(String(url), location.href);
    location.href = next.href;
    location.search = next.search;
    location.hash = next.hash;
    location.pathname = next.pathname;
    historyUrls.push(location.href);
  };
  Object.defineProperty(globalThis, "history", {
    configurable: true,
    value: {
      pushState(_data: unknown, _unused: string, url: string) {
        applyUrl(url);
      },
      replaceState(_data: unknown, _unused: string, url: string) {
        applyUrl(url);
      },
    },
  });

  try {
    await initFavoritesShare(setup.storage);
    await run({
      elements,
      location,
      writes,
      historyUrls,
      async dispatchHashChange() {
        for (const listener of hashListeners) await listener();
      },
    });
  } finally {
    restoreDocument();
    restoreProperty("location", originalLocation);
    restoreProperty("navigator", originalNavigator);
    restoreProperty("addEventListener", originalAddEventListener);
    restoreProperty("history", originalHistory);
  }
}

Deno.test("a valid shared set opens the import dialog", async () => {
  const payload = await encodeShareItems(sharedItems(10));
  const storage = new FakeStorage(works(3));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage,
  }, (harness) => {
    const modal = harness.elements.get("favorites-import-modal")!;
    assertEquals(modal.open, true);

    const summary = harness.elements.get("favorites-import-summary")!
      .textContent;
    assert(summary.includes("10"));
    assert(summary.includes("3"));

    const preview = harness.elements.get("favorites-import-preview")!;
    assertEquals(preview.children.length, 9);
    assertEquals(
      harness.elements.get("favorites-import-page-indicator")!.textContent,
      "1 / 2",
    );
    assertEquals(harness.elements.get("favorites-import-prev")!.disabled, true);
    assertEquals(
      harness.elements.get("favorites-import-next")!.disabled,
      false,
    );

    // Reading a set must not write it.
    assertEquals(storage.addManyCalls, 0);
    assertEquals(storage.replaceAllCalls, 0);
    // The fragment stays until a save succeeds.
    assertEquals(harness.location.hash, `#fav=${payload}`);
  });
});

Deno.test("the preview pages through every shared item", async () => {
  const payload = await encodeShareItems(sharedItems(10));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: new FakeStorage([]),
  }, async (harness) => {
    const next = harness.elements.get("favorites-import-next")!;
    await next.click();

    assertEquals(
      harness.elements.get("favorites-import-preview")!.children.length,
      1,
    );
    assertEquals(
      harness.elements.get("favorites-import-page-indicator")!.textContent,
      "2 / 2",
    );
    assertEquals(next.disabled, true);
    assertEquals(
      harness.elements.get("favorites-import-prev")!.disabled,
      false,
    );

    await harness.elements.get("favorites-import-prev")!.click();
    assertEquals(
      harness.elements.get("favorites-import-preview")!.children.length,
      9,
    );
    assertEquals(
      harness.elements.get("favorites-import-page-indicator")!.textContent,
      "1 / 2",
    );
  });
});

Deno.test("an invalid payload tells the reader and leaves the URL", async () => {
  await withShareUi({
    hash: "#fav=!!!",
    storage: new FakeStorage([]),
  }, (harness) => {
    assertEquals(
      harness.elements.get("favorites-import-modal")!.open,
      false,
    );
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Could not load the shared set.",
    );
    assertEquals(harness.elements.get("favorites-share-notice")!.hidden, false);
    assertEquals(harness.location.hash, "#fav=!!!");
  });
});

Deno.test("a hashchange closes the old dialog and opens the new set", async () => {
  const first = await encodeShareItems(sharedItems(3));
  const second = await encodeShareItems(sharedItems(2));
  await withShareUi({
    hash: `#fav=${first}`,
    storage: new FakeStorage([]),
  }, async (harness) => {
    harness.location.hash = `#fav=${second}`;
    harness.location.href = `https://example.test/index.html#fav=${second}`;
    await harness.dispatchHashChange();

    assertEquals(harness.elements.get("favorites-import-modal")!.open, true);
    const summary = harness.elements.get("favorites-import-summary")!
      .textContent;
    assert(summary.includes("2"));
  });
});

Deno.test("an older decode cannot overwrite a newer fragment", async () => {
  const first = await encodeShareItems(sharedItems(3));
  const second = await encodeShareItems(sharedItems(2));
  await withShareUi({
    hash: `#fav=${first}`,
    storage: new FakeStorage([]),
  }, async (harness) => {
    harness.location.hash = `#fav=${second}`;
    harness.location.href = `https://example.test/index.html#fav=${second}`;
    const slower = harness.dispatchHashChange();
    const newer = harness.dispatchHashChange();
    await Promise.all([slower, newer]);

    const summary = harness.elements.get("favorites-import-summary")!
      .textContent;
    assert(summary.includes("2"));
    assertEquals(
      harness.elements.get("favorites-import-preview")!.children.length,
      2,
    );
  });
});

Deno.test("an invalid hashchange closes an open dialog", async () => {
  const payload = await encodeShareItems(sharedItems(3));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: new FakeStorage([]),
  }, async (harness) => {
    assertEquals(harness.elements.get("favorites-import-modal")!.open, true);
    harness.location.hash = "#fav=!!!";
    harness.location.href = "https://example.test/index.html#fav=!!!";
    await harness.dispatchHashChange();

    assertEquals(harness.elements.get("favorites-import-modal")!.open, false);
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Could not load the shared set.",
    );
    assertEquals(harness.location.hash, "#fav=!!!");
  });
});

Deno.test("without a database the set is readable but not savable", async () => {
  const payload = await encodeShareItems(sharedItems(2));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: null,
  }, async (harness) => {
    assertEquals(harness.elements.get("favorites-import-modal")!.open, true);
    assertEquals(harness.elements.get("favorites-import-add")!.disabled, true);
    assertEquals(
      harness.elements.get("favorites-import-replace")!.disabled,
      true,
    );
    assertEquals(
      harness.elements.get("favorites-import-storage-note")!.hidden,
      false,
    );
    assertEquals(
      harness.elements.get("favorites-import-preview")!.children.length,
      2,
    );

    await harness.elements.get("favorites-import-copy")!.click();
    assertEquals(harness.writes, [harness.location.href]);
  });
});

Deno.test("the received URL is shown and copied", async () => {
  const payload = await encodeShareItems(sharedItems(2));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: new FakeStorage([]),
  }, async (harness) => {
    assertEquals(
      harness.elements.get("favorites-import-url")!.value,
      harness.location.href,
    );
    await harness.elements.get("favorites-import-copy")!.click();
    assertEquals(harness.writes, [harness.location.href]);
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "✔️ Successfully copied!",
    );
  });
});

Deno.test("the URL field is marked left-to-right", async () => {
  const html = await Deno.readTextFile(
    new URL("../src/index.html", import.meta.url),
  );
  assert(
    /id="favorites-import-url"[^>]*readonly[^>]*dir="ltr"/.test(html),
    "the received URL must stay readable under RTL locales",
  );
});
