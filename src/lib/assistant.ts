import { createHash, createHmac } from "node:crypto";

import { assistantClient } from "@/lib/assistant-kit/client";
import { signToken, verifyToken } from "@/lib/assistant-kit/sign";
import { findClientIdByPhone } from "@/lib/client-phone";
import { prisma } from "@/lib/prisma";

/**
 * Assistente AI (servizio esterno fusion-assistant). Tutto parte da
 * ASSISTANT_ENABLED: vuoto o "off" = spento e invisibile; "on" = per tutti i
 * centri; "salone-demo,altro-centro" = solo per quei centri.
 * Importato anche dal worker: niente "server-only".
 */

const APP_ID = "beauty";
/** Dopo la risposta di una persona l'assistente tace con quella cliente. */
const HUMAN_PAUSE_MINUTES = 120;
/** Un messaggio rimasto in coda troppo a lungo non riceve una risposta fuori tempo. */
const MAX_AGE_MS = 30 * 60_000;
export const ASSISTANT_QUEUE = "assistant";
export type AssistantJob = { tenantId: string; wamid: string };

export function assistantEnabled(slug?: string): boolean {
  const flag = (process.env.ASSISTANT_ENABLED ?? "").trim().toLowerCase();
  if (!flag || flag === "off" || !process.env.ASSISTANT_URL || (process.env.ASSISTANT_SECRET ?? "").length < 32) return false;
  if (flag === "on" || slug === undefined) return true;
  return flag.split(",").some((s) => s.trim() === slug.toLowerCase());
}

export async function assistantEnabledFor(tenantId: string): Promise<boolean> {
  if (!assistantEnabled()) return false;
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true, isActive: true } });
  return Boolean(tenant?.isActive && assistantEnabled(tenant.slug));
}

export const assistantSecret = () => process.env.ASSISTANT_SECRET ?? "";

export function assistantApi() {
  return assistantClient({ url: process.env.ASSISTANT_URL ?? "", appId: APP_ID, secret: assistantSecret() });
}

// ── Chi sta scrivendo ────────────────────────────────────────────────────────

/** Il permesso è firmato con una chiave che il servizio non conosce: può solo rimandarlo indietro. */
function tokenKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET mancante");
  return createHmac("sha256", secret).update("fusion-beauty:assistant-token").digest("hex");
}

export type AssistantClaims = { kind: "user"; tenantId: string; userId: string } | { kind: "public"; tenantId: string; phone: string };
export const createAssistantToken = (claims: AssistantClaims) => signToken(tokenKey(), claims);
export function readAssistantToken(token: string): AssistantClaims | null {
  let claims: Record<string, unknown> | null;
  try {
    claims = verifyToken(tokenKey(), token);
  } catch {
    return null;
  }
  if (!claims || typeof claims.tenantId !== "string") return null;
  if (claims.kind === "user" && typeof claims.userId === "string") return { kind: "user", tenantId: claims.tenantId, userId: claims.userId };
  if (claims.kind === "public" && typeof claims.phone === "string") return { kind: "public", tenantId: claims.tenantId, phone: claims.phone };
  return null;
}

export const assistantGroup = (role: string) => (role === "ADMIN" ? "titolare" : "operatrice");

// ── WhatsApp ─────────────────────────────────────────────────────────────────

/** Mette il messaggio in coda: risponde il worker, il webhook non aspetta. */
export async function enqueueAssistant(job: AssistantJob): Promise<void> {
  const { Queue } = await import("bullmq");
  const { redis } = await import("@/lib/redis");
  const holder = globalThis as unknown as { __assistantQueue?: InstanceType<typeof Queue<AssistantJob>> };
  const queue = (holder.__assistantQueue ??= new Queue<AssistantJob>(ASSISTANT_QUEUE, { connection: redis }));
  await queue.add("message", job, {
    // Stesso messaggio, un solo lavoro (webhook doppio, due automazioni).
    jobId: createHash("sha256").update(`${job.tenantId}:${job.wamid}`).digest("hex"),
    attempts: 3,
    backoff: { type: "exponential", delay: 5_000 },
    removeOnComplete: { age: 3 * 86_400 },
    removeOnFail: { age: 7 * 86_400 },
  });
}

/**
 * Messaggio appena arrivato: numeri autorizzati (staff) e, se il centro lo
 * vuole, chi non è ancora cliente. Le clienti passano dalle automazioni.
 * Restituisce true se è dello staff: niente automazioni da cliente.
 */
