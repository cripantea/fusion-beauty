"use client";

import { ArrowLeft, ChevronDown, ChevronUp, Download, EllipsisVertical, FileUp, MessageCircle, Phone, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { QuickClientDialog } from "@/app/dashboard/clients/quick-client-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import {
  getBookingLink,
  getChatInfo,
  getConversations,
  getQuickReplies,
  getThread,
  linkChatToClient,
  reactToMessage,
  retryFailedMessage,
  sendReply,
  sendTyping,
  setChatState,
  type ChatInfoDTO,
  type ConversationDTO,
  type QuickReplyDTO,
  type ThreadDTO,
} from "../actions";
import { Bubble, type UiMessage } from "./bubble";
import { ChatList, conversationTitle, type ListFilter } from "./chat-list";
import { AttachPreview } from "./attach-preview";
import { Composer, type ReplyTarget } from "./composer";
import { ContactPanel } from "./contact-panel";
import { NewChatDialog, QuickRepliesDialog, TemplateSendDialog } from "./dialogs";
import { appointmentWhen, captionOf, dayKey, dayLabel, firstNameOf, prettyPhone } from "./format";
import { prepareFile, uploadMedia, type PreparedFile } from "./media-prep";
import { ChatAvatar, IconButton, WaMenu, type MenuEntry } from "./parts";

const POLL_VISIBLE_MS = 5_000;
const POLL_HIDDEN_MS = 30_000;
const NOTIFY_KEY = "fb-wa-notify";

type Target = { phone?: string; clientId?: string; name: string };

