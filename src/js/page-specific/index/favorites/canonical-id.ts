import { getSharedImageKeyHash } from "shared-image/shared-image-key";

export { computeCanonicalId };

/**
 * The id of a work: the canonical image key of the drawing it renders.
 *
 * Two URLs that draw the same picture get the same id, whatever encoding the
 * codec happened to produce for them. The key names the Cloudinary asset as
 * well, so the id of a saved work and the name of its uploaded image always
 * agree.
 *
 * The params are validated on the way: a work whose params cannot be decoded
 * or that breaks a rendering constraint is rejected here rather than stored.
 */
async function computeCanonicalId(params: string): Promise<string> {
  return await getSharedImageKeyHash(new URLSearchParams(params));
}
