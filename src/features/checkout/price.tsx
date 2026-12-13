"use client";

// Price table and booking summary card, shared by the stay page and checkout. Prices are in KRW and
// paid in USDC at the demo's fixed rate.
import { CalendarDays, ShieldCheck, Sparkles, Users } from "lucide-react";
import Image from "next/image";
import { addOnKrw, getAddOn, type AddOnId } from "@/features/add-ons";
import { checkoutUnits, DUSD_UNITS, KRW_PER_DUSD } from "@/features/dusd";
import { useLanguage } from "@/features/language";
import { type Listing, translateListing } from "@/features/listings";
import { amount, dateRange, guestCount, nightsBetween, nightsLabel, won } from "./format";

export function PriceDetails({ krw, nights, addOns = [], className = "" }: { krw: number; nights: number; addOns?: readonly AddOnId[]; className?: string }) {
  const { text } = useLanguage();
  const stay = krw * nights;
  const total = stay + addOnKrw(addOns);
  const dusd = checkoutUnits(stay, addOnKrw(addOns)).total / DUSD_UNITS;

  return (
    <dl className={`grid gap-2 text-sm ${className}`}>
      <div className="flex justify-between gap-3"><dt className="underline decoration-dotted underline-offset-4">{won(krw)} × {nightsLabel(nights, text)}</dt><dd className="tabular-nums">{won(stay)}</dd></div>
      {addOns.map((id) => {
        const addOn = getAddOn(id);
        return <div key={id} className="flex justify-between gap-3"><dt>{addOn.icon} {text(addOn.ko, addOn.en)}</dt><dd className="tabular-nums">{won(addOn.krw)}</dd></div>;
      })}
      <div className="flex justify-between gap-3"><dt>{text("게스트 플랫폼 수수료", "Guest platform fee")}</dt><dd className="tabular-nums">{won(0)}</dd></div>
      <div className="flex justify-between gap-3"><dt>{text("네트워크 수수료", "Network fee")}</dt><dd className="text-right"><span className="tabular-nums">{won(0)}</span> <span className="text-xs text-muted-foreground">{text("· 단디트립 부담", "· covered by Dandi Trip")}</span></dd></div>
      <div className="mt-1 flex justify-between gap-3 border-t border-border pt-3 text-base font-bold"><dt>{text("총 결제금액", "Total")}</dt><dd className="tabular-nums">{won(total)}</dd></div>
      <div className="flex justify-between gap-3 text-sm font-semibold text-primary"><dt>{text("Solana Pay 결제", "Pay with Solana Pay")}</dt><dd className="flex items-center gap-1.5 tabular-nums"><Image src="/brand/usdc-token.svg" alt="" width={32} height={32} aria-hidden="true" />{amount(dusd)}</dd></div>
      <p className="text-xs text-muted-foreground">{text(`시연용 고정환율 1 USDC = ${KRW_PER_DUSD.toLocaleString("ko-KR")}원`, `Demo fixed rate: 1 USDC = ₩${KRW_PER_DUSD.toLocaleString("en-US")}`)}</p>
    </dl>
  );
}

export function SummaryCard({ listing, checkIn, checkOut, guests, addOns = [] }: { listing: Listing; checkIn: string; checkOut: string; guests: number; addOns?: readonly AddOnId[] }) {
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
        <PriceDetails krw={listing.krw} nights={nights} addOns={addOns} />
      </div>
      <p className="flex items-center gap-2 bg-secondary px-3 py-2 text-xs font-semibold text-secondary-foreground"><ShieldCheck className="size-4 shrink-0" aria-hidden="true" /> {text("숙박비는 Solana 거래 후 체크인 확인 전까지 에스크로에 보관돼요", "Your stay payment is held in escrow until check-in is confirmed")}</p>
    </div>
  );
}
