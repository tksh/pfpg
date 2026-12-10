import { assertEquals } from "@std/assert";
import { type FavoritesStorage } from "favorites/storage";
import { initResetSettings } from "modal/reset-settings";

// Reset must not drop `lang`. The language is app configuration, not artwork
// state, so a reader who resets the drawing should stay in the language they
// chose. The key set comes from `getStateUrlsOf*()` in `state/url-state-
// manager.ts`, which selects keys from the owning schema map rather than by
// index, so a key cannot drift into another reset group. Only a test that
// drives the real listener catches an accidental membership change.
//
// The favorites are reset in a different system: the saved works live in
// IndexedDB, not in the query string, so the fourth checkbox clears the
// database and the reload waits for it. Everything is stubbed locally
// because the listener reads `document`, `location` and `history` from the
// global object, and Deno has no IndexedDB to clear.

const START_HREF =
  "https://example.test/?bits=~7&lang=ja&themeColor=black&shapeToTrim=circle&removeSpaces=true";

interface FakeElement {
  checked: boolean;
  hidden: boolean;
  textContent: string;
  addEventListener(type: string, listener: () => void | Promise<void>): void;
  click(): Promise<void>;
}

function makeElement(): FakeElement {
  const listeners: Array<() => void | Promise<void>> = [];
  return {
    checked: false,
    hidden: false,
    textContent: "",
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
    async click() {
      // The listener is asynchronous now: it waits for the database before it
      // reloads, so the click has to be awaited as well.
      for (const listener of listeners) await listener();
    },
  };
}

/** A storage that counts the clears and can be made to fail. */
function storageOf(): {
  storage: FavoritesStorage;
  state: { cleared: number; fail: boolean };
} {
  const state = { cleared: 0, fail: false };
  const storage: FavoritesStorage = {
    add: () => Promise.resolve(),
    addMany: () => Promise.resolve(),
    replaceAll: () => Promise.resolve(),
    get: () => Promise.resolve(undefined),
    list: () => Promise.resolve([]),
    remove: () => Promise.resolve(),
    clear: () => {
      if (state.fail) return Promise.reject(new Error("clear failed"));
      state.cleared++;
      return Promise.resolve();
    },
  };
  return { storage, state };
}

interface Harness {
  elements: Map<string, FakeElement>;
  location: { href: string; search: string };
  reloads: () => number;
}

async function withApp(
  favorites: FavoritesStorage | null,
  run: (harness: Harness) => Promise<void>,
): Promise<void> {
  const elements = new Map<string, FakeElement>([
    ["reset-settings", makeElement()],
    ["image-custom", makeElement()],
    ["ui-config", makeElement()],
    ["svg-optimize", makeElement()],
    ["favorites", makeElement()],
    ["reset-error", makeElement()],
  ]);
  // The warning is hidden in the markup, so it starts hidden here too.
  element(elements, "reset-error").hidden = true;
  let reloads = 0;
  const location = {
    href: START_HREF,
    get search(): string {
      return new URL(this.href).search;
    },
    reload() {
      reloads++;
    },
  };

  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    "document",
  );
  const originalLocation = Object.getOwnPropertyDescriptor(
    globalThis,
    "location",
  );
  const originalHistory = Object.getOwnPropertyDescriptor(
    globalThis,
    "history",
  );

  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      getElementById: (id: string) => elements.get(id) ?? null,
    },
  });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: location,
  });
  Object.defineProperty(globalThis, "history", {
    configurable: true,
    value: {
      replaceState: (_data: unknown, _unused: string, url: URL | string) => {
        location.href = String(url);
      },
    },
  });

  try {
    initResetSettings(favorites);
    await run({ elements, location, reloads: () => reloads });
  } finally {
    restore("document", originalDocument);
    restore("location", originalLocation);
    restore("history", originalHistory);
  }
}

function restore(
  name: string,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(globalThis, name);
  } else {
    Object.defineProperty(globalThis, name, descriptor);
  }
}

/** Run without the error log of a failed reset. */
async function withoutErrorLog(run: () => Promise<void>): Promise<void> {
  const originalError = console.error;
  console.error = () => {};
  try {
    await run();
  } finally {
    console.error = originalError;
  }
}

function element(
  elements: Map<string, FakeElement>,
  id: string,
): FakeElement {
  const found = elements.get(id);
  if (found === undefined) throw new Error(`missing #${id}`);
  return found;
}

Deno.test("Reset clears state params but keeps ?lang", async () => {
  const { storage } = storageOf();
  await withApp(storage, async (harness) => {
    // Tick all three URL boxes: the widest reset the UI can ask for.
    for (const id of ["image-custom", "ui-config", "svg-optimize"]) {
      element(harness.elements, id).checked = true;
    }
    await element(harness.elements, "reset-settings").click();

    const search = new URLSearchParams(new URL(harness.location.href).search);
    for (const cleared of ["themeColor", "shapeToTrim", "removeSpaces"]) {
      assertEquals(search.get(cleared), null, `${cleared} should be cleared`);
    }
    // Artwork data is not a setting: Reset leaves the drawing alone.
    assertEquals(search.get("bits"), "~7");
    assertEquals(search.get("lang"), "ja");
    assertEquals(harness.reloads(), 1);
  });
});

Deno.test("Reset clears the favorites when the fourth box is ticked", async () => {
  const { storage, state } = storageOf();
  await withApp(storage, async (harness) => {
    element(harness.elements, "favorites").checked = true;
    await element(harness.elements, "reset-settings").click();

    assertEquals(state.cleared, 1);
    assertEquals(harness.reloads(), 1);
    // The works are not in the URL, so the query string is left alone.
    assertEquals(
      new URL(harness.location.href).searchParams.get("lang"),
      "ja",
    );
  });
});

Deno.test("Reset leaves the favorites alone when the box is not ticked", async () => {
  const { storage, state } = storageOf();
  await withApp(storage, async (harness) => {
    await element(harness.elements, "reset-settings").click();

    assertEquals(state.cleared, 0);
    assertEquals(harness.reloads(), 1);
  });
});

Deno.test("Reset reloads when the browser cannot keep favorites", async () => {
  await withApp(null, async (harness) => {
    element(harness.elements, "favorites").checked = true;
    await element(harness.elements, "reset-settings").click();

    // There is nothing to clear, so the reset goes through as usual.
    assertEquals(harness.reloads(), 1);
    assertEquals(element(harness.elements, "reset-error").hidden, true);
  });
});

Deno.test("Reset does not reload when the favorites cannot be cleared", async () => {
  const { storage, state } = storageOf();
  await withApp(storage, async (harness) => {
    element(harness.elements, "favorites").checked = true;
    state.fail = true;

    await withoutErrorLog(async () => {
      await element(harness.elements, "reset-settings").click();
    });

    // The works are still on disk, so the page must not reload: it would
    // show a list that says it is empty.
    assertEquals(harness.reloads(), 0);
    // The reader is told that the reset did not finish.
    assertEquals(element(harness.elements, "reset-error").hidden, false);
  });
});
