"use client";

// Price table and booking summary card, shared by the stay page and checkout.
import { CalendarDays, ShieldCheck, Sparkles, Users } from "lucide-react";
import Image from "next/image";
import { stayTotal } from "@/features/dusd";
import { pointsForNights } from "@/features/points";
import { useLanguage } from "@/features/language";
import { type Listing, translateListing } from "@/features/listings";
import { amount, dateRange, guestCount, nightsBetween, nightsLabel } from "./format";

export function PriceDetails({ nightly, nights, className = "" }: { nightly: number; nights: number; className?: string }) {
  const { text } = useLanguage();
  const subtotal = stayTotal(nightly, nights);

  return (
    <dl className={`grid gap-2 text-sm ${className}`}>
      <div className="flex justify-between gap-3"><dt className="underline decoration-dotted underline-offset-4">{amount(nightly)} × {nightsLabel(nights, text)}</dt><dd className="tabular-nums">{amount(subtotal)}</dd></div>
      <div className="flex justify-between gap-3"><dt>{text("게스트 서비스 수수료", "Guest service fee")}</dt><dd className="tabular-nums">{amount(0)}</dd></div>
      <div className="flex justify-between gap-3"><dt>{text("네트워크 수수료", "Network fee")}</dt><dd className="text-right"><span className="tabular-nums">{amount(0)}</span> <span className="text-xs text-muted-foreground">{text("· 단디트립 부담", "· covered by Dandi Trip")}</span></dd></div>
      <div className="mt-1 flex justify-between gap-3 border-t border-border pt-3 text-base font-bold"><dt>{text("총 합계", "Total")}</dt><dd className="tabular-nums">{amount(subtotal)}</dd></div>
      {nights > 0 && <div className="flex justify-between gap-3"><dt>{text("적립 포인트 · 동백전 교환", "Points · Dongbaekjeon")}</dt><dd className="font-semibold tabular-nums text-primary">+{pointsForNights(nights).toLocaleString("ko-KR")}P</dd></div>}
    </dl>
  );
}

export function SummaryCard({ listing, checkIn, checkOut, guests }: { listing: Listing; checkIn: string; checkOut: string; guests: number }) {
  const { language, text } = useLanguage();
  const display = translateListing(listing, language);
  const nights = nightsBetween(checkIn, checkOut);

  return (
    <div className="grid gap-4 border border-border bg-card p-5 shadow-[var(--frame-shadow)]">
      <div className="flex gap-4">
        <Image src={listing.image} alt={display.alt} width={120} height={104} className="h-[104px] w-[120px] shrink-0 object-cover" />
        <div className="grid content-start gap-1">
          <span className="text-xs text-muted-foreground">{display.city} · {display.categoryLabel}</span>
          <span className="font-bold leading-snug">{display.name}</span>
          <span className="flex items-center gap-1 text-sm"><Sparkles className="size-3.5 text-primary" aria-hidden="true" /> {listing.rating} <span className="text-muted-foreground">· {display.details}</span></span>
        </div>
      </div>
      <div className="grid gap-1 border-t border-border pt-4 text-sm">
        <p className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" aria-hidden="true" /> {dateRange(checkIn, checkOut, language)} · {nightsLabel(nights, text)}</p>
        <p className="flex items-center gap-2"><Users className="size-4 text-primary" aria-hidden="true" /> {guestCount(guests, text)}</p>
      </div>
      <div className="grid gap-3 border-t border-border pt-4">
        <h3 className="font-bold">{text("요금 세부정보", "Price details")}</h3>
        <PriceDetails nightly={listing.price} nights={nights} />
      </div>
      <p className="flex items-center gap-2 bg-secondary px-3 py-2 text-xs font-semibold text-secondary-foreground"><ShieldCheck className="size-4 shrink-0" aria-hidden="true" /> {text("블록체인에서 결제가 확정되는 즉시 예약이 확정돼요", "Your booking is confirmed as soon as the payment is final on Solana")}</p>
    </div>
  );
}
