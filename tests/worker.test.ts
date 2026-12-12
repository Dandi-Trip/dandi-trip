import assert from "node:assert/strict";
import test from "node:test";
import { Keypair, Transaction } from "@solana/web3.js";
import { DevnetState } from "../worker/index";
import { MemoryStorage, createWorker, offCurveReference } from "./support/worker";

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

test("faucet explains token-account and operating-wallet addresses", async () => {
  const { worker, signer, recipient, mint } = createWorker();
  const claim = (address: string) => worker.fetch(new Request("https://danditrip.example/api/devnet/faucet", {
    method: "POST", body: JSON.stringify({ address }),
  }));

  const offCurve = await claim(offCurveReference());
  assert.equal(offCurve.status, 400);
  assert.deepEqual(await offCurve.json(), { error: "address_not_wallet" });

  for (const reserved of [signer.publicKey, recipient.publicKey, mint]) {
    const response = await claim(reserved.toBase58());
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "reserved_address" });
  }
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
