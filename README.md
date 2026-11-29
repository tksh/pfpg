# pfpg

![logo of pfpg](src/favicon.ico)

Profile picture generator for
[Straightlines](https://github.com/tksh/Straightlines) artwork.

<https://pfpg.netlify.app> · <https://pfpg.pages.dev>

## Pages

- `index.html` — the main app: loads artwork data from URL parameters,
  customizes it through settings tabs, and exports PNG/SVG.
- `data-manipulator.html` — an authoring tool (deliberately not linked from
  `index.html`): encodes artwork JSON files (basic data, lines data) into URL
  parameters via [@tksh/stln-codec](https://jsr.io/@tksh/stln-codec), and
  decodes URL parameters back to SVG for verification. Available on either
  deployment above at the `/data-manipulator.html` path.

## Favorites

The square panel next to the output holds two views, chosen in the `UI` tab: the
SVG source and the favorites list. The favorites list is the default.

Saving a work stores its URL parameters in the browser's IndexedDB
(`pfpg-favorites`), not on a server: the list belongs to the browser that made
it. Each entry keeps the parameters that describe the work, so the thumbnail is
drawn in the browser and a saved work opens again in the same tab.

- `Add to favorites` saves the work on screen and uploads its image to
  Cloudinary as a PNG named `<id>-png`, tagged `pfpg,favorites`. The upload is
  what lets the OGP service show the work's image; it happens once per work, and
  a failed upload leaves the work saved.
- `Remove from favorites` takes the work out of the list. Open a work from the
  list to reach the button. The uploaded image is not deleted.
- The reset modal has a fourth group, `Favorites`, that clears the whole list.
  It clears the database rather than the query string, and the page reloads only
  after the database is cleared.

The work's id is the canonical key of its drawing (`getSharedImageKeyHash()`),
so two URLs that draw the same picture are the same work. `docs/favorites.md`
describes the whole mechanism.

## Development

```sh
# Clone
git clone git@github.com:tksh/pfpg.git
cd pfpg/

# Install dependencies
deno install

# Build with `deno bundle`
deno task build  # Build index.html and data-manipulator.html
```

## OGP server

`server/ogp-probe.ts` runs as a separate Deno Deploy service. It reads the
vendored rasterizer binary from `src/assets/svg2ui8a/` and initializes
`svg2ui8a` from those bytes before `Deno.serve()` starts listening. No jsr.io
Wasm request is made at runtime, and a missing local file stops startup rather
than failing the first render.

The browser still loads the same binary from this origin through `wasmUrl`;
`deno task build` copies `src/assets/svg2ui8a/` to `dist/svg2ui8a/`. Run
`deno task vendor:svg2ui8a` to refresh the file and its provenance after a
package version bump. The provenance and the expected size and SHA-256 are
recorded in `src/assets/svg2ui8a/README.md`.

The deployed OGP service is <https://pfpg-ogp.tksh.deno.net>:

The Pages middleware computes the deterministic `<key>-png` URL through
`GET /ogp/image-meta`, then checks the asset with `HEAD` for every request,
without inspecting the User-Agent. It includes `og:image` only when the asset
already exists; a miss or check failure omits the tag. A page request never
renders or uploads an image, so a new custom image appears in OGP after the
browser has uploaded it.

`GET /ogp/image-meta?<artwork params>` returns the Cloudinary key and image URL
without rendering or uploading. It always returns the `-png` variant: PNG is the
OGP-compatible default (WebP is not widely supported by crawlers), a deliberate
special case; the library built from this pipeline (`@tksh/libpfpg`, when
published) honors `imageFormat`.

`POST /ogp/render` uses `src/js/libpfpg/render.ts`, rasterizes at
`heightPixelSize` (256 by default), and uploads the PNG. It requires
`x-ogp-shared-secret` matching `OGP_SHARED_SECRET`. It preserves the raw params
sidecar and tags both uploads `pfpg,favorites` plus the existing date tags. The
removed `auto` query parameter returns 400. Invalid rendering params also return
400. The server uses the same canonical key and full SVG pipeline as the
browser. A manual server re-render can still overwrite a browser-uploaded image
under the same `publicId`.

`GET /ogp` has been removed; it was diagnostic only and was not part of the
production image path. `OGP_METHOD_A` and the crawler User-Agent allowlist have
been removed. Cloudflare Pages and Netlify no longer need `OGP_METHOD_A` or
`OGP_SHARED_SECRET`; keep `OGP_SHARED_SECRET` on Deno Deploy to protect the
manual render endpoint. Existing assets tagged `pfpg,ogp-auto` are historical;
they are no longer created and may be removed with their raw sidecars from the
Cloudinary console if desired.

## Deploy on Netlify

`git push` to run `scripts/build.sh` on Netlify, which forces installation of
the latest Deno.

## Deploy on Cloudflare Pages

The repository is also connected to Cloudflare Pages, which serves the same
`./dist` output at `https://pfpg.pages.dev`. The project name and output
directory come from `wrangler.toml`; the remaining build settings live in the
Cloudflare dashboard.

## Dependencies

| Library                                                                         | License                  | Purpose                                               |
| ------------------------------------------------------------------------------- | ------------------------ | ----------------------------------------------------- |
| [@tksh/stln-codec](https://jsr.io/@tksh/stln-codec)                             | MPL-2.0                  | Straightlines URL codec + SVG generator               |
| [@tksh/group-colors-param-codec](https://jsr.io/@tksh/group-colors-param-codec) | MPL-2.0                  | Shortens/expands `groupColors` URL params             |
| [@tksh/svg2ui8a](https://jsr.io/@tksh/svg2ui8a)                                 | MIT                      | Renders SVG into raw RGBA pixels                      |
| [@jsquash/webp](https://www.npmjs.com/package/@jsquash/webp)                    | Apache-2.0, BSD-3-Clause | Encodes the pixels as lossless WebP (libwebp codec)   |
| [@jsquash/oxipng](https://www.npmjs.com/package/@jsquash/oxipng)                | Apache-2.0, MIT          | Optimizes the pixels into a PNG (oxipng codec)        |
| [@jsquash/jxl](https://www.npmjs.com/package/@jsquash/jxl)                      | Apache-2.0, BSD-3-Clause | Encodes the pixels as lossless JPEG XL (libjxl codec) |
| [@jsquash/avif](https://www.npmjs.com/package/@jsquash/avif)                    | Apache-2.0, BSD-2-Clause | Encodes the pixels as lossless AVIF (libavif codec)   |
| [@jsquash/qoi](https://www.npmjs.com/package/@jsquash/qoi)                      | Apache-2.0, MIT          | Encodes the pixels as QOI (QOI codec)                 |
| [colorjs.io](https://www.npmjs.com/package/colorjs.io)                          | MIT                      | sRGB/OKLCH conversion and CSS gamut mapping           |
| [Alwan](https://www.npmjs.com/package/alwan)                                    | MIT                      | Color picker UI                                       |
| [@tksh/url-compressor](https://jsr.io/@tksh/url-compressor)                     | MIT                      | URL-safe string compression (via stln-codec)          |
| [@std/collections](https://jsr.io/@std/collections)                             | MIT                      | Deno standard library array/object utilities          |
| [murmurhash](https://jsr.io/@timepp/murmurhash)                                 | MIT                      | MurmurHash3 typescript implementation                 |

## Vendored license texts

`src/licenses/` holds the third-party license texts that ship with the site,
copied verbatim. The build copies them to `dist/licenses/`, where `index.html`
lists them, so visitors of the deployed site can read them.

| File                                         | From                                             |
| -------------------------------------------- | ------------------------------------------------ |
| `svg2ui8a-MIT.txt`                           | `@tksh/svg2ui8a` `LICENSE`                       |
| `resvg-LICENSE-MIT.txt`                      | `linebender/resvg` `v0.47.0` `LICENSE-MIT`       |
| `roxmltree-LICENSE-MIT.txt`                  | `RazrFalcon/roxmltree` `v0.21.1` `LICENSE-MIT`   |
| `tiny-skia-LICENSE-BSD-3-Clause.txt`         | `linebender/tiny-skia` `v0.12.0` `LICENSE`       |
| `svgtypes-LICENSE-MIT.txt`                   | `linebender/svgtypes` `v0.16.1` `LICENSE-MIT`    |
| `jsquash-webp-Apache-2.0.txt`                | `@jsquash/webp@1.5.0` `LICENSE`                  |
| `jsquash-webp-codec-libwebp-BSD-3-Clause.md` | `@jsquash/webp@1.5.0` `codec/LICENSE.codec.md`   |
| `jsquash-oxipng-Apache-2.0.txt`              | `@jsquash/oxipng@2.3.0` `LICENSE`                |
| `jsquash-oxipng-codec-oxipng-MIT.md`         | `@jsquash/oxipng@2.3.0` `codec/LICENSE.codec.md` |
| `jsquash-jxl-Apache-2.0.txt`                 | `@jsquash/jxl@1.3.0` `LICENSE`                   |
| `jsquash-jxl-codec-libjxl-BSD-3-Clause.md`   | `libjxl` `LICENSE` (at the pinned commit)        |
| `jsquash-avif-Apache-2.0.txt`                | `@jsquash/avif@2.1.1` `LICENSE`                  |
| `jsquash-avif-codec-libavif-BSD-2-Clause.md` | `libavif` `LICENSE.md` (v1.0.1)                  |
| `jsquash-avif-codec-libaom-BSD-2-Clause.md`  | `libaom` `LICENSE` (v3.7.0)                      |
| `jsquash-qoi-Apache-2.0.txt`                 | `@jsquash/qoi@1.1.0` `LICENSE`                   |
| `jsquash-qoi-codec-qoi-MIT.md`               | `@jsquash/qoi@1.1.0` `codec/LICENSE.codec.md`    |
| `colorjs-MIT.txt`                            | `colorjs.io@0.7.1` `LICENSE`                     |

The `@jsquash/*` package texts, the QOI codec's text and the WebAssembly
binaries are refreshed by `deno task vendor:jsquash`. The three codec texts the
task cannot fetch are copied by hand: `@jsquash/jxl` and `@jsquash/avif` ship no
`codec/LICENSE.codec.md`, so the licenses of the code compiled into their Wasm
are checked in directly, and `src/assets/jsquash/README.md` records which
upstream they come from. The five rasterizer-side texts are copied by hand:
`resvg` and its dependencies are Rust crates that ship inside `svg2ui8a`'s Wasm,
so they are not in the package cache that task reads from. `resvg` and `usvg`
carry an identical MIT notice, so one file covers both and the licenses page
says so. `resvg`, `usvg`, `svgtypes` and `roxmltree` are dual-licensed upstream;
this distribution applies the MIT option to each.

## License

[Mozilla Public License Version 2.0](https://www.mozilla.org/en-US/MPL/2.0/)

© 2023–present, SAITO Takashi (tksh)
