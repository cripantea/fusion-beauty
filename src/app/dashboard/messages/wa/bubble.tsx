"use client";

import { Bot, ChevronDown, Download, FileText, ImageIcon, Mic, Plus, Reply, RotateCw, SmilePlus, Video } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { friendlyWhatsappError } from "@/lib/whatsapp-errors";

import type { MediaKind, MessageDTO } from "../actions";
import { captionOf, clock, emojiOnlyCount, formatWhatsappText, plainText } from "./format";
import { EmojiPicker } from "./emoji-picker";
import { BubbleTail, Ticks, WaMenu } from "./parts";
import { VoicePlayer } from "./voice-player";

export type UiMessage = MessageDTO & {
  pending?: boolean;
  /** File in invio: avanzamento da 0 a 1. */
  progress?: number;
};

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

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
  onReply,
  onReact,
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
  onReply: (message: UiMessage) => void;
  onReact: (message: UiMessage, emoji: string) => void;
}) {
  const [mediaFailed, setMediaFailed] = useState(false);
  const [reactOpen, setReactOpen] = useState(false);
  const [swipe, setSwipe] = useState(0);
  const touch = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> | null; moved: boolean } | null>(null);
  const interactive = message.canQuote && !message.pending;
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
      {message.edited ? <span>Modificato</span> : null}
      {clock(message.createdAt)}
      {outbound ? <Ticks status={status} className={imageOnly && status !== "READ" ? "text-white" : undefined} /> : null}
    </span>
  );

  const menuItems = [
    { label: "Rispondi", hidden: !interactive, onClick: () => onReply(message) },
    { label: "Reagisci", hidden: !interactive, onClick: () => setReactOpen(true) },
    {
      label: "Copia",
      hidden: !caption,
      onClick: () => {
        void navigator.clipboard?.writeText(caption).then(() => toast.success("Messaggio copiato"));
      },
    },
    { label: "Apri il file", hidden: !media || media.kind === "audio", onClick: () => window.open(media!.url, "_blank", "noopener") },
    { label: "Scarica", hidden: !media || message.pending, onClick: () => downloadMedia(media!.url) },
  ];

  // Sul telefono: tieni premuto per reagire, scorri verso destra per rispondere (come WhatsApp).
  const touchHandlers = interactive
    ? {
        onTouchStart: (e: React.TouchEvent) => {
          const t = e.touches[0]!;
          touch.current = { x: t.clientX, y: t.clientY, moved: false, timer: setTimeout(() => !touch.current?.moved && setReactOpen(true), 450) };
        },
        onTouchMove: (e: React.TouchEvent) => {
          const start = touch.current;
          if (!start) return;
          const t = e.touches[0]!;
          const dx = t.clientX - start.x;
          const dy = Math.abs(t.clientY - start.y);
          if (Math.abs(dx) > 8 || dy > 8) {
            start.moved = true;
            if (start.timer) clearTimeout(start.timer);
          }
          if (dy < 30 && dx > 0) setSwipe(Math.min(dx, 90));
        },
        onTouchEnd: () => {
          if (touch.current?.timer) clearTimeout(touch.current.timer);
          if (swipe > 60) onReply(message);
          setSwipe(0);
          touch.current = null;
        },
      }
    : {};

  const reactionBar = reactOpen ? (
    <ReactionBar
      outbound={outbound}
      current={message.myReaction}
      onPick={(emoji) => {
        setReactOpen(false);
        onReact(message, emoji);
      }}
      onReply={() => {
        setReactOpen(false);
        onReply(message);
      }}
      onClose={() => setReactOpen(false)}
    />
  ) : null;

  const hoverReact = interactive ? (
    <button
      type="button"
      aria-label="Reagisci"
      onClick={() => setReactOpen(true)}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center self-center rounded-full bg-black/5 text-[#8696a0] opacity-0 transition-opacity group-hover/row:opacity-100 hover:bg-black/10 max-md:hidden",
        reactOpen && "opacity-100"
      )}
    >
      <SmilePlus className="size-4" />
    </button>
  ) : null;

  if (bigEmoji) {
    return (
      <Row outbound={outbound} first={first} id={message.id} focused={focused} swipe={swipe} side={hoverReact}>
        <div className={cn("relative flex flex-col px-1", outbound ? "items-end" : "items-start", hasReactions(message) && "mb-3")} {...touchHandlers}>
          {reactionBar}
          <span className={cn("leading-none", bigEmoji === 1 ? "text-[48px]" : bigEmoji === 2 ? "text-[40px]" : "text-[32px]")}>{message.body.trim()}</span>
          <span className="mt-1 rounded-full bg-white/80 px-1.5 py-0.5 shadow-sm">{meta}</span>
          <Reactions message={message} outbound={outbound} onRemoveMine={() => onReact(message, "")} />
        </div>
      </Row>
    );
  }

  return (
    <Row outbound={outbound} first={first} id={message.id} focused={focused} swipe={swipe} side={hoverReact}>
      <div
        {...touchHandlers}
        className={cn(
          "group relative max-w-[min(85%,560px)] rounded-[7.5px] text-[14.2px] leading-[19px] shadow-[0_1px_0.5px_rgba(11,20,26,.13)] md:max-w-[65%]",
          first && (outbound ? "rounded-tr-none" : "rounded-tl-none"),
          media ? "p-[3px]" : "px-[9px] pt-[6px] pb-[8px]",
          hasReactions(message) && "mb-3",
          message.automatic && outbound && "ring-1 ring-[#b8e6b0]"
        )}
        style={{ background: color }}
      >
        {first ? <BubbleTail side={outbound ? "out" : "in"} color={outbound ? "#d9fdd3" : "#ffffff"} /> : null}
        {reactionBar}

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
            progress={message.pending ? (message.progress ?? 0) : null}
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

        <Reactions message={message} outbound={outbound} onRemoveMine={() => onReact(message, "")} />
      </div>
    </Row>
  );
}

