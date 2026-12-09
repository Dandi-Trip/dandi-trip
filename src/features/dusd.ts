// DUSD (Dandi Test USD) is a Token-2022 token with six decimals: 1 DUSD = 1,000,000 base units.
export const DUSD_DECIMALS = 6;
export const DUSD_UNITS = 10 ** DUSD_DECIMALS;

export function toUnits(amount: number) {
  return Math.round(amount * DUSD_UNITS);
}

// Matches the Worker's pricing: the nightly price is rounded to base units before multiplying by the nights.
export function stayTotal(nightly: number, nights: number) {
  return (toUnits(nightly) * nights) / DUSD_UNITS;
}
