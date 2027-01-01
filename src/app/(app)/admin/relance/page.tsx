"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, CheckCircle2, Loader2, Send } from "lucide-react";
import type { RelanceEntry } from "@/lib/relance";
import { UnpaidRelanceSection } from "./unpaid-section";

// Relance ponctuelle : coller des numéros, vérifier la liste, puis envoyer le message à chacun.
// Les personnes déjà inscrites sont retirées : elles s'activent depuis Clients.

const DEFAULT_MESSAGE =
  "Bonjour, vous avez essayé de vous inscrire à Mi Casa Gabon mais votre code n'est pas arrivé : c'était de notre faute, avec l'ancienne et la nouvelle numérotation. C'est réparé. Réinscrivez-vous ici : https://www.micasagabon.com/signup. Pour nous excuser, vos 2 premiers jours d'alertes sont offerts.";

const STATUS_LABEL: Record<RelanceEntry["status"], { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  send: { label: "Sera relancé", variant: "default" },
  client: { label: "Déjà inscrit : activer depuis Clients", variant: "secondary" },
  duplicate: { label: "En double", variant: "outline" },
  invalid: { label: "Numéro invalide", variant: "destructive" },
};

interface SendResult {
  phone: string;
  ok: boolean;
  reason: string | null;
}

export default function RelancePage() {
  const [numbers, setNumbers] = useState("");
  const [message, setMessage] = useState(DEFAULT_MESSAGE);
  const [entries, setEntries] = useState<RelanceEntry[] | null>(null);
  const [checkedFor, setCheckedFor] = useState("");
  const [results, setResults] = useState<SendResult[] | null>(null);
  const [busy, setBusy] = useState<"check" | "send" | null>(null);
  const [error, setError] = useState("");

  const recipients = entries?.filter((e) => e.status === "send") ?? [];
  // L'envoi n'est possible que pour la liste vérifiée, telle qu'elle est affichée.
  const upToDate = entries !== null && checkedFor === numbers;

  const call = async (action: "check" | "send") => {
    setBusy(action);
    setError("");
    try {
      const response = await fetch("/api/relance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, numbers, message }),
      });
      const data = (await response.json().catch(() => ({}))) as { entries?: RelanceEntry[]; results?: SendResult[]; error?: string };
      if (data.entries) {
        setEntries(data.entries);
        setCheckedFor(numbers);
      }
      if (data.results) setResults(data.results);
      if (!response.ok) setError(data.error || "Action impossible.");
    } catch {
      setError("Connexion impossible. Réessayez.");
    }
    setBusy(null);
  };

  const send = () => {
    if (!window.confirm(`Envoyer ce message sur WhatsApp à ${recipients.length} personne${recipients.length > 1 ? "s" : ""} ?`)) return;
    void call("send");
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-bold">Relance</h1>
        <p className="text-sm text-muted-foreground">
          Un message aux inscrits qui n&apos;ont pas encore payé, ou à des personnes qui n&apos;ont pas pu s&apos;inscrire. Dix personnes
          par envoi, trois envois par heure au plus.
        </p>
      </div>

      <UnpaidRelanceSection />

      <div className="pt-2">
        <h2 className="text-lg font-semibold">Relance par numéros</h2>
        <p className="text-sm text-muted-foreground">
          Pour des personnes non inscrites : cet envoi passe seulement par WhatsApp et ne fonctionne que si WhatsApp est en service.
          L&apos;ancienne numérotation (241 07 / 241 06…) est essayée aussi, avec 20 secondes entre chaque personne ; la relance
          s&apos;arrête d&apos;elle-même si WhatsApp freine.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Numéros</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <textarea
            aria-label="Numéros à relancer, un par ligne"
            className="min-h-40 w-full rounded-md border bg-background p-3 font-mono text-sm"
            placeholder={"Un numéro par ligne, avec l'indicatif\n24177000000"}
            value={numbers}
            onChange={(e) => setNumbers(e.target.value)}
          />
          <Button onClick={() => void call("check")} disabled={busy !== null || !numbers.trim()} variant="outline">
            {busy === "check" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Vérifier la liste
          </Button>
        </CardContent>
      </Card>

      {entries && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              2. Liste vérifiée : {recipients.length} à relancer sur {entries.length}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {entries.map((entry, i) => (
                <li key={`${entry.input}-${i}`} className="flex items-center justify-between gap-3 py-2">
                  <span className="font-mono">{entry.phone || entry.input}</span>
                  <Badge variant={STATUS_LABEL[entry.status].variant}>{STATUS_LABEL[entry.status].label}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">3. Message</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <textarea
            aria-label="Message envoyé à chaque personne"
            className="min-h-32 w-full rounded-md border bg-background p-3 text-sm"
            value={message}
            maxLength={1000}
            onChange={(e) => setMessage(e.target.value)}
          />
          <Button onClick={send} disabled={busy !== null || !upToDate || recipients.length === 0 || !message.trim()}>
            {busy === "send" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            {busy === "send" ? `Envoi en cours… (jusqu'à ${Math.ceil((recipients.length * 20) / 60)} min)` : `Envoyer à ${recipients.length} personne${recipients.length > 1 ? "s" : ""}`}
          </Button>
          {entries && !upToDate && <p className="text-sm text-muted-foreground">La liste a changé : vérifiez-la à nouveau avant d&apos;envoyer.</p>}
        </CardContent>
      </Card>

      {error && (
        <p className="flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4" /> {error}
        </p>
      )}

      {results && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Résultat : {results.filter((r) => r.ok).length} envoyé{results.filter((r) => r.ok).length > 1 ? "s" : ""} sur {results.length}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {results.map((r) => (
                <li key={r.phone} className="flex items-center justify-between gap-3 py-2">
                  <span className="font-mono">{r.phone}</span>
                  {r.ok ? (
                    <span className="flex items-center gap-1 text-green-700"><CheckCircle2 className="h-4 w-4" /> Envoyé</span>
                  ) : (
                    <span className="text-destructive">{r.reason}</span>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
