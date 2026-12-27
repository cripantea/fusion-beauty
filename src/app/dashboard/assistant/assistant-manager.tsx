"use client";

import { BookOpen, Bot, ListChecks, MessageCircle, Send, Smartphone, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";

import { EmptyState, PageHeader, Panel, Pill } from "@/components/boutique";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { AssistantAnswer, AssistantFunction, AssistantQuestion } from "@/lib/assistant-kit/client";
import { cn } from "@/lib/utils";

import {
  addAssistantAnswer,
  addAssistantNumber,
  askAssistant,
  dismissAssistantQuestion,
  removeAssistantAnswer,
  removeAssistantNumber,
  saveAssistantSettings,
  switchAssistantFunction,
} from "./actions";

type Person = { id: string; name: string; isAdmin: boolean };
type Settings = { whatsappEnabled: boolean; answerNewContacts: boolean };
type Props = {
  firstName: string;
  reachable: boolean;
  whatsappConnected: boolean;
  settings: Settings;
  numbers: (Person & { phone: string })[];
  staff: Person[];
  functions: AssistantFunction[];
  questions: AssistantQuestion[];
  answers: AssistantAnswer[];
};
type ActionResult = { success: true } | { success: false; error: string };

const selectClass =
  "h-8 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const GROUPS = [
  { key: "cliente", label: "Clienti" },
  { key: "titolare", label: "Titolare" },
  { key: "operatrice", label: "Operatrici" },
] as const;
type Group = (typeof GROUPS)[number]["key"];
const groupLabel = (key: string) => GROUPS.find((g) => g.key === key)?.label ?? key;

function useAction() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  function run(action: () => Promise<ActionResult>, done?: string, after?: () => void) {
    startTransition(async () => {
      const result = await action();
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      if (done) toast.success(done);
      after?.();
      router.refresh();
    });
  }
  return { isPending, run };
}

export function AssistantManager(props: Props) {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Impostazioni"
        title="Assistente AI"
        description="Chiedi e fai fare le cose scrivendo, qui o su WhatsApp. Prima di ogni modifica ti mostra un riepilogo e aspetta il tuo sì."
      />
      {!props.reachable ? (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-soft px-4 py-3 text-sm text-amber-ink">
          L&apos;assistente non risponde in questo momento. Il resto del gestionale funziona normalmente.
        </p>
      ) : null}
      <div className="grid gap-6 xl:grid-cols-2">
        <Chat firstName={props.firstName} />
        <Whatsapp {...props} />
      </div>
      <Training questions={props.questions} answers={props.answers} />
      <Functions functions={props.functions} />
    </div>
  );
}

