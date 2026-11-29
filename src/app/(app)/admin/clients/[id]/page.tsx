"use client";

import { use, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, Eye, EyeOff, Loader2, Phone, Video } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { HIDDEN_REASON_LABELS, type HiddenReason } from "@/lib/send-visibility";
import { formatDate, formatPrice, getTypeBienLabel } from "@/lib/utils";

// Fiche client : toutes les annonces envoyées à l'abonné, son tri, et ce que son espace masque.

interface SendItem {
  sendId: string;
  annonceId: string;
  sentAt: string | null;
  sendStatus: string | null;
  clientStatus: string;
  feedback: string | null;
  shown: boolean;
  hiddenReason: HiddenReason | null;
  score: number | null;
  annonce: {
    typeOffre: string | null;
    typeBien: string | null;
    prix: number | null;
    devise: string | null;
    quartier: string | null;
    ville: string | null;
    chambres: number | null;
    status: string | null;
    image: string | null;
    source: "tiktok" | "facebook";
    publishedAt: string | null;
  } | null;
}

interface Payload {
  demand: { id: string; name: string | null; phone: string; minScore: number };
  items: SendItem[];
  truncated: boolean;
}

const VIEWS = [
  ["all", "Toutes"],
  ["shown", "Visibles par le client"],
  ["hidden", "Masquées"],
  ["new", "À trier"],
  ["kept", "Retenues"],
  ["removed", "Écartées"],
  ["deleted", "Supprimées"],
] as const;
type View = (typeof VIEWS)[number][0];

const CLIENT_STATUS: Record<string, { label: string; className: string }> = {
  new: { label: "À trier", className: "bg-sky-500/15 text-sky-400" },
  kept: { label: "Retenue", className: "bg-green-500/15 text-green-400" },
  removed: { label: "Écartée", className: "bg-amber-500/15 text-amber-400" },
  deleted: { label: "Supprimée", className: "bg-red-500/15 text-red-400" },
};

const FEEDBACK_LABELS: Record<string, string> = {
  pertinente: "Pertinente",
  prix: "Trop cher",
  quartier: "Mauvais quartier",
  type: "Mauvais type de bien",
  equipement: "Équipement manquant",
  indisponible: "Plus disponible",
  arnaque: "Arnaque signalée",
};

function matchesView(item: SendItem, view: View): boolean {
  if (view === "all") return true;
  if (view === "shown") return item.shown;
  if (view === "hidden") return !item.shown;
  return item.clientStatus === view;
}

