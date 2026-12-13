import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { decodeTransferCheckedInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, SystemInstruction, SystemProgram, Transaction, type SignatureStatus } from "@solana/web3.js";
import { createWorker } from "../support/worker";

const origin = "https://danditrip.example";
const endpoint = origin + "/api/devnet/faucet/pay";

function faucet(t: TestContext, balance: number) {
  const blockhash = Keypair.generate().publicKey.toBase58();
  const results = {
    getGenesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    getBalance: { context: { slot: 1 }, value: balance },
    getMinimumBalanceForRentExemption: 890880,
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
  const post = (url = endpoint, body: object = { account: wallet.publicKey.toBase58() }) =>
    worker.fetch(new Request(url, { method: "POST", body: JSON.stringify(body) }));
  return { worker, signer, mint, wallet, post, results };
}

test("a new wallet can approve a sponsored Faucet claim with DUSD and minimum Devnet SOL", async (t) => {
  const { worker, signer, mint, wallet, post } = faucet(t, 0);
  const info = await worker.fetch(new Request(endpoint));
  assert.equal(info.status, 200);
  assert.deepEqual(await info.json(), { label: "Dandi Trip Faucet (Devnet)", icon: origin + "/icon.png" });
  const response = await post();
  assert.equal(response.status, 200);
  const { transaction, message } = await response.json() as { transaction: string; message: string };
  assert.match(message, /Devnet/);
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
  assert.equal(transfer.data.amount, 200_000_000n);
  const sol = claim.instructions.find((instruction) => instruction.programId.equals(SystemProgram.programId));
  assert.ok(sol);
  const topUp = SystemInstruction.decodeTransfer(sol);
  assert.ok(topUp.toPubkey.equals(wallet.publicKey));
  assert.equal(topUp.lamports, 890880n);
});

test("a funded wallet gets no SOL and cannot claim again through the browser while QR approval is pending", async (t) => {
  const { wallet, post } = faucet(t, 5_000_000);
  const first = await post();
  assert.equal(first.status, 200);
  const { transaction } = await first.json() as { transaction: string };
  const decoded = Transaction.from(Buffer.from(transaction, "base64"));
  assert.ok(decoded.instructions.every((instruction) => !instruction.programId.equals(SystemProgram.programId)));

  const repeated = await post();
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json() as { transaction: string }).transaction, transaction);

  const browser = await post(origin + "/api/devnet/faucet", { address: wallet.publicKey.toBase58() });
  assert.equal(browser.status, 409);
  assert.deepEqual(await browser.json(), { error: "faucet_wallet_approval_required" });
});

test("both claim paths recognize a confirmed Solana Pay claim", async (t) => {
  const { wallet, post, results } = faucet(t, 0);
  assert.equal((await post()).status, 200);
  results.getSignatureStatuses.value[0] = {
    slot: 2, confirmations: null, err: null, confirmationStatus: "finalized",
  };
  const repeated = await post();
  assert.equal(repeated.status, 409);
  assert.deepEqual(await repeated.json(), { error: "faucet_already_claimed" });
  const browser = await post(origin + "/api/devnet/faucet", { address: wallet.publicKey.toBase58() });
  assert.equal(browser.status, 200);
  const receipt = await browser.json() as { signature: string; transaction?: string };
  assert.ok(receipt.signature);
  assert.equal(receipt.transaction, undefined);
});
