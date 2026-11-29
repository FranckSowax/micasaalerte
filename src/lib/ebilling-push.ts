// Envoi direct de la demande de paiement (message USSD) sur le téléphone de l'abonné, sans lui
// montrer la page E-Billing : le serveur fait à sa place ce que fait cette page.
// HACK: E-Billing n'offre cet envoi par API qu'avec des identifiants marchands, que le portail
// futursowax garde pour lui. On rejoue donc les trois étapes de la page de paiement hébergée :
//   1. ouvrir la facture (POST post_url) : la session et la liste des opérateurs ;
//   2. choisir l'opérateur (…&operator=<id>) : le formulaire « ussd_push » et son jeton ;
//   3. soumettre le numéro (POST /ussd-push).
// Cela dépend du HTML de cette page (relevé le 29/11/2026) : au moindre changement l'envoi échoue.
// L'appelant doit donc toujours garder le repli vers la page E-Billing (/paiement/<ref>/portail).
// La confirmation du paiement, elle, ne dépend pas de ce fichier : elle reste lue sur le portail.

export type Operator = "airtel" | "moov";

/** Identifiants des opérateurs chez E-Billing, utilisés si la page ne les nomme plus. */
const KNOWN_OPERATOR_IDS: Record<Operator, string> = { airtel: "100000002", moov: "100000008" };

export const OPERATOR_LABELS: Record<Operator, string> = { airtel: "Airtel Money", moov: "Moov Money" };

/**
 * Opérateur d'un numéro local à 9 chiffres : 07… Airtel Money, 06… Moov Money (règles de la page E-Billing).
 *
 * @example operatorFor("077000001") // "airtel"
 */
export function operatorFor(localPhone: string | null | undefined): Operator | null {
  const phone = localPhone || "";
  if (/^07\d{7}$/.test(phone)) return "airtel";
  if (/^06\d{7}$/.test(phone)) return "moov";
  return null;
}

export type PushResult =
  | { ok: true }
  /** refused : E-Billing a répondu non (message éventuel) ; unavailable : page changée ou injoignable. */
  | { ok: false; reason: "refused" | "unavailable"; message?: string };

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0 Safari/537.36";
const STEP_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

const decode = (value: string) => value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");

/** Opérateurs proposés par la page de facture : identifiant → nom affiché. */
export function parseOperators(html: string): { id: string; name: string }[] {
  const found: { id: string; name: string }[] = [];
  const pattern = /class="operator-item[^"]*"\s+data-id="(\d+)"[\s\S]{0,900}?class="operator-item-name">([^<]+)</g;
  for (let m = pattern.exec(html); m; m = pattern.exec(html)) found.push({ id: m[1], name: m[2].trim() });
  return found;
}

/** Formulaire d'envoi USSD de la page : jeton de session et opérateur sélectionné. Null s'il est absent. */
export function parsePushForm(html: string): { action: string; token: string; operatorId: string } | null {
  const form = html.match(/<form[^>]*name="ussd_push"[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/);
  if (!form) return null;
  const token = form[2].match(/name="_token"\s+value="([^"]+)"/);
  const operator = form[2].match(/name="operator_id"\s+value="(\d+)"/);
  if (!token || !operator) return null;
  return { action: decode(form[1]), token: token[1], operatorId: operator[1] };
}

/** Adresse de la facture et marchand, lus dans le script de la page de choix de l'opérateur. */
export function parseInvoiceVars(html: string): { url: string | null; merchantId: string | null } {
  const url = html.match(/(?:var|let|const)\s+url\s*=\s*"([^"]+)"/);
  const merchant = html.match(/(?:var|let|const)\s+merchant_id\s*=\s*"?(\d+)"?/);
  return { url: url ? decode(url[1]) : null, merchantId: merchant && merchant[1] !== "0" ? merchant[1] : null };
}

/** Session minimale : cookies conservés d'une étape à l'autre, redirections suivies sur le même site. */
class Session {
  private cookies = new Map<string, string>();
  constructor(private origin: string) {}

