"use client";

import { useState } from "react";
import { Ticket } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { BookingsDialog } from "./checkout";
import { StayTheme } from "./stay-theme";
import { WalletMenu } from "./wallet-menu";
import { useLanguage } from "./language";
import { DevnetFaucet } from "./devnet-faucet";
import { DandiPoints } from "./dandi-points";

export function SiteHeader() {
  const { language, setLanguage, text } = useLanguage();
  const [bookingsOpen, setBookingsOpen] = useState(false);
  return (
    <header className="site-header">
      <div className="wrap header-inner">
        <Link className="brand" aria-label={text("Dandi Trip 홈", "Dandi Trip home")} href="/">
          <span className="brand-icon"><Image src="/icon.png" width={44} height={44} alt="" /></span>
          <span className="brand-wordmark" aria-hidden="true" />
        </Link>
        <nav className="header-actions" aria-label={text("주 메뉴", "Main navigation")}>
          <Link href="/busan" className="browse-link">{text("숙소 둘러보기", "Browse stays")}</Link>
          <span className="language-switch" role="group" aria-label={text("언어", "Language")}>
            <button type="button" lang="ko" aria-pressed={language === "ko"} onClick={() => setLanguage("ko")}>한국어</button>
            <button type="button" lang="en" aria-pressed={language === "en"} onClick={() => setLanguage("en")}>English</button>
          </span>
          <StayTheme />
          <WalletMenu />
          <DevnetFaucet />
          <DandiPoints />
          <Button variant="outline" size="sm" onClick={() => setBookingsOpen(true)}><Ticket />{text("내 예약", "My bookings")}</Button>
        </nav>
      </div>
      <BookingsDialog open={bookingsOpen} onClose={() => setBookingsOpen(false)} />
    </header>
  );
}
