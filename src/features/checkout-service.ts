import bs58 from "bs58";
import { buildBrowserPayment, findBrowserPayment, verifySponsoredTransaction } from "./browser-payment";
import { CheckoutError, ReservationError } from "./checkout-errors";
import { createSponsoredOrder, DUSD_MAX_NIGHTS, getSponsoredTransaction, newOrderReference, parseSponsoredOrder, type SponsoredOrder } from "./devnet-checkout";
import type { Language } from "./language";
import { listings } from "./listings";
import { DEMO_RECIPIENT, USDC_MINT } from "./solana";

export { CheckoutError, ReservationError } from "./checkout-errors";

export type StaySelection = {
  listingId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
};

export type Reservation = StaySelection & {
  id: string;
  nights: number;
  total: number;
  reference: string;
  recipient: string;
  payUrl: string;
  createdAt: string;
  expiresAt: string;
  status: "pending" | "confirmed" | "expired";
  signature?: string;
  paymentObserved?: boolean;
  sponsored?: SponsoredOrder;
};

type Booking = StaySelection & { id: string; reference: string; units: number; createdAt: number; sponsored?: SponsoredOrder };
type Evidence = { reference: string; signature: string; finalized: boolean };

const BOOKING_KEY = "dandi-trip.booking.v1.";
const ORDER_DRAFT_KEY = "dandi-trip.order-draft.v1";
const EVIDENCE_KEY = "dandi-trip.evidence.v1.";
const SUBMISSION_KEY = "dandi-trip.submission.v1.";
const PAYMENT_EVENT = "dandi-trip-payment-progress";
const BOOKING_LOCK = "dandi-trip.bookings";
const HOLD_MS = 20 * 60_000;
const FINALITY_GRACE_MS = 2 * 60_000;
const DAY_MS = 86_400_000;
const SEOUL_OFFSET_MS = 9 * 3_600_000;
const USDC_UNITS = 1_000_000;
const ID = /^[a-f\d]{32}$/;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
const UNCERTAIN = "uncertain";

const paying = new Set<string>();
const attempted = new Map<string, string>();
let bookingQueue: Promise<void> = Promise.resolve();

function corruptRecord() {
  return new CheckoutError("이 브라우저에 저장된 예약 정보를 읽지 못했어요.", "We couldn't read the booking saved in this browser.");
}

function storageOperation<T>(operation: (storage: Storage) => T): T {
  try {
    return operation(window.localStorage);
  } catch {
    throw new CheckoutError("이 브라우저의 저장소를 사용할 수 없어요.", "We couldn't use this browser's local storage.");
  }
}

function readStorage(key: string) {
  return storageOperation((storage) => storage.getItem(key));
}

