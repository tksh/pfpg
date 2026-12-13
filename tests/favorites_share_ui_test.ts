import { assert, assertEquals } from "@std/assert";
import { computeCanonicalId } from "favorites/canonical-id";
import { type FavoriteEntry } from "favorites/favorite-entry";
import { encodeShareItems } from "favorites/share-url";
import { initFavoritesShare } from "favorites/share-ui";
import { type FavoritesStorage } from "favorites/storage";
import { applySidePanel } from "tab-ui/side-panel";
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
const OTHER_PARAMS = fixtureParams("showcase-202412_001.search.txt");

const SVG_STRING =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"></svg>';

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
  failWrites = false;
  listDelayMs = 0;

  constructor(entries: FavoriteEntry[]) {
    this.entries = entries;
  }

  add(): Promise<void> {
    return Promise.resolve();
  }

  addMany(entries: FavoriteEntry[]): Promise<void> {
    if (this.failWrites) return Promise.reject(new Error("write failed"));
    this.addManyCalls++;
    for (const entry of entries) {
      if (this.entries.some((stored) => stored.id === entry.id)) continue;
      this.entries.push({ ...entry });
    }
    return Promise.resolve();
  }

  replaceAll(entries: FavoriteEntry[]): Promise<void> {
    if (this.failWrites) return Promise.reject(new Error("write failed"));
    this.replaceAllCalls++;
    this.entries = entries.map((entry) => ({ ...entry }));
    return Promise.resolve();
  }

  get(id: string): Promise<FavoriteEntry | undefined> {
    return Promise.resolve(this.entries.find((entry) => entry.id === id));
  }

  list(): Promise<FavoriteEntry[]> {
    this.listCalls++;
    if (this.listDelayMs > 0) {
      return new Promise((resolve) => {
        setTimeout(() => resolve([...this.entries]), this.listDelayMs);
      });
    }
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
  quiet?: boolean;
  abortRevealMs?: number;
}

function makeElements(): Map<string, FakeElement> {
  const ids = [
    "favorites-import-modal",
    "favorites-import-summary",
    "favorites-import-skipped",
    "favorites-import-preview",
    "favorites-import-pagination",
    "favorites-import-prev",
    "favorites-import-next",
    "favorites-import-page-indicator",
    "favorites-import-url",
    "favorites-import-copy",
    "favorites-import-close",
    "favorites-import-merge",
    "favorites-import-replace",
    "favorites-import-discard",
    "favorites-import-apply",
    "favorites-import-abort",
    "favorites-import-running",
    "favorites-import-storage-note",
    "favorites-import-progress",
    "favorites-share-notice",
    "favorites-share-button",
    "favorites-export-modal",
    "favorites-export-status",
    "favorites-export-count",
    "favorites-export-url",
    "favorites-export-copy",
    "favorites-export-close",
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
  const elements = new Map(ids.map((id) => [id, makeElement()]));
  elements.get("favorites-import-merge")!.checked = true;
  return elements;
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
  elements.get("svg-string")!.value = SVG_STRING;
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

  const originalWarn = console.warn;
  const originalError = console.error;
  if (setup.quiet) {
    console.warn = () => {};
    console.error = () => {};
  }

  try {
    await initFavoritesShare(setup.storage, {
      abortRevealMs: setup.abortRevealMs ?? 300,
    });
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
    console.warn = originalWarn;
    console.error = originalError;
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

Deno.test("an empty shared set is not opened as an import", async () => {
  const payload = await encodeShareItems([]);
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: new FakeStorage([]),
    quiet: true,
  }, (harness) => {
    assertEquals(harness.elements.get("favorites-import-modal")!.open, false);
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Could not load the shared favorites.",
    );
    assertEquals(harness.location.hash, `#fav=${payload}`);
  });
});

Deno.test("a one-page preview hides the pagination row", async () => {
  const payload = await encodeShareItems(sharedItems(9));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: new FakeStorage([]),
  }, (harness) => {
    assertEquals(
      harness.elements.get("favorites-import-pagination")!.hidden,
      true,
    );
  });
});

