"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, Send } from "lucide-react";
import type { UnpaidEntry } from "@/lib/relance-unpaid";
import { DEFAULT_UNPAID_MESSAGE } from "@/lib/relance-unpaid-message";

// Relance des inscrits sans paiement : la liste se charge seule, les personnes ayant déjà essayé
// de payer sont décochées (à traiter à la main dans la Messagerie).

const MAX_PER_SEND = 10;
const PAUSE_SECONDS = { app: 1, whatsapp: 20 };

interface SendResult {
  phone: string;
  name: string;
  ok: boolean;
  reason: string | null;
}

function maskPhone(phone: string): string {
  return phone.length > 7 ? `${phone.slice(0, 5)}…${phone.slice(-2)}` : phone;
}

function formatDay(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Africa/Libreville" }) : "";
}

export function UnpaidRelanceSection() {
  const [entries, setEntries] = useState<UnpaidEntry[] | null>(null);
  const [channel, setChannel] = useState<"app" | "whatsapp">("app");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(DEFAULT_UNPAID_MESSAGE);
  const [results, setResults] = useState<SendResult[] | null>(null);
  const [busy, setBusy] = useState<"list" | "send" | null>(null);
  const [error, setError] = useState("");

  const call = async (action: "list" | "send") => {
    setBusy(action);
    setError("");
    try {
      const response = await fetch("/api/relance/unpaid", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ids: Array.from(selected), message }),
      });
      const data = (await response.json().catch(() => ({}))) as { entries?: UnpaidEntry[]; channel?: "app" | "whatsapp" | null; results?: SendResult[]; error?: string };
      if (data.entries && action === "list") {
        setEntries(data.entries);
        if (data.channel) setChannel(data.channel);
        // Par défaut : ceux qui n'ont jamais essayé de payer, dans la limite d'un envoi.
        setSelected(new Set(data.entries.filter((e) => !e.attempted).slice(0, MAX_PER_SEND).map((e) => e.id)));
      }
      if (data.results) setResults(data.results);
      if (!response.ok) setError(data.error || "Action impossible.");
    } catch {
      setError("Connexion impossible. Réessayez.");
    }
    setBusy(null);
  };

  useEffect(() => {
    void call("list");
    // Chargement unique à l'ouverture de la page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const count = selected.size;
  const tooMany = count > MAX_PER_SEND;
  const send = () => {
    if (!window.confirm(`Envoyer la relance ${channel === "app" ? "par notification ou e-mail" : "sur WhatsApp"} à ${count} personne${count > 1 ? "s" : ""} ?`)) return;
    void call("send");
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">Inscrits sans paiement</CardTitle>
        <Button variant="ghost" size="sm" onClick={() => void call("list")} disabled={busy !== null} aria-label="Recharger la liste">
          {busy === "list" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Inscrits des 30 derniers jours qui n&apos;ont jamais activé leur accès. Chacun reçoit le message avec son prénom et le lien
          de son espace{channel === "app" ? ", en notification de l'application ou, à défaut, par e-mail" : ", sur WhatsApp"}. Ceux qui ont déjà essayé de payer sont décochés : répondez-leur plutôt dans la Messagerie.
        </p>

        {entries === null && busy === "list" && <p className="text-sm text-muted-foreground">Chargement…</p>}
        {entries && entries.length === 0 && <p className="text-sm text-muted-foreground">Personne à relancer pour l&apos;instant.</p>}
        {entries && entries.length > 0 && (
          <ul className="divide-y text-sm">
            {entries.map((entry) => (
              <li key={entry.id}>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-3 py-2">
                  <input type="checkbox" className="h-4 w-4" checked={selected.has(entry.id)} onChange={() => toggle(entry.id)} />
                  <span className="flex-1">
                    <span className="font-medium">{entry.name || "Sans prénom"}</span>
                    <span className="ml-2 font-mono text-xs text-muted-foreground">{maskPhone(entry.phone)}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">{formatDay(entry.createdAt)}</span>
                  {entry.attempted && <Badge variant="outline">A essayé de payer</Badge>}
                </label>
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="unpaid-message">
            Message
          </label>
          <textarea
            id="unpaid-message"
            className="min-h-36 w-full rounded-md border bg-background p-3 text-sm"
            value={message}
            maxLength={900}
            onChange={(e) => setMessage(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">{"{prénom}"} et {"{lien}"} sont remplacés pour chaque personne. {"{lien}"} est obligatoire.</p>
        </div>

        <Button onClick={send} disabled={busy !== null || count === 0 || tooMany || !message.includes("{lien}")}>
          {busy === "send" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
          {busy === "send"
            ? `Envoi en cours… (jusqu'à ${Math.ceil((count * PAUSE_SECONDS[channel]) / 60)} min)`
            : `Relancer ${count} personne${count > 1 ? "s" : ""}`}
        </Button>
        {tooMany && <p className="text-sm text-destructive">{MAX_PER_SEND} personnes au plus par envoi : décochez-en quelques-unes.</p>}

        {error && (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" /> {error}
          </p>
        )}

        {results && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-sm font-medium">
              Résultat : {results.filter((r) => r.ok).length} envoyé{results.filter((r) => r.ok).length > 1 ? "s" : ""} sur {results.length}
            </p>
            <ul className="divide-y text-sm">
              {results.map((r) => (
                <li key={r.phone} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    {r.name || "Sans prénom"} <span className="font-mono text-xs text-muted-foreground">{maskPhone(r.phone)}</span>
                  </span>
                  {r.ok ? (
                    <span className="flex items-center gap-1 text-green-700">
                      <CheckCircle2 className="h-4 w-4" /> Envoyé
                    </span>
                  ) : (
                    <span className="text-destructive">{r.reason}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
