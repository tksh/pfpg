import { assertEquals } from "@std/assert";
import {
  onUrlStateChange,
  removeUrlParams,
  updateState,
} from "state/url-state-manager";

// The URL is the source of truth for the page settings. The parts of the page
// that copied it (the favorites restore links) need to know when it changes.

Deno.test("a URL state write notifies its listeners", () => {
  const originalLocation = Object.getOwnPropertyDescriptor(
    globalThis,
    "location",
  );
  const originalHistory = Object.getOwnPropertyDescriptor(
    globalThis,
    "history",
  );
  const location = {
    href: "https://example.test/index.html?themeColor=light",
    search: "?themeColor=light",
  };
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: location,
  });
  Object.defineProperty(globalThis, "history", {
    configurable: true,
    value: {
      replaceState(_data: unknown, _unused: string, url: URL) {
        location.href = url.href;
        location.search = url.search;
      },
    },
  });

  try {
    let calls = 0;
    onUrlStateChange(() => calls++);

    updateState("themeColor", "black");
    assertEquals(calls, 1);
    assertEquals(
      new URL(location.href).searchParams.get("themeColor"),
      "black",
    );

    removeUrlParams(["themeColor"]);
    assertEquals(calls, 2);
    assertEquals(new URL(location.href).searchParams.has("themeColor"), false);
  } finally {
    if (originalLocation === undefined) {
      Reflect.deleteProperty(globalThis, "location");
    } else {
      Object.defineProperty(globalThis, "location", originalLocation);
    }
    if (originalHistory === undefined) {
      Reflect.deleteProperty(globalThis, "history");
    } else {
      Object.defineProperty(globalThis, "history", originalHistory);
    }
  }
});
