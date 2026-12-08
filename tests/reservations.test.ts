import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { createReservation, getBookingIds, getLocallyUnavailable, getReservation, getSavedSignature, prepareWalletPayment, saveSignature } from "../src/features/checkout-service";
import { listings } from "../src/features/listings";
import { DEMO_RECIPIENT, USDC_MINT } from "../src/features/solana";

function browserStorage() {
  const entries = new Map<string, string>();
  const localStorage = {
    get length() { return entries.size; },
    key: (index: number) => [...entries.keys()][index] ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
    getItem: (key: string) => entries.get(key) ?? null,
  };
  return Object.assign(new EventTarget(), { localStorage, location: new URL("https://demo.example") });
}

test("browser checkout preserves the sponsored order and reuses an identical hold until expiry", async (context) => {
  const browser = browserStorage();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  context.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  let now = Date.parse("2026-12-08T00:00:00.000Z");
  context.mock.method(Date, "now", () => now);
  const config = {
    mint: Keypair.generate().publicKey.toBase58(),
    recipient: Keypair.generate().publicKey.toBase58(),
    feePayer: Keypair.generate().publicKey.toBase58(),
  };
  const placements: string[] = [];
  let available = true;
  let interruptNextPlacement = false;
  context.mock.method(globalThis, "fetch", (input: string, init: RequestInit) => {
    if (input === "/api/devnet/config") return Response.json(available ? config : { mint: null });
    if (input === "/api/devnet/pay/sponsored-order-1") {
      assert.equal(init.method, "POST");
      return Response.json({ error: "insufficient_token_balance" }, { status: 422 });
    }
    assert.equal(input, "/api/devnet/orders");
    assert.equal(init.method, "POST");
    const payload = JSON.parse(String(init.body));
    assert.ok(PublicKey.isOnCurve(new PublicKey(payload.reference).toBytes()));
    placements.push(payload.reference);
    if (interruptNextPlacement) {
      interruptNextPlacement = false;
      throw new Error("The order was received, but the browser did not receive the response");
    }
    const id = `sponsored-order-${placements.length}`;
    return Response.json({
      ...config, id, amount: 3.6, payUrl: `solana:https://worker.example/api/devnet/pay/${id}`,
      createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 20 * 60_000).toISOString(),
    }, { status: 201 });
  });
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
  assert.equal(booking.recipient, config.recipient);
  assert.equal(booking.sponsored?.mint, config.mint);
  assert.equal(booking.sponsored?.feePayer, config.feePayer);
  assert.equal(booking.payUrl, "solana:https://demo.example/api/devnet/pay/sponsored-order-1");
  assert.deepEqual(placements, [booking.reference]);
  await assert.rejects(prepareWalletPayment(booking.id, Keypair.generate().publicKey.toBase58(), "en"), {
    status: 422,
    message: "DUSD 잔액이 부족해요. 상단의 DUSD 받기에서 토큰을 받은 뒤 다시 시도해 주세요.",
    english: "Your DUSD balance is too low. Use Get DUSD in the header, then try again.",
  });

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
  assert.equal(placements.length, 2);

  available = false;
  await assert.rejects(createReservation({ ...stay, checkIn: "2026-12-15", checkOut: "2026-12-17" }, "en"), { status: 503 });
  assert.equal(getBookingIds().length, 2);

  const old = { ...stay, id: "a".repeat(32), reference: booking.reference, units: 3_600_000, createdAt: now };
  browser.localStorage.setItem(`dandi-trip.booking.v1.${old.id}`, JSON.stringify(old));
  const legacy = await getReservation(old.id, "en");
  const legacyLink = new URL(legacy.payUrl);
  assert.equal(legacy.sponsored, undefined);
  assert.equal(legacy.recipient, DEMO_RECIPIENT);
  assert.equal(legacyLink.searchParams.get("spl-token"), USDC_MINT);
  assert.equal(legacyLink.searchParams.get("reference"), old.reference);

  available = true;
  interruptNextPlacement = true;
  const retry = { ...stay, checkIn: "2026-12-18", checkOut: "2026-12-20" };
  await assert.rejects(createReservation(retry, "en"), { status: 503 });
  const retried = await createReservation(retry, "ko");
  assert.deepEqual(placements.slice(-2), [retried.reference, retried.reference]);

  browser.localStorage.setItem(`dandi-trip.booking.v1.${booking.id}`, "{unreadable");
  await assert.rejects(getReservation(booking.id, "en"), { english: "We couldn't read the booking saved in this browser." });

  Object.defineProperty(globalThis, "window", { configurable: true, value: browserStorage() });
  assert.deepEqual(getBookingIds(), []);
  assert.deepEqual(getLocallyUnavailable(retry.checkIn, retry.checkOut), []);
  await assert.rejects(getReservation(retried.id, "en"), { status: 404 });
});
