"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { getBaseUrl } from "@/lib/app-url";
import { appointmentServiceNames, extraServicesSelect } from "@/lib/appointment-services";
import { getTenantContext } from "@/lib/auth-context";
import { whatsappUrl } from "@/lib/format";
import { emptyStats, getClientStatsMap, INACTIVE_MONTHS, monthsAgoDate } from "@/lib/insights";
import { findClientIdByPhone } from "@/lib/client-phone";
import { prisma } from "@/lib/prisma";
import { triggerAutomations, triggerClientCreated } from "@/lib/automation-engine";
import { randomBytes } from "node:crypto";

import {
  clientFormSchema,
  quickClientSchema,
  type ClientFormValues,
  type QuickClientValues,
} from "./schema";

export type ClientDTO = {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  notes: string | null;
  /** "yyyy-MM-dd" (colonna DATE: nessun fuso orario). */
  dateOfBirth: string | null;
  taxCode: string | null;
  city: string | null;
  allergies: string | null;
  healthNotes: string | null;
  acquisitionSource: string | null;
  interests: string[];
  createdAt: Date;
};

export type ClientListItemDTO = ClientDTO & {
  lastAppointment: { date: Date; serviceName: string } | null;
  visits: number;
  totalSpent: number;
  /** Ultimo trattamento completato. */
  lastVisit: Date | null;
  /** Nessuna visita da oltre 6 mesi e nessun appuntamento futuro. */
  isInactive: boolean;
};

function toClientDTO(client: {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string | null;
  notes: string | null;
  dateOfBirth: Date | null;
  taxCode: string | null;
  city: string | null;
  allergies: string | null;
  healthNotes: string | null;
  acquisitionSource: string | null;
  interests: string[];
  createdAt: Date;
}): ClientDTO {
  return {
    id: client.id,
    firstName: client.firstName,
    lastName: client.lastName,
    phone: client.phone,
    email: client.email,
    notes: client.notes,
    dateOfBirth: client.dateOfBirth ? client.dateOfBirth.toISOString().slice(0, 10) : null,
    taxCode: client.taxCode,
    city: client.city,
    allergies: client.allergies,
    healthNotes: client.healthNotes,
    acquisitionSource: client.acquisitionSource,
    interests: client.interests,
    createdAt: client.createdAt,
  };
}

