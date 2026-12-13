import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { createReservation, getEscrowCapability, getReservation } from "../../src/features/checkout-service";
import { verifySponsoredTransaction } from "../../src/features/browser-payment";
import { deriveEscrowAddress, escrowDepositInstruction } from "../../src/lib/escrow-instructions";
import { DEVNET_RPC } from "../../src/features/solana";
import { listings } from "../../src/features/listings";
import { krwToDusd } from "../../src/features/dusd";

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

test("escrow checkout hashes and reuses its browser-only capability after an interrupted order request", async (context) => {
  const browser = browserStorage();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  context.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  const now = Date.now();
  context.mock.method(Date, "now", () => now);
  const sponsor = Keypair.generate();
  const merchant = Keypair.generate();
  const mint = Keypair.generate();
  const program = Keypair.generate().publicKey;
  const config = { mint: mint.publicKey.toBase58(), recipient: merchant.publicKey.toBase58(), feePayer: sponsor.publicKey.toBase58(), escrowProgram: program.toBase58() };
  const attempts: { reference: string; mode: string; hostCapabilityHash: string }[] = [];
  let failFirst = true;
  context.mock.method(globalThis, "fetch", async (input: string, init?: RequestInit) => {
    if (input === DEVNET_RPC) return Response.json({ jsonrpc: "2.0", id: 1, result: {} });
    if (input === "/api/devnet/config") return Response.json(config);
    assert.equal(input, "/api/devnet/orders");
    const body = JSON.parse(String(init?.body));
    assert.equal(body.mode, "escrow");
    assert.match(body.hostCapabilityHash, /^[a-f\d]{64}$/);
    attempts.push(body);
    if (failFirst) {
      failFirst = false;
      throw new Error("Request reached the Worker but its response was lost");
    }
    const reference = new PublicKey(body.reference);
    const id = "escrow-order-1";
    return Response.json({
      ...config,
      id,
      amount: krwToDusd(listings[0].krw * 2),
      payUrl: `solana:https://worker.example/api/devnet/pay/${id}`,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 20 * 60_000).toISOString(),
      mode: "escrow",
      escrow: { program: program.toBase58(), address: deriveEscrowAddress(program, sponsor.publicKey, reference).toBase58() },
    }, { status: 201 });
  });

  const checkIn = new Date(now + 4 * 86_400_000).toISOString().slice(0, 10);
  const checkOut = new Date(now + 6 * 86_400_000).toISOString().slice(0, 10);
  const stay = { listingId: listings[0].id, checkIn, checkOut, guests: 2 };
  await assert.rejects(createReservation(stay, "en", "escrow"), { status: 503 });
  const order = await createReservation(stay, "en", "escrow");
  const capability = getEscrowCapability(order.id);
  assert.ok(capability);
  assert.match(capability, /^[a-f\d]{64}$/);
  assert.equal(order.sponsored?.mode, "escrow");
  assert.equal(order.sponsored?.escrow?.address, deriveEscrowAddress(program, sponsor.publicKey, new PublicKey(order.reference)).toBase58());
  assert.equal(order.recipient, merchant.publicKey.toBase58());
  assert.equal(attempts.length, 2);
  assert.equal(attempts[1].reference, attempts[0].reference);
  assert.equal(attempts[1].mode, attempts[0].mode);
  assert.equal(attempts[1].hostCapabilityHash, attempts[0].hostCapabilityHash);
  assert.equal(JSON.stringify(attempts).includes(capability), false);
  assert.deepEqual(await getReservation(order.id, "en"), order);
});

test("escrow wallet verification accepts only the exact sponsored custom instruction", () => {
  const sponsor = Keypair.generate();
  const buyer = Keypair.generate();
  const merchant = Keypair.generate();
  const mint = Keypair.generate();
  const program = Keypair.generate().publicKey;
  const reference = Keypair.generate().publicKey;
  const escrow = deriveEscrowAddress(program, sponsor.publicKey, reference);
  const order = {
    recipient: merchant.publicKey.toBase58(),
    reference: reference.toBase58(),
    total: 1.25,
    createdAt: new Date(Date.now() - 5_000).toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    sponsored: { mint: mint.publicKey.toBase58(), feePayer: sponsor.publicKey.toBase58(), mode: "escrow" as const, escrow: { program: program.toBase58(), address: escrow.toBase58() } },
  };
  const transaction = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: PublicKey.default.toBase58() }).add(escrowDepositInstruction({
    program, sponsor: sponsor.publicKey, buyer: buyer.publicKey, merchant: merchant.publicKey,
    mint: mint.publicKey, reference, units: 1_250_000n,
  }));
  transaction.partialSign(sponsor);
  const encoded = transaction.serialize({ requireAllSignatures: false }).toString("base64");
  assert.doesNotThrow(() => verifySponsoredTransaction(order, buyer.publicKey.toBase58(), encoded));

  const changed = Transaction.from(Buffer.from(encoded, "base64"));
  changed.instructions[0].keys[2].pubkey = Keypair.generate().publicKey;
  assert.throws(() => verifySponsoredTransaction(order, buyer.publicKey.toBase58(), changed.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64")), { status: 422 });
});