Deno.test("the preview pages through every shared item", async () => {
  const payload = await encodeShareItems(sharedItems(10));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: new FakeStorage([]),
  }, async (harness) => {
    const pagination = harness.elements.get("favorites-import-pagination")!;
    assertEquals(pagination.hidden, false);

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
    quiet: true,
  }, (harness) => {
    assertEquals(
      harness.elements.get("favorites-import-modal")!.open,
      false,
    );
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Could not load the shared favorites.",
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
    quiet: true,
  }, async (harness) => {
    assertEquals(harness.elements.get("favorites-import-modal")!.open, true);
    harness.location.hash = "#fav=!!!";
    harness.location.href = "https://example.test/index.html#fav=!!!";
    await harness.dispatchHashChange();

    assertEquals(harness.elements.get("favorites-import-modal")!.open, false);
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Could not load the shared favorites.",
    );
    assertEquals(harness.location.hash, "#fav=!!!");
  });
});

Deno.test("without a database only discard is available", async () => {
  const payload = await encodeShareItems(sharedItems(2));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: null,
  }, async (harness) => {
    const merge = harness.elements.get("favorites-import-merge")!;
    const replace = harness.elements.get("favorites-import-replace")!;
    const discard = harness.elements.get("favorites-import-discard")!;
    const apply = harness.elements.get("favorites-import-apply")!;

    assertEquals(harness.elements.get("favorites-import-modal")!.open, true);
    assertEquals(merge.disabled, true);
    assertEquals(replace.disabled, true);
    assertEquals(discard.disabled, false);
    assertEquals(merge.checked, false);
    assertEquals(discard.checked, true);
    assertEquals(apply.disabled, false);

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

function distinctItems(): string[] {
  return [PARAMS, OTHER_PARAMS];
}

Deno.test("the default choice is merge", async () => {
  const payload = await encodeShareItems(sharedItems(2));
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: new FakeStorage([]),
  }, (harness) => {
    assertEquals(
      harness.elements.get("favorites-import-merge")!.checked,
      true,
    );
    assertEquals(
      harness.elements.get("favorites-import-apply")!.disabled,
      false,
    );
  });
});

Deno.test("merging a set writes once, clears the fragment and redraws", async () => {
  const existingId = await computeCanonicalId(PARAMS);
  const storage = new FakeStorage([{
    id: existingId,
    params: PARAMS,
    ts: "2000-01-01T00:00:00.000Z",
  }]);
  const payload = await encodeShareItems(distinctItems());

  await withShareUi({
    hash: `#fav=${payload}`,
    storage,
  }, async (harness) => {
    await harness.elements.get("favorites-import-apply")!.click();

    assertEquals(storage.addManyCalls, 1);
    assertEquals(storage.replaceAllCalls, 0);
    assertEquals(harness.elements.get("favorites-import-modal")!.open, false);
    assertEquals(harness.location.hash, "");
    assertEquals(harness.location.href, "https://example.test/index.html");
    assertEquals(
      harness.elements.get("favorites-grid")!.children.length,
      2,
    );
    const kept = storage.entries.find((entry) => entry.id === existingId);
    assertEquals(kept?.ts, "2000-01-01T00:00:00.000Z");
    assertEquals(kept?.params, PARAMS);
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Merged. New: 1 / Already saved: 1 / Unreadable: 0 / Duplicates: 0",
    );
  });
});

Deno.test("replacing a set writes once and reports the removed works", async () => {
  const firstId = await computeCanonicalId(PARAMS);
  const secondId = await computeCanonicalId(OTHER_PARAMS);
  const storage = new FakeStorage([
    { id: firstId, params: PARAMS, ts: "2000-01-01T00:00:00.000Z" },
    { id: secondId, params: OTHER_PARAMS, ts: "2000-01-02T00:00:00.000Z" },
  ]);
  const payload = await encodeShareItems(distinctItems());

  await withShareUi({
    hash: `#fav=${payload}`,
    storage,
  }, async (harness) => {
    const merge = harness.elements.get("favorites-import-merge")!;
    const replace = harness.elements.get("favorites-import-replace")!;
    merge.checked = false;
    replace.checked = true;
    await replace.dispatch("change");
    await harness.elements.get("favorites-import-apply")!.click();

    assertEquals(storage.addManyCalls, 0);
    assertEquals(storage.replaceAllCalls, 1);
    assertEquals(harness.location.hash, "");
    assertEquals(
      harness.elements.get("favorites-grid")!.children.length,
      2,
    );
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Replaced. Shared works: 2 / New: 0 / Removed: 0 / Unreadable: 0 / Duplicates: 0",
    );
  });
});

