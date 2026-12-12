import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeBurnCheckedInstruction,
  decodeMintToCheckedInstruction,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { verifySponsoredTransaction } from "../src/features/browser-payment";
import { MEMO_PROGRAM_ID, pointsAccount, pointsMintAddress, voucherMemo } from "../src/features/points";
import { verifyVoucherTransaction } from "../src/features/points-client";
import { createWorker, offCurveReference } from "./support/worker";

const relay = () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 2_000 });

function post(worker: ReturnType<typeof createWorker>["worker"], path: string, body: object) {
  return worker.fetch(new Request(`https://danditrip.example/api/devnet${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
}

async function openOrder(points: boolean) {
  const setup = createWorker({ DANDI_DEVNET_RPC_URL: "unreachable" });
  const reference = offCurveReference();
  const response = await post(setup.worker, "/orders", {
    listingId: "gwangan-window", checkIn: "2090-01-01", checkOut: "2090-01-03", guests: 1, reference, points,
  });
  assert.equal(response.status, 201);
  const order = await response.json() as {
    id: string; amount: number; points: number; pointsMint?: string; createdAt: string; expiresAt: string;
  };
  return { ...setup, reference, order };
}

test("config publishes the points mint derived from the sponsor key", async () => {
  const { worker, signer } = createWorker();
  const config = await (await worker.fetch(new Request("https://danditrip.example/api/devnet/config"))).json() as { pointsMint: string };
  assert.equal(config.pointsMint, (await pointsMintAddress(signer.publicKey)).toBase58());
});

test("a two-night order earns 2,000 points minted inside the same payment transaction", async () => {
  const { worker, signer, recipient, mint, reference, order } = await openOrder(true);
  const pointsMint = await pointsMintAddress(signer.publicKey);
  assert.equal(order.points, 2_000);
  assert.equal(order.pointsMint, pointsMint.toBase58());

  const guest = Keypair.generate().publicKey;
  const response = await post(worker, `/pay/${order.id}`, { account: guest.toBase58(), ...relay() });
  assert.equal(response.status, 200);
  const { transaction } = await response.json() as { transaction: string };
  const decoded = Transaction.from(Buffer.from(transaction, "base64"));
  const mintTo = decodeMintToCheckedInstruction(decoded.instructions.at(-1)!, TOKEN_2022_PROGRAM_ID);
  assert.ok(mintTo.keys.mint.pubkey.equals(pointsMint));
  assert.ok(mintTo.keys.destination.pubkey.equals(pointsAccount(pointsMint, guest)));
  assert.ok(mintTo.keys.authority.pubkey.equals(signer.publicKey), "only the sponsor can mint points");
  assert.equal(mintTo.data.amount, 2_000n);
  assert.ok(transaction.length <= 1_644, "fits the size the browser accepts");

  const browserOrder = {
    recipient: recipient.publicKey.toBase58(), reference, total: order.amount, createdAt: order.createdAt, expiresAt: order.expiresAt,
    sponsored: { mint: mint.toBase58(), feePayer: signer.publicKey.toBase58(), points: order.points, pointsMint: order.pointsMint },
  };
  assert.doesNotThrow(() => verifySponsoredTransaction(browserOrder, guest.toBase58(), transaction));
  assert.throws(() => verifySponsoredTransaction({ ...browserOrder, sponsored: { ...browserOrder.sponsored, points: 3_000 } }, guest.toBase58(), transaction));
  assert.throws(() => verifySponsoredTransaction({ ...browserOrder, sponsored: { ...browserOrder.sponsored, points: 0 } }, guest.toBase58(), transaction));
});

test("an order without points leaves the payment transaction unchanged", async () => {
  const { worker, order } = await openOrder(false);
  assert.equal(order.points, 0);
  assert.equal(order.pointsMint, undefined);
  const response = await post(worker, `/pay/${order.id}`, { account: Keypair.generate().publicKey.toBase58(), ...relay() });
  const { transaction } = await response.json() as { transaction: string };
  assert.equal(Transaction.from(Buffer.from(transaction, "base64")).instructions.length, 2);
});

test("points setup returns a sponsor-signed mint creation at the derived address, a few times a day at most", async () => {
  const { worker, signer } = createWorker({ DANDI_DEVNET_RPC_URL: "unreachable" });
  const pointsMint = await pointsMintAddress(signer.publicKey);
  const response = await post(worker, "/points/setup", relay());
  assert.equal(response.status, 200);
  const body = await response.json() as { transaction: string; pointsMint: string };
  assert.equal(body.pointsMint, pointsMint.toBase58());
  const transaction = Transaction.from(Buffer.from(body.transaction, "base64"));
  assert.ok(transaction.verifySignatures(true), "nothing else has to sign");
  assert.equal(transaction.instructions.length, 5);
  assert.ok(transaction.instructions[0].programId.equals(SystemProgram.programId));
  assert.ok(transaction.instructions[0].keys[1].pubkey.equals(pointsMint));
  for (let attempt = 1; attempt < 5; attempt += 1) assert.equal((await post(worker, "/points/setup", relay())).status, 200);
  assert.equal((await post(worker, "/points/setup", relay())).status, 429);
});

test("an exchange request burns the guest's points with a memo, and the browser rejects a changed amount", async () => {
  const { worker, signer } = createWorker({ DANDI_DEVNET_RPC_URL: "unreachable" });
  const guest = Keypair.generate().publicKey;
  for (const amount of [0, 999, 1_500, 51_000, "1000"]) {
    const response = await post(worker, "/points/redeem", { account: guest.toBase58(), amount, ...relay() });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "invalid_voucher_amount" });
  }
  assert.equal((await post(worker, "/points/redeem", { account: signer.publicKey.toBase58(), amount: 1_000, ...relay() })).status, 400);

  const response = await post(worker, "/points/redeem", { account: guest.toBase58(), amount: 2_000, ...relay() });
  assert.equal(response.status, 200);
  const { code, transaction } = await response.json() as { code: string; transaction: string };
  assert.match(code, /^DB-[0-9A-Z]{4}-[0-9A-Z]{4}$/);

  const pointsMint = await pointsMintAddress(signer.publicKey);
  const decoded = Transaction.from(Buffer.from(transaction, "base64"));
  assert.ok(decoded.feePayer?.equals(signer.publicKey));
  const burn = decodeBurnCheckedInstruction(decoded.instructions[0], TOKEN_2022_PROGRAM_ID);
  assert.ok(burn.keys.owner.pubkey.equals(guest), "only the guest can burn their points");
  assert.ok(burn.keys.account.pubkey.equals(pointsAccount(pointsMint, guest)));
  assert.equal(burn.data.amount, 2_000n);
  assert.ok(decoded.instructions[1].programId.equals(MEMO_PROGRAM_ID));
  assert.equal(Buffer.from(decoded.instructions[1].data).toString("utf8"), voucherMemo(code, 2_000));
  const guestSlot = decoded.signatures.find(({ publicKey }) => publicKey.equals(guest));
  assert.ok(guestSlot && !guestSlot.signature, "the guest's wallet still has to approve");

  const feePayer = signer.publicKey.toBase58();
  assert.doesNotThrow(() => verifyVoucherTransaction(guest.toBase58(), feePayer, pointsMint.toBase58(), 2_000, code, transaction));
  assert.throws(() => verifyVoucherTransaction(guest.toBase58(), feePayer, pointsMint.toBase58(), 1_000, code, transaction));
  assert.throws(() => verifyVoucherTransaction(guest.toBase58(), feePayer, new PublicKey(guest).toBase58(), 2_000, code, transaction));
});
