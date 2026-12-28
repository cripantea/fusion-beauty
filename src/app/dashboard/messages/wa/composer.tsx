"use client";

import { Clock3, FileText, Mic, Plus, SendHorizontal, Smile, Trash2, X, Zap } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";

import type { MediaKind, QuickReplyDTO } from "../actions";
import { mediaIcon, mediaLabel } from "./bubble";
import { EmojiPicker } from "./emoji-picker";
import { captionOf, clock, plainText } from "./format";
import { IconButton, WaMenu } from "./parts";
import { canRecordVoice, startVoiceRecording, type VoiceRecording } from "./voice-recorder";

const DRAFT_PREFIX = "fb-wa-draft:";
const MAX_VOICE_SECONDS = 15 * 60;
/** "Sta scrivendo…" dura 25 secondi su WhatsApp: si rinnova al massimo ogni 20. */
const TYPING_EVERY_MS = 20_000;

function readDraft(key: string) {
  try {
    return sessionStorage.getItem(DRAFT_PREFIX + key) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(DRAFT_PREFIX + key, value);
    else sessionStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    // Senza archivio del browser la bozza resta solo finché la chat è aperta.
  }
}

export function fillQuickReply(body: string, firstName: string) {
  return body.replace(/\{\{\s*nome\s*\}\}/gi, firstName || "").replace(/ {2,}/g, " ");
}

export type ReplyTarget = { id: string; author: string; outbound: boolean; body: string; media: MediaKind | null };

