import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

// Characters that sneak in when an address is copied from chat apps, notes or PDFs:
// whitespace, zero-width spaces/joiners, direction marks, word joiners, BOM and soft hyphens.
const INVISIBLE = /[\s­᠎​-‏‪-‮⁠-⁤﻿]/g;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export type WalletAddressCheck =
  | { ok: true; address: string }
  | { ok: false; problem: "empty" | "format" | "not_wallet" };

/** Normalizes pasted or scanned text (including `solana:` URIs) into a bare Base58 address candidate. */
export function normalizeWalletInput(value: string | undefined) {
  if (!value) return "";
  return value.normalize("NFKC").replace(INVISIBLE, "").replace(/^solana:/i, "").split("?", 1)[0];
}

/** Returns the address when it is a well-formed 32-byte Solana public key, otherwise null. */
export function walletAddress(value: string | undefined) {
  const candidate = normalizeWalletInput(value);
  if (!BASE58.test(candidate)) return null;
  try {
    return bs58.decode(candidate).length === 32 ? candidate : null;
  } catch {
    return null;
  }
}

/** Full check for a token recipient: well-formed and an on-curve wallet (not a token account or program address). */
export function checkWalletAddress(value: string | undefined): WalletAddressCheck {
  if (!normalizeWalletInput(value)) return { ok: false, problem: "empty" };
  const address = walletAddress(value);
  if (!address) return { ok: false, problem: "format" };
  return PublicKey.isOnCurve(new PublicKey(address).toBytes()) ? { ok: true, address } : { ok: false, problem: "not_wallet" };
}
