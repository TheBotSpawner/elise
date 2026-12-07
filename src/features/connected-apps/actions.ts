"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAuthContext } from "@/application/auth-context";
import { revokeGrant } from "@/application/oauth-server";
import { AppError, toPublicError, type PublicError } from "@/core/errors";

export type RevokeResult = { ok: true } | { ok: false; error: PublicError };

/** Settings → Connected apps (ADR-142): ends that app's access at once (only the person's own). */
export async function revokeConnectedApp(grantId: string): Promise<RevokeResult> {
  try {
    const auth = await requireAuthContext();
    const id = z.uuid().parse(grantId);
    if (!(await revokeGrant(id, "user", auth.userId)))
      throw new AppError("NOT_FOUND", "That app is no longer connected");
    revalidatePath("/settings/apps");
    return { ok: true };
  } catch (error) {
    return { ok: false, error: toPublicError(error) };
  }
}
