"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react";

// Page de retour après le paiement Mobile Money (E-Billing y renvoie l'abonné).
// SECURITY: arriver ici ne prouve rien. La page interroge le serveur, qui vérifie lui-même le
// paiement sur le portail ; elle n'affiche « confirmé » que sur sa réponse.

type Status = "pending" | "success" | "failed" | "expired" | "a_verifier";
type View = Status | "slow" | "unknown";

const POLL_MS = 3_000;
const MAX_WAIT_MS = 5 * 60_000;
/** Chemin de l'espace de l'abonné, mémorisé par son espace avant le départ vers le paiement. */
const SPACE_KEY = "mca_space_path";

const BUTTON =
  "inline-flex min-h-[48px] items-center justify-center rounded-full bg-[#4A6741] px-6 text-base font-bold text-[#FAF8F5] hover:bg-[#3A5533] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741] focus-visible:ring-offset-2";

export default function PaymentVerificationPage() {
  const [view, setView] = useState<View>("pending");
  const [spacePath, setSpacePath] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Un seul démarrage, même si React monte le composant deux fois en développement.
    if (started.current) return;
    started.current = true;

    const ref = new URLSearchParams(window.location.search).get("ref");
    // La référence quitte la barre d'adresse : elle ne traîne ni dans l'historique ni dans un partage.
    window.history.replaceState({}, "", window.location.pathname);
    try {
      const saved = window.localStorage.getItem(SPACE_KEY);
      if (saved && /^\/c\/[\w-]+$/.test(saved)) setSpacePath(saved);
    } catch {
      // Stockage indisponible (navigation privée) : pas de bouton de retour, la connexion par e-mail reste possible.
    }
    if (!ref) {
      setView("unknown");
      return;
    }

    const begin = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const poll = async () => {
      if (stopped) return;
      try {
        const res = await fetch(`/api/paiement/${encodeURIComponent(ref)}/statut`, { cache: "no-store" });
        if (res.status === 404) {
          setView("unknown");
          return;
        }
        if (res.ok) {
          const { status } = (await res.json()) as { status: Status };
          if (status !== "pending") {
            setView(status);
            return;
          }
        }
      } catch {
        // Coupure réseau : on réessaie au prochain passage.
      }
      if (Date.now() - begin > MAX_WAIT_MS) {
        setView("slow");
        return;
      }
      timer = setTimeout(poll, POLL_MS);
    };
    poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const back = spacePath ? (
    <a href={spacePath} className={BUTTON}>
      {view === "success" ? "Ouvrir mon espace" : "Retour à mon espace"}
    </a>
  ) : (
    <a href="/login" className={BUTTON}>Me connecter à mon espace</a>
  );

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF8F5] p-6 text-[#2D2420]">
      <div className="w-full max-w-md space-y-4 rounded-[24px] bg-white p-8 text-center shadow-sm" role="status" aria-live="polite">
        {view === "pending" && (
          <>
            <Loader2 className="mx-auto h-14 w-14 animate-spin text-[#4A6741] motion-reduce:animate-none" aria-hidden="true" />
            <h1 className="text-2xl font-extrabold">Vérification du paiement…</h1>
            <p className="text-base text-[#6B615B]">Gardez cette page ouverte : cela prend en général moins d&apos;une minute.</p>
          </>
        )}
        {view === "success" && (
          <>
            <CheckCircle2 className="mx-auto h-14 w-14 text-[#4A6741]" aria-hidden="true" />
            <h1 className="text-2xl font-extrabold">Paiement confirmé</h1>
            <p className="text-base text-[#6B615B]">Votre accès est ouvert. Vos annonces vous attendent dans votre espace, et la confirmation vous est envoyée.</p>
            {back}
          </>
        )}
        {(view === "failed" || view === "expired") && (
          <>
            <XCircle className="mx-auto h-14 w-14 text-red-600" aria-hidden="true" />
            <h1 className="text-2xl font-extrabold">{view === "failed" ? "Paiement non abouti" : "Paiement expiré"}</h1>
            <p className="text-base text-[#6B615B]">Rien n&apos;a été débité pour cette tentative. Vous pouvez relancer un paiement depuis votre espace.</p>
            {back}
          </>
        )}
        {view === "a_verifier" && (
          <>
            <Clock className="mx-auto h-14 w-14 text-[#995C00]" aria-hidden="true" />
            <h1 className="text-2xl font-extrabold">Paiement en cours de contrôle</h1>
            <p className="text-base text-[#6B615B]">Votre paiement est reçu mais doit être contrôlé par Mi Casa. Vous serez prévenu par notification ou par e-mail dès qu&apos;il est validé.</p>
            {back}
          </>
        )}
        {view === "slow" && (
          <>
            <Clock className="mx-auto h-14 w-14 text-[#995C00]" aria-hidden="true" />
            <h1 className="text-2xl font-extrabold">Paiement en cours de confirmation</h1>
            <p className="text-base text-[#6B615B]">Vous pouvez fermer cette page : vous serez prévenu par notification ou par e-mail dès que votre paiement est validé.</p>
            {back}
          </>
        )}
        {view === "unknown" && (
          <>
            <XCircle className="mx-auto h-14 w-14 text-[#6B615B]" aria-hidden="true" />
            <h1 className="text-2xl font-extrabold">Paiement introuvable</h1>
            <p className="text-base text-[#6B615B]">Ce lien de vérification n&apos;est plus valable. Si vous avez payé, votre accès s&apos;ouvre tout seul et vous êtes prévenu par notification ou par e-mail.</p>
            {back}
          </>
        )}
      </div>
    </main>
  );
}
