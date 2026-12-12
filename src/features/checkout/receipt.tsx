"use client";

// Booking confirmation with the on-chain receipt link and a calendar download.
import { CalendarPlus, Check, ExternalLink } from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import type { Reservation } from "@/features/checkout-service";
import { useLanguage } from "@/features/language";
import { listings, translateListing } from "@/features/listings";
import { explorerTxUrl } from "@/features/solana";
import { amount, bookingCode, guestCount, locales, nightsLabel, shortAddress } from "./format";

function downloadCalendar(order: Reservation, name: string) {
  const day = (value: string) => value.replaceAll("-", "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Dandi Trip//Booking//KO", "BEGIN:VEVENT", `UID:${order.id}@danditrip`, `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${day(order.checkIn)}`, `DTEND;VALUE=DATE:${day(order.checkOut)}`, `SUMMARY:${name} · Dandi Trip`,
    `DESCRIPTION:${bookingCode(order.id)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const url = URL.createObjectURL(new Blob([body], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `dandi-trip-${bookingCode(order.id)}.ics`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function ReceiptView({ order, celebrate, onDone }: { order: Reservation; celebrate: boolean; onDone: () => void }) {
  const { language, text } = useLanguage();
  const listing = listings.find(({ id }) => id === order.listingId);
  const display = listing ? translateListing(listing, language) : undefined;
  const name = display?.name ?? text("숙소 예약", "Stay booking");

  return (
    <div className="grid gap-6">
      <div className="relative grid justify-items-center gap-3 overflow-hidden px-2 pt-4 text-center">
        {celebrate ? <span className="booking-confetti" aria-hidden="true">{Array.from({ length: 14 }, (_, index) => <i key={index} />)}</span> : null}
        <span className="booking-check grid size-16 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-8" strokeWidth={3} aria-hidden="true" /></span>
        <h2 className="text-2xl font-bold tracking-tight">{text("예약이 확정되었어요!", "You're booked!")}</h2>
        <p className="text-muted-foreground">{text(`${name}에서 만나요.`, `See you at ${name}.`)}</p>
        <p className="border border-border bg-secondary px-3 py-1 text-sm font-bold tracking-wider text-secondary-foreground">{text("예약 번호", "Booking no.")} {bookingCode(order.id)}</p>
      </div>

      <div className="grid gap-0 border border-border bg-card">
        {listing && display ? (
          <div className="flex gap-4 p-4">
            <Image src={listing.image} alt={display.alt} width={112} height={96} className="h-24 w-28 shrink-0 object-cover" />
            <div className="grid content-start gap-1">
              <span className="font-bold">{display.name}</span>
              <span className="text-sm text-muted-foreground">{display.city} · {display.district}</span>
              <span className="text-sm text-muted-foreground">{guestCount(order.guests, text)} · {nightsLabel(order.nights, text)}</span>
            </div>
          </div>
        ) : null}
        <div className="grid grid-cols-2 border-t border-border">
          <div className="grid gap-1 border-r border-border p-4"><span className="text-xs font-semibold text-muted-foreground">{text("체크인", "Check-in")}</span><span className="font-bold">{new Intl.DateTimeFormat(locales[language], { timeZone: "UTC", month: "short", day: "numeric", weekday: "short" }).format(new Date(order.checkIn))}</span></div>
          <div className="grid gap-1 p-4"><span className="text-xs font-semibold text-muted-foreground">{text("체크아웃", "Check-out")}</span><span className="font-bold">{new Intl.DateTimeFormat(locales[language], { timeZone: "UTC", month: "short", day: "numeric", weekday: "short" }).format(new Date(order.checkOut))}</span></div>
        </div>
        <dl className="grid gap-2 border-t border-border p-4 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("결제 금액", "Amount paid")}</dt><dd className="font-bold tabular-nums">{amount(order.total)}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("결제 방법", "Payment")}</dt><dd>Solana Devnet · DUSD</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("네트워크 수수료", "Network fee")}</dt><dd>{text("0 · 단디트립 부담", "0 · covered by Dandi Trip")}</dd></div>
          {order.sponsored.points > 0 ? (
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("적립 포인트", "Points earned")}</dt><dd className="font-semibold text-primary">+{order.sponsored.points.toLocaleString("ko-KR")}P <span className="text-xs font-normal text-muted-foreground">{text("· 상단 '포인트'에서 동백전 교환", "· exchange under Points")}</span></dd></div>
          ) : null}
          {order.signature ? (
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("블록체인 영수증", "On-chain receipt")}</dt>
              <dd><a className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4" href={explorerTxUrl(order.signature)} target="_blank" rel="noreferrer">{shortAddress(order.signature)} <ExternalLink className="size-3" aria-hidden="true" /></a></dd></div>
          ) : null}
        </dl>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="outline" onClick={() => downloadCalendar(order, name)}><CalendarPlus aria-hidden="true" /> {text("캘린더에 추가", "Add to calendar")}</Button>
        <Button onClick={onDone}><Check aria-hidden="true" /> {text("완료", "Done")}</Button>
      </div>
      <p className="text-center text-xs text-muted-foreground">{text("이 예약은 상단의 '내 예약'에서 언제든 다시 볼 수 있어요. Solana Devnet 테스트 예약이에요.", "Find this booking any time under My bookings. This is a Solana Devnet test booking.")}</p>
    </div>
  );
}
