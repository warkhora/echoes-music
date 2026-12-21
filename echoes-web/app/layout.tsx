import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const description =
  "A calm, fast desktop player for your Spotify music, with time-synced lyrics, Smart Shuffle, and favorites and playlists that sync between your computers. Free for Windows, macOS and Linux.";

export const metadata: Metadata = {
  title: "Echoes Music: a calmer way to play your music",
  description,
  openGraph: {
    title: "Echoes Music",
    description,
    type: "website",
  },
  twitter: { card: "summary", title: "Echoes Music", description },
};

export const viewport: Viewport = {
  themeColor: "#08090c",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
