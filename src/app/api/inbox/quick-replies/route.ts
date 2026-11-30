import { NextResponse } from "next/server";
import { DEFAULT_QUICK_REPLIES, QUICK_REPLIES_KEY, sanitizeQuickReplies } from "@/lib/inbox";
import { inboxIdentity } from "@/lib/inbox-store";
import { createServiceClient } from "@/lib/supabase/server";

// Phrases rapides, communes à l'équipe. Lecture : toute l'équipe. Modification : le compte principal.

export const dynamic = "force-dynamic";

export async function GET() {
  const me = await inboxIdentity();
  if (!me) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const { data } = await createServiceClient().from("wa_settings").select("value").eq("key", QUICK_REPLIES_KEY).maybeSingle();
  // Jamais enregistrées : les phrases de départ. Une liste vidée volontairement reste vide.
  return NextResponse.json({ replies: data ? sanitizeQuickReplies(data.value) : DEFAULT_QUICK_REPLIES, canEdit: me.isOwner });
}

export async function PUT(request: Request) {
  const me = await inboxIdentity();
  if (!me) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  if (!me.isOwner) return NextResponse.json({ error: "Seul le compte principal modifie les phrases rapides." }, { status: 403 });
  const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
  const replies = sanitizeQuickReplies(body.replies);
  const { error } = await createServiceClient().from("wa_settings").upsert({ key: QUICK_REPLIES_KEY, value: replies, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
  return NextResponse.json({ replies });
}
