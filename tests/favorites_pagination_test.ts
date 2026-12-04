import { assertEquals } from "@std/assert";
import { type FavoriteEntry } from "favorites/favorite-entry";
import {
  clampFavoritesPage,
  FAVORITES_PER_PAGE,
  favoritesPageCount,
  findFavoritePage,
} from "favorites/grid";

// The favorites list is shown nine works at a time. The page count and the
// clamp are pure functions, so they can be checked without a DOM; the row
// that shows them is checked in `favorites_grid_test.ts`, which has the
// elements the grid writes into.

Deno.test("a page holds nine works", () => {
  assertEquals(FAVORITES_PER_PAGE, 9);
});

Deno.test("a list that fits on one page has one page", () => {
  assertEquals(favoritesPageCount(0), 1);
  assertEquals(favoritesPageCount(1), 1);
  assertEquals(favoritesPageCount(9), 1);
});

Deno.test("ten works take two pages", () => {
  assertEquals(favoritesPageCount(10), 2);
  assertEquals(favoritesPageCount(18), 2);
});

Deno.test("twenty-seven works take three pages", () => {
  assertEquals(favoritesPageCount(27), 3);
});

Deno.test("twenty-eight works take four pages", () => {
  assertEquals(favoritesPageCount(28), 4);
});

Deno.test("the page is kept inside the list", () => {
  assertEquals(clampFavoritesPage(1, 3), 1);
  assertEquals(clampFavoritesPage(2, 3), 2);
  assertEquals(clampFavoritesPage(3, 3), 3);
});

Deno.test("a page past the end falls back to the last one", () => {
  // The list shrank: the page the reader was on does not exist any more.
  assertEquals(clampFavoritesPage(4, 3), 3);
  assertEquals(clampFavoritesPage(99, 1), 1);
});

Deno.test("a page before the first one falls back to the first", () => {
  assertEquals(clampFavoritesPage(0, 3), 1);
  assertEquals(clampFavoritesPage(-2, 3), 1);
});

// The first draw opens the page of the work on screen. The list is already
// newest first when this is called, so only the position is needed.

function works(count: number): FavoriteEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `id-${index}`,
    params: "",
    ts: "2026-12-03T00:00:00.000Z",
  }));
}

Deno.test("the first nine works are on page one", () => {
  assertEquals(findFavoritePage(works(10), "id-0"), 1);
  assertEquals(findFavoritePage(works(10), "id-8"), 1);
});

Deno.test("the tenth work is on page two", () => {
  assertEquals(findFavoritePage(works(10), "id-9"), 2);
  assertEquals(findFavoritePage(works(19), "id-18"), 3);
});

Deno.test("a work outside the list has no page to open", () => {
  assertEquals(findFavoritePage(works(10), "missing"), null);
  assertEquals(findFavoritePage(works(10), null), null);
  assertEquals(findFavoritePage([], "id-0"), null);
});
