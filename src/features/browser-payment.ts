import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  decodeTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
  TokenInstruction,
} from "@solana/spl-token";
import {
  Connection,
  PublicKey,
  SolanaJSONRPCError,
  Transaction,
  TransactionMessage,
  type Finality,
  type TransactionInstruction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import bs58 from "bs58";
import { ReservationError } from "./checkout-errors";
import { matchesPayment, type ExpectedPayment, type PaymentProof } from "./payment-proof";
import { DUSD_DECIMALS as DECIMALS, DUSD_UNITS } from "./dusd";
import { pointsRewardInstructions } from "./points";
import { DEVNET_RPC } from "./solana";

export type BrowserPaymentOrder = {
  recipient: string;
  reference: string;
  total: number;
  createdAt: string;
  expiresAt: string;
  sponsored: { mint: string; feePayer: string; points?: number; pointsMint?: string };
};

type Payment = { signature: string; finalized: boolean };
type PaymentIntent = ExpectedPayment & { program: PublicKey; feePayer: string };
const CLOCK_SKEW_SECONDS = 30;
const REFERENCE_RESULTS = 8;

function throttled(retryAfter = 15_000) {
  return new ReservationError("Devnet 요청이 많아요. 잠시 후 다시 확인해 주세요.",
    "Devnet is receiving too many requests. Check again in a moment.", 429, retryAfter);
}

function connectDevnet(signal?: AbortSignal) {
  return new Connection(DEVNET_RPC, {
    commitment: "finalized",
    disableRetryOnRateLimit: true,
    fetch: async (input, init) => {
      const timeout = AbortSignal.timeout(8_000);
      const response = await fetch(input, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      if (response.status === 429) {
        const header = response.headers.get("Retry-After");
        const wait = header === null ? NaN : Number(header) * 1000;
        throw throttled(Number.isFinite(wait) && wait > 0 ? wait : undefined);
      }
      return response;
    },
  });
}

async function callDevnet<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  try {
    return await operation();
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof ReservationError) throw error;
    const limit = error instanceof Error && /\b(?:429|too many requests|rate limit)\b/i.test(error.message);
    if (limit || (error instanceof SolanaJSONRPCError && error.code === 429)) throw throttled();
    throw new ReservationError("Devnet에 연결할 수 없어요. 잠시 후 다시 확인해 주세요.",
      "We couldn’t reach Devnet. Check again in a moment.", 503);
  }
}

function expectedPayment(order: BrowserPaymentOrder): PaymentIntent {
  const starts = Date.parse(order.createdAt);
  const expires = Date.parse(order.expiresAt);
  const scaled = order.total * DUSD_UNITS;
  const units = Math.round(scaled);
  const { mint, feePayer } = order.sponsored;
  const program = TOKEN_2022_PROGRAM_ID;
  if (Number.isFinite(starts) && expires > starts && Number.isSafeInteger(units) && units > 0 && Math.abs(units - scaled) < 0.000001) {
    try {
      return {
        destination: getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(order.recipient), false, program).toBase58(),
        mint: new PublicKey(mint).toBase58(),
        program,
        feePayer: new PublicKey(feePayer).toBase58(),
        reference: new PublicKey(order.reference).toBase58(),
        units,
        starts: Math.floor(starts / 1000) - CLOCK_SKEW_SECONDS,
        expires: Math.floor(expires / 1000),
      };
    } catch {
      // Fall through for an invalid reference.
    }
  }
  throw new ReservationError("이 예약의 결제 정보를 확인할 수 없어요.", "This reservation has invalid payment details.", 400);
}

function readTransfer(instruction: TransactionInstruction, expected: PaymentIntent) {
  if (!expected.program.equals(instruction.programId)) return;
  if (instruction.data[0] !== TokenInstruction.TransferChecked) return;
  try {
    const transfer = decodeTransferCheckedInstruction(instruction, expected.program);
    if (transfer.keys.mint.pubkey.toBase58() !== expected.mint || transfer.data.decimals !== DECIMALS) return;
    const reference = transfer.keys.multiSigners.find(({ pubkey, isSigner, isWritable }) =>
      !isSigner && !isWritable && pubkey.toBase58() === expected.reference,
    );
    if (!reference) return;
    return {
      destination: transfer.keys.destination.pubkey.toBase58(),
      mint: expected.mint,
      reference: reference.pubkey.toBase58(),
      units: transfer.data.amount,
    };
  } catch {
    return;
  }
}

