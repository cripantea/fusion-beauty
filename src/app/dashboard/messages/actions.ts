"use server";

import { after } from "next/server";

import { assistantEnabled, pauseAssistant } from "@/lib/assistant";
import { appointmentServiceNames, extraServicesSelect } from "@/lib/appointment-services";
import { getTenantContext } from "@/lib/auth-context";
import { findClientIdByPhone } from "@/lib/client-phone";
import { normalizePhoneForWhatsapp } from "@/lib/format";
import { isFusionWaConfigured, listTemplates, markRead, sendReaction } from "@/lib/fusion-wa";
import { parseStoredSteps, walkSteps } from "@/lib/automations";
import { prisma } from "@/lib/prisma";
import { appointmentVars, sendWhatsappMedia, sendWhatsappTemplate, sendWhatsappText } from "@/lib/whatsapp";
import { publicFileUrl, refreshPublicFile, whatsappKind } from "@/lib/whatsapp-files";
import { renderVariables, TEMPLATE_VARIABLES } from "@/lib/whatsapp-shared";

const WINDOW_MS = 24 * 60 * 60 * 1000;

export type MediaKind = "image" | "audio" | "video" | "file";

export type ConversationDTO = {
  phone: string;
  clientId: string | null;
  /** Nome in rubrica (cliente), altrimenti il numero. */
  name: string;
  /** Nome del profilo WhatsApp, per i numeri non in rubrica ("~Giulia"). */
  profileName: string | null;
  lastMessage: string;
  lastAt: string;
  lastDirection: "INBOUND" | "OUTBOUND";
  lastStatus: "RECEIVED" | "SENT" | "DELIVERED" | "READ" | "FAILED";
  lastMedia: MediaKind | null;
  lastAutomatic: boolean;
  unread: number;
  pinned: boolean;
  archived: boolean;
  /** "Segna come da leggere": pallino verde senza numero. */
  markedUnread: boolean;
};

export type MessageDTO = {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  status: "RECEIVED" | "SENT" | "DELIVERED" | "READ" | "FAILED";
  body: string;
  templateName: string | null;
  /** Partito da solo (conferma, promemoria…), non scritto da qualcuno del centro. */
  automatic: boolean;
  /** Foto, vocale o file: indirizzo per aprirlo (passa da Fusion WA). */
  media: { kind: MediaKind; url: string; mime: string | null; name: string | null } | null;
  /** Messaggio citato con "Rispondi" (se è in questa chat). */
  replyTo: { id: string; direction: "INBOUND" | "OUTBOUND"; body: string; media: MediaKind | null } | null;
  /** Reazione della cliente (emoji). */
  reaction: string | null;
  /** Reazione del centro (emoji). */
  myReaction: string | null;
  /** Modificato dopo l'invio. */
  edited: boolean;
  /** Si può rispondere citandolo o reagire (ha un id WhatsApp). */
  canQuote: boolean;
  error: string | null;
  createdAt: string;
};

export type ThreadDTO = {
  messages: MessageDTO[];
  /** Testo libero consentito: la cliente ha scritto nelle ultime 24 ore. */
  windowOpen: boolean;
  /** Fino a quando si può scrivere liberamente (ISO), se la finestra è aperta. */
  windowEndsAt: string | null;
  /** Mancano meno di 3 ore alla chiusura: si avvisa sopra la barra di scrittura. */
  windowEndsSoon: boolean;
  /** Primo messaggio non letto all'apertura (per la riga "N messaggi non letti"). */
  firstUnreadId: string | null;
  unreadCount: number;
};

function mediaKind(type: string | null): MediaKind {
  if (type?.startsWith("image") || type === "sticker") return "image";
  if (type?.startsWith("audio")) return "audio";
  if (type?.startsWith("video")) return "video";
  return "file";
}

/** Tipo del messaggio anche senza file (es. vocali dello storico): dal testo segnaposto. */
function bodyMediaKind(body: string): MediaKind | null {
  if (body.startsWith("🎤")) return "audio";
  if (body.startsWith("📷")) return "image";
  if (body.startsWith("🎥")) return "video";
  if (body.startsWith("📄")) return "file";
  return null;
}