export async function routeToAssistant(tenantId: string, input: { phone: string; wamid: string; type?: string; clientId: string | null }): Promise<boolean> {
  try {
    if (!(await assistantEnabledFor(tenantId))) return false;
    const settings = await prisma.assistantSettings.findUnique({ where: { tenantId } });
    if (!settings?.whatsappEnabled) return false;
    const staff = await prisma.assistantNumber.findUnique({ where: { tenantId_phone: { tenantId, phone: input.phone } }, select: { id: true } });
    if (!staff && (input.clientId || !settings.answerNewContacts)) return false;
    if (isReadable(input.type)) await enqueueAssistant({ tenantId, wamid: input.wamid });
    return Boolean(staff);
  } catch (err) {
    // L'assistente non deve mai far perdere un messaggio o un'automazione.
    console.error("[assistente] messaggio non messo in coda:", err);
    return false;
  }
}
const isReadable = (type?: string) => type === "text" || type === "button" || type === "interactive";

/** Una persona del centro ha scritto alla cliente: l'assistente si fa da parte. */
export async function pauseAssistant(tenantId: string, phone: string): Promise<void> {
  try {
    if (!(await assistantEnabledFor(tenantId))) return;
    await assistantApi().pause(tenantId, { id: phone, group: "cliente" }, HUMAN_PAUSE_MINUTES);
  } catch (err) {
    console.error("[assistente] pausa non riuscita:", err);
  }
}

/** Numeri ammessi durante le prove (ASSISTANT_ONLY_PHONES); vuoto = tutti. */
function phoneAllowed(phone: string) {
  const only = (process.env.ASSISTANT_ONLY_PHONES ?? "").split(",").map((p) => p.replace(/\D/g, "")).filter(Boolean);
  return only.length === 0 || only.includes(phone);
}

/** Lavoro del worker: chiede la risposta al servizio e la manda su WhatsApp. */
export async function processAssistantJob({ tenantId, wamid }: AssistantJob): Promise<string> {
  if (!(await assistantEnabledFor(tenantId))) return "spento";
  const [settings, message, tenant] = await Promise.all([
    prisma.assistantSettings.findUnique({ where: { tenantId } }),
    prisma.whatsappMessage.findUnique({ where: { wamid } }),
    prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } }),
  ]);
  if (!settings?.whatsappEnabled) return "spento per questo centro";
  if (!message || message.tenantId !== tenantId || message.direction !== "INBOUND" || message.mediaType || !message.body.trim()) return "messaggio non adatto";
  if (Date.now() - message.createdAt.getTime() > MAX_AGE_MS) return "messaggio troppo vecchio";
  if (!phoneAllowed(message.phone)) return "numero non ammesso alle prove";

  const dedupeKey = `assistant:${wamid}`;
  const sent = await prisma.whatsappMessage.findUnique({ where: { tenantId_dedupeKey: { tenantId, dedupeKey } }, select: { id: true } });
  if (sent) return "già risposto";

  const staff = await prisma.assistantNumber.findUnique({
    where: { tenantId_phone: { tenantId, phone: message.phone } },
    include: { user: { select: { id: true, firstName: true, role: true, isActive: true, tenantId: true } } },
  });
  if (staff && (!staff.user.isActive || staff.user.tenantId !== tenantId)) return "account dello staff non attivo";
  const clientId = message.clientId ?? (await findClientIdByPhone(tenantId, message.phone));
  const client = !staff && clientId ? await prisma.client.findUnique({ where: { id: clientId }, select: { firstName: true } }) : null;

  const reply = await assistantApi().message({
    messageId: wamid,
    tenant: { id: tenantId, name: tenant.name },
    sender: staff
      ? { id: message.phone, group: assistantGroup(staff.user.role), name: staff.user.firstName, token: createAssistantToken({ kind: "user", tenantId, userId: staff.user.id }) }
      : { id: message.phone, group: "cliente", name: client?.firstName ?? null, token: createAssistantToken({ kind: "public", tenantId, phone: message.phone }) },
    text: message.body.slice(0, 4000),
    sentAt: message.createdAt.getTime(),
  });
  if (!reply.text) return reply.outcome;

  const { sendWhatsappText } = await import("@/lib/whatsapp");
  const outcome = await sendWhatsappText(tenantId, { phone: message.phone, clientId, body: reply.text, dedupeKey });
  return outcome.ok ? reply.outcome : `non inviato: ${outcome.error}`;
}
