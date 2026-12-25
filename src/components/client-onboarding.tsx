"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Bell, Download, Eye, Flag, MapPin, MessageCircle, Phone, Share, SlidersHorizontal, Sparkles, Heart, User, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";

// Découverte de l'espace client à la première visite : 6 cartes courtes qui montrent les vrais
// boutons. Mémorisée sur le téléphone (rien en base) ; le bouton « Aide » la relance.

/**
 * Clé du « déjà vu » sur le téléphone.
 * WHY: suffixe « -2 » depuis le passage aux notifications. Les abonnés qui avaient vu l'ancienne
 * découverte (alertes sur WhatsApp) la revoient une fois, pour apprendre à activer les notifications.
 */
export const ONBOARDING_KEY = "mca-decouverte-vue-2";

/** Copie visuelle d'un bouton de l'espace client (non cliquable). */
// Mêmes couleurs que dans l'espace client (voir app/c/[token]/page.tsx).
function Chip({ icon, children, tone = "outline" }: { icon?: ReactNode; children: ReactNode; tone?: "outline" | "primary" | "amber" | "green" | "red" | "trial" | "olive" | "dark" | "facebook" }) {
  const styles = {
    outline: "border border-input bg-background text-foreground",
    primary: "bg-primary text-primary-foreground",
    amber: "bg-amber-400 text-black border border-amber-500",
    green: "bg-[#2E7D32] text-white rounded-full",
    red: "bg-[#C62828] text-white rounded-full",
    trial: "bg-amber-500 text-black rounded-full px-3 py-1 text-xs",
    olive: "bg-[#4A6741] text-[#FAF8F5] rounded-full",
    dark: "bg-[#2D2420] text-[#FAF8F5] rounded-full",
    facebook: "bg-[#1877F2] text-white rounded-full",
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-semibold ${styles}`} aria-hidden="true">
      {icon}
      {children}
    </span>
  );
}

function Line({ chip, children }: { chip: ReactNode; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-1">
      <span>{chip}</span>
      <span className="text-[15px] leading-snug text-muted-foreground">{children}</span>
    </li>
  );
}

const icon = "h-4 w-4";

const STEPS: { emoji: string; title: string; body: ReactNode }[] = [
  {
    emoji: "👋🏾",
    title: "Bienvenue sur Mi Casa Gabon 🇬🇦",
    body: (
      <div className="space-y-3 text-[15px] leading-relaxed">
        <p>Les annonces qui correspondent à votre recherche arrivent ici. Vous êtes prévenu par une <b>notification</b> sur votre téléphone, au plus une fois par heure, de 6 h à 23 h.</p>
        <p className="rounded-lg bg-primary/10 px-3 py-2 text-primary">
          🔒 Votre espace est personnel : il ne s&apos;ouvre que sur ce téléphone. Pour y revenir depuis un autre appareil, connectez-vous avec un code reçu par e-mail.
        </p>
      </div>
    ),
  },
  {
    emoji: "🔔",
    title: "Activez les notifications",
    body: (
      <ul className="space-y-3">
        <Line chip={<Chip tone="primary" icon={<Bell className={icon} />}>Activer les notifications</Chip>}>
          Dans « Mon compte ». Touchez ce bouton, puis « Autoriser » : chaque nouvelle annonce arrive sur ce téléphone, avec son prix et son quartier.
        </Line>
        <Line chip={<Chip icon={<Download className={icon} />}>Installer l&apos;application</Chip>}>
          Ajoute Mi Casa à votre écran d&apos;accueil, comme une application.
        </Line>
        <Line chip={<Chip icon={<Share className={icon} />}>Sur iPhone</Chip>}>
          Dans Safari, touchez Partager, puis « Sur l&apos;écran d&apos;accueil ». Ouvrez ensuite Mi Casa depuis l&apos;écran d&apos;accueil et activez les notifications.
        </Line>
        <li className="rounded-lg bg-amber-100 px-3 py-2 text-[15px] leading-snug text-[#7A4A00]">
          Sans les notifications, vous n&apos;êtes pas prévenu : vos nouvelles annonces vous attendent ici, dans votre espace.
        </li>
      </ul>
    ),
  },
  {
    emoji: "👀",
    title: "Regarder ou passer",
    body: (
      <ul className="space-y-3">
        <Line chip={<Chip tone="olive" icon={<Eye className={icon} />}>Regarder</Chip>}>
          L&apos;annonce est gardée et le contact s&apos;affiche : WhatsApp, téléphone, ou l&apos;annonce d&apos;origine s&apos;il n&apos;y a pas de numéro.
        </Line>
        <Line chip={<Chip icon={<X className={icon} />}>Passer</Chip>}>
          Vous passez à la suivante. Dites pourquoi en un geste (prix, quartier…) : <b>la sélection apprend de vos réponses</b>. « Annuler » la remet en place.
        </Line>
        <Line chip={<Chip icon={<Flag className={icon} />}>Arnaque</Chip>}>Après « Passer ». Après 5 signalements, l&apos;annonce est retirée pour tous.</Line>
      </ul>
    ),
  },
  {
    emoji: "🗂️",
    title: "Votre espace",
    body: (
      <ul className="space-y-3">
        <Line chip={<Chip icon={<Sparkles className={icon} />}>À voir</Chip>}>Toutes les annonces à regarder ou à passer. La mention « À vérifier » signale une information à demander à l&apos;annonceur, souvent le prix.</Line>
        <Line chip={<Chip icon={<Heart className={icon} />}>Mes annonces</Chip>}>Celles que vous avez gardées, avec leur contact, et celles que vous avez passées.</Line>
        <Line chip={<Chip icon={<User className={icon} />}>Mon compte</Chip>}>Vos critères, votre abonnement et les notifications.</Line>
      </ul>
    ),
  },
  {
    emoji: "📞",
    title: "Contactez directement",
    body: (
      <ul className="space-y-3">
        <Line chip={<span className="flex flex-wrap gap-2"><Chip icon={<Phone className={icon} />}>Appeler</Chip><Chip icon={<MessageCircle className={icon} />}>WhatsApp</Chip></span>}>
          Vous joignez l&apos;annonceur, sans intermédiaire. Le message WhatsApp est déjà écrit. À votre retour, on vous demande où vous en êtes.
        </Line>
        <Line chip={<Chip icon={<MapPin className={icon} />}>Carte</Chip>}>Situez les annonces de la liste.</Line>
      </ul>
    ),
  },
  {
    emoji: "⚙️",
    title: "Vos critères et votre abonnement",
    body: (
      <ul className="space-y-3">
        <Line chip={<Chip icon={<SlidersHorizontal className={icon} />}>Modifier mes critères</Chip>}>
          Budget, quartiers ou rayon, type de bien : votre liste se met à jour tout de suite.
        </Line>
        <Line chip={<Chip tone="trial">Promo</Chip>}>Prix unique : 1 000 FCFA pour 1 semaine. Le compteur indique le temps restant.</Line>
        <Line chip={<Chip icon={<Wallet className={icon} />}>S&apos;abonner</Chip>}>
          1 semaine, par Airtel Money ou Moov Money. Paiement validé : confirmation par notification.
        </Line>
      </ul>
    ),
  },
];

/**
 * Fenêtre de découverte (6 étapes). S'affiche quand `open` est vrai ; `onClose` la referme et
 * mémorise qu'elle a été vue.
 *
 * @example <ClientOnboarding open={showTour} onClose={() => setShowTour(false)} />
 */
export function ClientOnboarding({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const primary = useRef<HTMLButtonElement>(null);
  const touchX = useRef<number | null>(null);
  const last = step === STEPS.length - 1;

  const close = useCallback(() => {
    try {
      localStorage.setItem(ONBOARDING_KEY, "1");
    } catch {
      // Stockage indisponible (navigation privée) : la découverte reviendra, sans gravité.
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") setStep((s) => Math.min(s + 1, STEPS.length - 1));
      if (e.key === "ArrowLeft") setStep((s) => Math.max(s - 1, 0));
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, close]);

  useEffect(() => {
    if (open) primary.current?.focus();
  }, [open, step]);

  if (!open) return null;
  const current = STEPS[step];

  return (
    <div className="fixed inset-0 z-[3000] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="mca-tour-title"
        className="mca-tour-sheet w-full max-w-md rounded-t-2xl bg-background shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (touchX.current === null) return;
          const dx = e.changedTouches[0].clientX - touchX.current;
          touchX.current = null;
          if (dx < -50) setStep((s) => Math.min(s + 1, STEPS.length - 1));
          if (dx > 50) setStep((s) => Math.max(s - 1, 0));
        }}
      >
        <style>{`
          @keyframes mca-sheet-in{from{transform:translateY(40px);opacity:0}to{transform:none;opacity:1}}
          @keyframes mca-step-in{from{transform:translateX(16px);opacity:0}to{transform:none;opacity:1}}
          .mca-tour-sheet{animation:mca-sheet-in .3s ease-out both}
          .mca-tour-step{animation:mca-step-in .3s ease-out both}
          @media (prefers-reduced-motion:reduce){.mca-tour-sheet,.mca-tour-step{animation:none}}
        `}</style>
        <div className="flex items-center justify-between px-5 pt-3">
          <span className="text-xs font-semibold text-muted-foreground">
            {step + 1} / {STEPS.length}
          </span>
          {!last ? (
            <button type="button" onClick={close} className="min-h-[44px] px-2 text-sm font-semibold text-muted-foreground underline-offset-2 hover:underline">
              Passer
            </button>
          ) : (
            <span className="min-h-[44px]" />
          )}
        </div>

        <div key={step} className="mca-tour-step max-h-[62vh] overflow-y-auto px-5 pb-2">
          <div className="mb-2 text-4xl" aria-hidden="true">{current.emoji}</div>
          <h2 id="mca-tour-title" className="mb-3 text-xl font-extrabold">{current.title}</h2>
          {current.body}
        </div>

        <div className="flex items-center gap-3 border-t px-5 py-4">
          <div className="flex flex-1 gap-1.5" aria-hidden="true">
            {STEPS.map((_, i) => (
              <span key={i} className={`h-2 rounded-full transition-all ${i === step ? "w-6 bg-primary" : "w-2 bg-muted-foreground/30"}`} />
            ))}
          </div>
          {step > 0 && (
            <Button variant="outline" className="min-h-[48px]" onClick={() => setStep(step - 1)}>
              Retour
            </Button>
          )}
          <Button ref={primary} className="min-h-[48px] min-w-[120px]" onClick={() => (last ? close() : setStep(step + 1))}>
            {last ? "C'est parti ! 🙌🏾" : "Suivant"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** La découverte a-t-elle déjà été vue sur ce téléphone ? */
export function onboardingSeen(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) === "1";
  } catch {
    return false;
  }
}
