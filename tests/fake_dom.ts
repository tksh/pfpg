export { installFakeDocument, makeElement, withFakeDocument };
export type { FakeClassList, FakeElement };

// A small DOM stand-in for the favorites tests. The page builds its cells,
// dialogs and fields with `document.createElement` and finds elements by id,
// so that is the surface this helper covers. It is deliberately not a DOM
// implementation: a test that needs more should extend this file rather than
// copy it.

interface FakeClassList {
  add(name: string): void;
  remove(name: string): void;
  contains(name: string): boolean;
}

interface FakeElement {
  hidden: boolean;
  disabled: boolean;
  checked: boolean;
  value: string;
  innerHTML: string;
  textContent: string;
  className: string;
  classList: FakeClassList;
  href: string;
  src: string;
  alt: string;
  dir: string;
  title: string;
  placeholder: string;
  open: boolean;
  attributes: Map<string, string>;
  children: FakeElement[];
  listeners: Map<string, Array<(event?: unknown) => void | Promise<void>>>;
  appendChild(child: FakeElement): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  addEventListener(
    type: string,
    listener: (event?: unknown) => void | Promise<void>,
  ): void;
  dispatch(type: string, event?: unknown): Promise<void>;
  click(): Promise<void>;
  showModal(): void;
  close(): void;
}

function makeElement(): FakeElement {
  const children: FakeElement[] = [];
  const attributes = new Map<string, string>();
  const listeners = new Map<
    string,
    Array<(event?: unknown) => void | Promise<void>>
  >();
  let innerHTML = "";
  let className = "";
  let open = false;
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
    checked: false,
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
    dir: "",
    title: "",
    placeholder: "",
    get open() {
      return open;
    },
    set open(value: boolean) {
      open = value;
    },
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
    addEventListener(
      type: string,
      listener: (event?: unknown) => void | Promise<void>,
    ) {
      const registered = listeners.get(type) ?? [];
      registered.push(listener);
      listeners.set(type, registered);
    },
    async dispatch(type: string, event?: unknown) {
      for (const listener of listeners.get(type) ?? []) {
        await listener(event);
      }
    },
    async click() {
      // The real DOM ignores what a listener returns, but the test needs the
      // promise the page drawing returns, so it is passed on.
      for (const listener of listeners.get("click") ?? []) {
        await listener();
      }
    },
    showModal() {
      open = true;
    },
    close() {
      if (!open) return;
      open = false;
      for (const listener of listeners.get("close") ?? []) {
        void listener();
      }
    },
  };
  return element;
}

/**
 * Install a `document` over a fixed set of elements and return its undo.
 *
 * `querySelector` understands only `#id`, which is all the favorites code
 * uses. A selector for anything else returns null rather than pretending.
 */
function installFakeDocument(
  elements: Map<string, FakeElement>,
): () => void {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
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
      addEventListener() {},
      removeEventListener() {},
    },
  });

  return () => {
    if (original === undefined) {
      Reflect.deleteProperty(globalThis, "document");
    } else {
      Object.defineProperty(globalThis, "document", original);
    }
  };
}

async function withFakeDocument(
  elements: Map<string, FakeElement>,
  run: (elements: Map<string, FakeElement>) => Promise<void>,
): Promise<void> {
  const restore = installFakeDocument(elements);
  try {
    await run(elements);
  } finally {
    restore();
  }
}