function readProof(transaction: VersionedTransactionResponse, expected: PaymentIntent, recipient: string): PaymentProof {
  const { meta, blockTime } = transaction;
  const proof: PaymentProof = { time: blockTime ?? null, success: meta?.err === null, credits: [], transfers: [] };
  if (!meta || meta.err || !meta.preTokenBalances || !meta.postTokenBalances) return proof;

  const { message } = transaction.transaction;
  const args = meta.loadedAddresses ? { accountKeysFromLookups: meta.loadedAddresses } : undefined;
  const keys = message.getAccountKeys(args);
  if (keys.get(0)?.toBase58() !== expected.feePayer) return proof;
  for (const after of meta.postTokenBalances) {
    const address = keys.get(after.accountIndex)?.toBase58();
    if (address !== expected.destination || after.mint !== expected.mint ||
        after.uiTokenAmount.decimals !== DECIMALS || (after.owner && after.owner !== recipient) ||
        (after.programId && after.programId !== expected.program.toBase58())) continue;
    const before = meta.preTokenBalances.find(({ accountIndex }) => accountIndex === after.accountIndex);
    if (before && before.mint !== after.mint) continue;
    const delta = BigInt(after.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount ?? "0");
    proof.credits.push({ destination: address, mint: after.mint, delta });
  }

  const { instructions } = TransactionMessage.decompile(message, args);
  for (const instruction of instructions) {
    const transfer = readTransfer(instruction, expected);
    if (transfer) proof.transfers.push(transfer);
  }
  return proof;
}

async function checkTransfer(
  rpc: Connection,
  signature: string,
  commitment: Finality,
  expected: PaymentIntent,
  recipient: string,
  signal?: AbortSignal,
): Promise<"missing" | "failed" | "invalid" | "valid"> {
  const transaction = await callDevnet(() => rpc.getTransaction(signature, {
    commitment,
    maxSupportedTransactionVersion: 0,
  }), signal);
  if (!transaction) return "missing";
  if (transaction.transaction.signatures[0] !== signature) return "invalid";
  if (transaction.meta?.err) return "failed";
  try {
    return matchesPayment(expected, readProof(transaction, expected, recipient)) ? "valid" : "invalid";
  } catch {
    return "invalid";
  }
}

function assertSignature(signature: string): void {
  if (signature.length >= 64 && signature.length <= 88) {
    try {
      if (bs58.decode(signature).length === 64) return;
    } catch {
      // Fall through for invalid Base58.
    }
  }
  throw new ReservationError("올바른 Solana 거래 서명을 입력해 주세요.", "Enter a valid Solana transaction signature.", 400);
}

async function findPayment(
  rpc: Connection,
  expected: PaymentIntent,
  recipient: string,
  signature?: string,
  signal?: AbortSignal,
): Promise<Payment | undefined> {
  if (signature !== undefined) {
    assertSignature(signature);
    const finalized = await checkTransfer(rpc, signature, "finalized", expected, recipient, signal);
    if (finalized === "valid") return { signature, finalized: true };
    if (finalized === "failed") {
      throw new ReservationError("Devnet에서 거래가 실패했어요. 지갑의 거래 기록을 확인해 주세요.",
        "The transaction failed on Devnet. Check your wallet’s transaction history.", 422);
    }
    if (finalized === "invalid") {
      throw new ReservationError("확정된 거래가 이 예약의 결제 조건과 일치하지 않아요.",
        "The finalized transaction doesn’t match this reservation’s payment details.", 422);
    }
    if (await checkTransfer(rpc, signature, "confirmed", expected, recipient, signal) === "valid") {
      return { signature, finalized: false };
    }
    return;
  }

  const candidates = await callDevnet(() => rpc.getSignaturesForAddress(
    new PublicKey(expected.reference), { limit: REFERENCE_RESULTS }, "confirmed",
  ), signal);
  let observed: Payment | undefined;
  for (const candidate of candidates) {
    if (candidate.err || (typeof candidate.blockTime === "number" &&
        (candidate.blockTime < expected.starts || candidate.blockTime > expected.expires))) continue;
    const finalized = candidate.confirmationStatus === "finalized";
    if (!finalized && observed) continue;
    const validity = await checkTransfer(rpc, candidate.signature, finalized ? "finalized" : "confirmed", expected, recipient, signal);
    if (validity !== "valid") continue;
    if (finalized) return { signature: candidate.signature, finalized };
    observed = { signature: candidate.signature, finalized };
  }
  return observed;
}