function normalizeOptional(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function parseDateOfBirth(value: string): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

function normalizeTaxCode(value: string): string | null {
  const trimmed = value.trim().toUpperCase();
  return trimmed ? trimmed : null;
}

export async function getClients(input?: {
  search?: string;
}): Promise<ClientListItemDTO[]> {
  const { tenantId } = await getTenantContext();
  const search = input?.search?.trim();

  // Telefono: si confrontano solo le cifre ("333 000 0001" trova "+39 333 0000001").
  const digits = search?.replace(/\D/g, "") ?? "";
  const phoneIds =
    digits.length >= 3
      ? (
          await prisma.$queryRaw<{ id: string }[]>`
            SELECT id FROM clients WHERE "tenantId" = ${tenantId} AND regexp_replace(phone, '[^0-9]', '', 'g') LIKE ${`%${digits}%`}`
        ).map((row) => row.id)
      : [];

  const clients = await prisma.client.findMany({
    where: {
      tenantId,
      ...(search && {
        OR: [
          { firstName: { contains: search, mode: "insensitive" as const } },
          { lastName: { contains: search, mode: "insensitive" as const } },
          { phone: { contains: search } },
          ...(phoneIds.length ? [{ id: { in: phoneIds } }] : []),
        ],
      }),
    },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    include: {
      appointments: {
        orderBy: { startTime: "desc" },
        take: 1,
        select: { startTime: true, service: { select: { name: true } }, extraServices: extraServicesSelect },
      },
    },
  });

  const [stats, upcoming] = await Promise.all([
    getClientStatsMap(tenantId),
    prisma.appointment.findMany({
      where: {
        tenantId,
        startTime: { gte: new Date() },
        status: { in: ["BOOKED", "CONFIRMED"] },
      },
      select: { clientId: true },
      distinct: ["clientId"],
    }),
  ]);
  const withUpcoming = new Set(upcoming.map((appointment) => appointment.clientId));
  const cutoff = monthsAgoDate(INACTIVE_MONTHS);

  return clients.map((client) => {
    const clientStats = stats.get(client.id) ?? emptyStats();
    return {
      ...toClientDTO(client),
      lastAppointment: client.appointments[0]
        ? {
            date: client.appointments[0].startTime,
            serviceName: appointmentServiceNames(client.appointments[0]),
          }
        : null,
      visits: clientStats.visits,
      totalSpent: clientStats.totalSpent,
      lastVisit: clientStats.lastVisit,
      isInactive:
        clientStats.lastVisit !== null &&
        clientStats.lastVisit < cutoff &&
        !withUpcoming.has(client.id),
    };
  });
}

export async function getClientById(id: string): Promise<ClientDTO | null> {
  const { tenantId } = await getTenantContext();

  const client = await prisma.client.findFirst({
    where: { id, tenantId },
  });

  return client ? toClientDTO(client) : null;
}

/** Un numero = una cliente: se c'è già (anche scritto diverso), si dice chi è invece di crearne un'altra. */
async function duplicateByPhone(tenantId: string, phone: string): Promise<string | null> {
  const existingId = await findClientIdByPhone(tenantId, phone);
  if (!existingId) return null;
  const existing = await prisma.client.findUnique({ where: { id: existingId }, select: { firstName: true, lastName: true } });
  return `Questo numero è già di ${`${existing?.firstName ?? ""} ${existing?.lastName ?? ""}`.trim()}: cercala in Clienti.`;
}

export type ClientActionResult =
  | { success: true; client: ClientDTO }
  | { success: false; error: string };

export async function createClient(
  values: ClientFormValues
): Promise<ClientActionResult> {
  const { tenantId } = await getTenantContext();

  const parsed = clientFormSchema.safeParse(values);
  if (!parsed.success) {
    return { success: false, error: "Controlla i dati inseriti." };
  }

  const duplicate = await duplicateByPhone(tenantId, parsed.data.phone);
  if (duplicate) return { success: false, error: duplicate };

  const client = await prisma.client.create({
    data: {
      tenantId,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      email: normalizeOptional(parsed.data.email),
      notes: normalizeOptional(parsed.data.notes),
      dateOfBirth: parseDateOfBirth(parsed.data.dateOfBirth),
      taxCode: normalizeTaxCode(parsed.data.taxCode),
      city: normalizeOptional(parsed.data.city),
      allergies: normalizeOptional(parsed.data.allergies),
      healthNotes: normalizeOptional(parsed.data.healthNotes),
    },
  });
  after(() => triggerClientCreated(tenantId, client.id));

  return { success: true, client: toClientDTO(client) };
}

export async function updateClient(
  id: string,
  values: ClientFormValues
): Promise<ClientActionResult> {
  const { tenantId } = await getTenantContext();

  const parsed = clientFormSchema.safeParse(values);
  if (!parsed.success) {
    return { success: false, error: "Controlla i dati inseriti." };
  }

  const result = await prisma.client.updateMany({
    where: { id, tenantId },
    data: {
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      email: normalizeOptional(parsed.data.email),
      notes: normalizeOptional(parsed.data.notes),
      dateOfBirth: parseDateOfBirth(parsed.data.dateOfBirth),
      taxCode: normalizeTaxCode(parsed.data.taxCode),
      city: normalizeOptional(parsed.data.city),
      allergies: normalizeOptional(parsed.data.allergies),
      healthNotes: normalizeOptional(parsed.data.healthNotes),
    },
  });

  if (result.count === 0) {
    return { success: false, error: "Cliente non trovato." };
  }

  const client = await prisma.client.findFirstOrThrow({ where: { id, tenantId } });
  return { success: true, client: toClientDTO(client) };
}

export type QuestionnaireLink = {
  url: string;
  whatsappUrl: string;
  /** Già inviato in automatico con WhatsApp Business (Fusion WA). */
  sentAutomatically?: boolean;
};

async function buildQuestionnaireLink(
  tenantId: string,
  client: { id: string; firstName: string; phone: string }
): Promise<QuestionnaireLink> {
  const [tenant, baseUrl] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } }),
    getBaseUrl(),
  ]);

  const token = randomBytes(24).toString("base64url");
  await prisma.clientQuestionnaire.create({
    data: { tenantId, clientId: client.id, token, sentAt: new Date() },
  });

  const url = `${baseUrl}/q/${token}`;
  const message =
    `Ciao ${client.firstName} 😊 Benvenuta da ${tenant.name}! ` +
    `Per prepararci al meglio al tuo arrivo, ti chiediamo un minuto per compilare questo breve questionario: ${url}`;

  return { url, whatsappUrl: whatsappUrl(client.phone, message) };
}

export type QuickClientResult =
  | { success: true; client: ClientDTO; questionnaire: QuestionnaireLink }
  | { success: false; error: string };

