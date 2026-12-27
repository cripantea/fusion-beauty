import { PageTransition } from "@/components/ui/page-transition";
import { assistantEnabled } from "@/lib/assistant";
import { getAuthContext } from "@/lib/auth-context";
import { FusionSupport } from "@/lib/fusion-kit";
import { actionableRequestsWhere } from "@/lib/booking-proposals";
import { prisma } from "@/lib/prisma";

import { DashboardSidebar } from "./dashboard-sidebar";
import { DashboardTopbar } from "./dashboard-topbar";

export default async function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  const { user } = await getAuthContext();

  const [tenant, pendingRequests, unreadMessages, stripe] = user.tenantId
    ? await Promise.all([
        prisma.tenant.findUnique({ where: { id: user.tenantId }, select: { name: true, slug: true, paymentsEnabled: true, consentsEnabled: true } }),
        prisma.appointment.count({ where: actionableRequestsWhere(user.tenantId) }),
        prisma.whatsappMessage.count({
          where: { tenantId: user.tenantId, direction: "INBOUND", readAt: null },
        }),
        prisma.tenantIntegration.count({ where: { tenantId: user.tenantId, type: "STRIPE", isEnabled: true } }),
      ])
    : [null, 0, 0, 0];

  const isAdmin = user.role === "ADMIN";

  return (
    <div className="flex min-h-screen w-full flex-1 bg-background">
      <DashboardSidebar
        hasTenant={Boolean(user.tenantId)}
        isAdmin={isAdmin}
        pendingRequests={pendingRequests}
        unreadMessages={unreadMessages}
        paymentsEnabled={tenant?.paymentsEnabled ?? false}
        onlinePayments={stripe > 0}
        consentsEnabled={tenant?.consentsEnabled ?? true}
        assistantEnabled={Boolean(tenant && assistantEnabled(tenant.slug))}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardTopbar
          firstName={user.firstName}
          lastName={user.lastName}
          role={user.role}
          tenantName={tenant?.name ?? null}
        />
        <PageTransition>
          <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8">{children}</main>
          <footer className="border-t border-border px-8 py-4 text-center font-mono text-xs text-muted-foreground print:hidden">
            © {new Date().getFullYear()} Fusion Beauty
          </footer>
        </PageTransition>
      </div>
      {/* Su mobile in basso c'è la barra di navigazione: il pulsante Assistenza sta sopra. */}
      <FusionSupport
        offset={64}
        user={{ id: user.id, email: user.email, name: `${user.firstName} ${user.lastName}`.trim(), role: user.role, tenantId: user.tenantId, tenantName: tenant?.name ?? null }}
      />
    </div>
  );
}