function writeStorage(key: string, value: string) {
  storageOperation((storage) => storage.setItem(key, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRecord(payload: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    throw corruptRecord();
  }
  if (!isRecord(value)) throw corruptRecord();
  return value;
}

function dateValue(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? timestamp : NaN;
}

function isBase58Bytes(value: unknown, bytes: number): value is string {
  return typeof value === "string" && value.length >= bytes && value.length <= Math.ceil(bytes * 1.37) &&
    BASE58.test(value) && bs58.decode(value).length === bytes;
}

function checkoutReference(selection: StaySelection, now: number) {
  const { listingId, checkIn, checkOut, guests } = selection;
  const stay = JSON.stringify([listingId, checkIn, checkOut, guests]);
  const saved = readStorage(ORDER_DRAFT_KEY);
  if (saved) {
    try {
      const { stay: previous, reference, createdAt } = parseRecord(saved);
      if (previous === stay && isBase58Bytes(reference, 32) && typeof createdAt === "number" &&
        createdAt <= now && now - createdAt < HOLD_MS) return reference;
    } catch {
      // An unreadable, unpaid draft can be replaced without changing any issued booking.
    }
  }
  const reference = newOrderReference();
  writeStorage(ORDER_DRAFT_KEY, JSON.stringify({ stay, reference, createdAt: now }));
  return reference;
}

function getListing(id: unknown) {
  return listings.find((listing) => listing.id === id);
}

function decodeBooking(payload: string): Booking {
  const { id, listingId, checkIn, checkOut, guests, reference, units, createdAt, sponsored: savedOrder } = parseRecord(payload);
  const sponsored = parseSponsoredOrder(savedOrder);
  const listing = getListing(listingId);
  const arrival = dateValue(checkIn);
  const departure = dateValue(checkOut);

  if (
    typeof id !== "string" || !ID.test(id) || !listing || typeof checkIn !== "string" || typeof checkOut !== "string" ||
    !(arrival < departure) || typeof guests !== "number" || !Number.isInteger(guests) || guests < 1 || guests > listing.guests ||
    !isBase58Bytes(reference, 32) || typeof units !== "number" || !Number.isSafeInteger(units) || units <= 0 ||
    typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) ||
    createdAt < 0 || createdAt + HOLD_MS > 8_640_000_000_000_000 ||
    arrival < Math.floor((createdAt + SEOUL_OFFSET_MS) / DAY_MS) * DAY_MS ||
    (savedOrder !== undefined && (!sponsored || Date.parse(sponsored.createdAt) !== createdAt || sponsored.amount !== units / USDC_UNITS))
  ) throw corruptRecord();

  return { id, listingId: listing.id, checkIn, checkOut, guests, reference, units, createdAt, sponsored };
}

function readBooking(id: string) {
  const payload = ID.test(id) ? readStorage(BOOKING_KEY + id) : null;
  if (payload === null) throw new ReservationError("이 브라우저에서 예약을 찾을 수 없어요.", "We couldn't find this booking in this browser.", 404);
  const booking = decodeBooking(payload);
  if (booking.id !== id) throw corruptRecord();
  return booking;
}

function readEvidence(id: string): Evidence | undefined {
  const payload = readStorage(EVIDENCE_KEY + id);
  if (payload === null) return undefined;
  const { reference, signature, finalized } = parseRecord(payload);
  if (!isBase58Bytes(reference, 32) || !isBase58Bytes(signature, 64) || typeof finalized !== "boolean") throw corruptRecord();
  return { reference, signature, finalized };
}

function bookingView(booking: Booking, now = Date.now()): Reservation {
  const { units, createdAt, ...stay } = booking;
  const { id, reference, sponsored } = stay;
  const nights = (dateValue(booking.checkOut) - dateValue(booking.checkIn)) / DAY_MS;
  const total = units / USDC_UNITS;
  const expiresAt = sponsored ? Date.parse(sponsored.expiresAt) : createdAt + HOLD_MS;
  const evidence = readEvidence(id);
  if (evidence && evidence.reference !== reference) throw corruptRecord();
  const status = evidence?.finalized ? "confirmed" : now >= expiresAt + FINALITY_GRACE_MS ? "expired" : "pending";
  const payment = new URLSearchParams({
    amount: String(total), "spl-token": USDC_MINT, reference, label: "Dandi Trip", message: "Solana Devnet",
  });

  return {
    ...stay,
    nights,
    total,
    recipient: sponsored?.recipient ?? DEMO_RECIPIENT,
    payUrl: sponsored?.payUrl ?? `solana:${DEMO_RECIPIENT}?${payment}`,
    createdAt: new Date(createdAt).toISOString(),
    expiresAt: new Date(expiresAt).toISOString(),
    status,
    signature: evidence?.finalized ? evidence.signature : undefined,
    paymentObserved: status === "pending" && evidence !== undefined,
  };
}

export function getBookingIds() {
  return storageOperation((storage) => {
    const ids: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key?.startsWith(BOOKING_KEY)) continue;
      const id = key.slice(BOOKING_KEY.length);
      if (ID.test(id)) ids.push(id);
    }
    return ids;
  });
}

