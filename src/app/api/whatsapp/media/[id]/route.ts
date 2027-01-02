import type { NextRequest } from "next/server";

import { getTenantContext, TenantContextError } from "@/lib/auth-context";
import { fetchMedia } from "@/lib/fusion-wa";
import { prisma } from "@/lib/prisma";
import { readStorageFile } from "@/lib/storage";
import { extensionFor, isStoredKey } from "@/lib/whatsapp-files";
import { storeMessageFile } from "@/lib/whatsapp-media-archive";

/** Si aprono nel browser solo i tipi innocui; il resto (es. una pagina html mandata come documento) si scarica. */
const INLINE_SAFE = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|3gpp|quicktime)|audio\/[\w.+-]+|application\/pdf|text\/plain)$/;

function safeType(mime: string | null) {
  const base = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  return INLINE_SAFE.test(base) ? (mime ?? base) : null;
}

/**
 * Foto, vocale, video o documento di un messaggio WhatsApp, per vederlo in Messaggi.
 * Stanno nel nostro archivio (mandati da qui o ricevuti e già copiati). Un file ricevuto non
 * ancora copiato si prende da Meta tramite Fusion WA e si salva subito: Meta lo tiene circa 30 giorni.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let tenantId: string;
  try {
    ({ tenantId } = await getTenantContext());
  } catch (error) {
    if (error instanceof TenantContextError) return new Response("Forbidden", { status: 403 });
    throw error;
  }

  const { id } = await params;
  const message = await prisma.whatsappMessage.findFirst({
    where: { id, tenantId },
    select: { mediaId: true, mediaKey: true, mediaType: true, mediaName: true },
  });
  if (!message?.mediaId && !message?.mediaKey) return new Response("Not found", { status: 404 });

  const filename = message.mediaName ?? `whatsapp.${extensionFor(message.mediaType ?? "", null)}`;
  const dispositionFor = (mime: string | null) =>
    `${request.nextUrl.searchParams.has("download") || !safeType(mime) ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(filename)}`;

  if (message.mediaKey && isStoredKey(message.mediaKey)) {
    let bytes: Buffer;
    try {
      bytes = await readStorageFile(message.mediaKey);
    } catch {
      return new Response("Not found", { status: 404 });
    }
    const headers = {
      "Content-Type": safeType(message.mediaType) ?? "application/octet-stream",
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      "Content-Disposition": dispositionFor(message.mediaType),
    };
    // Safari chiede i video a pezzi (Range): senza 206 non li riproduce.
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (range && (range[1] || range[2])) {
      const size = bytes.byteLength;
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      }
      return new Response(new Uint8Array(bytes.subarray(start, end + 1)), {
        status: 206,
        headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
      });
    }
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Length": String(bytes.byteLength) } });
  }

  const upstream = await fetchMedia(tenantId, message.mediaId!);
  if (!upstream?.ok || !upstream.body) return new Response("Media unavailable", { status: upstream?.status === 415 ? 415 : 502 });

  const upstreamType = upstream.headers.get("content-type");
  const bytes = Buffer.from(await upstream.arrayBuffer());
  await storeMessageFile(id, bytes, upstreamType, message.mediaName).catch((err) => console.error("[whatsapp media] file non salvato:", err));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": safeType(upstreamType) ?? "application/octet-stream",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": dispositionFor(upstreamType),
    },
  });
}
