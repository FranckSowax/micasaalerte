"use client";

import { useEffect, useState } from "react";

// Porte d'entrée de l'application installée : renvoie l'abonné vers son espace personnel.
// WHY: le lien personnel peut être renouvelé après l'installation. On préfère donc le dernier
// lien ouvert sur cet appareil (mémoire du navigateur) à celui figé dans l'application.

/** Clé de la mémoire du navigateur où l'espace client note son dernier lien. */
const STORE_KEY = "mca_space_token";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,64}$/;

export default function SpaceEntryPage() {
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORE_KEY);
    } catch {
      // Mémoire du navigateur indisponible (navigation privée) : on se contente du lien de l'application.
    }
    const fromApp = new URLSearchParams(window.location.search).get("t");
    const token = [stored, fromApp].find((value) => value && TOKEN_PATTERN.test(value));
    if (token) window.location.replace(`/c/${token}`);
    else setMissing(true);
  }, []);

  return (
    <main className="theme-light theme-olive min-h-screen flex items-center justify-center px-4 text-center">
      {missing ? (
        <div className="max-w-sm space-y-4">
          <h1 className="text-xl font-bold">Mi Casa Gabon</h1>
          <p className="text-sm text-muted-foreground">Ouvrez le dernier lien reçu sur WhatsApp, ou reconnectez-vous avec un code.</p>
          <a href="/login" className="inline-flex items-center justify-center h-10 px-4 rounded-md bg-primary text-primary-foreground text-sm font-medium w-full">
            Me connecter
          </a>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Ouverture de votre espace…</p>
      )}
    </main>
  );
}
