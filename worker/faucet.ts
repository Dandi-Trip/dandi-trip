import type { DurableObjectState, Env } from "./bindings";
import { PublicKey } from "@solana/web3.js";
import { buildFaucetTransfer, connectDevnet, parsePublicKey, relayedBlockhash, type DevnetSettings } from "./devnet";
import { fail, json, readJson } from "./http";

export const FAUCET_AMOUNT = 1000;
const FAUCET_DAILY_TOTAL = 20_000; // 20 claims a day
const FAUCET_WALLET_DAILY_LIMIT = 1;
const FAUCET_CLAIM_LEASE_MS = 30_000;

type FaucetClaim = {
  state: "building" | "signed";
  leaseId?: string;
  createdAt: number;
  signature?: string;
  transaction?: string;
  lastValidBlockHeight?: number;
};

export async function claimFaucet(request: Request, settings: DevnetSettings, storage: DurableObjectState["storage"], env: Env) {
  const body = await readJson(request);
  if (!body) return fail("invalid_json", 400);
  const recipient = parsePublicKey(body.address, false);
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
  if (prior?.state === "signed" && prior.signature && prior.transaction && prior.lastValidBlockHeight !== undefined) {
    const connection = await connectDevnet(env).catch(() => undefined);
    if (!connection) {
      return json({ signature: prior.signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58(),
        transaction: prior.transaction, lastValidBlockHeight: prior.lastValidBlockHeight });
    }
    try {
      const [height, statuses] = await Promise.all([
        connection.getBlockHeight("confirmed"),
        connection.getSignatureStatuses([prior.signature], { searchTransactionHistory: true }),
      ]);
      const status = statuses.value[0];
      if (height > prior.lastValidBlockHeight && !status) return fail("faucet_claim_expired", 409);
      if (status?.err) return fail("faucet_transaction_failed", 409);
      if (!status) await connection.sendRawTransaction(Buffer.from(prior.transaction, "base64"), { skipPreflight: false, maxRetries: 2 });
    } catch {
      // The stored signature remains the idempotency key if submission was ambiguous.
    }
    return json({ signature: prior.signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58() });
  }
  const leaseId = crypto.randomUUID();
  const now = Date.now();
  const reservation = await storage.transaction(async (tx) => {
    const existing = await tx.get<FaucetClaim>(claimKey);
    if (existing?.state === "signed" && existing.signature) return { status: "signed" as const, signature: existing.signature };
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
    await tx.put(claimKey, { state: "building", leaseId, createdAt: now } satisfies FaucetClaim);
    return { status: "reserved" as const, retrying };
  });
  if (reservation.status === "signed") return json({ signature: reservation.signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58() });
  if (reservation.status === "busy") return fail("faucet_claim_in_progress", 409);
  if (reservation.status === "limited") return fail("faucet_daily_limit", 429);

  let persisted = false;
  let allocatedBudget = !reservation.retrying;
  try {
    const connection = await connectDevnet(env).catch(() => undefined);
    const recent = connection ? await connection.getLatestBlockhash("confirmed") : await relayedBlockhash(storage, body);
    if (!recent) throw new Error("devnet_unavailable");
    const { lastValidBlockHeight } = recent;
    const { raw, signature } = buildFaucetTransfer(settings, recent, recipient, FAUCET_AMOUNT);
    const serialized = raw.toString("base64");
    const saved = await storage.transaction(async (tx) => {
      const current = await tx.get<FaucetClaim>(claimKey);
      if (current?.state !== "building" || current.leaseId !== leaseId) return false;
      await tx.put(claimKey, {
        state: "signed", signature, transaction: serialized, lastValidBlockHeight,
        createdAt: current.createdAt,
      } satisfies FaucetClaim);
      return true;
    });
    if (!saved) return fail("faucet_claim_in_progress", 409);
    persisted = true;
    allocatedBudget = false;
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
        if (current?.state === "building" && current.leaseId === leaseId) await tx.delete(claimKey);
        if (allocatedBudget) {
          const walletCount = await tx.get<number>(walletKey) ?? 1;
          const total = await tx.get<number>(totalKey) ?? FAUCET_AMOUNT;
          await tx.put(walletKey, Math.max(0, walletCount - 1));
          await tx.put(totalKey, Math.max(0, total - FAUCET_AMOUNT));
        }
      });
    }
    return fail("faucet_transaction_failed", 502);
  }
}
