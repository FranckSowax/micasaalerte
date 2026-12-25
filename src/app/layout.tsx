import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Mi Casa Gabon - Suivi intelligent d'annonces immobilières",
  description:
    "Surveillance automatique des annonces Facebook et TikTok, analyse IA et notifications sur votre téléphone pour l'immobilier au Gabon.",
  metadataBase: new URL("https://www.micasagabon.com"),
  // Aperçu affiché quand le lien est partagé sur WhatsApp ou Facebook.
  openGraph: {
    title: "Mi Casa Gabon : votre prochain logement, avant les autres",
    description: "Les annonces Facebook et TikTok qui correspondent à votre budget, en notification. 1 000 FCFA la semaine.",
    siteName: "Mi Casa Gabon",
    locale: "fr_FR",
    type: "website",
    images: [{ url: "/video/micasa-gabon-16x9.jpg", width: 1280, height: 720 }],
  },
  icons: {
    icon: [
      { url: "/icon-64.png", sizes: "64x64", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="fr" className="dark">
      <body className={inter.className}>{children}</body>
    </html>
  );
}
