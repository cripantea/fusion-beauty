"use client";

import { AlertTriangle, Check, Copy, MessageCircle, Phone } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Panel } from "@/components/boutique";
import { Button } from "@/components/ui/button";

import { markFailedMessageHandled, type FailedMessageDTO } from "./actions";

const dayFormatter = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", weekday: "long", day: "numeric", month: "long" });
const timeFormatter = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", hour: "2-digit", minute: "2-digit" });
const romeDay = new Intl.DateTimeFormat("it-IT", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" });

function when(date: Date) {
  const day = romeDay.format(date) === romeDay.format(new Date()) ? "oggi" : dayFormatter.format(date);
  return `${day} alle ${timeFormatter.format(date)}`;
}

/** Messaggi automatici che WhatsApp non ha consegnato: da mandare a mano, poi "Fatto". */
export function FailedMessagesPanel({ messages }: { messages: FailedMessageDTO[] }) {
  const [handled, setHandled] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();
  const visible = messages.filter((m) => !handled.has(m.id));
  if (visible.length === 0) return null;

  function markHandled(id: string) {
    setHandled((current) => new Set(current).add(id));
    startTransition(async () => {
      const result = await markFailedMessageHandled(id);
      if (!result.success) {
        toast.error("Non sono riuscita a segnarlo come fatto. Riprova.");
        setHandled((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    });
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Testo copiato: incollalo su WhatsApp dal telefono.");
    } catch {
      toast.error("Copia non riuscita: seleziona il testo a mano.");
    }
  }

  return (
    <Panel
      tone="wine"
      icon={AlertTriangle}
      title={
        visible.length === 1
          ? "1 messaggio automatico non è partito: mandalo a mano"
          : `${visible.length} messaggi automatici non sono partiti: mandali a mano`
      }
    >
      <ul className="divide-y divide-wine/10">
        {visible.map((message) => (
          <li key={message.id} className="space-y-2 p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline gap-x-2">
              {message.client ? (
                <Link href={`/dashboard/clients/${message.client.id}`} className="font-semibold hover:underline">
                  {message.client.name}
                </Link>
              ) : (
                <span className="font-semibold">+{message.phone}</span>
              )}
              <span className="text-sm text-muted-foreground">
                {message.label} · {when(message.createdAt)}
              </span>
            </div>
            <p className="text-sm text-wine">{message.reason}</p>
            <details className="text-sm">
              <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Testo del messaggio</summary>
              <p className="mt-2 whitespace-pre-wrap rounded-lg bg-muted/60 p-3">{message.body}</p>
            </details>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="outline" className="h-9 rounded-lg" nativeButton={false} render={<a href={`tel:+${message.phone}`} />}>
                <Phone className="size-4" />
                Chiama
              </Button>
              {message.client ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 rounded-lg"
                  nativeButton={false}
                  render={<Link href={`/dashboard/messages?cliente=${message.client.id}`} />}
                >
                  <MessageCircle className="size-4" />
                  Apri chat
                </Button>
              ) : null}
              <Button size="sm" variant="outline" className="h-9 rounded-lg" onClick={() => copy(message.body)}>
                <Copy className="size-4" />
                Copia testo
              </Button>
              <Button size="sm" className="h-9 rounded-lg sm:ml-auto" onClick={() => markHandled(message.id)}>
                <Check className="size-4" />
                Fatto
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