export async function getWhatsappStatus(): Promise<{ connected: boolean; phoneNumber: string | null }> {
  const { tenantId } = await getTenantContext();
  if (!isFusionWaConfigured()) return { connected: false, phoneNumber: null };
  const connection = await prisma.whatsappConnection.findUnique({ where: { tenantId }, select: { phoneNumber: true } });
  return { connected: Boolean(connection), phoneNumber: connection?.phoneNumber ?? null };
}

export async function getConversations(): Promise<ConversationDTO[]> {
  const { tenantId } = await getTenantContext();

  // Ultimo messaggio per numero, più i non letti.
  const [latest, chats] = await Promise.all([
    prisma.$queryRaw<
      {
        phone: string;
        body: string;
        direction: "INBOUND" | "OUTBOUND";
        status: ConversationDTO["lastStatus"];
        mediaType: string | null;
        mediaId: string | null;
        mediaKey: string | null;
        dedupeKey: string | null;
        createdAt: Date;
        clientId: string | null;
        unread: bigint;
      }[]
    >`
      SELECT DISTINCT ON (m.phone) m.phone, m.body, m.direction, m.status, m."mediaType", m."mediaId", m."mediaKey", m."dedupeKey", m."createdAt",
        (SELECT c."clientId" FROM whatsapp_messages c WHERE c."tenantId" = m."tenantId" AND c.phone = m.phone AND c."clientId" IS NOT NULL ORDER BY c."createdAt" DESC LIMIT 1) AS "clientId",
        (SELECT COUNT(*) FROM whatsapp_messages u WHERE u."tenantId" = m."tenantId" AND u.phone = m.phone AND u.direction = 'INBOUND' AND u."readAt" IS NULL) AS unread
      FROM whatsapp_messages m
      WHERE m."tenantId" = ${tenantId}
      ORDER BY m.phone, m."createdAt" DESC`,
    prisma.whatsappChat.findMany({ where: { tenantId } }),
  ]);

  const clientIds = latest.map((row) => row.clientId).filter((id): id is string => Boolean(id));
  const clients = await prisma.client.findMany({
    where: { tenantId, id: { in: clientIds } },
    select: { id: true, firstName: true, lastName: true },
  });
  const names = new Map(clients.map((c) => [c.id, `${c.firstName} ${c.lastName}`.trim()]));
  const states = new Map(chats.map((c) => [c.phone, c]));

  return latest
    .map((row) => {
      const state = states.get(row.phone);
      const name = row.clientId ? names.get(row.clientId) : undefined;
      return {
        phone: row.phone,
        clientId: row.clientId,
        name: name || `+${row.phone}`,
        profileName: name ? null : (state?.profileName ?? null),
        lastMessage: row.body,
        lastAt: row.createdAt.toISOString(),
        lastDirection: row.direction,
        lastStatus: row.status,
        lastMedia: row.mediaId || row.mediaKey ? mediaKind(row.mediaType) : bodyMediaKind(row.body),
        lastAutomatic: row.dedupeKey !== null,
        unread: Number(row.unread),
        pinned: Boolean(state?.pinnedAt),
        archived: Boolean(state?.archivedAt),
        markedUnread: Boolean(state?.markedUnreadAt),
      };
    })
    .sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

export async function getThread(phone: string): Promise<ThreadDTO> {
  const { tenantId } = await getTenantContext();
  const rows = await prisma.whatsappMessage.findMany({
    where: { tenantId, phone },
    orderBy: { createdAt: "desc" },
    take: 800,
  });
  const messages = rows.reverse();
  const unread = messages.filter((m) => m.direction === "INBOUND" && m.readAt === null);
  if (unread.length > 0) {
    await prisma.whatsappMessage.updateMany({
      where: { tenantId, phone, direction: "INBOUND", readAt: null },
      data: { readAt: new Date() },
    });
    // Spunte blu anche per la cliente, come quando si apre la chat sul telefono.
    const lastWamid = [...unread].reverse().find((m) => m.wamid)?.wamid;
    if (lastWamid) after(() => markRead(tenantId, lastWamid).then(() => undefined));
  }
  await prisma.whatsappChat.updateMany({ where: { tenantId, phone, markedUnreadAt: { not: null } }, data: { markedUnreadAt: null } });

  const byWamid = new Map(messages.filter((m) => m.wamid).map((m) => [m.wamid!, m]));
  const lastInbound = [...messages].reverse().find((m) => m.direction === "INBOUND");
  const windowEnds = lastInbound ? lastInbound.createdAt.getTime() + WINDOW_MS : 0;
  return {
    messages: messages.map((m) => {
      const quoted = m.replyToWamid ? byWamid.get(m.replyToWamid) : undefined;
      return {
        id: m.id,
        direction: m.direction,
        status: m.status,
        body: m.body,
        templateName: m.templateName,
        automatic: m.dedupeKey !== null,
        media:
          m.mediaId || m.mediaKey
            ? { kind: m.body.startsWith("📄") ? "file" : mediaKind(m.mediaType), url: `/api/whatsapp/media/${m.id}`, mime: m.mediaType, name: m.mediaName }
            : null,
        replyTo: quoted
          ? {
              id: quoted.id,
              direction: quoted.direction,
              body: quoted.body,
              media: quoted.mediaId || quoted.mediaKey ? mediaKind(quoted.mediaType) : bodyMediaKind(quoted.body),
            }
          : null,
        reaction: m.reaction,
        myReaction: m.myReaction,
        edited: m.edited,
        canQuote: Boolean(m.wamid) && m.status !== "FAILED",
        error: m.error,
        createdAt: m.createdAt.toISOString(),
      };
    }),
    windowOpen: windowEnds > Date.now(),
    windowEndsAt: windowEnds > Date.now() ? new Date(windowEnds).toISOString() : null,
    windowEndsSoon: windowEnds > Date.now() && windowEnds - Date.now() < 3 * 3600_000,
    firstUnreadId: unread[0]?.id ?? null,
    unreadCount: unread.length,
  };
}

export async function sendReply(
  phone: string,
  body: string,
  replyToId?: string | null
): Promise<{ success: true; message: MessageDTO } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();
  const text = body.trim();
  if (!text) return { success: false, error: "Scrivi un messaggio." };
  if (text.length > 4000) return { success: false, error: "Messaggio troppo lungo." };
  const quoted = replyToId
    ? await prisma.whatsappMessage.findFirst({
        where: { id: replyToId, tenantId, phone },
        select: { id: true, direction: true, body: true, wamid: true, mediaId: true, mediaKey: true, mediaType: true },
      })
    : null;
  const result = await sendWhatsappText(tenantId, { phone, body: text, replyToWamid: quoted?.wamid ?? null });
  // Ha risposto una persona: l'assistente si fa da parte in questa chat.
  if (assistantEnabled()) after(() => pauseAssistant(tenantId, normalizePhoneForWhatsapp(phone)));
  if (!result.ok) return { success: false, error: result.error };
  return {
    success: true,
    message: {
      id: result.messageId,
      direction: "OUTBOUND",
      status: "SENT",
      body: text,
      templateName: null,
      automatic: false,
      media: null,
      replyTo: quoted?.wamid
        ? {
            id: quoted.id,
            direction: quoted.direction,
            body: quoted.body,
            media: quoted.mediaId || quoted.mediaKey ? mediaKind(quoted.mediaType) : bodyMediaKind(quoted.body),
          }
        : null,
      reaction: null,
      myReaction: null,
      edited: false,
      canQuote: true,
      error: null,
      createdAt: new Date().toISOString(),
    },
  };
}

