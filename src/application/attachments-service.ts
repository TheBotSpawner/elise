import "server-only";

import {
  ATTACHMENT_LIMITS,
  ATTACHMENT_TYPES,
  attachmentType,
  checkAttachment,
  imageMatchesType,
  summarizeSpreadsheet,
  type SentAttachment,
  type SpreadsheetSummary,
} from "@/core/attachments/model";
import { imageDetail, imageSize, isImage, type ImageDetail } from "@/core/attachments/vision";
import { AppError } from "@/core/errors";
import type { ThreadRef } from "@/core/interaction";
import { extractionText } from "@/core/knowledge/extraction";
import { documentText } from "@/core/knowledge/model";
import { parseSpreadsheet, spreadsheetKind } from "@/infrastructure/finance/spreadsheet";
import { contentMatchesType, decodeText, parseDocument } from "@/infrastructure/knowledge/parsers";
import { logger } from "@/infrastructure/observability/logger";
import {
  chatAttachmentPath,
  createChatUploadUrl,
  downloadChatAttachment,
  removeChatAttachments,
} from "@/infrastructure/supabase/storage";

import type { AuthContext } from "./auth-context";
import { extractDocument } from "./extraction-service";

/**
 * Chat attachments (ADR-031). A file dropped or picked in the composer is staged for the
 * user's unsent draft (browser → private Storage through a one-time signed URL), verified by
 * its bytes, and becomes part of exactly the turn it is sent with. Never Knowledge: nothing
 * is indexed or kept outside that conversation. Unsent staged files expire.
 */

export interface StagedUpload {
  id: string;
  path: string;
  token: string;
  contentType: string;
}

/** What a turn receives from its attachments (the model input), plus what the turn keeps. */
export interface TurnAttachments {
  sent: SentAttachment[];
  documents: {
    id: string;
    name: string;
    text: string;
    truncated: boolean;
    /** Scanned pages not read yet (OCR limit or not configured). */
    unreadPages?: number[];
    /** CSV / .xlsx (ADR-075): the structured summary instead of raw text. */
    spreadsheet?: SpreadsheetSummary;
  }[];
  images: { id: string; name: string; dataUrl: string; detail: ImageDetail }[];
}

export async function stageAttachments(
  auth: AuthContext,
  files: { name: string; size: number }[],
): Promise<StagedUpload[]> {
  if (files.length < 1 || files.length > ATTACHMENT_LIMITS.perMessage)
    throw new AppError("VALIDATION_ERROR", "Too many files for one message");
  await expireStaged(auth).catch((error) =>
    logger.warn("attachments.cleanup_failed", { cause: error }),
  );
  const staged: StagedUpload[] = [];
  for (const file of files) {
    const problem = checkAttachment(file);
    if (problem)
      throw new AppError(
        "VALIDATION_ERROR",
        problem === "unsupported" ? "That file type can't be used yet" : "That file is too large",
        { details: { problem, name: file.name.slice(0, 120) } },
      );
    const id = crypto.randomUUID();
    const contentType = attachmentType(file.name)!;
    const path = chatAttachmentPath(auth.workspaceId, id, file.name);
    const { error } = await auth.db.from("chat_attachments").insert({
      id,
      workspace_id: auth.workspaceId,
      user_id: auth.userId,
      name: file.name.slice(0, 255),
      mime_type: contentType,
      size_bytes: file.size,
      storage_path: path,
    });
    if (error)
      throw new AppError("INTERNAL_ERROR", "Could not prepare the upload", { cause: error });
    const { token } = await createChatUploadUrl(auth.workspaceId, path);
    staged.push({ id, path, token, contentType });
  }
  return staged;
}

async function own(auth: AuthContext, ids: string[]) {
  const { data } = await auth.db
    .from("chat_attachments")
    .select("*")
    .eq("workspace_id", auth.workspaceId)
    .eq("user_id", auth.userId)
    .in("id", ids);
  return data ?? [];
}

