"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fillQuickReply, STAGE_LABEL, type QuickReply } from "@/lib/inbox";
import { cn, formatPrice, getTypeBienLabel, getTypeOffreLabel } from "@/lib/utils";
import type { Plan, ThreadClient } from "./page";

// Panneaux de la zone de réponse : phrases rapides, médiathèque, annonces, abonnement.

const FIELD = "w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

// ---------------------------------------------------------------------------
// Phrases rapides : communes à l'équipe, modifiables par le compte principal.
// ---------------------------------------------------------------------------

export function QuickRepliesPanel(props: { replies: QuickReply[]; canEdit: boolean; onChange: (replies: QuickReply[]) => void; onInsert: (text: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<QuickReply[]>(props.replies);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setSaving(true);
    setError("");
    const res = await fetch("/api/inbox/quick-replies", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ replies: rows }) });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return setError(data.error || "Enregistrement impossible.");
    props.onChange(data.replies || []);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">Variables : {"{prenom}"}, {"{nom}"}, {"{numero}"} — remplies avec les données du client.</p>
        {rows.map((row, i) => (
          <div key={row.id} className="space-y-1.5 rounded-md border border-border p-2">
            <div className="flex gap-1.5">
              <input value={row.title} onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, title: e.target.value } : r)))} placeholder="Titre" aria-label="Titre de la phrase" maxLength={60} className={FIELD} />
              <button onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Retirer « ${row.title || "sans titre"} »`} className="rounded-md p-2 text-muted-foreground hover:bg-accent">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <textarea value={row.text} onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, text: e.target.value } : r)))} rows={2} placeholder="Texte de la phrase" aria-label="Texte de la phrase" maxLength={1500} className={FIELD} />
          </div>
        ))}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setRows([...rows, { id: `r${Date.now()}`, title: "", text: "" }])}>
            <Plus className="mr-1 h-4 w-4" /> Ajouter
          </Button>
          <Button size="sm" onClick={save} disabled={saving}>{saving ? "Enregistrement…" : "Enregistrer"}</Button>
          <Button size="sm" variant="ghost" onClick={() => { setRows(props.replies); setEditing(false); }}>Annuler</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {!props.replies.length && <p className="text-sm text-muted-foreground">Aucune phrase rapide.</p>}
      <div className="grid gap-1.5 sm:grid-cols-2">
        {props.replies.map((r) => (
          <button key={r.id} onClick={() => props.onInsert(r.text)} className="rounded-md border border-border p-2 text-left hover:bg-accent">
            <span className="block text-sm font-medium">{r.title}</span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{r.text}</span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">La phrase remplit votre réponse : relisez-la avant d&apos;envoyer.</p>
      {props.canEdit && <Button size="sm" variant="outline" onClick={() => { setRows(props.replies); setEditing(true); }}>Modifier les phrases</Button>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Médiathèque : photos et vidéos déjà en ligne (celles de l'onglet Diffusion).
// ---------------------------------------------------------------------------

interface MediaItem {
  id: string;
  url: string;
  kind: "image" | "video";
  title: string;
  caption: string;
}

export function MediaPanel(props: { sending: boolean; caption: string; onSend: (item: MediaItem) => void }) {
  const [items, setItems] = useState<MediaItem[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<MediaItem | null>(null);

  useEffect(() => {
    fetch("/api/diffusion/media", { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) return setError(data.error || "Médiathèque illisible.");
        setItems(data.media || []);
      })
      .catch(() => setError("Médiathèque illisible."));
  }, []);

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!items) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</p>;
  if (!items.length) return <p className="text-sm text-muted-foreground">Médiathèque vide : ajoutez des photos et des vidéos depuis l&apos;onglet Diffusion, ou joignez un fichier avec le trombone.</p>;
  const caption = picked ? props.caption.trim() || picked.caption : "";
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {items.map((m) => (
          <button key={m.id} onClick={() => setPicked(m)} aria-pressed={picked?.id === m.id} className={cn("overflow-hidden rounded-md border-2 text-left", picked?.id === m.id ? "border-primary" : "border-transparent")}>
            {m.kind === "video" ? (
              <video src={m.url} muted preload="metadata" className="aspect-square w-full bg-muted object-cover" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={m.url} alt={m.title || "Photo de la médiathèque"} loading="lazy" className="aspect-square w-full bg-muted object-cover" />
            )}
            <span className="block truncate px-1 py-0.5 text-[11px]">{m.kind === "video" ? "🎬 " : ""}{m.title || "Sans titre"}</span>
          </button>
        ))}
      </div>
      {picked && (
        <div className="space-y-2 rounded-md border border-border p-2">
          <p className="text-xs text-muted-foreground">Légende envoyée : {caption ? `« ${caption.slice(0, 160)}${caption.length > 160 ? "…" : ""} »` : "aucune (écrivez-la dans la zone de réponse)"}</p>
          <Button size="sm" onClick={() => props.onSend(picked)} disabled={props.sending}>
            {props.sending ? "Envoi…" : `Envoyer ${picked.kind === "video" ? "cette vidéo" : "cette photo"}`}
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Annonces : la sélection envoyée au client (une fiche par annonce, puis un récapitulatif).
// ---------------------------------------------------------------------------

interface AnnonceItem {
  id: string;
  typeOffre: string | null;
  typeBien: string | null;
  prix: number | null;
  devise: string | null;
  quartier: string | null;
  ville: string | null;
  chambres: number | null;
  image: string | null;
  score: number | null;
  eligible: boolean | null;
  alreadySent: boolean;
}

interface SendResult {
  sent: number;
  total: number;
  addedToSpace: number;
  steps: { label: string; ok: boolean; error?: string; warning?: string }[];
}

const MAX_SELECTION = 8;

export function AnnoncesPanel(props: { conversationId: string; clientName: string | null; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<AnnonceItem[] | null>(null);
  const [hasDemand, setHasDemand] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [withContact, setWithContact] = useState(false);
  const [intro, setIntro] = useState(() => fillQuickReply("Bonjour {prenom}, voici une sélection d'annonces qui peuvent vous intéresser :", { name: props.clientName }));
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/inbox/${props.conversationId}/annonces?q=${encodeURIComponent(q)}`, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.error || "Annonces illisibles.");
    setItems(data.annonces || []);
    setHasDemand(data.hasDemand === true);
    return data.accessActive === true;
  }, [props.conversationId, q]);

  useEffect(() => {
    const timer = setTimeout(load, q ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, q]);

  // Contact de l'annonceur : proposé d'office aux abonnés dont l'accès est en cours, réservé sinon.
  useEffect(() => {
    load().then((active) => setWithContact(active === true));
    // Une seule fois à l'ouverture : ensuite la case appartient à la personne.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_SELECTION ? p : [...p, id]));

  const send = async () => {
    setSending(true);
    setError("");
    setResult(null);
    try {
      const res = await fetch(`/api/inbox/${props.conversationId}/annonces`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ annonceIds: picked, withContact, intro }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error || "Envoi impossible.");
      setResult(data);
      if (data.sent === data.total) setPicked([]);
      props.onDone();
      load();
    } catch {
      setError("Envoi interrompu : vérifiez dans le fil ce qui est parti avant de renvoyer.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer : quartier, type de bien…" aria-label="Filtrer les annonces" className={FIELD} />
      {!items && !error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</p>}
      {items && !items.length && <p className="text-sm text-muted-foreground">Aucune annonce en cours ne correspond.</p>}
      {items && items.length > 0 && (
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {items.map((a) => {
            const checked = picked.includes(a.id);
            return (
              <li key={a.id}>
                <label className={cn("flex cursor-pointer items-center gap-2 rounded-md border p-1.5", checked ? "border-primary bg-primary/5" : "border-border hover:bg-accent")}>
                  <input type="checkbox" checked={checked} onChange={() => toggle(a.id)} className="h-4 w-4 shrink-0" />
                  {a.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.image} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded object-cover" />
                  ) : (
                    <span className="h-12 w-12 shrink-0 rounded bg-muted" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {[a.typeOffre ? getTypeOffreLabel(a.typeOffre) : null, a.typeBien ? getTypeBienLabel(a.typeBien) : "Logement", a.chambres ? `${a.chambres} ch.` : null].filter(Boolean).join(" · ")}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {a.prix ? formatPrice(a.prix, a.devise || "FCFA") : "Prix à confirmer"} · {[a.quartier, a.ville].filter(Boolean).join(", ") || "lieu non précisé"}
                    </span>
                    <span className="flex flex-wrap gap-1 text-[10px]">
                      {a.score !== null && <span className={cn("rounded-full px-1.5", a.eligible ? "bg-green-500/20 text-green-600" : "bg-muted text-muted-foreground")}>{a.eligible ? `correspond · ${a.score}` : "hors critères"}</span>}
                      {a.alreadySent && <span className="rounded-full bg-muted px-1.5 text-muted-foreground">déjà reçue</span>}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <label className="block space-y-1">
        <span className="text-xs font-medium">Mot d&apos;accueil (facultatif)</span>
        <textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={2} maxLength={600} className={FIELD} />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={withContact} onChange={(e) => setWithContact(e.target.checked)} className="mt-0.5 h-4 w-4" />
        <span>
          Inclure le contact de l&apos;annonceur
          <span className="block text-xs text-muted-foreground">Sans cette case, le client reçoit les fiches sans contact et l&apos;invitation à activer son accès.</span>
        </span>
      </label>
      <p className="text-xs text-muted-foreground">
        Le client reçoit une fiche par annonce, puis un récapitulatif avec {hasDemand ? "le lien de son espace personnel" : "le lien pour créer son alerte"}. {MAX_SELECTION} annonces au plus par envoi.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {result && (
        <div role="status" className={cn("space-y-1 rounded-md border p-2 text-sm", result.sent === result.total ? "border-green-500/40 bg-green-500/10" : "border-amber-500/40 bg-amber-500/10")}>
          <p className="font-medium">
            {result.sent} message{result.sent > 1 ? "s" : ""} sur {result.total} envoyé{result.sent > 1 ? "s" : ""}
            {result.addedToSpace ? ` · ${result.addedToSpace} annonce${result.addedToSpace > 1 ? "s" : ""} ajoutée${result.addedToSpace > 1 ? "s" : ""} à son espace` : ""}
          </p>
          {result.steps.filter((s) => !s.ok || s.warning).map((s) => (
            <p key={s.label} className="text-xs">{s.label} : {s.ok ? s.warning : `échec — ${s.error || "erreur inconnue"}`}</p>
          ))}
        </div>
      )}
      <Button onClick={send} disabled={sending || !picked.length}>
        {sending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Envoi en cours…</> : picked.length ? `Envoyer ${picked.length} annonce${picked.length > 1 ? "s" : ""} sur WhatsApp` : "Choisissez des annonces"}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Abonnement : où en est le client, et ce qu'on peut faire depuis la conversation.
// ---------------------------------------------------------------------------

function deadline(iso: string): string {
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Libreville", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

export function SubscriptionPanel(props: { conversationId: string; client: ThreadClient | null; plans: Plan[]; signupLink: string | null; onInsert: (text: string) => void; onDone: () => void }) {
  const { client } = props;
  const [plan, setPlan] = useState<Plan["id"]>("day");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const call = async (key: string, url: string, body: Record<string, unknown> | null, success: string) => {
    setBusy(key);
    setMessage(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
      const data = await res.json().catch(() => ({}));
      setMessage(res.ok ? { ok: true, text: success } : { ok: false, text: data.error || "Action impossible." });
      if (res.ok) props.onDone();
    } catch {
      setMessage({ ok: false, text: "Action impossible : connexion interrompue." });
    } finally {
      setBusy("");
    }
  };

  if (!client) {
    return (
      <div className="space-y-2 text-sm">
        <p>Ce numéro n&apos;a pas encore d&apos;alerte : il ne reçoit donc aucune annonce et ne peut pas encore s&apos;abonner.</p>
        <p className="text-xs text-muted-foreground">Formules : {props.plans.map((p) => `${p.label} — ${formatPrice(p.price)}`).join(" · ")}</p>
        {props.signupLink ? (
          <Button size="sm" variant="outline" onClick={() => props.onInsert(`Pour recevoir les annonces qui correspondent à votre recherche, créez votre alerte ici : ${props.signupLink}`)}>
            Insérer le lien d&apos;inscription dans la réponse
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">Lien d&apos;inscription indisponible (adresse publique du site non configurée).</p>
        )}
      </div>
    );
  }

  const sub = client.subscription;
  const pending = client.pendingPayment;
  const demandUrl = `/api/demands/${client.demandId}/subscription`;
  const chosen = props.plans.find((p) => p.id === plan) || props.plans[0];
  return (
    <div className="space-y-3 text-sm">
      <p>
        <span className="font-semibold">{STAGE_LABEL[client.stage]}</span>
        {" — "}
        {sub.unlimited
          ? "accès illimité."
          : sub.status === "expired"
            ? sub.neverActivated
              ? "alerte créée, accès jamais activé."
              : sub.endsAt
                ? `accès terminé le ${deadline(sub.endsAt)}.`
                : "accès terminé."
            : sub.endsAt
              ? `${sub.status === "trial" ? "essai" : "accès"} en cours jusqu'au ${deadline(sub.endsAt)}.`
              : "accès en cours."}
        {!client.active && " Alertes désactivées par le client."}
      </p>

      {pending && (
        <div className="space-y-2 rounded-md border border-red-500/40 bg-red-500/10 p-2">
          <p>
            Paiement {pending.status === "a_verifier" ? "en ligne à contrôler" : "déclaré, à vérifier"} : {pending.amount ? formatPrice(pending.amount) : "montant inconnu"}
            {pending.days ? ` pour ${pending.days} jour${pending.days > 1 ? "s" : ""}` : ""}
            {pending.reference ? ` — référence ${pending.reference}` : ""}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!!busy} onClick={() => window.confirm("Valider ce paiement ? L'accès s'ouvre et le client reçoit la confirmation sur WhatsApp.") && call("validate", demandUrl, { action: "activate", plan: chosen.id }, "Paiement validé : accès ouvert, client prévenu.")}>
              {busy === "validate" ? "Validation…" : "Valider le paiement"}
            </Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => window.confirm("Refuser cette déclaration de paiement ?") && call("reject", demandUrl, { action: "reject" }, "Déclaration refusée.")}>
              Refuser
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!!busy} onClick={() => call("link", `/api/inbox/${props.conversationId}/subscription`, null, "Lien de paiement envoyé au client.")}>
          {busy === "link" ? "Envoi…" : sub.status === "expired" ? "Envoyer le lien de paiement" : "Envoyer le lien de prolongation"}
        </Button>
        <span className="text-xs text-muted-foreground">Le client paie par Mobile Money depuis son espace ; l&apos;accès s&apos;ouvre tout seul.</span>
      </div>

      {!pending && (
        <div className="space-y-2 rounded-md border border-border p-2">
          <p className="text-xs font-medium">Activation manuelle (paiement reçu autrement)</p>
          <div className="flex flex-wrap items-center gap-2">
            <select value={plan} onChange={(e) => setPlan(e.target.value as Plan["id"])} aria-label="Formule à activer" className="h-9 rounded-md border border-input bg-background px-2 text-sm">
              {props.plans.map((p) => <option key={p.id} value={p.id}>{p.label} — {formatPrice(p.price)}</option>)}
            </select>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => window.confirm(`Activer ${chosen.days} jour${chosen.days > 1 ? "s" : ""} d'accès (${formatPrice(chosen.price)}) ? Le client reçoit la confirmation sur WhatsApp.`) && call("activate", demandUrl, { action: "activate", plan: chosen.id }, "Accès activé : client prévenu.")}>
              {busy === "activate" ? "Activation…" : "Activer à la main"}
            </Button>
          </div>
        </div>
      )}

      {message && <p role="status" className={message.ok ? "text-green-600" : "text-red-600"}>{message.text}</p>}
    </div>
  );
}
