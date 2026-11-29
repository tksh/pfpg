import { CLOUDINARY_CONFIG } from "shared-image/constants";
import { getLastRenderedPngImage } from "svg-to-png";

// Year/month of upload, used for Cloudinary tags (e.g. "2026", "2026-10")
function getYearAndMonth(): { yyyy: number; yyyyMm: string } {
  const dt = new Date();
  const yyyy = dt.getFullYear();
  const mm = ("00" + (dt.getMonth() + 1)).slice(-2);
  return { yyyy, yyyyMm: `${yyyy}-${mm}` };
}

/**
 * Upload the image of a saved work to Cloudinary.
 *
 * The asset is named after the work's id, so the id of a saved work and the
 * name of its uploaded image always agree. The image is always a PNG: the
 * shared image is served from a `-png` asset, so a WebP preview would leave
 * it missing.
 *
 * The uploaded pixels are the ones the renderer produced: no resizing,
 * centering or background compositing is applied here, so the uploaded
 * pixels and the previewed pixels are identical and independent of the UI
 * theme.
 *
 * Whether the work is uploaded at all is the caller's decision: the same work
 * is saved once, so the same image is uploaded once.
 *
 * @param {string} canonicalId - The id of the saved work
 * @returns {Promise<string>} Final image URL
 */
export async function uploadFavoriteImage(
  canonicalId: string,
): Promise<string> {
  const publicId = `${canonicalId}-png`;

  try {
    const image = await getLastRenderedPngImage();
    if (image === null) {
      throw new Error("uploadFavoriteImage: no rendered image to upload");
    }
    const imageBlob = new Blob([image.bytes.slice()], { type: image.mimeType });
    return await uploadToCloudinary(imageBlob, publicId);
  } catch (error) {
    console.error("Error uploading the favorite image:", error);
    throw error;
  }
}

/**
 * Uploads an asset to Cloudinary
 * @param {Blob} blob - Asset blob to upload
 * @param {string} publicId - Asset name to store the asset under
 * @returns {Promise<string>} Uploaded asset URL
 */
async function uploadToCloudinary(
  blob: Blob,
  publicId: string,
): Promise<string> {
  const uploadUrl =
    `${CLOUDINARY_CONFIG.baseUploadUrl}/${CLOUDINARY_CONFIG.cloudName}/image/upload`;
  const { yyyy, yyyyMm } = getYearAndMonth();
  const tags = ["pfpg", "favorites", yyyy, yyyyMm].join(",");

  const signResponse = await fetch(CLOUDINARY_CONFIG.signEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ publicId, tags }),
  });
  const signed: unknown = await signResponse.json();
  if (
    !signResponse.ok || typeof signed !== "object" || signed === null ||
    !("timestamp" in signed) || typeof signed.timestamp !== "number" ||
    !("signature" in signed) || typeof signed.signature !== "string"
  ) {
    throw new Error("uploadToCloudinary: failed to obtain upload signature");
  }

  const formData = new FormData();
  formData.append("file", blob, "file");
  formData.append("api_key", CLOUDINARY_CONFIG.apiKey);
  formData.append("timestamp", String(signed.timestamp));
  formData.append("signature", signed.signature);
  formData.append("upload_preset", CLOUDINARY_CONFIG.uploadPreset);
  formData.append("public_id", publicId);
  // FormData stringifies arrays with commas; join explicitly for the same value
  formData.append("tags", tags);

  const response: Response = await fetch(uploadUrl, {
    method: "POST",
    body: formData,
  });

  const data: unknown = await response.json();
  if (!response.ok) {
    let message = "uploadToCloudinary: upload failed";
    if (typeof data === "object" && data !== null && "error" in data) {
      const err: unknown = data.error;
      if (
        typeof err === "object" && err !== null && "message" in err &&
        typeof err.message === "string"
      ) {
        message = err.message;
      }
    }
    throw new Error(message);
  }
  if (
    typeof data !== "object" || data === null || !("secure_url" in data) ||
    typeof data.secure_url !== "string"
  ) {
    throw new Error("uploadToCloudinary: missing secure_url");
  }

  return data.secure_url.replace(/\/v[0-9]+\//g, "/");
}
