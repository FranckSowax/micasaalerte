import { NextResponse } from "next/server";
import { inboxIdentity } from "@/lib/inbox-store";
import { getWahaSession, isWahaConfigured, wahaFetch } from "@/lib/whatsapp";

// Numéro WhatsApp de la plateforme (session WAHA), depuis Admin › WhatsApp :
// GET  → état de la session, numéro connecté, et QR code à scanner quand WAHA en attend un ;
// POST { action: "relink" } → déconnecte le numéro actuel puis relance la session (nouveau QR) ;
// POST { action: "start" }  → relance une session arrêtée ou en échec, avec le même numéro.
// WHY: changer de numéro ne demande plus d'ouvrir le tableau de bord WAHA (protégé par mot de
// passe) : la clé de WAHA reste sur le serveur. Réservé au compte principal, jamais à l'assistant.

export const dynamic = "force-dynamic";

async function owner() {
  const me = await inboxIdentity();
  if (!me || me.machine) return { error: NextResponse.json({ error: "Non autorisé" }, { status: 401 }) };
  if (!me.isOwner) return { error: NextResponse.json({ error: "Seul le compte principal peut changer le numéro WhatsApp." }, { status: 403 }) };
  return { me };
}

/** QR code de connexion, en image prête à afficher ; null si WAHA n'en fournit pas. */
async function qrImage(session: string): Promise<string | null> {
  const res = await wahaFetch(`/api/${encodeURIComponent(session)}/auth/qr?format=image`, { headers: { Accept: "image/png" } });
  if (!res.ok) return null;
  const type = res.headers.get("content-type") || "";
  if (type.startsWith("image/")) {
    return `data:${type.split(";")[0]};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
  }
  // Certaines versions renvoient { mimetype, data } en JSON.
  const json = (await res.json().catch(() => null)) as { mimetype?: string; data?: string } | null;
  return json?.data ? `data:${json.mimetype || "image/png"};base64,${json.data}` : null;
}

export async function GET() {
  const auth = await owner();
  if (auth.error) return auth.error;
  const session = getWahaSession();
  if (!isWahaConfigured()) return NextResponse.json({ session, status: "NOT_CONFIGURED" });

  try {
    const res = await wahaFetch(`/api/sessions/${encodeURIComponent(session)}`);
    if (res.status === 404) return NextResponse.json({ session, status: "NO_SESSION" });
    if (!res.ok) return NextResponse.json({ session, status: "ERROR" });
    const data = (await res.json()) as { status?: string; me?: { id?: string; pushName?: string } | null };
    const status = data.status || "UNKNOWN";
    return NextResponse.json({
      session,
      status,
      phone: data.me?.id ? data.me.id.split("@")[0] : null,
      name: data.me?.pushName || null,
      qr: status === "SCAN_QR_CODE" ? await qrImage(session) : null,
    });
  } catch {
    return NextResponse.json({ session, status: "UNREACHABLE" });
  }
}

export async function POST(request: Request) {
  const auth = await owner();
  if (auth.error) return auth.error;
  if (!isWahaConfigured()) return NextResponse.json({ error: "WAHA n'est pas configuré." }, { status: 503 });
  const body = ((await request.json().catch(() => null)) || {}) as { action?: string };
  const session = encodeURIComponent(getWahaSession());

  try {
    if (body.action !== "relink" && body.action !== "start") {
      return NextResponse.json({ error: "Action inconnue." }, { status: 400 });
    }
    // WHY: une session en échec reste « en cours » pour WAHA, qui ignore alors un simple start.
    // On l'arrête d'abord ; pour un changement de numéro, on efface aussi l'ancien appareil lié.
    await wahaFetch(`/api/sessions/${session}/stop`, { method: "POST" }).catch(() => null);
    if (body.action === "relink") {
      const logout = await wahaFetch(`/api/sessions/${session}/logout`, { method: "POST" });
      if (!logout.ok && logout.status !== 404 && logout.status !== 422) {
        return NextResponse.json({ error: `Déconnexion refusée par WAHA (${logout.status}).` }, { status: 502 });
      }
    }
    // La session repart : sans appareil lié, WAHA affiche un nouveau QR code.
    const start = await wahaFetch(`/api/sessions/${session}/start`, { method: "POST" });
    if (!start.ok && start.status !== 422) {
      return NextResponse.json({ error: `Redémarrage refusé par WAHA (${start.status}).` }, { status: 502 });
    }
    console.log(`[whatsapp] session ${body.action === "relink" ? "déconnectée et relancée" : "relancée"} par ${auth.me.name}`);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "WAHA ne répond pas." }, { status: 502 });
  }
}
