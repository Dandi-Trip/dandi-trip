import assert from "node:assert/strict";
import test from "node:test";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { createWorker, offCurveReference } from "./support/worker";

// Without a reachable RPC the Worker signs against a browser-relayed blockhash, the same path production uses.
async function openOrder() {
  const setup = createWorker({ DANDI_DEVNET_RPC_URL: "unreachable" });
  const reference = offCurveReference();
  const response = await setup.worker.fetch(new Request("https://danditrip.example/api/devnet/orders", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ listingId: "gwangan-window", checkIn: "2090-01-01", checkOut: "2090-01-03", guests: 1, reference }),
  }));
  assert.equal(response.status, 201);
  const order = await response.json() as { id: string; amount: number; payUrl: string };
  return { ...setup, reference, order };
}

function requestPayment(worker: ReturnType<typeof createWorker>["worker"], id: string, body: object) {
  return worker.fetch(new Request(`https://danditrip.example/api/devnet/pay/${id}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
}

test("Solana Pay link points wallets at the order's transaction request", async () => {
  const { order } = await openOrder();
  assert.equal(order.payUrl, `solana:https://danditrip.example/api/devnet/pay/${order.id}`);
});

test("Solana Pay request returns a sponsor-signed DUSD transfer that carries the order reference", async () => {
  const { worker, signer, recipient, mint, reference, order } = await openOrder();
  const guest = Keypair.generate().publicKey;
  const blockhash = Keypair.generate().publicKey.toBase58();

  const response = await requestPayment(worker, order.id, { account: guest.toBase58(), blockhash, lastValidBlockHeight: 2_000 });
  assert.equal(response.status, 200);
  const payload = await response.json() as { transaction: string; message: string };
  assert.equal(payload.message, "Pay Dandi Trip with Devnet DUSD. Network fees are sponsored.");

  const transaction = Transaction.from(Buffer.from(payload.transaction, "base64"));
  assert.ok(transaction.feePayer?.equals(signer.publicKey), "Dandi Trip's sponsor pays the network fee");
  assert.equal(transaction.recentBlockhash, blockhash);
  assert.ok(transaction.verifySignatures(false), "sponsor signature is valid");
  const guestSlot = transaction.signatures.find(({ publicKey }) => publicKey.equals(guest));
  assert.ok(guestSlot && !guestSlot.signature, "the guest's wallet still has to approve");

  const [createAccount, transfer] = transaction.instructions;
  assert.ok(createAccount.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID));
  assert.ok(transfer.programId.equals(TOKEN_2022_PROGRAM_ID));
  const destination = getAssociatedTokenAddressSync(mint, recipient.publicKey, false, TOKEN_2022_PROGRAM_ID);
  assert.ok(transfer.keys[1].pubkey.equals(mint));
  assert.ok(transfer.keys[2].pubkey.equals(destination));
  assert.ok(transfer.keys[3].pubkey.equals(guest));
  assert.ok(transfer.keys.some(({ pubkey }) => pubkey.equals(new PublicKey(reference))), "reference key lets the browser find the payment");
  assert.equal(Buffer.from(transfer.data).readBigUInt64LE(1), BigInt(Math.round(order.amount * 1_000_000)));
});

test("Solana Pay request refuses the sponsor and recipient wallets as payers", async () => {
  const { worker, signer, recipient, order } = await openOrder();
  const blockhash = Keypair.generate().publicKey.toBase58();
  for (const account of [signer.publicKey, recipient.publicKey]) {
    const response = await requestPayment(worker, order.id, { account: account.toBase58(), blockhash, lastValidBlockHeight: 2_000 });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_account" });
  }
});

test("Solana Pay request keeps an order with the first wallet that claimed it", async () => {
  const { worker, order } = await openOrder();
  const blockhash = Keypair.generate().publicKey.toBase58();
  const first = await requestPayment(worker, order.id, { account: Keypair.generate().publicKey.toBase58(), blockhash, lastValidBlockHeight: 2_000 });
  assert.equal(first.status, 200);
  const second = await requestPayment(worker, order.id, { account: Keypair.generate().publicKey.toBase58(), blockhash, lastValidBlockHeight: 2_000 });
  assert.equal(second.status, 409);
  assert.deepEqual(await second.json(), { error: "order_already_claimed" });
});
