"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, CheckCircle2, Copy, Loader2, Wallet, X } from "lucide-react";
import { formatDate } from "@/lib/utils";

interface PaymentRow {
  id: string;
  demand_id: string;
  reference: string | null;
  amount: number | null;
  days: number | null;
  status: "pending" | "confirmed" | "rejected" | "a_verifier" | "failed" | "expired";
  /** manual : déclaration validée par l'agent ; portal : paiement Mobile Money en ligne. */
  provider?: string | null;
  paid_amount?: number | null;
  payment_system?: string | null;
  created_at: string;
  confirmed_at: string | null;
}

interface ClientRow {
  id: string;
  client_name: string | null;
  client_phone: string;
}

const STATUS = {
  pending: { label: "À vérifier", className: "bg-amber-500/20 text-amber-400" },
  confirmed: { label: "Validé", className: "bg-green-500/20 text-green-400" },
  rejected: { label: "Refusé", className: "bg-red-500/20 text-red-400" },
  a_verifier: { label: "À contrôler", className: "bg-amber-500/20 text-amber-400" },
  failed: { label: "Échoué", className: "bg-red-500/20 text-red-400" },
  expired: { label: "Expiré", className: "bg-muted text-muted-foreground" },
};

/** Statuts affichés : les tentatives en ligne en cours ou abandonnées (3 sur 4) ne sont pas listées. */
const SHOWN = ["pending", "confirmed", "rejected", "a_verifier"];

/**
 * Paiements déclarés par les abonnés. L'agent retrouve la référence dans son relevé Airtel Money,
 * puis valide : l'abonnement démarre et l'abonné reçoit sa première sélection sur WhatsApp.
 */
