-- Messaggio automatico non partito già gestito a mano: non compare più tra gli avvisi della pagina Oggi.
ALTER TABLE "whatsapp_messages" ADD COLUMN "handledAt" TIMESTAMP(3);
