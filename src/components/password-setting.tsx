"use client";

import { useState } from "react";
import { Loader2, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";

const MIN_LENGTH = 12;

/** Choix d'un nouveau mot de passe par l'agent connecté (aussi après « Mot de passe oublié »). */
export function PasswordSetting() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setDone(false);
    if (password.length < MIN_LENGTH) return setError(`Le mot de passe doit comporter au moins ${MIN_LENGTH} caractères.`);
    if (password !== confirmation) return setError("Les deux mots de passe sont différents.");

    setSaving(true);
    const supabase = createClient();
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setError(
        updateError.code === "reauthentication_needed"
          ? "Connexion trop ancienne. Déconnectez-vous, reconnectez-vous avec un code par e-mail, puis réessayez."
          : updateError.code === "same_password"
            ? "Choisissez un mot de passe différent de l'actuel."
            : `Changement impossible : ${updateError.message}`
      );
    } else {
      setPassword("");
      setConfirmation("");
      setDone(true);
      // Les autres appareils encore connectés avec l'ancien mot de passe sont déconnectés.
      await supabase.auth.signOut({ scope: "others" });
    }
    setSaving(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Mot de passe</CardTitle>
        <CardDescription>Choisissez un nouveau mot de passe. Vos autres appareils seront déconnectés.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-4">
          {error && <div className="p-3 rounded-md bg-destructive/10 text-destructive text-sm" role="alert">{error}</div>}
          {done && <div className="p-3 rounded-md bg-green-500/10 text-green-400 text-sm" role="status">Mot de passe changé.</div>}
          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="new-password">Nouveau mot de passe</label>
            <Input id="new-password" type="password" autoComplete="new-password" minLength={MIN_LENGTH} value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium" htmlFor="confirm-password">Confirmer le mot de passe</label>
            <Input id="confirm-password" type="password" autoComplete="new-password" minLength={MIN_LENGTH} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} required />
          </div>
          <Button type="submit" variant="outline" disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <KeyRound className="h-4 w-4 mr-2" />}
            Changer le mot de passe
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
