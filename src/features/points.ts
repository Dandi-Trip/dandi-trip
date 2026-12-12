import {
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnCheckedInstruction,
  createInitializeMetadataPointerInstruction,
  createInitializeMintInstruction,
  createInitializeNonTransferableMintInstruction,
  createMintToCheckedInstruction,
  ExtensionType,
  getAssociatedTokenAddressSync,
  getMintLen,
  LENGTH_SIZE,
  TOKEN_2022_PROGRAM_ID,
  TYPE_SIZE,
} from "@solana/spl-token";
import { createInitializeInstruction, pack, type TokenMetadata } from "@solana/spl-token-metadata";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";

// Dandi Points (DPT): a Token-2022 NonTransferable token. Guests earn 1,000 points per night inside the same
// transaction that pays for the stay, and can burn them in 1,000-point steps to request Busan local currency
// (동백전). Points can't be sent or sold, which matches the local-currency law's ban on reselling vouchers.
export const POINTS_PER_NIGHT = 1_000;
export const POINTS_DECIMALS = 0;
export const VOUCHER_STEP = 1_000;
export const VOUCHER_MAX = 50_000;
export const POINTS_SEED = "dandi-points-v1";
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const VOUCHER_CODE = /^DB-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const VOUCHER_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const METADATA = { name: "Dandi Point", symbol: "DPT", uri: "https://danditrip.moaseoul.com/brand/dandi-point.json" };
const RENT_PER_BYTE = 6_960;
const ACCOUNT_OVERHEAD = 128;

export function pointsForNights(nights: number) {
  return Number.isInteger(nights) && nights > 0 ? nights * POINTS_PER_NIGHT : 0;
}

// The mint lives at an address derived from the sponsor key, so no extra keypair ever has to be stored.
export function pointsMintAddress(sponsor: PublicKey) {
  return PublicKey.createWithSeed(sponsor, POINTS_SEED, TOKEN_2022_PROGRAM_ID);
}

export function pointsAccount(mint: PublicKey, owner: PublicKey) {
  return getAssociatedTokenAddressSync(mint, owner, false, TOKEN_2022_PROGRAM_ID);
}

export function isVoucherAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= VOUCHER_STEP &&
    value <= VOUCHER_MAX && value % VOUCHER_STEP === 0;
}

export function newVoucherCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = Array.from(bytes, (byte) => VOUCHER_ALPHABET[byte % VOUCHER_ALPHABET.length]).join("");
  return `DB-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

export function voucherMemo(code: string, amount: number) {
  return `DANDI-DONGBAEK:${code}:${amount}`;
}

function metadata(mint: PublicKey, authority: PublicKey): TokenMetadata {
  return { mint, updateAuthority: authority, ...METADATA, additionalMetadata: [] };
}

export function pointsSetupInstructions(sponsor: PublicKey, mint: PublicKey) {
  const space = getMintLen([ExtensionType.NonTransferable, ExtensionType.MetadataPointer]);
  const metadataSpace = TYPE_SIZE + LENGTH_SIZE + pack(metadata(mint, sponsor)).length;
  const lamports = (space + metadataSpace + ACCOUNT_OVERHEAD) * RENT_PER_BYTE;
  return [
    SystemProgram.createAccountWithSeed({
      fromPubkey: sponsor, newAccountPubkey: mint, basePubkey: sponsor, seed: POINTS_SEED,
      lamports, space, programId: TOKEN_2022_PROGRAM_ID,
    }),
    createInitializeNonTransferableMintInstruction(mint, TOKEN_2022_PROGRAM_ID),
    createInitializeMetadataPointerInstruction(mint, sponsor, mint, TOKEN_2022_PROGRAM_ID),
    createInitializeMintInstruction(mint, POINTS_DECIMALS, sponsor, null, TOKEN_2022_PROGRAM_ID),
    createInitializeInstruction({
      programId: TOKEN_2022_PROGRAM_ID, metadata: mint, updateAuthority: sponsor, mint, mintAuthority: sponsor, ...METADATA,
    }),
  ];
}

// Added to the stay payment: the points exist only if the payment itself succeeds.
export function pointsRewardInstructions(sponsor: PublicKey, owner: PublicKey, mint: PublicKey, amount: number) {
  const account = pointsAccount(mint, owner);
  return [
    createAssociatedTokenAccountIdempotentInstruction(sponsor, account, owner, mint, TOKEN_2022_PROGRAM_ID),
    createMintToCheckedInstruction(mint, account, sponsor, amount, POINTS_DECIMALS, [], TOKEN_2022_PROGRAM_ID),
  ];
}

// The guest burns their own points; the memo carries the request code a voucher issuer can look up on-chain.
export function voucherInstructions(owner: PublicKey, mint: PublicKey, amount: number, code: string) {
  return [
    createBurnCheckedInstruction(pointsAccount(mint, owner), mint, owner, amount, POINTS_DECIMALS, [], TOKEN_2022_PROGRAM_ID),
    new TransactionInstruction({ programId: MEMO_PROGRAM_ID, keys: [], data: Buffer.from(voucherMemo(code, amount), "utf8") }),
  ];
}
