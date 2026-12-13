import assert from "node:assert/strict";
import test from "node:test";
import { decodeTransferCheckedInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, Transaction } from "@solana/web3.js";
import { FAUCET_AMOUNT } from "../../worker/faucet";
import { createWorker, offCurveReference } from "../support/worker";

function faucetQr() {
  const { worker, signer, recipient } = createWorker({ DANDI_DEVNET_RPC_URL: "unreachable" });
  const call = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://danditrip.example/api/devnet/${path}`, init));
  const post = (path: string, body: object) => call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  // The page showing the QR relays a recent blockhash; the scanning wallet sends only its account.
  const relay = (lastValidBlockHeight = 1_000) => post("blockhash", { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight });
  return { call, post, relay, signer, recipient };
}

test("the faucet QR is a Solana Pay transaction request the scanning wallet only approves", async () => {
  const { call, post, relay, signer } = faucetQr();
  const reference = offCurveReference();
  const label = await call(`faucet/pay/${reference}`);
  assert.equal(label.status, 200);
  assert.equal((await label.json() as { label: string }).label, "Dandi Trip DUSD Faucet");

  assert.equal((await post(`faucet/pay/${reference}`, { account: Keypair.generate().publicKey.toBase58() })).status, 503, "no blockhash relayed yet");
  assert.equal((await relay()).status, 200);

  const wallet = Keypair.generate();
  const response = await post(`faucet/pay/${reference}`, { account: wallet.publicKey.toBase58() });
  assert.equal(response.status, 200);
  const { transaction: encoded } = await response.json() as { transaction: string };
  const transaction = Transaction.from(Buffer.from(encoded, "base64"));
  assert.ok(transaction.feePayer?.equals(signer.publicKey), "the faucet pays the fee");
  assert.ok(transaction.verifySignatures(false));
  assert.equal(transaction.signatures.find(({ publicKey }) => publicKey.equals(wallet.publicKey))?.signature, null, "the wallet still has to approve");
  const transfer = decodeTransferCheckedInstruction(transaction.instructions[1], TOKEN_2022_PROGRAM_ID);
  assert.equal(transfer.data.amount, BigInt(FAUCET_AMOUNT) * 1_000_000n);
  assert.ok(transfer.keys.owner.pubkey.equals(signer.publicKey), "tokens come from the faucet wallet");
  assert.equal(transaction.instructions[1].keys.at(-1)?.pubkey.toBase58(), reference, "the page finds the transfer by its reference");

  const rescan = await post(`faucet/pay/${reference}`, { account: wallet.publicKey.toBase58() });
  assert.equal((await rescan.json() as { transaction: string }).transaction, encoded, "a rescan gets the same transaction");
});

test("the faucet QR refuses operating wallets and a second claim after the first expired three times", async () => {
  const { post, relay, signer, recipient } = faucetQr();
  await relay();
  for (const account of [signer.publicKey, recipient.publicKey]) {
    assert.equal((await post(`faucet/pay/${offCurveReference()}`, { account: account.toBase58() })).status, 400);
  }
  const wallet = Keypair.generate().publicKey.toBase58();
  assert.equal((await post(`faucet/pay/${offCurveReference()}`, { account: wallet })).status, 200);
  let height = 1_000;
  for (let retry = 1; retry <= 3; retry += 1) {
    height += 200;
    await relay(height);
    assert.equal((await post(`faucet/pay/${offCurveReference()}`, { account: wallet })).status, 200, "an expired claim is re-signed");
  }
  await relay(height + 200);
  assert.equal((await post(`faucet/pay/${offCurveReference()}`, { account: wallet })).status, 429);
});
