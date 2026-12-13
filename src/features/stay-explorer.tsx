"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarDays, ChevronDown, Compass, Heart, House, MapPin, Search, Star, Waves } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckoutDialog } from "./checkout";
import { won } from "./checkout/format";
import { getLocallyUnavailable, observePayment } from "./checkout-service";
import { categories, englishAreas, englishCategories, listings, translateListing, type Category, type Listing } from "./listings";
import { useLanguage } from "./language";
import { offsetDay, parseStayDate, StayCalendar, utcDay } from "./stay-calendar";

type SearchFields = { area: string; checkIn: string; checkOut: string; guests: string; q: string };
type CalendarDay = { date: string; unavailable: string[] };
type SearchOrder = "recommended" | "rating" | "price";
type CheckoutSelection = { listing: Listing; checkIn: string; checkOut: string };
const dayTitle = new Intl.DateTimeFormat("ko-KR", { timeZone: "UTC", month: "numeric", day: "numeric", weekday: "short" });
const englishDayTitle = new Intl.DateTimeFormat("en", { timeZone: "UTC", month: "short", day: "numeric", weekday: "short" });
const weekdayKo = new Intl.DateTimeFormat("ko", { timeZone: "UTC", weekday: "short" });
const weekdayEn = new Intl.DateTimeFormat("en", { timeZone: "UTC", weekday: "short" });
const compactDay = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "numeric", day: "numeric" });

const emptySearch = { area: "", checkIn: "", checkOut: "", guests: "1", q: "" };
const areas = ["부산 광안리", "부산 영도", "부산 해운대"];
const categoryIcons = { 전체: Compass, 오션뷰: Waves, 독채: House, "도심 스테이": MapPin };

function calendarDate() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function readSearch() {
  const params = new URLSearchParams(location.search);
  const area = params.get("area") ?? "";
  const checkIn = parseStayDate(params.get("checkIn"));
  const checkOut = parseStayDate(params.get("checkOut"));
  const guests = params.get("guests") ?? "1";
  return {
    q: (params.get("q") ?? "").slice(0, 80),
    area: areas.includes(area) ? area : "",
    checkIn,
    checkOut,
    guests: ["1", "2", "3", "4"].includes(guests) ? guests : "1",
  };
}

