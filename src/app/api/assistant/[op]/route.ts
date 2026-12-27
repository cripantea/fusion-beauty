import { catalog, registry } from "@/generated/assistant/catalog";
import { Prisma } from "@/generated/prisma/client";
import { assistantEnabled, assistantEnabledFor, assistantSecret, readAssistantToken } from "@/lib/assistant";
import type { Identity, Result } from "@/lib/assistant-kit/connector";
import { runAsUser } from "@/lib/assistant-kit/context";
import type { Scan } from "@/lib/assistant-kit/scan";
import { createAssistantHandler } from "@/lib/assistant-kit/server";
import { findClientIdByPhone } from "@/lib/client-phone";
import { prisma } from "@/lib/prisma";

/** Porta del servizio Assistente AI: solo richieste firmate. Con ASSISTANT_ENABLED spento risponde 404. */
export const maxDuration = 60;

async function identity(token: string): Promise<Identity | null> {
  const claims = readAssistantToken(token);
  if (!claims || !(await assistantEnabledFor(claims.tenantId))) return null;
  const { tenantId } = claims;

  if (claims.kind === "user") {
    const user = await prisma.user.findUnique({ where: { id: claims.userId }, select: { id: true, isActive: true, tenantId: true, role: true } });
    if (!user?.isActive || user.tenantId !== tenantId || user.role === "SUPER_ADMIN") return null;
    return { kind: "user", tenantId, fullData: user.role === "ADMIN", bind: {}, run: (fn) => runAsUser(user.id, fn) };
  }

  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { slug: true } });
  const clientId = await findClientIdByPhone(tenantId, claims.phone);
  const client = clientId ? await prisma.client.findUnique({ where: { id: clientId }, select: { firstName: true, lastName: true } }) : null;
  return {
    kind: "public",
    tenantId,
    fullData: false,
    // Numero e centro non li sceglie chi scrive; il nome neppure, se è già cliente.
    bind: { slug: tenant.slug, tenantId, phone: `+${claims.phone}`, ...(client?.firstName && client.lastName ? { firstName: client.firstName, lastName: client.lastName } : {}) },
    run: (fn) => fn(),
  };
}

let handler: ReturnType<typeof createAssistantHandler> | null = null;

export async function POST(request: Request, { params }: RouteContext<"/api/assistant/[op]">) {
  if (!assistantEnabled()) return new Response(null, { status: 404 });
  handler ??= createAssistantHandler({
    secret: assistantSecret(),
    scan: catalog as Scan,
    registry,
    prisma,
    identity,
    executions: {
      async begin(key, tenantId) {
        const created = await prisma.assistantExecution.createMany({ data: { key, tenantId }, skipDuplicates: true });
        if (created.count === 1) return "new";
        const row = await prisma.assistantExecution.findUnique({ where: { key } });
        return { result: row?.tenantId === tenantId ? (row.result as Result | null) : null };
      },
      async finish(key, result) {
        await prisma.assistantExecution.update({ where: { key }, data: { result: result as Prisma.InputJsonValue } });
      },
    },
  });
  return handler(request, (await params).op);
}
