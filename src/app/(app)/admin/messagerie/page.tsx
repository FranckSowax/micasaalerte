"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Building2,
  Check,
  CheckCheck,
  Clock,
  ImageIcon,
  Link2,
  Loader2,
  MessageSquareText,
  Paperclip,
  Pin,
  RefreshCw,
  Search,
  Send,
  Smile,
  StickyNote,
  UserCheck,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { fillQuickReply, formatPhoneDisplay, relativeTime, STAGE_LABEL, type ClientStage, type QuickReply } from "@/lib/inbox";
import { cn, formatPrice, getTypeBienLabel, getTypeOffreLabel } from "@/lib/utils";
import { AnnoncesPanel, MediaPanel, QuickRepliesPanel, SubscriptionPanel } from "./panels";

// Messagerie : le poste de travail d'où l'équipe répond aux clients qui écrivent sur le numéro
// WhatsApp de Mi Casa Gabon, leur envoie des annonces et suit leur abonnement.
// Le navigateur ne lit jamais la base : tout passe par les routes /api/inbox.

type Filter = "open" | "mine" | "pinned" | "hot" | "all" | "closed";

interface ConversationItem {
  id: string;
  name: string | null;
  phone: string | null;
  status: "open" | "replied" | "closed";
  unread: number;
  assignedTo: string | null;
  assignedName: string | null;
  lastAt: string | null;
  preview: string | null;
  pinned: boolean;
  stage: ClientStage;
}

interface Message {
  id: string;
  fromMe: boolean;
  text: string | null;
  mediaKind: "image" | "video" | "audio" | "document" | "sticker" | null;
  mediaUrl: string | null;
  filename: string | null;
  senderName: string | null;
  sentBy: string | null;
  automated: boolean;
  sentAt: string;
  status: string | null;
  quoted: string | null;
}

export interface ThreadClient {
  demandId: string;
  name: string | null;
  active: boolean;
  stage: ClientStage;
  subscription: { status: "trial" | "active" | "expired"; endsAt: string | null; unlimited: boolean; neverActivated: boolean };
  pendingPayment: { id: string; amount: number | null; days: number | null; reference: string | null; status: string } | null;
  criteria: { typeOffre: string[]; typeBien: string[]; prixMin: number | null; prixMax: number | null; chambresMin: number | null; quartiers: string[]; ville: string | null; exigences: string | null };
  sends: number;
  spaceLink: string | null;
}

export interface Plan {
  id: "day" | "week" | "month";
  label: string;
  price: number;
  days: number;
}

interface Thread {
  conversation: { id: string; chatId: string; name: string | null; phone: string | null; status: "open" | "replied" | "closed"; unread: number; assignedTo: string | null; assignedName: string | null; note: string | null; botPaused: boolean; pinned: boolean };
  messages: Message[];
  client: ThreadClient | null;
  plans: Plan[];
  links: { label: string; url: string }[];
}

const FILTERS: { id: Filter; label: string }[] = [
  { id: "open", label: "À répondre" },
  { id: "mine", label: "Les miennes" },
  { id: "pinned", label: "📌 Épinglées" },
  { id: "hot", label: "🔥 Chauds" },
  { id: "all", label: "Toutes" },
  { id: "closed", label: "Terminées" },
];

const STAGE_CLASS: Record<ClientStage, string> = {
  inconnu: "bg-muted text-muted-foreground",
  a_activer: "bg-amber-500/20 text-amber-500",
  paiement_en_attente: "bg-red-500/20 text-red-500",
  essai: "bg-sky-500/20 text-sky-500",
  abonne: "bg-green-500/20 text-green-600",
  expire: "bg-orange-500/20 text-orange-500",
};

const EMOJIS = ["🙂", "😊", "👍", "🙏", "👋", "✅", "🏠", "🔑", "📍", "📞", "💰", "📸", "🕐", "🎉", "❤️", "👌"];
const LIST_REFRESH_MS = 10_000;
const THREAD_REFRESH_MS = 6_000;

type Panel = "replies" | "media" | "annonces" | "subscription" | "note" | null;

function initials(name: string | null, phone: string | null): string {
  const words = (name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length) return (words[0][0] + (words[1]?.[0] || "")).toUpperCase();
  return (phone || "").replace(/\D/g, "").slice(-2) || "?";
}

