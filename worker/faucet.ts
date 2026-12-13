import type { DurableObjectState, Env } from "./bindings";
import { PublicKey } from "@solana/web3.js";
import { buildFaucetRequest, buildFaucetTransfer, connectDevnet, parsePublicKey, relayedBlockhash, type DevnetSettings } from "./devnet";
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
  // The signed claim to replace with a fresh transaction, when the earlier one can no longer land.
  let replace: string | undefined;
  if (prior?.state === "signed" && prior.signature && prior.transaction && prior.lastValidBlockHeight !== undefined) {
    const canRetry = (prior.retries ?? 0) < FAUCET_RETRY_LIMIT;
    const connection = await connectDevnet(env).catch(() => undefined);
    if (!connection) {
      // Without RPC the browser checks the signature and asks for a retry only when it never landed.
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
          connection.getBlockHeight("confirmed"),
          connection.getSignatureStatuses([prior.signature], { searchTransactionHistory: true }),
        ]);
        const status = statuses.value[0];
        if (status?.err || (height > prior.lastValidBlockHeight && !status)) {
          if (!canRetry) return fail("faucet_transaction_failed", 409);
          replace = prior.signature;
        } else if (!status) {
          await connection.sendRawTransaction(Buffer.from(prior.transaction, "base64"), { skipPreflight: false, maxRetries: 2 });
        }
      } catch {
        // The stored signature remains the idempotency key if submission was ambiguous.
      }
      if (!replace) return json({ signature: prior.signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58() });
    }
  }
  const leaseId = crypto.randomUUID();
  const now = Date.now();
  const reservation = await storage.transaction(async (tx) => {
    const existing = await tx.get<FaucetClaim>(claimKey);
    if (existing?.state === "signed" && existing.signature) {
      if (!replace || existing.signature !== replace) return { status: "signed" as const, signature: existing.signature };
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
  if (reservation.status === "signed") return json({ signature: reservation.signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58() });
  if (reservation.status === "busy") return fail("faucet_claim_in_progress", 409);
  if (reservation.status === "limited") return fail("faucet_daily_limit", 429);

  let persisted = false;
  let allocatedBudget = !reservation.retrying;
  const allocatedWallet = reservation.wallet;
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
        createdAt: current.createdAt, retries: current.retries,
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

const ICON = "https://danditrip.moaseoul.com/brand/dandi-trip-wordmark.webp";
const BLOCKHASH_LIFETIME = 150;
const FAUCET_MESSAGE = `Get ${FAUCET_AMOUNT} DUSD on Solana Devnet. Dandi Trip pays the network fee.`;

type FaucetRequestClaim = { signature: string; transaction: string; lastValidBlockHeight: number; reference: string; retries: number };

// Solana Pay transaction request for the faucet: GET returns the label, POST {account} returns a
// sponsor-signed DUSD transfer to that account. One claim per wallet per UTC day, shared with
// the address form; a claim whose blockhash expired can be re-signed up to FAUCET_RETRY_LIMIT times.
export async function handleFaucetRequest(request: Request, referenceText: string, settings: DevnetSettings, storage: DurableObjectState["storage"], env: Env) {
  const reference = parsePublicKey(referenceText, false);
  if (!reference) return fail("not_found", 404);
  if (request.method === "GET") return json({ label: "Dandi Trip DUSD Faucet", icon: ICON });
  if (request.method !== "POST") return fail("method_not_allowed", 405);
  const body = await readJson(request);
  if (!body) return fail("invalid_json", 400);
  const account = parsePublicKey(body.account);
  if (!account) return fail("invalid_account", 400);
  if ([settings.signer.publicKey, settings.recipient, settings.mint, settings.concierge].some((key) => key?.equals(account))) {
    return fail("reserved_address", 400);
  }
  const connection = await connectDevnet(env).catch(() => undefined);
  const recent = connection
    ? await connection.getLatestBlockhash("confirmed").catch(() => undefined)
    : await relayedBlockhash(storage, body);
  if (!recent) return fail("devnet_unavailable", 503);

  const date = new Date().toISOString().slice(0, 10);
  const walletKey = `faucet:${date}:${account.toBase58()}`;
  const totalKey = `faucet-total:${date}`;
  const claimKey = `faucet-request:${date}:${account.toBase58()}`;
  const decision = await storage.transaction(async (tx) => {
    const prior = await tx.get<FaucetRequestClaim>(claimKey);
    // The earlier transaction can still land: hand out the same one so a wallet can't claim twice.
    if (prior && prior.lastValidBlockHeight > recent.lastValidBlockHeight - BLOCKHASH_LIFETIME) return { kind: "reuse", prior } as const;
    const total = await tx.get<number>(totalKey) ?? 0;
    if (total + FAUCET_AMOUNT > FAUCET_DAILY_TOTAL) return { kind: "limited" } as const;
    if (prior) {
      if (prior.retries >= FAUCET_RETRY_LIMIT) return { kind: "limited" } as const;
      await tx.put(totalKey, total + FAUCET_AMOUNT);
      return { kind: "build", retries: prior.retries + 1, wallet: false } as const;
    }
    const walletCount = await tx.get<number>(walletKey) ?? 0;
    if (walletCount >= FAUCET_WALLET_DAILY_LIMIT) return { kind: "limited" } as const;
    await tx.put(walletKey, walletCount + 1);
    await tx.put(totalKey, total + FAUCET_AMOUNT);
    return { kind: "build", retries: 0, wallet: true } as const;
  });
  if (decision.kind === "limited") return fail("faucet_daily_limit", 429);
  if (decision.kind === "reuse") return json({ transaction: decision.prior.transaction, message: FAUCET_MESSAGE });

  try {
    const { serialized, signature } = buildFaucetRequest(settings, recent, account, FAUCET_AMOUNT, reference);
    await storage.put(claimKey, {
      signature, transaction: serialized, lastValidBlockHeight: recent.lastValidBlockHeight,
      reference: reference.toBase58(), retries: decision.retries,
    } satisfies FaucetRequestClaim);
    return json({ transaction: serialized, message: FAUCET_MESSAGE });
  } catch {
    await storage.transaction(async (tx) => {
      const total = await tx.get<number>(totalKey) ?? FAUCET_AMOUNT;
      await tx.put(totalKey, Math.max(0, total - FAUCET_AMOUNT));
      if (decision.wallet) await tx.put(walletKey, Math.max(0, (await tx.get<number>(walletKey) ?? 1) - 1));
    });
    return fail("faucet_transaction_failed", 502);
  }
}
