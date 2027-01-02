"use client";

import { Camera, Images, Paperclip, Plus } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { OverflowMenu } from "@/components/ui/sheet-menu";
import { ATTACHMENT_TYPES } from "@/core/attachments/model";
import { useAddFiles } from "@/features/chat/attachments-ui";
import { messagePhoto, namedCapture } from "@/features/chat/photos";
import { errorText } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";

import { createSpaceAction, listSpacesAction } from "./actions";
import { UPLOAD_ACCEPT } from "./constants";
import { uploadFiles } from "./upload";

const NEW = "__new";

/** What the picker offers: everything a message takes (Knowledge takes the documents). */
const PICK_ACCEPT = [
  ...new Set(Object.values(ATTACHMENT_TYPES).flatMap((x) => x.ext.map((e) => `.${e}`))),
].join(",");
const toKnowledgeOk = (f: File) =>
  UPLOAD_ACCEPT.split(",").some((e) => f.name.toLowerCase().endsWith(e));

const TOUCH = "(pointer: coarse)";
const subscribeTouch = (fn: () => void) => {
  const q = window.matchMedia?.(TOUCH);
  q?.addEventListener("change", fn);
  return () => q?.removeEventListener("change", fn);
};
/** Only phones and tablets have a camera worth offering (elsewhere it opens a file picker). */
const useTouch = () =>
  useSyncExternalStore(
    subscribeTouch,
    () => window.matchMedia?.(TOUCH).matches ?? false,
    () => false,
  );

/**
 * The composer's "+" (ADR-150): take a photo (the system's camera), choose photos or attach a
 * file. Photos join this message directly, like a pasted image. A file is never kept silently:
 * the user chooses — attach it to this message (the same draft as dropping a file, ADR-031) or
 * add it to a Knowledge Space.
 */
export function AttachToKnowledge() {
  const { t } = useI18n();
  const addToDraft = useAddFiles();
  const touch = useTouch();
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [spaces, setSpaces] = useState<{ id: string; path: string }[] | null>(null);
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  async function addPhotos(list: File[]) {
    addToDraft(await Promise.all(list.map(messagePhoto)));
  }

  async function choose(list: File[]) {
    setFiles(list);
    setSpaces(null);
    setNewName("");
    const r = await listSpacesAction();
    const found = r.ok ? r.value : [];
    setSpaces(found);
    setTarget(found[0]?.id ?? NEW);
  }

  async function add() {
    setBusy(true);
    let spaceId = target;
    if (target === NEW) {
      const created = await createSpaceAction({ name: newName, parentId: null });
      if (!created.ok) {
        setBusy(false);
        toast.error(t.errors.codes[created.error.code]);
        return;
      }
      spaceId = created.value;
    }
    const r = await uploadFiles(spaceId, files);
    setBusy(false);
    if (!r.ok) {
      toast.error(errorText(t, r.error));
      return;
    }
    toast.success(t.knowledge.uploaded(r.value));
    setFiles([]);
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        accept={PICK_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          if (list.length) void choose(list);
        }}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          if (list.length) void addPhotos(list.map((f) => namedCapture(f)));
        }}
      />
      <input
        ref={photos}
        type="file"
        multiple
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          if (list.length) void addPhotos(list);
        }}
      />
      <OverflowMenu
        label={t.knowledge.attach.menu}
        side="top"
        trigger={<Plus className="size-5" aria-hidden />}
        className="shrink-0 md:size-11"
        items={[
          ...(touch
            ? [
                {
                  label: t.knowledge.attach.camera,
                  icon: Camera,
                  onClick: () => camera.current?.click(),
                },
              ]
            : []),
          {
            label: t.knowledge.attach.photos,
            icon: Images,
            onClick: () => photos.current?.click(),
          },
          {
            label: t.knowledge.attach.button,
            icon: Paperclip,
            onClick: () => input.current?.click(),
          },
        ]}
      />
      {/* Portaled: the composer is itself a <form>, and forms can't nest. */}
      {files.length > 0 &&
        createPortal(
          <Dialog
            open
            onClose={() => setFiles([])}
            busy={busy}
            title={t.knowledge.attach.title}
            description={files.map((f) => f.name).join(", ")}
          >
            <button
              type="button"
              data-autofocus=""
              onClick={() => {
                addToDraft(files);
                setFiles([]);
              }}
              className="flex flex-col gap-0.5 rounded-2xl bg-surface-2 px-4 py-3 text-left hover:bg-active focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="text-[15px] font-medium">{t.knowledge.attach.onlyHere}</span>
              <span className="text-[13px] text-muted">{t.knowledge.attach.onlyHereBody}</span>
            </button>
            {files.every(toKnowledgeOk) && (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  // React events bubble through portals; keep this from sending the chat message.
                  e.stopPropagation();
                  void add();
                }}
              >
                <div className="flex flex-col gap-0.5">
                  <p className="text-[15px] font-medium">{t.knowledge.attach.toKnowledge}</p>
                  <p className="text-[13px] text-muted">{t.knowledge.attach.toKnowledgeBody}</p>
                </div>
                {spaces === null ? (
                  <p className="text-[13px] text-faint">{t.common.loading}</p>
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="attach-space">{t.knowledge.attach.chooseSpace}</Label>
                      <Select
                        id="attach-space"
                        value={target}
                        onChange={(e) => setTarget(e.target.value)}
                      >
                        {spaces.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.path}
                          </option>
                        ))}
                        <option value={NEW}>{t.knowledge.attach.newSpace}</option>
                      </Select>
                    </div>
                    {target === NEW && (
                      <Input
                        aria-label={t.knowledge.spaceName}
                        placeholder={t.knowledge.spacePlaceholder}
                        value={newName}
                        maxLength={120}
                        required
                        onChange={(e) => setNewName(e.target.value)}
                      />
                    )}
                  </>
                )}
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setFiles([])} disabled={busy}>
                    {t.knowledge.cancel}
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy || spaces === null || (target === NEW && !newName.trim())}
                  >
                    {busy ? t.knowledge.uploading : t.knowledge.attach.add}
                  </Button>
                </div>
              </form>
            )}
          </Dialog>,
          document.body,
        )}
    </>
  );
}
