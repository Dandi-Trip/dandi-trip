import type { DurableObjectState, Env } from "./bindings";
import { PublicKey } from "@solana/web3.js";
import { buildFaucetTransfer, connectDevnet, parsePublicKey, relayedBlockhash, type DevnetSettings } from "./devnet";
import { fail, json, readJson } from "./http";

// Lowered from 1,000 while the faucet wallet holds less than one 1,000 DUSD claim.
export const FAUCET_AMOUNT = 200;
const FAUCET_DAILY_TOTAL = 20_000; // DUSD a day across all wallets (100 claims at 200)
const FAUCET_WALLET_DAILY_LIMIT = 1;
// A claim whose transaction never landed may be re-signed this many times a day. Each re-sign counts against the daily total.
const FAUCET_RETRY_LIMIT = 3;
const FAUCET_CLAIM_LEASE_MS = 30_000;

type FaucetClaim = {
  state: "building" | "signed";
  leaseId?: string;
  createdAt: number;
  signature?: string;
  transaction?: string;
  lastValidBlockHeight?: number;
  retries?: number;
  walletApproval?: boolean;
};

export function faucetPayMetadata(request: Request) {
  return json({ label: "Dandi Trip Faucet (Devnet)", icon: new URL("/icon.png", request.url).href });
}

function faucetPayTransaction(transaction: string) {
  return json({ transaction, message: `Receive ${FAUCET_AMOUNT} DUSD on Devnet, plus starter SOL if your balance is zero.` });
}

