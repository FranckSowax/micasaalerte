import { forgetPushDevices } from "@/lib/push";
import { createHmac } from "crypto";
import { generateAccessToken } from "@/lib/client-access";
import { createServiceClient } from "@/lib/supabase/server";
import { phoneLookupVariants } from "./login-otp";

// Partie serveur de la connexion par code reçu par e-mail : secret de signature, recherche de
// l'agent (administration) et de l'abonné (espace client), rattachement d'une ancienne inscription.

export interface OtpAgent {
  id: string;
  email: string;
}

// Comptes créés par l'ancienne inscription WhatsApp (adresse technique wa-<numéro>@…) : ce ne
// sont pas des agents. Leur numéro est traité comme celui d'un abonné ordinaire.
const TECHNICAL_EMAIL = /^wa-\d+@/i;

/**
 * Secret de signature des défis, dérivé de la clé service Supabase (jamais exposée au navigateur).
 * WHY: évite une variable d'environnement de plus ; si la clé service change, les codes en
 * cours deviennent simplement invalides.
 */
export function otpSecret(): string | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return key ? createHmac("sha256", key).update("mca-login-otp").digest("hex") : null;
}

/**
 * Agent dont l'adresse e-mail (compte de l'administration) est exactement celle saisie.
 * Null si aucun agent, ou plusieurs, portent cette adresse : dans le doute, on n'ouvre aucune session.
 *
 * @example const agent = await findAgentByEmail("agent@exemple.com")
 */
export async function findAgentByEmail(email: string): Promise<OtpAgent | null> {
  if (TECHNICAL_EMAIL.test(email)) return null;
  const { data, error } = await createServiceClient().from("profiles").select("id, email").ilike("email", email.replace(/[\\%_]/g, "\\$&")).limit(2);
  if (error || data?.length !== 1) return null;
  return { id: data[0].id as string, email: data[0].email as string };
}

/** Demande la plus récente d'un abonné pour cette adresse e-mail (enregistrée en minuscules). */
async function latestDemandIdByEmail(email: string): Promise<string | null> {
  const { data } = await createServiceClient().from("client_demands").select("id").eq("client_email", email).order("created_at", { ascending: false }).limit(1);
  return (data?.[0]?.id as string | undefined) ?? null;
}

/** Cette adresse est-elle celle d'un abonné inscrit ? */
export async function clientExists(email: string): Promise<boolean> {
  return (await latestDemandIdByEmail(email)) !== null;
}

/**
 * Inscription d'avant le passage à l'e-mail (numéro seul) qui peut encore recevoir une adresse :
 * la plus récente pour ce numéro, si elle n'a pas déjà un e-mail.
 * SECURITY: une inscription qui a déjà une adresse n'est jamais rattachée à une autre par ce chemin.
 *
 * @example const demandId = await findLinkableDemand("24177123456")
 */
export async function findLinkableDemand(phone: string): Promise<string | null> {
  const { data } = await createServiceClient()
    .from("client_demands")
    .select("id, client_email")
    .in("client_phone", phoneLookupVariants(phone))
    .order("created_at", { ascending: false })
    .limit(1);
  const row = data?.[0];
  return row && !row.client_email ? (row.id as string) : null;
}

/**
 * Rattache une adresse e-mail prouvée (code validé) à l'inscription de ce numéro, une seule fois.
 * Renvoie l'identifiant de l'inscription, ou null si elle a reçu une adresse entre-temps.
 */
async function linkEmail(phone: string, email: string): Promise<string | null> {
  const id = await findLinkableDemand(phone);
  if (!id) return null;
  const { data, error } = await createServiceClient()
    .from("client_demands")
    .update({ client_email: email, email_linked_at: new Date().toISOString() })
    .eq("id", id)
    .is("client_email", null)
    .select("id");
  if (error || !data?.length) return null;
  console.log(`[connexion] e-mail rattaché à l'inscription ${id}`);
  return id;
}

/**
 * Ouvre l'espace d'un abonné sur l'appareil qui vient de saisir le bon code : nouveau lien
 * personnel, et l'appareil lié est oublié pour que celui-ci prenne sa place.
 * WHY: même règle que « recevoir un nouveau lien » — l'ancien lien cesse de fonctionner.
 *
 * `linkPhone` : numéro d'une inscription sans e-mail, à rattacher d'abord à cette adresse.
 *
 * @example const token = await openClientSpace("awa@exemple.com"); // puis rediriger vers /c/<token>
 */
export async function openClientSpace(email: string, linkPhone?: string): Promise<string | null> {
  const id = linkPhone ? await linkEmail(linkPhone, email) : await latestDemandIdByEmail(email);
  if (!id) return null;
  const token = generateAccessToken();
  const service = createServiceClient();
  const { error } = await service.from("client_demands").update({ access_token: token, device_hash: null }).eq("id", id);
  if (error) {
    console.error("OTP client space failed:", error.message);
    return null;
  }
  // L'ancien appareil n'est plus lié : il ne reçoit plus les notifications d'annonces.
  await forgetPushDevices(service, id);
  return token;
}
