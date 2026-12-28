import type { NextRequest } from "next/server";

import { readPublicFile } from "@/lib/whatsapp-files";

/**
 * File mandato dalla chat, scaricato da Fusion WA per caricarlo su WhatsApp.
 * Pubblico ma con un nome casuale lungo 48 caratteri, e solo per le prime ore:
 * dopo, si vede solo da Messaggi (con l'accesso al gestionale).
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const file = await readPublicFile(name);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.bytes.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
    },
  });
}
