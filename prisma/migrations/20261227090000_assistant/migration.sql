-- Assistente AI: solo tabelle nuove, nessuna modifica a quelle esistenti.

-- CreateTable
CREATE TABLE "assistant_settings" (
    "tenantId" TEXT NOT NULL,
    "whatsappEnabled" BOOLEAN NOT NULL DEFAULT false,
    "answerNewContacts" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistant_settings_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "assistant_numbers" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_numbers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assistant_executions" (
    "key" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assistant_executions_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "assistant_numbers_userId_idx" ON "assistant_numbers"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "assistant_numbers_tenantId_phone_key" ON "assistant_numbers"("tenantId", "phone");

-- AddForeignKey
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_numbers" ADD CONSTRAINT "assistant_numbers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_numbers" ADD CONSTRAINT "assistant_numbers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

