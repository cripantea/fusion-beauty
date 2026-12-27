import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { assistantUserId } from "@/lib/assistant-kit/context";
import { prisma } from "@/lib/prisma";
import { SESSION_COOKIE_NAME, verifySessionToken, type SessionRole } from "@/lib/auth/session";

export type AuthenticatedUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: SessionRole;
  tenantId: string | null;
};

/**
 * Returns the currently authenticated user, re-validated against the database
 * (not just the JWT claims) so a deactivated user/tenant is caught immediately.
 * Redirects to /login when there is no valid session.
 */
export async function getAuthContext(): Promise<{ user: AuthenticatedUser }> {
  // Richiesta dell'assistente AI: chi scrive è già stato riconosciuto (api/assistant),
  // e tutti i controlli qui sotto valgono anche per lui.
  const assistantUser = assistantUserId();
  let payload: { sub: string; iat?: number } | null;
  if (assistantUser) {
    payload = { sub: assistantUser, iat: Math.floor(Date.now() / 1000) };
  } else {
    const store = await cookies();
    const token = store.get(SESSION_COOKIE_NAME)?.value;
    payload = token ? await verifySessionToken(token) : null;
  }

  if (!payload) {
    redirect("/login");
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    include: { tenant: { select: { isActive: true } } },
  });

  if (!user || !user.isActive) {
    redirect("/login");
  }

  // "Esci ovunque" da Fusion Control: le sessioni nate prima non valgono più.
  if (user.sessionsRevokedAt && user.sessionsRevokedAt.getTime() > (payload.iat ?? 0) * 1000) {
    redirect("/login");
  }

  if (user.tenant && !user.tenant.isActive) {
    redirect("/login");
  }

  return {
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      tenantId: user.tenantId,
    },
  };
}

export class TenantContextError extends Error {
  constructor(message = "Nessun tenant associato all'utente corrente.") {
    super(message);
    this.name = "TenantContextError";
  }
}

/**
 * Like getAuthContext(), but also guarantees a tenantId is available —
 * the shape every tenant-scoped query/action should depend on.
 * Throws for a SUPER_ADMIN with no tenant selected (there is nothing to
 * redirect to yet since tenant impersonation isn't implemented).
 */
export async function getTenantContext(): Promise<{
  user: AuthenticatedUser;
  tenantId: string;
}> {
  const { user } = await getAuthContext();

  if (!user.tenantId) {
    throw new TenantContextError();
  }

  return { user, tenantId: user.tenantId };
}

/** Redirects non-SUPER_ADMIN users to /dashboard. */
export async function requireSuperAdmin(): Promise<{ user: AuthenticatedUser }> {
  const { user } = await getAuthContext();

  if (user.role !== "SUPER_ADMIN") {
    redirect("/dashboard");
  }

  return { user };
}

/** Like getTenantContext(), but also redirects OPERATOR users to /dashboard. */
export async function requireTenantAdmin(): Promise<{
  user: AuthenticatedUser;
  tenantId: string;
}> {
  const { user, tenantId } = await getTenantContext();

  if (user.role !== "ADMIN") {
    redirect("/dashboard");
  }

  return { user, tenantId };
}
