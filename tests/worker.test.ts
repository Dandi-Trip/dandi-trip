import assert from "node:assert/strict";
import test from "node:test";
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { DevnetState } from "../worker/index";

class MemoryStorage {
  private readonly values = new Map<string, unknown>();

  async get<T>(key: string) {
    return this.values.get(key) as T | undefined;
  }

  async put<T>(key: string, value: T) {
    this.values.set(key, value);
  }

  async delete(key: string) {
    return this.values.delete(key);
  }

  async transaction<T>(callback: (storage: this) => Promise<T>) {
    return callback(this);
  }
}

function createWorker() {
  const signer = Keypair.generate();
  const recipient = Keypair.generate();
  const mint = Keypair.generate().publicKey;
  const storage = new MemoryStorage();
  const worker = new DevnetState({ storage }, {
    ASSETS: { fetch: async () => new Response("static") },
    DEVNET_STATE: {} as never,
    DANDI_DEVNET_MINT: mint.toBase58(),
    DANDI_DEVNET_RECIPIENT: recipient.publicKey.toBase58(),
    DANDI_DEVNET_SIGNER_KEY: JSON.stringify(Array.from(signer.secretKey)),
  });
  return { worker, storage, signer, recipient, mint };
}

function offCurveReference() {
  let candidate = new PublicKey(new Uint8Array(32));
  while (PublicKey.isOnCurve(candidate.toBytes())) {
    candidate = new PublicKey(crypto.getRandomValues(new Uint8Array(32)));
  }
  return candidate.toBase58();
}

test("order endpoint uses the published listing price and a bounded hold", async () => {
  const { worker, signer, recipient, mint } = createWorker();
  const now = Date.now();
  const details = {
    listingId: "gwangan-window",
    checkIn: "2090-01-01",
    checkOut: "2090-01-04",
    guests: 2,
    reference: offCurveReference(),
  };
  const request = new Request("https://danditrip.example/api/devnet/orders", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(details),
  });

  const response = await worker.fetch(request);
  const order = await response.json() as Record<string, unknown>;

  assert.equal(response.status, 201);
  assert.equal(order.amount, 5.4);
  assert.equal(order.mint, mint.toBase58());
  assert.equal(order.recipient, recipient.publicKey.toBase58());
  assert.equal(order.feePayer, signer.publicKey.toBase58());
  assert.equal(typeof order.id, "string");
  assert.equal(typeof order.payUrl, "string");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const createdAt = Date.parse(String(order.createdAt));
  const expiresAt = Date.parse(String(order.expiresAt));
  assert.ok(createdAt >= now);
  assert.equal(expiresAt - createdAt, 20 * 60_000);

  const retry = await worker.fetch(new Request("https://danditrip.example/api/devnet/orders", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(details),
  }));
  const retriedOrder = await retry.json() as Record<string, unknown>;
  assert.equal(retry.status, 200);
  assert.equal(retriedOrder.id, order.id);

  const metadata = await worker.fetch(new Request(`https://danditrip.example/api/devnet/pay/${order.id}`));
  assert.equal(metadata.status, 200);
  assert.equal((await metadata.json() as { label: string }).label, "Dandi Trip");
});

test("order endpoint rejects unknown stays and invalid guest counts", async () => {
  const { worker } = createWorker();
  const reference = Keypair.generate().publicKey.toBase58();
  for (const listingId of ["missing-listing", "gwangan-window"]) {
    const response = await worker.fetch(new Request("https://danditrip.example/api/devnet/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        listingId,
        checkIn: "2090-01-01",
        checkOut: "2090-01-04",
        guests: listingId === "gwangan-window" ? 99 : 1,
        reference,
      }),
    }));
    const payload = await response.json() as { error?: string };
    assert.equal(response.status, 400);
    assert.equal(payload.error, "invalid_order");
  }
});

test("faucet claims require a configured service and valid wallet", async () => {
  const worker = new DevnetState({ storage: new MemoryStorage() }, {
    ASSETS: { fetch: async () => new Response("static") },
    DEVNET_STATE: {} as never,
  });
  const unconfigured = await worker.fetch(new Request("https://danditrip.example/api/devnet/faucet", {
    method: "POST", body: JSON.stringify({ address: Keypair.generate().publicKey.toBase58() }),
  }));
  assert.equal(unconfigured.status, 503);

  const { worker: configuredWorker } = createWorker();
  const invalid = await configuredWorker.fetch(new Request("https://danditrip.example/api/devnet/faucet", {
    method: "POST", body: JSON.stringify({ address: "not-a-wallet" }),
  }));
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: "invalid_address" });
});

test("faucet signs with a browser-relayed blockhash when the Worker can't reach Devnet", async () => {
  const signer = Keypair.generate();
  const worker = new DevnetState({ storage: new MemoryStorage() }, {
    ASSETS: { fetch: async () => new Response("static") },
    DEVNET_STATE: {} as never,
    DANDI_DEVNET_MINT: Keypair.generate().publicKey.toBase58(),
    DANDI_DEVNET_RECIPIENT: Keypair.generate().publicKey.toBase58(),
    DANDI_DEVNET_SIGNER_KEY: JSON.stringify(Array.from(signer.secretKey)),
    DANDI_DEVNET_RPC_URL: "unreachable",
  });
  const claim = (body: object) => worker.fetch(new Request("https://danditrip.example/api/devnet/faucet", {
    method: "POST", body: JSON.stringify({ address: Keypair.generate().publicKey.toBase58(), ...body }),
  }));
  assert.equal((await claim({})).status, 502);

  const blockhash = Keypair.generate().publicKey.toBase58();
  const response = await claim({ blockhash, lastValidBlockHeight: 1_000 });
  assert.equal(response.status, 200);
  const payload = await response.json() as { transaction: string; lastValidBlockHeight: number };
  const transaction = Transaction.from(Buffer.from(payload.transaction, "base64"));
  assert.equal(transaction.recentBlockhash, blockhash);
  assert.ok(transaction.feePayer?.equals(signer.publicKey));
  assert.ok(transaction.verifySignatures());
  assert.equal(payload.lastValidBlockHeight, 1_000);

  const relay = await worker.fetch(new Request("https://danditrip.example/api/devnet/blockhash", {
    method: "POST", body: JSON.stringify({ blockhash: "bad" }),
  }));
  assert.equal(relay.status, 400);
});
