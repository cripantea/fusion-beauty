"use server";

import { appointmentInclude, toAppointmentDTO, type AppointmentDTO } from "@/app/dashboard/calendar/dto";
import { appointmentTotalPrice } from "@/lib/appointment-services";
import { findAppointmentsMissingConsent } from "@/lib/consents";
import { getTenantContext } from "@/lib/auth-context";
import { activeAutomationTriggers, getInactiveClients, getUpcomingBirthdays } from "@/lib/insights";
import { actionableRequestsWhere } from "@/lib/booking-proposals";
import { prisma } from "@/lib/prisma";
import { romeDayRange } from "@/lib/rome-time";
import { friendlyWhatsappError, whatsappMessageLabel } from "@/lib/whatsapp-errors";

/** Messaggio automatico (conferma, promemoria…) che WhatsApp non ha consegnato: da mandare a mano. */
export type FailedMessageDTO = {
  id: string;
  createdAt: Date;
  label: string;
  reason: string;
  body: string;
  phone: string;
  client: { id: string; name: string } | null;
};

const FAILED_MESSAGES_DAYS = 7;

async function getFailedMessages(tenantId: string): Promise<FailedMessageDTO[]> {
  const since = new Date(Date.now() - FAILED_MESSAGES_DAYS * 24 * 60 * 60 * 1000);
  const failed = await prisma.whatsappMessage.findMany({
    where: {
      tenantId,
      direction: "OUTBOUND",
      status: "FAILED",
      handledAt: null,
      createdAt: { gte: since },
      // Solo i messaggi automatici: quelli scritti a mano l'errore lo vedono già nella chat,
      // le campagne hanno il loro report.
      dedupeKey: { not: null },
      NOT: { dedupeKey: { startsWith: "campaign:" } },
    },
    orderBy: { createdAt: "desc" },
    take: 30,
    select: {
      id: true,
      createdAt: true,
      templateName: true,
      error: true,
      body: true,
      phone: true,
      client: { select: { id: true, firstName: true, lastName: true } },
    },
  });
  if (failed.length === 0) return [];

  // Se dopo il messaggio fallito alla cliente ne è arrivato un altro, il problema è superato.
  const delivered = await prisma.whatsappMessage.findMany({
    where: {
      tenantId,
      direction: "OUTBOUND",
      status: { in: ["SENT", "DELIVERED", "READ"] },
      phone: { in: [...new Set(failed.map((m) => m.phone))] },
      createdAt: { gte: failed[failed.length - 1].createdAt },
    },
    select: { phone: true, createdAt: true },
  });
  const lastDelivered = new Map<string, Date>();
  for (const m of delivered) {
    const current = lastDelivered.get(m.phone);
    if (!current || m.createdAt > current) lastDelivered.set(m.phone, m.createdAt);
  }

  return failed
    .filter((m) => {
      const after = lastDelivered.get(m.phone);
      return !after || after <= m.createdAt;
    })
    .map((m) => ({
      id: m.id,
      createdAt: m.createdAt,
      label: whatsappMessageLabel(m.templateName),
      reason: friendlyWhatsappError(m.error),
      body: m.body,
      phone: m.phone,
      client: m.client ? { id: m.client.id, name: `${m.client.firstName} ${m.client.lastName}`.trim() } : null,
    }));
}

/** "Fatto": il messaggio non partito è stato gestito a mano, sparisce dagli avvisi. */
export async function markFailedMessageHandled(messageId: string): Promise<{ success: boolean }> {
  const { tenantId } = await getTenantContext();
  const result = await prisma.whatsappMessage.updateMany({
    where: { id: messageId, tenantId, status: "FAILED" },
    data: { handledAt: new Date() },
  });
  return { success: result.count > 0 };
}


export type DashboardData = {
  appointments: AppointmentDTO[];
  completedToday: number;
  estimatedRevenueToday: number;
  collectedToday: number;
  newClientsToday: number;
  operatorsToday: number;
  totalClients: number;
  failedMessages: FailedMessageDTO[];
  followUp: {
    inactive: number;
    birthdays: number;
    tomorrowReminders: number;
    pendingRequests: number;
  };
};

export async function getDashboardData(): Promise<DashboardData> {
  const { tenantId, user } = await getTenantContext();
  const isAdmin = user.role === "ADMIN";
  const privateFilter = isAdmin ? {} : { isPrivate: false };
  // "Oggi" e "domani" del centro, in ora italiana.
  const { start, end } = romeDayRange();
  const { start: tomorrowStart, end: tomorrowEnd } = romeDayRange(new Date(), 1);

  const [
    appointments,
    collected,
    newClientsToday,
    totalClients,
    inactive,
    birthdays,
    tomorrowReminders,
    pendingRequests,
    automatic,
    failedMessages,
  ] = await Promise.all([
    prisma.appointment.findMany({
      where: { tenantId, startTime: { gte: start, lte: end } },
      orderBy: { startTime: "asc" },
      include: appointmentInclude,
    }),
    prisma.payment.aggregate({
      where: { tenantId, paidAt: { gte: start, lte: end }, ...privateFilter },
      _sum: { amount: true },
    }),
    prisma.client.count({ where: { tenantId, createdAt: { gte: start, lte: end } } }),
    prisma.client.count({ where: { tenantId } }),
    getInactiveClients(tenantId),
    getUpcomingBirthdays(tenantId, 7),
    prisma.appointment.count({
      where: {
        tenantId,
        startTime: { gte: tomorrowStart, lte: tomorrowEnd },
        status: { in: ["BOOKED", "CONFIRMED"] },
      },
    }),
    prisma.appointment.count({ where: actionableRequestsWhere(tenantId) }),
    activeAutomationTriggers(tenantId),
    getFailedMessages(tenantId),
  ]);

  const missingConsent = await findAppointmentsMissingConsent(tenantId, appointments);
  const dtos = appointments.map((appointment) => ({
    ...toAppointmentDTO(appointment),
    consentMissing: missingConsent.has(appointment.id),
  }));
  const billable = dtos.filter((appointment) =>
    ["BOOKED", "CONFIRMED", "COMPLETED"].includes(appointment.status)
  );
  const operatorIds = new Set(
    billable
      .flatMap((appointment) => appointment.services.map((service) => service.operator?.id))
      .filter((id): id is string => Boolean(id))
  );

  return {
    appointments: dtos,
    completedToday: dtos.filter((appointment) => appointment.status === "COMPLETED").length,
    estimatedRevenueToday: billable.reduce((sum, appointment) => sum + appointmentTotalPrice(appointment), 0),
    collectedToday: collected._sum.amount?.toNumber() ?? 0,
    newClientsToday,
    operatorsToday: operatorIds.size,
    totalClients,
    failedMessages,
    followUp: {
      inactive: inactive.length,
      birthdays: birthdays.length,
      // Con il promemoria automatico attivo non c'è niente da mandare a mano.
      tomorrowReminders: automatic.has("BEFORE_APPOINTMENT") ? 0 : tomorrowReminders,
      pendingRequests,
    },
  };
}
