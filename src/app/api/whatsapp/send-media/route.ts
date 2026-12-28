import { after, type NextRequest } from "next/server";

import { assistantEnabled, pauseAssistant } from "@/lib/assistant";

import { getTenantContext, TenantContextError } from "@/lib/auth-context";
import { normalizePhoneForWhatsapp } from "@/lib/format";
import { prisma } from "@/lib/prisma";
import { sendWhatsappMedia } from "@/lib/whatsapp";
import { MAX_FILE_BYTES, MAX_IMAGE_BYTES, publicFileUrl, saveOutgoingFile, whatsappKind } from "@/lib/whatsapp-files";

/**
 * Foto, video, vocale o documento dalla chat di Messaggi (multipart: phone, file,
 * caption, replyToId, voice, document). Il file resta nel nostro archivio e Fusion WA lo
 * carica su WhatsApp da un indirizzo temporaneo.
 */
export async function POST(request: NextRequest) {
  let tenantId: string;
  try {
    ({ tenantId } = await getTenantContext());
  } catch (error) {
    if (error instanceof TenantContextError) return Response.json({ success: false, error: "Accesso non consentito." }, { status: 403 });
    throw error;
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ success: false, error: "File non ricevuto." }, { status: 400 });
  }

  const file = form.get("file");
  const phone = normalizePhoneForWhatsapp(String(form.get("phone") ?? ""));
  const caption = String(form.get("caption") ?? "").trim().slice(0, 1024);
  const replyToId = String(form.get("replyToId") ?? "");
  const voice = form.get("voice") === "1";
  // "Documento" dal menu: anche una foto arriva come file, senza perdere qualità.
  const asDocument = !voice && form.get("document") === "1";
  if (!(file instanceof File) || file.size === 0) return Response.json({ success: false, error: "File vuoto." }, { status: 400 });
  if (phone.length < 8) return Response.json({ success: false, error: "Numero non valido." }, { status: 400 });

  const mime = (file.type || "application/octet-stream").split(";")[0]!.trim().toLowerCase();
  const kind = voice ? "audio" : asDocument ? "document" : whatsappKind(mime);
  if (voice && mime !== "audio/ogg") return Response.json({ success: false, error: "Formato del vocale non valido." }, { status: 400 });
  if (file.size > MAX_FILE_BYTES) {
    return Response.json({ success: false, error: "Il file supera i 16 MB, il massimo che WhatsApp accetta da qui." }, { status: 413 });
  }
  if (kind === "image" && file.size > MAX_IMAGE_BYTES) {
    return Response.json({ success: false, error: "La foto supera i 5 MB: mandala come documento." }, { status: 413 });
  }

  const quoted = replyToId
    ? await prisma.whatsappMessage.findFirst({ where: { id: replyToId, tenantId, phone }, select: { wamid: true } })
    : null;

  const filename = file.name && file.name !== "blob" ? file.name.slice(0, 200) : null;
  const stored = await saveOutgoingFile(Buffer.from(await file.arrayBuffer()), mime, filename);
  const result = await sendWhatsappMedia(tenantId, {
    phone,
    mime,
    mediaKey: stored.key,
    replyToWamid: quoted?.wamid ?? null,
    media: {
      type: kind,
      link: publicFileUrl(stored.name),
      ...(kind === "document" ? { filename: filename ?? `documento.${stored.name.split(".").pop()}` } : {}),
      ...(caption && kind !== "audio" ? { caption } : {}),
      ...(voice ? { voice: true } : {}),
    },
  });

  // Ha risposto una persona: l'assistente si fa da parte in questa chat.
  if (assistantEnabled()) after(() => pauseAssistant(tenantId, phone));
  if (!result.ok) return Response.json({ success: false, error: result.error, messageId: result.messageId ?? null });
  return Response.json({ success: true, messageId: result.messageId });
}
