import "server-only";

import { randomBytes } from "node:crypto";
import { stat, utimes } from "node:fs/promises";

import { readStorageFile, storagePath, writeStorageFile } from "@/lib/storage";

/**
 * File mandati dalla chat (foto, vocali, video, documenti). Restano nell'archivio
 * del gestionale: in chat si vedono anche dopo i 30 giorni in cui Meta li tiene.
 * Per l'invio Fusion WA li scarica da un indirizzo pubblico con un nome casuale,
 * valido solo per poco tempo (PUBLIC_TTL_MS).
 */

const PREFIX = "wa-out";
const PUBLIC_TTL_MS = 2 * 60 * 60 * 1000;
export const MAX_FILE_BYTES = 16 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "video/mp4": "mp4",
  "video/3gpp": "3gp",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

const MIME_BY_EXT = Object.fromEntries(Object.entries(EXTENSIONS).map(([mime, ext]) => [ext, mime]));

/** Come lo manda WhatsApp: foto e video solo nei formati che accetta, il resto come documento. */
export function whatsappKind(mime: string): "image" | "video" | "audio" | "document" {
  if (mime === "image/jpeg" || mime === "image/png") return "image";
  if (mime === "video/mp4" || mime === "video/3gpp") return "video";
  if (/^audio\/(ogg|mpeg|mp4|aac|amr)$/.test(mime)) return "audio";
  return "document";
}

export function extensionFor(mime: string, filename?: string | null) {
  const known = EXTENSIONS[mime];
  if (known) return known;
  const fromName = filename?.split(".").pop()?.toLowerCase();
  return fromName && /^[a-z0-9]{1,8}$/.test(fromName) ? fromName : "bin";
}

export async function saveOutgoingFile(bytes: Buffer, mime: string, filename?: string | null) {
  const name = `${randomBytes(24).toString("hex")}.${extensionFor(mime, filename)}`;
  const key = `${PREFIX}/${name}`;
  await writeStorageFile(key, bytes);
  return { key, name };
}

export function publicFileUrl(name: string) {
  const base = (process.env.APP_BASE_URL ?? "https://beauty.fusionsoft.it").replace(/\/$/, "");
  return `${base}/api/whatsapp/file/${name}`;
}

const NAME_RE = /^[0-9a-f]{48}\.[a-z0-9]{1,8}$/;

/** File per Fusion WA: solo nomi generati da noi e solo nelle prime ore dopo l'invio. */
export async function readPublicFile(name: string): Promise<{ bytes: Buffer; mime: string } | null> {
  if (!NAME_RE.test(name)) return null;
  const key = `${PREFIX}/${name}`;
  try {
    const info = await stat(storagePath(key));
    if (Date.now() - info.mtimeMs > PUBLIC_TTL_MS) return null;
    const bytes = await readStorageFile(key);
    return { bytes, mime: MIME_BY_EXT[name.split(".").pop()!] ?? "application/octet-stream" };
  } catch {
    return null;
  }
}

export function isOutgoingKey(key: string) {
  return key.startsWith(`${PREFIX}/`) && NAME_RE.test(key.slice(PREFIX.length + 1));
}

/** File ricevuti (dalla cliente, dal telefono del centro o dallo storico), copiati da Meta per sempre. */
const INCOMING_PREFIX = "wa-in";

export async function saveIncomingFile(bytes: Buffer, mime: string, filename?: string | null) {
  const key = `${INCOMING_PREFIX}/${randomBytes(24).toString("hex")}.${extensionFor(mime, filename)}`;
  await writeStorageFile(key, bytes);
  return key;
}

/** Chiave di un file nel nostro archivio (mandato da qui o ricevuto e salvato). */
export function isStoredKey(key: string) {
  return isOutgoingKey(key) || (key.startsWith(`${INCOMING_PREFIX}/`) && NAME_RE.test(key.slice(INCOMING_PREFIX.length + 1)));
}

/** Per "Riprova": il file torna scaricabile da Fusion WA per altre due ore. Restituisce il nome pubblico. */
export async function refreshPublicFile(key: string): Promise<string | null> {
  if (!isOutgoingKey(key)) return null;
  try {
    const now = new Date();
    await utimes(storagePath(key), now, now);
    return key.slice(PREFIX.length + 1);
  } catch {
    return null;
  }
}
