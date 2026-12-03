import { randomUUID } from "crypto";
import { headers } from "next/headers";
import { fetchAllowedAgentIds } from "@/lib/agent-access";
import { MACHINE_SENDS_PER_MINUTE, machineAgent, machineSendBlock } from "@/lib/inbox-agent";
import {
  applyMessage,
  BOT_PAUSE_HOURS,
  isPrivateChat,
  mergeAck,
  wahaMessageKey,
  messagePreview,
  parseWahaMessage,
  phoneKey,
  phoneOfChat,
  summarizeThread,
  type ConversationState,
  type MessageStatus,
  type ParsedMessage,
  type ThreadMessage,
} from "@/lib/inbox";
import { ownerUserId } from "@/lib/owner";
import { checkRateLimit } from "@/lib/request-limit";
import { createClient, createServiceClient } from "@/lib/supabase/server";

// Messagerie : accès à la base (clé service). Les règles sont dans inbox.ts ; ici on les applique.
// Rien de ce module ne lève : une erreur d'enregistrement ne doit jamais bloquer un envoi ni le webhook.

type Service = ReturnType<typeof createServiceClient>;
type Row = Record<string, unknown>;

export const INBOX_MISSING = "Tables de la messagerie absentes : exécutez la section « MESSAGERIE » de supabase_schema.sql dans Supabase.";
const MEDIA_BUCKET = "messagerie";
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const HISTORY_LIMIT = 100;

/** L'erreur vient-elle de tables de messagerie pas encore créées (migration non exécutée) ? */
export function isMissingTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /wa_(conversations|messages)/.test(error.message || "");
}

export interface InboxIdentity {
  id: string;
  name: string;
  role: "admin";
  /** Compte principal : seul à modifier les phrases rapides de l'équipe. */
  isOwner: boolean;
  /** Assistant connecté par clé (voir inbox-agent.ts) : ses envois sont bornés. */
  machine: boolean;
}

/**
 * Qui écrit ? Appelée par toutes les routes de la messagerie. Null si la personne n'est pas un
 * agent autorisé. L'assistant s'identifie par clé (en-tête Authorization), l'équipe par sa session.
 */
export async function inboxIdentity(): Promise<InboxIdentity | null> {
  const machine = machineAgent((await headers()).get("authorization"));
  if (machine) return { ...machine, role: "admin", isOwner: false, machine: true };
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return null;
  const allowed = await fetchAllowedAgentIds();
  if (allowed && !allowed.has(user.id)) return null;
  const { data: profile } = await createServiceClient().from("profiles").select("full_name, email").eq("id", user.id).maybeSingle();
  const email = ((profile?.email as string | null) || user.email || "").trim();
  const name = ((profile?.full_name as string | null) || "").trim() || email.split("@")[0] || "Agent";
  return { id: user.id, name, role: "admin", isOwner: (await ownerUserId()) === user.id, machine: false };
}

/**
 * Refus d'un envoi demandé par l'assistant : conversation suivie par un humain, numéro hors de la
 * liste autorisée, ou cadence dépassée. Null pour l'équipe et pour un envoi permis.
 *
 * @example const refusal = machineSendRefusal(me, conv); if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });
 */
export function machineSendRefusal(me: InboxIdentity, conv: Row): { status: number; error: string } | null {
  if (!me.machine) return null;
  const block = machineSendBlock(conv);
  if (block) return { status: 403, error: block };
  const limit = checkRateLimit("inbox-agent-send", MACHINE_SENDS_PER_MINUTE, 60_000);
  return limit.allowed ? null : { status: 429, error: `Trop d'envois : réessayez dans ${limit.retryAfterSeconds} s.` };
}

function stateOf(conv: Row): ConversationState {
  return {
    status: (conv.status as ConversationState["status"]) || "open",
    unread_count: typeof conv.unread_count === "number" ? conv.unread_count : 0,
    name: (conv.name as string | null) ?? null,
    last_message_at: (conv.last_message_at as string | null) ?? null,
    last_message_preview: (conv.last_message_preview as string | null) ?? null,
    last_inbound_at: (conv.last_inbound_at as string | null) ?? null,
    last_outbound_at: (conv.last_outbound_at as string | null) ?? null,
  };
}

