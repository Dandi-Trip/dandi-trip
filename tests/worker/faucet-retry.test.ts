import assert from "node:assert/strict";
import test from "node:test";
import { decodeTransferCheckedInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, Transaction } from "@solana/web3.js";
import { DevnetState } from "../../worker/index";
import { FAUCET_AMOUNT } from "../../worker/faucet";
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
  return { claim };
}

test("each faucet claim sends 200 DUSD", async () => {
  const { claim } = relayedFaucet();
  const first = await claim();
  assert.equal(first.status, 200);
  assert.equal(first.body.amount, 200);
  const transfer = decodeTransferCheckedInstruction(Transaction.from(Buffer.from(first.body.transaction, "base64")).instructions[1], TOKEN_2022_PROGRAM_ID);
  assert.equal(transfer.data.amount, BigInt(FAUCET_AMOUNT) * 1_000_000n);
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
