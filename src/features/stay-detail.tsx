"use client";

import { useState, type FormEvent } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, House, ImageIcon, MapPin, Star } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CheckoutDialog, PriceDetails } from "./checkout";
import { amount, won } from "./checkout/format";
import { krwToDusd } from "./dusd";
import { getLocallyUnavailable } from "./checkout-service";
import { translateListing, type Listing } from "./listings";
import { useLanguage } from "./language";
import { offsetDay, StayCalendar } from "./stay-calendar";

const sections = [
  { id: "overview", name: "개요", en: "Overview" },
  { id: "photos", name: "사진", en: "Photos" },
  { id: "information", name: "숙소 정보", en: "Property details" },
  { id: "reservation", name: "예약", en: "Booking" },
] as const;

export function StayDetail({ listing, searchHref, initialPhoto, checkIn, checkOut, guests }: {
  listing: Listing;
  searchHref: string;
  initialPhoto: number;
  checkIn: string;
  checkOut: string;
  guests: number;
}) {
  const { language, text } = useLanguage();
  const display = translateListing(listing, language);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [arrival, setArrival] = useState(checkIn >= today && checkIn < "9999-12-31" ? checkIn : today);
  const [departure, setDeparture] = useState(checkOut > arrival ? checkOut : offsetDay(arrival, 1));
  const [party, setParty] = useState(Math.min(listing.guests, guests));
  const [calendarStep, setCalendarStep] = useState<"arrival" | "departure">("arrival");
  const [photo, setPhoto] = useState(initialPhoto);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [error, setError] = useState("");
  const [activeSection, setActiveSection] = useState<typeof sections[number]["id"]>(initialPhoto ? "photos" : "overview");
  const photos = [{ src: listing.image, alt: display.alt }, ...display.photos];
  const selected = photos[photo] ?? photos[0];
  const nights = Math.max(0, Math.round((Date.parse(departure) - Date.parse(arrival)) / 86_400_000)) || 0;

  function movePhoto(direction: number) {
    setPhoto((current) => (current + direction + photos.length) % photos.length);
  }

  function selectDate(date: string) {
    if (calendarStep === "departure" && date > arrival) {
      setDeparture(date);
      setCalendarStep("arrival");
    } else if (date < "9999-12-31") {
      setArrival(date);
      setDeparture(offsetDay(date, 1));
      setCalendarStep("departure");
    }
    setError("");
  }

  function checkAvailability(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (getLocallyUnavailable(arrival, departure).includes(listing.id)) {
      setError("soldOut");
      return;
    }
    setError("");
    setBookingOpen(true);
  }

  return (
    <main className="wrap detail-page">
      <nav className="directory-trail" aria-label={text("현재 위치", "Breadcrumb")}>
        <Link href="/"><House size={13} /> Dandi Trip</Link>
        <span aria-hidden="true">/</span><Link href={searchHref}>{text("부산 숙소", "Busan stays")}</Link>
        <span aria-hidden="true">/</span><span aria-current="page">{display.name}</span>
      </nav>

      <header className="detail-heading" id="overview">
        <p className="detail-area"><MapPin size={15} /> {display.city} · {display.district} · {display.categoryLabel}</p>
        <h1>{display.name}</h1>
        <div className="detail-facts">
          <span className="stay-rating" aria-label={text(`샘플 평점 ${listing.rating}`, `Sample rating ${listing.rating}`)}><Star size={19} fill="currentColor" /><strong>{listing.rating}</strong></span>
          <span>{display.details}</span><span className="stay-price"><strong>{won(listing.krw)}</strong> {text("/ 박", "/ night")}</span>
        </div>
      </header>

      <nav className="detail-nav" aria-label={text("숙소 상세 메뉴", "Property navigation")}>
        {sections.map(({ id, name, en }) =>
          <a key={id} href={`#${id}`} aria-current={activeSection === id ? "location" : undefined} onClick={() => setActiveSection(id)}>
            {text(name, en)}{id === "photos" && <span>{photos.length}</span>}
          </a>,
        )}
      </nav>

      <div className="detail-columns">
        <div className="detail-main">
          <section className="detail-gallery" id="photos" aria-label={text("숙소 사진", "Property photos")}>
            <div className="detail-photo">
              <button className="detail-photo-open" type="button" onClick={() => setPhotoOpen(true)} aria-label={text("숙소 사진 크게 보기", "Enlarge property photo")}>
                <Image src={selected.src} alt={selected.alt} fill priority sizes="(min-width: 1000px) 800px, 100vw" />
              </button>
              <Button className="photo-prev" variant="outline" size="icon" aria-label={text("이전 사진", "Previous photo")} onClick={() => movePhoto(-1)}><ChevronLeft /></Button>
              <Button className="photo-next" variant="outline" size="icon" aria-label={text("다음 사진", "Next photo")} onClick={() => movePhoto(1)}><ChevronRight /></Button>
              <span className="detail-photo-count"><ImageIcon size={14} /> {photo + 1} / {photos.length}</span>
            </div>
            <div className="detail-thumbs" aria-label={text("사진 선택", "Select a photo")}>
              {photos.map((item, index) => (
                <button key={item.src} type="button" aria-label={item.alt} aria-pressed={index === photo} onClick={() => setPhoto(index)}>
                  <Image src={item.src} alt="" fill sizes="110px" />
                </button>
              ))}
            </div>
            <p className="detail-photo-caption" aria-live="polite">{selected.alt}</p>
          </section>

          <section className="detail-section" aria-labelledby="description-title">
            <h2 id="description-title">{text("숙소 소개", "About this stay")}</h2>
            <p>{display.description}</p>
          </section>
          <section className="detail-section" id="information" aria-labelledby="information-title">
            <h2 id="information-title">{text("숙소 정보", "Property details")}</h2>
            <dl className="detail-data">
              <div><dt>{text("지역", "Location")}</dt><dd>{display.city} · {display.district}</dd></div>
              <div><dt>{text("숙소 유형", "Stay type")}</dt><dd>{display.categoryLabel}</dd></div>
              <div><dt>{text("공간", "Space")}</dt><dd>{display.details}</dd></div>
              <div><dt>{text("편의시설", "Amenities")}</dt><dd>{display.amenities.join(" · ")}</dd></div>
              <div><dt>{text("1박 요금", "Nightly rate")}</dt><dd>{won(listing.krw)} <span className="text-muted-foreground">(≈ {amount(krwToDusd(listing.krw))})</span></dd></div>
              <div><dt>{text("결제", "Payment")}</dt><dd>{text("Solana Devnet DUSD · 브라우저 지갑 또는 Solana Pay QR", "Solana Devnet DUSD · Browser wallet or Solana Pay QR")}</dd></div>
            </dl>
          </section>
        </div>

        <aside className="detail-booking" id="reservation" aria-labelledby="reservation-title">
          <h2 className="sidebar-heading booking-heading" id="reservation-title"><CalendarDays size={17} /> {text("숙박 예약", "Book this stay")}</h2>
          <form className="sidebar-fields" onSubmit={checkAvailability}>
            <span className="stay-price"><strong>{won(listing.krw)}</strong> {text("/ 박", "/ night")}</span>
            <StayCalendar today={today} checkIn={arrival} checkOut={departure} onSelect={selectDate} />
            <label className="sidebar-date"><span className="field-label">{text("체크인", "Check-in")}</span>
              <Input type="date" name="checkIn" required min={today} max="9999-12-30" value={arrival} onChange={(event) => {
                const date = event.target.value;
                setArrival(date);
                if (date && date >= departure && date < "9999-12-31") setDeparture(offsetDay(date, 1));
              }} />
            </label>
            <label className="sidebar-date"><span className="field-label">{text("체크아웃", "Check-out")}</span>
              <Input type="date" name="checkOut" required min={arrival && arrival < "9999-12-31" ? offsetDay(arrival, 1) : today} max="9999-12-31" value={departure} onChange={(event) => setDeparture(event.target.value)} />
            </label>
            <label className="sidebar-date"><span className="field-label">{text("인원", "Guests")}</span>
              <span className="styled-select"><select value={party} onChange={(event) => setParty(Number(event.target.value))}>
                {Array.from({ length: listing.guests }, (_, index) => <option key={index} value={index + 1}>{text(`${index + 1}명`, `${index + 1}`)}</option>)}
              </select><ChevronDown size={15} /></span>
            </label>
            {error && <p className="search-error" role="alert">{text("이 브라우저에서 이미 예약한 날짜예요. 다른 날짜를 선택해 주세요.", "These dates overlap a booking in this browser. Choose different dates.")}</p>}
            <Button type="submit" variant="highlight" className="booking-cta h-12 text-base">{text("예약하기", "Reserve")}</Button>
            <p className="detail-payment-note">{text("아직 결제되지 않아요", "You won't be charged yet")}</p>
            {nights > 0 ? <PriceDetails krw={listing.krw} nights={nights} className="border-t border-border pt-3" /> : null}
          </form>
        </aside>
      </div>

      <Dialog open={photoOpen} onOpenChange={setPhotoOpen}>
        <DialogContent className="max-w-4xl">
          <DialogHeader><DialogTitle>{text("숙소 사진", "Property photos")}</DialogTitle><DialogDescription>{selected.alt}</DialogDescription></DialogHeader>
          <div className="detail-photo-expanded"><Image src={selected.src} alt={selected.alt} fill sizes="860px" /></div>
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" onClick={() => movePhoto(-1)}>{text("이전 사진", "Previous photo")}</Button>
            <span aria-live="polite">{photo + 1} / {photos.length}</span>
            <Button variant="outline" onClick={() => movePhoto(1)}>{text("다음 사진", "Next photo")}</Button>
          </div>
        </DialogContent>
      </Dialog>
      {bookingOpen && <CheckoutDialog listing={listing} checkIn={arrival} checkOut={departure} guests={party} onClose={() => setBookingOpen(false)} />}
    </main>
  );
}
