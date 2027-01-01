import { isSignupStep } from "@/lib/signup-steps";

// Compteur d'étapes de l'inscription (voir lib/signup-steps). Route PUBLIQUE, sans corps lu, sans
// base ni journal applicatif : seul l'appel compte, dans les journaux HTTP de l'hébergeur.

export const dynamic = "force-dynamic";

export async function POST(_request: Request, props: { params: Promise<{ etape: string }> }) {
  const { etape } = await props.params;
  return new Response(null, { status: isSignupStep(etape) ? 204 : 404, headers: { "Cache-Control": "no-store" } });
}
