import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, Transaction, type Finality } from "@solana/web3.js";
import bs58 from "bs58";
import { findBrowserPayment, verifySponsoredTransaction } from "../../src/features/browser-payment";
import { DEVNET_RPC } from "../../src/features/solana";

const blockhash = PublicKey.default.toBase58();

function paymentOrder() {
  const now = Date.now();
  return {
    recipient: Keypair.generate().publicKey.toBase58(),
    reference: Keypair.generate().publicKey.toBase58(),
    total: 1.8,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 20 * 60_000).toISOString(),
    sponsored: { mint: Keypair.generate().publicKey.toBase58(), feePayer: Keypair.generate().publicKey.toBase58() },
  };
}

// A sponsored DUSD transfer exactly as the Worker builds it, co-signed by the guest.
function sponsoredTransfer(order: ReturnType<typeof paymentOrder>, sponsor: Keypair, payer: Keypair, units = 1_800_000n) {
  const mint = new PublicKey(order.sponsored.mint);
  const recipient = new PublicKey(order.recipient);
  const destination = getAssociatedTokenAddressSync(mint, recipient, false, TOKEN_2022_PROGRAM_ID);
  const source = getAssociatedTokenAddressSync(mint, payer.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const transfer = createTransferCheckedInstruction(source, mint, destination, payer.publicKey, units, 6, [], TOKEN_2022_PROGRAM_ID);
  transfer.keys.push({ pubkey: new PublicKey(order.reference), isWritable: false, isSigner: false });
  const transaction = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: blockhash }).add(
    createAssociatedTokenAccountIdempotentInstruction(sponsor.publicKey, destination, recipient, mint, TOKEN_2022_PROGRAM_ID),
    transfer,
  );
  return { transaction, destination };
}

function rpcTransaction(transaction: Transaction, destination: PublicKey, order: ReturnType<typeof paymentOrder>) {
  const message = transaction.compileMessage();
  return {
    blockTime: Math.floor(Date.now() / 1000),
    slot: 100,
    transaction: {
      message: { ...message, accountKeys: message.accountKeys.map((key) => key.toBase58()) },
      signatures: transaction.signatures.map(({ signature }) => signature && bs58.encode(signature)),
    },
    meta: {
      err: null, fee: 10_000, preBalances: [], postBalances: [], preTokenBalances: [],
      postTokenBalances: [{
        accountIndex: message.accountKeys.findIndex((key) => key.equals(destination)),
        owner: order.recipient, mint: order.sponsored.mint, programId: TOKEN_2022_PROGRAM_ID.toBase58(),
        uiTokenAmount: { amount: "1800000", decimals: 6, uiAmount: 1.8, uiAmountString: "1.8" },
      }],
    },
  };
}

test("a confirmed transfer is reported as observed until it is final", async (t) => {
  const sponsor = Keypair.generate();
  const payer = Keypair.generate();
  const order = { ...paymentOrder(), sponsored: { ...paymentOrder().sponsored, feePayer: sponsor.publicKey.toBase58() } };
  const { transaction, destination } = sponsoredTransfer(order, sponsor, payer);
  transaction.sign(sponsor, payer);
  assert.ok(transaction.signature);
  const signature = bs58.encode(transaction.signature);
  const response = rpcTransaction(transaction, destination, order);
  let commitment: Finality = "confirmed";
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), DEVNET_RPC);
    const { id, method, params } = JSON.parse(String(init?.body));
    if (method === "getSignaturesForAddress") {
      assert.equal(params[0], order.reference);
      return Response.json({ jsonrpc: "2.0", id, result: [{ signature, slot: 100, err: null, memo: null, confirmationStatus: commitment }] });
    }
    assert.equal(method, "getTransaction");
    assert.equal(params[0], signature);
    const result = params[1].commitment === "finalized" && commitment === "confirmed" ? null : response;
    return Response.json({ jsonrpc: "2.0", id, result });
  });

  assert.deepEqual(await findBrowserPayment(order), { signature, finalized: false });
  commitment = "finalized";
  assert.deepEqual(await findBrowserPayment(order, signature), { signature, finalized: true });
  await assert.rejects(findBrowserPayment({ ...order, total: 1.81 }, signature), { status: 422 });
});

test("a rate-limited Devnet request preserves the retry delay", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429, headers: { "Retry-After": "17" } }));
  await assert.rejects(findBrowserPayment(paymentOrder()), { status: 429, retryAfterMs: 17_000 });
});

test("a DUSD receipt requires the exact Token-2022 transfer and its configured sponsoring payer", async (t) => {
  const sponsor = Keypair.generate();
  const payer = Keypair.generate();
  const order = { ...paymentOrder(), sponsored: { ...paymentOrder().sponsored, feePayer: sponsor.publicKey.toBase58() } };
  const { transaction, destination } = sponsoredTransfer(order, sponsor, payer);
  transaction.partialSign(sponsor);
  const partial = transaction.serialize({ requireAllSignatures: false }).toString("base64");
  verifySponsoredTransaction(order, payer.publicKey.toBase58(), partial);
  assert.throws(() => verifySponsoredTransaction({ ...order, total: 1.81 }, payer.publicKey.toBase58(), partial), { status: 422 });
  assert.throws(() => verifySponsoredTransaction({ ...order, reference: Keypair.generate().publicKey.toBase58() }, payer.publicKey.toBase58(), partial), { status: 422 });

  transaction.partialSign(payer);
  assert.ok(transaction.signature);
  const signature = bs58.encode(transaction.signature);
  const response = rpcTransaction(transaction, destination, order);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), DEVNET_RPC);
    const { id, method, params } = JSON.parse(String(init?.body));
    assert.equal(method, "getTransaction");
    assert.equal(params[0], signature);
    assert.equal(params[1].commitment, "finalized");
    return Response.json({ jsonrpc: "2.0", id, result: response });
  });
  assert.deepEqual(await findBrowserPayment(order, signature), { signature, finalized: true });
  await assert.rejects(findBrowserPayment({ ...order, sponsored: { ...order.sponsored, feePayer: payer.publicKey.toBase58() } }, signature), { status: 422 });
});
