import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Firme HMAC-SHA256 tra servizio e app. Volutamente elementari: si rifanno
 * uguali in PHP (hash_hmac) per SinistroPro.
 */
const MAX_AGE_MS = 5 * 60_000;

const hmac = (secret: string, text: string) => createHmac("sha256", secret).update(text).digest("hex");

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Firma di una richiesta: orario, percorso e corpo esatto. */
export function signRequest(secret: string, path: string, body: string, now = Date.now()) {
  return { "x-assistant-time": String(now), "x-assistant-signature": hmac(secret, `${now}.${path}.${body}`) };
}

export function verifyRequest(secret: string, path: string, body: string, time: unknown, signature: unknown, now = Date.now()) {
  if (typeof time !== "string" || typeof signature !== "string" || !/^\d{1,15}$/.test(time)) return false;
  if (Math.abs(now - Number(time)) > MAX_AGE_MS) return false;
  return safeEqual(signature, hmac(secret, `${time}.${path}.${body}`));
}

/** Permesso di chi scrive: lo crea e lo verifica solo l'app; per il servizio è un testo opaco. */
export function signToken(secret: string, claims: Record<string, unknown>, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ ...claims, exp: now + MAX_AGE_MS })).toString("base64url");
  return `${payload}.${hmac(secret, `token.${payload}`)}`;
}

export function verifyToken(secret: string, token: string, now = Date.now()): Record<string, unknown> | null {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined || !safeEqual(signature, hmac(secret, `token.${payload}`))) return null;
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
  return typeof claims.exp === "number" && claims.exp > now ? claims : null;
}
