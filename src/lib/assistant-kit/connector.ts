import type { JsonSchema, Scan, ScannedField, ScannedFunction, ScannedModel } from "./scan";

/**
 * Lato app: esegue le funzioni del catalogo come la persona che scrive.
 * Qui stanno le regole che il servizio non può allentare: identità, centro,
 * campi riservati, parametri che saltano i controlli.
 */
export type Identity = {
  /** user = persona con un account; public = chi scrive da fuori (cliente). */
  kind: "user" | "public";
  tenantId: string;
  /** Può interrogare tutte le tabelle del proprio centro (titolare). */
  fullData: boolean;
  /** Valori imposti (es. telefono di chi scrive): non li sceglie il modello. */
  bind: Record<string, unknown>;
  run<T>(fn: () => Promise<T>): Promise<T>;
};
export type Executions = {
  /** Prenota la chiave: "new" = si può eseguire; altrimenti l'esito salvato, o null se è ancora in corso. */
  begin(key: string, tenantId: string): Promise<"new" | { result: Result | null }>;
  finish(key: string, result: Result): Promise<void>;
};
export type Result = { ok: true; data: unknown } | { ok: false; error: string };
export type SummaryField = { key: string; text: string; before?: string };
export type CatalogFunction = Pick<ScannedFunction, "id" | "name" | "file" | "doc" | "source" | "hash" | "effects" | "guards" | "models" | "unsupported"> & { audience: "user" | "public" | "none"; input: JsonSchema };
export type CatalogTable = { name: string; doc: string; fields: { name: string; type: string; doc: string }[] };
export type Catalog = { version: string; functions: CatalogFunction[]; tables: CatalogTable[] };

/** Cambia quando cambiano le regole di questo file: il servizio rilegge il catalogo. */
const KIT_VERSION = "2";
/** Cambia solo se l'AI deve rileggere tutte le funzioni (ha un costo): non a ogni versione del componente. */
const ANALYSIS_VERSION = "1";
const RESERVED = /passw|secret|token|hash|credential|api_?key|private_?key|allerg|health|salute|medic|patolog|diagnos|gravidan|pregnan|farmac|disabil|tax_?code|codice_?fiscale|fiscal_?code|iban|card_?number|cvv|signature|(^|_)firma|answers|risposte|anamnes|^pin$|^key$|^otp$|external.*url|i?cal.*url|feed.*url|webhook/i;
/** Obbligatori e segreti: la funzione non si può usare da una chat. */
const SECRET = /passw|secret|token|credential|api_?key|private_?key|^pin$|^key$|^otp$/i;
const ADMIN = /admin/i;
/** Parametri che saltano un controllo dell'app: l'assistente non li usa mai. */
const BYPASS = /^(force|skip|ignore|bypass|override|noCheck)/i;
const RESERVED_TABLE = /^assistant|session|credential|secret|api_?key|integration|history_?chunk|execution/i;
const ZONE = "Europe/Rome";
const MAX_ROWS = 50;
const MAX_CHARS = 24_000;

export class AssistantError extends Error {}

// ── Date (ora di Roma) ───────────────────────────────────────────────────────
function offsetMinutes(date: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(date).map((p) => [p.type, Number(p.value)]));
  return Math.round((Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!) - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}
/** Senza fuso si intende l'ora di Roma. */
export function parseDate(text: string, dateOnly = false): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(text.trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map((v) => Number(v ?? 0)) as [number, number, number, number, number, number];
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(utc);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d || h > 23 || mi > 59) return null;
  if (dateOnly) return new Date(Date.UTC(y, mo - 1, d));
  if (m[7]) return new Date(text.trim().replace(" ", "T"));
  const first = new Date(utc - offsetMinutes(new Date(utc)) * 60_000);
  return new Date(utc - offsetMinutes(first) * 60_000);
}
const isMidnightUtc = (d: Date) => d.getTime() % 86_400_000 === 0;
function dateToText(d: Date) {
  if (Number.isNaN(d.getTime())) return null;
  if (isMidnightUtc(d)) return d.toISOString().slice(0, 10);
  const offset = offsetMinutes(d);
  const local = new Date(d.getTime() + offset * 60_000).toISOString().slice(0, 16);
  return `${local}+${String(Math.floor(offset / 60)).padStart(2, "0")}:${String(offset % 60).padStart(2, "0")}`;
}
function humanDate(d: Date) {
  return isMidnightUtc(d)
    ? new Intl.DateTimeFormat("it-IT", { timeZone: "UTC", dateStyle: "full" }).format(d)
    : new Intl.DateTimeFormat("it-IT", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
}

// ── Valori ───────────────────────────────────────────────────────────────────
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Date);
const isDecimal = (v: unknown): v is { toNumber(): number } => typeof v === "object" && v !== null && typeof (v as { toNumber?: unknown }).toNumber === "function";
const own = <T>(record: Record<string, T>, key: string): T | undefined => (Object.hasOwn(record, key) ? record[key] : undefined);

