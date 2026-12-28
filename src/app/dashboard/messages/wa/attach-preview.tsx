"use client";

import { FileText, Plus, SendHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { formatBytes, type PreparedFile } from "./media-prep";
import { IconButton } from "./parts";

/**
 * Anteprima prima dell'invio, come su WhatsApp: foto o video grandi, didascalia,
 * miniature degli altri file scelti e "+" per aggiungerne.
 */
export function AttachPreview({
  files,
  recipient,
  onAdd,
  onRemove,
  onCancel,
  onSend,
}: {
  files: PreparedFile[];
  recipient: string;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
  onCancel: () => void;
  onSend: (captions: Record<string, string>) => void;
}) {
  const [activeId, setActiveId] = useState(files[0]?.id ?? "");
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const addRef = useRef<HTMLInputElement>(null);
  const captionRef = useRef<HTMLInputElement>(null);
  const active = files.find((f) => f.id === activeId) ?? files[0];
  const sendable = files.filter((f) => !f.error);

  useEffect(() => {
    captionRef.current?.focus();
  }, [activeId]);

  if (!active) return null;

  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-[#e9edef]">
      <div className="flex h-14 shrink-0 items-center gap-2 px-3">
        <IconButton label="Annulla" onClick={onCancel} className="text-[#54656f]">
          <X className="size-6" />
        </IconButton>
        <p className="min-w-0 flex-1 truncate text-center text-[14px] text-[var(--wa-muted)]">
          {active.kind === "document" || active.asDocument ? active.file.name : `A ${recipient}`}
        </p>
        <span className="w-10" />
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-2">
        {active.error ? (
          <FileCard file={active} />
        ) : active.kind === "image" && active.previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={active.previewUrl} alt="" className="max-h-full max-w-full rounded-sm object-contain shadow-md" />
        ) : active.previewUrl && active.file.type.startsWith("video/") ? (
          <div className="flex max-h-full max-w-full flex-col items-center gap-2">
            <video src={active.previewUrl} controls className="max-h-[60vh] max-w-full rounded-sm bg-black shadow-md" />
            {active.asDocument ? (
              <p className="text-center text-[12.5px] text-[var(--wa-muted)]">Questo formato WhatsApp lo consegna come file da scaricare, non come video.</p>
            ) : null}
          </div>
        ) : (
          <FileCard file={active} />
        )}
      </div>

      <div className="shrink-0 px-4 pb-3">
        {active.kind !== "audio" && !active.error ? (
          <div className="mx-auto mb-3 flex max-w-2xl items-center rounded-lg bg-white px-4 py-2.5 shadow-sm">
            <input
              ref={captionRef}
              value={captions[active.id] ?? ""}
              maxLength={1024}
              onChange={(e) => setCaptions((c) => ({ ...c, [active.id]: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing && sendable.length) {
                  e.preventDefault();
                  onSend(captions);
                }
                if (e.key === "Escape") onCancel();
              }}
              placeholder="Aggiungi una didascalia"
              aria-label="Didascalia"
              className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--wa-text)] outline-none placeholder:text-[var(--wa-muted)]"
            />
          </div>
        ) : null}

        <div className="flex items-center gap-3 border-t border-[#d1d7db] pt-3">
          <div className="wa-scroll flex min-w-0 flex-1 justify-center gap-2 overflow-x-auto pb-1">
            {files.map((f) => (
              <div key={f.id} className="group relative shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveId(f.id)}
                  className={cn(
                    "flex size-[52px] items-center justify-center overflow-hidden rounded-md border-[3px] bg-white",
                    f.id === active.id ? "border-[var(--wa-accent)]" : "border-transparent",
                    f.error && "opacity-50"
                  )}
                  aria-label={f.file.name}
                >
                  {f.kind === "image" && f.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={f.previewUrl} alt="" className="size-full object-cover" />
                  ) : (
                    <FileText className="size-6 text-[var(--wa-muted)]" />
                  )}
                </button>
                {files.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => onRemove(f.id)}
                    aria-label="Togli"
                    className="absolute -top-1.5 -right-1.5 hidden size-5 items-center justify-center rounded-full bg-[#54656f] text-white group-hover:flex"
                  >
                    <X className="size-3" />
                  </button>
                ) : null}
              </div>
            ))}
            <button
              type="button"
              onClick={() => addRef.current?.click()}
              aria-label="Aggiungi file"
              className="flex size-[52px] shrink-0 items-center justify-center rounded-md border border-[#d1d7db] text-[#54656f] hover:bg-white"
            >
              <Plus className="size-6" />
            </button>
            <input
              ref={addRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                onAdd(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => onSend(captions)}
            disabled={!sendable.length}
            aria-label="Invia"
            className="relative flex size-[60px] shrink-0 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white shadow-md hover:brightness-95 disabled:opacity-40"
          >
            <SendHorizontal className="size-6" />
            {sendable.length > 1 ? (
              <span className="absolute -top-1 -right-1 flex size-6 items-center justify-center rounded-full bg-white text-[12px] font-semibold text-[var(--wa-accent)] shadow">
                {sendable.length}
              </span>
            ) : null}
          </button>
        </div>
      </div>
    </div>
  );
}

function FileCard({ file }: { file: PreparedFile }) {
  const ext = file.file.name.split(".").pop()?.toUpperCase().slice(0, 4) || "FILE";
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-lg bg-white px-6 py-10 text-center shadow-sm">
      <span className={cn("flex h-16 w-12 items-center justify-center rounded text-[12px] font-bold text-white", ext === "PDF" ? "bg-[#e5584f]" : "bg-[#5d7bd5]")}>{ext}</span>
      <p className="max-w-full truncate text-[15px] text-[var(--wa-text)]">{file.file.name}</p>
      <p className={cn("text-[13px]", file.error ? "font-medium text-red-600" : "text-[var(--wa-muted)]")}>
        {file.error ? `${file.error}: non si può mandare` : formatBytes(file.file.size)}
      </p>
    </div>
  );
}
