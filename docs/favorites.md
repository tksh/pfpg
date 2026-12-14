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
  and hands it to the grid, the actions, and the share UI.
- `src/js/page-specific/index/favorites/share-url.ts` — the shared URL fragment:
  encode, decode, limits, and trimming.
- `src/js/page-specific/index/favorites/share-import.ts` — resolves the shared
  items to ids, counts them, and writes the set in one transaction.
- `src/js/page-specific/index/favorites/share-ui.ts` — the import and export
  dialogs, the share button, the notice, and `hashchange`.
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

The thumbnails are drawn in the browser from the saved parameters. Above the
raster threshold, `renderParamsToSvg()` turns them into an SVG and the SVG
becomes a `data:` URI. At `heightPixelSize` 255 or below the SVG is rasterized
with the page's own rasterizer and shown as a PNG with nearest-neighbor scaling,
so a work saved at a low height keeps its pixel grid; the width is capped before
rasterizing, and a failed raster falls back to the SVG. No request leaves the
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

## Sharing

The favorites list can be carried in a URL fragment and read by another browser.
Nothing is uploaded: the fragment is read on the receiving page.

### The URL

```text
https://pfpg.netlify.app/?<artwork query>#fav=<payload>
https://pfpg.netlify.app/#fav=<payload>
https://pfpg.netlify.app/?lang=ja#fav=<payload>
```

`#fav=` holds `base64url(deflate(JSON))`. The JSON is
`{"v":1,"items":["<saved params>", ...]}`, newest first. An unknown version, an
extra key, a non-string item, or a payload that is not valid base64url, deflate,
UTF-8, or JSON is rejected as a whole. An item that is empty, starts with `?`,
contains `#`, or is not a work after `extractFavoriteParams()` is skipped and
counted; duplicate items are dropped. A set with no readable item is rejected
like any other invalid payload.

The page query is optional. The exporter carries the current query as it is,
including the UI settings and `lang`, so the receiver opens the page with the
sender's theme, panel and language. A chat service's OGP preview and older
clients still show the artwork the query names. The whole URL stays within the 1
MiB budget described below.

A URL with no artwork query opens a random showcase work, and the startup URL
keeps the `#fav=` fragment. Other fragments keep the old behavior.

### Importing

Opening a valid `#fav=` URL shows the import dialog. It previews every shared
item in pages of nine, with the 3 × 3 shape of the grid, so the reader can see
the whole set before choosing what to do. The dialog also shows the number of
shared items, the number of current favorites, the number of items that could
not be read, and the received URL for copying or forwarding.

The dialog changes nothing by itself. The fragment is removed after a save
succeeds or after an explicit discard; the close control, Escape, an invalid
payload, and a failed save leave it in place, so the URL remains the copy of the
set. Closing with × or Escape is therefore different from Discard: only Discard
removes the shared part of the URL.

The reader chooses one of three actions and presses Apply. Every new set starts
on Merge (or on Discard when the browser cannot save favorites):

- **Merge** (the default) keeps the current list and adds works that are not
  saved yet. Works already saved keep their stored params and timestamp.
- **Replace** swaps the whole list. The dialog says that this cannot be undone.
- **Discard** imports nothing, removes the shared part of the URL, and closes
  the dialog. It never writes to the database.

Merge and Replace resolve every shared item to its canonical id first, with a
stop that writes nothing. The progress line and the Stop control appear only
when the import runs long enough to need them; a small set closes without
flashing them. A failed resolve is skipped, but if no shared item resolves at
all, the dialog stops and reports that nothing could be imported; an empty
replacement is never written. A repeated id is counted once and the first
(newest) item wins. The final write is one IndexedDB transaction: `addMany` for
a union, or `replaceAll` for a replacement. A replacement that fails leaves the
old list in place.

After a successful save the fragment is removed, the dialog closes, the
favorites panel is redrawn at page one, and a notice reports the counts: new,
already saved, invalid, and duplicate; a replacement also reports how many
current works were dropped. The panel itself is not switched.

When `storage` is null (for example, a private browsing mode without IndexedDB),
the dialog still previews the set and copies the URL, and Discard still works;
Merge and Replace are disabled and the dialog says why.

### Exporting

The share button beside the SVG action button is shown while the favorites panel
is open. It opens a dialog that builds the URL when it opens, from the current
list ordered newest first and the current artwork query. Nothing is cached:
closing the dialog drops the URL and opening it again rebuilds it.

The URL is trimmed to `1,048,576 - 8,192` bytes (the margin below Firefox's 1
MiB limit), keeping the newest works, and the JSON is bounded to 4 MiB. The
dialog reports the included count as `M works` or `N of M works` and reminds the
reader that some chat apps cut long URLs. The URL field is read-only,
`dir="ltr"`, and is the manual fallback when the clipboard is unavailable.

An empty list, a null `storage`, and a browser without `CompressionStream` each
show the reason and leave the copy control disabled.

### Limits and privacy

| Item                 | Value                                                  |
| -------------------- | ------------------------------------------------------ |
| Export URL           | `1,048,576 - 8,192` bytes, measured with `TextEncoder` |
| Import URL           | `1,048,576` bytes                                      |
| Decompressed payload | `4 MiB`, stopped while streaming                       |
| Saved item params    | `MAX_FAVORITE_PARAMS_LENGTH` (8,192 bytes)             |
| Number of items      | no limit; the import always offers a cancel            |

The fragment is never sent to the server: the browser decodes it and draws the
thumbnails locally. A shared item is passed through `extractFavoriteParams()`,
so a URL cannot set the receiver's UI settings or `lang`. The OGP preview works
only when the URL carries an artwork query; without it the page still opens the
set.

## What is not stored

- The UI settings and `lang`: they describe the page, not the drawing.
- The file format of the upload: the upload is always a PNG.
- The Cloudinary assets of removed works: removing a work does not delete the
  uploaded image.
- A JSONL file or a server-side list of the reader's favorites. The list is the
  browser's own. A `#fav=` fragment is a copy that the reader shares; the site
  does not store it and the fragment is not sent to the server.
