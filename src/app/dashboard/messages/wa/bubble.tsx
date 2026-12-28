"use client";

import { Bot, ChevronDown, Download, FileText, ImageIcon, Mic, RotateCw, Video } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { friendlyWhatsappError } from "@/lib/whatsapp-errors";

import type { MediaKind, MessageDTO } from "../actions";
import { captionOf, clock, emojiOnlyCount, formatWhatsappText, plainText } from "./format";
import { BubbleTail, Ticks, WaMenu } from "./parts";
import { VoicePlayer } from "./voice-player";

export type UiMessage = MessageDTO & { pending?: boolean };

const AUTOMATIC_LABELS: Record<string, string> = {
  conferma_appuntamento: "Conferma appuntamento",
  promemoria_appuntamento: "Promemoria",
  recensione_a: "Richiesta recensione",
  link_pagamento: "Link di pagamento",
  speed_to_lead: "Risposta a una richiesta",
  proposta_orario: "Proposta di orario",
  richiesta_ricevuta: "Richiesta ricevuta",
};

function templateLabel(name: string | null) {
  if (!name) return "Messaggio automatico";
  return AUTOMATIC_LABELS[name] ?? name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export function mediaIcon(kind: MediaKind | null, className = "size-4") {
  if (kind === "audio") return <Mic className={className} />;
  if (kind === "image") return <ImageIcon className={className} />;
  if (kind === "video") return <Video className={className} />;
  if (kind === "file") return <FileText className={className} />;
  return null;
}

export function mediaLabel(kind: MediaKind | null) {
  return kind === "audio" ? "Messaggio vocale" : kind === "image" ? "Foto" : kind === "video" ? "Video" : kind === "file" ? "Documento" : "";
}

export function Bubble({
  message,
  first,
  contactName,
  contactSeed,
  query,
  focused,
  onOpenImage,
  onJumpTo,
  onRetry,
}: {
  message: UiMessage;
  /** Primo di un gruppo di messaggi dello stesso lato: ha la codina e più spazio sopra. */
  first: boolean;
  contactName: string;
  contactSeed: string;
  query?: string;
  focused?: boolean;
  onOpenImage: (url: string) => void;
  onJumpTo: (messageId: string) => void;
  onRetry: (message: UiMessage) => void;
}) {
  const [mediaFailed, setMediaFailed] = useState(false);
  const outbound = message.direction === "OUTBOUND";
  const color = outbound ? "var(--wa-out)" : "var(--wa-in)";
  const status = message.pending ? "PENDING" : message.status;
  const media = message.media && !mediaFailed ? message.media : null;
  const caption = message.media ? captionOf(message.body) : message.body;
  const bigEmoji = !message.media && !message.replyTo ? emojiOnlyCount(message.body) : 0;
  const imageOnly = media?.kind === "image" && !caption;
  // Rimandare serve solo se l'invio è saltato per un problema passeggero, non se sono passate le 24 ore.
  const canRetry =
    message.status === "FAILED" && !message.templateName && !message.media && !/131047|re-engagement|24/i.test(message.error ?? "");

  const meta = (
    <span className={cn("flex items-center gap-1 text-[11px] leading-none whitespace-nowrap", imageOnly ? "text-white" : "text-[var(--wa-muted)]")}>
      {clock(message.createdAt)}
      {outbound ? <Ticks status={status} className={imageOnly && status !== "READ" ? "text-white" : undefined} /> : null}
    </span>
  );

  const menuItems = [
    {
      label: "Copia",
      hidden: !caption,
      onClick: () => {
        void navigator.clipboard?.writeText(caption).then(() => toast.success("Messaggio copiato"));
      },
    },
    { label: "Apri il file", hidden: !media || media.kind === "audio", onClick: () => window.open(media!.url, "_blank", "noopener") },
    { label: "Scarica", hidden: !media, onClick: () => downloadMedia(media!.url, media!.kind) },
  ];

  if (bigEmoji) {
    return (
      <Row outbound={outbound} first={first} id={message.id} focused={focused}>
        <div className={cn("relative flex flex-col px-1", outbound ? "items-end" : "items-start")}>
          <span className={cn("leading-none", bigEmoji === 1 ? "text-[48px]" : bigEmoji === 2 ? "text-[40px]" : "text-[32px]")}>{message.body.trim()}</span>
          <span className="mt-1 rounded-full bg-white/80 px-1.5 py-0.5 shadow-sm">{meta}</span>
          <Reaction emoji={message.reaction} outbound={outbound} />
        </div>
      </Row>
    );
  }

  return (
    <Row outbound={outbound} first={first} id={message.id} focused={focused}>
      <div
        className={cn(
          "group relative max-w-[min(85%,560px)] rounded-[7.5px] text-[14.2px] leading-[19px] shadow-[0_1px_0.5px_rgba(11,20,26,.13)] md:max-w-[65%]",
          first && (outbound ? "rounded-tr-none" : "rounded-tl-none"),
          media ? "p-[3px]" : "px-[9px] pt-[6px] pb-[8px]",
          message.reaction && "mb-3",
          message.automatic && outbound && "ring-1 ring-[#b8e6b0]"
        )}
        style={{ background: color }}
      >
        {first ? <BubbleTail side={outbound ? "out" : "in"} color={outbound ? "#d9fdd3" : "#ffffff"} /> : null}

        {menuItems.some((i) => !i.hidden) ? (
          <div className="absolute top-0.5 right-0.5 z-10 opacity-0 transition-opacity group-hover:opacity-100 data-[popup-open]:opacity-100 max-md:hidden">
            <WaMenu
              items={menuItems}
              trigger={
                <button
                  type="button"
                  aria-label="Menu del messaggio"
                  className="flex size-6 items-center justify-center rounded-full text-[var(--wa-muted)]"
                  style={{ background: `radial-gradient(circle at 60% 40%, ${outbound ? "#d9fdd3" : "#fff"} 55%, transparent 75%)` }}
                >
                  <ChevronDown className="size-5" />
                </button>
              }
            />
          </div>
        ) : null}

        {message.automatic ? (
          <p className={cn("mb-0.5 flex items-center gap-1 text-[12px] font-medium text-[#1fa855]", media && "px-1.5 pt-1")}>
            <Bot className="size-3.5" />
            {templateLabel(message.templateName)}
          </p>
        ) : null}

        {message.replyTo ? (
          <button
            type="button"
            onClick={() => onJumpTo(message.replyTo!.id)}
            className={cn(
              "mb-1 flex w-full min-w-0 overflow-hidden rounded-[7.5px] text-left",
              outbound ? "bg-[#cfe9c6]" : "bg-[#f5f6f6]",
              media && "mt-0"
            )}
          >
            <span className={cn("w-1 shrink-0", message.replyTo.direction === "OUTBOUND" ? "bg-[#06cf9c]" : "bg-[#53bdeb]")} />
            <span className="min-w-0 px-2 py-1.5">
              <span className={cn("block text-[12.8px] font-medium", message.replyTo.direction === "OUTBOUND" ? "text-[#06cf9c]" : "text-[#53bdeb]")}>
                {message.replyTo.direction === "OUTBOUND" ? "Tu" : contactName}
              </span>
              <span className="line-clamp-2 flex items-center gap-1 text-[13px] text-[var(--wa-muted)]">
                {mediaIcon(message.replyTo.media, "size-3.5 shrink-0")}
                {plainText(captionOf(message.replyTo.body)) || mediaLabel(message.replyTo.media)}
              </span>
            </span>
          </button>
        ) : null}

        {media ? (
          <MediaContent
            media={media}
            outbound={outbound}
            contactName={contactName}
            contactSeed={contactSeed}
            onOpenImage={onOpenImage}
            onFailed={() => setMediaFailed(true)}
            overlayMeta={imageOnly ? meta : null}
          />
        ) : message.media && mediaFailed ? (
          <p className="flex items-center gap-1.5 px-1.5 pt-1 text-[13px] text-[var(--wa-muted)] italic">
            {mediaIcon(message.media.kind)} {mediaLabel(message.media.kind)} non più disponibile (WhatsApp tiene i file circa 30 giorni)
          </p>
        ) : null}

        {caption && !imageOnly ? (
          <div className={cn("relative break-words whitespace-pre-wrap", media && "px-[6px] pt-1 pb-[5px]")}>
            {formatWhatsappText(caption, query)}
            {/* Spazio per ora e spunte in fondo all'ultima riga, come su WhatsApp. */}
            <span className={cn("inline-block", outbound ? "w-[74px]" : "w-[52px]")} aria-hidden />
            <span className="absolute right-0 bottom-[-4px]">{meta}</span>
          </div>
        ) : !imageOnly ? (
          <div className="flex justify-end px-1.5 pt-1 pb-0.5">{meta}</div>
        ) : null}

        {message.status === "FAILED" ? (
          <div className={cn("mt-1.5 flex flex-wrap items-center gap-2 border-t border-red-200 pt-1.5 text-[12.5px] text-red-600", media && "mx-1.5 mb-1")}>
            <span className="flex-1" title={message.error ?? undefined}>
              {friendlyWhatsappError(message.error)}
            </span>
            {canRetry ? (
              <button type="button" onClick={() => onRetry(message)} className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-medium text-[var(--wa-teal)] shadow-sm">
                <RotateCw className="size-3.5" /> Riprova
              </button>
            ) : null}
          </div>
        ) : null}

        <Reaction emoji={message.reaction} outbound={outbound} />
      </div>
    </Row>
  );
}

function Row({ outbound, first, id, focused, children }: { outbound: boolean; first: boolean; id: string; focused?: boolean; children: React.ReactNode }) {
  return (
    <div
      data-message-id={id}
      className={cn(
        "flex px-[4%] transition-colors duration-700 md:px-[7%]",
        outbound ? "justify-end" : "justify-start",
        first ? "mt-3" : "mt-0.5",
        focused && "bg-[#0b141a]/10"
      )}
    >
      {children}
    </div>
  );
}

function Reaction({ emoji, outbound }: { emoji: string | null; outbound: boolean }) {
  if (!emoji) return null;
  return (
    <span
      className={cn(
        "absolute -bottom-4 flex h-6 min-w-6 items-center justify-center rounded-full border border-[var(--wa-border)] bg-white px-1 text-[14px] shadow-sm",
        outbound ? "right-2" : "left-2"
      )}
      title="Reazione della cliente"
    >
      {emoji}
    </span>
  );
}

function downloadMedia(url: string, kind: MediaKind) {
  const a = document.createElement("a");
  a.href = url;
  a.download = kind === "image" ? "foto.jpg" : kind === "audio" ? "vocale.ogg" : kind === "video" ? "video.mp4" : "documento";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function MediaContent({
  media,
  outbound,
  contactName,
  contactSeed,
  onOpenImage,
  onFailed,
  overlayMeta,
}: {
  media: NonNullable<MessageDTO["media"]>;
  outbound: boolean;
  contactName: string;
  contactSeed: string;
  onOpenImage: (url: string) => void;
  onFailed: () => void;
  overlayMeta: React.ReactNode;
}) {
  if (media.kind === "audio") {
    return (
      <div className="px-1.5 pt-1">
        <VoicePlayer url={media.url} outbound={outbound} avatarName={contactName} avatarSeed={contactSeed} onUnavailable={onFailed} />
      </div>
    );
  }
  if (media.kind === "image") {
    return (
      <button type="button" onClick={() => onOpenImage(media.url)} className="relative block overflow-hidden rounded-[6px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={media.url} alt="Foto" loading="lazy" onError={onFailed} className="block max-h-[330px] w-[min(330px,70vw)] bg-[#cfd8dc] object-cover" />
        {overlayMeta ? (
          <span className="absolute inset-x-0 bottom-0 flex justify-end bg-gradient-to-t from-black/45 to-transparent px-2 pt-6 pb-1.5">{overlayMeta}</span>
        ) : null}
      </button>
    );
  }
  if (media.kind === "video") {
    return <video controls preload="metadata" src={media.url} onError={onFailed} className="block max-h-[330px] w-[min(330px,70vw)] rounded-[6px] bg-black" />;
  }
  const isPdf = media.mime?.includes("pdf");
  return (
    <a
      href={media.url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("flex w-[min(300px,66vw)] items-center gap-3 rounded-[6px] px-3 py-3", outbound ? "bg-[#c8f0c0]" : "bg-[#f5f6f6]")}
    >
      <span className={cn("flex h-10 w-8 shrink-0 items-center justify-center rounded-[3px] text-[9px] font-bold text-white", isPdf ? "bg-[#e5584f]" : "bg-[#5d7bd5]")}>
        {isPdf ? "PDF" : "FILE"}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] text-[var(--wa-text)]">{isPdf ? "Documento PDF" : "Documento"}</span>
        <span className="block text-[12px] text-[var(--wa-muted)]">Tocca per aprire</span>
      </span>
      <Download className="size-5 shrink-0 text-[var(--wa-muted)]" />
    </a>
  );
}