export function StayExplorer() {
  const { language, text } = useLanguage();
  const [fields, setFields] = useState<SearchFields>(emptySearch);
  const [applied, setApplied] = useState<SearchFields>(emptySearch);
  const [category, setCategory] = useState<Category>("전체");
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [checkout, setCheckout] = useState<CheckoutSelection>();
  const [sort, setSort] = useState<SearchOrder>("recommended");
  const [calendar, setCalendar] = useState<CalendarDay[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [savedOnly, setSavedOnly] = useState(false);
  const [formError, setFormError] = useState("");
  const resultsTitle = useRef<HTMLHeadingElement>(null);
  const [today, setToday] = useState("");

  useEffect(() => {
    function updateFromUrl() {
      const current = readSearch();
      setFields(current);
      setApplied(current);
      const type = categories.find((item) => item === new URLSearchParams(location.search).get("type"));
      setCategory(type ?? "전체");
    }
    updateFromUrl();
    setToday(calendarDate());
    try {
      const ids: unknown = JSON.parse(localStorage.getItem("pado-favorites") ?? "[]");
      if (Array.isArray(ids)) setSaved(listings.filter((listing) => ids.includes(listing.id)).map((listing) => listing.id));
    } catch {
      // Browsing stays works without persistent storage.
    }
    window.addEventListener("popstate", updateFromUrl);
    return () => window.removeEventListener("popstate", updateFromUrl);
  }, []);

  const datesSelected = Boolean(applied.checkIn && applied.checkOut > applied.checkIn);
  const stripStart = applied.checkIn >= today && applied.checkIn <= "9999-12-24" ? applied.checkIn : today;

  useEffect(() => {
    if (!stripStart) return;
    return observePayment(() => {
      setUnavailable(datesSelected ? getLocallyUnavailable(applied.checkIn, applied.checkOut) : []);
      setCalendar(Array.from({ length: 7 }, (_, index) => {
        const date = offsetDay(stripStart, index);
        return { date, unavailable: getLocallyUnavailable(date, offsetDay(date, 1)) };
      }));
    });
  }, [applied.checkIn, applied.checkOut, datesSelected, stripStart]);

  const searchTerm = applied.q.toLocaleLowerCase();
  const visible = listings.filter((item) =>
    (!applied.area || item.city === applied.area)
    && (!searchTerm || [item, translateListing(item, "en")].some((entry) =>
      [entry.city, entry.name, entry.district, entry.category, englishCategories[entry.category]].some((value) => value.toLocaleLowerCase().includes(searchTerm))))
    && Number(applied.guests) <= item.guests
    && (category === "전체" || item.category === category)
    && (!savedOnly || saved.includes(item.id))
    && !unavailable.includes(item.id)
  );
  if (sort === "rating") visible.sort((first, second) => Number(second.rating) - Number(first.rating));
  if (sort === "price") visible.sort((first, second) => first.krw - second.krw);

  function selectDate(value: string) {
    if (!fields.checkIn || fields.checkOut || value <= fields.checkIn) {
      setFields({ ...fields, checkIn: value, checkOut: "" });
    } else {
      setFields({ ...fields, checkOut: value });
    }
  }

  function bookListing(listing: Listing, date?: string) {
    setCheckout({ listing, checkIn: date ?? applied.checkIn, checkOut: date ? offsetDay(date, 1) : applied.checkOut });
  }

  function detailHref(listing: Listing, photo?: number) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(applied)) {
      if (value && (key !== "guests" || value !== "1")) params.set(key, value);
    }
    if (category !== "전체") params.set("type", category);
    if (photo !== undefined) params.set("photo", String(photo));
    return `/stays/${listing.id}${params.size ? "?" + params : ""}`;
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (Boolean(fields.checkIn) !== Boolean(fields.checkOut) || (fields.checkIn && fields.checkOut <= fields.checkIn)) {
      setFormError("invalidDates");
      const name = fields.checkIn ? "checkOut" : "checkIn";
      event.currentTarget.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.focus();
      return;
    }
    setFormError("");
    setApplied(fields);
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(fields)) {
      if (value && (name !== "guests" || value !== "1")) params.set(name, value);
    }
    if (category !== "전체") params.set("type", category);
    const nextPath = params.size ? "/busan/?" + params : "/busan/";
    if (nextPath !== location.pathname + location.search) history.pushState(null, "", nextPath);
    resultsTitle.current?.focus();
  }

  function toggleFavorite(id: string) {
    const next = saved.includes(id) ? saved.filter((value) => value !== id) : [...saved, id];
    setSaved(next);
    try {
      localStorage.setItem("pado-favorites", JSON.stringify(next));
    } catch {
      // Favorites remain available for the current visit.
    }
  }

  return (
    <>
      <main className="wrap directory">
        <div className="directory-trail"><a href="/"><House size={13} /> Dandi Trip</a><span aria-hidden="true">/</span><span aria-current="page">{text("부산 숙소", "Busan stays")}</span></div>
        <div className="directory-columns">
          <aside className="search-panel" aria-label={text("숙소 검색 조건", "Stay search filters")}>
            <form onSubmit={applySearch} aria-label={text("숙소 검색", "Stay search")}>
              <section className="sidebar-card">
                <h2 className="sidebar-heading"><MapPin size={17} /> {text("지역과 숙소 유형", "Location and stay type")}</h2>
                <div className="sidebar-fields">
                  <label className="field-label" htmlFor="area">{text("지역", "Location")}</label>
                  <span className="styled-select">
                    <select id="area" name="area" value={fields.area} onChange={(event) => setFields({ ...fields, area: event.target.value })}>
                      <option value="">{text("부산 전체", "All of Busan")}</option>
                      {areas.map((area) => <option key={area} value={area}>{text(area.replace("부산 ", ""), englishAreas[area].split(",")[0])}</option>)}
                    </select>
                    <ChevronDown size={15} />
                  </span>
                  <label>
                    <span className="field-label">{text("숙소 검색어", "Search keywords")}</span>
                    <Input name="q" value={fields.q} maxLength={80} onChange={(event) => setFields({ ...fields, q: event.target.value })} />
                  </label>
                  <fieldset className="sidebar-categories">
                    <legend className="field-label">{text("숙소 유형", "Stay type")}</legend>
                    {categories.map((value) => {
                      const Icon = categoryIcons[value];
                      return <Button key={value} variant={category === value ? "secondary" : "ghost"} size="sm" aria-pressed={category === value} className="category-option" onClick={() => setCategory(value)}><Icon />{text(value, englishCategories[value])}</Button>;
                    })}
                  </fieldset>
                </div>
              </section>
              <section className="sidebar-card">
                <h2 className="sidebar-heading booking-heading"><CalendarDays size={17} /> {text("예약 가능 날짜", "Available dates")}</h2>
                <div className="sidebar-fields">
                  {today && <StayCalendar today={today} checkIn={fields.checkIn} checkOut={fields.checkOut} onSelect={selectDate} />}
                  <label className="sidebar-date"><span className="field-label">{text("체크인", "Check-in")}</span><Input type="date" name="checkIn" min={today} max="9999-12-30" value={fields.checkIn} onChange={(event) => setFields({ ...fields, checkIn: event.target.value })} /></label>
                  <label className="sidebar-date"><span className="field-label">{text("체크아웃", "Check-out")}</span><Input type="date" name="checkOut" min={fields.checkIn && fields.checkIn < "9999-12-31" ? offsetDay(fields.checkIn, 1) : today} max="9999-12-31" value={fields.checkOut} onChange={(event) => setFields({ ...fields, checkOut: event.target.value })} /></label>
                  <label className="sidebar-date"><span className="field-label">{text("인원", "Guests")}</span><span className="styled-select"><select name="guests" value={fields.guests} onChange={(event) => setFields({ ...fields, guests: event.target.value })}>
                    {[1, 2, 3, 4].map((guests) => <option key={guests} value={guests}>{text(`${guests}명`, `${guests}`)}</option>)}
                  </select><ChevronDown size={15} /></span></label>
                  {formError && <p className="search-error" role="alert">{text("체크인과 체크아웃 날짜를 순서대로 선택해 주세요.", "Select a check-in date and a later check-out date.")}</p>}
                  <Button className="search-submit w-full" type="submit" variant="highlight"><Search />{text("숙소 찾기", "Find stays")}</Button>
                </div>
              </section>
            </form>
          </aside>

          <section className="results" id="stays" aria-labelledby="results-title">
            <div className="results-banner">
              <Image src="/stays/busan.webp" alt="" fill sizes="(min-width: 920px) 900px, 100vw" priority />
              <div>
                <h1 id="results-title" ref={resultsTitle} tabIndex={-1}>{applied.area ? text(`${applied.area.replace("부산 ", "")} 숙소`, `Stays in ${englishAreas[applied.area].split(",")[0]}`) : text("부산의 숙소", "Stays in Busan")}</h1>
                <p>{text("광안리 · 영도 · 해운대", "Gwangalli · Yeongdo · Haeundae")}</p>
              </div>
              <span className="banner-label">Solana Devnet USDC</span>
            </div>
            <div className="results-tools">
              <fieldset className="sort-buttons">
                <legend className="sr-only">{text("숙소 정렬", "Sort stays")}</legend>
                <Button variant={sort === "recommended" ? "secondary" : "ghost"} size="sm" aria-pressed={sort === "recommended"} onClick={() => setSort("recommended")}>{text("추천순", "Recommended")}</Button>
                <Button variant={sort === "rating" ? "secondary" : "ghost"} size="sm" aria-pressed={sort === "rating"} onClick={() => setSort("rating")}>{text("평점순", "Top rated")}</Button>
                <Button variant={sort === "price" ? "secondary" : "ghost"} size="sm" aria-pressed={sort === "price"} onClick={() => setSort("price")}>{text("낮은 요금순", "Lowest price")}</Button>
              </fieldset>
              <Button variant={savedOnly ? "secondary" : "ghost"} size="sm" aria-pressed={savedOnly} onClick={() => setSavedOnly(!savedOnly)}><Heart className="size-4" fill={savedOnly ? "currentColor" : "none"} />{text("저장한 숙소", "Saved stays")}</Button>
            </div>
            <p className="results-meta" aria-live="polite">
              <strong>{text(`숙소 ${visible.length}곳`, `${visible.length} ${visible.length === 1 ? "stay" : "stays"}`)}</strong>
              {(applied.area || datesSelected || applied.q) && <span>{[text(applied.area, englishAreas[applied.area] ?? ""), applied.q, datesSelected ? `${applied.checkIn} ~ ${applied.checkOut}` : ""].filter(Boolean).join(" · ")}</span>}
              <span className="results-demo">{text("해커톤 샘플 숙소", "Sample hackathon stays")}</span>
            </p>

            {visible.length ? (
              <div className="stay-list">
                {visible.map((listing) => {
                  const display = translateListing(listing, language);
                  return (
                  <article className="stay-card" key={listing.id}>
                    <div className="listing-body">
                      <div className="listing-media">
                        <Link className="stay-photo" href={detailHref(listing)} aria-label={text(`${display.name} 상세 보기`, `View ${display.name}`)}>
                          <Image src={listing.image} alt={display.alt} fill sizes="(min-width: 920px) 236px, (min-width: 565px) 190px, 95vw" />
                        </Link>
                        <div className="listing-thumbs">
                          {display.photos.map((photo, index) => <Link key={photo.src} href={detailHref(listing, index + 1)} aria-label={photo.alt}><Image src={photo.src} alt="" fill sizes="130px" /></Link>)}
                        </div>
                        <Button variant="ghost" size="icon" className="favorite" aria-label={text(`${display.name} 저장`, `Save ${display.name}`)} aria-pressed={saved.includes(listing.id)} onClick={() => toggleFavorite(listing.id)}>
                          <Heart className="size-[18px]" fill={saved.includes(listing.id) ? "currentColor" : "none"} />
                        </Button>
                      </div>
                      <div className="stay-info">
                        <div className="stay-location"><MapPin size={14} />{display.city} · {display.categoryLabel}</div>
                        <h2><Link className="stay-name" href={detailHref(listing)}>{display.name}</Link></h2>
                        <p className="listing-description">{display.description}</p>
                        <div className="listing-facts">
                          <span className="stay-rating" aria-label={text(`샘플 평점 ${listing.rating}`, `Sample rating ${listing.rating}`)}><Star size={16} fill="currentColor" /> <strong>{listing.rating}</strong></span>
                          <span>{display.details}</span>
                        </div>
                        <div className="listing-amenities">{display.amenities.map((amenity) => <span key={amenity}>{amenity}</span>)}</div>
                      </div>
                    </div>
                    <div className="listing-booking">
                      <div className="stay-price listing-rate"><span>{text("1박 요금", "Nightly rate")}</span><strong>{won(listing.krw)}</strong></div>
                      <div className="listing-dates" aria-label={text(`${display.name} 이번 주 예약 가능 날짜`, `Available dates for ${display.name}`)}>
                        {Array.from({ length: 7 }, (_, index) => {
                          const result = calendar[index];
                          if (!result) return <Button key={index} variant="outline" size="sm" className="listing-date" disabled>–</Button>;
                          const date = result.date;
                          const day = utcDay(date);
                          const available = !result.unavailable.includes(listing.id);
                          return <Button key={date} variant="outline" size="sm" className="listing-date" data-weekend={day.getUTCDay() === 0 || day.getUTCDay() === 6 || undefined} aria-label={`${(language === "ko" ? dayTitle : englishDayTitle).format(day)} ${available ? text("1박 예약", "Book one night") : text("이 브라우저에 예약됨", "Booked in this browser")}`} disabled={!available} onClick={() => bookListing(listing, date)}>{compactDay.format(day)} ({(language === "ko" ? weekdayKo : weekdayEn).format(day)})</Button>;
                        })}
                      </div>
                      <Button size="sm" variant="highlight" className="book-button" aria-label={text(`${display.name} 바로 예약`, `Book ${display.name}`)} onClick={() => bookListing(listing)}>{text("예약하기", "Book")}</Button>
                    </div>
                  </article>
                ); })}
              </div>
            ) : <div className="empty-state">{savedOnly ? text("이 조건에 맞는 저장 숙소가 없어요.", "No saved stays match these filters.") : text("선택한 조건에 맞는 숙소가 없어요.", "No stays match these filters.")}</div>}
          </section>
        </div>
      </main>

      {checkout && <CheckoutDialog listing={checkout.listing} checkIn={checkout.checkIn} checkOut={checkout.checkOut} guests={Number(applied.guests)} onClose={() => setCheckout(undefined)} />}
    </>
  );
}
