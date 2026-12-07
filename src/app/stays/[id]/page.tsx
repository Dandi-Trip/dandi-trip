import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { listings } from "@/features/listings";
import { StayDetailRoute } from "@/features/stay-detail-route";

type StayPageProps = { params: Promise<{ id: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return listings.map(({ id }) => ({ id }));
}

export async function generateMetadata({ params }: StayPageProps): Promise<Metadata> {
  const { id } = await params;
  const listing = listings.find((item) => item.id === id);
  return listing ? { title: `${listing.name} | Dandi Trip`, description: listing.description } : {};
}

export default async function StayPage({ params }: StayPageProps) {
  const { id } = await params;
  const listing = listings.find((item) => item.id === id);
  if (!listing) notFound();

  return <Suspense fallback={<main className="wrap detail-page"><h1>{listing.name}</h1></main>}>
    <StayDetailRoute listing={listing} />
  </Suspense>;
}
