"use client";

import { Search, Send, Trash2, Zap } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import {
  deleteQuickReply,
  getApprovedTemplates,
  saveQuickReply,
  searchClientsForChat,
  sendTemplateMessage,
  type InboxTemplate,
  type QuickReplyDTO,
} from "../actions";
import { firstNameOf } from "./format";
import { ChatAvatar } from "./parts";

/** Testo del messaggio pronto con le parti già compilate (le mancanti restano "…"). */
function fillPreview(body: string, values: string[]) {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => values[Number(n) - 1]?.trim() || "…");
}

/**
 * Messaggi pronti (template approvati da Meta) mostrati come cartoline da toccare:
 * il nome della cliente e quello del centro si compilano da soli, eventuali altre
 * parti si scrivono in un campo con il testo intorno ben visibile.
 */
export function TemplateSendDialog({
  target,
  onClose,
  onSent,
}: {
  target: { phone?: string; clientId?: string; name: string } | null;
  onClose: () => void;
  onSent: (phone: string) => void;
}) {
  const [templates, setTemplates] = useState<InboxTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<InboxTemplate | null>(null);
  const [values, setValues] = useState<string[]>([]);
  const [isPending, startTransition] = useTransition();
  const open = target !== null;
  const firstName = target ? firstNameOf(target.name) : "";

  useEffect(() => {
    if (!open || templates) return;
    getApprovedTemplates(target?.clientId).then((result) => {
      if (result.success) setTemplates(result.templates);
      else setError("Non riesco a caricare i messaggi pronti. Riprova tra poco.");
    });
  }, [open, templates, target?.clientId]);

  function close() {
    setChosen(null);
    setValues([]);
    // La prossima cliente può avere altri valori già compilati.
    setTemplates(null);
    onClose();
  }

  function choose(template: InboxTemplate) {
    setChosen(template);
    setValues(defaultsFor(template));
  }

  const missing = chosen ? values.some((v) => !v.trim()) : true;

  // Valori noti dal server; per un numero senza scheda il nome lo prendiamo da quello della chat.
  function defaultsFor(template: InboxTemplate) {
    return template.defaults.map((value, i) => value || (i === 0 && !target?.clientId ? firstName : ""));
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{chosen ? "Controlla e invia" : `Cosa vuoi mandare a ${target?.name ?? ""}?`}</DialogTitle>
          <DialogDescription>
            {chosen ? "Ecco il messaggio che riceverà. Se manca qualcosa, completalo qui sotto." : "Tocca il messaggio che vuoi inviare."}
          </DialogDescription>
        </DialogHeader>

        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {templates === null && !error ? <p className="text-sm text-muted-foreground">Un attimo…</p> : null}
        {templates && templates.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Non ci sono ancora messaggi pronti. Chiedi a chi gestisce il gestionale di prepararli.
          </p>
        ) : null}

        {templates && templates.length > 0 && !chosen ? (
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {templates.map((template) => (
              <button
                key={`${template.name}|${template.language}`}
                type="button"
                onClick={() => choose(template)}
                className="w-full rounded-2xl rounded-tr-sm bg-[#dcf8c6] px-4 py-3 text-left text-sm whitespace-pre-line text-zinc-900 shadow-sm transition hover:brightness-95"
              >
                {fillPreview(template.body, defaultsFor(template))}
              </button>
            ))}
          </div>
        ) : null}

        {chosen ? (
          <div className="space-y-4">
            <div className="rounded-2xl rounded-tr-sm bg-[#dcf8c6] px-4 py-3 text-sm whitespace-pre-line text-zinc-900 shadow-sm">
              {fillPreview(chosen.body, values)}
            </div>
            {values.map((value, i) => {
              // Le parti già note restano nascoste: si chiede solo quello che manca.
              if (defaultsFor(chosen)[i]) return null;
              const hint = chosen.hints[i];
              const around = chosen.body.split(`{{${i + 1}}}`);
              const before = (around[0] ?? "").replace(/\{\{\d+\}\}/g, "…").slice(-30);
              const after = (around[1] ?? "").replace(/\{\{\d+\}\}/g, "…").slice(0, 30);
              return (
                <div key={i} className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    {hint ? (
                      <span className="font-semibold text-foreground">{hint}</span>
                    ) : (
                      <>
                        Completa: «{before.trimStart()} <span className="font-semibold text-foreground">______</span> {after.trimEnd()}»
                      </>
                    )}
                  </Label>
                  <Input
                    autoFocus={values.findIndex((v) => !v.trim()) === i}
                    value={value}
                    onChange={(e) => {
                      const next = [...values];
                      next[i] = e.target.value;
                      setValues(next);
                    }}
                    placeholder="Scrivi qui"
                  />
                </div>
              );
            })}
            <div className="flex justify-between gap-2">
              <Button variant="outline" onClick={() => setChosen(null)}>
                ← Altri messaggi
              </Button>
              <Button
                size="lg"
                className="bg-[#25D366] text-white hover:bg-[#20bd5a]"
                disabled={missing || isPending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await sendTemplateMessage({
                      phone: target?.phone,
                      clientId: target?.clientId,
                      templateName: chosen.name,
                      language: chosen.language,
                      params: values,
                    });
                    if (!result.success) {
                      toast.error("Messaggio non inviato. Riprova tra poco.");
                      return;
                    }
                    toast.success("Messaggio inviato!");
                    setChosen(null);
                    setValues([]);
                    setTemplates(null);
                    onSent(result.phone);
                  })
                }
              >
                <Send className="size-4" />
                {isPending ? "Invio…" : missing ? "Completa il messaggio" : "Invia"}
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function NewChatDialog({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (target: { clientId: string; name: string }) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ id: string; firstName: string; lastName: string; phone: string }[]>([]);

  useEffect(() => {
    if (query.trim().length < 2) return;
    const timer = setTimeout(() => {
      searchClientsForChat(query).then(setResults);
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>A chi vuoi scrivere?</DialogTitle>
          <DialogDescription>Scrivi il nome o il numero della cliente e toccala.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cerca per nome o numero" className="pl-9" />
        </div>
        <ul className="max-h-80 overflow-y-auto">
          {(query.trim().length < 2 ? [] : results).map((client) => {
            const name = `${client.firstName} ${client.lastName}`.trim();
            return (
              <li key={client.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-muted"
                  onClick={() => onPick({ clientId: client.id, name })}
                >
                  <ChatAvatar name={name} seed={client.phone.replace(/\D/g, "")} size={40} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{name}</span>
                    <span className="block text-xs text-muted-foreground">{client.phone}</span>
                  </span>
                </button>
              </li>
            );
          })}
          {query.trim().length >= 2 && results.length === 0 ? <li className="px-2 py-3 text-sm text-muted-foreground">Nessuna cliente trovata.</li> : null}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/** Risposte rapide: testi salvati da richiamare scrivendo "/" nella chat. */
export function QuickRepliesDialog({
  open,
  replies,
  onClose,
  onChanged,
}: {
  open: boolean;
  replies: QuickReplyDTO[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<{ id?: string; shortcut: string; body: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  function save() {
    if (!editing) return;
    startTransition(async () => {
      const result = await saveQuickReply(editing);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      toast.success("Risposta rapida salvata");
      setEditing(null);
      onChanged();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setEditing(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Zap className="size-5 text-[#00a884]" /> Risposte rapide
          </DialogTitle>
          <DialogDescription>
            Nella chat scrivi <strong>/</strong> e scegli la risposta: il testo si inserisce da solo. Scrivi {"{{nome}}"} dove va il nome della cliente.
          </DialogDescription>
        </DialogHeader>

        {editing ? (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="qr-shortcut">Scorciatoia</Label>
              <div className="flex items-center gap-1">
                <span className="text-muted-foreground">/</span>
                <Input
                  id="qr-shortcut"
                  autoFocus
                  value={editing.shortcut}
                  onChange={(e) => setEditing({ ...editing, shortcut: e.target.value })}
                  placeholder="orari"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="qr-body">Testo</Label>
              <Textarea
                id="qr-body"
                rows={5}
                value={editing.body}
                onChange={(e) => setEditing({ ...editing, body: e.target.value })}
                placeholder="Ciao {{nome}}! Siamo aperte dal martedì al sabato…"
              />
            </div>
            <div className="flex justify-between gap-2">
              <Button variant="outline" onClick={() => setEditing(null)}>
                Annulla
              </Button>
              <Button onClick={save} disabled={isPending || !editing.shortcut.trim() || !editing.body.trim()} className="bg-[#00a884] text-white hover:bg-[#019474]">
                {isPending ? "Salvo…" : "Salva"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {replies.length === 0 ? (
              <div className="rounded-xl bg-muted/60 p-4 text-sm text-muted-foreground">
                Ancora nessuna. Idee: <strong>/orari</strong> con gli orari di apertura, <strong>/dove</strong> con l&apos;indirizzo,{" "}
                <strong>/listino</strong> con i prezzi più chiesti, <strong>/buono</strong> per i buoni regalo.
              </div>
            ) : (
              <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-xl border">
                {replies.map((reply) => (
                  <li key={reply.id} className="flex items-start gap-2 p-3">
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing({ ...reply })}>
                      <span className="text-sm font-semibold">/{reply.shortcut}</span>
                      <span className="line-clamp-2 text-sm whitespace-pre-line text-muted-foreground">{reply.body}</span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Elimina /${reply.shortcut}`}
                      onClick={() =>
                        startTransition(async () => {
                          await deleteQuickReply(reply.id);
                          onChanged();
                        })
                      }
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Button onClick={() => setEditing({ shortcut: "", body: "" })} className="w-full bg-[#00a884] text-white hover:bg-[#019474]">
              Nuova risposta rapida
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