function overlappingBookings(checkIn: string, checkOut: string, now: number) {
  return getBookingIds().flatMap((id) => {
    try {
      const booking = readBooking(id);
      if (booking.checkIn >= checkOut || booking.checkOut <= checkIn) return [];
      const order = bookingView(booking, now);
      return order.status === "expired" ? [] : [order];
    } catch (error) {
      if (error instanceof CheckoutError) return [];
      throw error;
    }
  });
}

export function getLocallyUnavailable(checkIn: string, checkOut: string) {
  if (typeof window === "undefined" || !(dateValue(checkIn) < dateValue(checkOut))) return [];
  try {
    return [...new Set(overlappingBookings(checkIn, checkOut, Date.now()).map(({ listingId }) => listingId))];
  } catch (error) {
    if (error instanceof CheckoutError) return [];
    throw error;
  }
}

function validateSelection(selection: StaySelection, now: number) {
  const listing = getListing(selection.listingId);
  if (!listing) throw new ReservationError("숙소를 찾을 수 없어요.", "We couldn't find this stay.", 404);
  const { guests, checkIn, checkOut } = selection;
  if (!Number.isInteger(guests) || guests < 1 || guests > listing.guests) {
    throw new ReservationError(`이 숙소의 최대 인원은 ${listing.guests}명이에요.`, `This stay accommodates up to ${listing.guests} guests.`, 400);
  }
  const arrival = dateValue(checkIn);
  const departure = dateValue(checkOut);
  const today = Math.floor((now + SEOUL_OFFSET_MS) / DAY_MS) * DAY_MS;
  if (!(arrival >= today && departure > arrival)) {
    throw new ReservationError("체크인은 오늘부터 가능하며 체크아웃은 체크인 이후여야 해요.", "Check-in can be today or later, and check-out must follow check-in.", 400);
  }
  const nights = (departure - arrival) / DAY_MS;
  if (nights > DUSD_MAX_NIGHTS) {
    throw new ReservationError(`한 번에 최대 ${DUSD_MAX_NIGHTS}박을 예약할 수 있어요.`, `You can book up to ${DUSD_MAX_NIGHTS} nights at a time.`, 400);
  }
  const units = Math.round(listing.price * USDC_UNITS) * nights;
  if (!Number.isSafeInteger(units) || units <= 0) {
    throw new ReservationError("예약 금액을 계산할 수 없어요.", "We couldn't calculate the booking total.", 400);
  }
  return units;
}

async function withBookingLock<T>(action: () => T | Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(BOOKING_LOCK, () => action());
  const result = bookingQueue.then(action);
  bookingQueue = result.then(() => {}, () => {});
  return result;
}

export async function createReservation(selection: StaySelection, _language: Language) {
  return withBookingLock(async () => {
    const now = Date.now();
    const units = validateSelection(selection, now);
    const { listingId, checkIn, checkOut, guests } = selection;
    const overlaps = overlappingBookings(checkIn, checkOut, now).filter((order) => order.listingId === listingId);
    const matching = overlaps.find((order) => order.status === "pending" && order.checkIn === checkIn && order.checkOut === checkOut && order.guests === guests);
    if (matching?.sponsored && overlaps.length === 1) return matching;
    if (overlaps.length) {
      throw new ReservationError("이 브라우저에 날짜가 겹치는 예약이 있어요. 다른 날짜를 골라 주세요.", "This browser has a booking for overlapping dates. Choose different dates.", 409);
    }

    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const reference = checkoutReference(selection, now);
    const sponsored = await createSponsoredOrder(selection, reference, units / USDC_UNITS);
    const booking = { id, listingId, checkIn, checkOut, guests, reference, units, createdAt: Date.parse(sponsored.createdAt), sponsored };
    writeStorage(BOOKING_KEY + id, JSON.stringify(booking));
    storageOperation((storage) => storage.removeItem(ORDER_DRAFT_KEY));
    notifyPayment();
    return bookingView(booking);
  });
}

export async function getReservation(id: string, _language: Language, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return bookingView(readBooking(id));
}