/** Controlla i dati rispetto allo schema e converte le date. */
export function conform(schema: JsonSchema, value: unknown, path = ""): unknown {
  const bad = (why: string): never => { throw new AssistantError(`${path || "dati"}: ${why}`); };
  if (Array.isArray(schema.anyOf)) {
    let last: unknown;
    for (const option of schema.anyOf as JsonSchema[]) {
      try { return conform(option, value, path); } catch (err) { last = err; }
    }
    throw last;
  }
  if ("const" in schema) return value === schema.const ? value : bad(`deve essere ${JSON.stringify(schema.const)}`);
  if (Array.isArray(schema.enum)) return schema.enum.includes(value) ? value : bad(`valori ammessi: ${schema.enum.join(", ")}`);
  switch (schema.type) {
    case "null": return value === null ? null : bad("deve essere vuoto");
    case "boolean": return typeof value === "boolean" ? value : bad("deve essere vero o falso");
    case "number": return typeof value === "number" && Number.isFinite(value) ? value : bad("deve essere un numero");
    case "string":
      if (typeof value !== "string" || value.length > 5000) return bad("deve essere un testo");
      return schema.format === "date-time" ? parseDate(value) ?? bad("data non valida, usa 2026-12-28T15:30") : value;
    case "array":
      if (!Array.isArray(value) || value.length > 200) return bad("deve essere un elenco");
      return value.map((item, i) => conform(schema.items as JsonSchema, item, `${path}[${i}]`));
    case "object": {
      if (!isObject(value)) return bad("deve essere un oggetto");
      const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value)) if (!Object.hasOwn(properties, key)) bad(`campo non ammesso: ${key}`);
      for (const key of (schema.required ?? []) as string[]) if (value[key] === undefined) bad(`manca ${key}`);
      for (const [key, item] of Object.entries(value)) if (item !== undefined) out[key] = conform(properties[key]!, item, path ? `${path}.${key}` : key);
      return out;
    }
    default: return bad("tipo non gestito");
  }
}

/** Dati per il modello: senza campi riservati, date leggibili, elenchi e dimensione limitati. */
export function present(value: unknown, reserved: (key: string) => boolean): unknown {
  const clean = (v: unknown, depth: number): unknown => {
    if (v === null || v === undefined || typeof v === "number" || typeof v === "boolean") return v;
    if (typeof v === "string") return v.length > 2000 ? `${v.slice(0, 2000)}…` : v;
    if (typeof v === "bigint") return String(v);
    if (v instanceof Date) return dateToText(v);
    if (isDecimal(v)) return v.toNumber();
    if (depth > 8) return "…";
    if (v instanceof Map) return clean([...v.entries()], depth);
    if (v instanceof Set) return clean([...v], depth);
    if (Array.isArray(v)) {
      const list = v.slice(0, MAX_ROWS).map((item) => clean(item, depth + 1));
      return v.length > MAX_ROWS ? { totale: v.length, primi: list, nota: "Elenco parziale: per contare usa il totale." } : list;
    }
    if (typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([k]) => !reserved(k)).map(([k, item]) => [k, clean(item, depth + 1)]));
    return undefined;
  };
  const out = clean(value, 0);
  const text = JSON.stringify(out) ?? "null";
  return text.length <= MAX_CHARS ? out : { nota: "Risultato troppo lungo, incompleto: restringi la ricerca e non contare da qui.", inizio: text.slice(0, MAX_CHARS) };
}