export default function ClientSendsPage(props: { params: Promise<{ id: string }> }) {
  const { id } = use(props.params);
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>("all");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/demands/${id}/sends`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) setError(body.error || "Chargement impossible");
        else setData(body as Payload);
      })
      .catch(() => {
        if (!cancelled) setError("Chargement impossible");
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const counts = useMemo(() => {
    const result = {} as Record<View, number>;
    for (const [key] of VIEWS) result[key] = data ? data.items.filter((i) => matchesView(i, key)).length : 0;
    return result;
  }, [data]);

  const reasons = useMemo(() => {
    const result: Partial<Record<HiddenReason, number>> = {};
    for (const i of data?.items || []) if (i.hiddenReason) result[i.hiddenReason] = (result[i.hiddenReason] ?? 0) + 1;
    return Object.entries(result).sort((a, b) => b[1] - a[1]) as [HiddenReason, number][];
  }, [data]);

  const visible = (data?.items || []).filter((i) => matchesView(i, view));

  return (
    <div className="space-y-6">
      <Link href="/admin/clients" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Clients
      </Link>

      {error && (
        <div className="p-3 rounded-md bg-destructive/10 text-destructive text-sm flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          {error}
        </div>
      )}

      {!data && !error ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" aria-label="Chargement" />
        </div>
      ) : data ? (
        <>
          <div>
            <h1 className="text-3xl font-bold">{data.demand.name || "Sans nom"}</h1>
            <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-1.5">
              <Phone className="h-4 w-4" aria-hidden="true" /> {data.demand.phone}
              <span className="mx-1">·</span>
              {data.items.length} envoi{data.items.length > 1 ? "s" : ""}
              {data.truncated ? " (les 500 plus récents)" : ""}
            </p>
          </div>

          <nav className="flex flex-wrap gap-2" aria-label="Filtrer les annonces envoyées">
            {VIEWS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                onClick={() => setView(key)}
                className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${
                  view === key ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-accent"
                }`}
              >
                {label} <span className="tabular-nums opacity-80">({counts[key]})</span>
              </button>
            ))}
          </nav>

          {reasons.length > 0 && (view === "hidden" || view === "all") && (
            <Card>
              <CardContent className="p-4 text-sm">
                <p className="text-muted-foreground mb-2">Pourquoi certaines annonces ne sont plus visibles dans l&apos;espace du client :</p>
                <ul className="space-y-1">
                  {reasons.map(([reason, n]) => (
                    <li key={reason} className="flex justify-between gap-4">
                      <span>{HIDDEN_REASON_LABELS[reason]}</span>
                      <span className="tabular-nums">{n}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {!visible.length ? (
            <Card>
              <CardContent className="p-10 text-center text-muted-foreground">Aucune annonce dans cette vue.</CardContent>
            </Card>
          ) : (
            <div className="space-y-2">
              {visible.map((item) => {
                const a = item.annonce;
                const status = CLIENT_STATUS[item.clientStatus] ?? CLIENT_STATUS.new;
                const body = (
                  <div className="flex gap-3">
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
                      {a?.image && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.image} alt="" className="h-full w-full object-cover" loading="lazy" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">
                          {a ? (
                            <>
                              <span className="capitalize">{a.typeOffre || "Annonce"}</span>
                              {a.typeBien && ` · ${getTypeBienLabel(a.typeBien)}`}
                              {a.chambres ? ` · ${a.chambres} ch.` : ""}
                            </>
                          ) : (
                            "Annonce supprimée"
                          )}
                        </p>
                        {a?.source === "tiktok" && <Video className="h-3.5 w-3.5 text-pink-400" aria-label="TikTok" />}
                        {a?.prix != null && <span className="font-semibold text-primary text-sm">{formatPrice(a.prix, a.devise || "FCFA")}</span>}
                      </div>
                      <p className="text-sm text-muted-foreground truncate">
                        {[a?.quartier, a?.ville].filter(Boolean).join(", ") || "Lieu inconnu"}
                        {" · envoyée le "}
                        {formatDate(item.sentAt)}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Badge className={`text-xs ${status.className}`}>{status.label}</Badge>
                        {item.feedback && <Badge variant="outline" className="text-xs">{FEEDBACK_LABELS[item.feedback] ?? item.feedback}</Badge>}
                        {item.shown ? (
                          <Badge variant="outline" className="text-xs text-green-400 border-green-500/30">
                            <Eye className="h-3 w-3 mr-1" aria-hidden="true" /> Visible par le client
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-xs text-muted-foreground">
                            <EyeOff className="h-3 w-3 mr-1" aria-hidden="true" />
                            {item.hiddenReason ? HIDDEN_REASON_LABELS[item.hiddenReason] : "Masquée"}
                          </Badge>
                        )}
                        {item.score !== null && (
                          <Badge variant="outline" className="text-xs tabular-nums" title={`Seuil d'envoi : ${data.demand.minScore}`}>
                            Score {item.score}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                );
                return (
                  <Card key={item.sendId}>
                    <CardContent className="p-3">
                      {a ? (
                        <Link href={`/admin/annonces/${item.annonceId}`} className="block rounded-md hover:bg-accent/40 transition-colors">
                          {body}
                        </Link>
                      ) : (
                        body
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
