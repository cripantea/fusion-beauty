import { AssistantError, createAppConnector, type AppSide, type Executions, type Identity, type Result } from "./connector";
import type { Scan } from "./scan";
import { verifyRequest } from "./sign";

/** Porta d'ingresso del servizio nell'app: una sola route, tutte le richieste firmate. */
export type AssistantAppOptions = {
  secret: string;
  scan: Scan;
  registry: Record<string, () => Promise<unknown>>;
  prisma: unknown;
  executions: Executions;
  /** Dal permesso firmato dall'app a chi sta scrivendo. */
  identity(token: string): Promise<Identity | null>;
};

const MAX_BODY = 200_000;
const json = (status: number, data: unknown) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

export function createAssistantHandler(o: AssistantAppOptions) {
  const app: AppSide = createAppConnector(o);
  const version = app.catalog().version;

  return async function handle(request: Request, op: string): Promise<Response> {
    const body = await request.text();
    if (body.length > MAX_BODY) return json(413, { error: "Richiesta troppo grande" });
    if (!verifyRequest(o.secret, `/assistant/${op}`, body, request.headers.get("x-assistant-time"), request.headers.get("x-assistant-signature"))) return json(401, { error: "Firma non valida" });
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(body) as Record<string, unknown>;
    } catch {
      return json(400, { error: "Dati non validi" });
    }
    if (op === "version") return json(200, { version });
    if (op === "catalog") return json(200, app.catalog());

    const identity = typeof data.token === "string" ? await o.identity(data.token) : null;
    if (!identity) return json(403, { error: "Permesso non valido o scaduto" });
    if (op === "identity") return json(200, { kind: identity.kind, tenantId: identity.tenantId, fullData: identity.fullData, bound: identity.kind === "public" ? Object.keys(identity.bind) : [] });

    const id = String(data.id ?? "");
    const hide = Array.isArray(data.hide) ? data.hide.filter((x): x is string => typeof x === "string") : [];
    try {
      let result: Result;
      if (op === "run") result = await app.run(identity, id, data.input, hide);
      else if (op === "query") result = await app.query(identity, data.input, hide);
      else if (op === "prepare") result = await app.prepare(identity, id, data.input, hide);
      else if (op === "execute" && typeof data.key === "string" && data.key.length >= 16 && data.key.length <= 100) result = await app.execute(identity, id, data.input, data.key, hide);
      else return json(404, { error: "Non trovato" });
      return json(200, result);
    } catch (err) {
      if (err instanceof AssistantError) return json(200, { ok: false, error: err.message } satisfies Result);
      console.error(`[assistente] ${op} ${id}:`, err);
      return json(500, { error: "Errore interno" });
    }
  };
}