function Chat({ firstName }: { firstName: string }) {
  const [messages, setMessages] = useState<{ from: "me" | "assistant" | "error"; text: string }[]>([]);
  const [text, setText] = useState("");
  const [isPending, startTransition] = useTransition();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, isPending]);

  function send(value: string) {
    const body = value.trim();
    if (!body || isPending) return;
    setMessages((list) => [...list, { from: "me", text: body }]);
    setText("");
    startTransition(async () => {
      try {
        const result = await askAssistant(body);
        setMessages((list) => [...list, result.success ? { from: "assistant", text: result.reply } : { from: "error", text: result.error }]);
      } catch {
        setMessages((list) => [...list, { from: "error", text: "Non ho ricevuto risposta. Ricarica la pagina e riprova." }]);
      }
    });
  }

  return (
    <Panel title="Scrivi all'assistente" icon={Bot}>
      <div className="flex h-[26rem] flex-col">
        <div className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
          {messages.length === 0 ? (
            <div className="space-y-3 text-sm text-muted-foreground">
              <p>Ciao {firstName}, prova con una di queste:</p>
              <div className="flex flex-wrap gap-2">
                {["Quanti appuntamenti ho domani?", "Quali clienti nuove sono arrivate questa settimana?", "Quanto costa la manicure?"].map((example) => (
                  <button key={example} type="button" onClick={() => send(example)} className="rounded-full border border-border px-3 py-1.5 text-left text-foreground hover:bg-muted">
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {messages.map((m, i) => (
            <div key={i} className={cn("flex", m.from === "me" && "justify-end")}>
              <p
                className={cn(
                  "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm",
                  m.from === "me" ? "bg-mint-soft text-foreground" : m.from === "error" ? "bg-amber-soft text-amber-ink" : "bg-muted"
                )}
              >
                {m.text}
              </p>
            </div>
          ))}
          {isPending ? <p className="text-sm text-muted-foreground">Sta scrivendo…</p> : null}
          <div ref={end} />
        </div>
        <form
          className="flex gap-2 border-t border-mint-border/70 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Scrivi un messaggio" aria-label="Messaggio per l'assistente" maxLength={2000} />
          <Button type="submit" disabled={isPending || !text.trim()} aria-label="Invia">
            <Send className="size-4" />
          </Button>
        </form>
      </div>
    </Panel>
  );
}

function Whatsapp({ settings, numbers, staff, whatsappConnected }: Props) {
  const { isPending, run } = useAction();
  const [userId, setUserId] = useState(staff[0]?.id ?? "");
  const [phone, setPhone] = useState("");
  return (
    <Panel title="Su WhatsApp" icon={Smartphone}>
      <div className="space-y-5 p-5 text-sm">
        {!whatsappConnected ? <p className="text-amber-ink">WhatsApp non è collegato: per ora l&apos;assistente funziona solo in questa pagina.</p> : null}
        <label className="flex items-start gap-3">
          <Switch checked={settings.whatsappEnabled} disabled={isPending} onCheckedChange={(whatsappEnabled) => run(() => saveAssistantSettings({ ...settings, whatsappEnabled }), whatsappEnabled ? "L'assistente risponde su WhatsApp." : "L'assistente non risponde più su WhatsApp.")} />
          <span>
            <span className="block font-medium">Rispondi su WhatsApp</span>
            <span className="text-muted-foreground">Ai numeri autorizzati qui sotto, e alle clienti quando lo chiama un&apos;automazione con il passo “Assistente AI”.</span>
          </span>
        </label>
        <label className="flex items-start gap-3">
          <Switch checked={settings.answerNewContacts} disabled={isPending || !settings.whatsappEnabled} onCheckedChange={(answerNewContacts) => run(() => saveAssistantSettings({ ...settings, answerNewContacts }), "Salvato.")} />
          <span>
            <span className="block font-medium">Rispondi anche a chi non è ancora cliente</span>
            <span className="text-muted-foreground">Usa solo ciò che hai acceso per le clienti.</span>
          </span>
        </label>

        <div className="space-y-2">
          <h3 className="font-medium">Numeri autorizzati</h3>
          <p className="text-muted-foreground">Chi scrive da questi numeri vede e fa ciò che può fare nel gestionale. Aggiungi solo telefoni personali.</p>
          {numbers.length ? (
            <ul className="divide-y divide-mint-border/70">
              {numbers.map((n) => (
                <li key={n.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 truncate">
                    {n.name} · +{n.phone}
                  </span>
                  <Pill tone="slate">{n.isAdmin ? "Titolare" : "Operatrice"}</Pill>
                  <Button variant="ghost" size="icon-sm" disabled={isPending} aria-label={`Togli il numero di ${n.name}`} onClick={() => run(() => removeAssistantNumber(n.id), "Numero tolto.")}>
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => addAssistantNumber({ userId, phone }), "Numero autorizzato.", () => setPhone(""));
            }}
          >
            <select className={selectClass} value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Persona">
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <Input className="w-44" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Numero WhatsApp" aria-label="Numero WhatsApp" />
            <Button type="submit" variant="outline" size="sm" disabled={isPending || !phone.trim()}>
              Autorizza
            </Button>
          </form>
        </div>
      </div>
    </Panel>
  );
}

function Training({ questions, answers }: { questions: AssistantQuestion[]; answers: AssistantAnswer[] }) {
  const { isPending, run } = useAction();
  const [adding, setAdding] = useState(false);
  return (
    <Panel
      title="Addestramento"
      icon={BookOpen}
      action={
        <Button size="sm" variant="outline" onClick={() => setAdding((v) => !v)}>
          {adding ? "Chiudi" : "Nuova risposta"}
        </Button>
      }
    >
      <div className="space-y-6 p-5 text-sm">
        {adding ? <AnswerForm onDone={() => setAdding(false)} /> : null}
        <section className="space-y-2">
          <h3 className="font-medium">Domande a cui non ha saputo rispondere</h3>
          {questions.length === 0 ? (
            <p className="text-muted-foreground">Nessuna. Quando non sa rispondere lo dice, e la domanda arriva qui.</p>
          ) : (
            <ul className="divide-y divide-mint-border/70">
              {questions.map((q) => (
                <QuestionRow key={q.id} question={q} disabled={isPending} onDismiss={() => run(() => dismissAssistantQuestion(q.id))} />
              ))}
            </ul>
          )}
        </section>
        <section className="space-y-2">
          <h3 className="font-medium">Risposte che hai scritto tu</h3>
          {answers.length === 0 ? (
            <p className="text-muted-foreground">Ancora nessuna. L&apos;assistente le invia parola per parola.</p>
          ) : (
            <ul className="divide-y divide-mint-border/70">
              {answers.map((a) => (
                <li key={a.id} className="flex items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{a.when}</p>
                    <p className="whitespace-pre-wrap text-muted-foreground">{a.text}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Per: {a.groups.map(groupLabel).join(", ")}</p>
                  </div>
                  <Button variant="ghost" size="icon-sm" disabled={isPending} aria-label="Elimina risposta" onClick={() => run(() => removeAssistantAnswer(a.id), "Risposta eliminata.")}>
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Panel>
  );
}

function QuestionRow({ question, disabled, onDismiss }: { question: AssistantQuestion; disabled: boolean; onDismiss: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="space-y-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 basis-full break-words sm:flex-1 sm:basis-0">{question.text}</span>
        <Pill tone="slate">{groupLabel(question.group)}</Pill>
        <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)}>
          {open ? "Chiudi" : "Rispondi"}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={onDismiss}>
          Ignora
        </Button>
      </div>
      {open ? <AnswerForm question={question} onDone={() => setOpen(false)} /> : null}
    </li>
  );
}

function AnswerForm({ question, onDone }: { question?: AssistantQuestion; onDone: () => void }) {
  const { isPending, run } = useAction();
  const [when, setWhen] = useState(question?.text ?? "");
  const [text, setText] = useState("");
  const [groups, setGroups] = useState<Group[]>(GROUPS.filter((g) => g.key === (question?.group ?? "cliente")).map((g) => g.key));
  return (
    <form
      className="space-y-3 rounded-xl border border-mint-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => addAssistantAnswer({ questionId: question?.id, when, text, groups }), "Imparato.", onDone);
      }}
    >
      <label className="block space-y-1">
        <span className="font-medium">Quando chiedono</span>
        <Input value={when} onChange={(e) => setWhen(e.target.value)} maxLength={500} placeholder="Es. C'è il parcheggio?" />
      </label>
      <label className="block space-y-1">
        <span className="font-medium">Rispondi così</span>
        <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={1500} placeholder="La risposta arriva parola per parola." />
      </label>
      <fieldset className="flex flex-wrap items-center gap-4">
        <legend className="sr-only">A chi vale</legend>
        {GROUPS.map((g) => (
          <label key={g.key} className="flex items-center gap-1.5">
            <input type="checkbox" checked={groups.includes(g.key)} onChange={(e) => setGroups((list) => (e.target.checked ? [...list, g.key] : list.filter((k) => k !== g.key)))} />
            {g.label}
          </label>
        ))}
        <Button type="submit" size="sm" className="ml-auto" disabled={isPending || !when.trim() || !text.trim() || groups.length === 0}>
          Salva risposta
        </Button>
      </fieldset>
    </form>
  );
}

function Functions({ functions }: { functions: AssistantFunction[] }) {
  const [tab, setTab] = useState<"user" | "public">("user");
  const { isPending, run } = useAction();
  const usable = functions.filter((f) => f.audience === tab && (f.state === "on" || f.state === "off"));
  const blocked = functions.filter((f) => f.state === "blocked");
  const pending = functions.filter((f) => f.state === "pending").length;
  const sections = [
    { title: "Legge", items: usable.filter((f) => !f.confirm) },
    { title: "Fa, dopo la tua conferma", items: usable.filter((f) => f.confirm) },
  ];
  return (
    <Panel title="Cosa sa fare" icon={ListChecks}>
      <div className="space-y-5 p-5 text-sm">
        <p className="text-muted-foreground">
          L&apos;elenco si aggiorna da solo a ogni nuova versione del gestionale. Ciò che è delicato (cancellazioni, pagamenti, invii a molte persone, impostazioni) parte spento.
          {pending ? ` ${pending} novità in analisi.` : ""}
        </p>
        <div className="flex gap-2" role="group" aria-label="Per chi">
          {(["user", "public"] as const).map((key) => (
            <Button key={key} size="sm" variant={tab === key ? "default" : "outline"} aria-pressed={tab === key} onClick={() => setTab(key)}>
              {key === "user" ? "Per te e lo staff" : "Per le clienti"}
            </Button>
          ))}
        </div>
        {usable.length === 0 ? <EmptyState>Ancora niente in elenco.</EmptyState> : null}
        <div className="grid gap-6 lg:grid-cols-2">
          {sections.map((section) =>
            section.items.length ? (
              <section key={section.title}>
                <h3 className="mb-1 font-medium">{section.title}</h3>
                <ul className="divide-y divide-mint-border/70">
                  {section.items.map((f) => (
                    <li key={f.id}>
                      <label className="flex items-center gap-3 py-2">
                        <span className="min-w-0 flex-1">
                          <span className="block">{f.title}</span>
                          <span className="block text-xs text-muted-foreground">{f.why}</span>
                        </span>
                        <Switch checked={f.state === "on"} disabled={isPending} onCheckedChange={(on) => run(() => switchAssistantFunction(f.id, on))} />
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null
          )}
        </div>
        {blocked.length ? (
          <details>
            <summary className="cursor-pointer text-muted-foreground">Sempre escluse ({blocked.length})</summary>
            <ul className="mt-2 grid gap-x-6 gap-y-1 text-xs text-muted-foreground lg:grid-cols-2">
              {blocked.map((f) => (
                <li key={f.id}>
                  {f.title}: {f.why}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {tab === "public" ? (
          <p className="flex items-start gap-2 text-muted-foreground">
            <MessageCircle className="mt-0.5 size-4 shrink-0" />
            Perché l&apos;assistente risponda alle clienti serve anche un&apos;automazione “Messaggio WhatsApp ricevuto” con il passo “Assistente AI”.
          </p>
        ) : null}
      </div>
    </Panel>
  );
}
