/**
 * Lettore automatico per app Next.js + Prisma. Gira prima di ogni build:
 *   tsx <cartella kit>/scan.ts <cartella di uscita>
 * Trova le funzioni "use server", ne ricava dati richiesti, effetti e controlli
 * di accesso seguendo le chiamate nel codice, e legge le tabelle dallo schema
 * Prisma. Nessuna configurazione: una funzione nuova compare da sola.
 * Nel dubbio dichiara l'effetto più rischioso, mai il meno rischioso.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, basename, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

export type JsonSchema = { [key: string]: unknown };
export type ScannedFunction = {
  id: string;
  name: string;
  file: string;
  doc: string;
  source: string;
  hash: string;
  params: { name: string; optional: boolean; schema: JsonSchema }[];
  effects: { writes: boolean; deletes: boolean; external: boolean };
  /** Funzioni di controllo accesso raggiunte (es. getTenantContext). */
  guards: string[];
  /** Tabelle lette o modificate. */
  models: string[];
  /** Parametro id → tabella (per nomi leggibili e per non perdere campi negli aggiornamenti). */
  idModels: Record<string, string>;
  /** Tabella aggiornata "per intero" con quell'id. */
  updates: { param: string; model: string } | null;
  /** Perché non è utilizzabile, se non lo è. */
  unsupported: string | null;
};
export type ScannedField = {
  name: string; type: string; kind: "scalar" | "enum" | "relation"; list: boolean; optional: boolean; doc: string;
  /** Data senza ora (@db.Date). */
  dateOnly?: boolean;
  /** Relazione: campo locale che contiene l'id. */
  fk?: string;
};
export type ScannedModel = { name: string; doc: string; fields: ScannedField[]; tenantField: string | null };
export type Scan = { version: string; functions: ScannedFunction[]; models: ScannedModel[]; enums: Record<string, string[]> };

