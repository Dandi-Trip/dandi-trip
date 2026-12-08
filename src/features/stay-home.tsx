"use client";

import { useState, type FormEvent } from "react";
import { ChevronDown, Info, MapPin, Search } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "./language";
import { listings, translateListing } from "./listings";
import { offsetDay } from "./stay-calendar";

function resultsHref(params: Record<string, string>) {
  return "/busan?" + new URLSearchParams(params);
}

export function StayHome() {
  const { language, text } = useLanguage();
  const router = useRouter();
  const [arrival, setArrival] = useState("");
  const [error, setError] = useState(false);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const checkIn = String(fields.get("checkIn") ?? "");
    const checkOut = String(fields.get("checkOut") ?? "");
    if ((checkIn || checkOut) && (!checkIn || !checkOut || checkOut <= checkIn)) {
      setError(true);
      event.currentTarget.querySelector<HTMLInputElement>(checkIn ? '[name="checkOut"]' : '[name="checkIn"]')?.focus();
      return;
    }
    const params = new URLSearchParams();
    for (const [key, value] of fields) if (typeof value === "string" && value.trim()) params.set(key, value.trim());
    router.push(params.size ? "/busan?" + params : "/busan");
  }

  return (
    <main>
      <section className="home-hero">
        <picture className="home-hero-photo">
          <source media="(max-width: 639px)" srcSet="/stays/busan-panorama-mobile.webp" />
          <Image src="/stays/busan-panorama.webp" alt="" fill sizes="100vw" loading="eager" fetchPriority="high" />
        </picture>
        <details className="home-photo-info">
          <summary aria-label={text("배너 사진 출처", "Banner photo credit")} title={text("배너 사진 출처", "Banner photo credit")}>
            <Info size={17} aria-hidden="true" />
          </summary>
          <a href="https://visitbusan.net/archive/dataSearch/view.nm?dataSid=METADATA004935">
            {text("광안대교 야경 · 부산광역시 권기학(2019) · 공공누리 제1유형", "Gwangan Bridge at night · Busan Metropolitan City / Kwon Gi-hak (2019) · KOGL Type 1")}
          </a>
        </details>
        <div className="home-hero-heading">
          <p><MapPin size={16} /> {text("대한민국 부산", "Busan, South Korea")}</p>
          <h1>{text("여행 숙소 검색·예약", "Find and book stays")} <span>{text("[부산부터 시작]", "[Starting in Busan]")}</span></h1>
        </div>
      </section>
      <div className="wrap home-search-wrap">
        <form className="home-search" onSubmit={search} aria-label={text("숙소 검색", "Find stays")}>
          <label><span>{text("지역 또는 숙소명", "Neighborhood or property")}</span>
            <Input name="q" placeholder={text("광안리, 영도, 해운대", "Gwangalli, Yeongdo, Haeundae")} maxLength={80} />
          </label>
          <label><span>{text("체크인", "Check-in")}</span>
            <Input type="date" name="checkIn" value={arrival} max="9999-12-30" onChange={(event) => { setArrival(event.target.value); setError(false); }} />
          </label>
          <label><span>{text("체크아웃", "Check-out")}</span>
            <Input type="date" name="checkOut" min={arrival && arrival < "9999-12-31" ? offsetDay(arrival, 1) : undefined} max="9999-12-31" onChange={() => setError(false)} />
          </label>
          <label><span>{text("인원", "Guests")}</span><span className="styled-select">
            <select name="guests" defaultValue="">
              {[1, 2, 3, 4].map((count) => <option key={count} value={count === 1 ? "" : count}>{text(`${count}명`, `${count} ${count === 1 ? "guest" : "guests"}`)}</option>)}
            </select><ChevronDown size={15} />
          </span></label>
          <Button type="submit" variant="highlight"><Search />{text("검색", "Search")}</Button>
        </form>
        {error && <p className="search-error mt-2" role="alert">{text("체크인과 체크아웃 날짜를 순서대로 선택해 주세요.", "Select a check-in date and a later check-out date.")}</p>}
      </div>

      <div className="wrap home-directory">
        <section aria-labelledby="area-title">
          <h2 id="area-title">{text("지역으로 검색", "Browse by area")}</h2>
          <Link className="home-city" href="/busan">
            <span className="home-city-photo"><Image src="/stays/busan.webp" alt="" fill sizes="155px" /></span>
            <span><strong>{text("부산", "Busan")}</strong><span>{text(`숙소 ${listings.length}곳`, `${listings.length} stays`)}</span></span>
            <span className="home-city-details">{text("부산 전체 보기", "View all Busan stays")}</span>
          </Link>
          <nav className="home-neighborhoods" aria-label={text("부산 내 지역", "Busan neighborhoods")}>
            {listings.map((listing) => <Link key={listing.id} href={resultsHref({ area: listing.city })}>
              {text(listing.city.replace("부산 ", ""), translateListing(listing, "en").city.split(",")[0])}
            </Link>)}
          </nav>
        </section>

        <section aria-labelledby="type-title">
          <h2 id="type-title">{text("숙소 유형으로 검색", "Browse by stay type")}</h2>
          <div className="home-categories">
            {listings.map((listing) => <Link key={listing.id} href={resultsHref({ type: listing.category })}>
              <span className="home-type-photo"><Image src={listing.image} alt="" fill sizes="(min-width: 720px) 32vw, 90vw" /></span>
              <strong>{translateListing(listing, language).categoryLabel}</strong>
            </Link>)}
          </div>
        </section>
      </div>
    </main>
  );
}
