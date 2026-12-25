"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowLeft, Check, ExternalLink, Eye, Flag, Heart, Home, Loader2, MapPin, MessageCircle, Phone, Play, X } from "lucide-react";
import { cardDescription, cardMeta, cardPhotoLabel, cardPlace, cardPrice, cardTitle, missingInfo, primaryAction, publishedLabel } from "@/lib/client-card";
import { ageLabel, matchReasons } from "@/lib/client-queue";
import { CONTACT_HINTS, type ContactKind } from "@/lib/contact-gate";
import { formatPrice, getTypeBienLabel } from "@/lib/utils";

// Écrans d'une annonce dans l'espace abonné : choisir (« Regarder » ou « Passer »), voir le
// contact, ligne de liste. Le contact n'arrive du serveur qu'après « Regarder » (lib/contact-gate).

export type ClientStatus = "new" | "kept" | "removed";

export interface ClientAnnonce {
  id: string;
  status: ClientStatus;
  /** Informations manquantes, en clair (ex. « Prix non indiqué »). */
  doubts?: string[];
  /** Avis donné par l'abonné (pertinente, ou la raison du refus). */
  feedback?: string | null;
  /** Mention affichée quand l'annonce a été retirée pour tous les abonnés. */
  withdrawn?: string | null;
  sentAt: string | null;
  typeOffre: string | null;
  typeBien: string | null;
  prix: number | null;
  devise: string | null;
  quartier: string | null;
  ville: string | null;
  chambres: number | null;
  meuble: boolean | null;
  resume: string | null;
  image: string | null;
  images?: string[];
  /** Moyen de contact existant, connu avant même que le contact soit envoyé. */
  contactKind: ContactKind;
  /** Contact et annonce d'origine : vides tant que l'annonce n'est pas gardée. */
  postUrl: string | null;
  telephone: string | null;
  whatsapp: string | null;
  source: "facebook" | "tiktok";
  publishedAt: string | null;
  geo: { lat: number; lon: number; lieu: string } | null;
}

export interface MatchContext {
  prixMax: number | null | undefined;
  zones: { lat: number; lon: number; radiusKm: number }[];
}

/** Raisons proposées après « Passer » (les deux dernières écartent aussi pour les autres). */
export const REFUSAL_REASONS = [
  { id: "prix", label: "Prix" },
  { id: "quartier", label: "Quartier" },
  { id: "type", label: "Type de bien" },
  { id: "equipement", label: "Équipements" },
  { id: "indisponible", label: "Déjà loué ou vendu" },
  { id: "arnaque", label: "Arnaque" },
];

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60";
const BUTTON = `${FOCUS} inline-flex items-center justify-center gap-2 rounded-full text-center font-bold transition-[background-color,transform] duration-200 active:scale-[.98] motion-reduce:transition-none`;
const OLIVE = "bg-[#4A6741] text-[#FAF8F5] hover:bg-[#3A5533]";
const PLAIN = "border border-[#CFC8BF] bg-[#FAF8F5] text-[#2D2420] hover:bg-[#E5ECDF]";

const photosOf = (a: ClientAnnonce) => (a.images?.length ? a.images : a.image ? [a.image] : []);

/**
 * Premier message WhatsApp, pré-rempli : l'abonné n'a plus qu'à appuyer sur « Envoyer ».
 * @example contactMessage(annonce) // « Bonjour, je vous contacte pour votre annonce « Appartement à Louis, 250 000 FCFA »… »
 */
function contactMessage(a: ClientAnnonce): string {
  const titre = [
    [a.typeBien ? getTypeBienLabel(a.typeBien) : "Logement", a.quartier || a.ville].filter(Boolean).join(" à "),
    a.prix ? formatPrice(a.prix, a.devise || "FCFA") : null,
  ].filter(Boolean).join(", ");
  return `Bonjour, je vous contacte pour votre annonce « ${titre} » vue sur Mi Casa Gabon. Est-elle toujours disponible ? ${a.prix ? "" : "Quel est le prix ? "}Quand puis-je visiter ?`;
}

/** « 24177123456 » → « +241 77 12 34 56 ». Autre format : laissé tel quel, avec « + ». */
function showPhone(digits: string): string {
  const local = /^241(\d{8})$/.exec(digits)?.[1];
  return local ? `+241 ${local.match(/\d{2}/g)?.join(" ")}` : digits.startsWith("0") ? digits : `+${digits}`;
}

