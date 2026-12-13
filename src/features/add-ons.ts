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

export type AirportTransferTimes = { pickupTime?: string; sendingTime?: string };
export type AddOnSelection = { ids: AddOnId[]; airportTimes?: AirportTransferTimes };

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

// Returns undefined when nothing was selected and "invalid" when a selected airport transfer has no time.
export function parseAddOns(value: unknown): AddOnSelection | "invalid" | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) || !Array.isArray(value.ids)) return "invalid";
  const picked = value.ids;
  if (picked.some((id) => typeof id !== "string" || !ADD_ONS.some((item) => item.id === id)) || new Set(picked).size !== picked.length) return "invalid";
  const ids = ADD_ONS.map(({ id }) => id).filter((id) => picked.includes(id));
  if (value.pickup !== undefined && !ids.includes("pickup")) return "invalid";
  const hasPickup = ids.includes("pickup");
  const hasSending = ids.includes("sending");
  const raw = value.airportTimes;
  let airportTimes: AirportTransferTimes | undefined;
  if (raw !== undefined) {
    if (!isRecord(raw)) return "invalid";
    const { pickupTime, sendingTime } = raw;
    if ((pickupTime !== undefined && (typeof pickupTime !== "string" || !TIME.test(pickupTime))) ||
      (sendingTime !== undefined && (typeof sendingTime !== "string" || !TIME.test(sendingTime)))) return "invalid";
    if (hasPickup !== (typeof pickupTime === "string") || hasSending !== (typeof sendingTime === "string")) return "invalid";
    airportTimes = { ...(pickupTime ? { pickupTime } : {}), ...(sendingTime ? { sendingTime } : {}) };
  } else if (value.pickup !== undefined && hasPickup) {
    // Read old local demo bookings while saving only the new time-only format.
    if (!isRecord(value.pickup) || typeof value.pickup.arrival !== "string" || !TIME.test(value.pickup.arrival)) return "invalid";
    airportTimes = { pickupTime: value.pickup.arrival };
  } else if (hasPickup || hasSending) {
    return "invalid";
  }
  if (!hasPickup && !hasSending && airportTimes) return "invalid";
  return ids.length === 0 ? undefined : { ids, ...(airportTimes ? { airportTimes } : {}) };
}

export function addOnKey(selection?: AddOnSelection) {
  return selection ? JSON.stringify([selection.ids, selection.airportTimes ?? null]) : "";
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
