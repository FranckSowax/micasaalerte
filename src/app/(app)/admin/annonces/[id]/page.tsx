import { createClient, createServiceClient } from "@/lib/supabase/server";
import { ISSUE_LABELS, type IssueCode } from "@/lib/ad-quality";
import { isVerifiable } from "@/lib/annonce-verify";
import { VerifyButton, type LastCheck } from "./verify-button";
import { redirect, notFound } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  formatPrice,
  formatDate,
  getTypeBienLabel,
  getTypeOffreLabel,
  getStatusColor,
} from "@/lib/utils";
import {
  ArrowLeft,
  MapPin,
  Phone,
  MessageSquare,
  Mail,
  ExternalLink,
  Home,
  Bed,
  Bath,
  Maximize,
} from "lucide-react";
import Link from "next/link";
import { AnnonceActions } from "./actions";
import { CompleteText } from "./complete-text";
import { looksTruncated } from "@/lib/complete-annonce";
import { ImageGallery } from "@/components/image-gallery";
import type { Annonce } from "@/types/database";

export default async function AnnonceDetailPage(
  props: {
    params: Promise<{ id: string }>;
  }
) {
  const params = await props.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data } = await supabase
    .from("annonces")
    .select("*")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();

  if (!data) notFound();
  const annonce = data as unknown as Annonce;

  // Dernier contrôle RapidAPI (table serveur, lue avec la clé service : l'annonce appartient à l'agent).
  let lastCheck: LastCheck | null = null;
  if (isVerifiable(annonce.fb_post_id)) {
    const { data: check } = await createServiceClient()
      .from("fb_group_posts_checks")
      .select("status, score, issues, checked_at")
      .eq("post_id", annonce.fb_post_id)
      .maybeSingle();
    if (check) {
      const issues = (Array.isArray(check.issues) ? check.issues : []) as IssueCode[];
      lastCheck = {
        status: check.status as string,
        score: Number(check.score) || 0,
        labels: issues.map((code) => ISSUE_LABELS[code] ?? code),
        checkedAt: check.checked_at as string,
      };
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center gap-4">
        <Link href="/admin/annonces">
          <Button variant="ghost" size="icon">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div className="flex-1">
          <h1 className="text-2xl font-bold">
            {annonce.type_offre && <span className="capitalize">{getTypeOffreLabel(annonce.type_offre)}</span>}
            {annonce.type_bien && <span> - {getTypeBienLabel(annonce.type_bien)}</span>}
          </h1>
          <p className="text-muted-foreground">
            {annonce.quartier && `${annonce.quartier}, `}{annonce.ville}
          </p>
        </div>
        <Badge className={getStatusColor(annonce.status)}>{annonce.status}</Badge>
      </div>

      {/* Images gallery */}
      <ImageGallery images={annonce.raw_images || []} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main info */}
        <div className="lg:col-span-2 space-y-6">
          {/* Prix et caractéristiques */}
          <Card>
            <CardContent className="p-6">
              {annonce.prix && (
                <p className="text-3xl font-bold text-primary mb-4">
                  {formatPrice(annonce.prix, annonce.devise)}
                </p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {annonce.nb_pieces && (
                  <div className="flex items-center gap-2">
                    <Home className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm">{annonce.nb_pieces} pièce(s)</span>
                  </div>
                )}
                {annonce.nb_chambres && (
                  <div className="flex items-center gap-2">
                    <Bed className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm">{annonce.nb_chambres} chambre(s)</span>
                  </div>
                )}
                {annonce.nb_salles_bain && (
                  <div className="flex items-center gap-2">
                    <Bath className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm">{annonce.nb_salles_bain} SdB</span>
                  </div>
                )}
                {annonce.superficie && (
                  <div className="flex items-center gap-2">
                    <Maximize className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm">{annonce.superficie} m²</span>
                  </div>
                )}
              </div>
              {annonce.meuble !== null && (
                <p className="mt-3 text-sm">
                  {annonce.meuble ? "Meublé" : "Non meublé"}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Résumé IA */}
          {annonce.ai_summary && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Résumé IA</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-foreground/90">{annonce.ai_summary}</p>
                {annonce.ai_confidence && (
                  <p className="text-sm text-muted-foreground mt-2">
                    Confiance : {Math.round(annonce.ai_confidence * 100)}%
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {/* Tags */}
          {annonce.ai_tags?.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {annonce.ai_tags.map((tag) => (
                <Badge key={tag} variant="outline">{tag}</Badge>
              ))}
            </div>
          )}

          {/* Texte brut */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Texte original</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-foreground/80 whitespace-pre-wrap">{annonce.raw_text}</p>
              <div className="mt-4">
                <CompleteText annonceId={annonce.id} truncated={looksTruncated(annonce.raw_text)} postUrl={annonce.fb_post_url} />
              </div>
              {isVerifiable(annonce.fb_post_id) && (
                <div className="mt-4 border-t border-border pt-4">
                  <VerifyButton annonceId={annonce.id} lastCheck={lastCheck} />
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Contact */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Contact</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {annonce.telephone && (
                <div className="flex items-center gap-2">
                  <Phone className="h-4 w-4 text-muted-foreground" />
                  <a href={`tel:${annonce.telephone}`} className="text-sm hover:text-primary">
                    {annonce.telephone}
                  </a>
                </div>
              )}
              {annonce.whatsapp && (
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-muted-foreground" />
                  <a
                    href={`https://wa.me/${annonce.whatsapp.replace(/\D/g, "")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm hover:text-primary"
                  >
                    {annonce.whatsapp}
                  </a>
                </div>
              )}
              {annonce.email && (
                <div className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-muted-foreground" />
                  <a href={`mailto:${annonce.email}`} className="text-sm hover:text-primary">
                    {annonce.email}
                  </a>
                </div>
              )}
              {annonce.fb_author_name && (
                <p className="text-sm text-muted-foreground">
                  Publié par : {annonce.fb_author_name}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Localisation */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Localisation</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="flex items-start gap-2">
                <MapPin className="h-4 w-4 text-muted-foreground mt-0.5" />
                <div>
                  {annonce.quartier && <p className="text-sm">{annonce.quartier}</p>}
                  <p className="text-sm">{annonce.ville}</p>
                  {annonce.adresse_complete && (
                    <p className="text-xs text-muted-foreground">{annonce.adresse_complete}</p>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Actions */}
          <AnnonceActions annonce={annonce} />

          {/* Liens */}
          {annonce.fb_post_url && (
            <a
              href={annonce.fb_post_url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button variant="outline" className="w-full">
                <ExternalLink className="h-4 w-4 mr-2" />
                {annonce.fb_post_id?.startsWith("tiktok_") ? "Voir sur TikTok" : "Voir sur Facebook"}
              </Button>
            </a>
          )}

          <p className="text-xs text-muted-foreground text-center">
            Ajoutée le {formatDate(annonce.created_at)}
          </p>
        </div>
      </div>
    </div>
  );
}