/** Reazione del centro a un messaggio (emoji vuota = la toglie), come tenendo premuto su WhatsApp. */
export async function reactToMessage(messageId: string, emoji: string): Promise<{ success: true } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();
  const value = emoji.trim();
  if (value.length > 16) return { success: false, error: "Reazione non valida." };
  const message = await prisma.whatsappMessage.findFirst({
    where: { id: messageId, tenantId },
    select: { id: true, phone: true, wamid: true, myReaction: true },
  });
  if (!message?.wamid) return { success: false, error: "A questo messaggio non si può reagire." };
  const next = value && value !== message.myReaction ? value : "";
  const result = await sendReaction(tenantId, message.phone, message.wamid, next);
  if (!result.ok) {
    const closed = /131047|re-engagement|24/i.test(result.error);
    return { success: false, error: closed ? "Sono passate più di 24 ore dall'ultimo messaggio: WhatsApp non permette di reagire." : result.error };
  }
  await prisma.whatsappMessage.update({ where: { id: message.id }, data: { myReaction: next || null } });
  return { success: true };
}

/** "Sta scrivendo…" per la cliente mentre si scrive la risposta (WhatsApp lo mostra fino a 25 secondi). */
export async function sendTyping(phone: string): Promise<void> {
  const { tenantId } = await getTenantContext();
  const last = await prisma.whatsappMessage.findFirst({
    where: { tenantId, phone, direction: "INBOUND", wamid: { not: null }, createdAt: { gte: new Date(Date.now() - WINDOW_MS) } },
    orderBy: { createdAt: "desc" },
    select: { wamid: true },
  });
  if (last?.wamid) await markRead(tenantId, last.wamid, { typing: true });
}