const WRITE = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert"]);
const DELETE = new Set(["delete", "deleteMany"]);
const READ = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy"]);
const FS_WRITE = /^(write|append|rm|unlink|rename|copy|cp|mkdir|truncate|chmod)/;
/** Librerie che non parlano con l'esterno; tutte le altre contano come effetto esterno. */
const INERT = /^(zod|date-fns|react|react-dom|next|jose|bcryptjs|clsx|tailwind-merge|class-variance-authority|cn|typescript|@prisma\/.*|pg|server-only|client-only|@types\/.*|lucide-react)$/;
/** Librerie che leggono la sessione al posto dell'app. */
const AUTH_PACKAGE = /^(next-auth|@auth\/|@clerk\/|better-auth|iron-session|@supabase\/(ssr|auth-helpers)|lucia)/;
const GUARD = /^(get|require|assert|ensure|check|verify)\w*(Auth|Session|Tenant|User|Admin|Staff|Agency|SubAccount|Access|Permission|Role)\w*$/;

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function parsePrisma(text: string): Pick<Scan, "models" | "enums"> {
  const enums: Record<string, string[]> = {};
  const raw: { name: string; doc: string; lines: string[] }[] = [];
  let doc: string[] = [];
  let block: { kind: string; name: string; lines: string[] } | null = null;
  for (const line of text.split("\n").map((l) => l.trim())) {
    if (block) {
      if (line === "}") {
        if (block.kind === "enum") enums[block.name] = block.lines.filter((l) => /^\w+/.test(l)).map((l) => l.split(/\s/)[0]!);
        else raw.push({ name: block.name, doc: doc.join(" "), lines: block.lines });
        block = null;
        doc = [];
      } else block.lines.push(line);
      continue;
    }
    if (line.startsWith("//")) doc.push(line.replace(/^\/+\s*/, ""));
    else {
      const start = /^(model|enum)\s+(\w+)\s*\{$/.exec(line);
      if (start) block = { kind: start[1]!, name: start[2]!, lines: [] };
      else if (line) doc = [];
    }
  }
  const names = new Set(raw.map((m) => m.name));
  const models = raw.map((m): ScannedModel => {
    const fields: ScannedField[] = [];
    let comment: string[] = [];
    for (const line of m.lines) {
      if (line.startsWith("//")) { comment.push(line.replace(/^\/+\s*/, "")); continue; }
      const match = /^(\w+)\s+(\w+)(\[\])?(\?)?/.exec(line);
      if (match && !line.startsWith("@@")) {
        const [, name, type, list, optional] = match;
        const trailing = /\/\/+\s*(.*)$/.exec(line.replace(/"[^"]*"/g, ""))?.[1];
        fields.push({ name: name!, type: type!, kind: names.has(type!) ? "relation" : enums[type!] ? "enum" : "scalar", list: Boolean(list), optional: Boolean(optional), doc: [...comment, trailing ?? ""].join(" ").trim(), ...(/@db\.Date\b/.test(line) ? { dateOnly: true } : {}), ...(names.has(type!) && /fields:\s*\[(\w+)\]/.test(line) ? { fk: /fields:\s*\[(\w+)\]/.exec(line)![1] } : {}) });
      }
      comment = [];
    }
    const tenant = fields.find((f) => f.kind === "scalar" && /^(tenantId|subAccountId)$/.test(f.name));
    return { name: m.name, doc: m.doc, fields, tenantField: tenant?.name ?? null };
  });
  return { models, enums };
}

export function scanApp(root: string): Scan {
  const configPath = join(root, "tsconfig.json");
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, root);
  const program = ts.createProgram(config.fileNames, { ...config.options, noEmit: true, incremental: false });
  const checker = program.getTypeChecker();
  const src = join(root, "src") + sep;
  const isGenerated = (file: string) => /[\\/]generated[\\/]/.test(file);
  const isOwn = (file: string) => file.startsWith(src) && !isGenerated(file);

  const schemaFile = [join(root, "prisma/schema.prisma")].find(existsSync);
  const schemaDir = join(root, "prisma/schema");
  const prismaText = schemaFile ? readFileSync(schemaFile, "utf8") : existsSync(schemaDir) ? readdirSync(schemaDir).filter((f) => f.endsWith(".prisma")).map((f) => readFileSync(join(schemaDir, f), "utf8")).join("\n") : "";
  const { models, enums } = parsePrisma(prismaText);
  const modelOf = new Map(models.map((m) => [lower(m.name), m.name]));

  // ── Tipi → JSON Schema ────────────────────────────────────────────────────
  class Unsupported extends Error {}
  function docOf(symbol: ts.Symbol) {
    return ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim();
  }
  function toSchema(type: ts.Type, at: ts.Node, depth = 0): JsonSchema {
    if (depth > 8) throw new Unsupported("dati troppo annidati");
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) throw new Unsupported("tipo di dati non dichiarato");
    if (type.isUnion()) {
      const parts = type.types.filter((t) => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)));
      const nullable = parts.some((t) => t.flags & ts.TypeFlags.Null);
      const rest = parts.filter((t) => !(t.flags & ts.TypeFlags.Null));
      let schema: JsonSchema;
      if (rest.length > 0 && rest.every((t) => t.flags & ts.TypeFlags.BooleanLiteral) && rest.length === 2) schema = { type: "boolean" };
      else if (rest.length > 0 && rest.every((t) => t.isStringLiteral())) schema = { type: "string", enum: rest.map((t) => (t as ts.StringLiteralType).value).sort() }; // l'ordine di TypeScript cambia da una lettura all'altra
      else if (rest.length > 0 && rest.every((t) => t.isNumberLiteral())) schema = { type: "number", enum: rest.map((t) => (t as ts.NumberLiteralType).value).sort((a, b) => a - b) };
      else {
        const unique = [...new Map(rest.map((t) => toSchema(t, at, depth + 1)).map((s): [string, JsonSchema] => [JSON.stringify(s), s]).sort(([a], [b]) => (a < b ? -1 : 1))).values()];
        schema = unique.length === 1 ? unique[0]! : { anyOf: unique };
      }
      return nullable ? { anyOf: [schema, { type: "null" }] } : schema;
    }
    if (type.isStringLiteral() || type.isNumberLiteral()) return { const: type.value };
    if (type.flags & ts.TypeFlags.BooleanLiteral) return { const: checker.typeToString(type) === "true" };
    if (type.flags & ts.TypeFlags.StringLike) return { type: "string" };
    if (type.flags & ts.TypeFlags.NumberLike) return { type: "number" };
    if (type.flags & ts.TypeFlags.BooleanLike) return { type: "boolean" };
    if (type.flags & ts.TypeFlags.Null) return { type: "null" };
    const name = type.symbol?.name;
    if (name === "Date") return { type: "string", format: "date-time" };
    if (checker.isTupleType(type)) throw new Unsupported("elenco a posizioni fisse");
    if (checker.isArrayType(type)) return { type: "array", items: toSchema(checker.getTypeArguments(type as ts.TypeReference)[0]!, at, depth + 1) };
    if (type.getCallSignatures().length) throw new Unsupported("richiede una funzione");
    if (name && /^(File|Blob|FormData|Buffer|Uint8Array|ReadableStream|Map|Set|Decimal|Promise)$/.test(name)) throw new Unsupported(`richiede ${name}`);
    if (type.flags & ts.TypeFlags.Object || type.isIntersection()) {
      const properties: Record<string, JsonSchema> = {};
      const required: string[] = [];
      if (type.getStringIndexType()) throw new Unsupported("dati a chiavi libere");
      for (const prop of type.getProperties()) {
        const propType = checker.getTypeOfSymbolAtLocation(prop, at);
        const description = docOf(prop);
        const optional = Boolean(prop.flags & ts.SymbolFlags.Optional) || (propType.isUnion() && propType.types.some((t) => t.flags & ts.TypeFlags.Undefined));
        properties[prop.name] = { ...toSchema(propType, at, depth + 1), ...(description ? { description } : {}) };
        if (!optional) required.push(prop.name);
      }
      return { type: "object", properties, required, additionalProperties: false };
    }
    throw new Unsupported(`tipo ${checker.typeToString(type)}`);
  }

  // ── Effetti: tutto il codice raggiungibile dalla funzione ─────────────────
  type Effects = { writes: boolean; deletes: boolean; external: boolean; guards: Set<string>; models: Set<string> };
  const resolveAlias = (symbol: ts.Symbol | undefined) => (symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
  const packageOf = (file: string) => {
    const tail = file.replaceAll("\\", "/").split("/node_modules/").at(-1)!;
    const [a, b] = tail.split("/");
    const pkg = a!.startsWith("@") ? `${a}/${b}` : a!;
    return pkg === "@types/node" ? "node" : pkg;
  };

  function effectsOf(start: ts.Node): Effects {
    const out: Effects = { writes: false, deletes: false, external: false, guards: new Set(), models: new Set() };
    // Un nome da "controllo" non basta: il codice deve arrivare a leggere la sessione di chi è collegato.
    let session = false;
    const seen = new Set<ts.Node>();
    const queue: ts.Node[] = [start];
    const follow = (declaration: ts.Node | undefined) => {
      if (!declaration || !isOwn(declaration.getSourceFile().fileName)) return;
      if (ts.isVariableDeclaration(declaration) || ts.isFunctionLike(declaration) || ts.isPropertyAssignment(declaration) || ts.isClassDeclaration(declaration)) queue.push(declaration);
    };
    while (queue.length) {
      const node = queue.pop()!;
      if (seen.has(node)) continue;
      seen.add(node);
      const visit = (n: ts.Node): void => {
        if (ts.isTypeNode(n)) return;
        if (ts.isIdentifier(n) && !ts.isPropertyAccessExpression(n.parent)) {
          const symbol = resolveAlias(ts.isShorthandPropertyAssignment(n.parent) ? checker.getShorthandAssignmentValueSymbol(n.parent) : checker.getSymbolAtLocation(n));
          for (const d of symbol?.declarations ?? []) follow(d);
        }
        if (ts.isTaggedTemplateExpression(n) && ts.isPropertyAccessExpression(n.tag)) raw(n.tag.name.text, n.template.getText());
        if (ts.isCallExpression(n) || ts.isNewExpression(n)) call(n);
        ts.forEachChild(n, visit);
      };
      ts.forEachChild(node, visit);
    }
    function raw(method: string, text: string) {
      if (/^\$executeRaw/.test(method)) out.writes = true;
      if (/^\$queryRaw/.test(method) && !/^[`"'\s]*(select|with)\b/i.test(text)) out.writes = true;
      if (/\b(delete\s+from|truncate|drop)\b/i.test(text)) out.deletes = true;
      if (/\b(insert\s+into|update\s+["\w]+\s+set)\b/i.test(text)) out.writes = true;
    }
    function call(n: ts.CallExpression | ts.NewExpression) {
      const callee = n.expression;
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : "";
      if (name === "fetch" && ts.isIdentifier(callee)) out.external = true;
      if (ts.isPropertyAccessExpression(callee)) {
        if (/^\$(queryRaw|executeRaw)/.test(name)) raw(name, n.arguments?.[0]?.getText() ?? "");
        const target = callee.expression;
        const model = ts.isPropertyAccessExpression(target) ? modelOf.get(target.name.text) : undefined;
        if (model && (WRITE.has(name) || DELETE.has(name) || READ.has(name))) {
          out.models.add(model);
          if (WRITE.has(name)) out.writes = true;
          if (DELETE.has(name)) out.writes = out.deletes = true;
          // Scritture annidate: { extraServices: { deleteMany: … } }
          if (!READ.has(name)) for (const arg of n.arguments ?? []) if (/\b(delete|deleteMany)\s*:/.test(arg.getText())) out.deletes = true;
          return;
        }
      }
      const declaration = checker.getResolvedSignature(n)?.declaration;
      if (!declaration) {
        // Chiamata non risolta: non si sa cosa faccia.
        if (ts.isPropertyAccessExpression(callee) || ts.isIdentifier(callee)) {
          const type = checker.getTypeAtLocation(callee);
          if (type.flags & ts.TypeFlags.Any) out.external = true;
        }
        return;
      }
      const file = declaration.getSourceFile().fileName;
      if (isOwn(file)) {
        // Conta solo un controllo scritto nell'app, non un metodo di libreria con un nome simile.
        if (GUARD.test(name)) out.guards.add(name);
        return follow(declaration);
      }
      if (isGenerated(file) || program.isSourceFileDefaultLibrary(declaration.getSourceFile())) return;
      const pkg = packageOf(file);
      if (pkg === "node") {
        if (/fs(\/promises)?\.d\.ts$/.test(file) && FS_WRITE.test(name)) { out.writes = true; if (/^(rm|unlink)/.test(name)) out.deletes = true; }
        if (/\/(http|https|net|tls|child_process|dgram)\.d\.ts$/.test(file)) out.external = true;
        return;
      }
      if (pkg === "next") {
        if (name === "cookies") session = true;
        if (/cookies/.test(file) && /^(set|delete)$/.test(name)) out.writes = true;
        return;
      }
      if (AUTH_PACKAGE.test(pkg)) session = true;
      if (!INERT.test(pkg)) out.external = true;
    }
    if (!session) out.guards.clear();
    return out;
  }

  // ── Funzioni "use server" ─────────────────────────────────────────────────
  const functions: ScannedFunction[] = [];
  const isServerFile = (file: ts.SourceFile) => {
    const first = file.statements[0];
    return Boolean(first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use server");
  };
  const ignored = (file: ts.SourceFile) => /assistente:\s*ignora/.test(file.text.slice(0, 400)); // le pagine che governano l'assistente

  /**
   * Letture di una pagina pubblica: ciò che chiunque vede già aprendola (es. il listino della prenotazione online).
   * Solo se la pagina non ha controlli di accesso, la funzione non scrive nulla e dipende soltanto dal centro.
   */
  function publicReads(): Map<ts.SourceFile, Set<string>> {
    const out = new Map<ts.SourceFile, Set<string>>();
    const own = program.getSourceFiles().filter((f) => isOwn(f.fileName));
    const serverDirs = new Set(own.filter(isServerFile).map((f) => dirname(f.fileName)));
    for (const page of own) {
      if (!/^page\.tsx?$/.test(basename(page.fileName)) || !serverDirs.has(dirname(page.fileName)) || ignored(page)) continue;
      if (effectsOf(page).guards.size) continue;
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
          const d = resolveAlias(checker.getSymbolAtLocation(n.expression))?.declarations?.find(ts.isFunctionDeclaration);
          const file = d?.getSourceFile();
          if (d?.name && file && file !== page && dirname(file.fileName) === dirname(page.fileName) && !isServerFile(file) && !ignored(file)
            && d.parameters.length > 0 && d.parameters.every((p) => ts.isIdentifier(p.name) && /^(slug|tenantSlug|tenantId)$/.test(p.name.text))) {
            const e = effectsOf(d);
            if (!e.writes && !e.deletes && !e.external && !e.guards.size && e.models.size) out.set(file, (out.get(file) ?? new Set()).add(d.name.text));
          }
        }
        ts.forEachChild(n, visit);
      };
      visit(page);
    }
    return out;
  }
  const reads = publicReads();

  for (const file of program.getSourceFiles()) {
    if (!isOwn(file.fileName) || ignored(file)) continue;
    const only = isServerFile(file) ? null : reads.get(file);
    if (only === undefined) continue;
    const moduleSymbol = checker.getSymbolAtLocation(file);
    for (const exported of moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []) {
      if (only && !only.has(exported.name)) continue;
      const symbol = resolveAlias(exported)!;
      const declaration = symbol.declarations?.find((d) => ts.isFunctionDeclaration(d) || (ts.isVariableDeclaration(d) && d.initializer && ts.isFunctionLike(d.initializer)));
      if (!declaration || declaration.getSourceFile() !== file) continue;
      const fn = (ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration) as ts.FunctionLikeDeclaration;
      const path = relative(root, file.fileName).split(sep).join("/");
      let unsupported: string | null = null;
      const params = fn.parameters.map((p, i) => {
        const name = ts.isIdentifier(p.name) ? p.name.text : `dati${i || ""}`;
        const optional = checker.isOptionalParameter(p);
        try {
          const type = checker.getTypeAtLocation(p);
          const parsed = type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown) ? zodInputOf(fn, name) : null;
          return { name, optional, schema: toSchema(parsed ?? type, p) };
        } catch (err) {
          if (!(err instanceof Unsupported)) throw err;
          unsupported = `${name}: ${err.message}`;
          return { name, optional, schema: {} };
        }
      });

      const effects = effectsOf(fn);
      const updates = findUpdate(fn, params.map((p) => p.name));
      const idModels: Record<string, string> = {};
      const collect = (name: string, schema: JsonSchema) => {
        const base = /^(\w+?)Ids?$/.exec(name)?.[1];
        const model = base && (modelOf.get(base) ?? ({ operator: modelOf.get("user"), staff: modelOf.get("user"), owner: modelOf.get("user") } as Record<string, string | undefined>)[base]);
        if (model) idModels[name] = model;
        const inner = (schema.items ?? schema) as JsonSchema;
        for (const [key, value] of Object.entries((inner.properties ?? {}) as Record<string, JsonSchema>)) collect(key, value);
        for (const option of (schema.anyOf ?? []) as JsonSchema[]) collect("", option);
      };
      for (const p of params) collect(p.name, p.schema);
      if (updates) idModels[updates.param] ??= updates.model;

      const source = declaration.getSourceFile().text.slice(declaration.getFullStart(), declaration.getEnd()).trim();
      functions.push({
        id: `${path}#${exported.name}`, name: exported.name, file: path, doc: docOf(symbol), source,
        hash: "", params,
        effects: { writes: effects.writes, deletes: effects.deletes, external: effects.external },
        guards: [...effects.guards].sort(), models: [...effects.models].sort(), idModels, updates, unsupported,
      });
    }
  }

  /** Parametro "unknown" controllato con zod: schema.safeParse(parametro) → tipo di ingresso dello schema. */
  function zodInputOf(fn: ts.Node, param: string): ts.Type | null {
    let found: ts.Type | null = null;
    const visit = (n: ts.Node): void => {
      if (found) return;
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(safeParse|parse)(Async)?$/.test(n.expression.name.text) && n.arguments[0]?.getText() === param) {
        const input = checker.getTypeAtLocation(n.expression.expression).getProperty("_input");
        if (input) found = checker.getTypeOfSymbolAtLocation(input, n);
      }
      ts.forEachChild(n, visit);
    };
    visit(fn);
    return found;
  }

  /** prisma.x.update({ where: { id … } }) con l'id preso da un parametro. */
  function findUpdate(fn: ts.Node, names: string[]): ScannedFunction["updates"] {
    let found: ScannedFunction["updates"] = null;
    const visit = (n: ts.Node): void => {
      if (found) return;
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && /^(update|updateMany|delete|deleteMany)$/.test(n.expression.name.text) && ts.isPropertyAccessExpression(n.expression.expression)) {
        const model = modelOf.get(n.expression.expression.name.text);
        const arg = n.arguments[0];
        const where = arg && ts.isObjectLiteralExpression(arg) ? arg.properties.find((p) => p.name?.getText() === "where") : undefined;
        if (model && where && ts.isPropertyAssignment(where) && ts.isObjectLiteralExpression(where.initializer)) {
          for (const p of where.initializer.properties) {
            if (p.name?.getText() !== "id") continue;
            const value = ts.isShorthandPropertyAssignment(p) ? "id" : ts.isPropertyAssignment(p) ? p.initializer.getText() : "";
            if (names.includes(value)) found = { param: value, model };
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(fn);
    return found;
  }

  functions.sort((a, b) => a.id.localeCompare(b.id));
  for (const f of functions) f.hash = createHash("sha256").update(JSON.stringify({ ...f, hash: "" })).digest("hex").slice(0, 24);
  const version = createHash("sha256").update(JSON.stringify([functions.map((f) => [f.id, f.hash]), models, enums])).digest("hex").slice(0, 24);
  return { version, functions, models, enums };
}

/** Scrive catalogo e registro: gli import espliciti servono perché Next includa le funzioni nella build. */
export function writeScan(root: string, outDir: string, scan: Scan) {
  mkdirSync(outDir, { recursive: true });
  const lines = scan.functions.filter((f) => !f.unsupported).map((f) => {
    const path = relative(outDir, join(root, f.file)).split(sep).join("/").replace(/\.tsx?$/, "");
    return `  ${JSON.stringify(f.id)}: async () => (await import(${JSON.stringify(path.startsWith(".") ? path : `./${path}`)})).${f.name},`;
  });
  // Come testo: TypeScript non deve calcolare il tipo di un oggetto enorme.
  writeFileSync(join(outDir, "catalog.ts"), `// Generato a ogni build: non modificare.\nimport "server-only";\n\nexport const catalog: unknown = JSON.parse(${JSON.stringify(JSON.stringify(scan))});\n\nexport const registry: Record<string, () => Promise<unknown>> = {\n${lines.join("\n")}\n};\n`);
}

// Avviato da riga di comando (non importato).
if (/^scan\.(ts|js)$/.test(basename(process.argv[1] ?? ""))) {
  const root = process.cwd();
  const out = resolve(root, process.argv[2] ?? "src/generated/assistant");
  const started = Date.now();
  try {
    const scan = scanApp(root);
    writeScan(root, out, scan);
    console.log(`[assistente] ${scan.functions.length} funzioni e ${scan.models.length} tabelle lette in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  } catch (err) {
    // Il rilascio dell'app non deve dipendere dall'assistente: resta senza funzioni finché non si corregge.
    console.error("[assistente] LETTURA NON RIUSCITA, catalogo vuoto:", err);
    writeScan(root, out, { version: "vuoto", functions: [], models: [], enums: {} });
  }
}