export async function findBrowserPayment(order: BrowserPaymentOrder, signature?: string, signal?: AbortSignal) {
  return findPayment(connectDevnet(signal), expectedPayment(order), order.recipient, signature, signal);
}

function assertPaymentOpen(expiresAt: string): void {
  if (Date.now() >= Date.parse(expiresAt)) {
    throw new ReservationError("이 예약의 결제 시간이 끝났어요.", "The payment window for this reservation has ended.", 409);
  }
}

function parsePayer(value: string, recipient: string, feePayer: string): PublicKey {
  if (value.length >= 32 && value.length <= 44) {
    try {
      const address = new PublicKey(value);
      if (PublicKey.isOnCurve(address.toBytes()) && address.toBase58() !== recipient && address.toBase58() !== feePayer) return address;
    } catch {
      // Fall through for invalid Base58.
    }
  }
  throw new ReservationError("올바른 Solana 지갑 주소가 필요해요.", "Enter a valid Solana wallet address.", 400);
}

type Reward = { mint: PublicKey; amount: number };

function buildPayment(expected: PaymentIntent, recipientAddress: string, payer: PublicKey, sponsor: PublicKey, blockhash: string, reward?: Reward) {
  const recipient = new PublicKey(recipientAddress);
  const mint = new PublicKey(expected.mint);
  const destination = new PublicKey(expected.destination);
  const source = getAssociatedTokenAddressSync(mint, payer, false, expected.program);
  const transfer = createTransferCheckedInstruction(source, mint, destination, payer, expected.units, DECIMALS, [], expected.program);
  transfer.keys.push({ pubkey: new PublicKey(expected.reference), isSigner: false, isWritable: false });
  const transaction = new Transaction({ feePayer: sponsor, recentBlockhash: blockhash }).add(
    createAssociatedTokenAccountIdempotentInstruction(sponsor, destination, recipient, mint, expected.program),
    transfer,
  );
  if (reward) transaction.add(...pointsRewardInstructions(sponsor, payer, reward.mint, reward.amount));
  return transaction;
}

export function verifySponsoredTransaction(order: BrowserPaymentOrder, wallet: string, transaction: string) {
  const expected = expectedPayment(order);
  assertPaymentOpen(order.expiresAt);
  try {
    const sponsor = new PublicKey(expected.feePayer);
    const payer = parsePayer(wallet, order.recipient, expected.feePayer);
    const wire = Uint8Array.from(atob(transaction), (byte) => byte.charCodeAt(0));
    const provided = Transaction.from(wire);
    if (!provided.recentBlockhash || !provided.signatures[0]?.signature || provided.signatures[1]?.signature) {
      throw new Error("Invalid signature slots");
    }
    const { points, pointsMint } = order.sponsored;
    const reward = points && pointsMint ? { mint: new PublicKey(pointsMint), amount: points } : undefined;
    const approved = buildPayment(expected, order.recipient, payer, sponsor, provided.recentBlockhash, reward);
    if (!provided.serializeMessage().equals(approved.serializeMessage()) || !provided.verifySignatures(false)) {
      throw new Error("Invalid sponsored message");
    }
  } catch {
    throw new ReservationError("대납 거래의 결제 정보를 확인할 수 없어요.", "We couldn't verify the sponsored payment details.", 422);
  }
}