  private remember(res: Response): void {
    for (const line of res.headers.getSetCookie()) {
      const pair = line.split(";", 1)[0];
      const eq = pair.indexOf("=");
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }

  async request(url: string, init: { form?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<{ status: number; text: string; url: string }> {
    let current = url;
    let form = init.form;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      // SECURITY: les cookies de session et le numéro ne partent que vers le site de la facture.
      if (new URL(current).origin !== this.origin) throw new Error("redirection hors du site de paiement");
      const res = await fetch(current, {
        method: form ? "POST" : "GET",
        redirect: "manual",
        cache: "no-store",
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/json",
          ...(this.cookies.size ? { Cookie: Array.from(this.cookies, ([k, v]) => `${k}=${v}`).join("; ") } : {}),
          ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
          ...init.headers,
        },
        body: form ? new URLSearchParams(form) : undefined,
        signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
      });
      this.remember(res);
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        current = new URL(location, current).toString();
        form = undefined; // une redirection se suit en GET, comme le fait le navigateur
        continue;
      }
      return { status: res.status, text: await res.text(), url: current };
    }
    throw new Error("trop de redirections");
  }
}

/**
 * Déclenche le message USSD de paiement sur le téléphone de l'abonné pour une facture déjà créée.
 * Ne lève jamais d'erreur : un échec renvoie { ok: false } et l'appelant bascule sur la page E-Billing.
 *
 * @example const push = await pushUssd({ postUrl, billId, callbackUrl, phone: "077000001" })
 */
export async function pushUssd(p: { postUrl: string; billId: string; callbackUrl: string; phone: string }): Promise<PushResult> {
  const unavailable = (message: string): PushResult => ({ ok: false, reason: "unavailable", message });
  const operator = operatorFor(p.phone);
  if (!operator) return unavailable("numéro sans opérateur reconnu");
  if (!/^https:\/\//i.test(p.postUrl)) return unavailable("adresse de paiement inattendue");

  try {
    const origin = new URL(p.postUrl).origin;
    const session = new Session(origin);

    // 1. Ouverture de la facture, comme le formulaire de la page de redirection.
    const invoice = await session.request(p.postUrl, { form: { invoice_number: p.billId, eb_callbackurl: p.callbackUrl } });
    if (invoice.status !== 200) return unavailable(`facture : HTTP ${invoice.status}`);

    // 2. Choix de l'opérateur. Une facture rouverte peut déjà afficher le formulaire d'envoi.
    const operators = parseOperators(invoice.text);
    const wanted = operators.find((o) => (operator === "airtel" ? /airtel/i : /moov/i).test(o.name))?.id ?? KNOWN_OPERATOR_IDS[operator];
    let form = parsePushForm(invoice.text);
    let referer = invoice.url;
    if (!form || form.operatorId !== wanted) {
      const vars = parseInvoiceVars(invoice.text);
      const base = vars.url ?? invoice.url;
      const next = new URL(base);
      next.searchParams.set("operator", wanted);
      if (vars.merchantId) next.searchParams.set("merchant", vars.merchantId);
      const page = await session.request(next.toString(), { headers: { Referer: invoice.url } });
      if (page.status !== 200) return unavailable(`opérateur : HTTP ${page.status}`);
      form = parsePushForm(page.text);
      referer = page.url;
    }
    if (!form || form.operatorId !== wanted) return unavailable("formulaire d'envoi introuvable");

    // 3. Envoi du numéro : E-Billing pousse la demande de paiement sur le téléphone.
    const action = new URL(form.action, origin).toString();
    const push = await session.request(action, {
      form: { _token: form.token, operator_id: form.operatorId, phone: p.phone },
      headers: { "X-CSRF-TOKEN": form.token, "X-Requested-With": "XMLHttpRequest", Accept: "application/json", Referer: referer, Origin: origin },
    });
    let body: { success?: unknown; message?: unknown };
    try {
      body = JSON.parse(push.text);
    } catch {
      return unavailable(`envoi : réponse illisible (HTTP ${push.status})`);
    }
    if (body.success === true) return { ok: true };
    return { ok: false, reason: "refused", message: typeof body.message === "string" ? body.message.slice(0, 200) : undefined };
  } catch (error) {
    return unavailable(error instanceof Error ? error.message : "erreur");
  }
}
