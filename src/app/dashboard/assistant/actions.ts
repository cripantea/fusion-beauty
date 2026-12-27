"use server";
// assistente: ignora — queste funzioni governano l'assistente: non può usarle lui.

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { assistantApi, assistantEnabledFor, assistantGroup, createAssistantToken } from "@/lib/assistant";
import { requireTenantAdmin } from "@/lib/auth-context";
import { normalizePhoneForWhatsapp } from "@/lib/format";
import { prisma } from "@/lib/prisma";

type Result = { success: true } | { success: false; error: string };
const PATH = "/dashboard/assistant";
const UNREACHABLE = "L'assistente non risponde in questo momento. Riprova tra poco.";

/** Solo il titolare, e solo se l'assistente è attivo per questo centro. */
async function admin() {
  const context = await requireTenantAdmin();
  if (!(await assistantEnabledFor(context.tenantId))) throw new Error("Assistente non attivo");
  return context;
}

async function remote(call: () => Promise<unknown>): Promise<Result> {
  try {
    await call();
  } catch (err) {
    console.error("[assistente]", err);
    return { success: false, error: UNREACHABLE };
  }
  revalidatePath(PATH);
  return { success: true };
}

/** Chat nel gestionale: stesso assistente, con i permessi di chi è collegato. */
export async function askAssistant(text: string): Promise<{ success: true; reply: string } | { success: false; error: string }> {
  const { user, tenantId } = await admin();
  const parsed = z.string().trim().min(1).max(2000).safeParse(text);
  if (!parsed.success) return { success: false, error: "Scrivi un messaggio (al massimo 2000 caratteri)." };
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } });
  try {
    const reply = await assistantApi().message({
      messageId: `chat-${randomUUID()}`,
      tenant: { id: tenantId, name: tenant.name },
      sender: { id: `chat-${user.id}`, group: assistantGroup(user.role), name: user.firstName, token: createAssistantToken({ kind: "user", tenantId, userId: user.id }) },
      text: parsed.data,
    });
    return { success: true, reply: reply.text ?? "" };
  } catch (err) {
    console.error("[assistente] chat:", err);
    return { success: false, error: UNREACHABLE };
  }
}

export async function saveAssistantSettings(values: { whatsappEnabled: boolean; answerNewContacts: boolean }): Promise<Result> {
  const { tenantId } = await admin();
  const parsed = z.object({ whatsappEnabled: z.boolean(), answerNewContacts: z.boolean() }).safeParse(values);
  if (!parsed.success) return { success: false, error: "Dati non validi." };
  await prisma.assistantSettings.upsert({ where: { tenantId }, create: { tenantId, ...parsed.data }, update: parsed.data });
  revalidatePath(PATH);
  return { success: true };
}

export async function addAssistantNumber(values: { userId: string; phone: string }): Promise<Result> {
  const { tenantId } = await admin();
  const parsed = z.object({ userId: z.string().min(1), phone: z.string().trim().max(30) }).safeParse(values);
  const phone = parsed.success ? normalizePhoneForWhatsapp(parsed.data.phone) : "";
  if (!parsed.success || phone.length < 10 || phone.length > 15) return { success: false, error: "Scrivi un numero di telefono valido." };
  const user = await prisma.user.findFirst({ where: { id: parsed.data.userId, tenantId, isActive: true }, select: { id: true } });
  if (!user) return { success: false, error: "Persona non trovata." };
  const created = await prisma.assistantNumber.createMany({ data: { tenantId, userId: user.id, phone }, skipDuplicates: true });
  if (created.count === 0) return { success: false, error: "Questo numero è già autorizzato." };
  revalidatePath(PATH);
  return { success: true };
}

export async function removeAssistantNumber(id: string): Promise<Result> {
  const { tenantId } = await admin();
  await prisma.assistantNumber.deleteMany({ where: { id: String(id), tenantId } });
  revalidatePath(PATH);
  return { success: true };
}

export async function switchAssistantFunction(id: string, on: boolean): Promise<Result> {
  const { tenantId } = await admin();
  let ok = false;
  const result = await remote(async () => {
    ok = (await assistantApi().setSwitch(tenantId, String(id), on === true)).ok;
  });
  return result.success && !ok ? { success: false, error: "Questa funzione non si può accendere." } : result;
}

const answerSchema = z.object({
  questionId: z.string().max(100).optional(),
  when: z.string().trim().min(1).max(500),
  text: z.string().trim().min(1).max(1500),
  groups: z.array(z.enum(["cliente", "titolare", "operatrice"])).min(1),
});
export async function addAssistantAnswer(values: z.input<typeof answerSchema>): Promise<Result> {
  const { tenantId } = await admin();
  const parsed = answerSchema.safeParse(values);
  if (!parsed.success) return { success: false, error: "Scrivi la domanda, la risposta e a chi vale." };
  return remote(() => assistantApi().addAnswer({ tenantId, ...parsed.data }));
}

export async function removeAssistantAnswer(id: string): Promise<Result> {
  const { tenantId } = await admin();
  return remote(() => assistantApi().removeAnswer(tenantId, String(id)));
}

export async function dismissAssistantQuestion(id: string): Promise<Result> {
  const { tenantId } = await admin();
  return remote(() => assistantApi().dismissQuestion(tenantId, String(id)));
}