export async function claimFaucet(request: Request, settings: DevnetSettings, storage: DurableObjectState["storage"], env: Env,
  walletApproval = false) {
  const body = await readJson(request);
  if (!body) return fail("invalid_json", 400);
  const recipient = parsePublicKey(walletApproval ? body.account : body.address, false);
  if (!recipient) return fail("invalid_address", 400);
  // Token accounts and program-derived addresses are off-curve: tokens sent to them can't be used by a wallet.
  if (!PublicKey.isOnCurve(recipient.toBytes())) return fail("address_not_wallet", 400);
  if ([settings.signer.publicKey, settings.recipient, settings.mint].some((key) => recipient.equals(key))) {
    return fail("reserved_address", 400);
  }
  const date = new Date().toISOString().slice(0, 10);
  const walletKey = `faucet:${date}:${recipient.toBase58()}`;
  const totalKey = `faucet-total:${date}`;
  const claimKey = `faucet-claim:${date}:${recipient.toBase58()}`;
  const prior = await storage.get<FaucetClaim>(claimKey);
  const connection = await connectDevnet(env).catch(() => undefined);
  if (walletApproval && !connection) return fail("devnet_unavailable", 503);
  // Keep a signed transaction reusable until it settles or can no longer land.
  let replace: string | undefined;
  if (prior?.state === "signed" && prior.signature && prior.transaction && prior.lastValidBlockHeight !== undefined) {
    const canRetry = (prior.retries ?? 0) < FAUCET_RETRY_LIMIT;
    const requiresVerifiedExpiry = walletApproval || prior.walletApproval;
    if (!connection) {
      if (prior.walletApproval) return fail("faucet_wallet_approval_required", 409);
      // The existing browser flow can relay a transaction when the Worker cannot reach RPC.
      if (body.retry === prior.signature) {
        if (!canRetry) return fail("faucet_daily_limit", 429);
        replace = prior.signature;
      } else {
        return json({ signature: prior.signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58(),
          transaction: prior.transaction, lastValidBlockHeight: prior.lastValidBlockHeight });
      }
    } else {
      try {
        const [height, statuses] = await Promise.all([
          connection.getBlockHeight(requiresVerifiedExpiry ? "finalized" : "confirmed"),
          connection.getSignatureStatuses([prior.signature], { searchTransactionHistory: true }),
        ]);
        const status = statuses.value[0];
        const failed = status?.err && (!requiresVerifiedExpiry || status.confirmationStatus === "finalized");
        if (failed || (height > prior.lastValidBlockHeight && !status)) {
          if (!canRetry) return fail("faucet_transaction_failed", 409);
          replace = prior.signature;
        } else if (walletApproval) {
          if (status && !status.err) return fail("faucet_already_claimed", 409);
          if (!prior.walletApproval || status?.err) return fail("faucet_claim_in_progress", 409);
          return faucetPayTransaction(prior.transaction);
        } else if (prior.walletApproval) {
          if (!status || status.err) return fail("faucet_wallet_approval_required", 409);
        } else if (!status) {
          await connection.sendRawTransaction(Buffer.from(prior.transaction, "base64"), { skipPreflight: false, maxRetries: 2 });
        }
      } catch {
        if (requiresVerifiedExpiry) return fail("devnet_unavailable", 503);
        // A browser claim retains its stored signature when submission is ambiguous.
      }
      if (!replace) return json({ signature: prior.signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58() });
    }
  }
  const leaseId = crypto.randomUUID();
  const now = Date.now();
  const reservation = await storage.transaction(async (tx) => {
    const existing = await tx.get<FaucetClaim>(claimKey);
    if (existing?.state === "signed" && existing.signature) {
      if (!replace || existing.signature !== replace) return { status: "signed" as const, claim: existing };
      const total = await tx.get<number>(totalKey) ?? 0;
      const retries = (existing.retries ?? 0) + 1;
      if (retries > FAUCET_RETRY_LIMIT || total + FAUCET_AMOUNT > FAUCET_DAILY_TOTAL) return { status: "limited" as const };
      await tx.put(totalKey, total + FAUCET_AMOUNT);
      await tx.put(claimKey, { state: "building", leaseId, createdAt: now, retries } satisfies FaucetClaim);
      return { status: "reserved" as const, retrying: false, wallet: false, previous: existing };
    }
    if (existing?.state === "building" && now - existing.createdAt < FAUCET_CLAIM_LEASE_MS) return { status: "busy" as const };
    const retrying = existing?.state === "building";
    const walletCount = await tx.get<number>(walletKey) ?? 0;
    const total = await tx.get<number>(totalKey) ?? 0;
    if (!retrying && (walletCount >= FAUCET_WALLET_DAILY_LIMIT || total + FAUCET_AMOUNT > FAUCET_DAILY_TOTAL)) {
      return { status: "limited" as const };
    }
    if (!retrying) {
      await tx.put(walletKey, walletCount + 1);
      await tx.put(totalKey, total + FAUCET_AMOUNT);
    }
    await tx.put(claimKey, { state: "building", leaseId, createdAt: now, retries: existing?.retries } satisfies FaucetClaim);
    return { status: "reserved" as const, retrying, wallet: !retrying, previous: undefined };
  });
  if (reservation.status === "signed") {
    if (walletApproval || reservation.claim.walletApproval) return fail("faucet_claim_in_progress", 409);
    return json({ signature: reservation.claim.signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58() });
  }
  if (reservation.status === "busy") return fail("faucet_claim_in_progress", 409);
  if (reservation.status === "limited") return fail("faucet_daily_limit", 429);

  let persisted = false;
  let allocatedBudget = !reservation.retrying;
  const allocatedWallet = reservation.wallet;
  try {
    const recent = connection ? await connection.getLatestBlockhash("confirmed") : await relayedBlockhash(storage, body);
    if (!recent) throw new Error("devnet_unavailable");
    const { lastValidBlockHeight } = recent;
    let approval: { lamports: number } | undefined;
    if (walletApproval && connection) {
      const balance = await connection.getBalance(recipient, "confirmed");
      const lamports = balance === 0 ? await connection.getMinimumBalanceForRentExemption(0, "confirmed") : 0;
      if (balance === 0 && (!Number.isSafeInteger(lamports) || lamports <= 0)) throw new Error("devnet_rent_unavailable");
      approval = { lamports };
    }
    const { raw, signature } = buildFaucetTransfer(settings, recent, recipient, FAUCET_AMOUNT, approval);
    const serialized = raw.toString("base64");
    const saved = await storage.transaction(async (tx) => {
      const current = await tx.get<FaucetClaim>(claimKey);
      if (current?.state !== "building" || current.leaseId !== leaseId) return false;
      await tx.put(claimKey, {
        state: "signed", signature, transaction: serialized, lastValidBlockHeight, walletApproval,
        createdAt: current.createdAt, retries: current.retries,
      } satisfies FaucetClaim);
      return true;
    });
    if (!saved) return fail("faucet_claim_in_progress", 409);
    persisted = true;
    allocatedBudget = false;
    if (walletApproval) return faucetPayTransaction(serialized);
    if (!connection) {
      return json({ signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58(),
        transaction: serialized, lastValidBlockHeight });
    }
    await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 2 });
    return json({ signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58() });
  } catch {
    if (!persisted) {
      await storage.transaction(async (tx) => {
        const current = await tx.get<FaucetClaim>(claimKey);
        if (current?.state === "building" && current.leaseId === leaseId) {
          // A failed re-sign keeps the earlier signed claim so the wallet isn't charged twice.
          if (reservation.previous) await tx.put(claimKey, reservation.previous);
          else await tx.delete(claimKey);
        }
        if (allocatedBudget) {
          if (allocatedWallet) {
            const walletCount = await tx.get<number>(walletKey) ?? 1;
            await tx.put(walletKey, Math.max(0, walletCount - 1));
          }
          const total = await tx.get<number>(totalKey) ?? FAUCET_AMOUNT;
          await tx.put(totalKey, Math.max(0, total - FAUCET_AMOUNT));
        }
      });
    }
    return fail("faucet_transaction_failed", 502);
  }
}
