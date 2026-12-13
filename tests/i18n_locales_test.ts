import { assert, assertEquals, assertThrows } from "@std/assert";
import { excludeStateKeys } from "common-utils/read-url-params";
import { getLocale, resolveLocale, setLocale, t } from "i18n/i18n";
import { resolveLocaleStrict } from "state/ui-settings";
import deJson from "../src/js/i18n/locales/de.json" with { type: "json" };
import enJson from "../src/js/i18n/locales/en.json" with { type: "json" };
import arJson from "../src/js/i18n/locales/ar.json" with { type: "json" };
import esJson from "../src/js/i18n/locales/es.json" with { type: "json" };
import frJson from "../src/js/i18n/locales/fr.json" with { type: "json" };
import idJson from "../src/js/i18n/locales/id.json" with { type: "json" };
import jaJson from "../src/js/i18n/locales/ja.json" with { type: "json" };
import ptJson from "../src/js/i18n/locales/pt.json" with { type: "json" };
import ruJson from "../src/js/i18n/locales/ru.json" with { type: "json" };
import zhJson from "../src/js/i18n/locales/zh.json" with { type: "json" };

function isLocaleJson(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).every((entry) => typeof entry === "string");
}

function asLocaleJson(value: unknown, label: string): Record<string, string> {
  if (!isLocaleJson(value)) {
    throw new Error(`${label}: expected string values only`);
  }
  return value;
}

// Kept in step with SUPPORTED_LOCALES in i18n.ts; the parity tests below
// make a drift between the two lists fail loudly.
const LOCALE_JSONS: ReadonlyArray<readonly [string, Record<string, string>]> = [
  ["de", asLocaleJson(deJson, "de.json")],
  ["en", asLocaleJson(enJson, "en.json")],
  ["ar", asLocaleJson(arJson, "ar.json")],
  ["es", asLocaleJson(esJson, "es.json")],
  ["fr", asLocaleJson(frJson, "fr.json")],
  ["id", asLocaleJson(idJson, "id.json")],
  ["ja", asLocaleJson(jaJson, "ja.json")],
  ["pt", asLocaleJson(ptJson, "pt.json")],
  ["ru", asLocaleJson(ruJson, "ru.json")],
  ["zh", asLocaleJson(zhJson, "zh.json")],
];

const en = LOCALE_JSONS.find(([code]) => code === "en")![1];

Deno.test("all locales share an identical key set", () => {
  const enKeys = Object.keys(en).sort();
  for (const [code, json] of LOCALE_JSONS) {
    assertEquals(Object.keys(json).sort(), enKeys, code);
  }
});

Deno.test("the URL labels end with their locale's colon", () => {
  for (const [code, json] of LOCALE_JSONS) {
    const colon = code === "zh" ? "：" : ":";
    assert(
      json["favorites.import.urlLabel"]!.trimEnd().endsWith(colon),
      `import URL label: ${code}`,
    );
    assert(
      json["favorites.export.urlLabel"]!.trimEnd().endsWith(colon),
      `export URL label: ${code}`,
    );
  }
});

Deno.test("the empty hint names the locale's own add label", () => {
  // The hint points at a button. Quoting the English label leaves the reader
  // looking for a control that is not on the page.
  for (const [code, json] of LOCALE_JSONS) {
    const hint = json["favorites.empty"]!;
    const add = json["favorites.add"]!;
    assert(hint.includes(add), `${code}: "${hint}" does not name "${add}"`);
  }
});

Deno.test("locale values are non-empty strings in every file", () => {
  for (const key of Object.keys(en)) {
    for (const [code, json] of LOCALE_JSONS) {
      const value = json[key];
      assert(typeof value === "string" && value.length > 0, `${code}: ${key}`);
    }
  }
});

Deno.test("locale resolution defaults to English only when lang is absent", () => {
  assertEquals(resolveLocale(""), "en");
  for (const [code] of LOCALE_JSONS) {
    assertEquals(resolveLocale(`?lang=${code}`), code);
  }
  assertEquals(resolveLocale("?foo=2&title=~202401_001"), "en");
});

Deno.test("locale resolution rejects present-but-unsupported values", () => {
  for (const search of ["?lang=JA", "?lang=", "?lang=xx", "?lang= ja"]) {
    assertThrows(() => resolveLocale(search), TypeError, "lang");
  }
});

Deno.test("resolveLocaleStrict applies the same closed domain to URL params", () => {
  assertEquals(resolveLocaleStrict(new URLSearchParams()), "en");
  assertEquals(resolveLocaleStrict(new URLSearchParams("lang=ja")), "ja");
  assertThrows(
    () => resolveLocaleStrict(new URLSearchParams("lang=JA")),
    TypeError,
    "lang",
  );
});

Deno.test("resolution ignores neighboring artwork state params", () => {
  assertEquals(
    resolveLocale("?lang=ja&bits=~7&title=~202401_001&themeColor=black"),
    "ja",
  );
  assertEquals(
    resolveLocale("?bits=~5&pathMode=relativeMerged"),
    "en",
  );
});

// The artwork-param filter must drop `lang` too: stln-codec rejects unknown
// keys, and the shared-image key must describe pixels, which a language
// choice cannot change. (Regression: with `&lang=ja` in the URL the decode
// threw and the output area rendered empty.)
Deno.test("artwork-param filter drops lang but keeps artwork params", () => {
  const artwork = excludeStateKeys(
    new URLSearchParams(
      "?bits=~7&title=~202401_001&desc=x&themeColor=black&lang=ja",
    ),
  );
  assertEquals(artwork.get("bits"), "~7");
  assertEquals(artwork.get("title"), "~202401_001");
  assertEquals(artwork.get("desc"), "x");
  assertEquals(artwork.get("lang"), null);
  assertEquals(artwork.get("themeColor"), null);
});

Deno.test("t() serves the current locale and falls back to English", () => {
  setLocale("en");
  assertEquals(t("ui.themeColor"), "Theme color: ");
  setLocale("ja");
  assertEquals(t("ui.themeColor"), "テーマカラー:");
  assertEquals(getLocale(), "ja");
  setLocale("en");
});

Deno.test("t() returns the key itself for unknown keys", () => {
  assertEquals(t("no.such.key"), "no.such.key");
});

Deno.test("interpolation leaves messages untouched without matching vars", () => {
  assertEquals(t("ui.themeColor", {}), "Theme color: ");
  assertEquals(t("ui.themeColor", { unrelated: 3 }), "Theme color: ");
});

// The marked-up strings this test reads are the source of truth for which keys
// the index page needs: JSON-side keys used only by TS (t()-calls) are checked
// by review, but every HTML key must exist in the default locale.
const INDEX_HTML_URL = new URL("../src/index.html", import.meta.url);

Deno.test("every data-i18n key marked in index.html exists in en.json", async () => {
  const html = await Deno.readTextFile(INDEX_HTML_URL);
  const keyPattern =
    /data-i18n(?:-html|-aria|-title|-placeholder|-alt)?="([^"]+)"/g;
  const markedKeys = new Set<string>();
  for (const match of html.matchAll(keyPattern)) {
    const key = match[1];
    if (key !== undefined) markedKeys.add(key);
  }
  assert(markedKeys.size > 40, `only ${markedKeys.size} keys found in HTML`);
  for (const key of markedKeys) {
    const enValue = en[key];
    assert(
      typeof enValue === "string",
      `index.html marks unknown key "${key}"`,
    );
  }
});
