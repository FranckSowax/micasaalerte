import { safeEqual } from "@/lib/cron-auth";
import { phoneKey, phoneOfChat } from "@/lib/inbox";

// Accès de l'assistant (Hermès) à la messagerie, par clé — sans navigateur ni compte.
// SECURITY: la clé ne vaut que pour les routes /api/inbox ; elle n'ouvre ni l'activation d'un
// abonnement, ni la validation d'un paiement, ni le reste de l'administration. Tant que
// INBOX_AGENT_PHONES est vide, l'assistant lit et note mais n'envoie rien.

type Env = Record<string, string | undefined>;

/** Identifiant de l'assistant dans le fil (assigned_to, sent_by) : jamais celui d'un compte. */
export const MACHINE_AGENT_ID = "assistant:hermes";
/** Une clé plus courte est refusée : elle se devinerait. */
export const MIN_KEY_LENGTH = 32;
/** Envois de l'assistant par minute, toutes conversations confondues. */
export const MACHINE_SENDS_PER_MINUTE = 12;

export interface MachineAgent {
  id: string;
  name: string;
}

/**
 * L'en-tête `Authorization: Bearer <INBOX_AGENT_KEY>` désigne-t-il l'assistant ?
 * Null si la clé est absente, trop courte ou fausse.
 *
 * @example machineAgent(request.headers.get("authorization"))
 */
export function machineAgent(authorization: string | null | undefined, env: Env = process.env): MachineAgent | null {
  const key = (env.INBOX_AGENT_KEY || "").trim();
  if (key.length < MIN_KEY_LENGTH || !authorization) return null;
  if (!safeEqual(authorization.trim(), `Bearer ${key}`)) return null;
  return { id: MACHINE_AGENT_ID, name: (env.INBOX_AGENT_NAME || "").trim().slice(0, 40) || "Hermès" };
}

/**
 * Numéros auxquels l'assistant peut écrire : "all" si INBOX_AGENT_PHONES vaut « * », sinon la liste
 * (vide = aucun envoi).
 */
export function machineAllowedPhones(env: Env = process.env): "all" | Set<string> {
  const raw = (env.INBOX_AGENT_PHONES || "").trim();
  if (raw === "*") return "all";
  const out = new Set<string>();
  for (const part of raw.split(/[,;\n]+/)) {
    const key = phoneKey(part);
    if (key) out.add(key);
  }
  return out;
}

export interface MachineTarget {
  phone?: unknown;
  chat_id?: unknown;
  assigned_to?: unknown;
}

/** La conversation est-elle suivie par quelqu'un d'autre que l'assistant ? */
export function heldByOther(conv: MachineTarget, agentId: string = MACHINE_AGENT_ID): boolean {
  return typeof conv.assigned_to === "string" && !!conv.assigned_to && conv.assigned_to !== agentId;
}

/**
 * Pourquoi l'assistant ne peut pas écrire dans cette conversation — null s'il le peut.
 *
 * @example machineSendBlock({ phone: "+24177123456", assigned_to: null })
 */
export function machineSendBlock(conv: MachineTarget, env: Env = process.env): string | null {
  if (heldByOther(conv)) return "Conversation suivie par un membre de l'équipe : l'assistant n'y écrit pas.";
  const allowed = machineAllowedPhones(env);
  if (allowed === "all") return null;
  if (!allowed.size) return "Envois de l'assistant désactivés (INBOX_AGENT_PHONES vide) : rédigez un brouillon dans la note interne.";
  const phone = phoneKey(typeof conv.phone === "string" ? conv.phone : null) ?? phoneKey(phoneOfChat(typeof conv.chat_id === "string" ? conv.chat_id : ""));
  if (!phone || !allowed.has(phone)) return "Numéro hors de la liste d'essai de l'assistant : rédigez un brouillon dans la note interne.";
  return null;
}