/** Crea la cliente con solo nome, cognome e telefono e prepara il link WhatsApp del questionario. */
export async function createQuickClient(values: QuickClientValues): Promise<QuickClientResult> {
  const { tenantId } = await getTenantContext();

  const parsed = quickClientSchema.safeParse(values);
  if (!parsed.success) {
    return { success: false, error: "Controlla nome, cognome e telefono." };
  }

  const duplicate = await duplicateByPhone(tenantId, parsed.data.phone);
  if (duplicate) return { success: false, error: duplicate };

  const client = await prisma.client.create({
    data: {
      tenantId,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
    },
  });

  const questionnaire = await buildQuestionnaireLink(tenantId, client);
  const sent = await triggerAutomations(tenantId, "QUESTIONNAIRE", {
    clientId: client.id,
    triggerKey: `questionnaire:${client.id}`,
    context: { vars: { link: questionnaire.url } },
  });
  after(() => triggerClientCreated(tenantId, client.id));
  return { success: true, client: toClientDTO(client), questionnaire: { ...questionnaire, sentAutomatically: sent.sent } };
}

export async function createQuestionnaireLink(
  clientId: string
): Promise<{ success: true; questionnaire: QuestionnaireLink } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();

  const client = await prisma.client.findFirst({
    where: { id: clientId, tenantId },
    select: { id: true, firstName: true, phone: true },
  });
  if (!client) {
    return { success: false, error: "Cliente non trovata." };
  }

  return { success: true, questionnaire: await buildQuestionnaireLink(tenantId, client) };
}

/** Segna (o toglie) "ha già lasciato la recensione su Google": niente più richieste di recensione. */
export async function setGoogleReviewLeft(
  clientId: string,
  left: boolean
): Promise<{ success: true; googleReviewAt: Date | null } | { success: false; error: string }> {
  const { tenantId } = await getTenantContext();
  const googleReviewAt = left ? new Date() : null;
  const updated = await prisma.client.updateMany({ where: { id: clientId, tenantId }, data: { googleReviewAt } });
  if (updated.count === 0) return { success: false, error: "Cliente non trovata." };
  return { success: true, googleReviewAt };
}

export type ClientDeletionSummary = {
  appointments: number;
  upcoming: number;
  payments: number;
  consents: number;
};

/** Cosa sparisce insieme alla cliente, da mostrare prima di confermare. */
export async function getClientDeletionSummary(
  clientId: string
): Promise<{ success: true; summary: ClientDeletionSummary } | { success: false; error: string }> {
  const { user, tenantId } = await getTenantContext();
  if (user.role !== "ADMIN") return { success: false, error: "Solo il titolare può eliminare una cliente." };

  const where = { clientId, tenantId };
  const [appointments, upcoming, payments, consents] = await Promise.all([
    prisma.appointment.count({ where }),
    prisma.appointment.count({
      where: { ...where, startTime: { gte: new Date() }, status: { in: ["BOOKED", "CONFIRMED"] } },
    }),
    prisma.payment.count({ where }),
    prisma.consentRecord.count({ where }),
  ]);
  return { success: true, summary: { appointments, upcoming, payments, consents } };
}

/**
 * Elimina la cliente e tutto ciò che è suo: appuntamenti, incassi, consensi
 * (con i PDF e le firme salvati), questionari, percorsi, risposte ai form.
 * Solo il titolare (ADMIN).
 */
export async function deleteClient(clientId: string): Promise<{ success: true } | { success: false; error: string }> {
  const { user, tenantId } = await getTenantContext();
  if (user.role !== "ADMIN") return { success: false, error: "Solo il titolare può eliminare una cliente." };

  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { id: true } });
  if (!client) return { success: false, error: "Cliente non trovata." };

  const files = await prisma.consentRecord.findMany({
    where: { clientId, tenantId },
    select: { pdfKey: true, signatureKey: true },
  });

  const where = { clientId, tenantId };
  await prisma.$transaction(async (tx) => {
    // Questi bloccano l'eliminazione (onDelete: Restrict): vanno tolti prima.
    await tx.consentRecord.deleteMany({ where });
    await tx.payment.deleteMany({ where });
    await tx.appointment.deleteMany({ where });
    // Il resto (questionari, percorsi, form, automazioni, campagne, link di pagamento) va via a cascata.
    await tx.client.delete({ where: { id: clientId } });
  });

  const keys = files.flatMap((f) => [f.pdfKey, f.signatureKey]).filter((k): k is string => Boolean(k));
  after(async () => {
    const { removeStorageFile } = await import("@/lib/storage");
    await Promise.allSettled(keys.map((key) => removeStorageFile(key)));
  });

  revalidatePath("/dashboard/clients");
  return { success: true };
}
