import assert from "node:assert/strict";
import test from "node:test";
import { decodeTransferCheckedInstruction, getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, Transaction } from "@solana/web3.js";
import { settlement } from "../../src/features/add-ons";
import { verifySponsoredTransaction } from "../../src/features/browser-payment";
import { checkoutUnits } from "../../src/features/dusd";
import { matchesPayment } from "../../src/features/payment-proof";
import { createWorker, offCurveReference } from "../support/worker";

const pickup = { flight: "ke1403", arrival: "14:30", party: 4, bags: 4 };

test("the demo checkout converts 279,000 KRW to exactly 186 USDC and settles it by payee", () => {
  assert.deepEqual(checkoutUnits(200_000, 79_000), { stay: 133_333_333, addOns: 52_666_667, total: 186_000_000 });
  const { rows, platform, stayOnly } = settlement(200_000, ["pickup"]);
  assert.deepEqual(rows.map(({ payee, net }) => [payee, net]), [["host", 184_000], ["transport", 67_150]]);
  assert.equal(platform, 27_850);
  assert.equal(stayOnly, 16_000);
});

test("one sponsored transaction pays the stay and the add-ons to separate wallets", async () => {
  const concierge = Keypair.generate().publicKey;
  const { worker, signer, recipient, mint } = createWorker({ DANDI_DEVNET_RPC_URL: "unreachable", DANDI_DEVNET_CONCIERGE: concierge.toBase58() });
  const buyer = Keypair.generate();
  const reference = offCurveReference();
  const blockhash = Keypair.generate().publicKey.toBase58();
  const post = (path: string, body: object) => worker.fetch(new Request(`https://danditrip.example/api/devnet/${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const stay = { listingId: "gwangan-window", checkIn: "2090-01-01", checkOut: "2090-01-03", guests: 4 };

  const rejected = await post("orders", { ...stay, reference: offCurveReference(), addOns: { ids: ["pickup"] } });
  assert.equal(rejected.status, 400);

  const response = await post("orders", { ...stay, reference, blockhash, lastValidBlockHeight: 1000, addOns: { ids: ["pickup"], pickup } });
  assert.equal(response.status, 201);
  const order = await response.json() as { id: string; amount: number; addOns: { ids: string[]; amount: number; wallet: string }; createdAt: string; expiresAt: string };
  assert.equal(order.amount, 133.333333);
  assert.deepEqual(order.addOns, { ids: ["pickup"], amount: 52.666667, wallet: concierge.toBase58() });

  const payment = await post(`pay/${order.id}`, { account: buyer.publicKey.toBase58() });
  assert.equal(payment.status, 200);
  const { transaction: encoded } = await payment.json() as { transaction: string };
  const transaction = Transaction.from(Buffer.from(encoded, "base64"));
  assert.equal(transaction.instructions.length, 4);
  const stayTransfer = decodeTransferCheckedInstruction(transaction.instructions[1], TOKEN_2022_PROGRAM_ID);
  const addOnTransfer = decodeTransferCheckedInstruction(transaction.instructions[3], TOKEN_2022_PROGRAM_ID);
  assert.ok(stayTransfer.keys.destination.pubkey.equals(getAssociatedTokenAddressSync(mint, recipient.publicKey, false, TOKEN_2022_PROGRAM_ID)));
  assert.ok(addOnTransfer.keys.destination.pubkey.equals(getAssociatedTokenAddressSync(mint, concierge, false, TOKEN_2022_PROGRAM_ID)));
  assert.equal(stayTransfer.data.amount + addOnTransfer.data.amount, 186_000_000n);

  const browserOrder = {
    recipient: recipient.publicKey.toBase58(), reference, total: 186, createdAt: order.createdAt, expiresAt: order.expiresAt,
    sponsored: { mint: mint.toBase58(), feePayer: signer.publicKey.toBase58(), addOns: { amount: 52.666667, wallet: concierge.toBase58() } },
  };
  verifySponsoredTransaction(browserOrder, buyer.publicKey.toBase58(), encoded);
  assert.throws(() => verifySponsoredTransaction({ ...browserOrder, sponsored: { ...browserOrder.sponsored, addOns: { amount: 52, wallet: concierge.toBase58() } } },
    buyer.publicKey.toBase58(), encoded), { status: 422 });
  assert.throws(() => verifySponsoredTransaction({ ...browserOrder, sponsored: { mint: mint.toBase58(), feePayer: signer.publicKey.toBase58() } },
    buyer.publicKey.toBase58(), encoded), { status: 422 });
});

test("an on-chain proof must credit both the stay and the add-on destinations", () => {
  const order = { mint: "M", destination: "STAY", reference: "R", units: 133_333_333, starts: 0, expires: 10, addOn: { destination: "ADDON", units: 52_666_667 } };
  const proof = {
    time: 5, success: true,
    credits: [{ destination: "STAY", mint: "M", delta: 133_333_333n }, { destination: "ADDON", mint: "M", delta: 52_666_667n }],
    transfers: [{ destination: "STAY", mint: "M", reference: "R", units: 133_333_333n }, { destination: "ADDON", mint: "M", reference: "R", units: 52_666_667n }],
  };
  assert.ok(matchesPayment(order, proof));
  assert.ok(!matchesPayment(order, { ...proof, credits: proof.credits.slice(0, 1), transfers: proof.transfers.slice(0, 1) }));
});