/** Conversation d'un identifiant WhatsApp, retrouvée aussi par numéro, créée au besoin. */
async function findOrCreateConversation(service: Service, chatId: string, phone: string | null, name: string | null): Promise<Row | null> {
  const byChat = await service.from("wa_conversations").select("*").eq("chat_id", chatId).maybeSingle();
  if (byChat.error) {
    if (!isMissingTable(byChat.error)) console.error("[inbox] conversation read failed:", byChat.error.message);
    return null;
  }
  if (byChat.data) return byChat.data as Row;
  const key = phoneKey(phone ?? phoneOfChat(chatId));
  if (key) {
    // Même personne sous un autre identifiant (numéro masqué @lid, ancienne numérotation).
    const byPhone = await service.from("wa_conversations").select("*").eq("phone", key).order("last_message_at", { ascending: false, nullsFirst: false }).limit(1);
    if (byPhone.data?.length) return byPhone.data[0] as Row;
  }
  // Créée « répondue » : c'est le premier message du client qui la fait entrer dans la file.
  const created = await service.from("wa_conversations").insert({ chat_id: chatId, phone: key, name, status: "replied" }).select("*").maybeSingle();
  if (created.data) return created.data as Row;
  // Créée entre-temps par un autre événement : on la relit.
  const again = await service.from("wa_conversations").select("*").eq("chat_id", chatId).maybeSingle();
  return (again.data as Row | null) ?? null;
}

