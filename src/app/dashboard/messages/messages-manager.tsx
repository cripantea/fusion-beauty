"use client";

import { MessageCircle } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";

import type { ConversationDTO } from "./actions";
import { Inbox } from "./wa/inbox";

export function MessagesManager({
  connected,
  phoneNumber,
  isAdmin,
  initialConversations,
  initialClient,
}: {
  connected: boolean;
  phoneNumber: string | null;
  isAdmin: boolean;
  initialConversations: ConversationDTO[];
  /** Arrivando dalla scheda cliente: si apre la sua chat, o il primo messaggio se non c'è ancora. */
  initialClient: { id: string; name: string; phone: string } | null;
}) {
  if (!connected) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-10 text-center">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-[#25D366]/10">
          <MessageCircle className="size-7 text-[#25D366]" />
        </div>
        <h1 className="text-2xl font-semibold">Conversazioni WhatsApp</h1>
        <p className="text-muted-foreground">
          Collega il numero WhatsApp del centro per leggere e rispondere alle clienti da qui, e per inviare conferme e promemoria
          automatici.
        </p>
        {isAdmin ? (
          <Button nativeButton={false} render={<Link href="/dashboard/whatsapp" />}>
            Collega WhatsApp
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">Chiedi all&apos;amministratrice del centro di collegarlo.</p>
        )}
      </div>
    );
  }

  return <Inbox phoneNumber={phoneNumber} initialConversations={initialConversations} initialClient={initialClient} />;
}
