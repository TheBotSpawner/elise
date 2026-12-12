import { randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { getAuthContext } from "@/application/auth-context";
import {
  NOTE_IMAGE_MAX_BYTES,
  NOTE_IMAGE_TYPES,
  uploadNoteImage,
} from "@/infrastructure/supabase/storage";

/** Magic bytes: the declared type has to match what the file really is. */
function sniff(b: Uint8Array): string | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (
    String.fromCharCode(...b.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...b.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
  return null;
}

/**
 * An image pasted or attached in a note. Stored privately in the person's workspace folder; the
 * note's Markdown points at `/api/notes/images/<file>`, served only to that workspace.
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext();
  if (!auth) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File))
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  if (file.size > NOTE_IMAGE_MAX_BYTES)
    return NextResponse.json({ error: "TOO_LARGE" }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime || !NOTE_IMAGE_TYPES[mime])
    return NextResponse.json({ error: "UNSUPPORTED_TYPE" }, { status: 415 });
  const name = `${randomUUID()}.${NOTE_IMAGE_TYPES[mime]}`;
  await uploadNoteImage(auth.workspaceId, name, bytes, mime);
  return NextResponse.json({ url: `/api/notes/images/${name}` });
}