export default function PaiementsPage() {
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [clients, setClients] = useState<Map<string, ClientRow>>(new Map());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [missingTable, setMissingTable] = useState(false);
  const supabase = createClient();

  const load = useCallback(async () => {
    const read = (columns: string) =>
      supabase.from("subscription_payments").select(columns).in("status", SHOWN).order("created_at", { ascending: false }).limit(100);
    let { data, error: paymentsError } = await read("id, demand_id, reference, amount, days, status, created_at, confirmed_at, provider, paid_amount, payment_system");
    // Colonnes du paiement en ligne absentes (script SQL pas encore relancé) : lecture sans elles.
    if (paymentsError) ({ data, error: paymentsError } = await read("id, demand_id, reference, amount, days, status, created_at, confirmed_at"));
    // Table absente tant que le script SQL n'a pas été relancé.
    setMissingTable(!!paymentsError);
    const rows = (data || []) as unknown as PaymentRow[];
    setPayments(rows);

    const ids = Array.from(new Set(rows.map((p) => p.demand_id)));
    if (ids.length) {
      const { data: demandRows } = await supabase.from("client_demands").select("id, client_name, client_phone").in("id", ids);
      setClients(new Map(((demandRows || []) as unknown as ClientRow[]).map((c) => [c.id, c])));
    }
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (payment: PaymentRow, action: "activate" | "reject") => {
    const who = clients.get(payment.demand_id);
    const name = who?.client_name || who?.client_phone || "cet abonné";
    const question =
      action === "activate"
        ? `Avez-vous bien reçu ${payment.amount?.toLocaleString("fr-FR") ?? "?"} FCFA avec la référence ${payment.reference} ?\n\nL'abonnement de ${name} démarre et il reçoit sa première sélection sur WhatsApp.`
        : `Refuser la déclaration de ${name} (référence ${payment.reference}) ?`;
    if (!confirm(question)) return;

    setError(""); setSuccess(""); setBusy(payment.id);
    try {
      const res = await fetch(`/api/demands/${payment.demand_id}/subscription`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Action impossible");
      } else if (action === "reject") {
        setSuccess("Déclaration refusée.");
      } else {
        const added = typeof data.added === "number" ? data.added : 0;
        const selection = added ? ` avec ${added} annonce${added > 1 ? "s" : ""}` : "";
        setSuccess(data.notified ? `Abonnement activé. ${name} a reçu le message WhatsApp${selection}.` : `Abonnement activé, mais le message WhatsApp n'a pas pu partir. ${added ? `${added} annonce(s) ajoutée(s) à son espace.` : ""}`);
      }
      await load();
    } catch {
      setError("Connexion impossible. Réessayez.");
    }
    setBusy(null);
  };

  // Paiement en ligne « à contrôler » : nouvelle lecture du portail (montant mis à jour, accès à ouvrir).
  const recheck = async (payment: PaymentRow) => {
    setError(""); setSuccess(""); setBusy(payment.id);
    try {
      const res = await fetch(`/api/payments/${payment.id}/recheck`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setError(data.error || "Vérification impossible");
      else if (data.portalDown) setError("Le portail de paiement ne répond pas. Réessayez dans quelques minutes.");
      else if (data.status === "success") setSuccess("Paiement confirmé : l'accès de l'abonné est ouvert.");
      else if (data.status === "a_verifier") setError("Toujours à contrôler : le montant payé est inférieur au prix de la formule. Vérifiez dans futursowax.com/gestion, puis activez l'abonné depuis l'écran Clients si le paiement est bon.");
      else setError("Ce paiement n'est pas confirmé par le portail.");
      await load();
    } catch {
      setError("Connexion impossible. Réessayez.");
    }
    setBusy(null);
  };

  const copy = async (reference: string) => {
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(reference);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Presse-papiers refusé : la référence reste lisible à l'écran.
    }
  };

  const pending = payments.filter((p) => p.status === "pending" || p.status === "a_verifier");
  const processed = payments.filter((p) => p.status !== "pending" && p.status !== "a_verifier").slice(0, 30);

  const row = (p: PaymentRow) => {
    const who = clients.get(p.demand_id);
    return (
      <Card key={p.id} className={p.status === "pending" || p.status === "a_verifier" ? "border-amber-500/60" : ""}>
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={STATUS[p.status].className}>{STATUS[p.status].label}</Badge>
              {p.provider === "portal" && <Badge variant="outline">En ligne{p.payment_system ? ` · ${p.payment_system}` : ""}</Badge>}
              <span className="font-medium">{who?.client_name || "Abonné sans nom"}</span>
              <span className="text-sm text-muted-foreground">{who?.client_phone}</span>
            </div>
            <p className="text-sm">
              <span className="font-bold">{p.amount?.toLocaleString("fr-FR") ?? "?"} FCFA</span> pour {p.days ?? "?"} jour{(p.days ?? 0) > 1 ? "s" : ""} · référence{" "}
              <span className={`font-mono font-bold ${p.provider === "portal" ? "text-xs break-all" : "text-base"}`}>{p.reference || "non fournie"}</span>
              {p.reference && (
                <button type="button" className="ml-2 inline-flex items-center text-xs text-primary hover:underline" onClick={() => copy(p.reference as string)}>
                  <Copy className="h-3 w-3 mr-1" />{copied === p.reference ? "Copiée" : "Copier"}
                </button>
              )}
            </p>
            {p.status === "a_verifier" && (
              <p className="text-sm text-amber-400">
                Payé en ligne{typeof p.paid_amount === "number" ? ` : ${p.paid_amount.toLocaleString("fr-FR")} FCFA reçus` : ""}, mais rien n&apos;a été activé. Contrôlez dans futursowax.com/gestion.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {p.provider === "portal" ? "Lancé" : "Déclaré"} le {formatDate(p.created_at)}
              {p.confirmed_at ? ` · traité le ${formatDate(p.confirmed_at)}` : ""}
            </p>
          </div>
          {p.status === "a_verifier" && (
            <div className="flex flex-wrap gap-2 shrink-0">
              <Button size="sm" variant="outline" disabled={busy === p.id} onClick={() => recheck(p)}>
                {busy === p.id ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1" />} Revérifier
              </Button>
            </div>
          )}
          {p.status === "pending" && (
            <div className="flex flex-wrap gap-2 shrink-0">
              <Button size="sm" className="bg-green-600 hover:bg-green-700 text-white" disabled={busy === p.id} onClick={() => act(p, "activate")}>
                {busy === p.id ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <CheckCircle2 className="h-4 w-4 mr-1" />} Valider le paiement
              </Button>
              <Button size="sm" variant="outline" disabled={busy === p.id} onClick={() => act(p, "reject")}>
                <X className="h-4 w-4 mr-1" /> Refuser
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Paiements</h1>
        <p className="text-muted-foreground mt-1">
          Les paiements en ligne (Airtel Money, Moov Money) sont confirmés automatiquement : l&apos;accès s&apos;ouvre sans action de votre part. Les paiements par code marchand restent à valider : retrouvez la référence dans votre relevé, puis validez.
        </p>
      </div>

      {error && <div className="p-3 rounded-md bg-destructive/10 text-destructive text-sm flex items-start gap-2"><AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />{error}</div>}
      {success && <div className="p-3 rounded-md bg-green-500/10 text-green-400 text-sm flex items-start gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />{success}</div>}
      {missingTable && <div className="p-3 rounded-md bg-amber-500/10 text-amber-400 text-sm">La table des paiements est absente : relancez supabase_schema.sql dans Supabase.</div>}

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-xl font-semibold">À vérifier ({pending.length})</h2>
            {pending.length ? pending.map(row) : (
              <Card><CardContent className="p-8 text-center text-muted-foreground">
                <Wallet className="h-10 w-10 mx-auto mb-2" />Aucun paiement en attente.
              </CardContent></Card>
            )}
          </section>
          {!!processed.length && (
            <section className="space-y-3">
              <h2 className="text-xl font-semibold">Derniers paiements traités</h2>
              {processed.map(row)}
            </section>
          )}
        </>
      )}
    </div>
  );
}
