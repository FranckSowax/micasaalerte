import { isAIConfigured } from "@/lib/ai";
import { isExpired } from "@/lib/annonce-lifetime";
import { DedupeIndex, publishRejectedPost } from "@/lib/ingest";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

// L'agent ajoute lui-même une publication classée à tort « Pas immobilier » : elle repasse par
// l'analyse et l'anti-doublons, comme à la collecte. Aucun champ n'est saisi à la main.

export const dynamic = "force-dynamic";

const REFUSALS: Record<string, string> = {
  not_real_estate: "L'analyse n'y trouve pas de bien proposé. Rien n'a été ajouté.",
  out_of_area: "Ce bien est situé hors du Gabon. Rien n'a été ajouté.",
};

export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });

  // Lecture avec la session de l'agent, filtrée sur son compte.
  const { data: row } = await supabase
    .from("raw_posts")
    .select("user_id, fb_group_id, agent_profile_id, source_type, fb_post_id, fb_post_url, fb_author_name, fb_author_id, raw_text, raw_images, fb_posted_at, created_at, ai_status")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!row) return NextResponse.json({ error: "Publication introuvable" }, { status: 404 });
  if (row.ai_status !== "not_real_estate") return NextResponse.json({ error: "Cette publication n'est pas classée « Pas immobilier »." }, { status: 409 });
  if (isExpired(row)) return NextResponse.json({ error: "Publication de plus de 60 heures : elle serait aussitôt archivée." }, { status: 409 });

  const { data: profile } = await supabase.from("profiles").select("kimi_api_key").eq("id", user.id).maybeSingle();
  const legacyAiKey = (profile?.kimi_api_key as string | null) || null;
  if (!isAIConfigured(legacyAiKey)) return NextResponse.json({ error: "Aucun modèle d'IA configuré." }, { status: 503 });

  const service = createServiceClient();
  const status = await publishRejectedPost(service, row, { legacyAiKey }, new DedupeIndex());
  if (status === "ai_error") return NextResponse.json({ error: "L'analyse a échoué. Réessayez dans un instant." }, { status: 502 });
  if (REFUSALS[status]) return NextResponse.json({ error: REFUSALS[status] }, { status: 422 });

  const { data: linked } = await service.from("raw_posts").select("annonce_id").eq("id", id).eq("user_id", user.id).maybeSingle();
  return NextResponse.json({ success: true, status, annonceId: linked?.annonce_id ?? null });
}