Deno.test("stopping an import writes nothing and keeps the dialog and the URL", async () => {
  const storage = new FakeStorage([]);
  // Keep the id resolution pending long enough for the stop control to be
  // revealed; the abort then returns before the first item is resolved.
  storage.listDelayMs = 50;
  const payload = await encodeShareItems(sharedItems(10));
  let prevented = false;

  await withShareUi({
    hash: `#fav=${payload}`,
    storage,
    abortRevealMs: 0,
  }, async (harness) => {
    const apply = harness.elements.get("favorites-import-apply")!;
    const merge = harness.elements.get("favorites-import-merge")!;
    const running = harness.elements.get("favorites-import-running")!;
    const modal = harness.elements.get("favorites-import-modal")!;
    const saving = apply.click();

    // The save disables the choices before its first await, and Escape is
    // held back while it runs.
    assertEquals(apply.disabled, true);
    assertEquals(merge.disabled, true);
    assertEquals(running.hidden, true);
    await modal.dispatch("cancel", {
      preventDefault() {
        prevented = true;
      },
    });
    assertEquals(prevented, true);

    // The stop control is revealed after the configured delay, and paging is
    // held while the import runs.
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEquals(running.hidden, false);
    assertEquals(harness.elements.get("favorites-import-prev")!.disabled, true);
    assertEquals(harness.elements.get("favorites-import-next")!.disabled, true);

    await harness.elements.get("favorites-import-abort")!.click();
    await saving;

    assertEquals(storage.addManyCalls, 0);
    assertEquals(storage.replaceAllCalls, 0);
    assertEquals(modal.open, true);
    assertEquals(harness.location.hash, `#fav=${payload}`);
    assertEquals(apply.disabled, false);
    assertEquals(running.hidden, true);
    assertEquals(harness.elements.get("favorites-import-prev")!.disabled, true);
    assertEquals(
      harness.elements.get("favorites-import-next")!.disabled,
      false,
    );
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Import stopped. Your favorites were not changed.",
    );
  });
});

Deno.test("a fast import closes without revealing the stop control", async () => {
  const storage = new FakeStorage([]);
  const payload = await encodeShareItems(distinctItems());

  await withShareUi({
    hash: `#fav=${payload}`,
    storage,
  }, async (harness) => {
    const apply = harness.elements.get("favorites-import-apply")!;
    const running = harness.elements.get("favorites-import-running")!;
    const saving = apply.click();

    // The default delay is 300 ms, and the import has not finished yet.
    assertEquals(running.hidden, true);
    await saving;

    assertEquals(running.hidden, true);
    assertEquals(harness.elements.get("favorites-import-modal")!.open, false);
  });
});

Deno.test("a failed write is reported and leaves the fragment", async () => {
  const storage = new FakeStorage([]);
  storage.failWrites = true;
  const payload = await encodeShareItems(distinctItems());

  await withShareUi({
    hash: `#fav=${payload}`,
    storage,
    quiet: true,
  }, async (harness) => {
    await harness.elements.get("favorites-import-apply")!.click();

    assertEquals(harness.location.hash, `#fav=${payload}`);
    assertEquals(
      harness.elements.get("favorites-import-modal")!.open,
      true,
    );
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Could not save. Your favorites were not changed.",
    );
    assertEquals(
      harness.elements.get("favorites-import-apply")!.disabled,
      false,
    );
  });
});

