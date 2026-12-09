import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { sendWalletPayment, type PaymentAccount, type PaymentWallet } from "../../src/features/wallet";
import { DEVNET_CHAIN, DEVNET_RPC } from "../../src/features/solana";

test("sponsored wallet checkout refuses a wallet-rewritten blockhash before broadcast", async (context) => {
  const sponsor = Keypair.generate();
  const payer = Keypair.generate();
  const transaction = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: PublicKey.default.toBase58() }).add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }),
  );
  transaction.partialSign(sponsor);
  const partial = transaction.serialize({ requireAllSignatures: false });
  const account: PaymentAccount = {
    address: payer.publicKey.toBase58(), publicKey: payer.publicKey.toBytes(),
    chains: [DEVNET_CHAIN], features: ["solana:signTransaction"],
  };
  const wallet: PaymentWallet = {
    version: "1.0.0", name: "Test wallet", icon: "data:image/png;base64,", chains: [DEVNET_CHAIN], accounts: [account],
    features: {
      "solana:signTransaction": {
        supportedTransactionVersions: ["legacy"],
        async signTransaction(input: { transaction: Uint8Array; chain: string }) {
          assert.equal(input.chain, DEVNET_CHAIN);
          assert.deepEqual(Buffer.from(input.transaction), partial);
          const changed = Transaction.from(input.transaction);
          changed.recentBlockhash = Keypair.generate().publicKey.toBase58();
          changed.partialSign(payer);
          return [{ signedTransaction: changed.serialize({ requireAllSignatures: false, verifySignatures: false }) }];
        },
      },
    },
  };
  const fetch = context.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected broadcast"); });

  await assert.rejects(sendWalletPayment(wallet, account, partial.toString("base64"), sponsor.publicKey.toBase58()), {
    english: "The wallet changed the sponsored transaction. Try a wallet that preserves the fee payer's signature.",
  });
  assert.equal(fetch.mock.callCount(), 0);
});

test("sponsored wallet checkout broadcasts the unchanged message and cosigned signature to Devnet", async (context) => {
  const sponsor = Keypair.generate();
  const payer = Keypair.generate();
  const transaction = new Transaction({ feePayer: sponsor.publicKey, recentBlockhash: PublicKey.default.toBase58() }).add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }),
  );
  transaction.partialSign(sponsor);
  assert.ok(transaction.signature);
  const signature = bs58.encode(transaction.signature);
  const account: PaymentAccount = {
    address: payer.publicKey.toBase58(), publicKey: payer.publicKey.toBytes(),
    chains: [DEVNET_CHAIN], features: ["solana:signTransaction"],
  };
  const wallet: PaymentWallet = {
    version: "1.0.0", name: "Test wallet", icon: "data:image/png;base64,", chains: [DEVNET_CHAIN], accounts: [account],
    features: {
      "solana:signTransaction": {
        supportedTransactionVersions: ["legacy"],
        async signTransaction(input: { transaction: Uint8Array; chain: string }) {
          assert.equal(input.chain, DEVNET_CHAIN);
          const completed = Transaction.from(input.transaction);
          completed.partialSign(payer);
          return [{ signedTransaction: completed.serialize() }];
        },
      },
    },
  };
  context.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    assert.equal(input, DEVNET_RPC);
    const { id, method, params } = JSON.parse(String(init.body));
    assert.equal(method, "sendTransaction");
    const submitted = Transaction.from(Buffer.from(params[0], "base64"));
    assert.deepEqual(submitted.serializeMessage(), transaction.serializeMessage());
    assert.deepEqual(submitted.signature, transaction.signature);
    assert.ok(submitted.verifySignatures());
    return Response.json({ jsonrpc: "2.0", id, result: signature });
  });

  const partial = transaction.serialize({ requireAllSignatures: false }).toString("base64");
  assert.equal(await sendWalletPayment(wallet, account, partial, sponsor.publicKey.toBase58()), signature);
});
