import { isValidToken } from "@/lib/client-access";

// Manifeste de l'application installable (PWA) de l'abonné.
// WHY: il est propre à chaque lien pour que l'application installée rouvre directement l'espace
// de l'abonné, y compris sur iPhone où l'application ne partage pas la mémoire du navigateur.
// L'ouverture passe par /espace, qui préfère le dernier lien utilisé (le lien peut être renouvelé).

export const dynamic = "force-dynamic";

export async function GET(_request: Request, props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  if (!isValidToken(token)) return new Response("Not found", { status: 404 });
  const manifest = {
    name: "Mi Casa Gabon",
    short_name: "Mi Casa",
    description: "Vos annonces immobilières, dès leur parution.",
    lang: "fr",
    start_url: `/espace?t=${token}`,
    scope: "/",
    display: "standalone",
    background_color: "#FAF8F5",
    theme_color: "#4A6741",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}
