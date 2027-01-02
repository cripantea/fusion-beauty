-- File ricevuti copiati nel nostro archivio (tentativi) e messaggi modificati.
ALTER TABLE "whatsapp_messages" ADD COLUMN "edited" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "whatsapp_messages" ADD COLUMN "mediaAttempts" INTEGER NOT NULL DEFAULT 0;

-- Storico: i segnaposto dei file mai arrivati hanno un'etichetta leggibile.
UPDATE "whatsapp_messages" SET "body" = '📎 Foto o file dallo storico (WhatsApp non l''ha inviato)'
WHERE "body" = '[Messaggio media_placeholder]' AND "mediaId" IS NULL;

-- Modifiche fatte dal telefono nello storico già salvato: testo nuovo sull'originale.
UPDATE "whatsapp_messages" m
SET "body" = e.body, "edited" = true
FROM (
  SELECT c."tenantId", msg -> 'edit' ->> 'original_message_id' AS original, msg -> 'edit' -> 'message' -> 'text' ->> 'body' AS body
  FROM "whatsapp_history_chunks" c
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.payload) = 'array' THEN c.payload ELSE '[]'::jsonb END) blk
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(blk -> 'threads', '[]'::jsonb)) th
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(th -> 'messages', '[]'::jsonb)) msg
  WHERE msg ->> 'type' = 'edit'
) e
WHERE m."tenantId" = e."tenantId" AND m."wamid" = e.original AND e.body IS NOT NULL AND e.body <> '';

-- Le modifiche salvate come messaggi a sé ("[Messaggio edit]") non sono messaggi: si tolgono.
DELETE FROM "whatsapp_messages" WHERE "body" = '[Messaggio edit]';
