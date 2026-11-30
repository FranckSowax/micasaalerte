import { inboxIdentity, readStoredMedia } from "@/lib/inbox-store";
import { createServiceClient } from "@/lib/supabase/server";

// Relais d'un média reçu : réservé à l'équipe, et seulement pour un message suivi en base.
// Le fichier vient du stockage privé avec la clé serveur ; jamais de cache partagé sur la photo d'un client.

export const dynamic = "force-dynamic";

export async function GET(_request: Request, props: { params: Promise<{ messageId: string }> }) {
  const { messageId } = await props.params;
  const me = await inboxIdentity();
  if (!me) return new Response("Non autorisé", { status: 401 });
  const service = createServiceClient();
  const { data } = await service.from("wa_messages").select("media_path, mimetype, filename").eq("id", messageId).maybeSingle();
  if (!data?.media_path) return new Response("Média introuvable", { status: 404 });
  const blob = await readStoredMedia(service, data.media_path as string);
  if (!blob) return new Response("Média introuvable", { status: 404 });
  const headers: Record<string, string> = {
    "Content-Type": (data.mimetype as string | null) || blob.type || "application/octet-stream",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };
  if (data.filename) headers["Content-Disposition"] = `inline; filename*=UTF-8''${encodeURIComponent(data.filename as string)}`;
  return new Response(blob.stream(), { headers });
}
