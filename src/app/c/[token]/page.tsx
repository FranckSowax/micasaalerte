"use client";

import { useCallback, useEffect, useMemo, useRef, useState, use } from "react";
import { BrandLogo } from "@/components/brand-logo";
import { ClientOnboarding, onboardingSeen } from "@/components/client-onboarding";
import { PushPrompt } from "@/components/push-prompt";
import { Nunito_Sans } from "next/font/google";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BellOff, Check, Copy, Heart, Home, HelpCircle, Loader2, LogOut, MapPin, Sparkles, SlidersHorizontal, User, Wallet, X } from "lucide-react";
import { criteriaError, CriteriaFields, criteriaPayload, EMPTY_CRITERIA, exigencesAreStrict, MAX_RADIUS_KM, MIN_RADIUS_KM, parseExigences, type CriteriaValue } from "@/components/criteria-form";
import { Map, type MapMarker } from "@/components/map";
import { ZONE_COLOR } from "@/lib/map-format";
import { DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM } from "@/lib/geo";
import { formatDate, formatPrice, getTypeBienLabel } from "@/lib/utils";
import { activeFilterCount, availableTypes, filterListings, LISTING_SORT_LABELS, LISTING_SORTS, NO_FILTERS, sortListings, type ListingFilters, type ListingSort } from "@/lib/client-listing-filter";
import { cardTitle } from "@/lib/client-card";
import { arrivalQueue } from "@/lib/client-queue";
import { AnnonceRow, DecideScreen, DetailScreen, PassedBar, type ClientAnnonce, type ClientStatus } from "@/components/client-annonce";

// Même police et même thème clair que l'inscription : l'abonné ne change pas d'univers.
const font = Nunito_Sans({ subsets: ["latin"], display: "swap", adjustFontFallback: false });

/**
 * Temps restant avant la fin de l'essai gratuit ou de l'abonnement, mis à jour chaque seconde.
 * À zéro, `onEnd` recharge l'espace pour afficher « Accès terminé ».
 *
 * @example remainingParts(90_061_000) // { days: 1, hours: 1, minutes: 1, seconds: 1 }
 */
function remainingParts(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return { days: Math.floor(total / 86400), hours: Math.floor((total % 86400) / 3600), minutes: Math.floor((total % 3600) / 60), seconds: total % 60 };
}

function Countdown({ endsAt, label, onEnd }: { endsAt: string; label: string; onEnd: () => void }) {
  const end = Date.parse(endsAt);
  // Null au premier rendu : le serveur et le navigateur n'ont pas la même heure à la seconde près.
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const left = now === null ? null : end - now;
  useEffect(() => {
    if (left !== null && left <= 0) onEnd();
    // onEnd change d'identité à chaque rendu : seul le passage à zéro doit le déclencher.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left !== null && left <= 0]);

  if (left === null || Number.isNaN(end) || left <= 0) return null;
  const { days, hours, minutes, seconds } = remainingParts(left);
  const pad = (n: number) => String(n).padStart(2, "0");
  const cells = days > 0
    ? [{ v: String(days), u: days > 1 ? "jours" : "jour" }, { v: pad(hours), u: "h" }, { v: pad(minutes), u: "min" }]
    : [{ v: pad(hours), u: "h" }, { v: pad(minutes), u: "min" }, { v: pad(seconds), u: "s" }];
  const urgent = left < 3 * 3600 * 1000;
  const spoken = days > 0 ? `${days} jour${days > 1 ? "s" : ""} ${hours} heures` : `${hours} heures ${minutes} minutes`;

  return (
    <div className={`rounded-xl border-2 px-4 py-3 ${urgent ? "border-destructive bg-destructive/10" : "border-primary bg-primary/10"}`} role="timer" aria-label={`${label} : ${spoken}`}>
      <p className="text-sm font-semibold">{label}</p>
      <p className="mt-1 flex items-baseline gap-3" aria-hidden="true">
        {cells.map((cell) => (
          <span key={cell.u} className="flex items-baseline gap-1">
            <span className={`text-3xl font-extrabold tabular-nums ${urgent ? "text-destructive" : "text-primary"}`}>{cell.v}</span>
            <span className="text-sm font-semibold text-muted-foreground">{cell.u}</span>
          </span>
        ))}
      </p>
    </div>
  );
}

/** Dernière action annulable depuis la bulle : un écart, ou une suppression (l'annonce est gardée pour la remettre). */
type Undo = { kind: "removed"; id: string; reason: string | null } | { kind: "deleted"; annonce: ClientAnnonce; index: number };

/** Remet un élément à sa place d'origine dans une liste. */
function insertAt<T>(list: T[], item: T, index: number): T[] {
  const i = index < 0 ? list.length : Math.min(index, list.length);
  return [...list.slice(0, i), item, ...list.slice(i)];
}

/** Onglets : « check » regroupe les annonces à trier auxquelles il manque une information. */
type Tab = ClientStatus | "check";

interface Subscription {
  status: "trial" | "active" | "expired";
  endsAt: string | null;
  /** Accès illimité (démonstration, équipe) : ni compteur ni bouton d'abonnement. */
  unlimited?: boolean;
  price: number;
  days: number;
  plans?: { id: string; label: string; price: number; days: number; note?: string }[];
  /** Inscrit qui n'a encore jamais payé : accès à activer (pas d'essai gratuit). */
  neverActive?: boolean;
  payment?: { reference: string; operator: string; ussd: string; code: string; name: string; contact: string } | null;
  pendingPayment: boolean;
  /** Paiement Mobile Money en ligne disponible (Airtel Money, Moov Money). */
  onlinePayment?: boolean;
}

interface Criteria {
  typeOffre: string[];
  typeBien: string[];
  prixMin: number | null;
  prixMax: number | null;
  chambresMin: number | null;
  quartiers?: string[];
  exigences: string;
  geoLat: number | null;
  geoLon: number | null;
  radiusKm: number | null;
}

/** Critères enregistrés → valeurs du formulaire de modification. */
function toCriteriaValue(c: Criteria | undefined): CriteriaValue {
  if (!c) return EMPTY_CRITERIA;
  const hasZone = typeof c.geoLat === "number" && typeof c.geoLon === "number";
  return {
    type_offre: c.typeOffre || [],
    type_bien: c.typeBien || [],
    prix_min: c.prixMin ? String(c.prixMin) : "",
    prix_max: c.prixMax ? String(c.prixMax) : "",
    nb_chambres_min: c.chambresMin ? String(c.chambresMin) : "",
    exigences: parseExigences(c.exigences),
    exigencesStrict: exigencesAreStrict(c.exigences),
    // Avec un point sur la carte, les quartiers enregistrés en sont déduits : on ne les réaffiche pas.
    quartiers: hasZone ? [] : c.quartiers || [],
    zone: hasZone ? { lat: c.geoLat as number, lon: c.geoLon as number, label: "Votre secteur" } : null,
    radius: Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, Math.round(c.radiusKm || EMPTY_CRITERIA.radius))),
  };
}

