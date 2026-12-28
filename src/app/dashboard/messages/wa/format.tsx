import { Fragment, type ReactNode } from "react";

/** Aiuti di Messaggi: orari, nomi, avatar e testo come li mostra WhatsApp. */

const TZ = "Europe/Rome";
const time = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, weekday: "long" });
const shortDate = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric" });
const longDate = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
const longDateYear = new Intl.DateTimeFormat("it-IT", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" });
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });

export function dayKey(date: Date | string) {
  return dayKeyFormat.format(new Date(date));
}

function daysAgo(date: Date | string) {
  const today = new Date(`${dayKey(new Date())}T12:00:00Z`).getTime();
  const day = new Date(`${dayKey(date)}T12:00:00Z`).getTime();
  return Math.round((today - day) / 86_400_000);
}

export function clock(iso: string) {
  return time.format(new Date(iso));
}

/** Orario nella lista chat: "14:05", "Ieri", "lunedì", "12/11/2026". */
export function listTime(iso: string) {
  const ago = daysAgo(iso);
  if (ago <= 0) return time.format(new Date(iso));
  if (ago === 1) return "Ieri";
  if (ago < 7) return weekday.format(new Date(iso));
  return shortDate.format(new Date(iso));
}

/** Etichetta tra i messaggi: "Oggi", "Ieri", "lunedì 14 dicembre", "3 marzo 2025". */
export function dayLabel(iso: string) {
  const ago = daysAgo(iso);
  if (ago <= 0) return "Oggi";
  if (ago === 1) return "Ieri";
  const date = new Date(iso);
  if (ago < 7) return weekday.format(date);
  return date.getFullYear() === new Date().getFullYear() ? longDate.format(date) : longDateYear.format(date);
}

export function appointmentWhen(iso: string) {
  const date = new Date(iso);
  const ago = daysAgo(iso);
  const day = ago === 0 ? "Oggi" : ago === -1 ? "Domani" : longDate.format(date);
  return `${day} alle ${time.format(date)}`;
}

export function firstNameOf(name: string) {
  return name.startsWith("+") ? "" : (name.split(" ")[0] ?? "");
}

export function initials(name: string) {
  const parts = name.replace(/^[~+]/, "").split(" ").filter(Boolean);
  if (!parts.length || /^\d/.test(parts[0] ?? "")) return "";
  return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
}

/** Numero leggibile: +39 333 123 4567 */
export function prettyPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("39") && digits.length >= 11) {
    const rest = digits.slice(2);
    return `+39 ${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`;
  }
  return `+${digits}`;
}

const AVATAR_COLORS = ["#25a18e", "#5f66cd", "#dd6f9e", "#e08f3b", "#3e95d8", "#8d6bd1", "#c75b5b", "#4a9e5c", "#b0713a", "#2e8ca3"];

export function avatarColor(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]!;
}

const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u;

/** Da 1 a 3 emoji senza testo: WhatsApp le mostra grandi, senza bolla piena. */
export function emojiOnlyCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed || !EMOJI_ONLY.test(trimmed) || /\d/.test(trimmed)) return 0;
  const count = [...new Intl.Segmenter("it", { granularity: "grapheme" }).segment(trimmed)].filter((s) => s.segment.trim()).length;
  return count <= 3 ? count : 0;
}

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;

function linkify(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const index = match.index ?? 0;
    if (index > last) out.push(text.slice(last, index));
    out.push(
      <a key={`${keyBase}-${index}`} href={match[0]} target="_blank" rel="noopener noreferrer" className="text-[#027eb5] [overflow-wrap:anywhere] hover:underline">
        {match[0]}
      </a>
    );
    last = index + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function highlight(nodes: ReactNode[], query: string | undefined, keyBase: string): ReactNode[] {
  const q = query?.trim().toLowerCase();
  if (!q) return nodes;
  return nodes.flatMap((node, n) => {
    if (typeof node !== "string") return [node];
    const parts: ReactNode[] = [];
    let rest = node;
    let i = 0;
    while (rest) {
      const at = rest.toLowerCase().indexOf(q);
      if (at < 0) {
        parts.push(rest);
        break;
      }
      if (at > 0) parts.push(rest.slice(0, at));
      parts.push(
        <mark key={`${keyBase}-h${n}-${i++}`} className="rounded-sm bg-[#ffe066] text-inherit">
          {rest.slice(at, at + q.length)}
        </mark>
      );
      rest = rest.slice(at + q.length);
    }
    return parts;
  });
}

const STYLE_RE = /```([\s\S]+?)```|\*([^*\n]+)\*|_([^_\n]+)_|~([^~\n]+)~/g;

/** Testo come su WhatsApp: *grassetto*, _corsivo_, ~barrato~, ```monospazio``` e link cliccabili. */
export function formatWhatsappText(text: string, query?: string): ReactNode {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const match of text.matchAll(STYLE_RE)) {
    const index = match.index ?? 0;
    if (index > last) out.push(...highlight(linkify(text.slice(last, index), `t${k}`), query, `t${k}`));
    const key = `s${k++}`;
    if (match[1] !== undefined) out.push(<code key={key} className="rounded bg-black/5 px-1 font-mono text-[0.92em]">{match[1]}</code>);
    else if (match[2] !== undefined) out.push(<strong key={key}>{highlight(linkify(match[2], key), query, key)}</strong>);
    else if (match[3] !== undefined) out.push(<em key={key}>{highlight(linkify(match[3], key), query, key)}</em>);
    else if (match[4] !== undefined) out.push(<s key={key}>{highlight(linkify(match[4], key), query, key)}</s>);
    last = index + match[0].length;
  }
  if (last < text.length) out.push(...highlight(linkify(text.slice(last), `t${k}`), query, `t${k}`));
  return out.map((node, i) => <Fragment key={i}>{node}</Fragment>);
}

/** Anteprima di un messaggio senza il segnaposto del file (🎤, 📷…). */
export const MEDIA_PLACEHOLDER = /^(🎤 Messaggio vocale|📷 Foto|🎥 Video|📄 Documento|Sticker)( · )?/;

export function captionOf(body: string) {
  return body.replace(MEDIA_PLACEHOLDER, "").trim();
}

/** Testo senza la formattazione di WhatsApp (*, _, ~, ```): per anteprime e citazioni. */
export function plainText(text: string) {
  return text.replace(STYLE_RE, (_m, code, bold, italic, strike) => code ?? bold ?? italic ?? strike ?? "");
}
