import { toByteArray } from "base64-js";
import { supabase } from "../lib/supabase";

export async function contentImportImageBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not verify an existing image."));
    reader.onload = () => {
      if (typeof reader.result !== "string" || !reader.result.includes(",")) return reject(new Error("Invalid image data."));
      resolve(toByteArray(reader.result.slice(reader.result.indexOf(",") + 1)));
    };
    reader.readAsDataURL(blob);
  });
}
export async function uploadContentImportImages(pkg: { assets: { storagePath: string; base64: string; contentType: string }[] }) {
  const bucket = supabase.storage.from("official-learning-materials");
  for (const asset of pkg.assets) {
    const bytes = new Uint8Array(toByteArray(asset.base64));
    const existing = await bucket.download(asset.storagePath);
    if (!existing.error && existing.data) {
      const found = await contentImportImageBytes(existing.data);
      if (found.length !== bytes.length || !found.every((value, index) => value === bytes[index])) throw new Error("An existing image has a different checksum. Nothing was overwritten.");
    } else {
      const result = await bucket.upload(asset.storagePath, bytes.buffer, { contentType: asset.contentType, upsert: false, cacheControl: "3600" });
      if (result.error) throw new Error("Image upload did not complete. Retry safely: " + result.error.message);
    }
  }
}
