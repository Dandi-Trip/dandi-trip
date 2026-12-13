import assert from "node:assert/strict";
import test from "node:test";
import { decodeTransferCheckedInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, SystemInstruction, SystemProgram, Transaction } from "@solana/web3.js";
import { createWorker } from "../support/worker";

const origin = "https://danditrip.example";
const firstId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";

test("pasted address faucet signs 1,000 USDC and 0.002 SOL without a wallet signature or Worker RPC", async () => {
  const { worker, signer, mint } = createWorker({ DANDI_DEVNET_RPC_URL: "unreachable" });
  const wallet = Keypair.generate().publicKey;
  const blockhash = Keypair.generate().publicKey.toBase58();
  const post = (claimId: string) => worker.fetch(new Request(`${origin}/api/devnet/faucet`, {
    method: "POST", body: JSON.stringify({ address: wallet.toBase58(), claimId, blockhash, lastValidBlockHeight: 2000 }),
  }));

  const first = await post(firstId);
  assert.equal(first.status, 200);
  const firstBody = await first.json() as { transaction: string; signature: string; amount: number };
  assert.equal(firstBody.amount, 1000);
  const transaction = Transaction.from(Buffer.from(firstBody.transaction, "base64"));
  assert.ok(transaction.feePayer?.equals(signer.publicKey));
  assert.ok(transaction.verifySignatures());
  assert.equal(transaction.signatures.length, 1);
  const token = transaction.instructions.find((instruction) => instruction.programId.equals(TOKEN_2022_PROGRAM_ID));
  const sol = transaction.instructions.find((instruction) => instruction.programId.equals(SystemProgram.programId));
  assert.ok(token && sol);
  assert.ok(decodeTransferCheckedInstruction(token, TOKEN_2022_PROGRAM_ID).keys.mint.pubkey.equals(mint));
  assert.equal(decodeTransferCheckedInstruction(token, TOKEN_2022_PROGRAM_ID).data.amount, 1_000_000_000n);
  assert.ok(SystemInstruction.decodeTransfer(sol).toPubkey.equals(wallet));
  assert.equal(SystemInstruction.decodeTransfer(sol).lamports, 2_000_000n);

  const repeat = await post(firstId);
  assert.equal(repeat.status, 200);
  assert.equal((await repeat.json() as { signature: string }).signature, firstBody.signature);
  const next = await post(secondId);
  assert.equal(next.status, 200);
  assert.notEqual((await next.json() as { signature: string }).signature, firstBody.signature);
});