function readNotify() {
  try {
    return localStorage.getItem(NOTIFY_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Suono breve di messaggio nuovo (due note), come una notifica. */
function chime() {
  try {
    const ctx = new AudioContext();
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      const start = ctx.currentTime + i * 0.12;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    // Audio non disponibile.
  }
}

export function Inbox({
  phoneNumber,
  initialConversations,
  initialClient,
}: {
  phoneNumber: string | null;
  initialConversations: ConversationDTO[];
  initialClient: { id: string; name: string; phone: string } | null;
}) {
  const router = useRouter();
  const hasInitialChat = initialClient !== null && initialConversations.some((c) => c.phone === initialClient.phone);
  const [conversations, setConversations] = useState(initialConversations);
  const [selectedPhone, setSelectedPhone] = useState<string | null>(hasInitialChat ? initialClient!.phone : null);
  const [thread, setThread] = useState<(ThreadDTO & { phone: string }) | null>(null);
  const [pending, setPending] = useState<UiMessage[]>([]);
  const [filter, setFilter] = useState<ListFilter>("all");
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [info, setInfo] = useState<ChatInfoDTO | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [templateFor, setTemplateFor] = useState<Target | null>(initialClient && !hasInitialChat ? { clientId: initialClient.id, name: initialClient.name } : null);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [quickReplies, setQuickReplies] = useState<QuickReplyDTO[]>([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [addClientOpen, setAddClientOpen] = useState(false);
  const [notify, setNotify] = useState(readNotify);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatQuery, setChatQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [newWhileUp, setNewWhileUp] = useState(0);
  /** Riga "N messaggi non letti": si fissa all'apertura della chat e resta finché non se ne apre un'altra. */
  const [unreadMark, setUnreadMark] = useState<{ phone: string; id: string; count: number } | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyTarget | null>(null);
  const [attachments, setAttachments] = useState<{ files: PreparedFile[]; asDocument: boolean } | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const unreadRef = useRef(initialConversations.reduce((sum, c) => sum + c.unread, 0));
  const lastInboundRef = useRef(Math.max(0, ...initialConversations.filter((c) => c.lastDirection === "INBOUND").map((c) => Date.parse(c.lastAt))));
  const selectedRef = useRef(selectedPhone);
  const initialScrollDone = useRef<string | null>(null);
  const lastCountRef = useRef(0);
  const markCheckedRef = useRef<string | null>(null);

  useEffect(() => {
    selectedRef.current = selectedPhone;
  }, [selectedPhone]);

  // ── Dati ────────────────────────────────────────────────────────────────────

  const loadThread = useCallback(async (phone: string) => {
    const next = await getThread(phone);
    if (selectedRef.current !== phone) return;
    setThread({ ...next, phone });
    // Solo alla prima apertura: i messaggi che arrivano con la chat aperta non hanno la riga dei non letti.
    if (markCheckedRef.current !== phone) {
      markCheckedRef.current = phone;
      if (next.firstUnreadId) setUnreadMark({ phone, id: next.firstUnreadId, count: next.unreadCount });
    }
  }, []);

  const refreshList = useCallback(async () => {
    const next = await getConversations();
    setConversations(next);
    const unread = next.reduce((sum, c) => sum + c.unread, 0);
    // Messaggio nuovo da una cliente: suono e, se la pagina non è in primo piano, notifica del browser.
    const newest = next.filter((c) => c.lastDirection === "INBOUND").reduce((max, c) => Math.max(max, Date.parse(c.lastAt)), 0);
    if (newest > lastInboundRef.current) {
      const fresh = next.find((c) => c.lastDirection === "INBOUND" && Date.parse(c.lastAt) === newest);
      lastInboundRef.current = newest;
      const looking = document.visibilityState === "visible" && fresh?.phone === selectedRef.current;
      if (fresh && !looking && readNotify()) {
        chime();
        if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") {
          const n = new Notification(conversationTitle(fresh), { body: captionOf(fresh.lastMessage) || "Nuovo messaggio", tag: `wa-${fresh.phone}` });
          n.onclick = () => {
            window.focus();
            setSelectedPhone(fresh.phone);
            n.close();
          };
        }
      }
    }
    // Il contatore nella barra laterale arriva dal layout: va ricaricato se i non letti cambiano.
    if (unread !== unreadRef.current) {
      unreadRef.current = unread;
      router.refresh();
    }
  }, [router]);

  const refreshAll = useCallback(
    async (phone: string | null) => {
      // Prima la chat (che segna come letti i messaggi), poi l'elenco aggiornato.
      if (phone && document.visibilityState === "visible") await loadThread(phone);
      await refreshList();
    },
    [loadThread, refreshList]
  );

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!active) return;
      try {
        await refreshAll(selectedRef.current);
      } catch {
        // Rete assente un attimo: si riprova al prossimo giro.
      }
      if (active) timer = setTimeout(tick, document.visibilityState === "visible" ? POLL_VISIBLE_MS : POLL_HIDDEN_MS);
    };
    timer = setTimeout(tick, POLL_VISIBLE_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        void tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshAll]);

  useEffect(() => {
    void getQuickReplies().then(setQuickReplies);
  }, []);

  // Cambio chat: si carica la chat e la scheda.
  useEffect(() => {
    if (!selectedPhone) return;
    let cancelled = false;
    const load = async () => {
      const [, data] = await Promise.all([loadThread(selectedPhone), getChatInfo(selectedPhone)]);
      if (cancelled) return;
      setInfo(data);
      await refreshList();
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [selectedPhone, loadThread, refreshList]);

  function openChat(phone: string) {
    if (phone === selectedPhone) return;
    setThread(null);
    setInfo(null);
    setPending([]);
    setUnreadMark(null);
    markCheckedRef.current = null;
    setChatSearchOpen(false);
    setChatQuery("");
    setNewWhileUp(0);
    setReplyTo(null);
    setAttachments(null);
    initialScrollDone.current = null;
    setSelectedPhone(phone);
  }

  function closeChat() {
    setSelectedPhone(null);
    setThread(null);
    setPanelOpen(false);
    setChatSearchOpen(false);
  }

  const selected = conversations.find((c) => c.phone === selectedPhone) ?? null;
  const messages: UiMessage[] = useMemo(() => {
    if (!thread || thread.phone !== selectedPhone) return [];
    const ids = new Set(thread.messages.map((m) => m.id));
    return [...thread.messages, ...pending.filter((p) => !ids.has(p.id))];
  }, [thread, pending, selectedPhone]);

  // ── Scorrimento ─────────────────────────────────────────────────────────────

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !thread || thread.phone !== selectedPhone) return;
    if (initialScrollDone.current !== selectedPhone) {
      initialScrollDone.current = selectedPhone;
      lastCountRef.current = messages.length;
      // All'apertura: alla riga dei non letti se c'è, altrimenti in fondo.
      const mark = unreadMark?.phone === selectedPhone ? el.querySelector("[data-unread-mark]") : null;
      if (mark) (mark as HTMLElement).scrollIntoView({ block: "center" });
      else el.scrollTop = el.scrollHeight;
      return;
    }
    const added = messages.length - lastCountRef.current;
    lastCountRef.current = messages.length;
    if (added <= 0) return;
    const mine = messages.at(-1)?.direction === "OUTBOUND";
    if (atBottom || mine) requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }));
    else setNewWhileUp((n) => n + added);
  }, [messages, thread, selectedPhone, unreadMark, atBottom]);

  function onScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    setAtBottom(bottom);
    if (bottom) setNewWhileUp(0);
  }

  function scrollToBottom() {
    const el = scrollRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setNewWhileUp(0);
  }

  const jumpTo = useCallback((id: string) => {
    const el = scrollRef.current?.querySelector(`[data-message-id="${id}"]`) as HTMLElement | null;
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setFocusedId(id);
    setTimeout(() => setFocusedId((f) => (f === id ? null : f)), 1600);
  }, []);

  // ── Ricerca nella chat ──────────────────────────────────────────────────────

  const matches = useMemo(() => {
    const q = chatQuery.trim().toLowerCase();
    if (!q) return [];
    return messages.filter((m) => captionOf(m.body).toLowerCase().includes(q)).map((m) => m.id);
  }, [chatQuery, messages]);

  useEffect(() => {
    if (matches.length) jumpTo(matches[Math.min(matchIndex, matches.length - 1)]!);
  }, [matches, matchIndex, jumpTo]);

  // ── Azioni ──────────────────────────────────────────────────────────────────

  function pendingMessage(body: string, media: UiMessage["media"] = null): UiMessage {
    return {
      id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      direction: "OUTBOUND",
      status: "SENT",
      pending: true,
      progress: 0,
      body,
      templateName: null,
      automatic: false,
      media,
      replyTo: replyTo ? { id: replyTo.id, direction: replyTo.outbound ? "OUTBOUND" : "INBOUND", body: replyTo.body, media: replyTo.media } : null,
      reaction: null,
      myReaction: null,
      edited: false,
      canQuote: false,
      error: null,
      createdAt: new Date().toISOString(),
    };
  }

  async function send(text: string) {
    if (!selectedPhone) return;
    const phone = selectedPhone;
    const temp = pendingMessage(text);
    const quoted = replyTo?.id ?? null;
    setReplyTo(null);
    setPending((p) => [...p, temp]);
    const result = await sendReply(phone, text, quoted);
    if (result.success) {
      setPending((p) => p.map((m) => (m.id === temp.id ? result.message : m)));
    } else {
      setPending((p) => p.filter((m) => m.id !== temp.id));
      toast.error("Messaggio non inviato: trovi il motivo sotto il messaggio.");
    }
    await refreshAll(phone);
    setPending((p) => p.filter((m) => m.id !== temp.id && !(result.success && m.id === result.message.id)));
  }

  /** Foto, video, documenti e vocali: bolla subito con l'anteprima, poi l'invio con avanzamento. */
  async function sendFile(phone: string, file: File, options: { caption?: string; voice?: boolean; asDocument?: boolean; quoted?: string | null }) {
    const kind = options.voice || file.type.startsWith("audio/") ? "audio" : options.asDocument ? "file" : file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") && !/quicktime/.test(file.type) ? "video" : "file";
    const label = kind === "audio" ? "🎤 Messaggio vocale" : kind === "image" ? "📷 Foto" : kind === "video" ? "🎥 Video" : "📄 Documento";
    const localUrl = URL.createObjectURL(file);
    const temp = pendingMessage([label, options.caption].filter(Boolean).join(" · "), {
      kind,
      url: localUrl,
      mime: file.type || null,
      name: kind === "file" ? file.name : null,
    });
    if (options.quoted === null) temp.replyTo = null;
    setPending((p) => [...p, temp]);
    const form = new FormData();
    form.set("phone", phone);
    form.set("file", file, file.name || (options.voice ? "vocale.ogg" : "file"));
    if (options.caption) form.set("caption", options.caption);
    if (options.quoted) form.set("replyToId", options.quoted);
    if (options.voice) form.set("voice", "1");
    if (options.asDocument) form.set("document", "1");
    const result = await uploadMedia(form, (progress) => setPending((p) => p.map((m) => (m.id === temp.id ? { ...m, progress } : m))));
    if (!result.success) toast.error(result.messageId ? "File non inviato: trovi il motivo sotto il messaggio." : result.error);
    await refreshAll(phone);
    setPending((p) => p.filter((m) => m.id !== temp.id));
    // L'anteprima locale serve ancora un attimo, finché la bolla vera non ha caricato il file.
    setTimeout(() => URL.revokeObjectURL(localUrl), 30_000);
    if (selectedRef.current === phone) void getChatInfo(phone).then((data) => selectedRef.current === phone && setInfo(data));
  }

  async function openAttachments(files: File[], asDocument: boolean) {
    if (!selectedPhone || !files.length) return;
    if (thread?.phone === selectedPhone && !thread.windowOpen) {
      toast.error("Sono passate più di 24 ore: per ora puoi mandare solo un messaggio pronto.");
      return;
    }
    const prepared = await Promise.all(files.slice(0, 10).map((f) => prepareFile(f, asDocument)));
    setAttachments((current) => ({ files: [...(current?.files ?? []), ...prepared].slice(0, 10), asDocument: current?.asDocument ?? asDocument }));
  }

  function closeAttachments() {
    attachments?.files.forEach((f) => f.previewUrl && URL.revokeObjectURL(f.previewUrl));
    setAttachments(null);
  }

  async function sendAttachments(captions: Record<string, string>) {
    if (!selectedPhone || !attachments) return;
    const phone = selectedPhone;
    const files = attachments.files.filter((f) => !f.error);
    const quoted = replyTo?.id ?? null;
    setAttachments(null);
    // Come su WhatsApp, uno dopo l'altro nell'ordine scelto; solo il primo cita il messaggio.
    for (const [i, f] of files.entries()) {
      await sendFile(phone, f.file, { caption: captions[f.id]?.trim(), asDocument: f.asDocument || f.kind === "document", quoted: i === 0 ? quoted : null });
      if (i === 0) setReplyTo(null);
    }
  }

  async function sendVoice(blob: Blob) {
    if (!selectedPhone) return;
    const quoted = replyTo?.id ?? null;
    const file = new File([blob], "vocale.ogg", { type: "audio/ogg" });
    await sendFile(selectedPhone, file, { voice: true, quoted });
    setReplyTo(null);
  }

  async function react(message: UiMessage, emoji: string) {
    const next = emoji && emoji !== message.myReaction ? emoji : null;
    // Subito sotto la bolla; se WhatsApp la rifiuta si torna indietro.
    setThread((t) => (t ? { ...t, messages: t.messages.map((m) => (m.id === message.id ? { ...m, myReaction: next } : m)) } : t));
    const result = await reactToMessage(message.id, emoji);
    if (!result.success) {
      toast.error(result.error);
      if (selectedPhone) await loadThread(selectedPhone);
    }
  }

  function startReply(message: UiMessage) {
    setReplyTo({
      id: message.id,
      author: message.direction === "OUTBOUND" ? "Tu" : firstName || title,
      outbound: message.direction === "OUTBOUND",
      body: message.body,
      media: message.media?.kind ?? null,
    });
  }

  async function retry(message: UiMessage) {
    const result = await retryFailedMessage(message.id);
    if (!result.success) toast.error(result.error);
    if (selectedPhone) await refreshAll(selectedPhone);
  }

  async function changeState(phone: string, change: { pinned?: boolean; archived?: boolean; markedUnread?: boolean }) {
    const result = await setChatState(phone, change);
    if (!result.success) {
      toast.error(result.error);
      return;
    }
    if (change.archived) {
      toast.success("Chat archiviata");
      if (phone === selectedPhone) closeChat();
    }
    if (change.markedUnread && phone === selectedPhone) closeChat();
    await refreshList();
  }

  function rowMenu(c: ConversationDTO): MenuEntry[] {
    return [
      { label: c.archived ? "Togli dalle archiviate" : "Archivia chat", onClick: () => void changeState(c.phone, { archived: !c.archived }) },
      { label: c.pinned ? "Togli dalle fissate" : "Fissa chat", hidden: c.archived, onClick: () => void changeState(c.phone, { pinned: !c.pinned }) },
      {
        label: c.unread > 0 || c.markedUnread ? "Segna come letta" : "Segna come da leggere",
        onClick: () =>
          c.unread > 0 || c.markedUnread
            ? void getThread(c.phone).then(() => changeState(c.phone, { markedUnread: false }))
            : void changeState(c.phone, { markedUnread: true }),
      },
      { label: "Apri scheda cliente", hidden: !c.clientId, onClick: () => router.push(`/dashboard/clients/${c.clientId}`) },
    ];
  }

  function toggleNotify() {
    const next = !notify;
    setNotify(next);
    try {
      localStorage.setItem(NOTIFY_KEY, next ? "on" : "off");
    } catch {
      // Preferenza solo per questa visita.
    }
    if (next && "Notification" in window && Notification.permission === "default") void Notification.requestPermission();
    toast.success(next ? "Suono e notifiche attivi" : "Suono e notifiche spenti");
  }

  const listMenu: MenuEntry[] = [
    { label: "Risposte rapide", onClick: () => setQuickOpen(true) },
    { label: "Archiviate", onClick: () => setShowArchived(true) },
    { label: notify ? "Spegni suono e notifiche" : "Attiva suono e notifiche", onClick: toggleNotify },
    { label: "Impostazioni WhatsApp", onClick: () => router.push("/dashboard/whatsapp") },
    {
      label: "Assistenza",
      onClick: () => (window as unknown as { FusionDesk?: { open: () => void } }).FusionDesk?.open(),
    },
  ];

  // Esc chiude, nell'ordine: foto, ricerca, scheda.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (lightbox) setLightbox(null);
      else if (attachments) closeAttachments();
      else if (chatSearchOpen) {
        setChatSearchOpen(false);
        setChatQuery("");
      } else if (panelOpen) setPanelOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lightbox, chatSearchOpen, panelOpen, attachments]);

  const firstName = selected ? firstNameOf(selected.clientId ? selected.name : (selected.profileName ?? "")) : "";
  const nextAppointment = info?.client?.upcoming[0];
  const title = selected ? conversationTitle(selected) : "";
  const avatarName = selected ? (selected.clientId ? selected.name : (selected.profileName ?? "")) : "";

  // ── Interfaccia ─────────────────────────────────────────────────────────────

  return (
    <div
      data-wa-inbox
      className="wa -mx-4 -mt-4 -mb-24 flex h-[calc(100dvh-4rem-57px)] overflow-hidden border-[var(--wa-border)] bg-white sm:-mx-6 sm:-mt-6 lg:-mx-8 lg:-mt-8 lg:h-[calc(100dvh-4rem)]"
    >
      {/* Lista chat */}
      <div className={cn("w-full shrink-0 border-r border-[var(--wa-border)] md:w-[340px] lg:w-[380px] xl:w-[420px]", selected && "max-md:hidden")}>
        <ChatList
          conversations={conversations}
          selectedPhone={selectedPhone}
          phoneNumber={phoneNumber}
          filter={filter}
          search={search}
          showArchived={showArchived}
          menu={listMenu}
          onFilter={setFilter}
          onSearch={setSearch}
          onSelect={openChat}
          onShowArchived={setShowArchived}
          onNewChat={() => setNewChatOpen(true)}
          rowMenu={rowMenu}
        />
      </div>

      {/* Chat aperta: sul telefono a tutto schermo, come l'app */}
      {selected ? (
        <section
          className="relative flex min-w-0 flex-1 flex-col max-md:fixed max-md:inset-0 max-md:z-50 max-md:bg-white"
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault();
            setDragOver(false);
            void openAttachments(Array.from(e.dataTransfer.files), false);
          }}
        >
          {dragOver ? (
            <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-[#e9edef]/90">
              <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--wa-accent)] px-12 py-10 text-[var(--wa-muted)]">
                <FileUp className="size-12 text-[var(--wa-accent)]" strokeWidth={1.5} />
                <span className="text-[16px]">Rilascia qui per mandare a {firstName || title}</span>
              </div>
            </div>
          ) : null}
          {attachments?.files.length ? (
            <AttachPreview
              files={attachments.files}
              recipient={firstName || title}
              onAdd={(files) => void openAttachments(files, attachments.asDocument)}
              onRemove={(id) => setAttachments((a) => (a ? { ...a, files: a.files.filter((f) => f.id !== id) } : a))}
              onCancel={closeAttachments}
              onSend={(captions) => void sendAttachments(captions)}
            />
          ) : null}
          <header className="flex h-[59px] shrink-0 items-center gap-1 bg-[var(--wa-teal)] pr-2 pl-1 text-white md:gap-3 md:px-4">
            <IconButton label="Indietro" onClick={closeChat} className="text-white hover:bg-white/10 md:hidden">
              <ArrowLeft className="size-6" />
            </IconButton>
            <button type="button" onClick={() => setPanelOpen(true)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <ChatAvatar name={avatarName} seed={selected.phone} size={40} />
              <span className="min-w-0">
                <span className="block truncate text-[16px] leading-tight font-medium">{title}</span>
                <span className="block truncate text-[13px] text-white/75">
                  {nextAppointment
                    ? `Prossimo: ${appointmentWhen(nextAppointment.startTime)} · ${nextAppointment.services}`
                    : selected.clientId
                      ? prettyPhone(selected.phone)
                      : selected.profileName
                        ? `~${selected.profileName} · non in rubrica`
                        : "Non in rubrica · tocca per aggiungerla"}
                </span>
              </span>
            </button>
            <IconButton
              label="Cerca nella chat"
              onClick={() => {
                setChatSearchOpen((v) => !v);
                setChatQuery("");
                setMatchIndex(0);
              }}
              active={chatSearchOpen}
              className="text-white hover:bg-white/10"
            >
              <Search className="size-5" />
            </IconButton>
            <a href={`tel:+${selected.phone}`} aria-label="Chiama" title="Chiama" className="flex size-10 items-center justify-center rounded-full hover:bg-white/10">
              <Phone className="size-5" />
            </a>
            <WaMenu
              items={[
                { label: "Dati contatto", onClick: () => setPanelOpen(true) },
                { label: "Messaggio pronto", onClick: () => setTemplateFor({ phone: selected.phone, clientId: selected.clientId ?? undefined, name: title }) },
                { label: "Apri scheda cliente", hidden: !selected.clientId, onClick: () => router.push(`/dashboard/clients/${selected.clientId}`) },
                { label: "Aggiungi ai clienti", hidden: Boolean(selected.clientId), onClick: () => setAddClientOpen(true) },
                { label: selected.pinned ? "Togli dalle fissate" : "Fissa chat", hidden: selected.archived, onClick: () => void changeState(selected.phone, { pinned: !selected.pinned }) },
                { label: selected.archived ? "Togli dalle archiviate" : "Archivia chat", onClick: () => void changeState(selected.phone, { archived: !selected.archived }) },
                { label: "Segna come da leggere", onClick: () => void changeState(selected.phone, { markedUnread: true }) },
                { label: "Chiudi chat", onClick: closeChat },
              ]}
              trigger={
                <IconButton label="Menu della chat" className="text-white hover:bg-white/10 data-[popup-open]:bg-white/15">
                  <EllipsisVertical className="size-5" />
                </IconButton>
              }
            />
          </header>

          {chatSearchOpen ? (
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--wa-border)] bg-white px-3">
              <Search className="size-4 text-[var(--wa-muted)]" />
              <input
                autoFocus
                value={chatQuery}
                onChange={(e) => {
                  setChatQuery(e.target.value);
                  setMatchIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && matches.length) setMatchIndex((i) => (e.shiftKey ? (i - 1 + matches.length) % matches.length : (i + 1) % matches.length));
                }}
                placeholder="Cerca nei messaggi…"
                className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--wa-muted)]"
              />
              <span className="shrink-0 text-[13px] text-[var(--wa-muted)]">
                {chatQuery.trim() ? (matches.length ? `${Math.min(matchIndex, matches.length - 1) + 1} di ${matches.length}` : "Nessuno") : ""}
              </span>
              <IconButton label="Precedente" disabled={!matches.length} onClick={() => setMatchIndex((i) => (i - 1 + matches.length) % matches.length)} className="size-8 text-[#54656f]">
                <ChevronUp className="size-5" />
              </IconButton>
              <IconButton label="Successivo" disabled={!matches.length} onClick={() => setMatchIndex((i) => (i + 1) % matches.length)} className="size-8 text-[#54656f]">
                <ChevronDown className="size-5" />
              </IconButton>
              <IconButton
                label="Chiudi ricerca"
                onClick={() => {
                  setChatSearchOpen(false);
                  setChatQuery("");
                }}
                className="size-8 text-[#54656f]"
              >
                <X className="size-5" />
              </IconButton>
            </div>
          ) : null}

          <div className="relative min-h-0 flex-1">
            <div
              ref={scrollRef}
              onScroll={onScroll}
              // Una foto che finisce di caricare allunga la chat: se si era in fondo, si resta in fondo.
              onLoadCapture={(e) => {
                const el = scrollRef.current;
                if (el && atBottom && e.target instanceof HTMLImageElement) el.scrollTop = el.scrollHeight;
              }}
              className="wa-wallpaper wa-scroll absolute inset-0 overflow-y-auto pt-2 pb-6">
              {thread === null || thread.phone !== selectedPhone ? (
                <div className="flex justify-center pt-10">
                  <span className="rounded-lg bg-white px-4 py-2 text-[13px] text-[var(--wa-muted)] shadow-sm">Carico i messaggi…</span>
                </div>
              ) : (
                <>
                  {thread.messages.length < 800 ? (
                    <div className="flex justify-center px-6 pt-2 pb-1">
                      <span className="max-w-md rounded-lg bg-[#ffeecd] px-3 py-1.5 text-center text-[12.5px] leading-snug text-[#54656f] shadow-sm">
                        Qui vedi tutti i messaggi con {firstName || "questa persona"}: quelli scritti da voi (anche dal telefono) e quelli partiti da soli,
                        come conferme e promemoria.
                      </span>
                    </div>
                  ) : null}
                  {messages.map((message, i) => {
                    const prev = messages[i - 1];
                    const newDay = !prev || dayKey(prev.createdAt) !== dayKey(message.createdAt);
                    const first = newDay || prev?.direction !== message.direction || unreadMark?.id === message.id;
                    return (
                      <Fragment key={message.id}>
                        {newDay ? (
                          <div className="sticky top-1.5 z-[5] flex justify-center py-2">
                            <span className="rounded-lg bg-white px-3 py-1.5 text-[12.5px] text-[#54656f] shadow-[0_1px_0.5px_rgba(11,20,26,.13)] first-letter:uppercase">
                              {dayLabel(message.createdAt)}
                            </span>
                          </div>
                        ) : null}
                        {unreadMark?.phone === selectedPhone && unreadMark.id === message.id ? (
                          <div data-unread-mark className="my-3 flex justify-center bg-white/40 py-1.5">
                            <span className="rounded-full bg-white px-4 py-1 text-[12.5px] text-[#54656f] shadow-sm">
                              {unreadMark.count === 1 ? "1 messaggio non letto" : `${unreadMark.count} messaggi non letti`}
                            </span>
                          </div>
                        ) : null}
                        <Bubble
                          message={message}
                          first={first}
                          contactName={firstName || title}
                          contactSeed={selected.phone}
                          query={chatSearchOpen ? chatQuery : undefined}
                          focused={focusedId === message.id}
                          onOpenImage={setLightbox}
                          onJumpTo={jumpTo}
                          onRetry={retry}
                          onReply={startReply}
                          onReact={(m, emoji) => void react(m, emoji)}
                        />
                      </Fragment>
                    );
                  })}
                </>
              )}
            </div>

            {!atBottom ? (
              <button
                type="button"
                onClick={scrollToBottom}
                aria-label="Vai in fondo"
                className="absolute right-4 bottom-4 z-10 flex size-11 items-center justify-center rounded-full bg-white text-[#54656f] shadow-[0_1px_3px_rgba(11,20,26,.3)]"
              >
                <ChevronDown className="size-6" />
                {newWhileUp > 0 ? (
                  <span className="absolute -top-2 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--wa-green)] px-1 text-[11px] font-semibold text-white">
                    {newWhileUp}
                  </span>
                ) : null}
              </button>
            ) : null}
          </div>

          <Composer
            chatKey={selected.phone}
            firstName={firstName}
            windowOpen={thread?.phone === selectedPhone ? thread.windowOpen : true}
            windowEndsAt={thread?.phone === selectedPhone ? thread.windowEndsAt : null}
            windowEndsSoon={thread?.phone === selectedPhone ? thread.windowEndsSoon : false}
            loading={thread === null || thread.phone !== selectedPhone}
            quickReplies={quickReplies}
            replyTo={replyTo}
            onCancelReply={() => setReplyTo(null)}
            onSend={(text) => void send(text)}
            onAttach={(files, asDocument) => void openAttachments(files, asDocument)}
            onVoice={(blob) => void sendVoice(blob)}
            onTyping={() => selectedPhone && void sendTyping(selectedPhone).catch(() => undefined)}
            onOpenTemplates={() => setTemplateFor({ phone: selected.phone, clientId: selected.clientId ?? undefined, name: title })}
            onManageQuickReplies={() => setQuickOpen(true)}
            onBookingLink={getBookingLink}
          />
        </section>
      ) : (
        <EmptyChat phoneNumber={phoneNumber} />
      )}

      {/* Dati contatto: colonna a destra sugli schermi grandi, a tutto schermo sugli altri */}
      {selected && panelOpen ? (
        <div className="max-xl:fixed max-xl:inset-0 max-xl:z-50 xl:shrink-0">
          <ContactPanel
            conversation={selected}
            info={info}
            onClose={() => setPanelOpen(false)}
            onAddClient={() => setAddClientOpen(true)}
            onOpenImage={setLightbox}
          />
        </div>
      ) : null}

      {lightbox ? (
        <div className="fixed inset-0 z-[70] flex flex-col bg-[#0b141a]/95" onClick={() => setLightbox(null)}>
          <div className="flex h-14 shrink-0 items-center justify-end gap-2 px-4 text-white" onClick={(e) => e.stopPropagation()}>
            <a href={lightbox} download className="flex size-10 items-center justify-center rounded-full hover:bg-white/10" aria-label="Scarica">
              <Download className="size-5" />
            </a>
            <button type="button" onClick={() => setLightbox(null)} className="flex size-10 items-center justify-center rounded-full hover:bg-white/10" aria-label="Chiudi">
              <X className="size-6" />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lightbox} alt="Foto" className="max-h-full max-w-full object-contain shadow-2xl" onClick={(e) => e.stopPropagation()} />
          </div>
        </div>
      ) : null}

      <TemplateSendDialog
        target={templateFor}
        onClose={() => setTemplateFor(null)}
        onSent={(phone) => {
          setTemplateFor(null);
          openChat(phone);
          void refreshAll(phone);
        }}
      />

      <NewChatDialog
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onPick={(target) => {
          setNewChatOpen(false);
          // Se con quella cliente c'è già una chat aperta si va lì, altrimenti si parte da un messaggio pronto.
          setTemplateFor(target);
        }}
      />

      <QuickRepliesDialog open={quickOpen} replies={quickReplies} onClose={() => setQuickOpen(false)} onChanged={() => void getQuickReplies().then(setQuickReplies)} />

      {selected ? (
        <QuickClientDialog
          open={addClientOpen}
          onOpenChange={setAddClientOpen}
          initialValues={{
            phone: `+${selected.phone}`,
            firstName: selected.profileName?.split(" ")[0] ?? "",
            lastName: selected.profileName?.split(" ").slice(1).join(" ") ?? "",
          }}
          onCreated={async (client) => {
            setAddClientOpen(false);
            await linkChatToClient(selected.phone, client.id);
            toast.success("Cliente aggiunta");
            const data = await getChatInfo(selected.phone);
            setInfo(data);
            await refreshList();
          }}
        />
      ) : null}
    </div>
  );
}

