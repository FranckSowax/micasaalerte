"use client";

import { useState } from "react";
import { BrandLogo } from "@/components/brand-logo";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2, Mail } from "lucide-react";

/**
 * Connexion par code reçu par e-mail : l'abonné arrive dans son espace, l'agent dans l'administration
 * (mot de passe en secours). Un ancien abonné, inscrit avec son seul numéro, rattache ici son adresse.
 */
export default function LoginPage() {
  const [mode, setMode] = useState<"code" | "password">("code");
  const [step, setStep] = useState<"address" | "code">("address");
  const [codeEmail, setCodeEmail] = useState("");
  // Ancien abonné : numéro de son inscription, à rattacher à son adresse.
  const [linking, setLinking] = useState(false);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const supabase = createClient();

  const enter = (to = "/admin/dashboard") => {
    // Espace client : chargement complet de la page, pour que l'appareil y soit lié.
    if (to.startsWith("/c/")) {
      window.location.assign(to);
      return;
    }
    router.push(to);
    router.refresh();
  };

  const post = async (path: string, body: Record<string, string>) => {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data: data as { error?: string; message?: string; redirect?: string } };
  };

  const requestCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLoading(true); setError(""); setInfo("");
    try {
      const { ok, data } = await post("/api/auth/otp/request", linking ? { email: codeEmail, phone } : { email: codeEmail });
      if (ok) {
        setStep("code");
        setCode("");
        setInfo(data.message || "Code envoyé par e-mail.");
      } else {
        setError(data.error || "Envoi impossible");
      }
    } catch {
      setError("Connexion impossible. Réessayez.");
    }
    setLoading(false);
  };

  const verifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setError(""); setInfo("");
    try {
      const { ok, data } = await post("/api/auth/otp/verify", { code });
      if (ok) return enter(data.redirect);
      setError(data.error || "Code incorrect.");
    } catch {
      setError("Connexion impossible. Réessayez.");
    }
    setLoading(false);
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true); setError(""); setInfo("");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      enter();
    }
  };

  const handleGoogleLogin = async () => {
    await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/api/auth/callback` },
    });
  };

  const switchMode = (next: "code" | "password") => {
    setMode(next); setStep("address"); setError(""); setInfo("");
  };

  // Le code par e-mail remplace un lien de réinitialisation : une fois connecté, l'agent choisit
  // son nouveau mot de passe dans Paramètres.
  const forgotPassword = () => {
    switchMode("code");
    setLinking(false);
    setCodeEmail(email);
    setInfo("Connectez-vous avec un code reçu par e-mail, puis choisissez un nouveau mot de passe dans Paramètres.");
  };

  return (
    <div className="theme-light min-h-screen flex items-center justify-center px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <Link href="/" className="flex items-center justify-center gap-2 mb-4">
            <BrandLogo variant="green" className="h-14 w-auto" priority />
          </Link>
          <CardTitle className="text-xl">Connexion</CardTitle>
          <CardDescription>
            {mode === "code" ? "Recevez un code de connexion par e-mail" : "Accès agent : e-mail et mot de passe"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error && <div className="p-3 mb-4 rounded-md bg-destructive/10 text-destructive text-sm" role="alert">{error}</div>}
          {info && <div className="p-3 mb-4 rounded-md bg-primary/10 text-primary text-sm" role="status">{info}</div>}

          {mode === "code" && step === "address" && (
            <form onSubmit={requestCode} className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="login-code-email">Adresse e-mail</label>
                <Input
                  id="login-code-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="votre@email.com"
                  value={codeEmail}
                  onChange={(e) => setCodeEmail(e.target.value)}
                  required
                />
              </div>

              {linking && (
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="login-phone">Numéro de votre inscription</label>
                  <Input
                    id="login-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="+24177000000"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                  <p className="text-xs text-muted-foreground">
                    Le numéro WhatsApp donné à votre inscription, avec l&apos;indicatif du pays. Votre adresse e-mail sera rattachée à votre compte.
                  </p>
                </div>
              )}

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Mail className="h-4 w-4 mr-2" />}
                Recevoir le code
              </Button>

              <button
                type="button"
                className="block w-full text-center text-sm text-primary hover:underline"
                onClick={() => { setLinking(!linking); setError(""); setInfo(""); }}
              >
                {linking ? "J'ai déjà enregistré mon adresse e-mail" : "Inscrit avec votre numéro WhatsApp ? Ajoutez votre e-mail"}
              </button>
            </form>
          )}

          {mode === "code" && step === "code" && (
            <form onSubmit={verifyCode} className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="login-code">Code reçu par e-mail</label>
                <Input
                  id="login-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  placeholder="6 chiffres"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  className="text-center text-lg tracking-[0.4em]"
                  autoFocus
                  required
                />
                <p className="text-xs text-muted-foreground">Envoyé à {codeEmail}. Valable 5 minutes. Pensez à regarder vos courriers indésirables.</p>
              </div>
              <Button type="submit" className="w-full" disabled={loading || code.length !== 6}>
                {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Se connecter
              </Button>
              <div className="flex justify-between text-sm">
                <button type="button" className="text-primary hover:underline" onClick={() => { setStep("address"); setError(""); setInfo(""); }}>
                  Changer d&apos;adresse
                </button>
                <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={loading} onClick={() => requestCode()}>
                  Renvoyer le code
                </button>
              </div>
            </form>
          )}

          {mode === "password" && (
            <form onSubmit={handlePasswordLogin} className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="login-email">E-mail</label>
                <Input id="login-email" type="email" autoComplete="email" placeholder="votre@email.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="login-password">Mot de passe</label>
                <Input id="login-password" type="password" autoComplete="current-password" placeholder="••••••••" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Connexion..." : "Se connecter"}
              </Button>
              <button type="button" className="block w-full text-center text-sm text-primary hover:underline" onClick={forgotPassword}>
                Mot de passe oublié ?
              </button>
              <Button type="button" variant="outline" className="w-full" onClick={handleGoogleLogin}>
                Continuer avec Google
              </Button>
            </form>
          )}

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-card px-2 text-muted-foreground">ou</span>
            </div>
          </div>

          <Button variant="outline" className="w-full" onClick={() => switchMode(mode === "code" ? "password" : "code")}>
            {mode === "code" ? "Accès agent par mot de passe" : "Recevoir un code par e-mail"}
          </Button>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            Pas encore de compte ?{" "}
            <Link href="/signup" className="text-primary hover:underline">
              S&apos;inscrire
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
