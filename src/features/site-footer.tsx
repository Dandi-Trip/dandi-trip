"use client";

import Image from "next/image";
import { useLanguage } from "./language";

export function SiteFooter() {
  const { text } = useLanguage();
  return (
    <footer className="site-footer">
      <section className="wrap app-banner" aria-labelledby="app-banner-heading">
        <div className="app-banner-panel">
          <div className="app-banner-copy">
            <div className="brand" role="img" aria-label="Dandi Trip">
              <span className="brand-icon"><Image src="/icon.png" width={44} height={44} alt="" /></span>
              <span className="brand-wordmark" aria-hidden="true" />
            </div>
            <h2 id="app-banner-heading">{text("다국어 지원 앱 설치하기", "Install the multilingual app")}</h2>
            <p>{text("한국어와 영어로 보는 모바일 앱 미리보기", "Mobile app preview in Korean and English")}</p>
          </div>
          <div className="app-banner-art">
            <Image
              src="/brand/dandi-trip-app-preview.webp"
              alt={text("부산 숙소 검색과 숙소 목록을 보여주는 두 개의 모바일 앱 시안", "Two mobile app mockups showing the Busan stay search and results")}
              fill
              sizes="(max-width: 639px) calc(100vw - 2rem), (max-width: 1248px) 58vw, 696px"
            />
          </div>
        </div>
      </section>
      <div className="footer-bar"><div className="wrap footer-inner"><span><Image src="/icon.png" width={21} height={21} alt="" /> Dandi Trip</span><span>{text("부산 해커톤 데모 · Solana Devnet", "Busan hackathon demo · Solana Devnet")}</span><a className="footer-credit" href="https://visitbusan.net/archive/dataSearch/view.nm?dataSid=METADATA004935">{text("배너 사진: 광안대교 야경 · 부산광역시 권기학(2019) · 공공누리 제1유형", "Banner photo: Gwangan Bridge at night · Busan Metropolitan City / Kwon Gi-hak (2019) · KOGL Type 1")}</a></div></div>
    </footer>
  );
}
