/** Spiegazione semplice al posto dell'errore tecnico di Meta / Fusion WA. */
export function friendlyWhatsappError(error: string | null) {
  const text = (error ?? "").toLowerCase();
  if (/fetch failed|non raggiungibile|timeout|aborted|econn|enotfound|eai_again/.test(text)) {
    return "Non partito: per un momento il collegamento con WhatsApp non ha risposto. Il numero è giusto, rimandalo.";
  }
  if (/131026|not a valid whatsapp|undeliverable|non ha whatsapp/.test(text)) {
    return "Non consegnato: WhatsApp l'ha rifiutato (succede se la cliente ha bloccato il numero o non ha aggiornato l'app). Il numero di solito è giusto: chiamala o riprova più tardi.";
  }
  if (/131049|marketing|limit/.test(text)) return "Non consegnato: WhatsApp ha bloccato il messaggio per troppi invii promozionali. Riprova tra qualche giorno.";
  if (/131047|re-engagement|window/.test(text)) return "Non consegnato: è passato troppo tempo dall'ultimo messaggio della cliente. Usa un messaggio pronto.";
  return "Non consegnato. Controlla il numero o riprova più tardi.";
}

const TEMPLATE_LABELS: Record<string, string> = {
  conferma_appuntamento: "Conferma appuntamento",
  promemoria_appuntamento: "Promemoria appuntamento",
  proposta_orario: "Proposta di orario",
  link_pagamento: "Link di pagamento",
  consenso_da_firmare: "Consenso da firmare",
  richiesta_ricevuta: "Risposta alla richiesta",
  speed_to_lead: "Risposta alla richiesta",
  auguri_compleanno: "Auguri di compleanno",
  questionario_cliente: "Questionario",
};

/** Nome comprensibile del messaggio automatico (dal nome del template). */
export function whatsappMessageLabel(templateName: string | null) {
  if (!templateName) return "Messaggio automatico";
  if (templateName.startsWith("recension")) return "Richiesta recensione";
  return TEMPLATE_LABELS[templateName] ?? "Messaggio automatico";
}
