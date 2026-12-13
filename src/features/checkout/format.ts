import { CheckoutError, type Reservation } from "@/features/checkout-service";
import { type Language, useLanguage } from "@/features/language";
import { addOnKrw } from "@/features/add-ons";
import { listings, translateListing } from "@/features/listings";

// Shared formatting for checkout screens. All amounts are DUSD.
export const STATUS = {
  pending: ["결제 대기", "Awaiting payment"],
  confirmed: ["예약 확정", "Booking confirmed"],
  expired: ["결제 만료", "Payment expired"],
} satisfies Record<Reservation["status"], [string, string]>;

export type Translate = ReturnType<typeof useLanguage>["text"];
export const locales = { ko: "ko-KR", en: "en-US" } satisfies Record<Language, string>;
export const seoulDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
const stayDateOptions = {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
} satisfies Intl.DateTimeFormatOptions;
const amountFormatter = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });

export function nextDay(date: string, days = 1) {
  const time = Date.parse(date);
  if (Number.isNaN(time)) return "";
  const result = new Date(time + days * 86_400_000);
  return result.getUTCFullYear() > 9999 ? "9999-12-31" : result.toISOString().slice(0, 10);
}

export function nightsBetween(checkIn: string, checkOut: string) {
  return Math.max(0, (Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000) || 0;
}

export function errorText(error: unknown, text: Translate) {
  return error instanceof CheckoutError
    ? text(error.message, error.english)
    : text("일시적인 오류가 발생했어요. 다시 시도해 주세요.", "Something went wrong. Try again in a moment.");
}

export function guestCount(guests: number, text: Translate) {
  return text(`${guests}명`, `${guests} ${guests === 1 ? "guest" : "guests"}`);
}

export function stayDates(order: Reservation, language: Language) {
  return new Intl.DateTimeFormat(locales[language], stayDateOptions).formatRange(new Date(order.checkIn), new Date(order.checkOut));
}

export function bookingName(id: string, language: Language, text: Translate) {
  const listing = listings.find((listing) => listing.id === id);
  return listing ? translateListing(listing, language).name : text("숙소 예약", "Stay booking");
}

export function amount(value: number) {
  return `${amountFormatter.format(value)} DUSD`;
}

const wonFormatter = new Intl.NumberFormat("ko-KR");

export function won(krw: number) {
  return `${wonFormatter.format(krw)}원`;
}

// KRW total of a booking: the nightly rate times the nights, plus any add-ons.
export function bookingKrw(order: Pick<Reservation, "listingId" | "nights" | "addOns">) {
  const listing = listings.find(({ id }) => id === order.listingId);
  return (listing ? listing.krw * order.nights : 0) + addOnKrw(order.addOns?.ids);
}

export function dateRange(checkIn: string, checkOut: string, language: Language) {
  return new Intl.DateTimeFormat(locales[language], stayDateOptions).formatRange(new Date(checkIn), new Date(checkOut));
}

export function bookingCode(id: string) {
  const code = id.slice(0, 8).toUpperCase();
  return `DT-${code.slice(0, 4)}-${code.slice(4)}`;
}

export function shortAddress(address: string) {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function nightsLabel(nights: number, text: Translate) {
  return text(`${nights}박`, `${nights} ${nights === 1 ? "night" : "nights"}`);
}
