import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  createTransferInstruction,
  decodeTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, Transaction, type Finality } from "@solana/web3.js";
import bs58 from "bs58";
import { buildBrowserPayment, findBrowserPayment, verifySponsoredTransaction } from "../src/features/browser-payment";
import { DEMO_RECIPIENT, DEVNET_RPC, USDC_MINT } from "../src/features/solana";

const mint = new PublicKey(USDC_MINT);
const blockhash = PublicKey.default.toBase58();

function paymentOrder() {
  const now = Date.now();
  return {
    recipient: DEMO_RECIPIENT,
    reference: Keypair.generate().publicKey.toBase58(),
    total: 1.8,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 20 * 60_000).toISOString(),
  };
}

test("a confirmed Devnet transfer blocks another payment while the browser waits for finality", async (t) => {
  const order = paymentOrder();
  const payer = Keypair.generate();
  const destination = getAssociatedTokenAddressSync(mint, new PublicKey(order.recipient));
  const transfer = createTransferInstruction(getAssociatedTokenAddressSync(mint, payer.publicKey), destination, payer.publicKey, 1_800_000);
  transfer.keys.push({ pubkey: new PublicKey(order.reference), isWritable: false, isSigner: false });
  const transaction = new Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash }).add(transfer);
  transaction.sign(payer);
  assert.ok(transaction.signature);
  const signature = bs58.encode(transaction.signature);
  const message = transaction.compileMessage();
  const credit = {
    accountIndex: message.accountKeys.findIndex((key) => key.equals(destination)),
    owner: order.recipient,
    mint: USDC_MINT,
    uiTokenAmount: { amount: "1800000", decimals: 6, uiAmount: 1.8, uiAmountString: "1.8" },
  };
  const response = {
    blockTime: Math.floor(Date.now() / 1000),
    slot: 100,
    transaction: {
      message: { ...message, accountKeys: message.accountKeys.map((key) => key.toBase58()) },
      signatures: [signature],
    },
    meta: { err: null, fee: 5000, preBalances: [], postBalances: [], preTokenBalances: [], postTokenBalances: [credit] },
  };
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
  await assert.rejects(buildBrowserPayment(order, payer.publicKey.toBase58()), { status: 409 });
  commitment = "finalized";
  assert.deepEqual(await findBrowserPayment(order, signature), { signature, finalized: true });
  await assert.rejects(findBrowserPayment({ ...order, total: 1.81 }, signature), { status: 422 });
});

test("the browser prepares an unsigned USDC payment with the exact reference and recipient", async (t) => {
  const order = paymentOrder();
  const payer = Keypair.generate().publicKey;
  const destination = getAssociatedTokenAddressSync(mint, new PublicKey(order.recipient));
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), DEVNET_RPC);
    const { id, method } = JSON.parse(String(init?.body));
    if (method === "getSignaturesForAddress") return Response.json({ jsonrpc: "2.0", id, result: [] });
    assert.equal(method, "getLatestBlockhash");
    return Response.json({ jsonrpc: "2.0", id, result: { context: { slot: 100 }, value: { blockhash, lastValidBlockHeight: 101 } } });
  });

  const transaction = Transaction.from(Buffer.from(await buildBrowserPayment(order, payer.toBase58()), "base64"));
  assert.equal(transaction.signature, null);
  assert.equal(transaction.feePayer?.toBase58(), payer.toBase58());
  assert.equal(transaction.instructions.length, 2);
  assert.ok(transaction.instructions[0].programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID));
  assert.equal(transaction.instructions[0].data[0], 1);
  assert.ok(transaction.instructions[0].keys[1].pubkey.equals(destination));
  const payment = decodeTransferCheckedInstruction(transaction.instructions[1]);
  assert.equal(payment.data.amount, 1_800_000n);
  assert.ok(payment.keys.destination.pubkey.equals(destination));
  assert.ok(payment.keys.mint.pubkey.equals(mint));
  assert.deepEqual(payment.keys.multiSigners.map((key) => [key.pubkey.toBase58(), key.isSigner, key.isWritable]), [[order.reference, false, false]]);
  await assert.rejects(buildBrowserPayment({ ...order, recipient: payer.toBase58() }, payer.toBase58()), { status: 400 });
});

test("a rate-limited Devnet request preserves the retry delay", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429, headers: { "Retry-After": "17" } }));
  await assert.rejects(findBrowserPayment(paymentOrder()), { status: 429, retryAfterMs: 17_000 });
});

test("a DUSD receipt requires the exact Token-2022 transfer and its configured sponsoring payer", async (t) => {
  const sponsor = Keypair.generate();
  const payer = Keypair.generate();
  const recipient = Keypair.generate().publicKey;
  const dusd = Keypair.generate().publicKey;
  const order = {
    ...paymentOrder(), recipient: recipient.toBase58(),
    sponsored: { mint: dusd.toBase58(), feePayer: sponsor.publicKey.toBase58() },
  };
  const destination = getAssociatedTokenAddressSync(dusd, recipient, false, TOKEN_2022_PROGRAM_ID);
  const source = getAssociatedTokenAddressSync(dusd, payer.publicKey, false, TOKEN_2022_PROGRAM_ID);
  const transfer = createTransferCheckedInstruction(source, dusd, destination, payer.publicKey, 1_800_000n, 6, [], TOKEN_2022_PROGRAM_ID);
  transfer.keys.push({ pubkey: new PublicKey(order.reference), isWritable: false, isSigner: false });
  const transaction = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: blockhash }).add(
    createAssociatedTokenAccountIdempotentInstruction(sponsor.publicKey, destination, recipient, dusd, TOKEN_2022_PROGRAM_ID),
    transfer,
  );
  transaction.partialSign(sponsor);
  const partial = transaction.serialize({ requireAllSignatures: false }).toString("base64");
  verifySponsoredTransaction(order, payer.publicKey.toBase58(), partial);
  assert.throws(() => verifySponsoredTransaction({ ...order, total: 1.81 }, payer.publicKey.toBase58(), partial), { status: 422 });
  assert.throws(() => verifySponsoredTransaction({ ...order, reference: Keypair.generate().publicKey.toBase58() }, payer.publicKey.toBase58(), partial), { status: 422 });

  transaction.partialSign(payer);
  assert.ok(transaction.signature);
  const signature = bs58.encode(transaction.signature);
  const message = transaction.compileMessage();
  const response = {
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
        owner: recipient.toBase58(), mint: dusd.toBase58(), programId: TOKEN_2022_PROGRAM_ID.toBase58(),
        uiTokenAmount: { amount: "1800000", decimals: 6, uiAmount: 1.8, uiAmountString: "1.8" },
      }],
    },
  };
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
