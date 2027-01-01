"use client";

import { useEffect, useState } from "react";
import { BrandLogo } from "@/components/brand-logo";
import Link from "next/link";
import { Nunito_Sans } from "next/font/google";
import { ArrowLeft, Bell, CheckCircle2, Loader2 } from "lucide-react";
import { criteriaError, CriteriaFields, criteriaPayload, criteriaSummary, EMPTY_CRITERIA, type CriteriaValue } from "@/components/criteria-form";
import { InAppNotice } from "@/components/in-app-notice";
import { trackSignupStep, type SignupStep } from "@/lib/signup-steps";
import { DEFAULT_PLAN, planOffer } from "@/lib/subscription";

// Inscription d'un nouvel abonné : trois étapes courtes (recherche, budget et lieu, coordonnées),
// puis le code reçu par e-mail qui prouve que l'adresse est la sienne.
// Utilisé par /signup (compte principal) et par le lien d'un agent (/demande/[userId]).

const font = Nunito_Sans({ subsets: ["latin"], display: "swap", adjustFontFallback: false });

type Step = 1 | 2 | 3 | "code" | "done";
type Reply = { error?: string; code?: string; message?: string; spacePath?: string | null; firstSelection?: number };

const TRACKED: Record<Step, SignupStep> = { 1: "recherche", 2: "budget", 3: "coordonnees", code: "code", done: "fini" };
const DEFAULT_PHONE = "+241";
const STEP_TITLES = ["Votre recherche", "Budget et emplacement", "Vos coordonnées"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FIELD = "h-14 w-full rounded-xl border-2 border-input bg-background px-4 text-lg text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:border-primary";
const PRIMARY = "inline-flex items-center justify-center w-full min-h-[58px] rounded-xl bg-primary px-5 text-lg font-bold text-primary-foreground disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const LINK = "min-h-[48px] inline-flex items-center text-base font-semibold text-primary underline underline-offset-4";

/**
 * Parcours d'inscription d'un abonné rattaché à l'agent `userId`.
 *
 * @example <SubscriberSignup userId={ownerId} />
 */
export function SubscriberSignup({ userId }: { userId: string }) {
  const [step, setStep] = useState<Step>(1);
  const [criteria, setCriteria] = useState<CriteriaValue>(EMPTY_CRITERIA);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState(DEFAULT_PHONE);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [spacePath, setSpacePath] = useState<string | null>(null);
  const [firstSelection, setFirstSelection] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [exists, setExists] = useState(false);
  const [restored, setRestored] = useState(false);

  const storageKey = `mca-inscription-${userId}`;
  const phoneDigits = phone.replace(/\D/g, "");
  const emailClean = email.trim().toLowerCase();
  const summary = criteriaSummary(criteria);

  // Les réponses sont gardées dans l'onglet : un rechargement de page ne fait rien perdre.
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null") as { criteria?: CriteriaValue; name?: string; phone?: string; email?: string; step?: number } | null;
      if (saved?.criteria) setCriteria({ ...EMPTY_CRITERIA, ...saved.criteria });
      if (typeof saved?.name === "string") setName(saved.name);
      if (typeof saved?.phone === "string" && saved.phone) setPhone(saved.phone);
      if (typeof saved?.email === "string") setEmail(saved.email);
      if (saved?.step === 2 || saved?.step === 3) setStep(saved.step);
    } catch {
      // stockage indisponible ou illisible : on repart d'un formulaire vide
    }
    setRestored(true);
  }, [storageKey]);

  useEffect(() => {
    if (!restored || step === "done") return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ criteria, name, phone, email, step: typeof step === "number" ? step : 3 }));
    } catch {
      // stockage plein ou refusé : sans conséquence
    }
  }, [restored, storageKey, criteria, name, phone, email, step]);

  // Où les visiteurs s'arrêtent : chaque étape atteinte est comptée, sans aucune donnée saisie.
  useEffect(() => {
    if (restored) trackSignupStep(TRACKED[step]);
  }, [restored, step]);

  // « Commencé » = un premier appui sur un choix ou un bouton du formulaire, pas sur le lien de connexion.
  const countStart = (e: React.MouseEvent) => {
    const target = e.target as Element;
    if (target.closest("button, input, label") && !target.closest("header")) trackSignupStep("commence");
  };

  const go = (next: Step) => {
    setError(""); setInfo(""); setExists(false);
    setStep(next);
    window.scrollTo({ top: 0 });
  };

  const post = async (path: string, body: unknown) => {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as Reply;
    return { ok: res.ok, data };
  };

  const fail = (data: Reply, fallback: string) => {
    setExists(data.code === "exists");
    setError(data.error || fallback);
  };

  /** Erreur qui empêche de quitter l'étape en cours, en clair. */
  const stepError = (current: Step): string | null => {
    if (current === 1 && criteria.type_offre.length !== 1) return "Indiquez si vous souhaitez louer ou acheter.";
    if (current === 2) return criteriaError(criteria);
    if (current === 3 && !EMAIL_PATTERN.test(emailClean)) return "Indiquez votre adresse e-mail : votre code de connexion y est envoyé.";
    if (current === 3 && !/^\d{8,15}$/.test(phoneDigits)) return "Indiquez votre numéro de téléphone, avec l'indicatif (ex. +241 77 12 34 56).";
    return null;
  };

  // Fin de l'étape 3 : un code part à l'adresse e-mail indiquée.
  const requestCode = async () => {
    setError(""); setInfo(""); setExists(false); setLoading(true);
    try {
      const { ok, data } = await post("/api/auth/otp/request", { email: emailClean, signup: true });
      if (ok) {
        setCode("");
        setStep("code");
        setInfo(data.message || "Code envoyé par e-mail.");
        window.scrollTo({ top: 0 });
      } else {
        fail(data, "Envoi du code impossible. Réessayez.");
      }
    } catch {
      setError("Connexion impossible. Vérifiez votre réseau et réessayez.");
    }
    setLoading(false);
  };

  const next = (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof step !== "number") return;
    const problem = stepError(step);
    if (problem) {
      setError(problem);
      return;
    }
    if (step === 3) void requestCode();
    else go((step + 1) as Step);
  };

  // Le code valide l'adresse e-mail : l'alerte est créée.
  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(""); setInfo(""); setExists(false); setLoading(true);
    try {
      const { ok, data } = await post("/api/demands/public", {
        userId,
        client_name: name.trim() || null,
        client_phone: phoneDigits,
        client_email: emailClean,
        code,
        ...criteriaPayload(criteria),
      });
      if (ok) {
        setSpacePath(data.spacePath || null);
        setFirstSelection(typeof data.firstSelection === "number" ? data.firstSelection : 0);
        setStep("done");
        try { sessionStorage.removeItem(storageKey); } catch { /* sans conséquence */ }
        window.scrollTo({ top: 0 });
      } else {
        fail(data, "Création de l'alerte impossible. Réessayez.");
      }
    } catch {
      setError("Connexion impossible. Vérifiez votre réseau et réessayez.");
    }
    setLoading(false);
  };

  const alerts = (
    <>
      {error && (
        <div className="rounded-xl border-2 border-destructive bg-destructive/10 p-4 text-base font-semibold text-destructive" role="alert">
          {error}
          {exists && <Link href="/login" className="block mt-2 underline underline-offset-4">Me connecter</Link>}
        </div>
      )}
      {info && <div className="rounded-xl border-2 border-primary bg-primary/10 p-4 text-base font-semibold" role="status">{info}</div>}
    </>
  );

  const recap = (
    <section className="rounded-2xl border-2 border-primary bg-card p-5 shadow-sm" aria-labelledby="recap-titre">
      <h2 id="recap-titre" className="text-xl font-bold mb-3">Votre alerte</h2>
      <ul className="space-y-3">
        {summary.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-3 text-base">
            <Icon className="h-5 w-5 mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            <span>{text}</span>
          </li>
        ))}
        <li className="flex items-start gap-3 text-base">
          <Bell className="h-5 w-5 mt-0.5 shrink-0 text-primary" aria-hidden="true" />
          <span>Alertes en notification sur votre téléphone, au fil des nouvelles annonces</span>
        </li>
      </ul>
    </section>
  );

  const shell = (children: React.ReactNode, narrow = false) => (
    <div className={`theme-light ${font.className} min-h-screen px-4 py-6 text-[17px]`}>
      <div className={`mx-auto space-y-5 ${narrow ? "max-w-md" : "max-w-xl"}`}>
        <div className="flex items-center justify-center gap-2">
          <BrandLogo variant="green" className="h-12 w-auto" priority />
        </div>
        {children}
      </div>
    </div>
  );

  if (step === "done") {
    return shell(
      <>
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm text-center space-y-3">
          <CheckCircle2 className="h-14 w-14 text-primary mx-auto" aria-hidden="true" />
          <h1 className="text-2xl font-extrabold">Votre alerte est créée</h1>
          <p className="text-base text-muted-foreground">
            {firstSelection > 0
              ? `${firstSelection} annonce${firstSelection > 1 ? "s correspondent" : " correspond"} déjà à votre recherche. Le lien de votre espace vient de partir à l'adresse ${emailClean}.`
              : `Aucune annonce ne correspond pour l'instant. Le lien de votre espace vient de partir à l'adresse ${emailClean}.`}{" "}
            Activez votre accès pour recevoir les annonces : {planOffer(DEFAULT_PLAN)}.
          </p>
        </div>
        {recap}
        {spacePath ? (
          <a href={spacePath} className={PRIMARY}>Activer mon accès</a>
        ) : (
          <Link href="/login" className={PRIMARY}>Me connecter à mon espace</Link>
        )}
        <p className="text-center text-base text-muted-foreground">Dans votre espace, vous modifiez vos critères à tout moment.</p>
      </>,
      true
    );
  }

  if (step === "code") {
    return shell(
      <form onSubmit={confirm} className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4" noValidate>
        <h1 className="text-2xl font-extrabold">Confirmez votre adresse e-mail</h1>
        {alerts}
        <div>
          <label className="text-base font-semibold block mb-2" htmlFor="signup-code">Code reçu par e-mail</label>
          <input
            id="signup-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="6 chiffres"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            className={`${FIELD} text-center text-2xl tracking-[0.4em]`}
            autoFocus
          />
          <p className="text-base text-muted-foreground mt-2">Envoyé à {emailClean}. Valable 5 minutes. Pensez à regarder vos courriers indésirables.</p>
        </div>
        <button type="submit" className={PRIMARY} disabled={loading || code.length !== 6}>
          {loading && <Loader2 className="h-5 w-5 mr-2 animate-spin" aria-hidden="true" />}
          Activer mon alerte
        </button>
        <div className="flex flex-wrap justify-between gap-x-4">
          <button type="button" className={LINK} onClick={() => go(3)}>Modifier ma demande</button>
          <button type="button" className={`${LINK} disabled:opacity-50`} disabled={loading} onClick={() => void requestCode()}>Renvoyer le code</button>
        </div>
      </form>,
      true
    );
  }

  return shell(
    <form onSubmit={next} onClickCapture={countStart} className="space-y-5 pb-36" noValidate>
      {step === 1 && (
        <header className="text-center space-y-2">
          <InAppNotice />
          <h1 className="text-[28px] leading-tight font-extrabold">Créez votre alerte immobilière</h1>
          <p className="text-base text-muted-foreground">
            Recevez en notification sur votre téléphone les nouvelles annonces Facebook et TikTok qui correspondent à vos critères.
          </p>
          <p className="text-base font-bold">Promo : 1 000 FCFA pour 1 semaine d&apos;annonces, prix unique et sans engagement</p>
          <p className="text-base text-muted-foreground">Créer l&apos;alerte est gratuit. Vous payez ensuite par Airtel Money ou Moov Money.</p>
          <p className="text-base text-muted-foreground">
            Déjà inscrit ? <Link href="/login" className="font-semibold text-primary underline underline-offset-4">Me connecter</Link>
          </p>
        </header>
      )}

      <div aria-live="polite">
        <p className="text-base font-bold">Étape {step} sur 3 · {STEP_TITLES[step - 1]}</p>
        <div className="mt-2 grid grid-cols-3 gap-2" aria-hidden="true">
          {[1, 2, 3].map((n) => <span key={n} className={`h-2 rounded-full ${n <= step ? "bg-primary" : "bg-border"}`} />)}
        </div>
      </div>

      {alerts}

      {step === 1 && <CriteriaFields value={criteria} onChange={setCriteria} sections={["recherche"]} />}
      {step === 2 && <CriteriaFields value={criteria} onChange={setCriteria} sections={["budget", "lieu"]} />}
      {step === 3 && (
        <>
          <CriteriaFields value={criteria} onChange={setCriteria} sections={["equipements"]} />

          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
            <h2 className="text-xl font-bold leading-tight">Où envoyer vos alertes ?</h2>
            <div>
              <label className="text-base font-semibold block mb-2" htmlFor="signup-email">Adresse e-mail</label>
              <input
                id="signup-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                placeholder="votre@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={FIELD}
              />
              <p className="text-base text-muted-foreground mt-2">Un code de confirmation y sera envoyé. Elle servira aussi à vous connecter.</p>
            </div>
            <div>
              <label className="text-base font-semibold block mb-2" htmlFor="signup-phone">Numéro de téléphone</label>
              <input
                id="signup-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+241 77 12 34 56"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^\d+\s]/g, "").slice(0, 20))}
                className={FIELD}
              />
              <p className="text-base text-muted-foreground mt-2">Pour le paiement par Mobile Money et pour vous joindre si besoin.</p>
            </div>
            <div>
              <label className="text-base font-semibold block mb-2" htmlFor="signup-name">Prénom (facultatif)</label>
              <input id="signup-name" autoComplete="given-name" maxLength={80} placeholder="Votre prénom" value={name} onChange={(e) => setName(e.target.value)} className={FIELD} />
            </div>
          </section>

          {recap}
        </>
      )}

      {/* Barre d'action fixée en bas : toujours visible, sans masquer les champs (marge sous le formulaire). */}
      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-card/95 backdrop-blur px-4 py-3">
        <div className="mx-auto max-w-xl flex items-center gap-3">
          {step > 1 && (
            <button type="button" onClick={() => go((step - 1) as Step)} className="inline-flex items-center justify-center min-h-[58px] rounded-xl border-2 border-border bg-card px-4 text-base font-bold" aria-label="Étape précédente">
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <button type="submit" className={PRIMARY} disabled={loading}>
            {loading && <Loader2 className="h-5 w-5 mr-2 animate-spin" aria-hidden="true" />}
            {step === 3 ? "Créer mon alerte" : "Continuer"}
          </button>
        </div>
        {step === 3 && (
          <p className="mx-auto max-w-xl mt-2 text-center text-sm text-muted-foreground">
            Paiement après la création de l&apos;alerte · Modification à tout moment depuis votre espace
          </p>
        )}
      </div>
    </form>
  );
}