/** After the browser uploaded: the server checks the real bytes before the file can be sent. */
export async function completeAttachment(auth: AuthContext, id: string): Promise<{ id: string }> {
  const [row] = await own(auth, [id]);
  if (!row || row.status === "sent") throw new AppError("NOT_FOUND", "Attachment not found");
  if (row.status === "ready") return { id };
  const data = await downloadChatAttachment(auth.workspaceId, row.storage_path);
  const kind = ATTACHMENT_TYPES[row.mime_type]?.kind;
  const max = kind === "image" ? ATTACHMENT_LIMITS.maxImageBytes : ATTACHMENT_LIMITS.maxBytes;
  const problem = !data
    ? "missing"
    : data.byteLength === 0 || data.byteLength > max
      ? "size"
      : (kind === "image" ? imageMatchesType : contentMatchesType)(row.mime_type, data)
        ? null
        : "content";
  if (problem) {
    await discard(auth, [row]);
    throw new AppError(
      "VALIDATION_ERROR",
      problem === "missing"
        ? "The upload did not finish"
        : problem === "size"
          ? "That file is too large"
          : "This file's content doesn't match its type",
      { details: { problem }, recovery: "retry" },
    );
  }
  const { error } = await auth.db
    .from("chat_attachments")
    .update({ status: "ready", size_bytes: data!.byteLength })
    .eq("id", id)
    .eq("user_id", auth.userId);
  if (error)
    throw new AppError("INTERNAL_ERROR", "Could not save the attachment", { cause: error });
  return { id };
}

/** Removed from the draft: the staged file goes too. A sent attachment stays with its turn. */
export async function removeAttachment(auth: AuthContext, id: string) {
  const rows = (await own(auth, [id])).filter((r) => r.status !== "sent");
  await discard(auth, rows);
}

async function discard(auth: AuthContext, rows: { id: string; storage_path: string }[]) {
  if (!rows.length) return;
  await removeChatAttachments(
    auth.workspaceId,
    rows.map((r) => r.storage_path),
  );
  await auth.db
    .from("chat_attachments")
    .delete()
    .eq("user_id", auth.userId)
    .neq("status", "sent")
    .in(
      "id",
      rows.map((r) => r.id),
    );
}

/** Staged files nobody sent (a closed tab, a reload) don't accumulate. */
async function expireStaged(auth: AuthContext) {
  const { data } = await auth.db
    .from("chat_attachments")
    .select("id, storage_path")
    .eq("workspace_id", auth.workspaceId)
    .eq("user_id", auth.userId)
    .neq("status", "sent")
    .lt("created_at", new Date(Date.now() - ATTACHMENT_LIMITS.stagedTtlMs).toISOString())
    .limit(50);
  await discard(auth, data ?? []);
}

/**
 * The attachments of the turn being sent: exactly these ids, all the author's own and verified,
 * or the turn is refused before anything is written (never sent without a file the UI showed).
 */
export async function loadTurnAttachments(
  auth: AuthContext,
  ids: string[],
  /** The turn's text: decides how closely images are read (ADR-060). */
  message = "",
): Promise<TurnAttachments | null> {
  if (!ids.length) return null;
  const unique = [...new Set(ids)];
  if (unique.length > ATTACHMENT_LIMITS.perMessage)
    throw new AppError("VALIDATION_ERROR", "Too many files for one message");
  const rows = await own(auth, unique);
  if (rows.length !== unique.length || rows.some((r) => r.status !== "ready"))
    throw new AppError("VALIDATION_ERROR", "An attachment isn't ready", { recovery: "retry" });
  const ordered = unique.map((id) => rows.find((r) => r.id === id)!);
  const result: TurnAttachments = { sent: [], documents: [], images: [] };
  for (const row of ordered) {
    const data = await downloadChatAttachment(auth.workspaceId, row.storage_path);
    if (!data)
      throw new AppError("VALIDATION_ERROR", "An attachment is missing", { recovery: "retry" });
    if (ATTACHMENT_TYPES[row.mime_type]?.kind === "image") {
      const size = imageSize(row.mime_type, data);
      result.sent.push({
        id: row.id,
        name: row.name,
        mimeType: row.mime_type,
        size: row.size_bytes,
        ...(size ?? {}),
      });
      result.images.push({
        id: row.id,
        name: row.name,
        dataUrl: `data:${row.mime_type};base64,${Buffer.from(data).toString("base64")}`,
        detail: imageDetail({ name: row.name, message, ...(size ?? {}) }),
      });
      continue;
    }
    result.sent.push({ id: row.id, name: row.name, mimeType: row.mime_type, size: row.size_bytes });
    if (ATTACHMENT_TYPES[row.mime_type]?.kind === "spreadsheet") {
      result.documents.push(await spreadsheetOf(row, data));
      continue;
    }
    const { text, unread } = await documentTextOf(auth, row, data);
    result.documents.push({
      id: row.id,
      name: row.name,
      text: text.slice(0, ATTACHMENT_LIMITS.maxTextChars),
      truncated: text.length > ATTACHMENT_LIMITS.maxTextChars,
      ...(unread.length ? { unreadPages: unread } : {}),
    });
  }
  return result;
}

