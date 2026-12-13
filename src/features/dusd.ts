// DUSD (Dandi Test USD) is a Token-2022 token with six decimals: 1 DUSD = 1,000,000 base units.
export const DUSD_DECIMALS = 6;
export const DUSD_UNITS = 10 ** DUSD_DECIMALS;

// Prices are set in KRW. The demo converts them at a fixed rate: 1 DUSD = 1,500 KRW.
export const KRW_PER_DUSD = 1_500;

export function toUnits(amount: number) {
  return Math.round(amount * DUSD_UNITS);
}

export function krwToUnits(krw: number) {
  return Math.round((krw * DUSD_UNITS) / KRW_PER_DUSD);
}

export function krwToDusd(krw: number) {
  return krwToUnits(krw) / DUSD_UNITS;
}

// One checkout is split into a stay transfer and an add-on transfer. The add-on part is
// the remainder, so the two transfers always add up to the converted KRW total exactly.
export function checkoutUnits(stayKrw: number, addOnKrw = 0) {
  const stay = krwToUnits(stayKrw);
  const total = krwToUnits(stayKrw + addOnKrw);
  return { stay, addOns: total - stay, total };
}