interface ClientSpace {
  clientName: string | null;
  /** Faux quand les envois sont arrêtés (par l'abonné ou par l'agent). */
  sending?: boolean;
  subscription?: Subscription;
  criteria?: Criteria;
  zones: { lat: number; lon: number; radiusKm: number; label: string }[];
  annonces: ClientAnnonce[];
}

/** Clé de la mémoire locale où l'appareil garde la date de la dernière visite. */
const LAST_VISIT_KEY = "mca-derniere-visite";

/** Clé de la mémoire locale : annonces dont l'abonné a contacté l'annonceur (id → date). */
const CONTACTS_KEY = "mca-contacts";
/** Clé de la mémoire locale : annonces dont la relance « Où en êtes-vous ? » est close (id → date). */
const FOLLOWUPS_DONE_KEY = "mca-relances-closes";

/** Lit un objet JSON de la mémoire locale ; vide si indisponible ou illisible. */
function readStore(key: string): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(key: string, value: Record<string, number>) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Navigation privée : l'information ne vit que le temps de la visite.
  }
}

/** Onglet d'une annonce : une annonce non triée avec un doute va dans « À vérifier ». */
const tabOf = (a: ClientAnnonce): Tab => (a.status === "new" && a.doubts?.length ? "check" : a.status);

const TABS: { key: Tab; label: string }[] = [
  { key: "new", label: "Pour vous" },
  { key: "check", label: "À vérifier" },
  { key: "kept", label: "Mes annonces · gardées" },
  { key: "removed", label: "Mes annonces · passées" },
];

/** Rubriques de l'espace, dans la barre du bas. */
type Section = "sort" | "mine" | "account";

/** Ombre douce des panneaux (abonnement, critères), la même que les cartes d'annonce. */
const PANEL_SHADOW = "shadow-[0_18px_55px_rgba(45,36,32,.07),0_2px_8px_rgba(45,36,32,.04)]";

/** « Mes annonces » regroupe les annonces déjà triées : gardées, ou écartées (sélecteur). */
/** Puce de filtre (Avec photos, Meublé, type de bien) : olive quand elle est active. */
const filterChip = (on: boolean) =>
  `inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FAF8F5] motion-reduce:transition-none ${
    on ? "border-[#4A6741] bg-[#4A6741] text-[#FAF8F5] hover:bg-[#3A5533]" : "border-[#E1DCD5] bg-[#F0EFED] text-[#2D2420] hover:bg-[#E5ECDF]"
  }`;

const NAV: { key: Section; label: string; Icon: typeof Heart }[] = [
  { key: "sort", label: "À voir", Icon: Sparkles },
  { key: "mine", label: "Mes annonces", Icon: Heart },
  { key: "account", label: "Mon compte", Icon: User },
];

const isMine = (t: Tab) => t === "kept" || t === "removed";
// WHY: les trois onglets tiennent sur une ligne dès 360 px ; au-delà, ils se partagent la largeur.
const TAB_CLASS = "inline-flex min-h-[44px] flex-auto items-center justify-center whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F0EFED] motion-reduce:transition-none";
/** Onglet actif : olive plein ; sinon surface beige bordée (palette de la carte d'annonce). */
const tabClass = (active: boolean) =>
  `${TAB_CLASS} ${active ? "bg-[#4A6741] text-[#FAF8F5] hover:bg-[#3A5533]" : "border border-[#E1DCD5] bg-[#FAF8F5] text-[#2D2420] hover:bg-[#E5ECDF]"}`;

