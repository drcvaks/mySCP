import { fromByteArray } from "base64-js";
import { supabase } from "../lib/supabase";
import { uploadContentImportImages } from "./officialAssetUploads";
import type { ImportBlock } from "./ImportDocument";

export interface PreparedOfficialImage { base64: string; contentType: string; storagePath: string; width: number; height: number }
export async function prepareOfficialImage(file: File): Promise<PreparedOfficialImage> {
  if (!/\.(png|jpe?g|webp)$/i.test(file.name) || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a PNG, JPEG or WebP picture.");
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error("Choose a picture smaller than 10 MB.");
  const uri = URL.createObjectURL(file), image = new Image();
  try {
    image.src = uri; await image.decode();
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40000000) throw new Error("Choose a picture with at most 40 million pixels.");
    const contentType = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
    let scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight));
    for (let attempt = 0; attempt < 8; attempt++) {
      const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d"); if (!context) throw new Error("This browser cannot prepare pictures.");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Unable to prepare picture.")), contentType, 0.9));
      if (blob.size <= 1572864) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(value => value.toString(16).padStart(2, "0")).join("");
        return { base64: fromByteArray(bytes), contentType, storagePath: `sha256/${hash}.${contentType === "image/png" ? "png" : "jpg"}`, width: canvas.width, height: canvas.height };
      }
      scale *= 0.75;
    }
    throw new Error("This picture is too large. Choose a smaller image.");
  } catch (error) { throw error instanceof Error ? error : new Error("The picture could not be decoded."); }
  finally { URL.revokeObjectURL(uri); }
}
export async function uploadOfficialEditorImage(image: PreparedOfficialImage): Promise<{ block: ImportBlock; uri: string }> {
  for (const action of ["prepare", "finish"] as const) {
    const { error } = await supabase.rpc("official_material_image", { action, payload: action === "prepare" ? { ...image } : { storagePath: image.storagePath } });
    if (error) throw new Error(error.code === "PGRST202" ? "Apply 202612140002_official_editor_images.sql before uploading pictures." : error.message);
    if (action === "prepare") await uploadContentImportImages({ assets: [image] });
  }
  return { block: { kind: "image", paragraph: 0, imageId: crypto.randomUUID(), storagePath: image.storagePath,
    width: image.width, height: image.height, displayWidth: Math.min(816, Math.max(80, image.width)), alignment: "center", alt: "Official material picture" },
    uri: `data:${image.contentType};base64,${image.base64}` };
}
