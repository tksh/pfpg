# Favorites

The favorites list holds the works a reader saved. The list lives in the browser
that made it, the thumbnails are drawn from the saved parameters, and saving a
work uploads its image once so that the OGP service can show it. This document
describes the implemented mechanism: what is stored, how a work is identified,
how the list is drawn, and what the buttons do.

## Where it lives

- `src/js/page-specific/index/favorites/storage.ts` — the IndexedDB port and its
  thin implementation.
- `src/js/page-specific/index/favorites/favorite-entry.ts` — the stored entry
  and the extraction of the parameters that are saved.
- `src/js/page-specific/index/favorites/canonical-id.ts` — the work's id.
- `src/js/page-specific/index/favorites/render-thumbnail.ts` — the thumbnail,
  drawn in the browser from the saved parameters.
- `src/js/page-specific/index/favorites/grid.ts` — the 3 × 3 grid, the
  pagination, and the empty message.
- `src/js/page-specific/index/favorites/actions.ts` — the button: add, remove,
  the label, and the upload.
- `src/js/page-specific/index/favorites/init.ts` — opens the database at startup
  and hands it to the grid and the actions.
- `src/js/page-specific/index/tab-ui/side-panel.ts` — the two views that share
  the square frame, and which one is on screen.
- `src/js/page-specific/index/shared-image/generate-and-upload.ts` — the
  Cloudinary upload of a saved work's image.
- `src/js/page-specific/index/modal/reset-settings.ts` — the fourth group of the
  reset modal, which clears the list.

## The two views

The `UI` tab has a `Panel:` dropdown with `SVG source` and `Favorites`. The
choice is the `sidePanel` URL parameter, and `favorites` is the default: the SVG
source is an output, while the favorites list is where a reader returns to.

The two views share one square frame (`#side-panel-box`). The favorites panel
holds the grid and the empty message in the same grid cell, so only one of them
is shown at a time and the frame keeps its size either way.

`sidePanel` is a UI setting, so it is part of the UI configuration: the reset
modal's `UI Configuration` group removes it from the URL, and the favorites
count in the header follows the view that is on screen.

## What is stored

| Item     | Value                                                 |
| -------- | ----------------------------------------------------- |
| Database | `pfpg-favorites`, version 1                           |
| Store    | `favorites`, key path `id`                            |
| Entry    | `{ id: string, params: string, ts: string }`          |
| `id`     | 32 hexadecimal characters: the canonical key          |
| `params` | the query string of the work, without the leading `?` |
| `ts`     | an ISO 8601 instant in UTC, with milliseconds         |

The saved parameters are the artwork parameters: the artwork itself, the line
groups, the canvas settings, and the render settings. The UI settings
(`themeColor`, `buttonAction`, `viewScaling`, `checkerboardBg`, `textWrapping`,
`sidePanel`) and `lang` are **not** saved: they describe the page, not the
drawing, and the reader's own choices stay in the URL.

The first registration of an id wins. Saving a work that is already in the list
keeps the parameters and the timestamp of the first save, so a reader who
returns to an earlier state of a work does not find it changed.

## The work's id

The id is the canonical key of the drawing: `getSharedImageKeyHash()` over the
canonical image input, the same key the shared-image URL uses
(`docs/shared-image-key.md`). Two URLs that draw the same picture therefore name
the same work, and a work saved from one of them is found from the other.

The canonical input covers the artwork and the settings that change the pixels,
including `heightPixelSize`. The page's own settings do not change the key.

## The grid

The grid is one page of nine works in three by three. The works are ordered by
the time they were saved, newest first.

The thumbnails are drawn in the browser: `renderParamsToSvg()` turns the saved
parameters into an SVG, and the SVG becomes a `data:` URI. No request leaves the
page for a thumbnail, and the picture is the one the saved parameters describe.

Each cell is a plain link (`<a class="favorite-cell">`) holding an image
(`<img class="favorite-thumbnail" alt="">`). The link opens the work in the same
tab, with the saved parameters first and the reader's own settings (`sidePanel`,
`lang`, and the UI settings) after them. The link's `aria-label` names the work:
its title when the title can be read, and its id otherwise. There is no delete
button on a cell: removing a work is done on the opened page, in two steps.

A work that cannot be drawn is skipped with an error in the console; the other
works are still shown.

The cell of the work on screen is marked while that work is in the list: it
carries `is-active` and `aria-current="page"`, and a second, translucent line is
drawn outside its own border without changing anything inside the cell. The mark
follows the canonical id, so an edit that changes the picture takes it away,
while a page setting or `imageFormat` leaves it in place. An edit moves the mark
without drawing the thumbnails again.

The pagination row sits below the square frame, outside it. The page number
lives in memory: it is a view of the list, not a state of the artwork, so it
does not belong in the URL. At startup the grid opens on the page that holds the
work on screen — index `i` in the newest-first list gives page
`floor(i / 9) + 1` — so the marked cell is visible. A work outside the list
opens page one. A click on a cell reloads the page with that work's parameters,
and the new startup opens the same page again. Saving a work returns to the
first page, and removing one clamps the page to the list that is left.

## The button

While the favorites panel is on screen, the SVG action button saves the work on
screen instead of downloading it. Its label says what the click will do:
`Add to favorites` or `Remove from favorites`. The SVG panel keeps the download
action, and the PNG button is unchanged in both views.

The label follows the database, not a cache of the last answer: the click reads
the database and adds or removes accordingly.

The panel may be unavailable — a browser in private mode has no IndexedDB — and
the button is then disabled while the favorites panel is on screen.

## The upload

Saving a work uploads its image to Cloudinary, as a PNG named `<id>-png` and
tagged `pfpg,favorites`. The format is always PNG: a WebP render is re-encoded
from the pixels the rasterizer produced, so the picture is not drawn again.

The upload happens once per work: a reader who saves the same picture twice does
not need a second copy of it. A failed upload leaves the work saved; the work is
what the reader asked for, the image is a copy of it.

The uploaded asset is not deleted when the work is removed from the list.

## The reset

The reset modal has a fourth group, `Favorites`, that clears the whole list. It
clears the database rather than the query string, so the handler waits for the
database before it reloads the page. If the clear fails, the page is not
reloaded: a reload would show an empty list while the works are still on disk.
The reader is told that the reset did not finish.

## What is not stored

- The UI settings and `lang`: they describe the page, not the drawing.
- The file format of the upload: the upload is always a PNG.
- The Cloudinary assets of removed works: removing a work does not delete the
  uploaded image.
- A JSONL file, a URL fragment, or a server-side list of the reader's favorites.
  The list is the browser's own.
