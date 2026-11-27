import { NextResponse } from "next/server";
import { applyLearning } from "@/lib/learning";
import { demandPreferences, matchDemand } from "@/lib/matching";
import { loadLearnedProfile } from "@/lib/selection";
import { sendVisibility } from "@/lib/send-visibility";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import type { Annonce, ClientDemand } from "@/types/database";

// Fiche client de l'agent : toutes les annonces envoyées à un abonné, avec ce qu'il en voit.
// GET /api/demands/<id>/sends — réservé à l'agent propriétaire de la demande.

export const dynamic = "force-dynamic";

const MAX_SENDS = 500;

type Row = Record<string, unknown>;

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });

  // SECURITY: la demande est lue avec la session de l'agent (RLS + user_id) avant toute lecture
  // avec la clé service.
  const { data: demand } = await supabase.from("client_demands").select("*").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (!demand) return NextResponse.json({ error: "Client introuvable" }, { status: 404 });

  const service = createServiceClient();
  const { data: sends, error } = await service
    .from("client_demand_sends")
    .select("*")
    .eq("demand_id", id)
    .order("sent_at", { ascending: false })
    .limit(MAX_SENDS);
  if (error) return NextResponse.json({ error: "Envois illisibles" }, { status: 500 });

  const sendRows = (sends || []) as Row[];
  const ids = Array.from(new Set(sendRows.map((s) => s.annonce_id as string)));
  const { data: annonces } = ids.length ? await service.from("annonces").select("*").in("id", ids) : { data: [] as Row[] };
  const byId = new Map(((annonces || []) as Row[]).map((a) => [a.id as string, a]));

  const minScore = demandPreferences(demand as unknown as ClientDemand).minScore;
  const profile = await loadLearnedProfile(service, sendRows.filter((s) => s.status !== "failed"));
  const seen = new Set<string>();
  const items = sendRows.map((send) => {
    const annonce = byId.get(send.annonce_id as string) ?? null;
    const match = annonce
      ? applyLearning(matchDemand(annonce as unknown as Annonce, demand as unknown as ClientDemand), annonce as unknown as Annonce, profile)
      : null;
    // Même ordre que l'espace client : l'envoi le plus récent d'une annonce est celui qui compte.
    const alreadySeen = !!annonce && send.status !== "failed" && seen.has(annonce.id as string);
    if (annonce && send.status !== "failed") seen.add(annonce.id as string);
    const visibility = sendVisibility({
      sendStatus: send.status as string,
      clientStatus: send.client_status as string,
      annonce: annonce as { status?: string | null; fb_posted_at?: string | null; created_at?: string | null } | null,
      alreadySeen,
      eligible: match?.eligible ?? false,
      score: match?.score ?? 0,
      minScore,
    });
    return {
      sendId: send.id,
      annonceId: send.annonce_id,
      sentAt: send.sent_at,
      sendStatus: send.status,
      clientStatus: (send.client_status as string) || "new",
      feedback: (send.client_feedback as string | null | undefined) ?? null,
      shown: visibility.shown,
      hiddenReason: visibility.reason,
      score: match ? Math.round(match.score) : null,
      annonce: annonce
        ? {
            typeOffre: annonce.type_offre ?? null,
            typeBien: annonce.type_bien ?? null,
            prix: annonce.prix ?? null,
            devise: annonce.devise ?? null,
            quartier: annonce.quartier ?? null,
            ville: annonce.ville ?? null,
            chambres: annonce.nb_chambres ?? null,
            status: annonce.status ?? null,
            image: Array.isArray(annonce.raw_images) ? ((annonce.raw_images as unknown[]).find((u) => typeof u === "string") ?? null) : null,
            source: String(annonce.fb_post_id || "").startsWith("tiktok_") ? "tiktok" : "facebook",
            publishedAt: annonce.fb_posted_at ?? null,
          }
        : null,
    };
  });

  return NextResponse.json({
    demand: { id: demand.id, name: demand.client_name, phone: demand.client_phone, minScore },
    items,
    truncated: sendRows.length >= MAX_SENDS,
  });
}