/** Link creati dall'operazione: solo campi che sono un link, mai indirizzi scritti dentro note o messaggi. */
function linksOf(value: unknown, depth = 0): string[] {
  if (!isObject(value) || depth > 3) return [];
  return [...new Set(Object.entries(value).flatMap(([key, v]) => (typeof v === "string" ? (/(url|link)$/i.test(key) && /^https?:\/\/\S+$/.test(v) ? [v] : []) : linksOf(v, depth + 1))))].slice(0, 3);
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- i metodi di Prisma cambiano per ogni tabella */
type Delegate = Record<string, (args: any) => Promise<any>>;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function createAppConnector(o: { scan: Scan; registry: Record<string, () => Promise<unknown>>; prisma: unknown; executions: Executions; tenantModel?: string }) {
  const { scan } = o;
  const models = new Map(scan.models.map((m) => [m.name, m]));
  const functions = new Map(scan.functions.map((f) => [f.id, f]));
  const tenantModel = o.tenantModel ?? "Tenant";
  const table = (model: string) => (o.prisma as Record<string, Delegate>)[lower(model)]!;
  const isReserved = (hide: readonly string[]) => (key: string) => RESERVED.test(key) || hide.includes(key);
  const field = (model: ScannedModel | undefined, name: string) => model?.fields.find((f) => f.name === name);

  // ── Tabelle ────────────────────────────────────────────────────────────────
  /** Filtro che limita la tabella al centro di chi scrive; null = tabella non consultabile. */
  function scopeOf(model: string, tenantId: string, depth = 0): Record<string, unknown> | null {
    if (model === tenantModel) return { id: tenantId };
    const def = models.get(model);
    if (!def || depth > 3) return null;
    if (def.tenantField) return { [def.tenantField]: tenantId };
    for (const f of def.fields) {
      if (f.kind !== "relation" || f.list || f.optional || !f.fk) continue;
      const inner = scopeOf(f.type, tenantId, depth + 1);
      if (inner) return { [f.name]: inner };
    }
    return null;
  }
  const readable = (model: string) => !RESERVED_TABLE.test(model) && scopeOf(model, "x") !== null;
  /** Campi che si possono leggere: mai testi liberi strutturati (Json) o file. */
  const visible = (f: ScannedField, reserved: (k: string) => boolean) => f.kind !== "relation" && f.type !== "Json" && f.type !== "Bytes" && !reserved(f.name);

  /** "Elena Ferri", "Manicure", "lunedì 28…, Elena Ferri": nome leggibile di una riga del centro. */
  async function labelOf(model: string, id: string, tenantId: string, deep = true): Promise<string | null> {
    const scope = scopeOf(model, tenantId);
    const def = models.get(model);
    if (!scope || !def) return null;
    const has = (name: string) => field(def, name)?.kind === "scalar";
    const names = has("firstName") ? ["firstName", "lastName"].filter(has) : ["name", "title", "label"].filter(has).slice(0, 1);
    const extra = names.length ? [] : ["startTime", "startAt", "date", "amount", "phone"].filter(has);
    const relations = names.length || !deep ? [] : def.fields.filter((f) => f.kind === "relation" && !f.list && f.fk && f.type !== tenantModel && readable(f.type)).slice(0, 4);
    const row = await table(model).findFirst!({ where: { AND: [scope, { id }] }, select: Object.fromEntries(["id", ...names, ...extra, ...relations.map((r) => r.fk!)].map((k) => [k, true])) });
    if (!row) return null;
    const parts = [names.map((n) => row[n]).filter(Boolean).join(" "), ...extra.map((k) => text(row[k]))];
    for (const r of relations) if (row[r.fk!]) parts.push((await labelOf(r.type, row[r.fk!], tenantId, false)) ?? "");
    return parts.filter(Boolean).join(", ") || "senza nome";
  }
  function text(value: unknown): string {
    if (value === null || value === undefined || value === "") return "(vuoto)";
    if (value instanceof Date) return humanDate(value);
    if (isDecimal(value)) return new Intl.NumberFormat("it-IT").format(value.toNumber());
    if (typeof value === "number") return new Intl.NumberFormat("it-IT").format(value);
    if (typeof value === "boolean") return value ? "sì" : "no";
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return humanDate(new Date(`${value}T00:00:00Z`));
    // Data e ora scritte come testo: sempre leggibili, con l'ora di Roma.
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
      const date = parseDate(value);
      if (date) return new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", dateStyle: "full", timeStyle: "short" }).format(date);
    }
    return typeof value === "string" ? value : JSON.stringify(value);
  }

  // ── Catalogo ───────────────────────────────────────────────────────────────
  /** Campo di una modifica che l'app può rileggere dal database se il modello non lo indica. */
  const refillable = (f: ScannedFunction, key: string) => {
    const kind = f.updates ? field(models.get(f.updates.model), key)?.kind : undefined;
    return kind === "scalar" || kind === "enum";
  };
  /** Schema visto dal modello: senza campi riservati, imposti o che saltano controlli. */
  function shown(f: ScannedFunction, drop: (key: string) => boolean): JsonSchema {
    const walk = (schema: JsonSchema, top: boolean): JsonSchema => {
      if (Array.isArray(schema.anyOf)) return { ...schema, anyOf: (schema.anyOf as JsonSchema[]).map((s) => walk(s, top)) };
      if (schema.type === "array") return { ...schema, items: walk(schema.items as JsonSchema, false) };
      if (schema.type !== "object") return schema;
      const properties = Object.fromEntries(Object.entries(schema.properties as Record<string, JsonSchema>).filter(([k]) => !drop(k)).map(([k, s]) => [k, walk(s, false)]));
      const required = ((schema.required ?? []) as string[]).filter((k) => Object.hasOwn(properties, k) && !(top && refillable(f, k)));
      return { ...schema, properties, required };
    };
    const params = f.params.filter((p) => !drop(p.name));
    return {
      type: "object",
      properties: Object.fromEntries(params.map((p) => [p.name, walk(p.schema, true)])),
      required: params.filter((p) => !p.optional).map((p) => p.name),
      additionalProperties: false,
    };
  }
  /** Chiede per forza un segreto: chiave, password, codice. */
  const needsSecret = (f: ScannedFunction) =>
    f.params.some((p) => (SECRET.test(p.name) && !p.optional) || ((p.schema.required ?? []) as string[]).some((key) => SECRET.test(key)));
  const audienceOf = (f: ScannedFunction): CatalogFunction["audience"] => {
    if (f.unsupported || needsSecret(f)) return "none";
    if (f.guards.length) return "user";
    // Senza controllo di accesso: solo per il pubblico, e mai le funzioni legate a un link personale.
    return f.params.some((p) => /token/i.test(p.name)) || /(^|\/)(login|auth|logout)(\/|$)/.test(f.file) ? "none" : "public";
  };
  const PUBLIC_BIND = ["slug", "tenantId", "tenantSlug", "phone"];
  const dropFor = (f: ScannedFunction, reserved: (k: string) => boolean, bind: string[]) => (key: string) => reserved(key) || BYPASS.test(key) || (audienceOf(f) === "public" && bind.includes(key));

  function catalog(): Catalog {
    const reserved = isReserved([]);
    return {
      version: `${KIT_VERSION}-${scan.version}`,
      functions: scan.functions.map((f) => ({
        id: f.id, name: f.name, file: f.file, doc: f.doc, source: f.source.slice(0, 12_000), hash: `${ANALYSIS_VERSION}-${f.hash}`,
        effects: f.effects, guards: f.guards, models: f.models, unsupported: f.unsupported, audience: audienceOf(f),
        input: f.unsupported ? {} : shown(f, dropFor(f, reserved, PUBLIC_BIND)),
      })),
      tables: scan.models.filter((m) => readable(m.name)).map((m) => ({
        name: m.name, doc: m.doc,
        fields: [
          ...m.fields.filter((f) => visible(f, reserved) && f.name !== m.tenantField).map((f) => ({ name: f.name, type: f.kind === "enum" ? (scan.enums[f.type] ?? []).join("|") : f.dateOnly ? "Data" : f.type, doc: f.doc })),
          ...m.fields.filter((f) => f.kind === "relation" && !f.list && f.fk && f.type !== tenantModel && readable(f.type)).map((f) => ({ name: f.name, type: `→ ${f.type}`, doc: "" })),
        ],
      })),
    };
  }

  // ── Funzioni ───────────────────────────────────────────────────────────────
  function find(identity: Identity, id: string): ScannedFunction {
    const f = functions.get(id);
    // Una funzione senza controlli non gira mai come utente, e viceversa.
    if (!f || audienceOf(f) !== identity.kind || (!identity.fullData && f.guards.some((g) => ADMIN.test(g)))) throw new AssistantError("Funzione non disponibile.");
    return f;
  }
  const check = (identity: Identity, f: ScannedFunction, input: unknown, hide: string[]) =>
    conform(shown(f, dropFor(f, isReserved(hide), [...PUBLIC_BIND, ...Object.keys(identity.bind)])), input ?? {}) as Record<string, unknown>;

  /** Dati completi per la funzione: valori imposti, e campi non indicati riletti adesso dal database. */
  async function complete(identity: Identity, f: ScannedFunction, input: Record<string, unknown>, hide: string[]): Promise<unknown[]> {
    const drop = dropFor(f, isReserved(hide), [...PUBLIC_BIND, ...Object.keys(identity.bind)]);
    const bound = identity.kind === "public" ? identity.bind : {};
    let current: Record<string, unknown> | null = null;
    if (f.updates && typeof input[f.updates.param] === "string") {
      const scope = scopeOf(f.updates.model, identity.tenantId);
      if (!scope) throw new AssistantError("Questa modifica non è disponibile dalla chat.");
      current = await table(f.updates.model).findFirst!({ where: { AND: [scope, { id: input[f.updates.param] }] } });
      if (!current) throw new AssistantError("Elemento non trovato.");
    }
    const asInput = (schema: JsonSchema, value: unknown): unknown => {
      const options = (schema.anyOf as JsonSchema[] | undefined) ?? [schema];
      const main = options.find((s) => s.type !== "null") ?? schema;
      if (value === null || value === undefined) return options.some((s) => s.type === "null") ? null : main.type === "string" && !main.enum ? "" : undefined;
      if (value instanceof Date) return main.format === "date-time" ? value : isMidnightUtc(value) ? value.toISOString().slice(0, 10) : value.toISOString();
      return isDecimal(value) ? value.toNumber() : value;
    };
    const fill = (schema: JsonSchema, value: unknown, top: boolean): unknown => {
      if (Array.isArray(value)) return value.map((item) => fill((schema.items ?? {}) as JsonSchema, item, false));
      if (!isObject(value) || schema.type !== "object") return value;
      const out: Record<string, unknown> = {};
      for (const [key, s] of Object.entries(schema.properties as Record<string, JsonSchema>)) {
        if (Object.hasOwn(bound, key)) out[key] = bound[key];
        else if (value[key] !== undefined) out[key] = fill(s, value[key], false);
        else if (BYPASS.test(key)) continue;
        else if (top && current && refillable(f, key)) out[key] = asInput(s, current[key]);
        else if (((schema.required ?? []) as string[]).includes(key)) {
          // Campo riservato e obbligatorio: in una creazione resta vuoto, in una modifica non si può indovinare.
          if (!drop(key) || (f.updates && top)) throw new AssistantError(`Questa operazione richiede "${key}", che non si può gestire dalla chat.`);
          out[key] = asInput(s, null);
        } else if (top && f.updates && drop(key)) throw new AssistantError(`Questa modifica cancellerebbe "${key}": va fatta dal gestionale.`);
      }
      return out;
    };
    return f.params.map((p) => (Object.hasOwn(bound, p.name) ? bound[p.name] : input[p.name] === undefined ? undefined : fill(p.schema, input[p.name], true)));
  }

  async function call(identity: Identity, f: ScannedFunction, args: unknown[]): Promise<Result> {
    const load = own(o.registry, f.id);
    if (!load) throw new AssistantError("Funzione non disponibile.");
    const fn = (await load()) as (...a: unknown[]) => Promise<unknown>;
    let value: unknown;
    try {
      value = await identity.run(async () => fn(...args));
    } catch (err) {
      const digest = String((err as { digest?: unknown })?.digest ?? "");
      if (digest.startsWith("NEXT_REDIRECT") || digest.startsWith("NEXT_HTTP_ERROR")) return { ok: false, error: "Non hai il permesso per questa operazione." };
      throw err;
    }
    if (isObject(value) && (value.success === false || value.ok === false)) return { ok: false, error: typeof value.error === "string" ? value.error : "Operazione non riuscita." };
    return { ok: true, data: value };
  }

  async function run(identity: Identity, id: string, input: unknown, hide: string[]): Promise<Result> {
    const f = find(identity, id);
    // Letture vere soltanto: lo dice il codice della funzione, non il servizio.
    if (f.effects.writes || f.effects.external) throw new AssistantError("Questa funzione richiede conferma.");
    const result = await call(identity, f, await complete(identity, f, check(identity, f, input, hide), hide));
    return result.ok ? { ok: true, data: present(result.data, isReserved(hide)) } : result;
  }

  /** Riepilogo con i nomi veri al posto degli id. Non modifica nulla. */
  async function prepare(identity: Identity, id: string, input: unknown, hide: string[]): Promise<Result> {
    const f = find(identity, id);
    const data = check(identity, f, input, hide);
    await complete(identity, f, data, hide); // si accorge adesso di ciò che non potrà eseguire
    const model = f.updates ? models.get(f.updates.model) : undefined;
    const current = f.updates && typeof data[f.updates.param] === "string"
      ? await table(f.updates.model).findFirst!({ where: { AND: [scopeOf(f.updates.model, identity.tenantId)!, { id: data[f.updates.param] }] } })
      : null;
    const fields: SummaryField[] = [];
    const add = async (key: string, value: unknown, top: boolean): Promise<void> => {
      if (value === undefined) return;
      if (Array.isArray(value) && value.length === 0) { fields.push({ key, text: "nessuno" }); return; }
      if (Array.isArray(value)) { for (const item of value) await add(key, item, false); return; }
      if (isObject(value)) { for (const [k, v] of Object.entries(value)) await add(k, v, top); return; }
      const target = f.idModels[key];
      const name = async (v: unknown) => {
        if (!target || typeof v !== "string") return text(v);
        const label = await labelOf(target, v, identity.tenantId);
        if (!label) throw new AssistantError(`${key}: elemento non trovato, cerca prima l'id giusto.`);
        return label;
      };
      if (value === null && !current) return;
      const known = top && current && field(model, key) ? current[key] : undefined;
      const after = await name(value);
      const before = known === undefined ? undefined : target && typeof known === "string" ? (await labelOf(target, known, identity.tenantId)) ?? undefined : text(known);
      if (before !== after) fields.push({ key, text: after, ...(before !== undefined ? { before } : {}) });
    };
    for (const p of f.params) await add(p.name, data[p.name], isObject(data[p.name]));
    if (current && !fields.some((x) => x.before !== undefined || x.key !== f.updates!.param) && f.params.length > 1) throw new AssistantError("Non cambia nulla: i dati sono già questi.");
    // Elenchi riscritti per intero: chi conferma deve saperlo.
    const hasList = (v: unknown): boolean => Array.isArray(v) || (isObject(v) && Object.values(v).some(hasList));
    const replaces = Object.values(data).some(hasList) && (f.effects.deletes || /\bset\s*:/.test(f.source));
    return { ok: true, data: { fields, replaces, payload: (input ?? {}) as Record<string, unknown> } };
  }

  async function execute(identity: Identity, id: string, input: unknown, key: string, hide: string[]): Promise<Result> {
    const f = find(identity, id);
    const data = check(identity, f, input, hide);
    // Prima la chiave: se era già riuscita (es. un'eliminazione) si ridà quell'esito.
    const state = await o.executions.begin(key, identity.tenantId);
    if (state !== "new") {
      if (state.result) return state.result;
      throw new Error("Esecuzione già avviata, esito non disponibile");
    }
    // Se la funzione si interrompe a metà la chiave resta "in corso": non si ripete da sola.
    let args: unknown[];
    try {
      args = await complete(identity, f, data, hide);
    } catch (err) {
      if (!(err instanceof AssistantError)) throw err;
      const refused: Result = { ok: false, error: err.message };
      await o.executions.finish(key, refused);
      return refused;
    }
    const result = await call(identity, f, args);
    const links = result.ok ? linksOf(result.data) : [];
    const saved: Result = result.ok ? { ok: true, data: { links } } : result;
    await o.executions.finish(key, saved);
    return saved;
  }

  // ── Ricerca nei dati ───────────────────────────────────────────────────────
  const OPS: Record<string, string> = { uguale: "equals", diverso: "not", contiene: "contains", maggiore: "gt", maggiore_uguale: "gte", minore: "lt", minore_uguale: "lte", tra_questi: "in" };
  async function query(identity: Identity, raw: unknown, hide: string[]): Promise<Result> {
    if (identity.kind !== "user" || !identity.fullData) throw new AssistantError("Ricerca non disponibile.");
    const reserved = isReserved(hide);
    const q = conform(QUERY_SCHEMA, raw) as {
      tabella: string; filtri?: { campo: string; op: string; valore?: unknown }[]; campi?: string[];
      calcola?: string; campo_calcolo?: string; raggruppa?: string; ordina?: { campo: string; verso: "asc" | "desc" }; limite?: number;
    };
    const model = models.get(q.tabella);
    if (!model || !readable(q.tabella)) throw new AssistantError(`Tabella non disponibile: ${q.tabella}`);

    const resolvePath = (path: string) => {
      const [a, b, extra] = path.split(".");
      const first = field(model, a!);
      if (extra !== undefined || !first) throw new AssistantError(`Campo inesistente: ${path}`);
      if (b === undefined) {
        if (!visible(first, reserved)) throw new AssistantError(`Campo non disponibile: ${path}`);
        return { relation: null, field: first };
      }
      const target = models.get(first.type);
      const second = field(target, b);
      if (first.kind !== "relation" || first.list || !readable(first.type) || !second || !visible(second, reserved)) throw new AssistantError(`Campo non disponibile: ${path}`);
      return { relation: first, field: second };
    };
    const convert = (f: ScannedField, value: unknown): unknown => {
      if (Array.isArray(value)) return value.map((v) => convert(f, v));
      if (f.type === "DateTime") return (typeof value === "string" && parseDate(value, f.dateOnly)) || (() => { throw new AssistantError(`${f.name}: data non valida, usa 2026-12-28 oppure 2026-12-28T15:30`); })();
      if (f.kind === "enum" && !(scan.enums[f.type] ?? []).includes(String(value))) throw new AssistantError(`${f.name}: valori ammessi ${(scan.enums[f.type] ?? []).join(", ")}`);
      if (/^(Int|BigInt|Float|Decimal)$/.test(f.type) && typeof value !== "number") throw new AssistantError(`${f.name}: serve un numero`);
      if (f.type === "Boolean" && typeof value !== "boolean") throw new AssistantError(`${f.name}: serve vero o falso`);
      if (f.type === "String" && typeof value !== "string") throw new AssistantError(`${f.name}: serve un testo`);
      return value;
    };
    const where = (q.filtri ?? []).map((filter) => {
      const { relation, field: f } = resolvePath(filter.campo);
      let condition: unknown;
      if (filter.op === "vuoto") condition = f.list ? { isEmpty: true } : f.optional ? null : { in: [] };
      else if (filter.op === "non_vuoto") condition = f.list ? { isEmpty: false } : f.optional ? { not: null } : {};
      else {
        if (filter.valore === undefined || filter.valore === null) throw new AssistantError(`${filter.campo}: manca il valore`);
        if ((filter.op === "tra_questi") !== Array.isArray(filter.valore)) throw new AssistantError(`${filter.campo}: "tra_questi" vuole un elenco, gli altri confronti un valore solo`);
        const value = convert(f, filter.valore);
        if (f.list) condition = { has: value };
        else if (filter.op === "contiene") {
          if (f.type !== "String") throw new AssistantError(`${filter.campo}: "contiene" vale solo per i testi`);
          condition = { contains: value, mode: "insensitive" };
        } else condition = f.type === "String" && filter.op === "uguale" ? { equals: value, mode: "insensitive" } : { [OPS[filter.op]!]: value };
      }
      return relation ? { [relation.name]: { is: { AND: [scopeOf(relation.type, identity.tenantId)!, { [f.name]: condition }] } } } : { [f.name]: condition };
    });
    const args = { where: { AND: [scopeOf(q.tabella, identity.tenantId)!, ...where] } };
    const limit = Math.min(Math.max(Math.trunc(q.limite ?? 20), 1), MAX_ROWS);
    const db = table(q.tabella);

    if (q.calcola) {
      const op = ({ conta: "_count", somma: "_sum", media: "_avg", minimo: "_min", massimo: "_max" } as Record<string, string>)[q.calcola]!;
      let target: string | null = null;
      if (op !== "_count") {
        const { relation, field: f } = resolvePath(q.campo_calcolo ?? "");
        if (relation || !(/^(Int|BigInt|Float|Decimal)$/.test(f.type) || (f.type === "DateTime" && /_min|_max/.test(op)))) throw new AssistantError("campo_calcolo: serve un campo numerico di questa tabella");
        target = f.name;
      }
      const wanted = target ? { [op]: { [target]: true }, _count: { _all: true } } : { _count: { _all: true } };
      const pick = (row: Record<string, Record<string, unknown>>) => ({ ...(target ? { [q.calcola!]: row[op]![target] } : {}), righe: row._count!._all });
      if (!q.raggruppa) return { ok: true, data: present(pick(await db.aggregate!({ ...args, ...wanted })), reserved) };
      const { relation, field: by } = resolvePath(q.raggruppa);
      if (relation || by.list) throw new AssistantError("raggruppa: serve un campo di questa tabella");
      const sortBy = target ? { [op]: { [target]: q.ordina?.verso ?? "desc" } } : { _count: { [by.name]: q.ordina?.verso ?? "desc" } };
      const rows = await db.groupBy!({ by: [by.name], ...args, ...wanted, orderBy: by.optional && !target ? { [by.name]: "asc" } : sortBy, take: limit });
      const link = model.fields.find((f) => f.kind === "relation" && f.fk === by.name);
      const data = [];
      for (const row of rows) data.push({ [by.name]: row[by.name], ...(link && row[by.name] ? { nome: await labelOf(link.type, row[by.name], identity.tenantId) } : {}), ...pick(row) });
      return { ok: true, data: present(data, reserved) };
    }

    const paths = q.campi?.length ? q.campi.slice(0, 30) : model.fields.filter((f) => visible(f, reserved) && f.name !== model.tenantField).map((f) => f.name);
    const select: Record<string, unknown> = { id: true };
    if (!field(model, "id")) delete select.id;
    for (const path of paths) {
      const { relation, field: f } = resolvePath(path);
      if (!relation) { select[f.name] = true; continue; }
      const tenant = models.get(relation.type)!.tenantField;
      const inner = ((select[relation.name] ??= { select: tenant ? { [tenant]: true } : {} }) as { select: Record<string, boolean> }).select;
      inner[f.name] = true;
    }
    let orderBy: unknown;
    if (q.ordina) {
      const { relation, field: f } = resolvePath(q.ordina.campo);
      orderBy = relation ? { [relation.name]: { [f.name]: q.ordina.verso } } : { [f.name]: q.ordina.verso };
    }
    const [total, rows] = await Promise.all([db.count!(args), db.findMany!({ ...args, select, take: limit, ...(orderBy ? { orderBy } : {}) })]);
    for (const row of rows as Record<string, unknown>[]) {
      for (const [key, value] of Object.entries(row)) {
        const relation = field(model, key);
        const tenant = relation?.kind === "relation" ? models.get(relation.type)!.tenantField : null;
        if (!tenant || !isObject(value)) continue;
        // Una riga collegata di un altro centro non esce mai.
        if (value[tenant] !== identity.tenantId) row[key] = null;
        else delete value[tenant];
      }
    }
    return { ok: true, data: { totale: total, righe: present(rows, reserved) } };
  }

  return { catalog, run, prepare, execute, query };
}
export type AppSide = ReturnType<typeof createAppConnector>;

