import type { Metadata } from "next";
import { LanguageProvider } from "@/features/language";
import { SiteFooter } from "@/features/site-footer";
import { SiteHeader } from "@/features/site-header";
import { EscrowHost } from "@/features/escrow-host";
import { DevnetWalletProvider } from "@/features/wallet-session";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dandi Trip",
  description: "광안리, 영도, 해운대의 숙소를 둘러보고 Solana Devnet DUSD로 테스트 예약하세요.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body><LanguageProvider><DevnetWalletProvider><SiteHeader />{children}<SiteFooter /><EscrowHost /></DevnetWalletProvider></LanguageProvider></body></html>;
}
