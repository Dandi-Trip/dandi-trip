import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { decodeTransferCheckedInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, SystemInstruction, SystemProgram, Transaction, type SignatureStatus } from "@solana/web3.js";
import { createWorker } from "../support/worker";

const origin = "https://danditrip.example";
const endpoint = origin + "/api/devnet/faucet/pay";
const firstId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";

function faucet(t: TestContext) {
  const blockhash = Keypair.generate().publicKey.toBase58();
  const results = {
    getGenesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    getLatestBlockhash: { context: { slot: 1 }, value: { blockhash, lastValidBlockHeight: 200 } },
    getBlockHeight: 180,
    getSignatureStatuses: { context: { slot: 1 }, value: [null] as Array<SignatureStatus | null> },
  };
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { id, method } = JSON.parse(String(init.body)) as { id: string; method: keyof typeof results };
    assert.ok(method in results, `Unexpected RPC call: ${method}`);
    return Response.json({ jsonrpc: "2.0", id, result: results[method] });
  });
  const { worker, signer, mint } = createWorker();
  const wallet = Keypair.generate();
  const post = (claimId = firstId) => worker.fetch(new Request(`${endpoint}?claimId=${claimId}`, {
    method: "POST", body: JSON.stringify({ account: wallet.publicKey.toBase58() }),
  }));
  return { worker, signer, mint, wallet, post, results };
}

test("a zero-SOL wallet can approve a sponsored 1,000 USDC and 0.002 SOL claim", async (t) => {
  const { worker, signer, mint, wallet, post } = faucet(t);
  const info = await worker.fetch(new Request(`${endpoint}?claimId=${firstId}`));
  assert.equal(info.status, 200);
  assert.deepEqual(await info.json(), { label: "Dandi Trip USDC Faucet (Devnet)", icon: origin + "/brand/usdc-token.png" });
  const response = await post();
  assert.equal(response.status, 200);
  const { transaction, message } = await response.json() as { transaction: string; message: string };
  assert.match(message, /1000 USDC and 0\.002 SOL/);
  const claim = Transaction.from(Buffer.from(transaction, "base64"));
  assert.ok(claim.feePayer?.equals(signer.publicKey));
  assert.equal(claim.signatures.length, 2);
  assert.ok(claim.verifySignatures(false));
  assert.equal(claim.signatures[1].signature, null);
  assert.ok(claim.signatures[1].publicKey.equals(wallet.publicKey));
  claim.partialSign(wallet);
  assert.ok(claim.verifySignatures());
  const tokens = claim.instructions.find((instruction) => instruction.programId.equals(TOKEN_2022_PROGRAM_ID));
  assert.ok(tokens);
  const transfer = decodeTransferCheckedInstruction(tokens, TOKEN_2022_PROGRAM_ID);
  assert.ok(transfer.keys.mint.pubkey.equals(mint));
  assert.equal(transfer.data.amount, 1_000_000_000n);
  const sol = claim.instructions.find((instruction) => instruction.programId.equals(SystemProgram.programId));
  assert.ok(sol);
  const topUp = SystemInstruction.decodeTransfer(sol);
  assert.ok(topUp.toPubkey.equals(wallet.publicKey));
  assert.equal(topUp.lamports, 2_000_000n);
});

test("the same QR is idempotent and a new QR pays the same wallet again", async (t) => {
  const { post } = faucet(t);
  const first = await post();
  assert.equal(first.status, 200);
  const { transaction } = await first.json() as { transaction: string };
  const repeated = await post();
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json() as { transaction: string }).transaction, transaction);
  const next = await post(secondId);
  assert.equal(next.status, 200);
  const nextTransaction = (await next.json() as { transaction: string }).transaction;
  assert.notEqual(nextTransaction, transaction);
  const decoded = Transaction.from(Buffer.from(nextTransaction, "base64"));
  const sol = decoded.instructions.find((instruction) => instruction.programId.equals(SystemProgram.programId));
  assert.ok(sol);
  assert.equal(SystemInstruction.decodeTransfer(sol).lamports, 2_000_000n);
});

test("a confirmed QR claim cannot be replayed, while another claim ID can be used", async (t) => {
  const { wallet, post, results, worker } = faucet(t);
  assert.equal((await post()).status, 200);
  results.getSignatureStatuses.value[0] = {
    slot: 2, confirmations: null, err: null, confirmationStatus: "finalized",
  };
  const repeated = await post();
  assert.equal(repeated.status, 409);
  assert.deepEqual(await repeated.json(), { error: "faucet_already_claimed" });
  const direct = await worker.fetch(new Request(origin + "/api/devnet/faucet", {
    method: "POST", body: JSON.stringify({ address: wallet.publicKey.toBase58(), claimId: firstId }),
  }));
  assert.equal(direct.status, 200);
  const receipt = await direct.json() as { amount: number; signature: string };
  assert.equal(receipt.amount, 1000);
  assert.equal(typeof receipt.signature, "string");
  assert.equal((await post(secondId)).status, 200);
});

test("Solana Pay requires a claim ID", async (t) => {
  const { worker, wallet } = faucet(t);
  const response = await worker.fetch(new Request(endpoint, {
    method: "POST", body: JSON.stringify({ account: wallet.publicKey.toBase58() }),
  }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_claim_id" });
});
