"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  deleteClient,
  getClientDeletionSummary,
  type ClientDeletionSummary,
} from "@/app/dashboard/clients/actions";

type DeleteClientDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clientId: string;
  clientName: string;
};

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function DeleteClientDialog({ open, onOpenChange, clientId, clientName }: DeleteClientDialogProps) {
  const router = useRouter();
  const [summary, setSummary] = useState<ClientDeletionSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    let active = true;
    getClientDeletionSummary(clientId).then((result) => {
      if (!active) return;
      if (result.success) setSummary(result.summary);
      else setError(result.error);
    });
    return () => {
      active = false;
    };
  }, [open, clientId]);

  function handleOpenChange(next: boolean) {
    if (!next) {
      setSummary(null);
      setError(null);
    }
    onOpenChange(next);
  }

  function handleDelete() {
    startTransition(async () => {
      const result = await deleteClient(clientId);
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      toast.success(`${clientName} eliminata.`);
      handleOpenChange(false);
      router.replace("/dashboard/clients");
      router.refresh();
    });
  }

  const lost = summary
    ? [
        summary.appointments ? plural(summary.appointments, "appuntamento", "appuntamenti") : null,
        summary.payments ? plural(summary.payments, "incasso", "incassi") : null,
        summary.consents ? plural(summary.consents, "consenso firmato", "consensi firmati") : null,
      ].filter(Boolean)
    : [];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Eliminare {clientName}?</DialogTitle>
          <DialogDescription>
            La scheda sparisce per sempre e non si può recuperare.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 text-sm">
          {error ? (
            <p className="text-destructive">{error}</p>
          ) : !summary ? (
            <p className="text-muted-foreground">Controllo cosa c&apos;è nella scheda…</p>
          ) : lost.length ? (
            <>
              <p>
                Con lei si cancellano anche: <strong>{lost.join(", ")}</strong>.
              </p>
              {summary.upcoming ? (
                <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
                  Ha {plural(summary.upcoming, "appuntamento in programma", "appuntamenti in programma")}: spariranno
                  dall&apos;agenda.
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-muted-foreground">Non ha appuntamenti, incassi né consensi.</p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
            Annulla
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={isPending || !summary}
            onClick={handleDelete}
          >
            {isPending ? "Elimino..." : "Elimina"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