/**
 * Photos d'une annonce, en entier sur un fond flou : beaucoup sont des affiches ou des captures
 * verticales. Plusieurs photos : galerie à faire glisser, avec un compteur. Une photo qui ne
 * charge plus (lien expiré) est retirée.
 */
function PhotoGallery({ photos, label, className, children }: { photos: string[]; label: string; className: string; children?: ReactNode }) {
  const [broken, setBroken] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const shown = photos.filter((p) => !broken.includes(p));
  const drop = (src: string) => setBroken((list) => (list.includes(src) ? list : [...list, src]));

  return (
    <div className={`relative overflow-hidden bg-[#E1DCD5] ${className}`}>
      {shown.length ? (
        <div
          className="flex h-full overflow-x-auto snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="group"
          aria-label={shown.length > 1 ? `${shown.length} photos de l'annonce, faites glisser pour les voir` : "Photo de l'annonce"}
          tabIndex={shown.length > 1 ? 0 : -1}
          onScroll={(e) => setIndex(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}
        >
          {shown.map((src, i) => (
            <div key={src} className="relative h-full w-full shrink-0 snap-center overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-60 blur-xl" loading={i ? "lazy" : "eager"} />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={`Photo ${i + 1} sur ${shown.length} : ${label}`} className="relative h-full w-full object-contain" loading={i ? "lazy" : "eager"} onError={() => drop(src)} />
            </div>
          ))}
        </div>
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-[#6B615B]">
          <Home className="h-10 w-10" aria-hidden="true" />
          <p className="text-sm font-semibold">Annonce sans photo</p>
        </div>
      )}
      {children}
      {shown.length > 1 && (
        <span className="absolute bottom-3 right-3 rounded-full bg-[#2D2420] px-3 py-1.5 text-xs font-bold text-[#FAF8F5]">
          {Math.min(index, shown.length - 1) + 1} / {shown.length} photos
        </span>
      )}
    </div>
  );
}

/** Raisons de la sélection, puis ce qu'il reste à vérifier. */
function Chips({ annonce: a, context }: { annonce: ClientAnnonce; context: MatchContext }) {
  const good = matchReasons(a, context.prixMax, context.zones);
  const missing = missingInfo(a);
  if (!good.length && !missing) return null;
  return (
    <ul className="flex flex-wrap gap-2 text-[13px] font-bold">
      {good.map((t) => <li key={t} className="rounded-full bg-[#E5ECDF] px-3 py-1.5 text-[#3A5533]">{t}</li>)}
      {missing && <li className="rounded-full bg-[#F6EBDA] px-3 py-1.5 text-[#8A5300]">{missing}</li>}
    </ul>
  );
}

function Price({ annonce, className }: { annonce: ClientAnnonce; className: string }) {
  const price = cardPrice(annonce);
  return <p className={`font-extrabold tracking-[-0.03em] ${className}`}>{price ?? "Prix à confirmer"}</p>;
}

/** Titre de l'annonce : reçoit le focus à chaque nouvelle annonce, pour les lecteurs d'écran. */
function Title({ annonce, className }: { annonce: ClientAnnonce; className: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), [annonce.id]);
  return <h1 ref={ref} tabIndex={-1} className={`outline-none ${className}`}>{cardTitle(annonce)}</h1>;
}

/** « Passer » et « Regarder », toujours dans cet ordre et sous le pouce. */
function Choice({ onPass, onLook, busy, small }: { onPass: () => void; onLook: () => void; busy: boolean; small?: boolean }) {
  const size = small ? "min-h-[48px] text-[15px]" : "min-h-[60px] text-[17px]";
  return (
    <div className="grid grid-cols-[2fr_3fr] gap-2.5">
      <button type="button" className={`${BUTTON} ${PLAIN} ${size}`} onClick={onPass} disabled={busy}>
        <X className="h-5 w-5" aria-hidden="true" /> Passer
      </button>
      <button type="button" className={`${BUTTON} ${OLIVE} ${size}`} onClick={onLook} disabled={busy}>
        {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />} Regarder
      </button>
    </div>
  );
}

/** Après « Passer » : annuler, ou dire pourquoi en un geste (la sélection en tient compte). */
export function PassedBar({ reason, onReason, onUndo }: { reason: string | null; onReason: (id: string) => void; onUndo: () => void }) {
  return (
    <div role="status" className="rounded-[20px] bg-[#2D2420] py-1.5 pl-4 pr-2 text-[#FAF8F5]">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold">{reason ? "Merci, on en tient compte." : "Annonce passée. Pourquoi ?"}</p>
        <button type="button" className="min-h-[44px] rounded-full px-3 text-sm font-bold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5ECDF]" onClick={onUndo}>Annuler</button>
      </div>
      {!reason && (
        <div className="-mr-2 flex gap-1.5 overflow-x-auto pb-1.5 pr-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Pourquoi cette annonce ne convient pas">
          {REFUSAL_REASONS.map((r) => (
            <button key={r.id} type="button" className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-[#8A7F78] px-3.5 text-sm font-semibold hover:bg-[#FAF8F5]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5ECDF]" onClick={() => onReason(r.id)}>
              {r.id === "arnaque" && <Flag className="h-4 w-4" aria-hidden="true" />} {r.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const SCREEN = "mx-auto flex h-[100dvh] w-full max-w-[480px] flex-col text-[#2D2420]";

/** Écran de choix : une seule annonce, sans contact, « Passer » ou « Regarder ». */
export function DecideScreen({ annonce: a, context, now, top, passed, busy, error, onPass, onLook }: {
  annonce: ClientAnnonce;
  context: MatchContext;
  now: number;
  /** Progression et lien vers la liste. */
  top: ReactNode;
  /** Bandeau de l'annonce précédente, tout juste passée. */
  passed?: ReactNode;
  busy: boolean;
  error: string | null;
  onPass: () => void;
  onLook: () => void;
}) {
  const age = ageLabel(a.publishedAt || a.sentAt, now);
  return (
    <main className={`${SCREEN} gap-3 px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-3`}>
      {top}
      {passed}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        <PhotoGallery key={a.id} photos={photosOf(a)} label={cardPhotoLabel(a)} className="min-h-[170px] flex-1 rounded-[24px]">
          {age && <span className="absolute left-3 top-3 rounded-full bg-[#FAF8F5] px-3 py-1.5 text-xs font-bold">{age}</span>}
        </PhotoGallery>
        <div className="shrink-0 space-y-1">
          <Price annonce={a} className="text-[clamp(28px,9vw,36px)] leading-tight" />
          <Title annonce={a} className="text-xl font-bold leading-snug" />
          <p className="flex items-center gap-1.5 text-base text-[#6B615B]"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" /> {cardPlace({ ...a, chambres: null })}</p>
        </div>
        <div className="shrink-0"><Chips annonce={a} context={context} /></div>
      </div>
      {a.withdrawn && <p className="text-sm font-bold text-[#9A3B26]">{a.withdrawn}</p>}
      {error && <p role="alert" className="rounded-2xl bg-[#F7E9E4] px-4 py-2.5 text-sm font-semibold text-[#9A3B26]">{error}</p>}
      <Choice onPass={onPass} onLook={onLook} busy={busy} />
      <p className="text-center text-[13px] text-[#6B615B]">{CONTACT_HINTS[a.contactKind]}</p>
    </main>
  );
}

/** Annonce regardée : détail complet et contact. */
export function DetailScreen({ annonce: a, context, contacted, askFollowup, notice, nextLabel, onBack, onNext, onContact, onFollowup, onDrop }: {
  annonce: ClientAnnonce;
  context: MatchContext;
  contacted: boolean;
  /** Demander « Où en êtes-vous ? » après un contact. */
  askFollowup: boolean;
  notice: string | null;
  nextLabel: string;
  onBack: () => void;
  onNext: () => void;
  onContact: () => void;
  onFollowup: (answer: "visit" | "silent" | "gone") => void;
  /** « Ne plus garder ». */
  onDrop: () => void;
}) {
  const action = primaryAction(a, contacted);
  const description = cardDescription(a);
  const published = publishedLabel(a.publishedAt);
  const SourceIcon = a.source === "tiktok" ? Play : ExternalLink;
  const sourceLabel = a.source === "tiktok" ? "Voir vidéo" : "Annonce";
  const phone = a.whatsapp || a.telephone;
  const primary = `${BUTTON} ${OLIVE} min-h-[56px] w-full px-5 text-base`;
  const second = `${BUTTON} ${PLAIN} min-h-[48px] flex-1 px-3 text-[15px]`;
  return (
    <main className={SCREEN}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <PhotoGallery key={a.id} photos={photosOf(a)} label={cardPhotoLabel(a)} className="h-[38dvh] min-h-[220px]">
          <button type="button" aria-label="Retour" className={`${BUTTON} absolute left-4 top-4 h-12 w-12 bg-[#FAF8F5] text-[#2D2420] shadow-sm`} onClick={onBack}>
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <span className="absolute right-4 top-5 inline-flex items-center gap-1.5 rounded-full bg-[#E5ECDF] px-3.5 py-2 text-[13px] font-bold text-[#3A5533]">
            <Heart className="h-3.5 w-3.5 fill-current" aria-hidden="true" /> Gardée pour vous
          </span>
        </PhotoGallery>
        <div className="space-y-4 px-4 py-5">
          {a.withdrawn && (
            <p className="flex items-start gap-2 rounded-2xl bg-[#F7E9E4] px-4 py-3 text-sm font-bold text-[#9A3B26]"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {a.withdrawn}</p>
          )}
          <div className="space-y-1">
            <Price annonce={a} className="text-[32px] leading-tight" />
            <Title annonce={a} className="text-xl font-bold leading-snug" />
            <p className="flex items-center gap-1.5 text-base text-[#6B615B]"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" /> {cardPlace({ ...a, chambres: null })}</p>
          </div>
          <Chips annonce={a} context={context} />
          {notice && <p role="status" className="rounded-2xl bg-[#E5ECDF] px-4 py-3 text-sm font-semibold text-[#3A5533]">{notice}</p>}

          {askFollowup && (
            <section className="space-y-3 rounded-[24px] bg-[#E5ECDF] p-4" aria-label="Suivi du contact">
              <p className="font-bold">Vous avez contacté l&apos;annonceur. Où en êtes-vous ?</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={`${BUTTON} ${OLIVE} min-h-[48px] px-2 text-sm`} onClick={() => onFollowup("visit")}><Check className="h-4 w-4" aria-hidden="true" /> Visite prévue</button>
                <button type="button" className={`${BUTTON} ${PLAIN} min-h-[48px] px-2 text-sm`} onClick={() => onFollowup("silent")}>Pas de réponse</button>
              </div>
              <button type="button" className={`${BUTTON} ${PLAIN} min-h-[48px] w-full px-2 text-sm`} onClick={() => onFollowup("gone")}>Déjà loué ou vendu</button>
            </section>
          )}

          <section className="space-y-3 rounded-[24px] border border-[#E1DCD5] bg-[#FAF8F5] p-4" aria-label="Contacter l'annonceur">
            {phone ? (
              <p className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="text-sm text-[#6B615B]">Contact de l&apos;annonceur</span><span className="text-lg font-extrabold tabular-nums">{showPhone(phone)}</span></p>
            ) : (
              <p className="text-[15px] leading-relaxed">{a.postUrl ? "Pas de numéro dans cette annonce. Ouvrez-la pour écrire à l'annonceur ou laisser un commentaire." : "Cette annonce n'indique aucun moyen de contact."}</p>
            )}
            {action.kind === "whatsapp" && a.whatsapp ? (
              <a href={`https://wa.me/${a.whatsapp}?text=${encodeURIComponent(contactMessage(a))}`} target="_blank" rel="noopener noreferrer" className={primary} onClick={onContact}>
                <MessageCircle className="h-5 w-5 shrink-0" aria-hidden="true" /> {action.label}
              </a>
            ) : action.kind === "call" && a.telephone ? (
              <a href={`tel:+${a.telephone}`} className={primary} onClick={onContact}><Phone className="h-5 w-5 shrink-0" aria-hidden="true" /> {action.label}</a>
            ) : a.postUrl ? (
              <a href={a.postUrl} target="_blank" rel="noopener noreferrer" className={primary} onClick={onContact}><SourceIcon className="h-5 w-5 shrink-0" aria-hidden="true" /> Contacter via l&apos;annonce</a>
            ) : null}
            {phone && (a.postUrl || (action.kind === "whatsapp" && a.telephone)) && (
              <div className="flex gap-2">
                {action.kind === "whatsapp" && a.telephone && <a href={`tel:+${a.telephone}`} className={second} onClick={onContact}><Phone className="h-4 w-4" aria-hidden="true" /> Appeler</a>}
                {a.postUrl && <a href={a.postUrl} target="_blank" rel="noopener noreferrer" className={second}><SourceIcon className="h-4 w-4 shrink-0" aria-hidden="true" /> {sourceLabel}</a>}
              </div>
            )}
            <p className="text-center text-[13px] text-[#6B615B]">Ne payez rien avant d&apos;avoir visité.</p>
          </section>

          {description && <p className="whitespace-pre-line text-base leading-relaxed">{description}</p>}
          <p className="text-sm text-[#6B615B]">{[...cardMeta(a), published].filter(Boolean).join(" · ")}</p>
          <button type="button" className={`${FOCUS} min-h-[44px] rounded-full text-sm font-bold text-[#9A3B26] underline underline-offset-4`} onClick={onDrop}>Ne plus garder cette annonce</button>
        </div>
      </div>
      <div className="border-t border-[#E1DCD5] px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
        <button type="button" className={`${BUTTON} min-h-[52px] w-full bg-[#2D2420] text-base text-[#FAF8F5] hover:bg-[#443832]`} onClick={onNext}>{nextLabel}</button>
      </div>
    </main>
  );
}

/** Ligne de liste : à trier (« Passer » / « Regarder »), ou déjà triée (ouvre l'annonce). */
export function AnnonceRow({ annonce: a, now, isNew, busy, onPass, onLook, onOpen, onDelete }: {
  annonce: ClientAnnonce;
  now: number;
  isNew: boolean;
  busy: boolean;
  onPass: () => void;
  onLook: () => void;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const photo = photosOf(a)[0];
  const missing = missingInfo(a);
  const reason = a.status === "removed" ? REFUSAL_REASONS.find((r) => r.id === a.feedback)?.label : null;
  return (
    <article id={`annonce-${a.id}`} className="scroll-mt-4 space-y-3 rounded-[24px] border border-[#E1DCD5] bg-[#FAF8F5] p-3 text-[#2D2420]">
      <div className="flex gap-3">
        <div className="flex h-[108px] w-[108px] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#E1DCD5] text-[#6B615B]">
          {photo && !broken ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo} alt={cardPhotoLabel(a)} className="h-full w-full object-cover" loading="lazy" onError={() => setBroken(true)} />
          ) : <Home className="h-8 w-8" aria-hidden="true" />}
        </div>
        <div className="min-w-0 space-y-0.5">
          <Price annonce={a} className="text-xl leading-tight" />
          <h2 className="font-bold leading-snug">{cardTitle(a)}</h2>
          <p className="text-sm text-[#6B615B]">{cardPlace({ ...a, chambres: null })}</p>
          <p className="text-sm text-[#6B615B]">{isNew && <b className="text-[#8A5300]">Nouvelle · </b>}{ageLabel(a.publishedAt || a.sentAt, now)}</p>
          {missing && <p className="!mt-1.5 inline-block rounded-2xl bg-[#F6EBDA] px-2.5 py-1 text-[13px] font-bold leading-snug text-[#8A5300]">{missing}</p>}
          {reason && <p className="text-sm text-[#6B615B]">Votre avis : {reason.toLowerCase()}</p>}
        </div>
      </div>
      {a.withdrawn && <p className="text-sm font-bold text-[#9A3B26]">{a.withdrawn}</p>}
      {a.status === "new" ? (
        <Choice small onPass={onPass} onLook={onLook} busy={busy} />
      ) : a.status === "kept" ? (
        <button type="button" className={`${BUTTON} ${OLIVE} min-h-[48px] w-full text-[15px]`} onClick={onOpen}>Voir l&apos;annonce et le contact</button>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" className={`${BUTTON} ${PLAIN} min-h-[48px] text-[15px] text-[#9A3B26]`} onClick={onDelete} disabled={busy}>Supprimer</button>
          <button type="button" className={`${BUTTON} ${OLIVE} min-h-[48px] text-[15px]`} onClick={onLook} disabled={busy}><Eye className="h-5 w-5" aria-hidden="true" /> Regarder</button>
        </div>
      )}
    </article>
  );
}