Deno.test("discard removes the fragment without touching the database", async () => {
  const storage = new FakeStorage([]);
  const payload = await encodeShareItems(distinctItems());

  await withShareUi({
    hash: `#fav=${payload}`,
    storage,
  }, async (harness) => {
    const merge = harness.elements.get("favorites-import-merge")!;
    const discard = harness.elements.get("favorites-import-discard")!;
    merge.checked = false;
    discard.checked = true;
    await discard.dispatch("change");

    await harness.elements.get("favorites-import-apply")!.click();

    assertEquals(storage.addManyCalls, 0);
    assertEquals(storage.replaceAllCalls, 0);
    assertEquals(harness.elements.get("favorites-import-modal")!.open, false);
    assertEquals(harness.location.hash, "");
    assertEquals(harness.location.href, "https://example.test/index.html");
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "Shared favorites discarded.",
    );
    assert(harness.historyUrls.length > 0);
  });
});

Deno.test("closing the dialog keeps the fragment", async () => {
  const payload = await encodeShareItems(distinctItems());
  await withShareUi({
    hash: `#fav=${payload}`,
    storage: new FakeStorage([]),
  }, async (harness) => {
    const modal = harness.elements.get("favorites-import-modal")!;
    await harness.elements.get("favorites-import-close")!.click();

    assertEquals(modal.open, false);
    assertEquals(harness.location.hash, `#fav=${payload}`);
    assertEquals(harness.historyUrls, []);
  });
});

Deno.test("a set with nothing importable is not written", async () => {
  const storage = new FakeStorage([{
    id: "keep",
    params: PARAMS,
    ts: "2026-11-29T10:00:00.000Z",
  }]);
  const broken = [
    `${PARAMS}&groupColors=zz`,
    `${OTHER_PARAMS}&groupColors=zz`,
  ];
  const payload = await encodeShareItems(broken);

  await withShareUi({
    hash: `#fav=${payload}`,
    storage,
    quiet: true,
  }, async (harness) => {
    harness.elements.get("favorites-import-merge")!.checked = false;
    harness.elements.get("favorites-import-replace")!.checked = true;
    await harness.elements.get("favorites-import-apply")!.click();

    assertEquals(storage.replaceAllCalls, 0);
    assertEquals(storage.addManyCalls, 0);
    assertEquals(storage.entries.length, 1);
    assertEquals(harness.elements.get("favorites-import-modal")!.open, true);
    assertEquals(harness.location.hash, `#fav=${payload}`);
    assertEquals(
      harness.elements.get("favorites-share-notice")!.textContent,
      "No shared work could be imported. Your favorites were not changed.",
    );
  });
});

Deno.test("a new set starts on merge even after replace was chosen", async () => {
  const first = await encodeShareItems(sharedItems(3));
  const second = await encodeShareItems(sharedItems(2));

  await withShareUi({
    hash: `#fav=${first}`,
    storage: new FakeStorage([]),
  }, async (harness) => {
    const merge = harness.elements.get("favorites-import-merge")!;
    const replace = harness.elements.get("favorites-import-replace")!;
    merge.checked = false;
    replace.checked = true;
    await replace.dispatch("change");

    await harness.elements.get("favorites-import-close")!.click();
    harness.location.hash = `#fav=${second}`;
    harness.location.href = `https://example.test/index.html#fav=${second}`;
    await harness.dispatchHashChange();

    assertEquals(merge.checked, true);
    assertEquals(replace.checked, false);
    assertEquals(
      harness.elements.get("favorites-import-apply")!.disabled,
      false,
    );
  });
});

Deno.test("the import dialog does not light-dismiss", async () => {
  const html = await Deno.readTextFile(
    new URL("../src/index.html", import.meta.url),
  );
  assert(
    /id="favorites-import-modal"[^>]*closedby="closerequest"/.test(html),
    "a backdrop click must not close a running import",
  );
});

Deno.test("the share button belongs to the favorites panel", async () => {
  await withShareUi({
    storage: new FakeStorage([]),
  }, (harness) => {
    const button = harness.elements.get("favorites-share-button")!;
    assertEquals(button.hidden, false);

    applySidePanel("svg");
    assertEquals(button.hidden, true);

    applySidePanel("favorites");
    assertEquals(button.hidden, false);
  });
});