/** Texte d'un message, avec ses liens cliquables. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
      {parts.map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
            {part}
          </a>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </p>
  );
}

/** Coches d'un message envoyé : 1 grise = envoyé, 2 grises = reçu, 2 bleues = lu, horloge = en attente. */
function Ticks({ status }: { status: string | null }) {
  if (status === "failed") return <AlertTriangle className="h-3.5 w-3.5 text-red-500" aria-label="Échec de l'envoi" />;
  if (status === "pending") return <Clock className="h-3.5 w-3.5 opacity-60" aria-label="En attente" />;
  if (status === "read" || status === "played") return <CheckCheck className="h-3.5 w-3.5 text-sky-500" aria-label="Lu" />;
  if (status === "delivered") return <CheckCheck className="h-3.5 w-3.5 opacity-60" aria-label="Reçu" />;
  return <Check className="h-3.5 w-3.5 opacity-60" aria-label="Envoyé" />;
}

function Media({ message }: { message: Message }) {
  const { mediaKind, mediaUrl } = message;
  if (!mediaKind) return null;
  if (!mediaUrl) {
    const label = { image: "Photo", video: "Vidéo", audio: "Message vocal", document: "Document", sticker: "Autocollant" }[mediaKind];
    return <p className="text-xs italic opacity-70">{label} — fichier non récupéré (visible dans WhatsApp)</p>;
  }
  if (mediaKind === "image" || mediaKind === "sticker") {
    return (
      <a href={mediaUrl} target="_blank" rel="noopener noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mediaUrl} alt="Photo de la conversation" className={cn("rounded-md object-cover", mediaKind === "sticker" ? "max-h-32" : "max-h-72 w-full")} loading="lazy" />
      </a>
    );
  }
  if (mediaKind === "video") return <video src={mediaUrl} controls preload="metadata" className="max-h-72 w-full rounded-md" />;
  if (mediaKind === "audio") return <audio src={mediaUrl} controls preload="none" className="w-60 max-w-full" />;
  return (
    <a href={mediaUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm underline underline-offset-2">
      <Paperclip className="h-4 w-4" />
      {message.filename || "Document"}
    </a>
  );
}

function Bubble({ message, meId }: { message: Message; meId: string }) {
  const author = !message.fromMe ? null : message.automated ? "Automatique" : message.sentBy ? (message.sentBy === meId ? "Moi" : message.senderName || "Équipe") : "Depuis le téléphone";
  const time = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Libreville", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(message.sentAt));
  return (
    <div className={cn("flex", message.fromMe ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] space-y-1.5 rounded-2xl px-3 py-2 sm:max-w-[70%]",
          !message.fromMe && "rounded-bl-sm bg-muted text-foreground",
          message.fromMe && !message.automated && "rounded-br-sm bg-primary/15 text-foreground",
          message.fromMe && message.automated && "rounded-br-sm border border-dashed border-border bg-background text-muted-foreground"
        )}
      >
        {author && <p className="text-[11px] font-semibold opacity-70">{author}</p>}
        {message.quoted && <p className="border-l-2 border-border pl-2 text-xs italic opacity-70">{message.quoted}</p>}
        <Media message={message} />
        {message.text && <RichText text={message.text} />}
        <p className="flex items-center justify-end gap-1 text-[10px] opacity-60">
          {time}
          {message.fromMe && <Ticks status={message.status} />}
        </p>
      </div>
    </div>
  );
}

function ClientSummary({ client }: { client: ThreadClient }) {
  const c = client.criteria;
  const budget = c.prixMax ? `${c.prixMin ? `${formatPrice(c.prixMin)} – ` : "jusqu'à "}${formatPrice(c.prixMax)}` : c.prixMin ? `à partir de ${formatPrice(c.prixMin)}` : null;
  const parts = [
    [...c.typeOffre.map(getTypeOffreLabel), ...c.typeBien.map(getTypeBienLabel)].join(" · ") || null,
    budget,
    c.chambresMin ? `${c.chambresMin} ch. min` : null,
    c.quartiers.length ? c.quartiers.join(", ") : c.ville,
  ].filter(Boolean);
  return (
    <p className="truncate text-xs text-muted-foreground">
      Recherche : {parts.join(" · ") || "critères non précisés"} · {client.sends} annonce{client.sends > 1 ? "s" : ""} reçue{client.sends > 1 ? "s" : ""}
    </p>
  );
}