/**
 * A spreadsheet attachment (ADR-075): parsed from the stored bytes into a bounded summary —
 * sheets, headers, counts, first rows. Never "truncated": the model sees a summary by design,
 * and tools (finance.importFile) read the whole original. A file that doesn't parse says so.
 */
async function spreadsheetOf(
  row: { id: string; name: string; mime_type: string },
  data: Uint8Array,
): Promise<TurnAttachments["documents"][number]> {
  const kind = spreadsheetKind(row.name, row.mime_type)!;
  try {
    const sheets = await parseSpreadsheet(data, kind);
    const spreadsheet = summarizeSpreadsheet(sheets);
    logger.info("chat.attachment.spreadsheet", {
      attachment_id: row.id,
      mime: row.mime_type,
      stored_bytes: data.byteLength,
      parser: kind,
      sheets: spreadsheet.sheets.length,
      rows: spreadsheet.sheets.reduce((n, s) => n + s.rows, 0),
    });
    return { id: row.id, name: row.name, text: "", truncated: false, spreadsheet };
  } catch (error) {
    logger.warn("chat.attachment.spreadsheet_unreadable", {
      attachment_id: row.id,
      parser: kind,
      code: error instanceof AppError ? error.code : "UNKNOWN",
    });
    return { id: row.id, name: row.name, text: "", truncated: false };
  }
}

/**
 * A document attachment's text. Plain text is read as is (a short note is a fine attachment).
 * A PDF goes through the shared extraction (ADR-035): native text, OCR for scanned pages — and
 * pages not read yet are named, so ELISE never answers about them as if she had read them.
 */
async function documentTextOf(
  auth: AuthContext,
  row: { name: string; mime_type: string },
  data: Uint8Array,
): Promise<{ text: string; unread: number[] }> {
  let text = "";
  let unread: number[] = [];
  // Same extractors as Knowledge (ADR-036); only a short plain note skips them.
  if (["text/plain", "text/markdown"].includes(row.mime_type)) text = decodeText(data).trim();
  else if (row.mime_type === "application/pdf") {
    const x = await extractDocument(
      auth.workspaceId,
      { data, mimeType: row.mime_type },
      { purpose: "chat" },
    ).catch(() => null);
    text = x ? extractionText(x) : "";
    unread = x?.unreadPages ?? [];
  } else
    text = await parseDocument({ title: row.name, mimeType: row.mime_type, data })
      .then(documentText)
      .catch(() => "");
  return { text, unread };
}

/**
 * One of the author's own document attachments, read for keeping elsewhere (a Method's template,
 * ADR-040). A file staged from the Methods editor is marked sent so it never expires.
 */
