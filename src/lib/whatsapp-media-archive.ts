import "server-only";

import { fetchMedia } from "@/lib/fusion-wa";
import { prisma } from "@/lib/prisma";
import { saveIncomingFile } from "@/lib/whatsapp-files";

/**
 * Foto, vocali, video e documenti ricevuti: Meta li tiene circa 30 giorni, quindi
 * appena arrivano si copiano nel nostro archivio (mediaKey) e da lì si aprono per
 * sempre. Gira dopo ogni webhook (after) nel processo dell'app, che ha l'archivio;
 * i file che non si scaricano si riprovano al giro dopo, al massimo MAX_ATTEMPTS volte.
 */

const MAX_ATTEMPTS = 5;
let running: Promise<number> | null = null;

export function archivePendingMedia(limit = 20): Promise<number> {
  if (running) return running;
  running = archiveBatch(limit).finally(() => {
    running = null;
  });
  return running;
}

async function archiveBatch(limit: number): Promise<number> {
  const pending = await prisma.whatsappMessage.findMany({
    where: { mediaId: { not: null }, mediaKey: null, mediaAttempts: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: "desc" },
    select: { id: true, tenantId: true, mediaId: true, mediaName: true },
    take: limit,
  });
  let saved = 0;
  for (const m of pending) {
    if (await archiveMessageMedia(m)) saved++;
  }
  return saved;
}

/** Scarica il file di un messaggio e lo salva; false se Meta/Fusion WA non l'hanno dato. */
export async function archiveMessageMedia(m: { id: string; tenantId: string; mediaId: string | null; mediaName: string | null }): Promise<boolean> {
  if (!m.mediaId) return false;
  const res = await fetchMedia(m.tenantId, m.mediaId);
  if (!res?.ok) {
    await prisma.whatsappMessage.update({ where: { id: m.id }, data: { mediaAttempts: { increment: 1 } } });
    return false;
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  await storeMessageFile(m.id, bytes, res.headers.get("content-type"), m.mediaName);
  return true;
}

/** Salva i byte già scaricati (es. quando qualcuno apre il file prima dell'archivio). */
export async function storeMessageFile(messageId: string, bytes: Buffer, contentType: string | null, name: string | null) {
  const mime = (contentType ?? "").split(";")[0]!.trim().toLowerCase() || "application/octet-stream";
  const key = await saveIncomingFile(bytes, mime, name);
  await prisma.whatsappMessage.update({ where: { id: messageId }, data: { mediaKey: key, mediaType: mime } });
}
