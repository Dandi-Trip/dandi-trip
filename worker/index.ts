import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_2022_PROGRAM_ID,
} from "@solana/spl-token";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { DUSD_DECIMALS as DECIMALS, DUSD_UNITS, toUnits } from "../src/features/dusd";
import { listings } from "../src/features/listings";
import {
  isVoucherAmount,
  newVoucherCode,
  pointsAccount,
  pointsForNights,
  pointsMintAddress,
  pointsRewardInstructions,
  pointsSetupInstructions,
  voucherInstructions,
} from "../src/features/points";

const DEVNET_RPC = "https://solana-devnet.api.onfinality.io/public";
const HOLD_MS = 20 * 60_000;
const FAUCET_AMOUNT = 25;
const FAUCET_DAILY_TOTAL = 500;
const FAUCET_WALLET_DAILY_LIMIT = 1;
const FAUCET_CLAIM_LEASE_MS = 30_000;
const SPONSOR_CLAIM_LEASE_MS = 30_000;
const SPONSORED_DAILY_LIMIT = 100;
const ORDER_DAILY_LIMIT = 1000;
const POINTS_SETUP_DAILY_LIMIT = 5;
const VOUCHER_DAILY_LIMIT = 100;
const BASE58_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ICON = "https://danditrip.moaseoul.com/brand/dandi-trip-wordmark.webp";
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DEVNET_STATE: DurableObjectNamespace;
  DANDI_DEVNET_MINT?: string;
  DANDI_DEVNET_RECIPIENT?: string;
  DANDI_DEVNET_SIGNER_KEY?: string;
  DANDI_DEVNET_DEBUG?: string;
  DANDI_DEVNET_RPC_URL?: string;
}

interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

interface DurableObjectState {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put<T>(key: string, value: T): Promise<void>;
    delete(key: string): Promise<boolean>;
    transaction<T>(callback: (transaction: DurableStorage) => Promise<T>): Promise<T>;
  };
}

interface DurableStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
}

type Order = {
  id: string;
  listingId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  reference: string;
  amount: number;
  points?: number;
  createdAt: string;
  expiresAt: string;
  payer?: string;
  transaction?: string;
  transactionSignature?: string;
  lastValidBlockHeight?: number;
  building?: boolean;
  buildingAt?: number;
  buildingCountKey?: string;
};

type FaucetClaim = {
  state: "building" | "signed";
  leaseId?: string;
  createdAt: number;
  signature?: string;
  transaction?: string;
  lastValidBlockHeight?: number;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS_HEADERS },
  });
}

