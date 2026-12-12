import { PublicKey, Transaction } from "@solana/web3.js";
import { CheckoutError } from "./checkout-errors";
import { pointsAccount, VOUCHER_CODE, voucherInstructions } from "./points";
import { devnetTokenBalance } from "./solana";

export type VoucherRequest = { code: string; amount: number; account: string; signature?: string; createdAt: string };

const VOUCHERS_KEY = "dandi-trip.vouchers.v1";
const MAX_SAVED = 50;

export function pointsAccountAddress(pointsMint: string, owner: string) {
  return pointsAccount(new PublicKey(pointsMint), new PublicKey(owner)).toBase58();
}

export function getPointsBalance(pointsMint: string, owner: string) {
  return devnetTokenBalance(pointsAccountAddress(pointsMint, owner));
}

// The wallet signs only after the browser rebuilds the burn-and-memo transaction it expects.
export function verifyVoucherTransaction(
  owner: string, feePayer: string, pointsMint: string, amount: number, code: string, transaction: string,
) {
  try {
    if (!VOUCHER_CODE.test(code)) throw new Error("Invalid code");
    const provided = Transaction.from(Uint8Array.from(atob(transaction), (byte) => byte.charCodeAt(0)));
    if (!provided.recentBlockhash || !provided.signatures[0]?.signature || provided.signatures[1]?.signature) {
      throw new Error("Invalid signature slots");
    }
    const expected = new Transaction({ feePayer: new PublicKey(feePayer), recentBlockhash: provided.recentBlockhash })
      .add(...voucherInstructions(new PublicKey(owner), new PublicKey(pointsMint), amount, code));
    if (!provided.serializeMessage().equals(expected.serializeMessage()) || !provided.verifySignatures(false)) {
      throw new Error("Unexpected exchange transaction");
    }
  } catch {
    throw new CheckoutError("교환 신청 거래를 확인할 수 없어요.", "We couldn't verify the exchange transaction.");
  }
}

function isVoucher(value: unknown): value is VoucherRequest {
  if (typeof value !== "object" || value === null) return false;
  const { code, amount, account, signature, createdAt } = value as Record<string, unknown>;
  return typeof code === "string" && VOUCHER_CODE.test(code) && typeof amount === "number" && Number.isSafeInteger(amount) &&
    typeof account === "string" && (signature === undefined || typeof signature === "string") &&
    typeof createdAt === "string" && Number.isFinite(Date.parse(createdAt));
}

function readAll(): VoucherRequest[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(VOUCHERS_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter(isVoucher) : [];
  } catch {
    return [];
  }
}

export function readVouchers(account: string) {
  return readAll().filter((voucher) => voucher.account === account);
}

export function saveVoucher(voucher: VoucherRequest) {
  try {
    const saved = [voucher, ...readAll().filter(({ code }) => code !== voucher.code)].slice(0, MAX_SAVED);
    window.localStorage.setItem(VOUCHERS_KEY, JSON.stringify(saved));
  } catch {
    // The on-chain memo stays the record even if this browser can't save the list.
  }
}
