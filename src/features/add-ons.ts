// Add-on services sold with a stay. Shared by the checkout UI and the Worker so both price them the same way.
export type AddOnId = "pickup" | "sending" | "luggage" | "laundry" | "late-checkout";
export type Payee = "host" | "transport" | "laundry";

export type AddOn = { id: AddOnId; icon: string; krw: number; ko: string; en: string; payee: Payee };

export const ADD_ONS: readonly AddOn[] = [
  { id: "pickup", icon: "🛬", krw: 79_000, ko: "김해공항 → 숙소 픽업", en: "Gimhae Airport → stay pickup", payee: "transport" },
  { id: "sending", icon: "🛫", krw: 79_000, ko: "숙소 → 김해공항 샌딩", en: "Stay → Gimhae Airport drop-off", payee: "transport" },
  { id: "luggage", icon: "🧳", krw: 10_000, ko: "체크아웃 후 짐 보관", en: "Luggage storage after check-out", payee: "host" },
  { id: "laundry", icon: "🧺", krw: 15_000, ko: "세탁 서비스", en: "Laundry service", payee: "laundry" },
  { id: "late-checkout", icon: "🕐", krw: 20_000, ko: "레이트 체크아웃", en: "Late check-out", payee: "host" },
];

// Commission Dandi Trip keeps from each payee. Amounts are before any currency conversion cost.
export const PAYEES: Record<Payee, { ko: string; en: string; rate: number }> = {
  host: { ko: "숙박업주", en: "Host", rate: 0.08 },
  transport: { ko: "픽업 업체", en: "Pickup partner", rate: 0.15 },
  laundry: { ko: "세탁 업체", en: "Laundry partner", rate: 0.15 },
};

export type PickupDetails = { flight: string; arrival: string; party: number; bags: number };
export type AddOnSelection = { ids: AddOnId[]; pickup?: PickupDetails };

const FLIGHT = /^[A-Z0-9]{3,8}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function getAddOn(id: AddOnId) {
  return ADD_ONS.find((item) => item.id === id)!;
}

export function addOnKrw(ids: readonly AddOnId[] = []) {
  return ids.reduce((sum, id) => sum + getAddOn(id).krw, 0);
}

export function normalizeFlight(value: string) {
  return value.replace(/\s+/g, "").toUpperCase();
}

// Returns undefined when nothing was selected and "invalid" when the selection can't be used.
export function parseAddOns(value: unknown, maxParty: number): AddOnSelection | "invalid" | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) || !Array.isArray(value.ids)) return "invalid";
  const picked = value.ids;
  if (picked.some((id) => typeof id !== "string" || !ADD_ONS.some((item) => item.id === id)) || new Set(picked).size !== picked.length) return "invalid";
  const ids = ADD_ONS.map(({ id }) => id).filter((id) => picked.includes(id));
  if (ids.length === 0) return value.pickup === undefined ? undefined : "invalid";
  if (!ids.includes("pickup")) return value.pickup === undefined ? { ids } : "invalid";
  const pickup = value.pickup;
  if (!isRecord(pickup) || typeof pickup.flight !== "string" || typeof pickup.arrival !== "string") return "invalid";
  const flight = normalizeFlight(pickup.flight);
  const { arrival, party, bags } = pickup;
  if (!FLIGHT.test(flight) || !TIME.test(arrival) || typeof party !== "number" || !Number.isInteger(party) || party < 1 || party > maxParty ||
    typeof bags !== "number" || !Number.isInteger(bags) || bags < 0 || bags > 20) return "invalid";
  return { ids, pickup: { flight, arrival, party, bags } };
}

export function addOnKey(selection?: AddOnSelection) {
  return selection ? JSON.stringify([selection.ids, selection.pickup ?? null]) : "";
}

export type SettlementRow = { payee: Payee; gross: number; fee: number; net: number };

// Groups one booking's KRW amounts by payee and applies each payee's commission.
export function settlement(stayKrw: number, ids: readonly AddOnId[] = []) {
  const gross = new Map<Payee, number>([["host", stayKrw]]);
  for (const id of ids) {
    const { payee, krw } = getAddOn(id);
    gross.set(payee, (gross.get(payee) ?? 0) + krw);
  }
  const rows: SettlementRow[] = [...gross].map(([payee, amount]) => {
    const fee = Math.round(amount * PAYEES[payee].rate);
    return { payee, gross: amount, fee, net: amount - fee };
  });
  const platform = rows.reduce((sum, row) => sum + row.fee, 0);
  const stayOnly = Math.round(stayKrw * PAYEES.host.rate);
  return { rows, platform, stayOnly, total: stayKrw + addOnKrw(ids) };
}