function hasReactions(message: UiMessage) {
  return Boolean(message.reaction || message.myReaction);
}

function Row({
  outbound,
  first,
  id,
  focused,
  swipe = 0,
  side,
  children,
}: {
  outbound: boolean;
  first: boolean;
  id: string;
  focused?: boolean;
  /** Spostamento verso destra mentre si scorre per rispondere. */
  swipe?: number;
  /** Pulsante accanto alla bolla (reagisci), visibile passando col mouse. */
  side?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      data-message-id={id}
      className={cn("group/row relative px-[4%] transition-colors duration-700 md:px-[7%]", first ? "mt-3" : "mt-0.5", focused && "bg-[#0b141a]/10")}
    >
      {swipe > 0 ? (
        <span
          className="absolute top-1/2 left-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/80 text-[#54656f] shadow-sm"
          style={{ opacity: Math.min(1, swipe / 60) }}
          aria-hidden
        >
          <Reply className="size-4" />
        </span>
      ) : null}
      <div
        className={cn("flex w-full items-center gap-2", outbound ? "flex-row-reverse" : "flex-row")}
        style={{ transform: swipe ? `translateX(${swipe}px)` : undefined, transition: swipe ? "none" : "transform .2s" }}
      >
        {children}
        {side}
      </div>
    </div>
  );
}

/** Reazioni sotto la bolla: della cliente e del centro (tocca la tua per toglierla). */
function Reactions({ message, outbound, onRemoveMine }: { message: UiMessage; outbound: boolean; onRemoveMine: () => void }) {
  if (!hasReactions(message)) return null;
  const same = message.reaction && message.reaction === message.myReaction;
  const emojis = same ? [message.reaction!] : [message.reaction, message.myReaction].filter((e): e is string => Boolean(e));
  const count = (message.reaction ? 1 : 0) + (message.myReaction ? 1 : 0);
  const title = [message.reaction ? `Cliente: ${message.reaction}` : null, message.myReaction ? `Tu: ${message.myReaction} (tocca per togliere)` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <button
      type="button"
      onClick={message.myReaction ? onRemoveMine : undefined}
      className={cn(
        "absolute -bottom-4 z-[1] flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-full border border-[var(--wa-border)] bg-white px-1.5 text-[14px] shadow-sm",
        outbound ? "right-2" : "left-2",
        !message.myReaction && "cursor-default"
      )}
      title={title}
    >
      {emojis.map((e) => (
        <span key={e}>{e}</span>
      ))}
      {count > 1 ? <span className="ml-0.5 text-[12px] text-[var(--wa-muted)]">{count}</span> : null}
    </button>
  );
}