function fail(error: string, status: number) {
  return json({ error }, status);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(request: Request): Promise<Record<string, unknown> | undefined> {
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 8192) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  try {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function parsePublicKey(value: unknown, requireOnCurve = true): PublicKey | undefined {
  if (typeof value !== "string" || !BASE58_KEY.test(value)) return undefined;
  try {
    const key = new PublicKey(value);
    return !requireOnCurve || PublicKey.isOnCurve(key.toBytes()) ? key : undefined;
  } catch {
    return undefined;
  }
}

function parseMint(env: Env) {
  if (!env.DANDI_DEVNET_MINT) return undefined;
  try {
    return new PublicKey(env.DANDI_DEVNET_MINT);
  } catch {
    return undefined;
  }
}

function parseRecipient(env: Env) {
  if (!env.DANDI_DEVNET_RECIPIENT) return undefined;
  try {
    return new PublicKey(env.DANDI_DEVNET_RECIPIENT);
  } catch {
    return undefined;
  }
}

function parseSigner(env: Env) {
  if (!env.DANDI_DEVNET_SIGNER_KEY) return undefined;
  try {
    const secret = JSON.parse(env.DANDI_DEVNET_SIGNER_KEY);
    if (!Array.isArray(secret) || secret.length !== 64 || secret.some((byte) =>
      !Number.isInteger(byte) || byte < 0 || byte > 255)) return undefined;
    return Keypair.fromSecretKey(Uint8Array.from(secret));
  } catch {
    return undefined;
  }
}

function configured(env: Env) {
  const mint = parseMint(env);
  const recipient = parseRecipient(env);
  const signer = parseSigner(env);
  if (!mint || !recipient || !signer) return undefined;
  if (mint.equals(recipient) || mint.equals(signer.publicKey) || recipient.equals(signer.publicKey)) return undefined;
  return { mint, recipient, signer };
}

type Settings = NonNullable<ReturnType<typeof configured>>;

function storageKey(id: string) {
  return `order:${id}`;
}

function dateNumber(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

function orderAmount(listingId: unknown, checkIn: unknown, checkOut: unknown, guests: unknown) {
  const listing = listings.find((item) => item.id === listingId);
  const arrival = dateNumber(checkIn);
  const departure = dateNumber(checkOut);
  if (!listing || !Number.isFinite(arrival) || !(departure > arrival) || departure - arrival > 30 * 86_400_000 ||
      typeof guests !== "number" || !Number.isInteger(guests) || guests < 1 || guests > listing.guests) return undefined;
  const nights = (departure - arrival) / 86_400_000;
  const units = toUnits(listing.price) * nights;
  return Number.isSafeInteger(units) && units > 0 ? { amount: units / DUSD_UNITS, nights } : undefined;
}

function payerAta(mint: PublicKey, owner: PublicKey) {
  return getAssociatedTokenAddressSync(mint, owner, false, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
}

type Blockhash = { blockhash: string; lastValidBlockHeight: number };
const RELAY_KEY = "relay-blockhash";
const RELAY_FRESH_MS = 45_000;
const BLOCKHASH_LIFETIME = 150;

function parseBlockhash(value: Record<string, unknown> | undefined): Blockhash | undefined {
  const blockhash = value?.blockhash;
  const height = value?.lastValidBlockHeight;
  if (typeof blockhash !== "string" || !BASE58_KEY.test(blockhash) || typeof height !== "number" ||
    !Number.isSafeInteger(height) || height <= 0) return;
  try {
    if (bs58.decode(blockhash).length !== 32) return;
  } catch {
    return;
  }
  return { blockhash, lastValidBlockHeight: height };
}

async function rpc(env: Env) {
  const endpoint = env.DANDI_DEVNET_RPC_URL ?? DEVNET_RPC;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("invalid_rpc_endpoint");
  }
  const localDebugEndpoint = env.DANDI_DEVNET_DEBUG === "true" && url.protocol === "http:" &&
    url.hostname === "127.0.0.1" && url.port.length > 0;
  if ((!localDebugEndpoint && url.protocol !== "https:") || url.username || url.password || !url.hostname) {
    throw new Error("invalid_rpc_endpoint");
  }
  const connection = new Connection(url.toString(), {
    commitment: "confirmed",
    httpAgent: false,
    disableRetryOnRateLimit: true,
    fetch: (input, init) => globalThis.fetch(input, { ...init, signal: AbortSignal.timeout(8_000) }),
  });
  const genesis = await connection.getGenesisHash();
  if (genesis !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("unexpected_cluster");
  return connection;
}

function referenceInstruction(instruction: TransactionInstruction, reference: PublicKey) {
  instruction.keys.push({ pubkey: reference, isSigner: false, isWritable: false });
}

async function hasSuccessfulPayment(connection: Connection, order: Order, mint: PublicKey, recipient: PublicKey) {
  const reference = new PublicKey(order.reference);
  const destination = payerAta(mint, recipient);
  const signatures = await connection.getSignaturesForAddress(reference, { limit: 12 }, "confirmed");
  for (const { signature, err } of signatures) {
    if (err) continue;
    const transaction = await connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    if (!transaction || transaction.meta?.err || !transaction.meta) continue;
    const preTokenBalances = transaction.meta.preTokenBalances ?? [];
    const postTokenBalances = transaction.meta.postTokenBalances ?? [];
    const post = postTokenBalances.find((balance) => {
      const key = transaction.transaction.message.getAccountKeys().get(balance.accountIndex);
      return key?.equals(destination) && balance.mint === mint.toBase58() && balance.owner === recipient.toBase58() &&
        balance.uiTokenAmount.decimals === DECIMALS && balance.programId === TOKEN_2022_PROGRAM_ID.toBase58();
    });
    if (!post) continue;
    const pre = preTokenBalances.find((balance) => balance.accountIndex === post.accountIndex);
    const increase = BigInt(post.uiTokenAmount.amount) - BigInt(pre?.uiTokenAmount.amount ?? "0");
    if (increase === BigInt(toUnits(order.amount))) return true;
  }
  return false;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/devnet/")) return env.ASSETS.fetch(request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    const state = env.DEVNET_STATE.get(env.DEVNET_STATE.idFromName("global-devnet"));
    return state.fetch(request);
  },
};

export class DevnetState {
  constructor(private readonly state: DurableObjectState, private readonly env: Env) {}

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const settings = configured(this.env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (pathname === "/api/devnet/config" && request.method === "GET") {
      if (!settings) return json({ mint: null, recipient: null, feePayer: null, pointsMint: null, faucetAmount: FAUCET_AMOUNT });
      return json({
        mint: settings.mint.toBase58(), recipient: settings.recipient.toBase58(), feePayer: settings.signer.publicKey.toBase58(),
        pointsMint: (await pointsMintAddress(settings.signer.publicKey)).toBase58(), faucetAmount: FAUCET_AMOUNT,
      });
    }
    if (!settings) return fail("devnet_service_not_configured", 503);
    if (pathname === "/api/devnet/blockhash" && request.method === "POST") {
      return await this.relayedBlockhash(await readJson(request), true) ? json({ ok: true }) : fail("invalid_blockhash", 400);
    }

    if (pathname === "/api/devnet/faucet" && request.method === "POST") return this.faucet(request, settings);
    if (pathname === "/api/devnet/orders" && request.method === "POST") return this.createOrder(request, settings);
    if (pathname === "/api/devnet/points/setup" && request.method === "POST") return this.setupPoints(request, settings);
    if (pathname === "/api/devnet/points/redeem" && request.method === "POST") return this.redeemPoints(request, settings);

    const match = pathname.match(/^\/api\/devnet\/pay\/([a-f\d-]{36})$/i);
    if (!match) return fail("not_found", 404);
    const order = await this.state.storage.get<Order>(storageKey(match[1]));
    if (!order) return fail("order_not_found", 404);
    if (request.method === "GET") return json({ label: "Dandi Trip", icon: ICON });
    if (request.method === "POST") return this.createPayment(request, order, settings);
    return fail("method_not_allowed", 405);
  }

  // The free public Devnet RPCs block Cloudflare's egress. Without DANDI_DEVNET_RPC_URL the browser relays a recent
  // blockhash, the Worker only signs, and the browser submits the signed transaction itself.
  private async relayedBlockhash(body: Record<string, unknown> | undefined, suppliedOnly = false) {
    const supplied = parseBlockhash(body);
    if (supplied) {
      await this.state.storage.put(RELAY_KEY, { ...supplied, at: Date.now() });
      return supplied;
    }
    if (suppliedOnly) return;
    const cached = await this.state.storage.get<Blockhash & { at: number }>(RELAY_KEY);
    if (cached && Date.now() - cached.at < RELAY_FRESH_MS) {
      return { blockhash: cached.blockhash, lastValidBlockHeight: cached.lastValidBlockHeight };
    }
  }

  private async faucet(request: Request, settings: Settings) {
    const body = await readJson(request);
    if (!body) return fail("invalid_json", 400);
    const recipient = parsePublicKey(body.address);
    if (!recipient) return fail("invalid_address", 400);
    if (recipient.equals(settings.signer.publicKey) || recipient.equals(settings.recipient)) return fail("invalid_address", 400);
    const date = new Date().toISOString().slice(0, 10);
    const walletKey = `faucet:${date}:${recipient.toBase58()}`;
    const totalKey = `faucet-total:${date}`;
    const claimKey = `faucet-claim:${date}:${recipient.toBase58()}`;
    const prior = await this.state.storage.get<FaucetClaim>(claimKey);
    if (prior?.state === "signed" && prior.signature && prior.transaction && prior.lastValidBlockHeight !== undefined) {
      const connection = await rpc(this.env).catch(() => undefined);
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
    const reservation = await this.state.storage.transaction(async (tx) => {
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
      const connection = await rpc(this.env).catch(() => undefined);
      const tokenAccount = payerAta(settings.mint, recipient);
      const treasury = payerAta(settings.mint, settings.signer.publicKey);
      const recent = connection ? await connection.getLatestBlockhash("confirmed") : await this.relayedBlockhash(body);
      if (!recent) throw new Error("devnet_unavailable");
      const { blockhash, lastValidBlockHeight } = recent;
      const transaction = new Transaction({ feePayer: settings.signer.publicKey, blockhash, lastValidBlockHeight });
      transaction.add(createAssociatedTokenAccountIdempotentInstruction(
        settings.signer.publicKey, tokenAccount, recipient, settings.mint, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
      ));
      transaction.add(createTransferCheckedInstruction(treasury, settings.mint, tokenAccount, settings.signer.publicKey,
        toUnits(FAUCET_AMOUNT), DECIMALS, [], TOKEN_2022_PROGRAM_ID));
      transaction.sign(settings.signer);
      const raw = transaction.serialize();
      const signature = bs58.encode(transaction.signature!);
      const saved = await this.state.storage.transaction(async (tx) => {
        const current = await tx.get<FaucetClaim>(claimKey);
        if (current?.state !== "building" || current.leaseId !== leaseId) return false;
        await tx.put(claimKey, {
          state: "signed", signature, transaction: Buffer.from(raw).toString("base64"), lastValidBlockHeight,
          createdAt: current.createdAt,
        } satisfies FaucetClaim);
        return true;
      });
      if (!saved) return fail("faucet_claim_in_progress", 409);
      persisted = true;
      allocatedBudget = false;
      if (!connection) {
        return json({ signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58(),
          transaction: Buffer.from(raw).toString("base64"), lastValidBlockHeight });
      }
      await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 2 });
      return json({ signature, amount: FAUCET_AMOUNT, mint: settings.mint.toBase58() });
    } catch {
      if (!persisted) {
        await this.state.storage.transaction(async (tx) => {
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

  private async createOrder(request: Request, settings: Settings) {
    const body = await readJson(request);
    if (!body) return fail("invalid_json", 400);
    await this.relayedBlockhash(body, true);
    const price = orderAmount(body.listingId, body.checkIn, body.checkOut, body.guests);
    const reference = parsePublicKey(body.reference, false);
    if (price === undefined || !reference) return fail("invalid_order", 400);
    const { amount, nights } = price;
    if (body.points !== undefined && typeof body.points !== "boolean") return fail("invalid_order", 400);
    const points = body.points === true ? pointsForNights(nights) : 0;
    const pointsMint = await pointsMintAddress(settings.signer.publicKey);
    if (reference.equals(pointsMint)) return fail("invalid_order", 400);
    if (reference.equals(settings.mint) || reference.equals(settings.recipient) || reference.equals(settings.signer.publicKey)) {
      return fail("invalid_order", 400);
    }
    const now = Date.now();
    const order: Order = {
      id: crypto.randomUUID(),
      listingId: body.listingId as string,
      checkIn: body.checkIn as string,
      checkOut: body.checkOut as string,
      guests: body.guests as number,
      reference: reference.toBase58(),
      amount,
      ...(points ? { points } : {}),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + HOLD_MS).toISOString(),
    };
    const reservation = await this.state.storage.transaction(async (tx) => {
      const referenceKey = `reference:${order.reference}`;
      const existingId = await tx.get<string>(referenceKey);
      if (existingId) {
        const existing = await tx.get<Order>(storageKey(existingId));
        if (existing && existing.listingId === order.listingId && existing.checkIn === order.checkIn &&
            existing.checkOut === order.checkOut && existing.guests === order.guests) return { order: existing };
        return { error: "reference_already_used" };
      }
      const dayKey = `orders:${order.createdAt.slice(0, 10)}`;
      const count = await tx.get<number>(dayKey) ?? 0;
      if (count >= ORDER_DAILY_LIMIT) return { error: "order_daily_limit" };
      await tx.put(storageKey(order.id), order);
      await tx.put(referenceKey, order.id);
      await tx.put(dayKey, count + 1);
      return { order };
    });
    if (!("order" in reservation)) {
      const error = "error" in reservation ? reservation.error : "order_create_failed";
      return fail(error, error === "order_daily_limit" ? 429 : 409);
    }
    const stored = reservation.order!;
    const payUrl = `solana:${new URL(`/api/devnet/pay/${stored.id}`, request.url).toString()}`;
    return json({
      id: stored.id, mint: settings.mint.toBase58(), recipient: settings.recipient.toBase58(),
      feePayer: settings.signer.publicKey.toBase58(), amount: stored.amount, payUrl,
      points: stored.points ?? 0, ...(stored.points ? { pointsMint: pointsMint.toBase58() } : {}),
      createdAt: stored.createdAt, expiresAt: stored.expiresAt,
    }, stored.id === order.id ? 201 : 200);
  }

  private async createPayment(request: Request, order: Order, settings: Settings) {
    const body = await readJson(request);
    if (!body) return fail("invalid_json", 400);
    const account = parsePublicKey(body.account);
    if (!account) return fail("invalid_account", 400);
    if (account.equals(settings.signer.publicKey) || account.equals(settings.recipient)) return fail("invalid_account", 400);
    if (Date.now() >= Date.parse(order.expiresAt)) return fail("order_expired", 409);

    const connection = await rpc(this.env).catch(() => undefined);
    const relayed = connection ? undefined : await this.relayedBlockhash(body);
    if (!connection && !relayed) return fail("devnet_unavailable", 503);
    if (connection) {
      const paid = await hasSuccessfulPayment(connection, order, settings.mint, settings.recipient).catch(() => undefined);
      if (paid === undefined) return fail("devnet_unavailable", 503);
      if (paid) return fail("payment_already_received", 409);
    }
    const priorOrder = await this.state.storage.get<Order>(storageKey(order.id));
    if (priorOrder?.payer && priorOrder.payer !== account.toBase58()) return fail("order_already_claimed", 409);
    if (priorOrder?.transaction && priorOrder.lastValidBlockHeight !== undefined && priorOrder.transactionSignature && relayed) {
      if (priorOrder.lastValidBlockHeight > relayed.lastValidBlockHeight - BLOCKHASH_LIFETIME) {
        return json({ transaction: priorOrder.transaction, message: "Pay Dandi Trip with Devnet DUSD. Network fees are sponsored." });
      }
    } else if (connection && priorOrder?.transaction && priorOrder.lastValidBlockHeight !== undefined && priorOrder.transactionSignature) {
      const result = await Promise.all([
        connection.getBlockHeight("confirmed"),
        connection.getSignatureStatuses([priorOrder.transactionSignature], { searchTransactionHistory: true }),
      ]).catch(() => undefined);
      if (!result) return fail("devnet_unavailable", 503);
      const [height, statuses] = result;
      const status = statuses.value[0];
      if ((!status && height <= priorOrder.lastValidBlockHeight) || (status && !status.err)) {
        return json({ transaction: priorOrder.transaction, message: "Pay Dandi Trip with Devnet DUSD. Network fees are sponsored." });
      }
    }
    const source = payerAta(settings.mint, account);
    if (connection) {
      const sourceBalance = await connection.getTokenAccountBalance(source).catch(() => undefined);
      if (!sourceBalance || BigInt(sourceBalance.value.amount) < BigInt(toUnits(order.amount))) {
        return fail("insufficient_token_balance", 422);
      }
    }
    const observedSignature = priorOrder?.transactionSignature;

    const claim = await this.state.storage.transaction(async (tx) => {
      const current = await tx.get<Order>(storageKey(order.id));
      if (!current) return { error: "order_not_found" } as const;
      if (current.transaction) {
        if (current.payer !== account.toBase58()) return { error: "order_already_claimed" } as const;
        if (current.transactionSignature !== observedSignature) return { transaction: current.transaction } as const;
      }
      const now = Date.now();
      if (current.building && now - (current.buildingAt ?? now) < SPONSOR_CLAIM_LEASE_MS) {
        return { error: "payment_request_in_progress" } as const;
      }
      if (current.payer && current.payer !== account.toBase58()) return { error: "order_already_claimed" } as const;
      const countKey = `sponsored:${new Date().toISOString().slice(0, 10)}`;
      if (current.building && current.buildingCountKey) {
        const previousCount = await tx.get<number>(current.buildingCountKey) ?? 1;
        await tx.put(current.buildingCountKey, Math.max(0, previousCount - 1));
      }
      const count = await tx.get<number>(countKey) ?? 0;
      if (count >= SPONSORED_DAILY_LIMIT) {
        current.building = false;
        delete current.buildingAt;
        delete current.buildingCountKey;
        await tx.put(storageKey(order.id), current);
        return { error: "sponsor_daily_limit" } as const;
      }
      current.payer = account.toBase58();
      current.building = true;
      current.buildingAt = now;
      current.buildingCountKey = countKey;
      delete current.transaction;
      delete current.transactionSignature;
      delete current.lastValidBlockHeight;
      await tx.put(storageKey(order.id), current);
      await tx.put(countKey, count + 1);
      return { claimed: true, countKey } as const;
    });
    if ("error" in claim && claim.error) return fail(claim.error, claim.error === "sponsor_daily_limit" ? 429 : 409);
    if ("transaction" in claim) return json({ transaction: claim.transaction, message: "Pay Dandi Trip with Devnet DUSD. Network fees are sponsored." });

    try {
      const destination = payerAta(settings.mint, settings.recipient);
      const reference = new PublicKey(order.reference);
      const { blockhash, lastValidBlockHeight } = connection ? await connection.getLatestBlockhash("confirmed") : relayed!;
      const transaction = new Transaction({ feePayer: settings.signer.publicKey, blockhash, lastValidBlockHeight });
      transaction.add(createAssociatedTokenAccountIdempotentInstruction(
        settings.signer.publicKey, destination, settings.recipient, settings.mint, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
      ));
      const transfer = createTransferCheckedInstruction(source, settings.mint, destination, account,
        toUnits(order.amount), DECIMALS, [], TOKEN_2022_PROGRAM_ID);
      referenceInstruction(transfer, reference);
      transaction.add(transfer);
      if (order.points) {
        const pointsMint = await pointsMintAddress(settings.signer.publicKey);
        transaction.add(...pointsRewardInstructions(settings.signer.publicKey, account, pointsMint, order.points));
      }
      transaction.partialSign(settings.signer);
      const serialized = Buffer.from(transaction.serialize({ requireAllSignatures: false, verifySignatures: true })).toString("base64");
      const transactionSignature = bs58.encode(transaction.signatures.find((signature) =>
        signature.publicKey.equals(settings.signer.publicKey))!.signature!);
      const saved = await this.state.storage.transaction(async (tx) => {
        const current = await tx.get<Order>(storageKey(order.id));
        if (!current || current.payer !== account.toBase58() || !current.building) return false;
        current.transaction = serialized;
        current.transactionSignature = transactionSignature;
        current.lastValidBlockHeight = lastValidBlockHeight;
        current.building = false;
        delete current.buildingAt;
        delete current.buildingCountKey;
        await tx.put(storageKey(order.id), current);
        return true;
      });
      if (!saved) return fail("order_claim_lost", 409);
      return json({ transaction: serialized, message: "Pay Dandi Trip with Devnet DUSD. Network fees are sponsored." });
    } catch {
      await this.state.storage.transaction(async (tx) => {
        const current = await tx.get<Order>(storageKey(order.id));
        if (current?.payer === account.toBase58() && current.building) {
          delete current.payer;
          current.building = false;
          delete current.buildingAt;
          delete current.buildingCountKey;
          await tx.put(storageKey(order.id), current);
        }
        const count = await tx.get<number>(claim.countKey) ?? 1;
        await tx.put(claim.countKey, Math.max(0, count - 1));
      });
      return fail("payment_transaction_failed", 502);
    }
  }

  // Creates the points mint once. With no Worker RPC the browser submits the fully signed transaction itself.
  private async setupPoints(request: Request, settings: Settings) {
    const body = await readJson(request);
    if (!body) return fail("invalid_json", 400);
    const sponsor = settings.signer.publicKey;
    const pointsMint = await pointsMintAddress(sponsor);
    const connection = await rpc(this.env).catch(() => undefined);
    if (connection) {
      const existing = await connection.getAccountInfo(pointsMint).catch(() => undefined);
      if (existing === undefined) return fail("devnet_unavailable", 503);
      if (existing) return json({ ready: true, pointsMint: pointsMint.toBase58() });
    }
    const recent = connection ? await connection.getLatestBlockhash("confirmed").catch(() => undefined) : await this.relayedBlockhash(body);
    if (!recent) return fail("devnet_unavailable", 503);
    const countKey = `points-setup:${new Date().toISOString().slice(0, 10)}`;
    const allowed = await this.state.storage.transaction(async (tx) => {
      const count = await tx.get<number>(countKey) ?? 0;
      if (count >= POINTS_SETUP_DAILY_LIMIT) return false;
      await tx.put(countKey, count + 1);
      return true;
    });
    if (!allowed) return fail("points_setup_daily_limit", 429);
    const transaction = new Transaction({ feePayer: sponsor, blockhash: recent.blockhash, lastValidBlockHeight: recent.lastValidBlockHeight });
    transaction.add(...pointsSetupInstructions(sponsor, pointsMint));
    transaction.sign(settings.signer);
    const raw = transaction.serialize();
    const signature = bs58.encode(transaction.signature!);
    if (connection) {
      await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 2 }).catch(() => undefined);
      return json({ signature, pointsMint: pointsMint.toBase58() });
    }
    return json({ signature, pointsMint: pointsMint.toBase58(), transaction: Buffer.from(raw).toString("base64") });
  }

  // Burns the guest's points with a request-code memo. Dandi only pays the network fee; the guest signs the burn.
  private async redeemPoints(request: Request, settings: Settings) {
    const body = await readJson(request);
    if (!body) return fail("invalid_json", 400);
    const account = parsePublicKey(body.account);
    if (!account || account.equals(settings.signer.publicKey) || account.equals(settings.recipient)) return fail("invalid_account", 400);
    if (!isVoucherAmount(body.amount)) return fail("invalid_voucher_amount", 400);
    const amount = body.amount;
    const sponsor = settings.signer.publicKey;
    const pointsMint = await pointsMintAddress(sponsor);
    const connection = await rpc(this.env).catch(() => undefined);
    if (connection) {
      const balance = await connection.getTokenAccountBalance(pointsAccount(pointsMint, account)).catch(() => undefined);
      if (!balance || BigInt(balance.value.amount) < BigInt(amount)) return fail("insufficient_points", 422);
    }
    const recent = connection ? await connection.getLatestBlockhash("confirmed").catch(() => undefined) : await this.relayedBlockhash(body);
    if (!recent) return fail("devnet_unavailable", 503);
    const countKey = `vouchers:${new Date().toISOString().slice(0, 10)}`;
    const allowed = await this.state.storage.transaction(async (tx) => {
      const count = await tx.get<number>(countKey) ?? 0;
      if (count >= VOUCHER_DAILY_LIMIT) return false;
      await tx.put(countKey, count + 1);
      return true;
    });
    if (!allowed) return fail("voucher_daily_limit", 429);
    const code = newVoucherCode();
    const transaction = new Transaction({ feePayer: sponsor, blockhash: recent.blockhash, lastValidBlockHeight: recent.lastValidBlockHeight });
    transaction.add(...voucherInstructions(account, pointsMint, amount, code));
    transaction.partialSign(settings.signer);
    const serialized = Buffer.from(transaction.serialize({ requireAllSignatures: false, verifySignatures: true })).toString("base64");
    await this.state.storage.put(`voucher:${code}`, {
      code, account: account.toBase58(), amount, signature: bs58.encode(transaction.signature!), createdAt: new Date().toISOString(),
    });
    return json({ code, amount, pointsMint: pointsMint.toBase58(), transaction: serialized });
  }
}
