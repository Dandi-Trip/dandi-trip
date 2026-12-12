import assert from "node:assert/strict";
import test from "node:test";
import { Keypair } from "@solana/web3.js";
import { checkWalletAddress, walletAddress } from "../src/features/wallet-address";
import { offCurveReference } from "./support/worker";

const wallet = Keypair.generate().publicKey.toBase58();

test("wallet addresses survive invisible characters and wrappers picked up while copying", () => {
  const pasted = [
    wallet,
    `  ${wallet}\n`,
    `​${wallet}​`,
    `${wallet.slice(0, 10)}‍${wallet.slice(10)}`,
    `﻿${wallet} `,
    `${wallet.slice(0, 20)} ${wallet.slice(20)}`,
    `‪${wallet}‬`,
    `solana:${wallet}?amount=1&label=Dandi`,
    `SOLANA:${wallet}`,
    wallet.replace(/[A-Za-z]/, (char) => String.fromCharCode(char.charCodeAt(0) + 0xfee0)), // full-width letter
  ];
  for (const value of pasted) {
    assert.equal(walletAddress(value), wallet, JSON.stringify(value));
    assert.deepEqual(checkWalletAddress(value), { ok: true, address: wallet });
  }
});

test("wallet address check explains why an address is rejected", () => {
  assert.deepEqual(checkWalletAddress(undefined), { ok: false, problem: "empty" });
  assert.deepEqual(checkWalletAddress(" ​ "), { ok: false, problem: "empty" });
  assert.deepEqual(checkWalletAddress("not-a-wallet"), { ok: false, problem: "format" });
  assert.deepEqual(checkWalletAddress(wallet.slice(0, -3)), { ok: false, problem: "format" });
  assert.deepEqual(checkWalletAddress(`${wallet}0`), { ok: false, problem: "format" });
  assert.deepEqual(checkWalletAddress(offCurveReference()), { ok: false, problem: "not_wallet" });
});