export default function MessageriePage() {
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ConversationItem[]>([]);
  const [counts, setCounts] = useState({ open: 0, mine: 0, pinned: 0 });
  const [me, setMe] = useState<{ id: string; name: string; isOwner: boolean } | null>(null);
  const [missing, setMissing] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [showEmojis, setShowEmojis] = useState(false);
  const [showLinks, setShowLinks] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [note, setNote] = useState("");
  const [replies, setReplies] = useState<QuickReply[]>([]);
  const [canEditReplies, setCanEditReplies] = useState(false);

  // Reprise d'historique : une fois par conversation et par session, pas à chaque ouverture.
  const synced = useRef(new Set<string>());
  const bottom = useRef<HTMLDivElement | null>(null);
  const lastCount = useRef(0);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const textarea = useRef<HTMLTextAreaElement | null>(null);

  const loadList = useCallback(async () => {
    try {
      // La recherche (nom, numéro) part dans un en-tête : pas de donnée personnelle dans l'adresse.
      const res = await fetch(`/api/inbox?filter=${filter}`, { cache: "no-store", headers: query ? { "x-inbox-search": encodeURIComponent(query) } : undefined });
      const data = await res.json();
      if (data.missing) {
        setMissing(data.error || "Messagerie non installée.");
        return;
      }
      if (!res.ok) return;
      setMissing("");
      setItems(data.conversations || []);
      setCounts(data.counts || { open: 0, mine: 0, pinned: 0 });
      setMe(data.me || null);
    } catch {
      // Réseau coupé un instant : la liste affichée reste, le prochain passage la rafraîchit.
    } finally {
      setListLoading(false);
    }
  }, [filter, query]);

  const loadThread = useCallback(async (id: string, options: { sync?: boolean; quiet?: boolean } = {}) => {
    if (!options.quiet) setThreadLoading(true);
    try {
      const res = await fetch(`/api/inbox/${id}${options.sync ? "?sync=1" : ""}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        if (!options.quiet) setNotice({ kind: "error", text: data.error || "Conversation illisible." });
        return;
      }
      // Réponse d'une conversation quittée entre-temps : ignorée.
      setThread((current) => (current && current.conversation.id !== id && options.quiet ? current : data));
    } catch {
      // Idem : on garde le fil affiché.
    } finally {
      if (!options.quiet) setThreadLoading(false);
    }
  }, []);

  // Liste : au changement de filtre ou de recherche (court délai de frappe), puis toutes les 10 s.
  useEffect(() => {
    const first = setTimeout(loadList, query ? 300 : 0);
    const timer = setInterval(loadList, LIST_REFRESH_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [loadList, query]);

  // Fil ouvert : toutes les 6 s.
  useEffect(() => {
    if (!selected) return;
    const sync = !synced.current.has(selected);
    synced.current.add(selected);
    lastCount.current = 0;
    loadThread(selected, { sync });
    const timer = setInterval(() => loadThread(selected, { quiet: true }), THREAD_REFRESH_MS);
    return () => clearInterval(timer);
  }, [selected, loadThread]);

  useEffect(() => {
    fetch("/api/inbox/quick-replies", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setReplies(data.replies || []);
        setCanEditReplies(data.canEdit === true);
      })
      .catch(() => {});
  }, []);

  // On descend au dernier message à l'ouverture et à chaque nouveau message, pas à chaque rafraîchissement.
  const messageCount = thread?.messages.length ?? 0;
  useEffect(() => {
    if (messageCount !== lastCount.current) {
      bottom.current?.scrollIntoView({ block: "end" });
      lastCount.current = messageCount;
    }
  }, [messageCount]);

  const threadId = thread?.conversation.id;
  const threadNote = thread?.conversation.note ?? "";
  useEffect(() => {
    setNote(threadNote);
    // Seulement au changement de conversation : ne pas écraser une note en cours de saisie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  const open = (id: string) => {
    setSelected(id);
    setThread(null);
    setDraft("");
    setPanel(null);
    setNotice(null);
    setShowEmojis(false);
    setShowLinks(false);
  };

  const refresh = useCallback(async () => {
    if (selected) await loadThread(selected, { quiet: true });
    await loadList();
  }, [selected, loadThread, loadList]);

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!selected) return;
    const res = await fetch(`/api/inbox/${selected}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setNotice({ kind: "error", text: data.error || "Action impossible." });
    await refresh();
  };

  const send = async (payload: { text: string; mediaUrl?: string; mediaKind?: string; file?: File }) => {
    if (!selected || sending) return false;
    setSending(true);
    setNotice(null);
    try {
      let res: Response;
      if (payload.file) {
        const form = new FormData();
        form.set("file", payload.file);
        form.set("text", payload.text);
        res = await fetch(`/api/inbox/${selected}/send`, { method: "POST", body: form });
      } else {
        res = await fetch(`/api/inbox/${selected}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "error", text: data.error || "Envoi impossible." });
        return false;
      }
      if (data.warning) setNotice({ kind: "info", text: data.warning });
      await refresh();
      return true;
    } catch {
      setNotice({ kind: "error", text: "Envoi impossible : connexion interrompue." });
      return false;
    } finally {
      setSending(false);
    }
  };

  const sendDraft = async () => {
    const text = draft.trim();
    if (!text) return;
    if (await send({ text })) setDraft("");
  };

  const insert = (text: string) => {
    setDraft((d) => (d && !/\s$/.test(d) ? `${d} ${text}` : `${d}${text}`));
    textarea.current?.focus();
  };

  const conv = thread?.conversation;
  const displayName = conv ? conv.name || formatPhoneDisplay(conv.phone) : "";
  const fill = useMemo(() => ({ name: conv?.name ?? thread?.client?.name ?? null, phone: conv?.phone ?? null }), [conv?.name, conv?.phone, thread?.client?.name]);

  if (missing) {
    return (
      <div className="mx-auto max-w-xl space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-6">
        <h1 className="text-lg font-semibold">Messagerie à installer</h1>
        <p className="text-sm">{missing}</p>
        <p className="text-sm text-muted-foreground">Ouvrez Supabase → SQL Editor, exécutez la section « MESSAGERIE » à la fin de supabase_schema.sql, puis rechargez cette page.</p>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-3rem)] overflow-hidden rounded-lg border border-border bg-card lg:h-[calc(100dvh-4rem)]">
      {/* Volet gauche : les conversations. Sur téléphone, un seul volet à la fois. */}
      <aside className={cn("w-full shrink-0 flex-col border-r border-border md:flex md:w-80 lg:w-96", selected ? "hidden" : "flex")}>
        <div className="space-y-3 border-b border-border p-3 pl-14 lg:pl-3">
          <div className="flex items-baseline justify-between gap-2">
            <h1 className="text-lg font-semibold">Messagerie</h1>
            <p className="text-xs text-muted-foreground">
              {counts.open} à répondre · {counts.mine} à vous · {counts.pinned} 📌
            </p>
          </div>
          <label className="relative block">
            <span className="sr-only">Rechercher une conversation</span>
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nom, numéro, message…" className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={cn("rounded-full px-2.5 py-1 text-xs font-medium transition-colors", filter === f.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {listLoading && <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Chargement…</p>}
          {!listLoading && !items.length && (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {query ? "Aucune conversation ne correspond." : filter === "open" ? "Rien n'attend de réponse." : "Aucune conversation ici."}
            </p>
          )}
          {items.map((c) => (
            <button key={c.id} onClick={() => open(c.id)} className={cn("flex w-full items-start gap-3 border-b border-border/60 px-3 py-3 text-left transition-colors hover:bg-accent", selected === c.id && "bg-accent")}>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">{initials(c.name, c.phone)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={cn("truncate text-sm", c.unread ? "font-semibold" : "font-medium")}>{c.name || formatPhoneDisplay(c.phone)}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{relativeTime(c.lastAt)}</span>
                </span>
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs text-muted-foreground">{c.preview || "—"}</span>
                  {c.unread > 0 && <span className="shrink-0 rounded-full bg-green-600 px-1.5 text-[11px] font-bold text-white" aria-label={`${c.unread} non lu${c.unread > 1 ? "s" : ""}`}>{c.unread}</span>}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5">
                  {c.stage !== "inconnu" && <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", STAGE_CLASS[c.stage])}>{STAGE_LABEL[c.stage]}</span>}
                  {c.assignedTo && <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", c.assignedTo === me?.id ? "bg-green-500/20 text-green-600" : "bg-muted text-muted-foreground")}>{c.assignedTo === me?.id ? "Moi" : c.assignedName || "Attribuée"}</span>}
                  {c.pinned && <Pin className="h-3 w-3 text-muted-foreground" aria-label="Épinglée" />}
                </span>
              </span>
            </button>
          ))}
        </div>
      </aside>

      {/* Volet droit : le fil. */}
      <section className={cn("min-w-0 flex-1 flex-col", selected ? "flex" : "hidden md:flex")}>
        {!selected && (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
            <MessageSquareText className="h-10 w-10" />
            <p className="text-sm">Choisissez une conversation pour la lire et y répondre.</p>
          </div>
        )}
        {selected && !conv && (
          <p className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            {threadLoading ? <><Loader2 className="h-4 w-4 animate-spin" /> Ouverture de la conversation…</> : "Conversation illisible."}
          </p>
        )}
        {selected && conv && thread && me && (
          <>
            <header className="space-y-2 border-b border-border p-3 pl-14 md:pl-3">
              <div className="flex items-start gap-2">
                <button onClick={() => setSelected(null)} className="mt-0.5 rounded-md p-1 hover:bg-accent md:hidden" aria-label="Retour à la liste">
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-semibold">{displayName}</span>
                    {thread.client && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STAGE_CLASS[thread.client.stage])}>{STAGE_LABEL[thread.client.stage]}</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatPhoneDisplay(conv.phone)}
                    {conv.assignedTo ? ` · suivie par ${conv.assignedTo === me.id ? "vous" : conv.assignedName || "un collègue"}` : " · sans responsable"}
                  </p>
                  {thread.client ? <ClientSummary client={thread.client} /> : <p className="text-xs text-muted-foreground">Aucune alerte enregistrée pour ce numéro.</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" onClick={() => act(conv.assignedTo === me.id ? "release" : "assign")}>
                  <UserCheck className="mr-1.5 h-4 w-4" />
                  {conv.assignedTo === me.id ? "Libérer" : "M'attribuer"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => act(conv.pinned ? "unpin" : "pin")} aria-pressed={conv.pinned}>
                  <Pin className="mr-1.5 h-4 w-4" />
                  {conv.pinned ? "Désépingler" : "Épingler"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => act(conv.botPaused ? "bot_resume" : "bot_pause")} title="Le robot d'accueil répond automatiquement aux messages. Il se tait 12 h après une réponse de l'équipe.">
                  <Bot className="mr-1.5 h-4 w-4" />
                  {conv.botPaused ? "Robot en pause — réactiver" : "Mettre le robot en pause"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => loadThread(conv.id, { sync: true })} title="Reprendre les 100 derniers messages depuis WhatsApp">
                  <RefreshCw className="mr-1.5 h-4 w-4" />
                  Resynchroniser
                </Button>
                <Button size="sm" variant={conv.status === "closed" ? "outline" : "default"} onClick={() => act(conv.status === "closed" ? "reopen" : "close")}>
                  {conv.status === "closed" ? "Rouvrir" : "Terminer"}
                </Button>
              </div>
              {conv.note && panel !== "note" && (
                <button onClick={() => setPanel("note")} className="block w-full rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-left text-xs">
                  <span className="font-semibold">Note interne :</span> {conv.note}
                </button>
              )}
            </header>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-background/40 p-3">
              {!thread.messages.length && <p className="p-6 text-center text-sm text-muted-foreground">Aucun message enregistré. « Resynchroniser » reprend l&apos;historique depuis WhatsApp.</p>}
              {thread.messages.map((m) => <Bubble key={m.id} message={m} meId={me.id} />)}
              <div ref={bottom} />
            </div>

            {notice && (
              <p role="status" className={cn("flex items-start justify-between gap-2 border-t px-3 py-2 text-sm", notice.kind === "error" ? "border-red-500/40 bg-red-500/10 text-red-600" : "border-sky-500/40 bg-sky-500/10")}>
                <span>{notice.text}</span>
                <button onClick={() => setNotice(null)} aria-label="Fermer le message"><X className="h-4 w-4" /></button>
              </p>
            )}

            {panel && (
              <div className="max-h-[45%] overflow-y-auto border-t border-border bg-background p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-semibold">
                    {{ replies: "Phrases rapides", media: "Médiathèque", annonces: "Envoyer des annonces", subscription: "Abonnement", note: "Note interne" }[panel]}
                  </p>
                  <button onClick={() => setPanel(null)} aria-label="Fermer le panneau" className="rounded-md p-1 hover:bg-accent"><X className="h-4 w-4" /></button>
                </div>
                {panel === "replies" && (
                  <QuickRepliesPanel
                    replies={replies}
                    canEdit={canEditReplies}
                    onChange={setReplies}
                    onInsert={(text) => {
                      // Une phrase rapide remplit le brouillon : la personne relit avant d'envoyer.
                      setDraft(fillQuickReply(text, fill));
                      setPanel(null);
                      textarea.current?.focus();
                    }}
                  />
                )}
                {panel === "media" && <MediaPanel sending={sending} caption={draft} onSend={async (item) => { if (await send({ text: draft.trim() || item.caption, mediaUrl: item.url, mediaKind: item.kind })) { setDraft(""); setPanel(null); } }} />}
                {panel === "annonces" && <AnnoncesPanel conversationId={conv.id} clientName={fill.name} onDone={refresh} />}
                {panel === "subscription" && <SubscriptionPanel conversationId={conv.id} client={thread.client} plans={thread.plans} signupLink={thread.links.find((l) => l.url.includes("/demande/"))?.url ?? null} onInsert={insert} onDone={refresh} />}
                {panel === "note" && (
                  <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                    <p className="text-xs font-semibold">Réservée à l&apos;équipe : cette note n&apos;est jamais envoyée au client.</p>
                    <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} placeholder="Ex. : rappeler jeudi, cherche pour sa sœur…" className="w-full rounded-md border border-input bg-background p-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
                    <Button size="sm" onClick={async () => { await act("note", { note }); setPanel(null); }}>Enregistrer la note</Button>
                  </div>
                )}
              </div>
            )}

            <footer className="space-y-2 border-t border-border p-3">
              <div className="flex flex-wrap gap-1.5">
                {([
                  ["replies", "Phrases rapides", Zap],
                  ["media", "Médiathèque", ImageIcon],
                  ["annonces", "Annonces", Building2],
                  ["subscription", "Abonnement", Wallet],
                  ["note", "Note interne", StickyNote],
                ] as const).map(([id, label, Icon]) => (
                  <button key={id} onClick={() => setPanel(panel === id ? null : id)} aria-pressed={panel === id} className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors", panel === id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}>
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>
              {showEmojis && (
                <div className="flex flex-wrap gap-1">
                  {EMOJIS.map((e) => <button key={e} onClick={() => insert(e)} className="rounded-md px-1.5 py-1 text-lg hover:bg-accent" aria-label={`Insérer ${e}`}>{e}</button>)}
                </div>
              )}
              {showLinks && (
                <div className="flex flex-wrap gap-1.5">
                  {thread.links.map((l) => (
                    <button key={l.url} onClick={() => { insert(l.url); setShowLinks(false); }} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-accent">{l.label}</button>
                  ))}
                </div>
              )}
              <div className="flex items-end gap-1.5">
                <button onClick={() => { setShowEmojis((v) => !v); setShowLinks(false); }} className="rounded-md p-2 text-muted-foreground hover:bg-accent" aria-label="Émojis" aria-pressed={showEmojis}><Smile className="h-5 w-5" /></button>
                <button onClick={() => { setShowLinks((v) => !v); setShowEmojis(false); }} className="rounded-md p-2 text-muted-foreground hover:bg-accent" aria-label="Insérer un lien" aria-pressed={showLinks}><Link2 className="h-5 w-5" /></button>
                <button onClick={() => fileInput.current?.click()} className="rounded-md p-2 text-muted-foreground hover:bg-accent" aria-label="Joindre une photo ou une vidéo" disabled={sending}><Paperclip className="h-5 w-5" /></button>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,video/mp4"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file && (await send({ text: draft.trim(), file }))) setDraft("");
                  }}
                />
                <label className="min-w-0 flex-1">
                  <span className="sr-only">Votre réponse</span>
                  <textarea
                    ref={textarea}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        sendDraft();
                      }
                    }}
                    rows={Math.min(6, Math.max(1, draft.split("\n").length))}
                    maxLength={4000}
                    placeholder={`Répondre à ${displayName}…`}
                    className="block max-h-40 w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </label>
                <Button onClick={sendDraft} disabled={sending || !draft.trim()} aria-label="Envoyer la réponse">
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </Button>
              </div>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