/** "Riprova" su un messaggio scritto a mano che non è partito: si rimanda lo stesso testo. */
export async function retryFailedMessage(messageId: string): Promise<{ success: true } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();
  const message = await prisma.whatsappMessage.findFirst({
    where: { id: messageId, tenantId, direction: "OUTBOUND", status: "FAILED" },
    select: {
      id: true,
      phone: true,
      body: true,
      clientId: true,
      templateName: true,
      mediaId: true,
      mediaKey: true,
      mediaType: true,
      mediaName: true,
      replyToWamid: true,
    },
  });
  if (!message) return { success: false, error: "Messaggio non trovato." };
  if (message.templateName || (message.mediaId && !message.mediaKey)) return { success: false, error: "Questo messaggio va rimandato dai messaggi pronti." };
  let result;
  if (message.mediaKey) {
    // File mandato da qui: si rimanda lo stesso file.
    const name = await refreshPublicFile(message.mediaKey);
    if (!name) return { success: false, error: "Il file non c'è più: mandalo di nuovo." };
    const mime = message.mediaType ?? "application/octet-stream";
    const voice = message.body.startsWith("🎤");
    const kind = voice ? "audio" : message.body.startsWith("📄") ? "document" : whatsappKind(mime);
    const caption = message.body.split(" · ").slice(1).join(" · ");
    result = await sendWhatsappMedia(tenantId, {
      phone: message.phone,
      mime,
      mediaKey: message.mediaKey,
      clientId: message.clientId,
      replyToWamid: message.replyToWamid,
      media: {
        type: kind,
        link: publicFileUrl(name),
        ...(kind === "document" ? { filename: message.mediaName ?? "documento" } : {}),
        ...(caption && kind !== "audio" ? { caption } : {}),
        ...(voice ? { voice: true } : {}),
      },
    });
  } else {
    result = await sendWhatsappText(tenantId, { phone: message.phone, body: message.body, clientId: message.clientId, replyToWamid: message.replyToWamid });
  }
  if (!result.ok) {
    // Resta solo il messaggio fallito di prima, senza un doppione.
    if (result.messageId) await prisma.whatsappMessage.deleteMany({ where: { id: result.messageId, tenantId } });
    return { success: false, error: result.error };
  }
  // Il nuovo invio prende il posto di quello fallito.
  await prisma.whatsappMessage.delete({ where: { id: message.id } });
  return { success: true };
}

/** Fissa in alto, archivia, segna come da leggere (come nel menu della chat su WhatsApp). */
export async function setChatState(
  phone: string,
  change: { pinned?: boolean; archived?: boolean; markedUnread?: boolean }
): Promise<{ success: true } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();
  const now = new Date();
  const data = {
    ...(change.pinned !== undefined ? { pinnedAt: change.pinned ? now : null } : {}),
    ...(change.archived !== undefined ? { archivedAt: change.archived ? now : null } : {}),
    ...(change.markedUnread !== undefined ? { markedUnreadAt: change.markedUnread ? now : null } : {}),
  };
  if (change.pinned) {
    const pinned = await prisma.whatsappChat.count({ where: { tenantId, pinnedAt: { not: null }, NOT: { phone } } });
    if (pinned >= 3) return { success: false, error: "Puoi fissare al massimo 3 chat, come su WhatsApp." };
  }
  await prisma.whatsappChat.upsert({
    where: { tenantId_phone: { tenantId, phone } },
    create: { tenantId, phone, ...data },
    update: data,
  });
  return { success: true };
}

export type ChatInfoDTO = {
  phone: string;
  profileName: string | null;
  client: {
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    notes: string | null;
    allergies: string | null;
    healthNotes: string | null;
    createdAt: string;
    visits: number;
    spent: number;
    lastVisit: string | null;
    upcoming: { id: string; startTime: string; services: string; operator: string | null; status: string }[];
    history: { id: string; startTime: string; services: string; status: string }[];
  } | null;
  media: { id: string; kind: MediaKind; url: string; createdAt: string }[];
};

