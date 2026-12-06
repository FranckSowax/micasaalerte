import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { isValidEmail, maskEmail, messageToEmail, normalizeEmail } from "@/lib/email-format";
import { formatLoginCodeMessage, generateCode, isValidPhone, normalizePhone, OTP_COOKIE, OTP_TTL_MS, sealChallenge } from "@/lib/login-otp";
import { clientExists, findAgentByEmail, findLinkableDemand, otpSecret } from "@/lib/login-otp-server";
import { checkRateLimit, getClientIp } from "@/lib/request-limit";

// Connexion, étape 1 : envoi d'un code à 6 chiffres par e-mail.
// Reçoivent un code : l'agent (adresse de son compte), l'abonné dont l'adresse est enregistrée,
// le nouvel inscrit (signup), et l'ancien abonné inscrit avec son seul numéro, qui rattache son
// adresse à son inscription (phone).

export const dynamic = "force-dynamic";

const PER_EMAIL = 3; // codes par quart d'heure et par adresse : évite d'inonder une boîte
const PER_IP = 10;
const QUARTER_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;

const SIGNUPS_PER_HOUR = 60; // tous visiteurs confondus : l'inscription écrit à des adresses inconnues

const RequestSchema = z.object({
  email: z.string().max(254),
  // Inscription d'un nouvel abonné : le code part vers une adresse encore inconnue, pour prouver qu'elle est bien la sienne.
  signup: z.boolean().optional(),
  // Ancien abonné : numéro de son inscription, à rattacher à cette adresse.
  phone: z.string().max(30).optional(),
});

// Réponses identiques que le compte existe ou non : on ne révèle pas qui est inscrit.
const GENERIC = { success: true, message: "Si cette adresse est enregistrée, un code vient de lui être envoyé." };
const GENERIC_LINK = {
  success: true,
  message: "Si ce numéro est inscrit et n'a pas encore d'adresse e-mail, un code vient d'être envoyé à votre adresse.",
};

export async function POST(request: Request) {
  const parsed = RequestSchema.safeParse(await request.json().catch(() => null));
  const email = normalizeEmail(parsed.success ? parsed.data.email : "");
  if (!isValidEmail(email)) return NextResponse.json({ error: "Adresse e-mail invalide" }, { status: 400 });

  const linkPhone = parsed.success && parsed.data.phone ? normalizePhone(parsed.data.phone) : "";
  if (linkPhone && !isValidPhone(linkPhone)) return NextResponse.json({ error: "Numéro invalide. Format : +24177123456" }, { status: 400 });

  const byIp = checkRateLimit(`otp:ip:${getClientIp(request)}`, PER_IP, HOUR_MS);
  const byEmail = checkRateLimit(`otp:email:${email}`, PER_EMAIL, QUARTER_MS);
  if (!byIp.allowed || !byEmail.allowed) {
    return NextResponse.json({ error: "Trop de demandes. Réessayez dans quelques minutes." }, { status: 429 });
  }

  const secret = otpSecret();
  if (!secret || !isEmailConfigured()) {
    return NextResponse.json({ error: "Connexion par e-mail indisponible pour le moment." }, { status: 503 });
  }

  const signup = parsed.success && parsed.data.signup === true;
  const isClient = await clientExists(email);
  if (signup) {
    if (isClient) {
      return NextResponse.json(
        { error: "Cette adresse est déjà inscrite. Connectez-vous pour ouvrir votre espace.", code: "exists" },
        { status: 409 }
      );
    }
    if (!checkRateLimit("otp:signup:global", SIGNUPS_PER_HOUR, HOUR_MS).allowed) {
      return NextResponse.json({ error: "Trop d'inscriptions en cours. Réessayez plus tard." }, { status: 429 });
    }
  }

  // Rattachement : seulement pour une adresse encore inconnue et une inscription sans adresse.
  const linking = !signup && !!linkPhone && !isClient && (await findLinkableDemand(linkPhone)) !== null;
  const known = signup || isClient || linking || (await findAgentByEmail(email)) !== null;
  const code = generateCode();
  const { cookie } = sealChallenge(email, code, secret, Date.now(), linking ? linkPhone : undefined);

  if (known) {
    const sent = await sendEmail(email, messageToEmail(formatLoginCodeMessage(code)));
    // WHY: on prévient plutôt que de laisser la personne attendre un code qui ne viendra pas ;
    // cela ne trahit l'existence du compte que pendant une panne de l'envoi d'e-mails.
    if (!sent.success) {
      console.error(`Login code email failed (${maskEmail(email)}):`, sent.error);
      return NextResponse.json({ error: "L'e-mail n'a pas pu partir. Réessayez dans quelques minutes." }, { status: 502 });
    }
  }
  // Adresse inconnue : un défi est posé quand même, avec un code que personne ne reçoit.

  (await cookies()).set(OTP_COOKIE, cookie, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(OTP_TTL_MS / 1000),
  });
  if (signup) return NextResponse.json({ success: true, message: "Un code vient d'être envoyé à votre adresse e-mail." });
  return NextResponse.json(linkPhone ? GENERIC_LINK : GENERIC);
}