Deno.test("the exported URL keeps the page query", async () => {
  const storage = new FakeStorage([{
    id: "id-a",
    params: PARAMS,
    ts: "2026-11-29T10:00:00.000Z",
  }]);
  await withShareUi({
    search: "?bits=~7&title=~202401_001&themeColor=black&lang=ja&sidePanel=svg",
    storage,
  }, async (harness) => {
    await harness.elements.get("favorites-share-button")!.click();

    assertEquals(harness.elements.get("favorites-export-modal")!.open, true);
    const url = harness.elements.get("favorites-export-url")!.value;
    assert(url.startsWith("https://example.test/index.html?bits=~7"));
    assert(url.includes("themeColor=black"));
    assert(url.includes("lang=ja"));
    assert(url.includes("sidePanel=svg"));
    assert(url.includes("#fav="));
    assertEquals(
      harness.elements.get("favorites-export-copy")!.disabled,
      false,
    );
    assertEquals(
      harness.elements.get("favorites-export-count")!.textContent,
      "Works in this URL: 1.",
    );
  });
});

Deno.test("an over-long page query is kept in the export", async () => {
  const storage = new FakeStorage([{
    id: "id-a",
    params: PARAMS,
    ts: "2026-11-29T10:00:00.000Z",
  }]);
  await withShareUi({
    search: `?bits=${"a".repeat(9_000)}`,
    storage,
  }, async (harness) => {
    await harness.elements.get("favorites-share-button")!.click();

    const url = harness.elements.get("favorites-export-url")!.value;
    assert(url.startsWith("https://example.test/index.html?bits=aaaa"));
    assert(url.includes("#fav="));
  });
});

Deno.test("a trimmed export says how many works were included", async () => {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const entries: FavoriteEntry[] = [];
  for (let index = 0; index < 300; index++) {
    const bytes = new Uint8Array(8_000);
    crypto.getRandomValues(bytes);
    let data = "";
    for (const byte of bytes) data += alphabet[byte % alphabet.length];
    entries.push({
      id: `id-${index}`,
      params: `i=${index}&d=${data}`,
      ts: `2026-11-29T10:00:${String(index % 60).padStart(2, "0")}.000Z`,
    });
  }

  await withShareUi({
    storage: new FakeStorage(entries),
  }, async (harness) => {
    await harness.elements.get("favorites-share-button")!.click();

    const count = harness.elements.get("favorites-export-count")!.textContent;
    assert(
      /^Works in this URL: \d+ of 300 \(newest first\)\.$/.test(count),
      count,
    );
    assert(!count.startsWith("Works in this URL: 300"));
  });
});

Deno.test("copying the export URL reports success", async () => {
  const storage = new FakeStorage([{
    id: "id-a",
    params: PARAMS,
    ts: "2026-11-29T10:00:00.000Z",
  }]);
  await withShareUi({ storage }, async (harness) => {
    await harness.elements.get("favorites-share-button")!.click();
    await harness.elements.get("favorites-export-copy")!.click();

    const url = harness.elements.get("favorites-export-url")!.value;
    assertEquals(harness.writes, [url]);
    assertEquals(
      harness.elements.get("favorites-export-copy")!.textContent,
      "Copied",
    );
  });
});

Deno.test("a failed copy leaves the field for manual copying", async () => {
  const storage = new FakeStorage([{
    id: "id-a",
    params: PARAMS,
    ts: "2026-11-29T10:00:00.000Z",
  }]);
  await withShareUi({
    storage,
    clipboardFails: true,
    quiet: true,
  }, async (harness) => {
    await harness.elements.get("favorites-share-button")!.click();
    await harness.elements.get("favorites-export-copy")!.click();

    assert(harness.elements.get("favorites-export-url")!.value.length > 0);
    assertEquals(harness.writes, []);
    assertEquals(
      harness.elements.get("favorites-export-copy")!.textContent,
      "Copy URL",
    );
  });
});

Deno.test("an empty list cannot be shared", async () => {
  await withShareUi({
    storage: new FakeStorage([]),
  }, async (harness) => {
    await harness.elements.get("favorites-share-button")!.click();

    assertEquals(
      harness.elements.get("favorites-export-status")!.textContent,
      "You have no favorites to share.",
    );
    assertEquals(
      harness.elements.get("favorites-export-copy")!.disabled,
      true,
    );
  });
});