/** Espace personnel d'un client : ses annonces, à contacter et à trier. */
export default function ClientSpacePage(props: { params: Promise<{ token: string }> }) {
  const params = use(props.params);
  const [space, setSpace] = useState<ClientSpace | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid" | "other_device" | "error">("loading");
  const [tab, setTab] = useState<Tab>("new");
  const [section, setSection] = useState<Section>("sort");
  const [showFilters, setShowFilters] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [panel, setPanel] = useState<"none" | "criteria" | "payment" | "stop">("none");
  const [criteria, setCriteria] = useState<CriteriaValue>(EMPTY_CRITERIA);
  const [plan, setPlan] = useState("");
  const [showMap, setShowMap] = useState(false);
  // Tri et filtres sous la carte : les filtres s'appliquent à la carte et à la liste, le tri à la liste.
  const [sort, setSort] = useState<ListingSort>("recent");
  const [filters, setFilters] = useState<ListingFilters>(NO_FILTERS);

  const [leaving, setLeaving] = useState(false);
  // WHY: au retour arrière depuis la page E-Billing, le navigateur restaure la page telle qu'elle
  // était au départ (bfcache), bouton « Payer » encore grisé. On le réactive à chaque réaffichage.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setSaving(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  // Annonces dont l'abonné a contacté l'annonceur, et relances déjà répondues (mémoire du téléphone).
  const [contacts, setContacts] = useState<Record<string, number>>({});
  const [followupsDone, setFollowupsDone] = useState<Record<string, number>>({});
  useEffect(() => {
    setContacts(readStore(CONTACTS_KEY));
    setFollowupsDone(readStore(FOLLOWUPS_DONE_KEY));
  }, []);
  /** Note le contact : au retour sur la page, la carte demande « Où en êtes-vous ? ». */
  const markContacted = (annonceId: string) => {
    const next = { ...readStore(CONTACTS_KEY), [annonceId]: Date.now() };
    writeStore(CONTACTS_KEY, next);
    setContacts(next);
    // WHY: un contact est le vrai signe d'intérêt : c'est lui qui apprend à la sélection, pas « Regarder ».
    void post(annonceId, "keep", "pertinente");
  };
  const closeFollowup = (annonceId: string) => {
    const next = { ...readStore(FOLLOWUPS_DONE_KEY), [annonceId]: Date.now() };
    writeStore(FOLLOWUPS_DONE_KEY, next);
    setFollowupsDone(next);
  };

  // Déconnexion : l'appareil n'est plus lié à l'espace ; retour par le lien WhatsApp ou par un code.
  const logout = async () => {
    setLeaving(true);
    try {
      const res = await fetch(`/api/client/${params.token}/logout`, { method: "POST" });
      if (res.ok) {
        window.location.assign("/login");
        return;
      }
      setNotice({ ok: false, text: "Déconnexion impossible. Réessayez." });
    } catch {
      setNotice({ ok: false, text: "Connexion impossible. Réessayez." });
    }
    setLeaving(false);
  };
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/client/${params.token}`, { cache: "no-store" });
      if (res.ok) {
        setSpace(await res.json());
        setState("ready");
      } else if (res.status === 403) setState("other_device");
      else if (res.status === 404) setState("invalid");
      else setState("error");
    } catch {
      setState("error");
    }
  }, [params.token]);

  useEffect(() => {
    load();
  }, [load]);

  // Dernière visite, gardée sur l'appareil : ce qui est arrivé depuis porte le badge « Nouvelle
  // annonce ». Lue une seule fois par ouverture de la page, pour que les badges restent affichés
  // pendant toute la visite ; undefined tant qu'elle n'est pas lue.
  const [lastVisit, setLastVisit] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    if (state !== "ready" || lastVisit !== undefined) return;
    let previous: number | null = null;
    try {
      const stored = Number(localStorage.getItem(LAST_VISIT_KEY));
      previous = Number.isFinite(stored) && stored > 0 ? stored : null;
      localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
    } catch {
      // Mémoire locale indisponible (navigation privée) : tout ce qui est à trier compte comme nouveau.
    }
    setLastVisit(previous);
  }, [state, lastVisit]);

  // Découverte de l'espace : sur demande, ou à la première visite une fois sur la liste (jamais
  // par-dessus l'annonce que l'abonné vient d'ouvrir).
  const [showTour, setShowTour] = useState(false);

  // Dernière annonce passée ou supprimée : « Annuler » reste proposé un moment.
  const [undo, setUndo] = useState<Undo | null>(null);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), undo.kind === "removed" ? 12000 : 6000);
    return () => clearTimeout(timer);
  }, [undo]);

  // Arrivée : une annonce à la fois, celle de la notification d'abord. La file est fixée à
  // l'ouverture ; `handled` retient celles que l'abonné vient de regarder ou de passer.
  const [queue, setQueue] = useState<string[] | null>(null);
  const [handled, setHandled] = useState<string[]>([]);
  const [now, setNow] = useState(0);
  // Écran affiché, lu dans l'adresse pour que le bouton retour du téléphone fonctionne :
  // rien → arrivée, « #liste » → espace, « #voir-<id> » → annonce et contact.
  const [hash, setHash] = useState("");
  const [origin, setOrigin] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [detailNote, setDetailNote] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const go = useCallback((next: string, replace = false) => {
    window.history[replace ? "replaceState" : "pushState"](null, "", `${window.location.pathname}${window.location.search}${next}`);
    setHash(next);
    setActionError(null);
    setDetailNote(null);
  }, []);
  const openDetail = (id: string, from: string) => {
    setOrigin(from);
    go(`#voir-${id}`);
  };
  useEffect(() => {
    if (!space || queue) return;
    setNow(Date.now());
    const focus = new URLSearchParams(window.location.search).get("annonce");
    const target = focus ? space.annonces.find((a) => a.id === focus) : undefined;
    if (focus && !target) setNotice({ ok: false, text: "L'annonce de la notification n'est plus disponible." });
    // Accès terminé : on ouvre le compte, sauf si l'abonné vient d'une notification.
    const blocked = space.subscription?.status === "expired" && !target;
    if (blocked) setSection("account");
    setQueue(blocked ? [] : arrivalQueue(space.annonces, target?.id ?? null));
    if (target?.status === "kept" && !window.location.hash) go(`#voir-${target.id}`);
  }, [space, queue, go]);

  // Nouvel inscrit sans accès : le paiement est ouvert d'emblée, c'est la seule étape qui lui reste.
  const paymentShown = useRef(false);
  useEffect(() => {
    if (paymentShown.current || !space?.subscription?.neverActive || space.subscription.status !== "expired" || space.subscription.pendingPayment || space.sending === false) return;
    paymentShown.current = true;
    setSection("account");
    setPanel("payment");
  }, [space]);

  // Rappels montrés une seule fois sur ce téléphone, au bon moment.
  const [hint, setHint] = useState<string | null>(null);
  const hintOnce = useCallback((key: string, text: string) => {
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      return;
    }
    setHint(text);
  }, []);
  useEffect(() => {
    if (!hint) return;
    const timer = setTimeout(() => setHint(null), 8000);
    return () => clearTimeout(timer);
  }, [hint]);
  /** Annonce encore à trier, arrivée depuis la dernière visite (ou première visite). */
  const isNew = (a: ClientAnnonce) => {
    if (a.status !== "new" || lastVisit === undefined) return false;
    if (lastVisit === null) return true;
    const sent = a.sentAt ? Date.parse(a.sentAt) : NaN;
    return !Number.isNaN(sent) && sent > lastVisit;
  };
  // WHY: un envoi à la fois, dans l'ordre des gestes : « Passer » puis sa raison, ou « Annuler ».
  const sending = useRef<Promise<unknown>>(Promise.resolve());
  const post = (annonceId: string, action: "keep" | "remove" | "reset" | "delete", feedback?: string): Promise<{ contact?: Partial<ClientAnnonce> | null } | null> => {
    const run = async () => {
      try {
        const res = await fetch(`/api/client/${params.token}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ annonceId, action, ...(feedback ? { feedback } : {}) }),
          // La page passe en arrière-plan quand WhatsApp ou le téléphone s'ouvre.
          keepalive: true,
        });
        return res.ok ? await res.json() : null;
      } catch {
        return null;
      }
    };
    const result = sending.current.then(run);
    sending.current = result;
    return result;
  };
  const patchAnnonce = (id: string, values: Partial<ClientAnnonce>) =>
    setSpace((s) => (s ? { ...s, annonces: s.annonces.map((a) => (a.id === id ? { ...a, ...values } : a)) } : s));
  const setDone = (id: string, done: boolean) => setHandled((list) => (done ? [...list.filter((x) => x !== id), id] : list.filter((x) => x !== id)));

  /** « Regarder » : l'annonce est gardée et le serveur rend son contact. */
  const look = async (a: ClientAnnonce, from: string) => {
    setBusy(a.id);
    setActionError(null);
    setUndo(null);
    const saved = await post(a.id, "keep");
    setBusy(null);
    if (!saved?.contact) {
      setActionError("Impossible d'afficher le contact. Vérifiez votre connexion, puis réessayez.");
      return;
    }
    patchAnnonce(a.id, { ...saved.contact, status: "kept", feedback: null });
    openDetail(a.id, from);
  };

  /** « Passer » : l'annonce suivante arrive tout de suite ; remise en place si l'enregistrement échoue. */
  const pass = async (a: ClientAnnonce, reason: string | null = null) => {
    setActionError(null);
    const before = { status: a.status, feedback: a.feedback };
    patchAnnonce(a.id, { status: "removed", feedback: reason });
    setDone(a.id, true);
    setUndo({ kind: "removed", id: a.id, reason });
    if (!(await post(a.id, "remove", reason ?? undefined))) {
      patchAnnonce(a.id, before);
      setDone(a.id, false);
      setUndo(null);
      setActionError("Votre choix n'a pas pu être enregistré. Réessayez.");
    }
  };
  const giveReason = async (id: string, reason: string) => {
    setUndo({ kind: "removed", id, reason });
    patchAnnonce(id, { feedback: reason });
    if (!(await post(id, "remove", reason))) setActionError("Votre avis n'a pas pu être enregistré.");
  };
  const undoPass = async (id: string) => {
    setUndo(null);
    patchAnnonce(id, { status: "new", feedback: null });
    setDone(id, false);
    if (!(await post(id, "reset"))) {
      patchAnnonce(id, { status: "removed" });
      setDone(id, true);
      setActionError("Annulation impossible. Réessayez.");
    }
  };

  /** Supprime une annonce écartée : elle disparaît de l'espace (sans être renvoyée), « Annuler » la remet. */
  const deleteAnnonce = async (annonce: ClientAnnonce) => {
    if (!space) return;
    const index = space.annonces.findIndex((x) => x.id === annonce.id);
    setBusy(annonce.id);
    setUndo({ kind: "deleted", annonce, index });
    setSpace((s) => (s ? { ...s, annonces: s.annonces.filter((x) => x.id !== annonce.id) } : s));
    const ok = await post(annonce.id, "delete");
    if (!ok) {
      setUndo(null);
      setSpace((s) => (s ? { ...s, annonces: insertAt(s.annonces, annonce, index) } : s));
      setHint("Suppression impossible pour le moment. Réessayez.");
    }
    setBusy(null);
  };

  /** « Annuler » après une suppression : l'annonce revient dans « Écartées », avec l'avis donné. */
  const undoDelete = async (u: Extract<Undo, { kind: "deleted" }>) => {
    setUndo(null);
    const restored = { ...u.annonce, status: "removed" as const };
    setSpace((s) => (s ? { ...s, annonces: insertAt(s.annonces, restored, u.index) } : s));
    const feedback = u.annonce.feedback && u.annonce.feedback !== "pertinente" ? u.annonce.feedback : undefined;
    if (!(await post(u.annonce.id, "remove", feedback))) {
      setSpace((s) => (s ? { ...s, annonces: s.annonces.filter((x) => x.id !== u.annonce.id) } : s));
      setHint("Impossible de remettre l'annonce pour le moment.");
    }
  };

  const openCriteria = () => {
    setCriteria(toCriteriaValue(space?.criteria));
    setNotice(null);
    setPanel(panel === "criteria" ? "none" : "criteria");
  };

  const saveCriteria = async () => {
    const problem = criteriaError(criteria);
    if (problem) {
      setNotice({ ok: false, text: problem });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/client/${params.token}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(criteriaPayload(criteria)),
      });
      if (res.ok) {
        setPanel("none");
        const data = await res.json().catch(() => ({}));
        const added = typeof data.added === "number" ? data.added : 0;
        setNotice({
          ok: true,
          text: added > 0
            ? `Critères enregistrés. ${added} annonce${added > 1 ? "s correspondent" : " correspond"} déjà à votre nouvelle recherche.`
            : "Critères enregistrés. Aucune annonce récente ne correspond pour l'instant : les prochaines vous seront signalées par notification.",
        });
        setSection("sort");
        setTab("new");
        await load();
      } else {
        const data = await res.json().catch(() => ({}));
        setNotice({ ok: false, text: data.error || "Enregistrement impossible" });
      }
    } catch {
      setNotice({ ok: false, text: "Connexion impossible. Réessayez." });
    }
    setSaving(false);
  };

  // Roue de secours : si le paiement en ligne échoue (portail injoignable ou bloqué), l'abonné
  // paie par code marchand Airtel Money avec sa référence, puis déclare son paiement.
  const [manualPay, setManualPay] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Copie la référence de commande, à coller dans le menu Airtel Money. */
  const copyReference = async (reference: string) => {
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Presse-papiers refusé : la référence reste affichée en grand, à recopier.
    }
  };
  const declarePayment = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/client/${params.token}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: plan || undefined }),
      });
      if (res.ok) {
        setPanel("none");
        setManualPay(false);
        setNotice({ ok: true, text: "Paiement déclaré. Dès qu'il est vérifié, vous recevez une notification et votre abonnement démarre." });
        await load();
      } else {
        const data = await res.json().catch(() => ({}));
        setNotice({ ok: false, text: data.error || "Enregistrement impossible" });
      }
    } catch {
      setNotice({ ok: false, text: "Connexion impossible. Réessayez." });
    }
    setSaving(false);
  };

  // Paiement en ligne : le serveur crée la facture, puis on part vers la page de paiement E-Billing.
  const payOnline = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/client/${params.token}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: plan || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.redirect === "string") {
        // Mémorisé pour le bouton « Retour à mon espace » de la page de vérification.
        try {
          window.localStorage.setItem("mca_space_path", window.location.pathname);
        } catch {
          // Stockage indisponible : la page de vérification renvoie au lien WhatsApp.
        }
        window.location.assign(data.redirect);
        return;
      }
      // Paiement en ligne indisponible : on propose tout de suite le code marchand.
      if (res.status === 503) {
        setManualPay(true);
        setNotice({ ok: false, text: "Le paiement en ligne ne répond pas. Payez plutôt par code marchand Airtel Money, ci-dessous." });
      } else {
        setNotice({ ok: false, text: data.error || "Paiement indisponible pour le moment." });
      }
    } catch {
      setNotice({ ok: false, text: "Connexion impossible. Réessayez." });
    }
    setSaving(false);
  };

  /** « Arrêter les envois » : plus d'annonces ni de WhatsApp ; seul l'agent peut relancer. */
  const stopSending = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/client/${params.token}/stop`, { method: "POST" });
      if (res.ok) {
        setPanel("none");
        setSpace((s) => (s ? { ...s, sending: false } : s));
        setNotice({ ok: true, text: "Envois arrêtés. Vous ne recevrez plus de messages. Vos annonces restent ici." });
      } else {
        const data = await res.json().catch(() => ({}));
        setNotice({ ok: false, text: data.error || "Impossible d'arrêter les envois pour le moment." });
      }
    } catch {
      setNotice({ ok: false, text: "Connexion impossible. Réessayez." });
    }
    setSaving(false);
  };

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { new: 0, check: 0, kept: 0, removed: 0 };
    for (const a of space?.annonces || []) c[tabOf(a)]++;
    return c;
  }, [space]);

  const visible = useMemo(() => (space?.annonces || []).filter((a) => tabOf(a) === tab), [space, tab]);
  const types = useMemo(() => availableTypes(visible), [visible]);
  const filtered = useMemo(() => filterListings(visible, filters), [visible, filters]);
  const sorted = useMemo(() => sortListings(filtered, sort), [filtered, sort]);
  const filterCount = activeFilterCount(filters);

  // Zones de recherche : mêmes objets d'un rendu à l'autre, pour ne pas recadrer la carte sans raison.
  const zoneCircles = useMemo(
    () => (space?.zones || []).map((z, i) => ({ id: `zone-${i}`, lat: z.lat, lon: z.lon, radiusKm: z.radiusKm, color: ZONE_COLOR, label: z.label })),
    [space]
  );
  const mappedCount = useMemo(() => filtered.filter((a) => a.geo).length, [filtered]);

  const markers = useMemo<MapMarker[]>(() => {
    const groups: Record<string, { lat: number; lon: number; lieu: string; items: ClientAnnonce[] }> = {};
    for (const a of filtered) {
      if (!a.geo) continue;
      const key = `${a.geo.lat},${a.geo.lon}`;
      (groups[key] = groups[key] || { ...a.geo, items: [] }).items.push(a);
    }
    return Object.entries(groups).map(([id, g]) => ({
      id,
      lat: g.lat,
      lon: g.lon,
      count: g.items.length,
      // Annonces écartées : marqueurs estompés ; sinon couleur de la transaction.
      muted: tab === "removed",
      title: `${g.lieu} — ${g.items.length} annonce${g.items.length > 1 ? "s" : ""}`,
      items: g.items.map((a) => ({
        id: a.id,
        title: [getTypeBienLabel(a.typeBien), a.chambres ? `${a.chambres} ch.` : null, a.meuble ? "meublé" : null].filter(Boolean).join(" · "),
        prix: a.prix,
        devise: a.devise,
        typeOffre: a.typeOffre,
        photo: a.images?.[0] || a.image,
        href: `#annonce-${a.id}`,
        isNew: isNew(a),
      })),
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, tab, lastVisit]);

  // La file d'arrivée se calcule juste après le chargement : sans elle, la liste clignoterait avant l'annonce.
  if (state === "loading" || (state === "ready" && !queue)) {
    return (
      <div className={`theme-light theme-olive ${font.className} min-h-screen flex items-center justify-center`}>
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (state !== "ready" || !space) {
    return (
      <div className={`theme-light theme-olive ${font.className} min-h-screen flex items-center justify-center px-4`}>
        <Card className="w-full max-w-md text-center">
          <CardContent className="p-8 space-y-4">
            <Home className="h-10 w-10 text-primary mx-auto" />
            {state === "other_device" ? (
              <>
                <h1 className="text-xl font-bold">Ce lien est déjà utilisé sur un autre appareil</h1>
                <p className="text-muted-foreground text-sm">
                  Votre lien est personnel et ne fonctionne que sur l&apos;appareil qui l&apos;a ouvert en premier. Si c&apos;est bien le vôtre,
                  reconnectez-vous ici avec un code reçu par e-mail.
                </p>
                <a href="/login" className="inline-flex items-center justify-center h-10 px-4 rounded-md bg-primary text-primary-foreground text-sm font-medium w-full">
                  Me connecter avec un code
                </a>
              </>
            ) : state === "invalid" ? (
              <>
                <h1 className="text-xl font-bold">Lien invalide ou expiré</h1>
                <p className="text-muted-foreground text-sm">Reconnectez-vous avec un code reçu par e-mail.</p>
                <a href="/login" className="inline-flex items-center justify-center h-10 px-4 rounded-md bg-primary text-primary-foreground text-sm font-medium w-full">
                  Me connecter
                </a>
              </>
            ) : (
              <>
                <h1 className="text-xl font-bold">Chargement impossible</h1>
                <Button onClick={() => { setState("loading"); load(); }} variant="outline">Réessayer</Button>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  const byId = (id: string) => space.annonces.find((a) => a.id === id);
  const context = { prixMax: space.criteria?.prixMax, zones: space.zones };
  const detail = hash.startsWith("#voir-") ? byId(hash.slice(6)) : undefined;
  // Le contact n'est connu que pour une annonce gardée ; sinon l'adresse ramène au choix.
  const shownDetail = detail?.status === "kept" ? detail : undefined;
  const remaining = (queue || []).filter((id) => !handled.includes(id) && byId(id));
  const arriving = !shownDetail && hash !== "#liste" && !!queue?.length;
  const current = arriving && remaining.length ? byId(remaining[0]) : undefined;
  const finished = arriving && !current;
  const inSpace = !shownDetail && !arriving;
  const theme = `theme-light theme-olive ${font.className}`;

  const passedBar = undo?.kind === "removed" ? (
    <PassedBar reason={undo.reason} onReason={(r) => giveReason(undo.id, r)} onUndo={() => undoPass(undo.id)} />
  ) : null;
  const openSection = (key: Section) => {
    setUndo(null);
    setSection(key);
    setNotice(null);
    if (key === "sort") setTab("new");
    if (key === "mine") setTab("kept");
    go("#liste", hash === "#liste");
    window.scrollTo(0, 0);
  };
  const kept = space.annonces.filter((a) => a.status === "kept");
  const total = queue?.length || 0;
  const position = total - remaining.length + 1;

  return (
    <div className={`${theme} min-h-[100dvh]`}>
      {inSpace && <FirstVisit onShow={() => setShowTour(true)} />}
      <ClientOnboarding open={showTour} onClose={() => setShowTour(false)} />

      {shownDetail && (
        <DetailScreen
          annonce={shownDetail}
          context={context}
          contacted={!!contacts[shownDetail.id]}
          askFollowup={!!contacts[shownDetail.id] && !followupsDone[shownDetail.id]}
          notice={detailNote}
          nextLabel={origin === "#liste" ? "Retour à mes annonces" : remaining.some((id) => id !== shownDetail.id) ? "Annonce suivante" : "Terminer"}
          onBack={() => go(origin, true)}
          onNext={() => { setDone(shownDetail.id, true); go(origin, true); }}
          onContact={() => markContacted(shownDetail.id)}
          onFollowup={(answer) => {
            closeFollowup(shownDetail.id);
            if (answer === "gone") {
              go(origin, true);
              void pass(shownDetail, "indisponible");
            } else {
              setDetailNote(answer === "visit"
                ? "Bonne visite ! L'annonce reste dans « Mes annonces »."
                : shownDetail.telephone ? "Essayez d'appeler : les annonceurs répondent souvent plus vite au téléphone." : "Relancez l'annonceur demain, et regardez d'autres annonces en attendant.");
            }
          }}
          onDrop={() => { go(origin, true); void pass(shownDetail); }}
        />
      )}

      {current && (
        <DecideScreen
          annonce={current}
          context={context}
          now={now}
          busy={busy === current.id}
          error={actionError}
          passed={passedBar}
          onPass={() => pass(current)}
          onLook={() => look(current, "")}
          top={
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex-1 space-y-2">
                  <p className="text-[15px] font-bold">{total > 1 ? `Annonce ${position} sur ${total}` : "Nouvelle annonce"}</p>
                  {total > 1 && (
                    <div className="h-1.5 overflow-hidden rounded-full bg-[#E1DCD5]" aria-hidden="true">
                      <div className="h-full rounded-full bg-[#4A6741] transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(position / total) * 100}%` }} />
                    </div>
                  )}
                </div>
                <button type="button" className="min-h-[44px] rounded-full border border-[#CFC8BF] bg-[#FAF8F5] px-4 text-sm font-bold hover:bg-[#E5ECDF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741]" onClick={() => openSection("sort")}>Tout voir</button>
              </div>
              {notice && <p role="status" className="text-sm font-semibold text-[#8A5300]">{notice.text}</p>}
            </div>
          }
        />
      )}

      {finished && (
        <main className="mx-auto max-w-[480px] space-y-6 px-4 pb-5 pt-8">
          {passedBar}
          <div className="space-y-2">
            <h1 className="text-[34px] font-extrabold leading-tight tracking-[-0.03em]">Vous avez tout vu.</h1>
            <p className="text-base leading-relaxed text-[#6B615B]">Les prochaines annonces qui vous correspondent arriveront ici.</p>
          </div>
          {kept.length > 0 && (
            <section className="space-y-3" aria-label="Annonces gardées">
              <h2 className="text-lg font-bold">Vos annonces gardées</h2>
              {kept.slice(0, 3).map((a) => (
                <button key={a.id} type="button" className="flex min-h-[64px] w-full items-center justify-between gap-3 rounded-[20px] border border-[#E1DCD5] bg-[#FAF8F5] px-4 py-3 text-left hover:bg-[#E5ECDF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741]" onClick={() => openDetail(a.id, "")}>
                  <span className="min-w-0"><span className="block font-bold">{cardTitle(a)}</span><span className="block truncate text-sm text-[#6B615B]">{[a.quartier, a.ville].filter(Boolean).join(", ") || "Lieu non précisé"}</span></span>
                  <span className="shrink-0 font-extrabold">{a.prix ? formatPrice(a.prix, a.devise || "FCFA") : "Prix à confirmer"}</span>
                </button>
              ))}
            </section>
          )}
        </main>
      )}

      {inSpace && (
        <div className="mx-auto max-w-[640px] space-y-4 px-4 pt-5">
          <header className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <BrandLogo variant="green" className="h-10 w-auto" priority />
            </div>
            <Button variant="outline" className="min-h-[44px] rounded-full" onClick={() => setShowTour(true)}>
              <HelpCircle className="mr-1 h-4 w-4" aria-hidden="true" /> Aide
            </Button>
          </header>

          <h1 className="text-[28px] font-extrabold tracking-[-0.03em]">{section === "sort" ? "Annonces à voir" : section === "mine" ? "Mes annonces" : space.clientName ? `Bonjour ${space.clientName}` : "Mon compte"}</h1>

          {notice && (
            <div role="status" className={`rounded-2xl p-3 text-sm ${notice.ok ? "bg-primary/10 text-primary" : "bg-destructive/10 text-destructive"}`}>{notice.text}</div>
          )}
          {(actionError || hint) && <p role="alert" className="rounded-2xl bg-[#F7E9E4] px-4 py-3 text-sm font-semibold text-[#9A3B26]">{actionError || hint}</p>}

          {section !== "account" && (
          <>
          {section === "sort" && (
            <div className="flex gap-2" role="group" aria-label="Annonces à afficher">
              {([["new", "Pour vous"], ["check", "À vérifier"]] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={tab === key} className={tabClass(tab === key)} onClick={() => setTab(key)}>
                  {label} ({counts[key]})
                </button>
              ))}
            </div>
          )}
          {section === "sort" && tab === "check" && <p className="text-sm text-[#6B615B]">Il manque une information, souvent le prix : demandez-la à l&apos;annonceur avant de vous déplacer.</p>}

        {isMine(tab) && (
          <div className="inline-flex rounded-full border border-[#E1DCD5] bg-[#FAF8F5] p-1" role="group" aria-label="Annonces à afficher">
            {([["kept", "Gardées"], ["removed", "Passées"]] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
                className={`min-h-[40px] rounded-full px-4 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741] motion-reduce:transition-none ${tab === key ? "bg-[#2D2420] text-[#FAF8F5]" : "text-[#6B615B] hover:bg-[#E5ECDF]"}`}
              >
                {label} ({counts[key]})
              </button>
            ))}
          </div>
        )}

        {visible.length > 0 && (
          <div className="flex gap-2">
            <button type="button" aria-expanded={showFilters} className={tabClass(false)} onClick={() => setShowFilters((v) => !v)}>
              <SlidersHorizontal className="mr-1.5 h-4 w-4" aria-hidden="true" /> Trier et filtrer{filterCount ? ` (${filterCount})` : ""}
            </button>
            <button type="button" aria-expanded={showMap} className={tabClass(false)} onClick={() => setShowMap((v) => !v)}>
              <MapPin className="mr-1.5 h-4 w-4" aria-hidden="true" /> {showMap ? "Masquer la carte" : "Carte"}
            </button>
          </div>
        )}
        {showFilters && visible.length > 0 && (
          <section aria-label="Trier et filtrer les annonces" className={`rounded-[24px] bg-[#FAF8F5] p-3 sm:p-4 ${PANEL_SHADOW}`}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <label className="flex items-center gap-2 text-sm font-semibold text-[#2D2420]">
                <SlidersHorizontal className="h-4 w-4 text-[#4A6741]" aria-hidden="true" />
                <span className="shrink-0">Trier par</span>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as ListingSort)}
                  className="min-h-[44px] w-full flex-1 rounded-full border border-[#E1DCD5] bg-[#F0EFED] px-4 text-sm font-semibold text-[#2D2420] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741] sm:w-auto sm:flex-none"
                >
                  {LISTING_SORTS.map((key) => <option key={key} value={key}>{LISTING_SORT_LABELS[key]}</option>)}
                </select>
              </label>
              <p className="text-xs text-[#6B615B]" role="status" aria-live="polite">
                {filtered.length === visible.length
                  ? `${visible.length} annonce${visible.length > 1 ? "s" : ""}`
                  : `${filtered.length} sur ${visible.length} annonce${visible.length > 1 ? "s" : ""}`}
              </p>
            </div>
            <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filtres">
              {([
                ["withPhotos", "Avec photos"],
                ["furnished", "Meublé"],
              ] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={filters[key]} className={filterChip(filters[key])} onClick={() => setFilters((f) => ({ ...f, [key]: !f[key] }))}>
                  {filters[key] && <Check className="h-3.5 w-3.5" aria-hidden="true" />} {label}
                </button>
              ))}
              {types.length > 1 && types.map((t) => {
                const on = filters.types.includes(t);
                return (
                  <button key={t} type="button" aria-pressed={on} className={filterChip(on)} onClick={() => setFilters((f) => ({ ...f, types: on ? f.types.filter((x) => x !== t) : [...f.types, t] }))}>
                    {on && <Check className="h-3.5 w-3.5" aria-hidden="true" />} {getTypeBienLabel(t)}
                  </button>
                );
              })}
              {filterCount > 0 && (
                <button type="button" className="min-h-[40px] rounded-full px-3 text-sm font-semibold text-[#6B615B] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741]" onClick={() => setFilters(NO_FILTERS)}>
                  Effacer les filtres
                </button>
              )}
            </div>
          </section>
        )}

        {showMap && (
          <p className="text-xs text-muted-foreground -mb-2" role="status" aria-live="polite">
            Carte : {mappedCount} annonce{mappedCount > 1 ? "s" : ""} « {TABS.find((t) => t.key === tab)?.label} »
            {filtered.length > mappedCount ? ` · ${filtered.length - mappedCount} sans lieu précis` : ""}
          </p>
        )}
        {showMap && (
          <Map
            center={space.zones[0] ? [space.zones[0].lat, space.zones[0].lon] : DEFAULT_MAP_CENTER}
            zoom={DEFAULT_MAP_ZOOM}
            markers={markers}
            circles={zoneCircles}
            fitContent={markers.length > 0 || space.zones.length > 0}
            emptyLabel={`Aucune annonce à placer sur la carte dans « ${TABS.find((t) => t.key === tab)?.label ?? ""} »`}
            className="h-80 w-full rounded-xl overflow-hidden shadow-sm ring-1 ring-black/5"
          />
        )}

        {visible.length > 0 && !sorted.length ? (
          <Card>
            <CardContent className="p-8 text-center text-sm text-muted-foreground space-y-3">
              <p>Aucune annonce ne correspond à ces filtres.</p>
              <button type="button" className="min-h-[44px] rounded-full bg-[#4A6741] px-5 text-sm font-semibold text-[#FAF8F5] hover:bg-[#3A5533] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4A6741] focus-visible:ring-offset-2" onClick={() => setFilters(NO_FILTERS)}>
                Effacer les filtres
              </button>
            </CardContent>
          </Card>
        ) : !visible.length ? (
          <Card>
            <CardContent className="p-8 text-center text-muted-foreground text-sm">
              {tab === "new"
                ? "Vous avez tout vu. Vous serez prévenu dès qu'une annonce correspondra à votre recherche."
                : tab === "check"
                  ? "Aucune annonce à vérifier."
                  : tab === "kept"
                    ? "Aucune annonce gardée pour l'instant. Touchez « Regarder » sur une annonce pour la retrouver ici, avec son contact."
                    : "Aucune annonce passée."}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {sorted.map((a) => (
              <AnnonceRow
                key={a.id}
                annonce={a}
                now={now}
                isNew={isNew(a)}
                busy={busy === a.id}
                onPass={() => pass(a)}
                onLook={() => look(a, "#liste")}
                onOpen={() => openDetail(a.id, "#liste")}
                onDelete={() => deleteAnnonce(a)}
              />
            ))}
          </div>
        )}
          </>
          )}
        </div>
      )}

      {/* WHY: toujours monté, même caché. Il porte le manifeste de l'application et capte la
          proposition d'installation du navigateur, émise une seule fois au chargement. */}
      <div hidden={!(finished || (inSpace && section !== "mine"))} className={`mx-auto px-4 pt-4 ${finished ? "max-w-[480px]" : "max-w-[640px]"}`}>
        <PushPrompt token={params.token} />
      </div>

      {finished && (
        <div className="mx-auto max-w-[480px] space-y-3 px-4 py-6">
          <Button className="min-h-[56px] w-full rounded-full text-base font-bold" onClick={() => { openSection("account"); setCriteria(toCriteriaValue(space.criteria)); setPanel("criteria"); }}>Ajuster ma recherche</Button>
          <Button variant="outline" className="min-h-[52px] w-full rounded-full text-base font-bold" onClick={() => openSection(kept.length ? "mine" : "sort")}>{kept.length ? "Mes annonces gardées" : "Ouvrir mon espace"}</Button>
        </div>
      )}

      {inSpace && section === "account" && (
        <div className="mx-auto max-w-[640px] space-y-4 px-4 pt-4">
        {space.subscription && (() => {
          const sub = space.subscription;
          const plans = sub.plans?.length ? sub.plans : [{ id: "day", label: `${sub.days} jours`, price: sub.price, days: sub.days }];
          const chosen = plans.find((p) => p.id === plan) || plans[0];
          const price = `${plans.length > 1 ? "à partir de " : ""}${plans[0].price.toLocaleString("fr-FR")} FCFA pour ${plans[0].label}`;
          const until = sub.endsAt ? formatDate(sub.endsAt) : null;
          const stopped = space.sending === false;
          return (
            <Card className={`rounded-[24px] ${PANEL_SHADOW} ${sub.status === "expired" ? "border-red-500/50" : ""}`}>
              <CardContent className="p-[18px] space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className={`rounded-full ${stopped ? "bg-[#2D2420] text-[#FAF8F5] border-transparent" : sub.status === "expired" ? "bg-red-600 text-white" : sub.status === "trial" ? "bg-[#F6EBDA] text-[#995C00] border-transparent" : ""}`}>
                    {stopped ? "Envois arrêtés" : sub.unlimited ? "Accès illimité" : sub.status === "trial" ? "Essai gratuit" : sub.status === "active" ? "Abonnement actif" : sub.neverActive ? "Accès à activer" : "Accès terminé"}
                  </Badge>
                  {stopped ? (
                    <p className="text-sm">Vous ne recevez plus de nouvelles annonces ni de messages. Pour les relancer, contactez Mi Casa.</p>
                  ) : (
                  <p className="text-sm">
                    {sub.status === "trial" && until && `Jusqu'au ${until}. Ensuite : ${price}.`}
                    {sub.status === "active" && (sub.unlimited ? "Vous recevez les annonces, sans limite de durée." : until ? `Vous recevez les annonces jusqu'au ${until}.` : "Vous recevez les annonces.")}
                    {sub.status === "expired" && (sub.neverActive
                      ? `Activez votre accès pour recevoir les annonces : ${plans[0].price.toLocaleString("fr-FR")} FCFA pour ${plans[0].label}.`
                      : `Vous ne recevez plus de nouvelles annonces. Renouvelez : ${price}.`)}
                  </p>
                  )}
                </div>

                {!stopped && sub.status !== "expired" && sub.endsAt && (
                  <Countdown
                    endsAt={sub.endsAt}
                    label={sub.status === "trial" ? "Essai gratuit : temps restant" : "Abonnement : temps restant"}
                    onEnd={load}
                  />
                )}

                {sub.pendingPayment && (
                  <p className="text-sm text-primary">Paiement déclaré, en attente de validation. Vous serez prévenu par notification.</p>
                )}

                <div className="flex flex-wrap gap-2">
                  {!sub.unlimited && (
                    <Button size="sm" className="rounded-full" variant={sub.status === "expired" ? "default" : "outline"} onClick={() => { setNotice(null); setPanel(panel === "payment" ? "none" : "payment"); }}>
                      <Wallet className="h-4 w-4 mr-1" /> {sub.status === "active" ? "Prolonger" : sub.neverActive ? "Activer mon accès" : "S'abonner"}
                    </Button>
                  )}
                  <Button size="sm" className="rounded-full" variant={panel === "criteria" ? "default" : "outline"} aria-expanded={panel === "criteria"} onClick={openCriteria}>
                    <SlidersHorizontal className="h-4 w-4 mr-1" /> Modifier mes critères
                  </Button>
                </div>

                {!stopped && panel !== "stop" && (
                  <button type="button" className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-1 text-xs font-semibold text-[#9A3B26] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { setNotice(null); setPanel("stop"); }}>
                    <BellOff className="h-3.5 w-3.5" aria-hidden="true" /> Arrêter les envois
                  </button>
                )}

                {!stopped && panel === "stop" && (
                  <div className="space-y-3 rounded-2xl border border-[#E9C9C0] bg-[#F7E9E4] p-4" role="group" aria-label="Arrêter les envois">
                    <p className="text-sm font-semibold text-[#2D2420]">Arrêter les envois ?</p>
                    <p className="text-sm text-[#6B615B]">
                      Vous ne recevrez plus de nouvelles annonces ni de messages. Vos annonces restent dans votre espace.
                      Pour relancer les envois, il faudra contacter Mi Casa.
                    </p>
                    <div className="grid grid-cols-2 gap-2 max-[359px]:grid-cols-1">
                      <Button variant="outline" className="min-h-[48px] rounded-full" onClick={() => setPanel("none")} disabled={saving}>Annuler</Button>
                      <Button className="min-h-[48px] rounded-full bg-[#9A3B26] text-white hover:bg-[#822F1E]" onClick={stopSending} disabled={saving}>
                        {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <BellOff className="h-4 w-4 mr-1" />} Arrêter
                      </Button>
                    </div>
                  </div>
                )}

                {panel === "payment" && (
                  <div className="space-y-3 pt-3 border-t border-border">
                    <p className="text-sm font-medium">{plans.length > 1 ? "Choisissez votre formule :" : "Votre accès :"}</p>
                    <div className="grid gap-2">
                      {plans.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={p.id === chosen.id}
                          onClick={() => setPlan(p.id)}
                          className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm text-left transition-colors ${p.id === chosen.id ? "border-primary bg-primary/10" : "border-input hover:bg-accent"}`}
                        >
                          <span>
                            <span className="font-medium">{p.label}</span>
                            {p.note && <span className="block text-xs text-muted-foreground">{p.note}</span>}
                          </span>
                          <span className="font-bold whitespace-nowrap">{p.price.toLocaleString("fr-FR")} FCFA</span>
                        </button>
                      ))}
                    </div>
                    {sub.onlinePayment && (
                      <div className="space-y-2">
                        <Button className="w-full min-h-[48px] rounded-full" onClick={payOnline} disabled={saving}>
                          {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Wallet className="h-4 w-4 mr-1" />} Payer {chosen.price.toLocaleString("fr-FR")} FCFA
                        </Button>
                        <p className="text-xs text-muted-foreground text-center">
                          Airtel Money ou Moov Money, sur la page sécurisée E-Billing. Votre accès s&apos;ouvre dès que le paiement est confirmé.
                        </p>
                        {!manualPay && sub.payment && (
                          <button type="button" className="min-h-[44px] w-full text-sm font-semibold text-primary underline underline-offset-4" onClick={() => setManualPay(true)}>
                            Le paiement en ligne ne passe pas ? Payer par code marchand
                          </button>
                        )}
                      </div>
                    )}
                    {(manualPay || !sub.onlinePayment) && sub.payment && (
                      <>
                        <p className="text-sm font-medium pt-2 border-t border-border">Payez par code marchand :</p>
                        <div className="rounded-xl border-2 border-primary bg-primary/10 px-4 py-3 text-center">
                          <p className="text-sm font-semibold">Votre référence de commande</p>
                          <p className="text-3xl font-extrabold tracking-wider text-primary" translate="no">{sub.payment.reference}</p>
                          <Button variant="outline" size="sm" className="mt-2" onClick={() => copyReference(sub.payment!.reference)}>
                            <Copy className="h-4 w-4 mr-1" /> {copied ? "Copiée" : "Copier la référence"}
                          </Button>
                        </div>

                        <div>
                          <p className="text-sm font-semibold mb-2">Payez par {sub.payment.operator} :</p>
                          <ol className="space-y-2 text-sm list-decimal pl-5">
                            <li>Composez <span className="font-bold" translate="no">{sub.payment.ussd}</span> sur votre téléphone.</li>
                            <li>Tapez <span className="font-bold">3</span> : Paiement.</li>
                            <li>Tapez <span className="font-bold">10</span> : Autres.</li>
                            <li>Entrez le code marchand <span className="font-bold" translate="no">{sub.payment.code}</span> ({sub.payment.name}).</li>
                            <li>Entrez le montant : <span className="font-bold">{chosen.price.toLocaleString("fr-FR")}</span> FCFA.</li>
                            <li>Entrez en référence : <span className="font-bold" translate="no">{sub.payment.reference}</span>.</li>
                            <li>Validez avec votre code secret Airtel Money.</li>
                          </ol>
                        </div>

                        <p className="text-sm text-muted-foreground">
                          La référence est indispensable : sans elle, votre paiement ne peut pas être rattaché à votre abonnement. Un souci ? Appelez {sub.payment.name} au {sub.payment.contact}.
                        </p>
                        <Button className="w-full min-h-[48px] rounded-full" onClick={declarePayment} disabled={saving}>
                          {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Check className="h-4 w-4 mr-1" />} J&apos;ai payé avec cette référence
                        </Button>
                      </>
                    )}
                    {(manualPay || !sub.onlinePayment) && !sub.payment && (
                      <p className="text-sm text-muted-foreground">Le paiement est indisponible pour le moment. Réessayez dans quelques minutes.</p>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })()}

        {panel === "criteria" && (
          <div className="space-y-4">
            <p className="px-1 text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Mes critères</p>
            <CriteriaFields value={criteria} onChange={setCriteria} />
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="min-h-[48px] rounded-full" onClick={() => setPanel("none")} disabled={saving}>
                <X className="h-4 w-4 mr-1" /> Annuler
              </Button>
              <Button className="min-h-[48px] rounded-full" onClick={saveCriteria} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Check className="h-4 w-4 mr-1" />} Enregistrer
              </Button>
            </div>
          </div>
        )}

          <Button variant="outline" className="min-h-[48px] w-full rounded-full" onClick={logout} disabled={leaving}>
            {leaving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <LogOut className="mr-1 h-4 w-4" />} Déconnexion
          </Button>
          <p className="text-center text-xs text-muted-foreground">Ce lien est personnel : il ne fonctionne que sur cet appareil.</p>
        </div>
      )}

      {inSpace && (
        <>
          <div className="h-32" aria-hidden="true" />
          {undo && (
            <div className="fixed inset-x-4 bottom-[88px] z-[1000] mx-auto max-w-[480px]">
              {passedBar ?? (undo.kind === "deleted" && (
                <div role="status" className="flex items-center gap-3 rounded-full bg-[#2D2420] py-2 pl-5 pr-2 text-sm text-[#FAF8F5]">
                  <p className="flex-1">Annonce supprimée de votre espace.</p>
                  <button type="button" className="min-h-[44px] rounded-full px-4 font-bold underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5ECDF]" onClick={() => undoDelete(undo)}>Annuler</button>
                </div>
              ))}
            </div>
          )}
          <nav aria-label="Mon espace" className="fixed inset-x-0 bottom-0 z-[1000] border-t border-[#E1DCD5] bg-[#FAF8F5] pb-[env(safe-area-inset-bottom)]">
            <ul className="mx-auto grid max-w-[640px] grid-cols-3">
              {NAV.map(({ key, label, Icon }) => {
                const n = key === "sort" ? counts.new + counts.check : key === "mine" ? counts.kept : 0;
                return (
                  <li key={key}>
                    <button type="button" aria-current={section === key ? "page" : undefined} className={`flex min-h-[64px] w-full flex-col items-center justify-center gap-1 text-[13px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#4A6741] ${section === key ? "text-[#3A5533]" : "text-[#6B615B]"}`} onClick={() => openSection(key)}>
                      <span className={`rounded-full px-4 py-1 ${section === key ? "bg-[#E5ECDF]" : ""}`}><Icon className="h-5 w-5" aria-hidden="true" /></span>
                      {label}{n > 0 ? ` (${n})` : ""}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </>
      )}
    </div>
  );
}

/** Lance la découverte à la première visite sur ce téléphone, une fois l'abonné sur son espace. */
function FirstVisit({ onShow }: { onShow: () => void }) {
  useEffect(() => {
    if (!onboardingSeen()) onShow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