export async function confirmReservation(id: string, _language: Language, signature?: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const order = bookingView(readBooking(id));
  if (order.status !== "pending") return order;

  const evidence = readEvidence(id);
  const proof = await findBrowserPayment(order, signature ?? evidence?.signature, signal);
  if (!proof) return bookingView(readBooking(id));

  return withBookingLock(() => {
    signal?.throwIfAborted();
    const booking = readBooking(id);
    if (booking.reference !== order.reference || !isBase58Bytes(proof.signature, 64)) throw corruptRecord();
    const recorded = readEvidence(id);
    if (recorded?.finalized || (recorded?.signature === proof.signature && !proof.finalized)) return bookingView(booking);
    if (getBookingIds().some((otherId) => otherId !== id && readEvidence(otherId)?.signature === proof.signature)) {
      throw new ReservationError("이미 다른 예약에 사용된 거래예요.", "This transaction was already used for another booking.", 422);
    }
    writeStorage(EVIDENCE_KEY + id, JSON.stringify({ reference: order.reference, ...proof }));
    notifyPayment();
    return bookingView(booking);
  });
}

function assertPayable(order: Reservation) {
  if (order.status !== "pending" || Date.now() >= Date.parse(order.expiresAt)) {
    throw new ReservationError("이 예약의 결제를 시작할 수 없어요.", "Payment can no longer be started for this booking.", 409);
  }
  if (order.paymentObserved || getSavedSignature(order.id) || isPaymentUncertain(order.id)) {
    throw new ReservationError("전송된 결제를 확인하는 중이에요.", "We're checking a payment already submitted for this booking.", 409);
  }
}

export async function prepareWalletPayment(id: string, payer: string, language: Language) {
  const order = await getReservation(id, language);
  assertPayable(order);
  const transaction = order.sponsored ? await getSponsoredTransaction(order.sponsored, payer) : await buildBrowserPayment(order, payer);
  if (order.sponsored) verifySponsoredTransaction(order, payer, transaction);
  assertPayable(await getReservation(id, language));
  return transaction;
}

function readSubmission(id: string) {
  if (attempted.has(id)) return attempted.get(id);
  try {
    return readStorage(SUBMISSION_KEY + id) ?? undefined;
  } catch {
    return undefined;
  }
}

function saveSubmission(id: string, value: string) {
  attempted.set(id, value);
  try {
    writeStorage(SUBMISSION_KEY + id, value);
    attempted.delete(id);
  } finally {
    notifyPayment();
  }
}

export function getSavedSignature(id: string) {
  const value = readSubmission(id);
  return isBase58Bytes(value, 64) ? value : undefined;
}

export function saveSignature(id: string, signature: string) {
  if (!isBase58Bytes(signature, 64)) throw corruptRecord();
  saveSubmission(id, signature);
}

export function isPaymentUncertain(id: string) {
  return readSubmission(id) === UNCERTAIN;
}

export function isPaymentInProgress(id: string) {
  return paying.has(id);
}

export function markPaymentUncertain(id: string) {
  saveSubmission(id, UNCERTAIN);
}

function notifyPayment() {
  window.dispatchEvent(new Event(PAYMENT_EVENT));
}

export function observePayment(update: () => void) {
  window.addEventListener(PAYMENT_EVENT, update);
  window.addEventListener("storage", update);
  update();

  return () => {
    window.removeEventListener(PAYMENT_EVENT, update);
    window.removeEventListener("storage", update);
  };
}

export async function payOnce(id: string, send: () => Promise<void>) {
  if (paying.has(id)) throw new CheckoutError("이 예약의 결제가 이미 진행 중이에요.", "Payment for this booking is already in progress.");
  paying.add(id);
  notifyPayment();
  try {
    if (navigator.locks) {
      await navigator.locks.request(`dandi-trip.payment.${id}`, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new CheckoutError("다른 탭에서 이 예약을 결제하고 있어요.", "Payment for this booking is in progress in another tab.");
        await send();
      });
    } else {
      await send();
    }
  } finally {
    paying.delete(id);
    notifyPayment();
  }
}