Deno.test("without a database the share button is disabled", async () => {
  await withShareUi({
    storage: null,
  }, async (harness) => {
    assertEquals(
      harness.elements.get("favorites-share-button")!.disabled,
      true,
    );

    // The real browser does not click a disabled button; the dialog still
    // explains why there is nothing to share if it is opened some other way.
    await harness.elements.get("favorites-share-button")!.click();
    assertEquals(
      harness.elements.get("favorites-export-status")!.textContent,
      "This browser cannot save favorites, so there is nothing to share.",
    );
  });
});

Deno.test("a browser without CompressionStream cannot share", async () => {
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "CompressionStream",
  );
  Object.defineProperty(globalThis, "CompressionStream", {
    configurable: true,
    value: undefined,
  });
  try {
    await withShareUi({
      storage: new FakeStorage([{
        id: "id-a",
        params: PARAMS,
        ts: "2026-11-29T10:00:00.000Z",
      }]),
    }, async (harness) => {
      await harness.elements.get("favorites-share-button")!.click();

      assertEquals(
        harness.elements.get("favorites-export-status")!.textContent,
        "This browser cannot create a share URL.",
      );
      assertEquals(
        harness.elements.get("favorites-export-copy")!.disabled,
        true,
      );
    });
  } finally {
    if (original === undefined) {
      Reflect.deleteProperty(globalThis, "CompressionStream");
    } else {
      Object.defineProperty(globalThis, "CompressionStream", original);
    }
  }
});

Deno.test("reopening the export rebuilds the URL from the current list", async () => {
  const storage = new FakeStorage([{
    id: "id-a",
    params: PARAMS,
    ts: "2026-11-29T10:00:00.000Z",
  }]);
  await withShareUi({ storage }, async (harness) => {
    await harness.elements.get("favorites-share-button")!.click();
    const first = harness.elements.get("favorites-export-url")!.value;

    await harness.elements.get("favorites-export-close")!.click();
    assertEquals(harness.elements.get("favorites-export-url")!.value, "");

    storage.entries.push({
      id: "id-b",
      params: OTHER_PARAMS,
      ts: "2026-11-29T11:00:00.000Z",
    });

    await harness.elements.get("favorites-share-button")!.click();
    const second = harness.elements.get("favorites-export-url")!.value;
    assert(second !== first);
    assertEquals(
      harness.elements.get("favorites-export-count")!.textContent,
      "Works in this URL: 2.",
    );
  });
});

Deno.test("the share dialogs are labelled and announce their status", async () => {
  const html = await Deno.readTextFile(
    new URL("../src/index.html", import.meta.url),
  );
  assert(
    /id="favorites-import-modal"[^>]*aria-labelledby="favorites-import-heading"/
      .test(html),
  );
  assert(
    /id="favorites-export-modal"[^>]*aria-labelledby="favorites-export-heading"/
      .test(html),
  );
  assert(/id="favorites-import-progress" role="status"/.test(html));
  assert(/id="favorites-export-status" role="status"/.test(html));
  assert(/aria-hidden="true">share</.test(html));
});

Deno.test("the import copy control is an icon and the export one stays a button", async () => {
  const html = await Deno.readTextFile(
    new URL("../src/index.html", import.meta.url),
  );
  assert(
    /id="favorites-import-copy"[\s\S]*?content_copy/.test(html),
    "the received URL copy control is an icon",
  );
  assert(
    /id="favorites-import-copy"[\s\S]*?favorites.import.copyUrl/.test(html),
    "the icon keeps its accessible name",
  );
  assert(
    /id="favorites-export-copy"[^>]*data-i18n="favorites.export.copy"/.test(
      html,
    ),
    "the export copy action stays a text button",
  );
});

Deno.test("both URL labels use the same row and field spacing", async () => {
  const html = await Deno.readTextFile(
    new URL("../src/index.html", import.meta.url),
  );
  assertEquals(
    (html.match(/class="favorites-share-url-label-row"/g) ?? []).length,
    2,
  );
});

Deno.test("the export URL field is marked left-to-right", async () => {
  const html = await Deno.readTextFile(
    new URL("../src/index.html", import.meta.url),
  );
  assert(
    /id="favorites-export-url"[^>]*readonly[^>]*dir="ltr"/.test(html),
    "the share URL must stay readable under RTL locales",
  );
});
