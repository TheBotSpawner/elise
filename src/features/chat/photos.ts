import { ATTACHMENT_LIMITS, attachmentType } from "@/core/attachments/model";

/** Long side of a converted photo: small print stays readable, and every phone can draw it. */
const MAX_SIDE = 4096;

/**
 * A phone photo ready for a message (ADR-150). It goes as it is when a message takes it;
 * over the image limit, or in another format (HEIC), it is re-encoded as JPEG here. If the
 * browser can't convert it, the original goes on and the draft says why it was not taken.
 */
export async function messagePhoto(file: File): Promise<File> {
  if (attachmentType(file.name) && file.size <= ATTACHMENT_LIMITS.maxImageBytes) return file;
  const jpeg = await toJpeg(file).catch(() => null);
  if (!jpeg) return file;
  return new File([jpeg], `${file.name.replace(/\.[^.]*$/, "")}.jpg`, {
    type: "image/jpeg",
    lastModified: file.lastModified,
  });
}

/** Phones call every new photo the same ("image.jpg"): each gets a distinct, dated name. */
export function namedCapture(file: File, now = new Date()): File {
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const ext = file.name.includes(".") ? file.name.split(".").pop()! : "jpg";
  return new File([file], `foto-${stamp}.${ext}`, {
    type: file.type,
    lastModified: now.getTime(),
  });
}

async function toJpeg(file: File): Promise<Blob | null> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
}
