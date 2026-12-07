"use client";

import Image from "next/image";
import { Waves } from "lucide-react";
import { useLanguage } from "./language";

export function SiteFooter() {
  const { language, text } = useLanguage();
  return (
    <footer className="site-footer">
      <div className="wrap app-banner">
        <Image src={`/stays/app-banner-${language}.webp`} alt={text("다국어 지원 앱 설치하기 · Dandi Trip 한국어와 영어 앱 콘셉트 이미지", "Install the multilingual app · Dandi Trip Korean and English app concept image")} width={1180} height={393} sizes="(min-width: 1248px) 1180px, 100vw" />
      </div>
      <div className="footer-bar"><div className="wrap footer-inner"><span><Waves size={19} /> Dandi Trip</span><span>{text("부산 해커톤 데모 · Solana Devnet", "Busan hackathon demo · Solana Devnet")}</span></div></div>
    </footer>
  );
}
