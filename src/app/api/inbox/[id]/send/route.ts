import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { inboxIdentity, machineSendRefusal } from "@/lib/inbox-store";
import { createServiceClient } from "@/lib/supabase/server";
import { sendWhatsAppMessage, sendWhatsAppVideo } from "@/lib/whatsapp";

// Réponse de l'équipe dans une conversation.
// POST JSON { text, mediaUrl?, mediaKind? } : texte, ou média déjà en ligne (médiathèque) avec légende.
// POST multipart { file, text } : photo ou vidéo téléversée depuis l'ordinateur.

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_TEXT = 4000;
const UPLOAD_BUCKET = "diffusion";
const TYPES: Record<string, { ext: string; kind: "image" | "video"; max: number }> = {
  "image/jpeg": { ext: "jpg", kind: "image", max: 10 * 1024 * 1024 },
  "image/png": { ext: "png", kind: "image", max: 10 * 1024 * 1024 },
  "image/webp": { ext: "webp", kind: "image", max: 10 * 1024 * 1024 },
  "video/mp4": { ext: "mp4", kind: "video", max: 50 * 1024 * 1024 },
};

export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const me = await inboxIdentity();
  if (!me) return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  const service = createServiceClient();
  const { data: conv } = await service.from("wa_conversations").select("id, chat_id, phone, assigned_to").eq("id", id).maybeSingle();
  if (!conv) return NextResponse.json({ error: "Conversation introuvable" }, { status: 404 });
  const refusal = machineSendRefusal(me, conv);
  if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });

  let text = "";
  let media: { url: string; kind: "image" | "video" } | null = null;
  if ((request.headers.get("content-type") || "").startsWith("multipart/form-data")) {
    const form = await request.formData();
    text = String(form.get("text") || "");
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Aucun fichier reçu." }, { status: 400 });
    const meta = TYPES[file.type];
    if (!meta) return NextResponse.json({ error: "Format refusé : photo JPG, PNG ou WebP, ou vidéo MP4." }, { status: 400 });
    if (file.size > meta.max) return NextResponse.json({ error: meta.kind === "video" ? "Vidéo trop lourde (50 Mo au plus)." : "Photo trop lourde (10 Mo au plus)." }, { status: 400 });
    // Dossier public de la médiathèque, sous-dossier « messagerie » : WAHA doit pouvoir lire le fichier.
    const path = `messagerie/${randomUUID()}.${meta.ext}`;
    const { error } = await service.storage.from(UPLOAD_BUCKET).upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false });
    if (error) return NextResponse.json({ error: `Téléversement impossible : ${error.message}` }, { status: 500 });
    media = { url: service.storage.from(UPLOAD_BUCKET).getPublicUrl(path).data.publicUrl, kind: meta.kind };
  } else {
    const body = ((await request.json().catch(() => null)) || {}) as Record<string, unknown>;
    text = typeof body.text === "string" ? body.text : "";
    if (typeof body.mediaUrl === "string" && /^https:\/\//.test(body.mediaUrl)) media = { url: body.mediaUrl, kind: body.mediaKind === "video" ? "video" : "image" };
  }
  text = text.trim().slice(0, MAX_TEXT);
  if (!text && !media) return NextResponse.json({ error: "Message vide." }, { status: 400 });

  const author = { id: me.id, name: me.name };
  const chatId = conv.chat_id as string;
  const result =
    media?.kind === "video"
      ? await sendWhatsAppVideo(chatId, media.url, text, author)
      : await sendWhatsAppMessage(chatId, text, { image: media?.url ?? null, author, inboxReply: true });
  if (!result.success) return NextResponse.json({ error: `Envoi impossible : ${result.error || "erreur inconnue"}` }, { status: 502 });
  // Photo refusée par WhatsApp : le texte est parti seul, on le dit.
  const imageError = "imageError" in result ? (result.imageError as string | undefined) : undefined;
  return NextResponse.json({ success: true, messageId: result.messageId ?? null, warning: imageError ? `La photo a été refusée (${imageError}) : le texte est parti seul.` : null });
}
