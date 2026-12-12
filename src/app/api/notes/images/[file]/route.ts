import { NextResponse, type NextRequest } from "next/server";

import { getAuthContext } from "@/application/auth-context";
import { downloadNoteImage, NOTE_IMAGE_TYPES } from "@/infrastructure/supabase/storage";

/** A note's image, only from the caller's own workspace folder. Never a signed storage URL. */
export async function GET(_request: NextRequest, ctx: RouteContext<"/api/notes/images/[file]">) {
  const { file } = await ctx.params;
  const auth = await getAuthContext();
  if (!auth) return new NextResponse(null, { status: 401 });
  const data = await downloadNoteImage(auth.workspaceId, file).catch(() => null);
  if (!data) return new NextResponse(null, { status: 404 });
  const ext = file.split(".").pop();
  const mime =
    Object.keys(NOTE_IMAGE_TYPES).find((m) => NOTE_IMAGE_TYPES[m] === ext) ??
    "application/octet-stream";
  return new NextResponse(Buffer.from(data), {
    headers: {
      "content-type": mime,
      "cache-control": "private, max-age=86400, immutable",
      "x-content-type-options": "nosniff",
      "content-disposition": "inline",
    },
  });
}
