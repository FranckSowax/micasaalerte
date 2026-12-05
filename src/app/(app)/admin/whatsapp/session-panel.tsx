"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Loader2, RefreshCw, Smartphone } from "lucide-react";

// Numéro WhatsApp de la plateforme : état de la connexion, et changement de numéro par QR code.

interface SessionState {
  status: string;
  phone?: string | null;
  name?: string | null;
  qr?: string | null;
  error?: string;
}

const LABELS: Record<string, { text: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  WORKING: { text: "Connecté", variant: "default" },
  SCAN_QR_CODE: { text: "QR code à scanner", variant: "secondary" },
  STARTING: { text: "Démarrage…", variant: "outline" },
  STOPPED: { text: "Arrêté", variant: "destructive" },
  FAILED: { text: "En échec", variant: "destructive" },
};

/** Délai entre deux rafraîchissements : le QR code de WhatsApp change toutes les 20 s environ. */
const POLL_MS = 5_000;

function formatPhone(phone: string): string {
  return phone.startsWith("241") ? `+241 ${phone.slice(3).replace(/(\d{2})(?=\d)/g, "$1 ")}` : `+${phone}`;
}

export function WhatsAppSessionPanel() {
  const [state, setState] = useState<SessionState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/whatsapp/session", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as SessionState;
      if (!response.ok) setError(data.error || "Lecture impossible.");
      else setState(data);
    } catch {
      setError("Connexion impossible.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Rafraîchit tant que la session n'est pas connectée (QR code qui change, démarrage).
  const waiting = state !== null && state.status !== "WORKING";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);

  const act = async (action: "relink" | "start") => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/whatsapp/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) setError(data.error || "Action impossible.");
      await load();
    } catch {
      setError("Connexion impossible.");
    }
    setBusy(false);
  };

  const relink = () => {
    if (
      !window.confirm(
        "Déconnecter le numéro WhatsApp actuel ? Plus aucun message ne partira (alertes, robot, codes) tant que le nouveau numéro n'aura pas scanné le QR code."
      )
    )
      return;
    void act("relink");
  };

  const label = state ? LABELS[state.status] ?? { text: state.status, variant: "outline" as const } : null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Smartphone className="h-5 w-5" /> Numéro WhatsApp de la plateforme
        </CardTitle>
        <Button variant="ghost" size="sm" onClick={() => void load()} aria-label="Actualiser l'état">
          <RefreshCw className="h-4 w-4" />
        </Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {!state && !error && <p className="text-sm text-muted-foreground">Chargement…</p>}

        {state && label && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant={label.variant}>{label.text}</Badge>
            {state.status === "WORKING" && state.phone && (
              <span>
                <span className="font-mono">{formatPhone(state.phone)}</span>
                {state.name ? <span className="text-muted-foreground"> · {state.name}</span> : null}
              </span>
            )}
          </div>
        )}

        {state?.status === "SCAN_QR_CODE" && (
          <div className="space-y-3">
            {state.qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={state.qr} alt="QR code à scanner avec WhatsApp" className="h-64 w-64 rounded-md border bg-white p-2" />
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> QR code en préparation…
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              Sur le téléphone du nouveau numéro : WhatsApp › Appareils connectés › Connecter un appareil, puis scannez ce QR code. Il se
              renouvelle tout seul.
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {state && ["WORKING", "FAILED", "STOPPED"].includes(state.status) && (
            <Button variant={state.status === "WORKING" ? "outline" : "default"} onClick={relink} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Changer de numéro
            </Button>
          )}
          {state && ["STOPPED", "FAILED", "NO_SESSION"].includes(state.status) && (
            <Button variant="outline" onClick={() => void act("start")} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Relancer la session
            </Button>
          )}
        </div>

        {error && (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <AlertCircle className="h-4 w-4" /> {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
