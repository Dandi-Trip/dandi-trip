"use client";

import { useSearchParams } from "next/navigation";
import { listings, type Listing } from "./listings";
import { StayDetail } from "./stay-detail";

import { parseStayDate } from "./stay-calendar";

export function StayDetailRoute({ listing }: { listing: Listing }) {
  const query = useSearchParams();
  const search = new URLSearchParams();
  const checkIn = parseStayDate(query.get("checkIn"));
  const checkOut = parseStayDate(query.get("checkOut"));
  const guestQuery = query.get("guests") ?? "";
  const guests = /^[1-4]$/.test(guestQuery) ? Number(guestQuery) : 1;
  const area = query.get("area");
  const type = query.get("type");
  const q = query.get("q")?.slice(0, 80);
  if (area && listings.some(({ city }) => city === area)) search.set("area", area);
  if (checkIn && checkOut > checkIn) {
    search.set("checkIn", checkIn);
    search.set("checkOut", checkOut);
  }
  if (q) search.set("q", q);
  if (type && listings.some(({ category }) => category === type)) search.set("type", type);
  if (guests > 1) search.set("guests", String(guests));
  const photoQuery = query.get("photo") ?? "";
  const photo = /^[0-2]$/.test(photoQuery) ? Number(photoQuery) : 0;

  return <StayDetail
    key={query.toString()}
    listing={listing}
    searchHref={search.size ? "/busan/?" + search : "/busan/"}
    initialPhoto={photo}
    checkIn={checkIn}
    checkOut={checkOut}
    guests={guests}
  />;
}
