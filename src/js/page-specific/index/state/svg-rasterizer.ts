import { initSvg2rgba, svg2rgba } from "svg2ui8a";
import { type EncodedImage, encodeRasterImage } from "state/image-encoder";

export { ensureRasterizer, rasterizeSvgToPng };

// Where the build copies the vendored rasterizer Wasm to. The package loads
// its binary from a URL, and `deno bundle` inlines the JavaScript but emits
// no Wasm asset, so the binary is served from our own origin; see
// src/assets/svg2ui8a/README.md.
const RASTERIZER_WASM_PATH = "./svg2ui8a/svg2rgba_bg.wasm";

// The rasterizer's Wasm module, once it has been loaded. The package takes
// the binary's location only before the module is loaded, so the
// initialization happens once, on the first render.
let rasterizerReady: Promise<void> | null = null;

function ensureRasterizer(wasmUrl?: string): Promise<void> {
  rasterizerReady ??= initSvg2rgba({
    wasmUrl: wasmUrl ??
      new URL(RASTERIZER_WASM_PATH, globalThis.location.href).href,
  });
  return rasterizerReady;
}

/**
 * Rasterize an SVG at the given height and encode it as PNG.
 *
 * The width follows the SVG's aspect ratio. This keeps no global pixels: it
 * is for callers that draw their own copy, such as the favorites thumbnails,
 * and must not disturb the main render's last raster.
 */
async function rasterizeSvgToPng(
  svg: string,
  height: number,
): Promise<EncodedImage> {
  await ensureRasterizer();
  const { pixels, width, height: rasterHeight } = await svg2rgba(svg, {
    height,
  });
  return await encodeRasterImage(pixels, width, rasterHeight, {
    format: "png",
  });
}