/** Copie un média reçu dans le stockage privé : WAHA efface ses fichiers après quelques minutes. */
async function storeMedia(service: Service, conversationId: string, msg: ParsedMessage): Promise<string | null> {
  if (!msg.mediaUrl) return null;
  try {
    const { wahaFetch } = await import("@/lib/whatsapp");
    // WHY: WAHA écrit son adresse interne (localhost) dans le lien ; seul le chemin est fiable.
    const url = new URL(msg.mediaUrl);
    const res = await wahaFetch(`${url.pathname}${url.search}`);
    if (!res.ok) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_MEDIA_BYTES) return null;
    const ext = (url.pathname.split(".").pop() || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 5) || "bin";
    const path = `${conversationId}/${randomUUID()}.${ext}`;
    const options = { contentType: msg.mimetype || "application/octet-stream", upsert: false };
    let { error } = await service.storage.from(MEDIA_BUCKET).upload(path, bytes, options);
    if (error) {
      // Dossier absent au premier média : on le crée (privé), puis on réessaie une fois.
      await service.storage.createBucket(MEDIA_BUCKET, { public: false, fileSizeLimit: MAX_MEDIA_BYTES });
      ({ error } = await service.storage.from(MEDIA_BUCKET).upload(path, bytes, options));
    }
    return error ? null : path;
  } catch (err) {
    console.error("[inbox] media copy failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Lit un média reçu, pour la route de relais authentifiée. */
export async function readStoredMedia(service: Service, path: string): Promise<Blob | null> {
  const { data, error } = await service.storage.from(MEDIA_BUCKET).download(path);
  return error ? null : data;
}

export interface IngestOptions {
  /** Numéro résolu par l'appelant (expéditeur masqué derrière un @lid). */
  phone?: string | null;
  /** Personne de l'équipe qui envoie depuis l'écran. */
  author?: { id: string; name: string } | null;
  /** Message envoyé par l'application elle-même ; par défaut, déduit de la source WAHA. */
  automated?: boolean;
  /** Lien public d'un média envoyé par l'équipe. */
  publicMediaUrl?: string | null;
}

export interface IngestResult {
  /** Faux si le message était déjà en base (écho du webhook, reprise d'historique). */
  inserted: boolean;
  conversation: Row;
}

/**
 * Enregistre un message dans le fil et met la conversation à jour. Idempotent : l'identifiant du
 * fournisseur est la clé primaire, un message déjà connu n'est pas rejoué. Null si les tables
 * manquent ou si l'écriture échoue.
 */
export async function ingestMessage(service: Service, msg: ParsedMessage, options: IngestOptions = {}): Promise<IngestResult | null> {
  try {
    const conv = await findOrCreateConversation(service, msg.chatId, options.phone ?? null, msg.senderName);
    if (!conv) return null;
    const conversationId = conv.id as string;
    const author = options.author ?? null;
    const automated = msg.fromMe && !author && (options.automated ?? msg.viaApi);

    const existing = await service.from("wa_messages").select("id, status, sent_by").eq("id", msg.id).maybeSingle();
    if (existing.error) return null;
    if (existing.data && !author) {
      // Écho d'un message déjà enregistré : l'auteur connu est conservé, seul l'accusé peut avancer.
      if (msg.status) await applyAck(service, msg.id, msg.status);
      return { inserted: false, conversation: conv };
    }

    if (existing.data) {
      // L'écho du webhook est arrivé avant l'enregistrement de l'envoi : on rétablit l'auteur.
      await service.from("wa_messages").update({ sent_by: author!.id, sender_name: author!.name, automated: false }).eq("id", msg.id);
    } else {
      const { error } = await service.from("wa_messages").upsert(
        {
          id: msg.id,
          conversation_id: conversationId,
          chat_id: msg.chatId,
          from_me: msg.fromMe,
          type: msg.type,
          text: msg.text,
          media_kind: msg.mediaKind,
          media_url: options.publicMediaUrl ?? null,
          media_path: options.publicMediaUrl ? null : await storeMedia(service, conversationId, msg),
          mimetype: msg.mimetype,
          filename: msg.filename,
          sender_name: author?.name ?? (msg.fromMe ? null : msg.senderName),
          sent_by: author?.id ?? null,
          automated,
          sent_at: msg.at,
          status: msg.fromMe ? (msg.status ?? "sent") : null,
          status_at: msg.fromMe ? new Date().toISOString() : null,
          context: msg.quoted ? { quoted: msg.quoted.slice(0, 500) } : null,
        },
        { onConflict: "id", ignoreDuplicates: true }
      );
      if (error) {
        if (!isMissingTable(error)) console.error("[inbox] message write failed:", error.message);
        return null;
      }
    }

    const thread: ThreadMessage = { fromMe: msg.fromMe, automated, text: msg.text, preview: messagePreview(msg.text, msg.mediaKind), at: msg.at, senderName: msg.senderName };
    const next = applyMessage(stateOf(conv), thread);
    const patch: Row = { ...next, updated_at: new Date().toISOString() };
    if (msg.fromMe && !automated) {
      // Une personne a répondu : le robot d'accueil se tait, pour ne pas lui couper la parole.
      patch.bot_paused_until = new Date(Date.now() + BOT_PAUSE_HOURS * 3_600_000).toISOString();
      // Sans responsable, la conversation revient à la première personne qui répond.
      if (author && !conv.assigned_to) Object.assign(patch, { assigned_to: author.id, assigned_name: author.name, assigned_at: new Date().toISOString() });
    }
    if (!conv.phone && options.phone) patch.phone = phoneKey(options.phone);
    const updated = await service.from("wa_conversations").update(patch).eq("id", conversationId).select("*").maybeSingle();
    return { inserted: !existing.data, conversation: (updated.data as Row | null) ?? { ...conv, ...patch } };
  } catch (err) {
    console.error("[inbox] ingest failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Fait avancer l'accusé d'un message (jamais reculer). Sans effet si le message n'est pas suivi. */
export async function applyAck(service: Service, messageId: string, status: MessageStatus): Promise<void> {
  try {
    let { data } = await service.from("wa_messages").select("id, status").eq("id", messageId).maybeSingle();
    // Accusé d'un message envoyé au numéro (@c.us) qui arrive écrit en @lid : on retrouve le
    // message par sa clé WhatsApp, commune aux deux écritures.
    const key = data ? null : wahaMessageKey(messageId);
    if (key) {
      const found = await service.from("wa_messages").select("id, status").eq("from_me", true).like("id", `%\\_${key}`).limit(1);
      data = (found.data?.[0] as typeof data) ?? null;
    }
    if (!data) {
      console.log(`[ack] message introuvable ${messageId.replace(/\d{6,}/g, "N")}`);
      return;
    }
    const merged = mergeAck(data.status as MessageStatus | null, status);
    if (merged !== data.status) await service.from("wa_messages").update({ status: merged, status_at: new Date().toISOString() }).eq("id", data.id as string);
  } catch {
    // Les coches sont indicatives : on ne fait rien échouer pour elles.
  }
}

/**
 * Inscrit dans le fil un message que l'application vient d'envoyer (réponse de l'équipe, alerte,
 * robot). Ne bloque jamais l'envoi : toute erreur est avalée.
 *
 * @example await recordOutbound("24177123456@c.us", "Bonjour", { messageId }, { author })
 */
export async function recordOutbound(
  chatId: string,
  text: string,
  sent: { messageId?: string },
  options: { author?: { id: string; name: string } | null; media?: { url: string; kind: "image" | "video" | "document" } | null } = {}
): Promise<void> {
  try {
    if (!isPrivateChat(chatId)) return;
    const msg: ParsedMessage = {
      id: sent.messageId || `local_${randomUUID()}`,
      chatId,
      fromMe: true,
      viaApi: true,
      type: options.media?.kind || "text",
      text: text || null,
      mediaKind: options.media?.kind ?? null,
      mediaUrl: null,
      mimetype: null,
      filename: null,
      at: new Date().toISOString(),
      senderName: null,
      quoted: null,
      status: "sent",
    };
    await ingestMessage(createServiceClient(), msg, { author: options.author ?? null, automated: !options.author, publicMediaUrl: options.media?.url ?? null });
  } catch {
    // Suivi indicatif : jamais bloquant.
  }
}

const AUTOMATED_TEXT = /^\*Mi Casa Gabon/;

/**
 * Reprise d'historique : va chercher les derniers messages chez WAHA, ajoute ceux qui manquent sans
 * toucher aux autres, puis recalcule le résumé de la conversation depuis le fil entier.
 * Renvoie le nombre de messages ajoutés (0 si WAHA ne répond pas).
 */
export async function backfillConversation(service: Service, conv: Row): Promise<number> {
  try {
    const { getWahaSession, wahaFetch } = await import("@/lib/whatsapp");
    const chatId = conv.chat_id as string;
    const res = await wahaFetch(`/api/${encodeURIComponent(getWahaSession())}/chats/${encodeURIComponent(chatId)}/messages?limit=${HISTORY_LIMIT}&downloadMedia=false`);
    if (!res.ok) return 0;
    const list: unknown = await res.json();
    if (!Array.isArray(list)) return 0;

    const rows: Row[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const msg = parseWahaMessage(item as Record<string, unknown>);
      if (!msg) continue;
      rows.push({
        id: msg.id,
        conversation_id: conv.id,
        chat_id: chatId,
        from_me: msg.fromMe,
        type: msg.type,
        text: msg.text,
        media_kind: msg.mediaKind,
        mimetype: msg.mimetype,
        filename: msg.filename,
        sender_name: msg.fromMe ? null : msg.senderName,
        // L'historique ne dit pas qui a envoyé : nos messages automatiques se reconnaissent à leur en-tête.
        automated: msg.fromMe && (msg.viaApi || AUTOMATED_TEXT.test(msg.text || "")),
        sent_at: msg.at,
        status: msg.fromMe ? (msg.status ?? "sent") : null,
        context: msg.quoted ? { quoted: msg.quoted.slice(0, 500) } : null,
      });
    }
    let added = 0;
    if (rows.length) {
      const { data, error } = await service.from("wa_messages").upsert(rows, { onConflict: "id", ignoreDuplicates: true }).select("id");
      if (error) return 0;
      added = data?.length ?? 0;
    }
    if (added) await recomputeConversation(service, conv);
    return added;
  } catch (err) {
    console.error("[inbox] history sync failed:", err instanceof Error ? err.message : err);
    return 0;
  }
}

/** Recalcule le résumé (dernier message, non-lus, statut) depuis le fil entier. */
export async function recomputeConversation(service: Service, conv: Row): Promise<void> {
  const { data } = await service.from("wa_messages").select("from_me, automated, text, media_kind, sent_at, sender_name").eq("conversation_id", conv.id as string).order("sent_at", { ascending: true }).limit(2000);
  if (!data?.length) return;
  const thread: ThreadMessage[] = (data as Row[]).map((m) => ({
    fromMe: m.from_me === true,
    automated: m.automated === true,
    text: (m.text as string | null) ?? null,
    preview: messagePreview((m.text as string | null) ?? null, (m.media_kind as ParsedMessage["mediaKind"]) ?? null),
    at: m.sent_at as string,
    senderName: (m.sender_name as string | null) ?? null,
  }));
  const next = summarizeThread(thread, { name: (conv.name as string | null) ?? null, closedAt: conv.status === "closed" ? ((conv.closed_at as string | null) ?? new Date().toISOString()) : null });
  await service.from("wa_conversations").update({ ...next, updated_at: new Date().toISOString() }).eq("id", conv.id as string);
}

/** Le robot d'accueil doit-il se taire dans cette conversation ? */
export function botPaused(conv: Row | null | undefined, now: Date = new Date()): boolean {
  const until = conv?.bot_paused_until;
  return typeof until === "string" && until > now.toISOString();
}

/** Formes sous lesquelles un numéro a pu être enregistré dans client_demands. */
function phoneVariants(conv: Row): string[] {
  const out = new Set<string>();
  for (const value of [conv.phone as string | null, phoneOfChat((conv.chat_id as string) || "")]) {
    const digits = (value || "").replace(/\D/g, "");
    if (digits.length < 8) continue;
    out.add(digits).add(`+${digits}`);
    const key = phoneKey(digits);
    if (key) out.add(key).add(key.slice(1));
  }
  return Array.from(out);
}

/** Alerte (demande) enregistrée pour le numéro de la conversation, la plus récente d'abord. */
export async function findDemand(service: Service, conv: Row): Promise<Row | null> {
  const variants = phoneVariants(conv);
  if (!variants.length) return null;
  const { data } = await service.from("client_demands").select("*").in("client_phone", variants).order("created_at", { ascending: false }).limit(1);
  return (data?.[0] as Row | undefined) ?? null;
}
