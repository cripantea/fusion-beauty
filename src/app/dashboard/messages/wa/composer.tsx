"use client";

import { Clock3, FileText, Plus, SendHorizontal, Smile, X, Zap } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import type { QuickReplyDTO } from "../actions";
import { clock } from "./format";
import { EmojiPicker } from "./emoji-picker";
import { IconButton, WaMenu } from "./parts";

const DRAFT_PREFIX = "fb-wa-draft:";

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

export function Composer({
  chatKey,
  firstName,
  windowOpen,
  windowEndsAt,
  windowEndsSoon,
  loading,
  quickReplies,
  onSend,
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
  onSend: (text: string) => void;
  onOpenTemplates: () => void;
  onManageQuickReplies: () => void;
  onBookingLink: () => Promise<string>;
}) {
  const [draft, setDraft] = useState(() => readDraft(chatKey));
  const [lastKey, setLastKey] = useState(chatKey);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [pick, setPick] = useState(0);
  const textRef = useRef<HTMLTextAreaElement>(null);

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

  // Altezza automatica fino a 6 righe.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 6 * 21 + 18)}px`;
  }, [draft]);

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

  if (!windowOpen) {
    return (
      <div className="border-t border-[var(--wa-border)] bg-[var(--wa-panel)] px-4 py-3">
        <div className="mx-auto flex max-w-3xl flex-col items-center gap-3 rounded-lg bg-[#fff8e1] px-4 py-3 text-center sm:flex-row sm:text-left">
          <Clock3 className="hidden size-6 shrink-0 text-[#b7791f] sm:block" />
          <p className="flex-1 text-[13.5px] text-[#54656f]">
            Sono passate più di 24 ore dall&apos;ultimo messaggio di {firstName || "questa persona"}: WhatsApp permette di riscriverle solo con un{" "}
            <strong>messaggio pronto</strong>. Appena risponde potrai scriverle quello che vuoi.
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


  return (
    <div className="relative z-10 shrink-0">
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

      <div className="flex items-end gap-1 bg-[var(--wa-panel)] px-2 py-[5px] sm:px-4">
        <IconButton label={emojiOpen ? "Chiudi emoji" : "Emoji"} onClick={() => setEmojiOpen((v) => !v)} className="mb-[3px] text-[#54656f]">
          {emojiOpen ? <X className="size-6" /> : <Smile className="size-6" />}
        </IconButton>
        <WaMenu
          align="start"
          items={[
            { label: "📄  Messaggio pronto", onClick: onOpenTemplates },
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
            onChange={(e) => {
              setDraft(e.target.value);
              setPick(0);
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
              if (e.key === "Escape") setEmojiOpen(false);
              // Invio manda, Maiusc+Invio va a capo. Sul telefono Invio va a capo (come WhatsApp).
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
                e.preventDefault();
                submit();
              }
            }}
            className="block max-h-[144px] w-full resize-none bg-transparent text-[15px] leading-[21px] text-[var(--wa-text)] outline-none placeholder:text-[var(--wa-muted)]"
          />
        </div>
        <IconButton
          label="Invia"
          onClick={submit}
          disabled={!draft.trim() || loading}
          className={cn("mb-[3px]", draft.trim() ? "bg-[var(--wa-accent)] text-white hover:bg-[var(--wa-accent)] hover:brightness-95" : "text-[#54656f]")}
        >
          <SendHorizontal className="size-5" />
        </IconButton>
      </div>
    </div>
  );
}
