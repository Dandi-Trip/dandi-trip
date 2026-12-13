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
  TransactionInstruction,
  type Finality,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import bs58 from "bs58";
import { Buffer } from "buffer";
import { ReservationError } from "./checkout-errors";
import { matchesPayment, type ExpectedPayment, type PaymentProof } from "./payment-proof";
import { DUSD_DECIMALS as DECIMALS, DUSD_UNITS, toUnits } from "./dusd";
import { DEVNET_RPC } from "./solana";
import { decodeEscrowState, deriveEscrowAddress, escrowDepositInstruction } from "../lib/escrow-instructions";

export type BrowserPaymentOrder = {
  recipient: string;
  reference: string;
  total: number;
  createdAt: string;
  expiresAt: string;
  sponsored: {
    mint: string; feePayer: string; mode?: "direct" | "escrow"; escrow?: { program: string; address: string };
    addOns?: { amount: number; wallet: string };
  };
};

type Payment = { signature: string; finalized: boolean };
type PaymentIntent = ExpectedPayment & {
  program: PublicKey; feePayer: string; merchant: PublicKey; escrow?: { program: PublicKey; address: PublicKey };
  addOnWallet?: PublicKey;
};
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
  const total = Math.round(scaled);
  const { mint, feePayer, addOns } = order.sponsored;
  // The total covers both transfers; the stay transfer is what remains after the add-ons.
  const addOnUnits = addOns ? toUnits(addOns.amount) : 0;
  const units = total - addOnUnits;
  const program = TOKEN_2022_PROGRAM_ID;
  if (Number.isFinite(starts) && expires > starts && Number.isSafeInteger(total) && units > 0 && Math.abs(total - scaled) < 0.000001 &&
    (!addOns || (addOnUnits > 0 && !order.sponsored.escrow))) {
    try {
      const reference = new PublicKey(order.reference);
      const sponsor = new PublicKey(feePayer);
      const mintAddress = new PublicKey(mint);
      const merchant = new PublicKey(order.recipient);
      let escrow: PaymentIntent["escrow"];
      if (order.sponsored?.mode === "escrow") {
        if (!order.sponsored.escrow) throw new Error("Missing escrow details");
        const escrowProgram = new PublicKey(order.sponsored.escrow.program);
        const address = new PublicKey(order.sponsored.escrow.address);
        if (!deriveEscrowAddress(escrowProgram, sponsor, reference).equals(address)) throw new Error("Invalid escrow PDA");
        escrow = { program: escrowProgram, address };
      } else if (order.sponsored?.escrow) {
        throw new Error("Unexpected escrow details");
      }
      const addOnWallet = addOns ? new PublicKey(addOns.wallet) : undefined;
      if (addOnWallet && (addOnWallet.equals(merchant) || addOnWallet.equals(sponsor))) throw new Error("Invalid add-on wallet");
      return {
        destination: getAssociatedTokenAddressSync(mintAddress, escrow?.address ?? merchant, Boolean(escrow), program).toBase58(),
        mint: mintAddress.toBase58(),
        program,
        feePayer: sponsor.toBase58(),
        merchant,
        reference: reference.toBase58(),
        units,
        starts: Math.floor(starts / 1000) - CLOCK_SKEW_SECONDS,
        expires: Math.floor(expires / 1000),
        escrow,
        ...(addOnWallet ? {
          addOnWallet,
          addOn: { destination: getAssociatedTokenAddressSync(mintAddress, addOnWallet, false, program).toBase58(), units: addOnUnits },
        } : {}),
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
    const owner = address === expected.destination ? recipient : address === expected.addOn?.destination ? expected.addOnWallet?.toBase58() : undefined;
    if (!address || !owner || after.mint !== expected.mint ||
        after.uiTokenAmount.decimals !== DECIMALS || (after.owner && after.owner !== owner) ||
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
  if (expected.escrow) return findEscrowPayment(rpc, expected, signature, signal);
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

function escrowDeposit(transaction: VersionedTransactionResponse, expected: PaymentIntent, buyer?: PublicKey) {
  const escrow = expected.escrow;
  if (!escrow || !expected.feePayer) return;
  const args = transaction.meta?.loadedAddresses ? { accountKeysFromLookups: transaction.meta.loadedAddresses } : undefined;
  let instructions: TransactionInstruction[];
  try {
    instructions = TransactionMessage.decompile(transaction.transaction.message, args).instructions;
  } catch {
    return;
  }
  if (instructions.length !== 1) return;
  const instruction = instructions[0];
  if (!instruction.programId.equals(escrow.program) || instruction.data.length !== 41 || instruction.data[0] !== 0 ||
      !instruction.data.subarray(1, 33).every((byte, index) => byte === new PublicKey(expected.reference).toBytes()[index]) ||
      new DataView(instruction.data.buffer, instruction.data.byteOffset, instruction.data.byteLength).getBigUint64(33, true) !== BigInt(expected.units)) return;
  const payer = instruction.keys[1]?.pubkey;
  if (!payer || (buyer && !buyer.equals(payer))) return;
  try {
    const approved = escrowDepositInstruction({
      program: escrow.program,
      sponsor: new PublicKey(expected.feePayer),
      buyer: payer,
      merchant: expected.merchant,
      mint: new PublicKey(expected.mint),
      reference: new PublicKey(expected.reference),
      units: BigInt(expected.units),
    });
    if (!approved.data.every((byte, index) => byte === instruction.data[index]) || approved.keys.length !== instruction.keys.length ||
        !approved.keys.every((key, index) => key.pubkey.equals(instruction.keys[index].pubkey) &&
          key.isSigner === instruction.keys[index].isSigner && key.isWritable === instruction.keys[index].isWritable)) return;
  } catch {
    return;
  }
  return { buyer: payer, merchant: instruction.keys[2]?.pubkey };
}

function hasEscrowFundingTransfer(transaction: VersionedTransactionResponse, expected: PaymentIntent, buyer: PublicKey) {
  const { meta } = transaction;
  const escrow = expected.escrow;
  if (!meta || !escrow) return false;
  const args = meta.loadedAddresses ? { accountKeysFromLookups: meta.loadedAddresses } : undefined;
  const keys = transaction.transaction.message.getAccountKeys(args);
  const source = getAssociatedTokenAddressSync(new PublicKey(expected.mint), buyer, false, TOKEN_2022_PROGRAM_ID);
  const matches = (meta.innerInstructions ?? []).flatMap(({ instructions }) => instructions).filter((compiled) => {
    if ("program" in compiled || !("programIdIndex" in compiled)) return false;
    const programId = keys.get(compiled.programIdIndex);
    if (!programId?.equals(TOKEN_2022_PROGRAM_ID)) return false;
    const instructionKeys = compiled.accounts.map((index) => ({ pubkey: keys.get(index)!, isSigner: false, isWritable: false }));
    if (instructionKeys.some(({ pubkey }) => !pubkey)) return false;
    try {
      const decoded = decodeTransferCheckedInstruction(new TransactionInstruction({
        programId,
        keys: instructionKeys,
        data: Buffer.from(bs58.decode(compiled.data)),
      }), TOKEN_2022_PROGRAM_ID);
      return decoded.keys.source.pubkey.equals(source) && decoded.keys.destination.pubkey.toBase58() === expected.destination &&
        decoded.keys.mint.pubkey.toBase58() === expected.mint && decoded.keys.owner.pubkey.equals(buyer) &&
        decoded.data.amount === BigInt(expected.units) && decoded.data.decimals === DECIMALS;
    } catch {
      return false;
    }
  });
  return matches.length === 1;
}

async function checkEscrowPayment(rpc: Connection, signature: string, expected: PaymentIntent, signal?: AbortSignal): Promise<"missing" | "invalid" | "valid"> {
  const escrow = expected.escrow;
  if (!escrow || !expected.feePayer) return "invalid";
  const transaction = await callDevnet(() => rpc.getTransaction(signature, { commitment: "finalized", maxSupportedTransactionVersion: 0 }), signal);
  if (!transaction) return "missing";
  const meta = transaction.meta;
  if (transaction.transaction.signatures[0] !== signature || transaction.meta?.err || !transaction.blockTime ||
      transaction.blockTime < expected.starts || transaction.blockTime > expected.expires || !meta) return "invalid";
  const deposit = escrowDeposit(transaction, expected);
  if (!deposit?.merchant) return "invalid";
  const account = await callDevnet(() => rpc.getAccountInfo(escrow.address, "finalized"), signal);
  if (!account || !account.owner.equals(escrow.program)) return "invalid";
  const state = decodeEscrowState(account.data);
  if (!state || !state.reference.equals(new PublicKey(expected.reference)) || !state.sponsor.equals(new PublicKey(expected.feePayer)) ||
      !state.buyer.equals(deposit.buyer) || !state.merchant.equals(deposit.merchant) || !state.mint.equals(new PublicKey(expected.mint)) ||
      state.units !== BigInt(expected.units) || !["funded", "checked-in", "settled"].includes(state.status) ||
      !hasEscrowFundingTransfer(transaction, expected, deposit.buyer)) return "invalid";
  const keys = transaction.transaction.message.getAccountKeys(meta.loadedAddresses ? { accountKeysFromLookups: meta.loadedAddresses } : undefined);
  const vault = expected.destination;
  const after = meta.postTokenBalances?.filter((item) => keys.get(item.accountIndex)?.toBase58() === vault && item.mint === expected.mint && item.owner === escrow.address.toBase58());
  if (!after || after.length !== 1 || after[0].uiTokenAmount.decimals !== DECIMALS || BigInt(after[0].uiTokenAmount.amount) !== BigInt(expected.units)) return "invalid";
  const before = meta.preTokenBalances?.find((item) => item.accountIndex === after[0].accountIndex);
  if (before && BigInt(after[0].uiTokenAmount.amount) - BigInt(before.uiTokenAmount.amount) !== BigInt(expected.units)) return "invalid";
  return "valid";
}

async function findEscrowPayment(rpc: Connection, expected: PaymentIntent, signature?: string, signal?: AbortSignal): Promise<Payment | undefined> {
  const escrow = expected.escrow;
  if (!escrow) return;
  if (signature !== undefined) {
    assertSignature(signature);
    const result = await checkEscrowPayment(rpc, signature, expected, signal);
    if (result === "valid") return { signature, finalized: true };
    if (result === "invalid") throw new ReservationError("확정된 에스크로 결제가 이 예약과 일치하지 않아요.", "The finalized escrow payment doesn't match this booking.", 422);
    return;
  }
  const candidates = await callDevnet(() => rpc.getSignaturesForAddress(escrow.address, { limit: REFERENCE_RESULTS }, "finalized"), signal);
  for (const candidate of candidates) {
    if (candidate.err || (typeof candidate.blockTime === "number" && (candidate.blockTime < expected.starts || candidate.blockTime > expected.expires))) continue;
    if (await checkEscrowPayment(rpc, candidate.signature, expected, signal) === "valid") return { signature: candidate.signature, finalized: true };
  }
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

function buildPayment(expected: PaymentIntent, recipientAddress: string, payer: PublicKey, sponsor: PublicKey, blockhash: string) {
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
  // Add-ons: a second transfer to the concierge wallet, in the same order the Worker builds it.
  if (expected.addOn && expected.addOnWallet) {
    const addOnDestination = new PublicKey(expected.addOn.destination);
    const addOnTransfer = createTransferCheckedInstruction(source, mint, addOnDestination, payer, expected.addOn.units, DECIMALS, [], expected.program);
    addOnTransfer.keys.push({ pubkey: new PublicKey(expected.reference), isSigner: false, isWritable: false });
    transaction.add(
      createAssociatedTokenAccountIdempotentInstruction(sponsor, addOnDestination, expected.addOnWallet, mint, expected.program),
      addOnTransfer,
    );
  }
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
    const approved = expected.escrow
      ? new Transaction({ feePayer: sponsor, recentBlockhash: provided.recentBlockhash }).add(escrowDepositInstruction({
        program: expected.escrow.program,
        sponsor,
        buyer: payer,
        merchant: expected.merchant,
        mint: new PublicKey(expected.mint),
        reference: new PublicKey(expected.reference),
        units: BigInt(expected.units),
      }))
      : buildPayment(expected, order.recipient, payer, sponsor, provided.recentBlockhash);
    if (!provided.serializeMessage().equals(approved.serializeMessage()) || !provided.verifySignatures(false)) {
      throw new Error("Invalid sponsored message");
    }
  } catch {
    throw new ReservationError("대납 거래의 결제 정보를 확인할 수 없어요.", "We couldn't verify the sponsored payment details.", 422);
  }
}
