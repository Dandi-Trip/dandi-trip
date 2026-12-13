import type { DurableObjectState, Env } from "./bindings";
import { PublicKey } from "@solana/web3.js";
import { buildFaucetTransfer, connectDevnet, parsePublicKey, relayedBlockhash, type DevnetSettings } from "./devnet";
import { fail, json, readJson } from "./http";

export const FAUCET_AMOUNT = 1_000;
const FAUCET_DAILY_TOTAL = 100_000; // Maximum 100 fresh claims per UTC day at 1,000 USDC each.
// A claim whose transaction never landed may be re-signed this many times. Each re-sign counts against the daily total.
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
  amount?: number;
  walletApproval?: boolean;
};

export function faucetPayMetadata(request: Request) {
  return json({ label: "Dandi Trip USDC Faucet (Devnet)", icon: new URL("/brand/usdc-token.png", request.url).href });
}

function faucetPayTransaction(transaction: string) {
  return json({ transaction, message: `Receive ${FAUCET_AMOUNT} USDC and 0.002 SOL on Devnet.` });
}

export async function claimFaucet(request: Request, settings: DevnetSettings, storage: DurableObjectState["storage"], env: Env,
  walletApproval = false) {
  const body = await readJson(request);
  if (!body) return fail("invalid_json", 400);
  const claimId = walletApproval ? new URL(request.url).searchParams.get("claimId") : body.claimId;
  if ((walletApproval && !claimId) || (claimId != null && (typeof claimId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(claimId)))) {
    return fail("invalid_claim_id", 400);
  }
  const recipient = parsePublicKey(walletApproval ? body.account : body.address, false);
  if (!recipient) return fail("invalid_address", 400);
  // Token accounts and program-derived addresses are off-curve: tokens sent to them can't be used by a wallet.
  if (!PublicKey.isOnCurve(recipient.toBytes())) return fail("address_not_wallet", 400);
  if ([settings.signer.publicKey, settings.recipient, settings.mint].some((key) => recipient.equals(key))) {
    return fail("reserved_address", 400);
  }
  const date = new Date().toISOString().slice(0, 10);
  const totalKey = `faucet-total:${date}`;
  // Keep the old key for cached clients; a fresh client-generated ID represents each new click.
  const claimKey = `faucet-claim:${date}:${recipient.toBase58()}${claimId ? `:${claimId}` : ""}`;
  const prior = await storage.get<FaucetClaim>(claimKey);
  const walletConnection = walletApproval ? await connectDevnet(env).catch(() => undefined) : undefined;
  if (walletApproval && !walletConnection) return fail("devnet_unavailable", 503);
  // The signed claim to replace with a fresh transaction, when the earlier one can no longer land.
  let replace: string | undefined;
  if (prior?.state === "signed" && prior.signature && prior.transaction && prior.lastValidBlockHeight !== undefined) {
    const canRetry = (prior.retries ?? 0) < FAUCET_RETRY_LIMIT;
    const connection = walletConnection ?? await connectDevnet(env).catch(() => undefined);
    if (!connection) {
      if (prior.walletApproval) return fail("faucet_wallet_approval_required", 409);
      // Without RPC the browser checks the signature and asks for a retry only when it never landed.
      if (body.retry === prior.signature) {
        if (!canRetry) return fail("faucet_daily_limit", 429);
        replace = prior.signature;
      } else {
        return json({ signature: prior.signature, amount: prior.amount ?? 200, mint: settings.mint.toBase58(),
          transaction: prior.transaction, lastValidBlockHeight: prior.lastValidBlockHeight });
      }
    } else {
      try {
        const requiresVerifiedExpiry = walletApproval || prior.walletApproval;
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
        if (walletApproval || prior.walletApproval) return fail("devnet_unavailable", 503);
        // The stored signature remains the idempotency key if submission was ambiguous.
      }
      if (!replace) return json({ signature: prior.signature, amount: prior.amount ?? 200, mint: settings.mint.toBase58() });
    }
  }
  const leaseId = crypto.randomUUID();
  const now = Date.now();
  const reservation = await storage.transaction(async (tx) => {
    const existing = await tx.get<FaucetClaim>(claimKey);
    if (existing?.state === "signed" && existing.signature) {
      if (!replace || existing.signature !== replace) return { status: "signed" as const, signature: existing.signature, amount: existing.amount ?? 200 };
      const total = await tx.get<number>(totalKey) ?? 0;
      const retries = (existing.retries ?? 0) + 1;
      const amount = existing.amount ?? 200;
      if (retries > FAUCET_RETRY_LIMIT || total + amount > FAUCET_DAILY_TOTAL) return { status: "limited" as const };
      await tx.put(totalKey, total + amount);
      await tx.put(claimKey, { state: "building", leaseId, createdAt: now, retries, amount } satisfies FaucetClaim);
      return { status: "reserved" as const, retrying: false, amount, previous: existing };
    }
    if (existing?.state === "building" && now - existing.createdAt < FAUCET_CLAIM_LEASE_MS) return { status: "busy" as const };
    const retrying = existing?.state === "building";
    const total = await tx.get<number>(totalKey) ?? 0;
    const amount = existing?.amount ?? (existing ? 200 : FAUCET_AMOUNT);
    if (!retrying && total + amount > FAUCET_DAILY_TOTAL) {
      return { status: "limited" as const };
    }
    if (!retrying) {
      await tx.put(totalKey, total + amount);
    }
    await tx.put(claimKey, { state: "building", leaseId, createdAt: now, retries: existing?.retries, amount } satisfies FaucetClaim);
    return { status: "reserved" as const, retrying, amount, previous: undefined };
  });
  if (reservation.status === "signed") return fail("faucet_claim_in_progress", 409);
  if (reservation.status === "busy") return fail("faucet_claim_in_progress", 409);
  if (reservation.status === "limited") return fail("faucet_daily_limit", 429);

  let persisted = false;
  let allocatedBudget = !reservation.retrying;
  try {
    const connection = walletConnection ?? await connectDevnet(env).catch(() => undefined);
    if (walletApproval && !connection) throw new Error("devnet_unavailable");
    const recent = connection ? await connection.getLatestBlockhash("confirmed") : await relayedBlockhash(storage, body);
    if (!recent) throw new Error("devnet_unavailable");
    const { lastValidBlockHeight } = recent;
    const { raw, signature } = buildFaucetTransfer(settings, recent, recipient, reservation.amount, claimId ?? "legacy", walletApproval);
    const serialized = raw.toString("base64");
    const saved = await storage.transaction(async (tx) => {
      const current = await tx.get<FaucetClaim>(claimKey);
      if (current?.state !== "building" || current.leaseId !== leaseId) return false;
      await tx.put(claimKey, {
        state: "signed", signature, transaction: serialized, lastValidBlockHeight,
        createdAt: current.createdAt, retries: current.retries, amount: current.amount, walletApproval,
      } satisfies FaucetClaim);
      return true;
    });
    if (!saved) return fail("faucet_claim_in_progress", 409);
    persisted = true;
    allocatedBudget = false;
    if (walletApproval) return faucetPayTransaction(serialized);
    if (!connection) {
      return json({ signature, amount: reservation.amount, mint: settings.mint.toBase58(),
        transaction: serialized, lastValidBlockHeight });
    }
    await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 2 });
    return json({ signature, amount: reservation.amount, mint: settings.mint.toBase58() });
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
          const total = await tx.get<number>(totalKey) ?? reservation.amount;
          await tx.put(totalKey, Math.max(0, total - reservation.amount));
        }
      });
    }
    return fail("faucet_transaction_failed", 502);
  }
}
