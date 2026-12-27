import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Identità dell'assistente mentre esegue una funzione dell'app. Il punto unico
 * dove l'app stabilisce chi è l'utente (es. getAuthContext) la legge al posto
 * del cookie; tutti gli altri controlli restano quelli dell'app.
 * Su globalThis: Next può caricare questo file più volte.
 */
const holder = globalThis as unknown as { __assistantUser?: AsyncLocalStorage<string> };
const storage = (holder.__assistantUser ??= new AsyncLocalStorage<string>());

export const runAsUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> => storage.run(userId, fn);
export const assistantUserId = (): string | null => storage.getStore() ?? null;
