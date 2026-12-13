import assert from "node:assert/strict";
import test from "node:test";
import { decodeTransferCheckedInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, SystemInstruction, SystemProgram, Transaction } from "@solana/web3.js";
import { DevnetState } from "../../worker/index";
import { MemoryStorage } from "../support/worker";

function relayedFaucet() {
  const signer = Keypair.generate();
  const worker = new DevnetState({ storage: new MemoryStorage() }, {
    ASSETS: { fetch: async () => new Response("static") },
    DEVNET_STATE: {} as never,
    DANDI_DEVNET_MINT: Keypair.generate().publicKey.toBase58(),
    DANDI_DEVNET_RECIPIENT: Keypair.generate().publicKey.toBase58(),
    DANDI_DEVNET_SIGNER_KEY: JSON.stringify(Array.from(signer.secretKey)),
    DANDI_DEVNET_RPC_URL: "unreachable",
  });
  const address = Keypair.generate().publicKey.toBase58();
  const claim = async (body: object = {}) => {
    const response = await worker.fetch(new Request("https://danditrip.example/api/devnet/faucet", {
      method: "POST",
      body: JSON.stringify({ address, blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 1_000, ...body }),
    }));
    return { status: response.status, body: await response.json() as { signature: string; transaction: string; amount: number } };
  };
  return { claim, signer, address };
}

test("each new click sends 1,000 USDC and 0.002 SOL from the sponsor", async () => {
  const { claim, signer, address } = relayedFaucet();
  const first = await claim({ claimId: crypto.randomUUID() });
  assert.equal(first.status, 200);
  assert.equal(first.body.amount, 1_000);
  const transaction = Transaction.from(Buffer.from(first.body.transaction, "base64"));
  const transfer = decodeTransferCheckedInstruction(transaction.instructions[1], TOKEN_2022_PROGRAM_ID);
  assert.equal(transfer.data.amount, 1_000_000_000n);
  assert.ok(transaction.feePayer?.equals(signer.publicKey));
  assert.ok(transaction.verifySignatures());
  assert.ok(transaction.instructions[2].programId.equals(SystemProgram.programId));
  const sol = SystemInstruction.decodeTransfer(transaction.instructions[2]);
  assert.ok(sol.fromPubkey.equals(signer.publicKey));
  assert.equal(sol.toPubkey.toBase58(), address);
  assert.equal(sol.lamports, 2_000_000n);
});

test("a second click for the same wallet gets a fresh transfer, while a repeated request does not", async () => {
  const { claim } = relayedFaucet();
  const blockhash = Keypair.generate().publicKey.toBase58();
  const claimId = crypto.randomUUID();
  const first = await claim({ claimId, blockhash });
  const repeated = await claim({ claimId, blockhash });
  const second = await claim({ claimId: crypto.randomUUID(), blockhash });
  assert.equal(first.status, 200);
  assert.equal(repeated.body.signature, first.body.signature);
  assert.equal(second.status, 200);
  assert.notEqual(second.body.signature, first.body.signature);
});

test("a claim that never landed is re-signed only for its own signature, up to the retry limit", async () => {
  const { claim } = relayedFaucet();
  const first = await claim();

  const repeat = await claim();
  assert.equal(repeat.body.signature, first.body.signature, "a plain repeat returns the same transaction");
  const wrong = await claim({ retry: "1".repeat(88) });
  assert.equal(wrong.body.signature, first.body.signature, "a retry for another signature changes nothing");

  let previous = first.body.signature;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const retried = await claim({ retry: previous });
    assert.equal(retried.status, 200);
    assert.notEqual(retried.body.signature, previous, "a retry signs a fresh transaction");
    assert.ok(Transaction.from(Buffer.from(retried.body.transaction, "base64")).verifySignatures());
    previous = retried.body.signature;
  }
  const exhausted = await claim({ retry: previous });
  assert.equal(exhausted.status, 429);
});