/** Scheda accanto alla chat: chi è, prossimi appuntamenti, ultimi trattamenti, foto e file. */
export async function getChatInfo(phone: string): Promise<ChatInfoDTO> {
  const { tenantId } = await getTenantContext();
  const [chat, linked, media] = await Promise.all([
    prisma.whatsappChat.findUnique({ where: { tenantId_phone: { tenantId, phone } }, select: { profileName: true } }),
    prisma.whatsappMessage.findFirst({
      where: { tenantId, phone, clientId: { not: null } },
      orderBy: { createdAt: "desc" },
      select: { clientId: true },
    }),
    prisma.whatsappMessage.findMany({
      where: { tenantId, phone, OR: [{ mediaId: { not: null } }, { mediaKey: { not: null } }] },
      orderBy: { createdAt: "desc" },
      take: 24,
      select: { id: true, mediaType: true, body: true, createdAt: true },
    }),
  ]);
  const clientId = linked?.clientId ?? (await findClientIdByPhone(tenantId, phone));
  const now = new Date();
  const client = clientId
    ? await prisma.client.findFirst({
        where: { id: clientId, tenantId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          notes: true,
          allergies: true,
          healthNotes: true,
          createdAt: true,
        },
      })
    : null;

  let clientInfo: ChatInfoDTO["client"] = null;
  if (client) {
    const appointmentSelect = {
      id: true,
      startTime: true,
      status: true,
      service: { select: { name: true } },
      extraServices: extraServicesSelect,
      operator: { select: { firstName: true } },
    } as const;
    const [upcoming, history, visits, spent] = await Promise.all([
      prisma.appointment.findMany({
        where: { tenantId, clientId: client.id, startTime: { gte: now }, status: { in: ["BOOKED", "CONFIRMED"] } },
        orderBy: { startTime: "asc" },
        take: 3,
        select: appointmentSelect,
      }),
      prisma.appointment.findMany({
        where: { tenantId, clientId: client.id, startTime: { lt: now } },
        orderBy: { startTime: "desc" },
        take: 4,
        select: appointmentSelect,
      }),
      prisma.appointment.count({ where: { tenantId, clientId: client.id, status: "COMPLETED" } }),
      prisma.payment.aggregate({ where: { tenantId, clientId: client.id }, _sum: { amount: true } }),
    ]);
    clientInfo = {
      ...client,
      createdAt: client.createdAt.toISOString(),
      visits,
      spent: spent._sum.amount?.toNumber() ?? 0,
      lastVisit: history.find((a) => a.status === "COMPLETED")?.startTime.toISOString() ?? null,
      upcoming: upcoming.map((a) => ({
        id: a.id,
        startTime: a.startTime.toISOString(),
        services: appointmentServiceNames(a),
        operator: a.operator?.firstName ?? null,
        status: a.status,
      })),
      history: history.map((a) => ({ id: a.id, startTime: a.startTime.toISOString(), services: appointmentServiceNames(a), status: a.status })),
    };
  }

  return {
    phone,
    profileName: chat?.profileName ?? null,
    client: clientInfo,
    media: media.map((m) => ({ id: m.id, kind: m.body.startsWith("📄") ? ("file" as const) : mediaKind(m.mediaType), url: `/api/whatsapp/media/${m.id}`, createdAt: m.createdAt.toISOString() })),
  };
}

/** Numero non in rubrica appena salvato come cliente: la chat passa sotto il suo nome. */
export async function linkChatToClient(phone: string, clientId: string): Promise<{ success: true } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { id: true } });
  if (!client) return { success: false, error: "Cliente non trovata." };
  await prisma.whatsappMessage.updateMany({ where: { tenantId, phone, clientId: null }, data: { clientId } });
  return { success: true };
}

// ── Risposte rapide ("/" nella chat) ─────────────────────────────────────────

export type QuickReplyDTO = { id: string; shortcut: string; body: string };

export async function getQuickReplies(): Promise<QuickReplyDTO[]> {
  const { tenantId } = await getTenantContext();
  return prisma.quickReply.findMany({ where: { tenantId }, orderBy: { shortcut: "asc" }, select: { id: true, shortcut: true, body: true } });
}

