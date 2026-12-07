import { strict as assert } from "node:assert";
import { test } from "node:test";
import bs58 from "bs58";
import { createReservation, getBookingIds, getLocallyUnavailable, getReservation, getSavedSignature, saveSignature } from "../src/features/checkout-service";
import { listings } from "../src/features/listings";
import { DEMO_RECIPIENT, USDC_MINT } from "../src/features/solana";

function browserStorage() {
  const entries = new Map<string, string>();
  const localStorage = {
    get length() { return entries.size; },
    key: (index: number) => [...entries.keys()][index] ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    getItem: (key: string) => entries.get(key) ?? null,
  };
  return Object.assign(new EventTarget(), { localStorage });
}

test("browser checkout reuses an identical hold, rejects overlapping stays, and releases dates on expiry", async (context) => {
  const browser = browserStorage();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  context.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  let now = Date.parse("2026-12-08T00:00:00.000Z");
  context.mock.method(Date, "now", () => now);
  const fetch = context.mock.method(globalThis, "fetch", () => { throw new Error("Creating a local booking must not use the network"); });
  const listing = listings[0];
  const stay = { listingId: listing.id, checkIn: "2026-12-12", checkOut: "2026-12-14", guests: 2 };
  browser.localStorage.setItem("yado.booking.v1.legacy-api-id", "");

  const [booking, duplicate] = await Promise.all([createReservation(stay, "ko"), createReservation(stay, "en")]);
  assert.equal(duplicate.id, booking.id);
  assert.equal(duplicate.reference, booking.reference);
  assert.deepEqual(getBookingIds(), [booking.id]);
  assert.deepEqual(await getReservation(booking.id, "en"), booking);
  assert.equal(booking.total, listing.price * 2);
  assert.equal(booking.createdAt, "2026-12-08T00:00:00.000Z");
  assert.equal(booking.expiresAt, "2026-12-08T00:20:00.000Z");
  assert.equal(booking.status, "pending");
  assert.equal(bs58.decode(booking.reference).length, 32);
  const payLink = new URL(booking.payUrl);
  assert.equal(payLink.pathname, DEMO_RECIPIENT);
  assert.equal(payLink.searchParams.get("spl-token"), USDC_MINT);
  assert.equal(payLink.searchParams.get("reference"), booking.reference);

  assert.deepEqual(getLocallyUnavailable("2026-12-13", "2026-12-14"), [listing.id]);
  assert.deepEqual(getLocallyUnavailable("2026-12-14", "2026-12-15"), []);
  await assert.rejects(createReservation({ ...stay, checkOut: "2026-12-15" }, "en"), { status: 409 });

  const signature = bs58.encode(new Uint8Array(64).fill(8));
  saveSignature(booking.id, signature);
  assert.equal(getSavedSignature(booking.id), signature);
  assert.equal((await getReservation(booking.id, "ko")).status, "pending");

  now = Date.parse("2026-12-08T00:21:00.000Z");
  assert.deepEqual(getLocallyUnavailable(stay.checkIn, stay.checkOut), [listing.id]);
  now = Date.parse("2026-12-08T00:22:00.000Z");
  assert.equal((await getReservation(booking.id, "ko")).status, "expired");
  assert.deepEqual(getLocallyUnavailable(stay.checkIn, stay.checkOut), []);
  assert.notEqual((await createReservation(stay, "en")).id, booking.id);
  assert.equal(fetch.mock.callCount(), 0);

  browser.localStorage.setItem(`dandi-trip.booking.v1.${booking.id}`, "{unreadable");
  await assert.rejects(getReservation(booking.id, "en"), { english: "We couldn't read the booking saved in this browser." });
});