function seconds(total: number) {
  const s = Math.floor(total);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function Composer({
  chatKey,
  firstName,
  windowOpen,
  windowEndsAt,
  windowEndsSoon,
  loading,
  quickReplies,
  replyTo,
  onCancelReply,
  onSend,
  onAttach,
  onVoice,
  onTyping,
  onOpenTemplates,
  onManageQuickReplies,
  onBookingLink,
}: {
  chatKey: string;
  firstName: string;
  windowOpen: boolean;
  windowEndsAt: string | null;
  /** Mancano meno di 3 ore alla chiusura delle 24 ore. */
  windowEndsSoon: boolean;
  loading: boolean;
  quickReplies: QuickReplyDTO[];
  replyTo: ReplyTarget | null;
  onCancelReply: () => void;
  onSend: (text: string) => void;
  onAttach: (files: File[], asDocument: boolean) => void;
  onVoice: (blob: Blob, seconds: number) => void;
  onTyping: () => void;
  onOpenTemplates: () => void;
  onManageQuickReplies: () => void;
  onBookingLink: () => Promise<string>;
}) {
  const [draft, setDraft] = useState(() => readDraft(chatKey));
  const [lastKey, setLastKey] = useState(chatKey);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [pick, setPick] = useState(0);
  const [recording, setRecording] = useState<{ startedAt: number } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<VoiceRecording | null>(null);
  const typingAtRef = useRef(0);

  // Cambio chat: ognuna ha la sua bozza (come su WhatsApp).
  if (chatKey !== lastKey) {
    setLastKey(chatKey);
    setDraft(readDraft(chatKey));
    setEmojiOpen(false);
  }

  useEffect(() => {
    writeDraft(chatKey, draft);
  }, [chatKey, draft]);

  useEffect(() => {
    if (windowOpen && window.matchMedia("(pointer: fine)").matches) textRef.current?.focus();
  }, [chatKey, windowOpen]);

  // Citando un messaggio si torna a scrivere.
  useEffect(() => {
    if (replyTo) textRef.current?.focus();
  }, [replyTo]);

  // Altezza automatica fino a 6 righe.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 6 * 21 + 18)}px`;
  }, [draft]);

  // Cambiando chat la registrazione in corso si butta.
  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, [chatKey]);

  // Timer e barre del vocale in registrazione.
  useEffect(() => {
    if (!recording) return;
    let frame = 0;
    let last = 0;
    const loop = (now: number) => {
      const secs = (Date.now() - recording.startedAt) / 1000;
      setElapsed(secs);
      if (now - last > 90) {
        last = now;
        const level = recorderRef.current?.level() ?? 0;
        setLevels((l) => [...l.slice(-47), level]);
      }
      if (secs >= MAX_VOICE_SECONDS) void finishVoice();
      else frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording]);

  const slash = /^\/([^\s]*)$/.exec(draft);
  const matches = useMemo(() => {
    if (!slash) return [];
    const q = slash[1]!.toLowerCase();
    return quickReplies.filter((r) => r.shortcut.includes(q) || r.body.toLowerCase().includes(q)).slice(0, 8);
  }, [slash, quickReplies]);
  const showQuick = Boolean(slash);

  function insert(text: string) {
    const el = textRef.current;
    if (!el) {
      setDraft((d) => d + text);
      return;
    }
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + text + draft.slice(end);
    setDraft(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + text.length, start + text.length);
    });
  }

  function chooseQuick(reply: QuickReplyDTO) {
    setDraft(fillQuickReply(reply.body, firstName));
    setPick(0);
    requestAnimationFrame(() => textRef.current?.focus());
  }

  function submit() {
    const text = draft.trim();
    if (!text || loading) return;
    onSend(text);
    setDraft("");
    setEmojiOpen(false);
  }

  function typed(value: string) {
    setDraft(value);
    setPick(0);
    if (value.trim() && !value.startsWith("/") && Date.now() - typingAtRef.current > TYPING_EVERY_MS) {
      typingAtRef.current = Date.now();
      onTyping();
    }
  }

  async function startVoice() {
    if (!canRecordVoice()) {
      toast.error("Questo browser non può registrare: usa Chrome, Safari o Firefox aggiornati.");
      return;
    }
    try {
      recorderRef.current = await startVoiceRecording();
      setLevels([]);
      setElapsed(0);
      setEmojiOpen(false);
      setRecording({ startedAt: Date.now() });
      typingAtRef.current = 0;
    } catch (err) {
      recorderRef.current = null;
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      toast.error(
        denied
          ? "Il microfono è bloccato: consentilo dal lucchetto accanto all'indirizzo del sito e riprova."
          : err instanceof DOMException && err.name === "NotFoundError"
            ? "Nessun microfono trovato su questo dispositivo."
            : "Non riesco ad avviare il microfono."
      );
    }
  }

  async function finishVoice() {
    const rec = recorderRef.current;
    recorderRef.current = null;
    setRecording(null);
    if (!rec) return;
    const result = await rec.finish();
    if (!result) {
      toast("Vocale troppo corto.");
      return;
    }
    onVoice(result.blob, result.seconds);
  }

  function cancelVoice() {
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setRecording(null);
  }

  function pickFiles(list: FileList | null, asDocument: boolean) {
    const files = Array.from(list ?? []);
    if (files.length) onAttach(files, asDocument);
  }

  if (!windowOpen) {
    return (
      <div className="border-t border-[var(--wa-border)] bg-[var(--wa-panel)] px-4 py-3">
        <div className="mx-auto flex max-w-3xl flex-col items-center gap-3 rounded-lg bg-[#fff8e1] px-4 py-3 text-center sm:flex-row sm:text-left">
          <Clock3 className="hidden size-6 shrink-0 text-[#b7791f] sm:block" />
          <p className="flex-1 text-[13.5px] text-[#54656f]">
            Sono passate più di 24 ore dall&apos;ultimo messaggio di {firstName || "questa persona"}: WhatsApp permette di riscriverle solo con un{" "}
            <strong>messaggio pronto</strong>. Appena risponde potrai scriverle quello che vuoi, mandare foto e vocali.
          </p>
          <button
            type="button"
            onClick={onOpenTemplates}
            className="flex shrink-0 items-center gap-2 rounded-full bg-[var(--wa-accent)] px-5 py-2.5 text-[14px] font-medium text-white shadow-sm hover:brightness-95"
          >
            <FileText className="size-4" /> Scegli un messaggio pronto
          </button>
        </div>
      </div>
    );
  }

  const hasText = Boolean(draft.trim());

  return (
    <div className="relative z-10 shrink-0">
      <input
        ref={mediaInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        onChange={(e) => {
          pickFiles(e.target.files, false);
          e.target.value = "";
        }}
      />
      <input
        ref={docInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          pickFiles(e.target.files, true);
          e.target.value = "";
        }}
      />

      {showQuick ? (
        <div className="absolute inset-x-3 bottom-full mb-2 overflow-hidden rounded-lg bg-white shadow-[0_2px_10px_rgba(11,20,26,.2)]">
          <div className="flex items-center justify-between border-b border-[var(--wa-border)] px-4 py-2 text-[13px] text-[var(--wa-muted)]">
            <span className="flex items-center gap-1.5">
              <Zap className="size-4 text-[var(--wa-accent)]" /> Risposte rapide
            </span>
            <button type="button" className="font-medium text-[var(--wa-accent)]" onClick={onManageQuickReplies}>
              Gestisci
            </button>
          </div>
          {matches.length === 0 ? (
            <p className="px-4 py-3 text-[13.5px] text-[var(--wa-muted)]">
              {quickReplies.length === 0 ? "Non hai ancora risposte rapide: creane una con «Gestisci»." : "Nessuna risposta con questo nome."}
            </p>
          ) : (
            <ul className="wa-scroll max-h-72 overflow-y-auto">
              {matches.map((reply, i) => (
                <li key={reply.id}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => chooseQuick(reply)}
                    className={cn("block w-full px-4 py-2 text-left", i === Math.min(pick, matches.length - 1) ? "bg-[var(--wa-hover)]" : "hover:bg-[var(--wa-hover)]")}
                  >
                    <span className="text-[14px] font-medium text-[var(--wa-text)]">/{reply.shortcut}</span>
                    <span className="line-clamp-1 text-[13px] text-[var(--wa-muted)]">{fillQuickReply(reply.body, firstName)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {windowEndsSoon && windowEndsAt ? (
        <p className="bg-[#fff8e1] px-4 py-1 text-center text-[12px] text-[#8a6d1f]">
          Puoi scrivere liberamente fino alle {clock(windowEndsAt)}: dopo servirà un messaggio pronto.
        </p>
      ) : null}

      {emojiOpen ? <EmojiPicker onPick={insert} /> : null}

      {replyTo ? (
        <div className="flex items-center gap-2 bg-[var(--wa-panel)] px-3 pt-2 sm:px-5">
          <div className="flex min-w-0 flex-1 overflow-hidden rounded-[7.5px] bg-[#e9edef]/70">
            <span className={cn("w-1 shrink-0", replyTo.outbound ? "bg-[#06cf9c]" : "bg-[#53bdeb]")} />
            <span className="min-w-0 px-3 py-2">
              <span className={cn("block text-[13px] font-medium", replyTo.outbound ? "text-[#06cf9c]" : "text-[#53bdeb]")}>{replyTo.author}</span>
              <span className="line-clamp-1 flex items-center gap-1 text-[13px] text-[var(--wa-muted)]">
                {mediaIcon(replyTo.media, "size-3.5 shrink-0")}
                {plainText(captionOf(replyTo.body)) || mediaLabel(replyTo.media)}
              </span>
            </span>
          </div>
          <IconButton label="Non citare" onClick={onCancelReply} className="size-9 text-[#54656f]">
            <X className="size-5" />
          </IconButton>
        </div>
      ) : null}

      {recording ? (
        <div className="flex items-center gap-2 bg-[var(--wa-panel)] px-2 py-[7px] sm:px-4">
          <IconButton label="Elimina vocale" onClick={cancelVoice} className="text-[#54656f]">
            <Trash2 className="size-[22px]" />
          </IconButton>
          <div className="mx-1 flex h-[42px] min-w-0 flex-1 items-center gap-3 rounded-full bg-white px-4">
            <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-red-500" />
            <span className="w-11 shrink-0 text-[15px] text-[var(--wa-text)] tabular-nums">{seconds(elapsed)}</span>
            <span className="flex h-7 min-w-0 flex-1 items-center justify-end gap-[2px] overflow-hidden" aria-hidden>
              {levels.map((level, i) => (
                <span key={i} className="w-[3px] shrink-0 rounded-full bg-[#8696a0]" style={{ height: `${Math.max(3, Math.round(level * 26))}px` }} />
              ))}
            </span>
          </div>
          <IconButton
            label="Manda il vocale"
            onClick={() => void finishVoice()}
            className="bg-[var(--wa-accent)] text-white hover:bg-[var(--wa-accent)] hover:brightness-95"
          >
            <SendHorizontal className="size-5" />
          </IconButton>
        </div>
      ) : (
        <div className="flex items-end gap-1 bg-[var(--wa-panel)] px-2 py-[5px] sm:px-4">
          <IconButton label={emojiOpen ? "Chiudi emoji" : "Emoji"} onClick={() => setEmojiOpen((v) => !v)} className="mb-[3px] text-[#54656f]">
            {emojiOpen ? <X className="size-6" /> : <Smile className="size-6" />}
          </IconButton>
          <WaMenu
            align="start"
            items={[
              { label: "🖼️  Foto e video", onClick: () => mediaInputRef.current?.click() },
              { label: "📄  Documento", onClick: () => docInputRef.current?.click() },
              { label: "💬  Messaggio pronto", onClick: onOpenTemplates },
              { label: "⚡  Risposte rapide", onClick: onManageQuickReplies },
              {
                label: "📅  Link per prenotare online",
                onClick: () => {
                  void onBookingLink().then((link) => insert(`${draft && !draft.endsWith(" ") ? " " : ""}${link}`));
                },
              },
            ]}
            trigger={
              <IconButton label="Allega" className="mb-[3px] text-[#54656f]">
                <Plus className="size-6" />
              </IconButton>
            }
          />
          <div className="mx-1 my-[5px] flex min-h-[42px] flex-1 items-center rounded-lg bg-white px-3 py-[9px]">
            <textarea
              ref={textRef}
              rows={1}
              value={draft}
              placeholder="Scrivi un messaggio"
              aria-label="Scrivi un messaggio"
              onChange={(e) => typed(e.target.value)}
              onPaste={(e) => {
                // Foto incollata (es. uno screenshot): si apre l'anteprima come su WhatsApp Web.
                const files = Array.from(e.clipboardData.files);
                if (files.length) {
                  e.preventDefault();
                  onAttach(files, false);
                }
              }}
              onKeyDown={(e) => {
                if (showQuick && matches.length > 0) {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setPick((p) => (p + 1) % matches.length);
                    return;
                  }
                  if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setPick((p) => (p - 1 + matches.length) % matches.length);
                    return;
                  }
                  if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    chooseQuick(matches[Math.min(pick, matches.length - 1)]!);
                    return;
                  }
                }
                if (e.key === "Escape") {
                  if (emojiOpen) setEmojiOpen(false);
                  else if (replyTo) onCancelReply();
                }
                // Invio manda, Maiusc+Invio va a capo. Sul telefono Invio va a capo (come WhatsApp).
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
                  e.preventDefault();
                  submit();
                }
              }}
              className="block max-h-[144px] w-full resize-none bg-transparent text-[15px] leading-[21px] text-[var(--wa-text)] outline-none placeholder:text-[var(--wa-muted)]"
            />
          </div>
          {hasText ? (
            <IconButton
              label="Invia"
              onClick={submit}
              disabled={loading}
              className="mb-[3px] bg-[var(--wa-accent)] text-white hover:bg-[var(--wa-accent)] hover:brightness-95"
            >
              <SendHorizontal className="size-5" />
            </IconButton>
          ) : (
            <IconButton label="Registra un vocale" onClick={() => void startVoice()} disabled={loading} className="mb-[3px] text-[#54656f]">
              <Mic className="size-6" />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );
}