export async function saveQuickReply(input: { id?: string; shortcut: string; body: string }): Promise<{ success: true } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();
  const shortcut = input.shortcut.trim().replace(/^\/+/, "").toLowerCase().replace(/\s+/g, "-");
  const body = input.body.trim();
  if (!/^[\p{L}\p{N}_-]{1,30}$/u.test(shortcut)) return { success: false, error: "La scorciatoia è una parola sola (es. orari)." };
  if (!body) return { success: false, error: "Scrivi il testo della risposta." };
  if (body.length > 4000) return { success: false, error: "Testo troppo lungo." };
  const clash = await prisma.quickReply.findFirst({ where: { tenantId, shortcut, NOT: input.id ? { id: input.id } : undefined }, select: { id: true } });
  if (clash) return { success: false, error: `Esiste già /${shortcut}.` };
  if (input.id) {
    const updated = await prisma.quickReply.updateMany({ where: { id: input.id, tenantId }, data: { shortcut, body } });
    if (updated.count === 0) return { success: false, error: "Risposta non trovata." };
  } else {
    await prisma.quickReply.create({ data: { tenantId, shortcut, body } });
  }
  return { success: true };
}

export async function deleteQuickReply(id: string): Promise<{ success: true }> {
  const { tenantId } = await getTenantContext();
  await prisma.quickReply.deleteMany({ where: { id, tenantId } });
  return { success: true };
}

/** Link per prenotare online da sola (dal menu 📎 della chat). */
export async function getBookingLink(): Promise<string> {
  const { tenantId } = await getTenantContext();
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { slug: true } });
  const base = (process.env.APP_BASE_URL ?? "https://beauty.fusionsoft.it").replace(/\/$/, "");
  return `${base}/embed/${tenant.slug}`;
}

/** Messaggi del gestionale non usati dalle automazioni: cosa va in ogni parte. */
const BUILT_IN_PARAMS: Record<string, string[]> = {
  proposta_orario: ["{{nome}}", "{{trattamento}}", "", ""],
  conferma_appuntamento: ["{{nome}}", "{{trattamento}}", "{{data}}", "{{ora}}"],
  richiesta_ricevuta: ["{{nome}}", "{{trattamento}}", "{{data}}", "{{ora}}"],
  promemoria_appuntamento: ["{{nome}}", "{{data}}", "{{ora}}", "{{trattamento}}"],
};

const BUILT_IN_HINTS: Record<string, string[]> = {
  proposta_orario: ["", "", "Giorno che proponi (es. giovedì 20 novembre)", "Ora che proponi (es. 15:30)"],
};

/** Senza indicazioni: si capisce dalla parola prima (…alle {{n}} → un'ora). */
function guessHint(body: string, n: number): string {
  const before = (body.split(`{{${n}}}`)[0] ?? "").trim().toLowerCase();
  const word = before.split(/\s+/).pop() ?? "";
  if (word === "alle" || word === "ore") return "Ora (es. 15:30)";
  if (["il", "di", "giorno", "per il", "dal", "al", "entro"].includes(word)) return "Giorno (es. giovedì 20 novembre)";
  if (word === "per") return "Trattamento (es. Pulizia viso)";
  if (word.startsWith("http") || word === "qui:" || word === "link:") return "Link";
  return "Cosa scrivere qui";
}

export type InboxTemplate = {
  name: string;
  language: string;
  body: string;
  variableCount: number;
  /** Valori già noti per ogni variabile (vuoto = da scrivere). */
  defaults: string[];
  /** Cosa va scritto in ogni variabile, se si sa (es. "Ora appuntamento (es. 15:30)"). */
  hints: string[];
};

/**
 * Messaggi pronti per la chat. Se un template è usato da un messaggio automatico,
 * le variabili con un significato noto (nome, centro, link…) si compilano da sole.
 */
