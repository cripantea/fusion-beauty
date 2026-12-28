"use client";

import { Archive, ArrowLeft, Bot, ChevronDown, EllipsisVertical, MessageSquarePlus, Pin, Search, X } from "lucide-react";

import { cn } from "@/lib/utils";

import type { ConversationDTO } from "../actions";
import { mediaIcon, mediaLabel } from "./bubble";
import { captionOf, listTime, plainText, prettyPhone } from "./format";
import { ChatAvatar, IconButton, Ticks, WaMenu, type MenuEntry } from "./parts";

export type ListFilter = "all" | "unread" | "clients" | "unknown";

const FILTERS: { key: ListFilter; label: string }[] = [
  { key: "all", label: "Tutte" },
  { key: "unread", label: "Non lette" },
  { key: "clients", label: "Clienti" },
  { key: "unknown", label: "Non in rubrica" },
];

export function conversationTitle(c: ConversationDTO) {
  return c.clientId ? c.name : prettyPhone(c.phone);
}

export function ChatList({
  conversations,
  selectedPhone,
  phoneNumber,
  filter,
  search,
  showArchived,
  menu,
  onFilter,
  onSearch,
  onSelect,
  onShowArchived,
  onNewChat,
  rowMenu,
}: {
  conversations: ConversationDTO[];
  selectedPhone: string | null;
  phoneNumber: string | null;
  filter: ListFilter;
  search: string;
  showArchived: boolean;
  menu: MenuEntry[];
  onFilter: (filter: ListFilter) => void;
  onSearch: (value: string) => void;
  onSelect: (phone: string) => void;
  onShowArchived: (value: boolean) => void;
  onNewChat: () => void;
  rowMenu: (conversation: ConversationDTO) => MenuEntry[];
}) {
  const q = search.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const archivedCount = conversations.filter((c) => c.archived).length;
  const archivedUnread = conversations.filter((c) => c.archived && (c.unread > 0 || c.markedUnread)).length;
  const unreadChats = conversations.filter((c) => !c.archived && (c.unread > 0 || c.markedUnread)).length;

  const visible = conversations
    .filter((c) => (showArchived ? c.archived : !c.archived || Boolean(q)))
    .filter((c) => {
      if (filter === "unread") return c.unread > 0 || c.markedUnread;
      if (filter === "clients") return Boolean(c.clientId);
      if (filter === "unknown") return !c.clientId;
      return true;
    })
    .filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.profileName ?? "").toLowerCase().includes(q) ||
        (digits.length >= 3 && c.phone.includes(digits)) ||
        c.lastMessage.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      if (!showArchived && a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.lastAt.localeCompare(a.lastAt);
    });

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <header className="flex h-[59px] shrink-0 items-center gap-2 bg-[var(--wa-teal)] px-4 text-white">
        {showArchived ? (
          <>
            <IconButton label="Indietro" onClick={() => onShowArchived(false)} className="-ml-2 text-white hover:bg-white/10">
              <ArrowLeft className="size-6" />
            </IconButton>
            <h1 className="flex-1 text-[17px] font-medium">Archiviate</h1>
          </>
        ) : (
          <>
            <div className="min-w-0 flex-1">
              <h1 className="text-[19px] leading-tight font-semibold">Chat</h1>
              {phoneNumber ? <p className="truncate text-[12px] text-white/75">{phoneNumber}</p> : null}
            </div>
            <IconButton label="Nuova chat" onClick={onNewChat} className="text-white hover:bg-white/10">
              <MessageSquarePlus className="size-[22px]" />
            </IconButton>
            <WaMenu
              items={menu}
              trigger={
                <IconButton label="Menu" className="text-white hover:bg-white/10 data-[popup-open]:bg-white/15">
                  <EllipsisVertical className="size-[22px]" />
                </IconButton>
              }
            />
          </>
        )}
      </header>

      <div className="shrink-0 space-y-2 border-b border-[var(--wa-border)] px-3 pt-2 pb-2">
        <div className="flex h-9 items-center gap-3 rounded-lg bg-[var(--wa-panel)] px-3">
          <Search className="size-4 shrink-0 text-[var(--wa-muted)]" />
          <input
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder="Cerca una chat o un messaggio"
            aria-label="Cerca una chat"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--wa-text)] outline-none placeholder:text-[var(--wa-muted)]"
          />
          {search ? (
            <button type="button" aria-label="Cancella ricerca" onClick={() => onSearch("")} className="text-[var(--wa-muted)]">
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        {showArchived ? null : (
          <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => onFilter(f.key)}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1 text-[14px] transition-colors",
                  filter === f.key ? "bg-[#e7fce3] text-[#008069]" : "bg-[var(--wa-panel)] text-[var(--wa-muted)] hover:bg-[#e9edef]"
                )}
              >
                {f.label}
                {f.key === "unread" && unreadChats > 0 ? <span className="ml-1">{unreadChats}</span> : null}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="wa-scroll min-h-0 flex-1 overflow-y-auto">
        {!showArchived && archivedCount > 0 && !q ? (
          <button
            type="button"
            onClick={() => onShowArchived(true)}
            className="flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-[var(--wa-hover)]"
          >
            <span className="flex w-[49px] justify-center text-[var(--wa-accent)]">
              <Archive className="size-5" />
            </span>
            <span className="flex-1 text-[16px] text-[var(--wa-text)]">Archiviate</span>
            <span className={cn("text-[13px]", archivedUnread ? "font-medium text-[var(--wa-green)]" : "text-[var(--wa-muted)]")}>
              {archivedUnread || archivedCount}
            </span>
          </button>
        ) : null}

        {visible.length === 0 ? (
          <p className="px-8 py-10 text-center text-[14px] text-[var(--wa-muted)]">
            {conversations.length === 0
              ? "Nessuna chat ancora: i messaggi delle clienti arriveranno qui."
              : showArchived
                ? "Nessuna chat archiviata."
                : filter === "unread"
                  ? "Hai letto tutto 🎉"
                  : "Nessun risultato."}
          </p>
        ) : null}

        {visible.map((c) => (
          <ChatRow key={c.phone} conversation={c} selected={c.phone === selectedPhone} onSelect={onSelect} menu={rowMenu(c)} />
        ))}

        {showArchived && visible.length > 0 ? (
          <p className="px-8 py-6 text-center text-[13px] text-[var(--wa-muted)]">
            Le chat archiviate tornano tra le altre appena arriva un messaggio nuovo.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function ChatRow({
  conversation: c,
  selected,
  onSelect,
  menu,
}: {
  conversation: ConversationDTO;
  selected: boolean;
  onSelect: (phone: string) => void;
  menu: MenuEntry[];
}) {
  const unread = c.unread > 0 || c.markedUnread;
  const preview = plainText(captionOf(c.lastMessage)) || mediaLabel(c.lastMedia) || c.lastMessage;
  const title = conversationTitle(c);

  return (
    <div className={cn("group relative flex items-center hover:bg-[var(--wa-hover)]", selected && "bg-[var(--wa-selected)] hover:bg-[var(--wa-selected)]")}>
      <button type="button" onClick={() => onSelect(c.phone)} className="flex min-w-0 flex-1 items-center gap-3 pl-3 text-left">
        <ChatAvatar name={c.clientId ? c.name : (c.profileName ?? "")} seed={c.phone} />
        <div className="min-w-0 flex-1 border-b border-[var(--wa-border)] py-3 pr-4 group-last:border-b-0">
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate text-[16px] text-[var(--wa-text)]">{title}</span>
              {!c.clientId && c.profileName ? <span className="truncate text-[13px] text-[var(--wa-muted)]">~{c.profileName}</span> : null}
            </span>
            <span className={cn("shrink-0 text-[12px]", unread ? "font-medium text-[var(--wa-green)]" : "text-[var(--wa-muted)]")}>{listTime(c.lastAt)}</span>
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-2">
            <span className={cn("flex min-w-0 items-center gap-1 text-[14px]", unread ? "text-[var(--wa-text)]" : "text-[var(--wa-muted)]")}>
              {c.lastDirection === "OUTBOUND" ? <Ticks status={c.lastStatus} /> : null}
              {c.lastAutomatic ? <Bot className="size-4 shrink-0 text-[var(--wa-muted)]" aria-label="Messaggio automatico" /> : null}
              {c.lastMedia ? <span className="shrink-0 text-[var(--wa-muted)]">{mediaIcon(c.lastMedia)}</span> : null}
              <span className="truncate">{preview}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {c.pinned ? <Pin className="size-4 rotate-45 text-[var(--wa-muted)]" aria-label="Fissata" /> : null}
              {c.unread > 0 ? (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--wa-green)] px-1.5 text-[12px] font-semibold text-white">
                  {c.unread > 99 ? "99+" : c.unread}
                </span>
              ) : c.markedUnread ? (
                <span className="size-5 rounded-full bg-[var(--wa-green)]" aria-label="Da leggere" />
              ) : null}
              <span className="w-0 overflow-hidden transition-[width] group-hover:w-5 has-[[data-popup-open]]:w-5 max-md:hidden" />
            </span>
          </div>
        </div>
      </button>
      <div className="absolute right-3 bottom-3 opacity-0 transition-opacity group-hover:opacity-100 has-[[data-popup-open]]:opacity-100 max-md:hidden">
        <WaMenu
          items={menu}
          trigger={
            <button type="button" aria-label="Opzioni chat" className="flex size-5 items-center justify-center text-[var(--wa-muted)]">
              <ChevronDown className="size-5" />
            </button>
          }
        />
      </div>
    </div>
  );
}
