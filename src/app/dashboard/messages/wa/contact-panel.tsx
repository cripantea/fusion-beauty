"use client";

import { AlertTriangle, ArrowLeft, CalendarDays, ExternalLink, FileText, Mic, Phone, UserPlus, Video, X } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

import type { ChatInfoDTO, ConversationDTO } from "../actions";
import { appointmentWhen, dayLabel, prettyPhone } from "./format";
import { ChatAvatar, IconButton } from "./parts";

const euro = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const monthYear = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", month: "long", year: "numeric" });

const STATUS_LABEL: Record<string, string> = {
  BOOKED: "Prenotato",
  CONFIRMED: "Confermato",
  COMPLETED: "Fatto",
  CANCELLED: "Annullato",
  NO_SHOW: "Non venuta",
};

export function ContactPanel({
  conversation,
  info,
  onClose,
  onAddClient,
  onOpenImage,
}: {
  conversation: ConversationDTO;
  info: ChatInfoDTO | null;
  onClose: () => void;
  onAddClient: () => void;
  onOpenImage: (url: string) => void;
}) {
  const client = info?.client ?? null;
  const name = client ? `${client.firstName} ${client.lastName}`.trim() : conversation.name;
  const profileName = info?.profileName ?? conversation.profileName;

  return (
    <aside className="wa flex h-full w-full flex-col border-l border-[var(--wa-border)] bg-[var(--wa-panel)] xl:w-[400px]">
      <header className="flex h-[59px] shrink-0 items-center gap-4 bg-[var(--wa-teal)] px-4 text-white">
        <IconButton label="Chiudi" onClick={onClose} className="text-white hover:bg-white/10">
          <span className="xl:hidden">
            <ArrowLeft className="size-6" />
          </span>
          <X className="hidden size-6 xl:block" />
        </IconButton>
        <h2 className="text-[16px] font-medium">Dati contatto</h2>
      </header>

      <div className="wa-scroll flex-1 space-y-2.5 overflow-y-auto pb-6">
        <section className="flex flex-col items-center bg-white px-6 pt-7 pb-5 shadow-[0_1px_3px_rgba(11,20,26,.08)]">
          <ChatAvatar name={name} seed={conversation.phone} size={160} />
          <h3 className="mt-4 text-center text-[22px] text-[var(--wa-text)]">{name}</h3>
          <p className="mt-0.5 text-[15px] text-[var(--wa-muted)]">{prettyPhone(conversation.phone)}</p>
          {!client && profileName ? <p className="mt-0.5 text-[14px] text-[var(--wa-muted)]">~{profileName}</p> : null}

          <div className="mt-5 flex w-full justify-center gap-3">
            <PanelAction href={`tel:+${conversation.phone}`} icon={<Phone className="size-5" />} label="Chiama" />
            {client ? (
              <>
                <PanelAction href={`/dashboard/clients/${client.id}`} icon={<ExternalLink className="size-5" />} label="Scheda" internal />
                <PanelAction href="/dashboard/calendar" icon={<CalendarDays className="size-5" />} label="Agenda" internal />
              </>
            ) : (
              <button
                type="button"
                onClick={onAddClient}
                className="flex w-24 flex-col items-center gap-1.5 rounded-lg border border-[var(--wa-border)] py-3 text-[13px] text-[var(--wa-accent)] hover:bg-[var(--wa-hover)]"
              >
                <UserPlus className="size-5" />
                Aggiungi
              </button>
            )}
          </div>
        </section>

        {info === null ? (
          <p className="px-6 py-4 text-center text-[13px] text-[var(--wa-muted)]">Un attimo…</p>
        ) : !client ? (
          <section className="bg-white px-6 py-4 text-[14px] text-[#54656f] shadow-[0_1px_3px_rgba(11,20,26,.08)]">
            Questo numero non è tra le clienti. Aggiungilo per vedere qui appuntamenti e trattamenti, e per mandargli conferme e promemoria.
            <button
              type="button"
              onClick={onAddClient}
              className="mt-3 flex items-center gap-2 rounded-full bg-[var(--wa-accent)] px-4 py-2 text-[14px] font-medium text-white"
            >
              <UserPlus className="size-4" /> Aggiungi ai clienti
            </button>
          </section>
        ) : (
          <>
            {client.allergies || client.healthNotes ? (
              <section className="flex gap-3 bg-[#fff4e5] px-6 py-4 text-[14px] text-[#7a4b00] shadow-[0_1px_3px_rgba(11,20,26,.08)]">
                <AlertTriangle className="mt-0.5 size-5 shrink-0" />
                <div className="space-y-1">
                  {client.allergies ? (
                    <p>
                      <strong>Allergie:</strong> {client.allergies}
                    </p>
                  ) : null}
                  {client.healthNotes ? (
                    <p>
                      <strong>Salute:</strong> {client.healthNotes}
                    </p>
                  ) : null}
                </div>
              </section>
            ) : null}

            <section className="bg-white px-6 py-4 shadow-[0_1px_3px_rgba(11,20,26,.08)]">
              <SectionTitle>Prossimi appuntamenti</SectionTitle>
              {client.upcoming.length === 0 ? (
                <p className="text-[14px] text-[var(--wa-muted)]">Nessun appuntamento in agenda.</p>
              ) : (
                <ul className="space-y-2.5">
                  {client.upcoming.map((a) => (
                    <li key={a.id} className="flex gap-3">
                      <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-[#e7fce3] text-[var(--wa-accent)]">
                        <CalendarDays className="size-4.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[14.5px] text-[var(--wa-text)] first-letter:uppercase">{appointmentWhen(a.startTime)}</span>
                        <span className="block text-[13px] text-[var(--wa-muted)]">
                          {a.services}
                          {a.operator ? ` · con ${a.operator}` : ""} · {STATUS_LABEL[a.status] ?? a.status}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="grid grid-cols-3 divide-x divide-[var(--wa-border)] bg-white py-4 text-center shadow-[0_1px_3px_rgba(11,20,26,.08)]">
              <Stat value={String(client.visits)} label={client.visits === 1 ? "visita" : "visite"} />
              <Stat value={euro.format(client.spent)} label="spesi" />
              <Stat value={monthYear.format(new Date(client.createdAt))} label="cliente da" small />
            </section>

            {client.history.length > 0 ? (
              <section className="bg-white px-6 py-4 shadow-[0_1px_3px_rgba(11,20,26,.08)]">
                <SectionTitle>Ultimi trattamenti</SectionTitle>
                <ul className="space-y-2">
                  {client.history.map((a) => (
                    <li key={a.id} className="flex items-baseline justify-between gap-3 text-[14px]">
                      <span className={cn("min-w-0 truncate", a.status === "CANCELLED" || a.status === "NO_SHOW" ? "text-[var(--wa-muted)] line-through" : "text-[var(--wa-text)]")}>
                        {a.services}
                      </span>
                      <span className="shrink-0 text-[12.5px] text-[var(--wa-muted)] first-letter:uppercase">{dayLabel(a.startTime)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {client.notes ? (
              <section className="bg-white px-6 py-4 shadow-[0_1px_3px_rgba(11,20,26,.08)]">
                <SectionTitle>Note</SectionTitle>
                <p className="text-[14px] whitespace-pre-wrap text-[var(--wa-text)]">{client.notes}</p>
              </section>
            ) : null}
          </>
        )}

        {info && info.media.length > 0 ? (
          <section className="bg-white px-6 py-4 shadow-[0_1px_3px_rgba(11,20,26,.08)]">
            <SectionTitle>Foto, vocali e documenti · {info.media.length}</SectionTitle>
            <div className="grid grid-cols-3 gap-1.5">
              {info.media.map((m) =>
                m.kind === "image" ? (
                  <button key={m.id} type="button" onClick={() => onOpenImage(m.url)} className="aspect-square overflow-hidden rounded-md bg-[#dfe5e7]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={m.url} alt="" loading="lazy" className="size-full object-cover" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
                  </button>
                ) : (
                  <a
                    key={m.id}
                    href={m.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex aspect-square flex-col items-center justify-center gap-1 rounded-md bg-[var(--wa-panel)] text-[11px] text-[var(--wa-muted)]"
                  >
                    {m.kind === "audio" ? <Mic className="size-5" /> : m.kind === "video" ? <Video className="size-5" /> : <FileText className="size-5" />}
                    {dayLabel(m.createdAt)}
                  </a>
                )
              )}
            </div>
          </section>
        ) : null}
      </div>
    </aside>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h4 className="mb-3 text-[14px] text-[var(--wa-muted)]">{children}</h4>;
}

function Stat({ value, label, small }: { value: string; label: string; small?: boolean }) {
  return (
    <div className="px-2">
      <p className={cn("text-[var(--wa-text)] first-letter:uppercase", small ? "text-[13.5px] leading-6" : "text-[18px]")}>{value}</p>
      <p className="text-[12px] text-[var(--wa-muted)]">{label}</p>
    </div>
  );
}

function PanelAction({ href, icon, label, internal }: { href: string; icon: React.ReactNode; label: string; internal?: boolean }) {
  const className =
    "flex w-24 flex-col items-center gap-1.5 rounded-lg border border-[var(--wa-border)] py-3 text-[13px] text-[var(--wa-accent)] hover:bg-[var(--wa-hover)]";
  return internal ? (
    <Link href={href} className={className}>
      {icon}
      {label}
    </Link>
  ) : (
    <a href={href} className={className}>
      {icon}
      {label}
    </a>
  );
}