export async function getApprovedTemplates(clientId?: string): Promise<{ success: true; templates: InboxTemplate[] } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();
  const result = await listTemplates(tenantId);
  if (!result.ok) return { success: false, error: result.error };

  const [automations, tenant, client, nextAppointment] = await Promise.all([
    prisma.automation.findMany({ where: { tenantId }, select: { steps: true } }),
    prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true, slug: true } }),
    clientId ? prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { firstName: true, lastName: true } }) : null,
    // Il prossimo appuntamento della cliente: trattamento, giorno e ora si compilano da soli.
    clientId
      ? prisma.appointment.findFirst({
          where: { tenantId, clientId, status: { in: ["BOOKED", "CONFIRMED"] }, startTime: { gte: new Date() } },
          orderBy: { startTime: "asc" },
          select: {
            startTime: true,
            service: { select: { name: true } },
            extraServices: extraServicesSelect,
            operator: { select: { firstName: true } },
          },
        })
      : null,
  ]);
  // Variabili già scelte nelle automazioni per lo stesso template.
  const mappings: { templateName: string; language: string; params: string[] }[] = [];
  for (const automation of automations) {
    walkSteps(parseStoredSteps(automation.steps), (step) => {
      if (step.type === "SEND_TEMPLATE" && step.templateName) mappings.push(step);
    });
  }
  const base = (process.env.APP_BASE_URL ?? "https://beauty.fusionsoft.it").replace(/\/$/, "");
  const known = {
    nome: client?.firstName ?? "",
    cognome: client?.lastName ?? "",
    centro: tenant.name,
    prenota: `${base}/embed/${tenant.slug}`,
    ...(nextAppointment ? appointmentVars(nextAppointment) : {}),
  };

  return {
    success: true,
    templates: result.templates
      .filter((t) => t.status === "APPROVED")
      .map((t) => {
        const mapping =
          mappings.find((a) => a.templateName === t.name && a.language === t.language)?.params ?? BUILT_IN_PARAMS[t.name] ?? [];
        const defaults = Array.from({ length: t.variableCount }, (_, i) => {
          const param = mapping[i] ?? (i === 0 ? "{{nome}}" : "");
          const filled = renderVariables(param, known);
          // Restano da scrivere le parti non note (es. {{data}} senza un appuntamento).
          return /\{\{/.test(filled) ? "" : filled;
        });
        const hints = Array.from({ length: t.variableCount }, (_, i) => {
          const custom = BUILT_IN_HINTS[t.name]?.[i];
          if (custom) return custom;
          const key = /^\{\{([a-z]+)\}\}$/.exec(mapping[i] ?? "")?.[1];
          return TEMPLATE_VARIABLES.find((v) => v.key === key)?.label ?? guessHint(t.body, i + 1);
        });
        return { name: t.name, language: t.language, body: t.body, variableCount: t.variableCount, defaults, hints };
      }),
  };
}

/** Template a una cliente o a un numero (l'unico modo per scrivere fuori dalle 24 ore). */
export async function sendTemplateMessage(input: {
  phone?: string;
  clientId?: string;
  templateName: string;
  language: string;
  params: string[];
}): Promise<{ success: true; phone: string } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();

  const client = input.clientId
    ? await prisma.client.findFirst({ where: { id: input.clientId, tenantId }, select: { id: true, firstName: true, lastName: true, phone: true } })
    : null;
  if (input.clientId && !client) return { success: false, error: "Cliente non trovata." };
  const phone = client?.phone ?? input.phone;
  if (!phone || phone.replace(/\D/g, "").length < 8) return { success: false, error: "Numero non valido." };

  const templates = await listTemplates(tenantId);
  if (!templates.ok) return { success: false, error: templates.error };
  const template = templates.templates.find((t) => t.name === input.templateName && t.language === input.language && t.status === "APPROVED");
  if (!template) return { success: false, error: "Template non approvato." };

  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } });
  const vars = { nome: client?.firstName ?? "", cognome: client?.lastName ?? "", centro: tenant.name };
  const params = Array.from({ length: template.variableCount }, (_, i) => renderVariables(input.params[i] ?? "", vars).trim() || "-");

  const result = await sendWhatsappTemplate(tenantId, {
    phone,
    clientId: client?.id,
    templateName: template.name,
    language: template.language,
    templateBody: template.body,
    params,
  });
  return result.ok ? { success: true, phone: normalizePhoneForWhatsapp(phone) } : { success: false, error: result.error };
}

export async function searchClientsForChat(query: string) {
  const { tenantId } = await getTenantContext();
  const q = query.trim();
  if (q.length < 2) return [];
  return prisma.client.findMany({
    where: {
      tenantId,
      OR: [
        { firstName: { contains: q, mode: "insensitive" } },
        { lastName: { contains: q, mode: "insensitive" } },
        { phone: { contains: q.replace(/\s/g, "") } },
      ],
    },
    select: { id: true, firstName: true, lastName: true, phone: true },
    take: 8,
  });
}
