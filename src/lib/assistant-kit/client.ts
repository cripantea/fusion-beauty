import { signRequest } from "./sign";

/** Chiamate firmate dell'app verso il servizio. Usabile anche dal worker. */
export type AssistantReply = { outcome: string; text: string | null };
export type AssistantFunction = {
  id: string; name: string; title: string; category: string | null; audience: "user" | "public" | "none"; confirm: boolean;
  state: "on" | "off" | "blocked" | "pending"; why: string;
};
export type AssistantQuestion = { id: string; group: string; text: string; reason: string; status: string; at: number };
export type AssistantAnswer = { id: string; groups: string[]; when: string; text: string; at: number };

export function assistantClient(o: { url: string; appId: string; secret: string }) {
  async function post<T>(path: string, data: unknown, timeout = 20_000): Promise<T> {
    const body = JSON.stringify(data);
    const res = await fetch(o.url.replace(/\/$/, "") + path, {
      method: "POST",
      headers: { "content-type": "application/json", "x-assistant-app": o.appId, ...signRequest(o.secret, path, body) },
      body,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new Error(`Assistente ${path}: risposta ${res.status}`);
    return (await res.json()) as T;
  }
  return {
    message: (input: { messageId: string; tenant: { id: string; name: string }; sender: { id: string; group: string; name?: string | null; token: string }; text: string; /** Quando è stato scritto (ms). */ sentAt?: number }) => post<AssistantReply>("/v1/messages", input, 180_000),
    pause: (tenantId: string, sender: { id: string; group: string }, minutes: number) => post<{ ok: true }>("/v1/pause", { tenantId, sender, minutes }),
    functions: (tenantId: string) => post<AssistantFunction[]>("/v1/functions", { tenantId }),
    setSwitch: (tenantId: string, id: string, on: boolean) => post<{ ok: boolean }>("/v1/switches", { tenantId, id, on }),
    questions: (tenantId: string) => post<AssistantQuestion[]>("/v1/questions", { tenantId }),
    dismissQuestion: (tenantId: string, id: string) => post<{ ok: true }>("/v1/questions/dismiss", { tenantId, id }),
    answers: (tenantId: string) => post<AssistantAnswer[]>("/v1/answers/list", { tenantId }),
    addAnswer: (input: { tenantId: string; questionId?: string; when: string; text: string; groups: string[] }) => post<AssistantAnswer>("/v1/answers", input),
    removeAnswer: (tenantId: string, id: string) => post<{ ok: true }>("/v1/answers/remove", { tenantId, id }),
  };
}
