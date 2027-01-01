// Étapes du formulaire d'inscription, comptées pour savoir où les visiteurs s'arrêtent.
// WHY: le formulaire ne parlait au serveur qu'à la demande de code ; un abandon avant était invisible.
// Rien n'est enregistré : chaque étape atteinte est un appel à /api/inscription/etape/<étape>, compté
// dans les journaux HTTP de l'hébergeur. Aucune réponse ni coordonnée n'est transmise.

/** Dans l'ordre du parcours. « commence » : première action du visiteur dans le formulaire. */
export const SIGNUP_STEPS = ["recherche", "commence", "budget", "coordonnees", "code", "fini"] as const;
export type SignupStep = (typeof SIGNUP_STEPS)[number];

export function isSignupStep(value: string): value is SignupStep {
  return (SIGNUP_STEPS as readonly string[]).includes(value);
}

const KEY = "mca-etapes";

/**
 * Signale une étape atteinte, une seule fois par onglet. N'échoue et ne bloque jamais.
 *
 * @example trackSignupStep("budget")
 */
export function trackSignupStep(step: SignupStep): void {
  try {
    const seen = (sessionStorage.getItem(KEY) || "").split(",").filter(Boolean);
    if (seen.includes(step)) return;
    sessionStorage.setItem(KEY, [...seen, step].join(","));
  } catch {
    // Stockage refusé : l'étape peut être comptée deux fois, sans conséquence.
  }
  try {
    // keepalive : l'appel part même si la page se ferme juste après.
    void fetch(`/api/inscription/etape/${step}`, { method: "POST", keepalive: true }).catch(() => undefined);
  } catch {
    // Navigateur sans fetch keepalive : la mesure est perdue, pas l'inscription.
  }
}