export async function attachmentText(
  auth: AuthContext,
  id: string,
): Promise<{ id: string; name: string; mimeType: string; text: string }> {
  const [row] = await own(auth, [id]);
  if (!row || row.status === "uploading")
    throw new AppError("NOT_FOUND", "Attachment not found", { recovery: "review" });
  if (ATTACHMENT_TYPES[row.mime_type]?.kind === "image")
    throw new AppError("VALIDATION_ERROR", "Images can't be kept as a Method's material yet", {
      recovery: "review",
    });
  const data = await downloadChatAttachment(auth.workspaceId, row.storage_path);
  if (!data) throw new AppError("NOT_FOUND", "The file is no longer available");
  const { text } = await documentTextOf(auth, row, data);
  if (!text.trim())
    throw new AppError("VALIDATION_ERROR", "No text could be read from that file", {
      recovery: "review",
    });
  if (row.status === "ready")
    await auth.db
      .from("chat_attachments")
      .update({ status: "sent", sent_at: new Date().toISOString() })
      .eq("id", id)
      .eq("user_id", auth.userId);
  return { id, name: row.name, mimeType: row.mime_type, text };
}

/** The attachments now belong to this turn's conversation or voice session. */
export async function markSent(auth: AuthContext, ids: string[], thread: ThreadRef) {
  if (!ids.length) return;
  const { error } = await auth.db
    .from("chat_attachments")
    .update({
      status: "sent",
      sent_at: new Date().toISOString(),
      conversation_id: thread.kind === "conversation" ? thread.id : null,
      session_id: thread.kind === "session" ? thread.id : null,
    })
    .eq("user_id", auth.userId)
    .eq("status", "ready")
    .in("id", ids);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not attach the files", { cause: error });
}

/**
 * Earlier images of THIS conversation or voice session that a turn refers to (ADR-060): the
 * author's own, already sent with that thread, read fresh from private storage as data URLs
 * (never a signed URL to the model or the logs). Ids that can't be read come back as unavailable.
 */
export async function loadThreadImages(
  auth: AuthContext,
  thread: ThreadRef,
  ids: string[],
  message: string,
  /** Known to be read for its words (a plan's whiteboard), whatever this message says. */
  detail?: ImageDetail,
): Promise<{
  images: Map<string, { url: string; detail: ImageDetail }>;
  unavailable: string[];
}> {
  const images = new Map<string, { url: string; detail: ImageDetail }>();
  const unavailable: string[] = [];
  if (!ids.length) return { images, unavailable };
  const rows = (await own(auth, [...new Set(ids)])).filter(
    (r) =>
      r.status === "sent" &&
      isImage({ mimeType: r.mime_type }) &&
      (thread.kind === "conversation" ? r.conversation_id : r.session_id) === thread.id,
  );
  await Promise.all(
    rows.map(async (row) => {
      const data = await downloadChatAttachment(auth.workspaceId, row.storage_path).catch(
        () => null,
      );
      if (!data) {
        unavailable.push(row.id);
        logger.warn("chat.vision.failed", { category: "ATTACHMENT_ACCESS_FAILED" });
        return;
      }
      const size = imageSize(row.mime_type, data);
      images.set(row.id, {
        url: `data:${row.mime_type};base64,${Buffer.from(data).toString("base64")}`,
        detail: detail ?? imageDetail({ name: row.name, message, ...(size ?? {}) }),
      });
    }),
  );
  // Referenced but not this thread's (or gone): ATTACHMENT_NOT_FOUND, named as unavailable.
  for (const id of ids)
    if (!images.has(id) && !unavailable.includes(id)) {
      logger.warn("chat.vision.failed", { category: "ATTACHMENT_NOT_FOUND" });
      unavailable.push(id);
    }
  return { images, unavailable };
}

/**
 * A sent image's bytes for its author's transcript (thumbnail, larger preview, after reloads).
 * Owner-only through RLS + workspace + user; images only; never a signed URL to the page.
 */
export async function attachmentImage(
  auth: AuthContext,
  id: string,
): Promise<{ data: Uint8Array; mimeType: string } | null> {
  const [row] = await own(auth, [id]);
  if (!row || row.status !== "sent" || !isImage({ mimeType: row.mime_type })) return null;
  const data = await downloadChatAttachment(auth.workspaceId, row.storage_path);
  return data ? { data, mimeType: row.mime_type } : null;
}
