import { assert } from "@std/assert";

// The `hidden` attribute is the UA stylesheet's `display: none`. A rule of
// the app's own that declares a `display` beats it, so an element that the
// script hides with the attribute stays on screen unless the stylesheet has a
// rule of its own for the hidden case.
//
// This has bitten the app twice: the pagination row kept its flex display
// while the favorites panel was on screen, and then the favorites panel kept
// its grid display while the SVG source was on screen, and its cells ran
// over the button below the frame. The list below is every element the
// script hides that way; keep it in step with the `hidden =` assignments.

const HIDDEN_ELEMENTS = [
  "button-action-info",
  "favorites-empty",
  "favorites-grid",
  "favorites-import-pagination",
  "favorites-import-running",
  "favorites-pagination",
  "favorites-panel",
  "favorites-share-button",
  "favorites-share-notice",
  "reset-error",
  "svg-panel",
];

const CSS_DIR = new URL("../src/css/", import.meta.url);

interface Rule {
  selectors: string[];
  body: string;
}

/** The rules of a stylesheet, without the comments. */
function cssRules(css: string): Rule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  for (const match of withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] ?? "")
      .split(",")
      .map((selector) => selector.trim())
      .filter((selector) => selector !== "");
    rules.push({ selectors, body: match[2] ?? "" });
  }
  return rules;
}

/** The last part of a selector: what the rule actually applies to. */
function target(selector: string): string {
  const parts = selector.split(/[\s>+~]/).filter((part) => part !== "");
  return parts[parts.length - 1] ?? "";
}

function appliesTo(rule: Rule, element: string): boolean {
  return rule.selectors.some((selector) => {
    const last = target(selector);
    return last === element || last === `#${element}`;
  });
}

/** The CSS files under a directory, found by walking it. */
async function cssFiles(dir: URL): Promise<URL[]> {
  const found: URL[] = [];
  for await (const entry of Deno.readDir(dir)) {
    const path = new URL(`${entry.name}${entry.isDirectory ? "/" : ""}`, dir);
    if (entry.isDirectory) {
      found.push(...await cssFiles(path));
    } else if (entry.name.endsWith(".css")) {
      found.push(path);
    }
  }
  return found;
}

async function readRules(): Promise<Rule[]> {
  const rules: Rule[] = [];
  for (const path of await cssFiles(CSS_DIR)) {
    const css = await Deno.readTextFile(path);
    rules.push(...cssRules(css));
  }
  return rules;
}

Deno.test("an element hidden by an attribute is hidden by the stylesheet too", async () => {
  const rules = await readRules();
  for (const element of HIDDEN_ELEMENTS) {
    const declaresDisplay = rules.some((rule) =>
      appliesTo(rule, element) && /(^|;|\s)display\s*:/.test(rule.body)
    );
    if (!declaresDisplay) continue;

    const hiddenRule = rules.some((rule) =>
      rule.selectors.some((selector) => {
        const last = target(selector);
        return last === `${element}[hidden]` || last === `#${element}[hidden]`;
      }) && /display\s*:\s*none/.test(rule.body)
    );
    assert(
      hiddenRule,
      `${element} declares a display of its own and needs a [hidden] rule, ` +
        "or the hidden attribute cannot hide it",
    );
  }
});
