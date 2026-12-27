import { notFound } from "next/navigation";

import { assistantApi, assistantEnabledFor } from "@/lib/assistant";
import { requireTenantAdmin } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";

import { AssistantManager } from "./assistant-manager";

export default async function AssistantPage() {
  const { user, tenantId } = await requireTenantAdmin();
  if (!(await assistantEnabledFor(tenantId))) notFound();

  const api = assistantApi();
  const [settings, numbers, staff, whatsapp, remote] = await Promise.all([
    prisma.assistantSettings.findUnique({ where: { tenantId } }),
    prisma.assistantNumber.findMany({ where: { tenantId }, include: { user: { select: { firstName: true, lastName: true, role: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.user.findMany({ where: { tenantId, isActive: true }, select: { id: true, firstName: true, lastName: true, role: true }, orderBy: { firstName: "asc" } }),
    prisma.whatsappConnection.count({ where: { tenantId } }),
    Promise.all([api.functions(tenantId), api.questions(tenantId), api.answers(tenantId)]).catch((err: unknown) => {
      console.error("[assistente] pagina:", err);
      return null;
    }),
  ]);
  const [functions, questions, answers] = remote ?? [[], [], []];

  return (
    <AssistantManager
      firstName={user.firstName}
      reachable={remote !== null}
      whatsappConnected={whatsapp > 0}
      settings={{ whatsappEnabled: settings?.whatsappEnabled ?? false, answerNewContacts: settings?.answerNewContacts ?? false }}
      numbers={numbers.map((n) => ({ id: n.id, phone: n.phone, name: `${n.user.firstName} ${n.user.lastName}`.trim(), isAdmin: n.user.role === "ADMIN" }))}
      staff={staff.map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}`.trim(), isAdmin: s.role === "ADMIN" }))}
      functions={functions}
      questions={questions.filter((q) => q.status === "open" && q.reason !== "guasto").reverse()}
      answers={[...answers].reverse()}
    />
  );
}
