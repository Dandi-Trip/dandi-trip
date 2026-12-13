export const categories = ["전체", "오션뷰", "독채", "도심 스테이"] as const;
export type Category = typeof categories[number];

export type StayPhoto = { src: string; alt: string };

export type Listing = {
  id: string;
  name: string;
  city: string;
  district: string;
  category: Exclude<Category, "전체">;
  image: string;
  alt: string;
  photos: StayPhoto[];
  details: string;
  description: string;
  guests: number;
  /** Nightly rate in KRW. Checkout converts it to USDC at the demo rate. */
  krw: number;
  rating: string;
  amenities: string[];
};

export const listings: Listing[] = [
  {
    id: "gwangan-window",
    name: "광안리 오션뷰 스테이",
    city: "부산 광안리",
    district: "수영구",
    category: "오션뷰",
    image: "/stays/gwangan.webp",
    photos: [
      { src: "/stays/gwangan-dining.webp", alt: "광안대교가 보이는 식탁" },
      { src: "/stays/gwangan-bedroom.webp", alt: "바다가 보이는 광안리 침실" },
    ],
    alt: "통창 너머로 광안대교가 보이는 거실",
    details: "최대 4인 · 침실 2개",
    description: "통창 너머로 광안대교와 드넓은 바다가 들어오는 집입니다. 집 앞 산책로를 걸어 광안리 해변까지 갈 수 있어요.",
    guests: 4,
    krw: 100_000,
    rating: "4.98",
    amenities: ["오션뷰", "주방", "무료 Wi-Fi"],
  },
  {
    id: "yeongdo-house",
    name: "영도 언덕집",
    city: "부산 영도",
    district: "영도구",
    category: "독채",
    image: "/stays/yeongdo.webp",
    photos: [
      { src: "/stays/yeongdo-terrace.webp", alt: "부산항이 내려다보이는 돌담 테라스" },
      { src: "/stays/yeongdo-dining.webp", alt: "영도 독채의 나무 식탁과 주방" },
    ],
    alt: "항구가 내려다보이는 영도 언덕의 돌담집",
    details: "최대 4인 · 침실 2개",
    description: "흰여울의 조용한 골목 위에서 부산항을 바라보는 작은 독채입니다. 바다가 보이는 테라스와 여럿이 둘러앉을 식탁이 있어요.",
    guests: 4,
    krw: 130_000,
    rating: "4.96",
    amenities: ["테라스", "주방", "무료 Wi-Fi"],
  },
  {
    id: "haeundae-loft",
    name: "해운대 샌드 로프트",
    city: "부산 해운대",
    district: "해운대구",
    category: "도심 스테이",
    image: "/stays/haeundae.webp",
    photos: [
      { src: "/stays/haeundae-kitchen.webp", alt: "해운대 로프트의 주방과 거실" },
      { src: "/stays/haeundae-bedroom.webp", alt: "해운대 해안 전망이 보이는 침실" },
    ],
    alt: "따뜻한 목재 가구와 바다 전망을 갖춘 해운대 로프트",
    details: "최대 3인 · 침실 1개",
    description: "해운대 해변과 골목 상점 사이에 자리한 로프트입니다. 긴 창으로 들어오는 햇빛을 즐기며 여유롭게 하루를 시작해 보세요.",
    guests: 3,
    krw: 95_000,
    rating: "4.94",
    amenities: ["해변 도보권", "주방", "무료 Wi-Fi"],
  },
];

export const englishAreas: Record<string, string> = {
  "부산 광안리": "Gwangalli, Busan",
  "부산 영도": "Yeongdo, Busan",
  "부산 해운대": "Haeundae, Busan",
};

export const englishCategories: Record<Category, string> = {
  "전체": "All stays", "오션뷰": "Ocean view", "독채": "Entire home", "도심 스테이": "City stay",
};

export function translateListing(listing: Listing, language: "ko" | "en") {
  if (language === "ko") return { ...listing, categoryLabel: listing.category };
  const localized = englishListings[listing.id];
  return {
    ...listing,
    ...localized,
    city: englishAreas[listing.city] ?? listing.city,
    categoryLabel: englishCategories[listing.category],
    photos: listing.photos.map((photo, index) => ({ ...photo, alt: localized?.photoAlts[index] ?? photo.alt })),
  };
}

const englishListings: Record<string, {
  name: string; district: string; alt: string; details: string; description: string; amenities: string[]; photoAlts: string[];
}> = {
  "gwangan-window": {
    name: "Gwangalli Ocean View Stay", district: "Suyeong-gu",
    alt: "Living room overlooking Gwangan Bridge through floor-to-ceiling windows",
    details: "Up to 4 guests · 2 bedrooms",
    description: "Floor-to-ceiling windows frame Gwangan Bridge and the open sea. Follow the promenade outside to Gwangalli Beach.",
    amenities: ["Ocean view", "Kitchen", "Free Wi-Fi"],
    photoAlts: ["Dining area overlooking Gwangan Bridge", "Bedroom with a sea view in Gwangalli"],
  },
  "yeongdo-house": {
    name: "Yeongdo Hill House", district: "Yeongdo-gu",
    alt: "Stone house on a Yeongdo hillside overlooking the port",
    details: "Up to 4 guests · 2 bedrooms",
    description: "This private house looks out over Busan Port from a quiet lane in Huinnyeoul. There’s a sea-view terrace and a dining table big enough for everyone.",
    amenities: ["Terrace", "Kitchen", "Free Wi-Fi"],
    photoAlts: ["Stone terrace overlooking Busan Port", "Timber dining area and kitchen in Yeongdo"],
  },
  "haeundae-loft": {
    name: "Haeundae Sand Loft", district: "Haeundae-gu",
    alt: "Wood furnishings and a sea view at the Haeundae loft",
    details: "Up to 3 guests · 1 bedroom",
    description: "This loft sits between Haeundae Beach and a neighborhood shopping street. Start the day with sunlight streaming through its long windows.",
    amenities: ["Walk to the beach", "Kitchen", "Free Wi-Fi"],
    photoAlts: ["Kitchen and living area at the Haeundae loft", "Bedroom overlooking the Haeundae coast"],
  },
};