function EmptyChat({ phoneNumber }: { phoneNumber: string | null }) {
  return (
    <div className="hidden flex-1 flex-col items-center justify-center border-b-[6px] border-[var(--wa-accent)] bg-[#f8f9fa] px-10 text-center md:flex">
      <div className="flex size-28 items-center justify-center rounded-full bg-[#e7fce3]">
        <MessageCircle className="size-14 text-[var(--wa-accent)]" strokeWidth={1.25} />
      </div>
      <h2 className="mt-8 text-[30px] font-light text-[#41525d]">WhatsApp del centro</h2>
      <p className="mt-3 max-w-md text-[14px] leading-relaxed text-[var(--wa-muted)]">
        Leggi e rispondi alle clienti da qui, come dal telefono. Conferme, promemoria e richieste di recensione partono da soli e li trovi nelle chat.
      </p>
      {phoneNumber ? <p className="mt-6 text-[13px] text-[var(--wa-muted)]">Numero collegato: {phoneNumber}</p> : null}
      <p className="mt-8 text-[12.5px] text-[var(--wa-muted)]">
        Suggerimento: scrivi <strong>/</strong> in una chat per usare le risposte rapide.
      </p>
      <Button variant="link" className="mt-2 text-[var(--wa-accent)]" nativeButton={false} render={<Link href="/dashboard/whatsapp" />}>
        Impostazioni WhatsApp
      </Button>
    </div>
  );
}