function ReactionBar({
  outbound,
  current,
  onPick,
  onReply,
  onClose,
}: {
  outbound: boolean;
  current: string | null;
  onPick: (emoji: string) => void;
  onReply: () => void;
  onClose: () => void;
}) {
  const [more, setMore] = useState(false);
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} onTouchStart={(e) => e.stopPropagation()} aria-hidden />
      <div className={cn("absolute bottom-full z-50 mb-1.5 flex flex-col gap-1", outbound ? "right-0 items-end" : "left-0 items-start")}>
        {more ? (
          <div className="w-[min(340px,90vw)] overflow-hidden rounded-xl bg-white shadow-[0_2px_10px_rgba(11,20,26,.25)]">
            <EmojiPicker onPick={onPick} />
          </div>
        ) : null}
        <div className="flex items-center gap-0.5 rounded-full bg-white px-1.5 py-1 shadow-[0_2px_10px_rgba(11,20,26,.25)]">
          {QUICK_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => onPick(emoji)}
              className={cn("flex size-9 items-center justify-center rounded-full text-[22px] transition-transform hover:scale-125", current === emoji && "bg-[#e9edef]")}
              aria-label={`Reagisci con ${emoji}`}
            >
              {emoji}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setMore((v) => !v)}
            aria-label="Altre emoji"
            className="flex size-9 items-center justify-center rounded-full bg-[#f0f2f5] text-[#54656f] hover:bg-[#e9edef]"
          >
            <Plus className="size-5" />
          </button>
          <span className="mx-0.5 h-6 w-px bg-[var(--wa-border)] md:hidden" />
          <button type="button" onClick={onReply} aria-label="Rispondi" className="flex size-9 items-center justify-center rounded-full text-[#54656f] hover:bg-[#f0f2f5] md:hidden">
            <Reply className="size-5" />
          </button>
        </div>
      </div>
    </>
  );
}

function downloadMedia(url: string) {
  const a = document.createElement("a");
  a.href = url.startsWith("blob:") ? url : `${url}?download`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function MediaContent({
  media,
  progress,
  outbound,
  contactName,
  contactSeed,
  onOpenImage,
  onFailed,
  overlayMeta,
}: {
  media: NonNullable<MessageDTO["media"]>;
  /** In invio (0..1), altrimenti null. */
  progress: number | null;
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
        {progress !== null ? <UploadRing progress={progress} /> : null}
        {overlayMeta ? (
          <span className="absolute inset-x-0 bottom-0 flex justify-end bg-gradient-to-t from-black/45 to-transparent px-2 pt-6 pb-1.5">{overlayMeta}</span>
        ) : null}
      </button>
    );
  }
  if (media.kind === "video") {
    return (
      <div className="relative">
        <video controls={progress === null} preload="metadata" src={media.url} onError={onFailed} className="block max-h-[330px] w-[min(330px,70vw)] rounded-[6px] bg-black" />
        {progress !== null ? <UploadRing progress={progress} /> : null}
      </div>
    );
  }
  const ext = (media.name?.split(".").pop() ?? (media.mime?.includes("pdf") ? "pdf" : "")).toUpperCase().slice(0, 4);
  const isPdf = ext === "PDF";
  return (
    <a
      href={progress === null ? media.url : undefined}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("flex w-[min(300px,66vw)] items-center gap-3 rounded-[6px] px-3 py-3", outbound ? "bg-[#c8f0c0]" : "bg-[#f5f6f6]")}
    >
      <span className={cn("flex h-10 w-8 shrink-0 items-center justify-center rounded-[3px] text-[9px] font-bold text-white", isPdf ? "bg-[#e5584f]" : "bg-[#5d7bd5]")}>
        {ext || "FILE"}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] text-[var(--wa-text)]">{media.name ?? (isPdf ? "Documento PDF" : "Documento")}</span>
        <span className="block text-[12px] text-[var(--wa-muted)]">
          {progress !== null ? `Invio… ${Math.round(progress * 100)}%` : "Tocca per aprire"}
        </span>
      </span>
      <Download className="size-5 shrink-0 text-[var(--wa-muted)]" />
    </a>
  );
}

/** Cerchio di avanzamento sopra una foto o un video in invio. */
function UploadRing({ progress }: { progress: number }) {
  const r = 20;
  const c = 2 * Math.PI * r;
  return (
    <span className="absolute inset-0 flex items-center justify-center bg-black/25">
      <svg width="52" height="52" viewBox="0 0 52 52" className="rounded-full bg-black/40" aria-label="Invio in corso">
        <circle cx="26" cy="26" r={r} fill="none" stroke="rgba(255,255,255,.3)" strokeWidth="3" />
        <circle
          cx="26"
          cy="26"
          r={r}
          fill="none"
          stroke="#fff"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0.04, progress))}
          transform="rotate(-90 26 26)"
          className="transition-[stroke-dashoffset] duration-200"
        />
      </svg>
    </span>
  );
}
