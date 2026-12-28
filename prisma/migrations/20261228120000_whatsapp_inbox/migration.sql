-- Messaggi come WhatsApp: risposta citata, reazioni (della cliente e del centro), file mandati dal centro,
-- stato delle chat (fissata, archiviata, da leggere) e risposte rapide.
ALTER TABLE "whatsapp_messages" ADD COLUMN "replyToWamid" TEXT;
ALTER TABLE "whatsapp_messages" ADD COLUMN "reaction" TEXT;
ALTER TABLE "whatsapp_messages" ADD COLUMN "myReaction" TEXT;
ALTER TABLE "whatsapp_messages" ADD COLUMN "mediaKey" TEXT;
ALTER TABLE "whatsapp_messages" ADD COLUMN "mediaName" TEXT;

CREATE TABLE "whatsapp_chats" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "pinnedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "markedUnreadAt" TIMESTAMP(3),
    "profileName" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_chats_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "whatsapp_chats_tenantId_phone_key" ON "whatsapp_chats"("tenantId", "phone");
ALTER TABLE "whatsapp_chats" ADD CONSTRAINT "whatsapp_chats_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "quick_replies" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "shortcut" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quick_replies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "quick_replies_tenantId_shortcut_key" ON "quick_replies"("tenantId", "shortcut");
ALTER TABLE "quick_replies" ADD CONSTRAINT "quick_replies_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
