export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          full_name: string | null;
          email: string | null;
          avatar_url: string | null;
          plan: "free" | "pro" | "enterprise";
          whatsapp_phone: string | null;
          rapidapi_key: string | null;
          kimi_api_key: string | null;
          whatsapp_phone_number_id: string | null;
          whatsapp_access_token: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          full_name?: string | null;
          email?: string | null;
          avatar_url?: string | null;
          plan?: "free" | "pro" | "enterprise";
          whatsapp_phone?: string | null;
          rapidapi_key?: string | null;
          kimi_api_key?: string | null;
          whatsapp_phone_number_id?: string | null;
          whatsapp_access_token?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string | null;
          email?: string | null;
          avatar_url?: string | null;
          plan?: "free" | "pro" | "enterprise";
          whatsapp_phone?: string | null;
          rapidapi_key?: string | null;
          kimi_api_key?: string | null;
          whatsapp_phone_number_id?: string | null;
          whatsapp_access_token?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      facebook_groups: {
        Row: {
          id: string;
          user_id: string;
          group_id: string;
          group_url: string;
          group_name: string;
          is_active: boolean;
          last_scraped_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          group_id: string;
          group_url: string;
          group_name: string;
          is_active?: boolean;
          last_scraped_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          group_id?: string;
          group_url?: string;
          group_name?: string;
          is_active?: boolean;
          last_scraped_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      annonces: {
        Row: {
          id: string;
          user_id: string;
          fb_post_id: string;
          fb_post_url: string | null;
          fb_group_id: string | null;
          fb_author_name: string | null;
          fb_author_id: string | null;
          fb_posted_at: string | null;
          raw_text: string;
          raw_images: string[];
          type_bien: string | null;
          type_offre: string | null;
          prix: number | null;
          devise: string;
          nb_pieces: number | null;
          nb_chambres: number | null;
          nb_salles_bain: number | null;
          superficie: number | null;
          meuble: boolean | null;
          quartier: string | null;
          ville: string | null;
          adresse_complete: string | null;
          telephone: string | null;
          whatsapp: string | null;
          email: string | null;
          ai_confidence: number | null;
          ai_summary: string | null;
          ai_is_real_estate: boolean;
          ai_tags: string[];
          status: "new" | "sent" | "archived" | "favorite";
          is_sent_whatsapp: boolean;
          sent_whatsapp_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          fb_post_id: string;
          fb_post_url?: string | null;
          fb_group_id?: string | null;
          fb_author_name?: string | null;
          fb_author_id?: string | null;
          fb_posted_at?: string | null;
          raw_text: string;
          raw_images?: string[];
          type_bien?: string | null;
          type_offre?: string | null;
          prix?: number | null;
          devise?: string;
          nb_pieces?: number | null;
          nb_chambres?: number | null;
          nb_salles_bain?: number | null;
          superficie?: number | null;
          meuble?: boolean | null;
          quartier?: string | null;
          ville?: string | null;
          adresse_complete?: string | null;
          telephone?: string | null;
          whatsapp?: string | null;
          email?: string | null;
          ai_confidence?: number | null;
          ai_summary?: string | null;
          ai_is_real_estate?: boolean;
          ai_tags?: string[];
          status?: "new" | "sent" | "archived" | "favorite";
          is_sent_whatsapp?: boolean;
          sent_whatsapp_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          fb_post_id?: string;
          fb_post_url?: string | null;
          fb_group_id?: string | null;
          fb_author_name?: string | null;
          fb_author_id?: string | null;
          fb_posted_at?: string | null;
          raw_text?: string;
          raw_images?: string[];
          type_bien?: string | null;
          type_offre?: string | null;
          prix?: number | null;
          devise?: string;
          nb_pieces?: number | null;
          nb_chambres?: number | null;
          nb_salles_bain?: number | null;
          superficie?: number | null;
          meuble?: boolean | null;
          quartier?: string | null;
          ville?: string | null;
          adresse_complete?: string | null;
          telephone?: string | null;
          whatsapp?: string | null;
          email?: string | null;
          ai_confidence?: number | null;
          ai_summary?: string | null;
          ai_is_real_estate?: boolean;
          ai_tags?: string[];
          status?: "new" | "sent" | "archived" | "favorite";
          is_sent_whatsapp?: boolean;
          sent_whatsapp_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      whatsapp_channels: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          phone_number: string;
          channel_type: "individual" | "group";
          is_active: boolean;
          filter_type_offre: string[];
          filter_type_bien: string[];
          filter_prix_min: number | null;
          filter_prix_max: number | null;
          filter_quartiers: string[];
          filter_ville: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          phone_number: string;
          channel_type?: "individual" | "group";
          is_active?: boolean;
          filter_type_offre?: string[];
          filter_type_bien?: string[];
          filter_prix_min?: number | null;
          filter_prix_max?: number | null;
          filter_quartiers?: string[];
          filter_ville?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          phone_number?: string;
          channel_type?: "individual" | "group";
          is_active?: boolean;
          filter_type_offre?: string[];
          filter_type_bien?: string[];
          filter_prix_min?: number | null;
          filter_prix_max?: number | null;
          filter_quartiers?: string[];
          filter_ville?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      whatsapp_logs: {
        Row: {
          id: string;
          user_id: string | null;
          annonce_id: string | null;
          channel_id: string | null;
          phone_number: string | null;
          message_id: string | null;
          status: "pending" | "sent" | "delivered" | "read" | "failed";
          error_message: string | null;
          sent_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          annonce_id?: string | null;
          channel_id?: string | null;
          phone_number?: string | null;
          message_id?: string | null;
          status?: "pending" | "sent" | "delivered" | "read" | "failed";
          error_message?: string | null;
          sent_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          annonce_id?: string | null;
          channel_id?: string | null;
          phone_number?: string | null;
          message_id?: string | null;
          status?: "pending" | "sent" | "delivered" | "read" | "failed";
          error_message?: string | null;
          sent_at?: string;
        };
      };
      scrape_logs: {
        Row: {
          id: string;
          user_id: string | null;
          fb_group_id: string | null;
          started_at: string;
          finished_at: string | null;
          posts_found: number;
          posts_new: number;
          posts_duplicate: number;
          posts_not_immo: number;
          status: "running" | "success" | "error";
          error_message: string | null;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          fb_group_id?: string | null;
          started_at?: string;
          finished_at?: string | null;
          posts_found?: number;
          posts_new?: number;
          posts_duplicate?: number;
          posts_not_immo?: number;
          status?: "running" | "success" | "error";
          error_message?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          fb_group_id?: string | null;
          started_at?: string;
          finished_at?: string | null;
          posts_found?: number;
          posts_new?: number;
          posts_duplicate?: number;
          posts_not_immo?: number;
          status?: "running" | "success" | "error";
          error_message?: string | null;
        };
      };
    };
    Views: {
      v_dashboard_stats: {
        Row: {
          user_id: string;
          total_annonces: number;
          nouvelles_24h: number;
          favoris: number;
          envoyees_whatsapp: number;
          prix_moyen_location: number | null;
          prix_moyen_vente: number | null;
        };
      };
    };
    Functions: Record<string, never>;
    Enums: Record<string, never>;
  };
}

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type FacebookGroup = Database["public"]["Tables"]["facebook_groups"]["Row"];
export type Annonce = Database["public"]["Tables"]["annonces"]["Row"];
export type WhatsAppChannel = Database["public"]["Tables"]["whatsapp_channels"]["Row"];
export type WhatsAppLog = Database["public"]["Tables"]["whatsapp_logs"]["Row"];
export type ScrapeLog = Database["public"]["Tables"]["scrape_logs"]["Row"];
export type DashboardStats = Database["public"]["Views"]["v_dashboard_stats"]["Row"];

// Client demand types
export interface ClientDemand {
  id: string;
  user_id: string;
  client_phone: string;
  /** Adresse e-mail (minuscules) : connexion par code. Absente des inscriptions d'avant l'e-mail. */
  client_email?: string | null;
  /** Date de rattachement de l'adresse par un ancien abonné, depuis la page de connexion. */
  email_linked_at?: string | null;
  client_name: string | null;
  is_active: boolean;
  filter_type_offre: string[];
  filter_type_bien: string[];
  filter_prix_min: number | null;
  filter_prix_max: number | null;
  filter_nb_chambres_min: number | null;
  filter_quartiers: string[];
  filter_ville: string;
  filter_meuble: boolean | null;
  // Préférences souples et réglages d'alerte : colonnes facultatives (ajoutées par migration).
  filter_climatise?: boolean | null;
  filter_parking?: boolean | null;
  filter_surface_min?: number | null;
  keywords_include?: string[] | null;
  keywords_exclude?: string[] | null;
  /** Point précis autour duquel chercher ; à défaut, le centre des quartiers préférés est utilisé. */
  geo_lat?: number | null;
  geo_lon?: number | null;
  /** Rayon de recherche en kilomètres (5 par défaut). */
  geo_radius_km?: number | null;
  /** Score minimal (0-100) pour un envoi automatique. */
  min_score?: number | null;
  alert_mode?: "immediate" | "digest" | null;
  max_alerts_per_day?: number | null;
  /** Plage silencieuse, en heures locales (Africa/Libreville). */
  quiet_start?: number | null;
  quiet_end?: number | null;
  /** Abonnement : fin de l'essai (inscriptions d'avant le 29/11/2026, sinon la date d'inscription) et fin de la période payée. */
  trial_ends_at?: string | null;
  paid_until?: string | null;
  expiry_notified_at?: string | null;
  access_token?: string | null;
  exigences: string | null;
  source: "chatbot" | "form" | "admin";
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatbotConversation {
  id: string;
  user_id: string;
  client_phone: string;
  conversation_state: string;
  context: Record<string, unknown>;
  last_interaction_at: string;
  created_at: string;
}

export interface Contributor {
  id: string;
  user_id: string;
  group_id: string;
  group_name: string | null;
  member_id: string;
  member_name: string;
  member_url: string;
  is_active: boolean;
  last_scraped_at: string | null;
  posts_found: number;
  annonces_created: number;
  created_at: string;
  updated_at: string;
}

export interface TikTokAccount {
  id: string;
  user_id: string;
  tiktok_handle: string;
  tiktok_url: string;
  sec_uid: string | null;
  is_active: boolean;
  last_scraped_at: string | null;
  posts_found: number;
  annonces_created: number;
  created_at: string;
  updated_at: string;
}

export interface ClientDemandSend {
  id: string;
  demand_id: string;
  annonce_id: string;
  sent_at: string;
  message_id: string | null;
  status: "sent" | "delivered" | "read" | "failed";
}