const text = (description: string): JsonSchema => ({ type: "string", description });
export const QUERY_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["tabella"],
  properties: {
    tabella: text("Nome esatto della tabella"),
    filtri: {
      type: "array",
      description: "Tutti veri insieme",
      items: {
        type: "object", additionalProperties: false, required: ["campo", "op"],
        properties: {
          campo: text('Campo della tabella, o "relazione.campo" (es. client.lastName)'),
          op: { type: "string", enum: ["uguale", "diverso", "contiene", "maggiore", "maggiore_uguale", "minore", "minore_uguale", "tra_questi", "vuoto", "non_vuoto"] },
          valore: { anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }, { type: "array", items: { anyOf: [{ type: "string" }, { type: "number" }] } }], description: 'Date: 2026-12-28 (mezzanotte a Roma) o 2026-12-28T15:30. Per un giorno intero: maggiore_uguale quel giorno e minore il giorno dopo.' },
        },
      },
    },
    campi: { type: "array", items: { type: "string" }, description: "Campi da restituire, anche relazione.campo. Se manca, tutti quelli della tabella." },
    calcola: { type: "string", enum: ["conta", "somma", "media", "minimo", "massimo"], description: "Al posto dell'elenco delle righe" },
    campo_calcolo: text("Campo numerico per somma, media, minimo e massimo"),
    raggruppa: text("Con calcola: un risultato per ogni valore di questo campo (es. serviceId)"),
    ordina: { type: "object", additionalProperties: false, required: ["campo", "verso"], properties: { campo: { type: "string" }, verso: { type: "string", enum: ["asc", "desc"] } } },
    limite: { type: "number", description: "Righe, al massimo 50 (di norma 20)" },
  },
};
