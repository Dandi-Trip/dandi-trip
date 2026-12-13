import assert from "node:assert/strict";
import test from "node:test";
import { Keypair } from "@solana/web3.js";
import { DevnetState } from "../../worker/index";
import { MemoryStorage } from "../support/worker";

test("the direct-address faucet endpoint is disabled", async () => {
  const worker = new DevnetState({ storage: new MemoryStorage() }, {
    ASSETS: { fetch: async () => new Response("static") },
    DEVNET_STATE: {} as never,
    DANDI_DEVNET_MINT: Keypair.generate().publicKey.toBase58(),
    DANDI_DEVNET_RECIPIENT: Keypair.generate().publicKey.toBase58(),
    DANDI_DEVNET_SIGNER_KEY: JSON.stringify(Array.from(Keypair.generate().secretKey)),
  });
  const response = await worker.fetch(new Request("https://danditrip.example/api/devnet/faucet", {
    method: "POST", body: JSON.stringify({ address: Keypair.generate().publicKey.toBase58() }),
  }));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
});
