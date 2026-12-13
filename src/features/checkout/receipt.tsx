"use client";

// Booking confirmation with the on-chain receipt link and a calendar download.
import { CalendarPlus, Check, ExternalLink, Sparkles } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { getAddOn } from "@/features/add-ons";
import { Button } from "@/components/ui/button";
import type { Reservation } from "@/features/checkout-service";
import { useLanguage } from "@/features/language";
import { listings, translateListing } from "@/features/listings";
import { explorerTxUrl } from "@/features/solana";
import { amount, bookingCode, bookingKrw, guestCount, locales, nightsLabel, shortAddress, won } from "./format";

function StatusRow({ label, status }: { label: string; status: string }) {
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-3">
      <span className="font-semibold">{label}</span>
      <span className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
        <span className="size-2.5 rounded-full bg-emerald-500" aria-hidden="true" />{status}
      </span>
    </li>
  );
}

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

      <ul className="grid divide-y divide-border border border-border bg-card" aria-label={text("예약 상태", "Booking status")}>
        <StatusRow label={name} status={text("예약 확정", "Confirmed")} />
        {order.addOns?.ids.map((id) => {
          const addOn = getAddOn(id);
          return <StatusRow key={id} label={`${addOn.icon} ${text(addOn.ko, addOn.en)}`} status={text("예약 접수", "Request received")} />;
        })}
        <StatusRow label={text("결제 상태", "Payment")} status={text(order.sponsored.mode === "escrow" ? "에스크로 입금 확인 · 정산 대기" : "온체인 결제 완료", order.sponsored.mode === "escrow" ? "Escrow funded · awaiting settlement" : "Paid on-chain")} />
        {order.signature ? (
          <li className="px-4 py-3">
            <a className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4" href={explorerTxUrl(order.signature)} target="_blank" rel="noreferrer">
              {text("Solana Explorer에서 거래 보기", "View transaction on Solana Explorer")} <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </li>
        ) : null}
      </ul>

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
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text(order.sponsored.mode === "escrow" ? "에스크로 입금액" : "결제 금액", order.sponsored.mode === "escrow" ? "Escrow deposit" : "Amount paid")}</dt><dd className="text-right font-bold tabular-nums">{won(bookingKrw(order))} <span className="font-normal text-muted-foreground">· {amount(order.total)}</span></dd></div>
          {order.addOns?.airportTimes ? (
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("공항 이동 시간", "Airport transfer times")}</dt>
              <dd className="text-right">{[
                order.addOns.airportTimes.pickupTime ? `${text("픽업", "Pickup")} ${order.addOns.airportTimes.pickupTime}` : null,
                order.addOns.airportTimes.sendingTime ? `${text("샌딩", "Drop-off")} ${order.addOns.airportTimes.sendingTime}` : null,
              ].filter(Boolean).join(" · ")}</dd></div>
          ) : null}
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("결제 방법", "Payment")}</dt><dd className="flex items-center gap-2">Solana Devnet · <Image src="/brand/usdc-token.svg" alt="" width={32} height={32} aria-hidden="true" /> USDC</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("네트워크 수수료", "Network fee")}</dt><dd>{text("0 · 단디트립 부담", "0 · covered by Dandi Trip")}</dd></div>
          {order.signature ? (
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("블록체인 영수증", "On-chain receipt")}</dt>
              <dd><a className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4" href={explorerTxUrl(order.signature)} target="_blank" rel="noreferrer">{shortAddress(order.signature)} <ExternalLink className="size-3" aria-hidden="true" /></a></dd></div>
          ) : null}
        </dl>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="outline" onClick={() => downloadCalendar(order, name)}><CalendarPlus aria-hidden="true" /> {text("캘린더에 추가", "Add to calendar")}</Button>
        <Button variant="outline" onClick={onDone}><Check aria-hidden="true" /> {text("완료", "Done")}</Button>
      </div>
      <div className="grid gap-2 border border-primary/40 bg-secondary p-4 text-center">
        <p className="text-sm font-semibold text-secondary-foreground">{text("숙박비는 에스크로에 보관돼요. 공항 이동·음식 주문·티케팅은 예약 뒤 견적을 확인하고 별도로 요청할 수 있어요.", "Your stay payment is held in escrow. Request airport rides, food or tickets after booking with a separate quote.")}</p>
        <Button asChild size="lg" variant="highlight" className="h-14 text-base">
          <Link href="/concierge/"><Sparkles aria-hidden="true" /> {text("단디 해주세요", "Dandi, help me")}</Link>
        </Button>
      </div>
      <p className="text-center text-xs text-muted-foreground">{text("이 예약은 상단의 '내 예약'에서 언제든 다시 볼 수 있어요. Solana Devnet 테스트 예약이에요.", "Find this booking any time under My bookings. This is a Solana Devnet test booking.")}</p>
    </div>
  );
}
