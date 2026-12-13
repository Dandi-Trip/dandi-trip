import { PublicKey } from "@solana/web3.js";
import { addOnKey, addOnKrw, parseAddOns, type AddOnId, type PickupDetails } from "../src/features/add-ons";
import { checkoutUnits, DUSD_UNITS, toUnits } from "../src/features/dusd";
import { listings } from "../src/features/listings";
import type { DurableObjectState, Env } from "./bindings";
import { buildSponsoredTransfer, connectDevnet, hasSuccessfulPayment, parsePublicKey, payerAta, relayedBlockhash, rememberRelayedBlockhash, type DevnetSettings } from "./devnet";
import { buildEscrowDeposit, createEscrowOrder, isCapabilityHash, signEscrowAction, type EscrowOrder } from "./escrow";
import { fail, json, readJson } from "./http";

const HOLD_MS = 20 * 60_000;
const SPONSOR_CLAIM_LEASE_MS = 30_000;
const SPONSORED_DAILY_LIMIT = 100;
const ORDER_DAILY_LIMIT = 1000;
const PAYMENT_MESSAGE = "Pay Dandi Trip with Devnet DUSD. Network fees are sponsored.";
const ICON = "https://danditrip.moaseoul.com/brand/dandi-trip-wordmark.webp";
const BLOCKHASH_LIFETIME = 150;

type Order = {
  id: string;
  listingId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  reference: string;
  amount: number;
  addOns?: { ids: AddOnId[]; pickup?: PickupDetails; amount: number; wallet: string };
  createdAt: string;
  expiresAt: string;
  escrow?: EscrowOrder;
  payer?: string;
  transaction?: string;
  transactionSignature?: string;
  lastValidBlockHeight?: number;
  building?: boolean;
  buildingAt?: number;
  buildingCountKey?: string;
};

function storageKey(id: string) {
  return `order:${id}`;
}

function dateNumber(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

// Prices the stay and any add-ons in KRW, then converts both to DUSD at the demo rate.
function orderQuote(body: Record<string, unknown>) {
  const { listingId, checkIn, checkOut, guests } = body;
  const listing = listings.find((item) => item.id === listingId);
  const arrival = dateNumber(checkIn);
  const departure = dateNumber(checkOut);
  if (!listing || !Number.isFinite(arrival) || !(departure > arrival) || departure - arrival > 30 * 86_400_000 ||
      typeof guests !== "number" || !Number.isInteger(guests) || guests < 1 || guests > listing.guests) return undefined;
  const addOns = parseAddOns(body.addOns, listing.guests);
  if (addOns === "invalid") return undefined;
  const nights = (departure - arrival) / 86_400_000;
  const units = checkoutUnits(listing.krw * nights, addOnKrw(addOns?.ids));
  if (!Number.isSafeInteger(units.total) || units.stay <= 0) return undefined;
  return { amount: units.stay / DUSD_UNITS, addOns: addOns ? { ...addOns, amount: units.addOns / DUSD_UNITS } : undefined };
}

export async function createOrder(request: Request, settings: DevnetSettings, storage: DurableObjectState["storage"], program?: PublicKey) {
  const body = await readJson(request);
  if (!body) return fail("invalid_json", 400);
  await rememberRelayedBlockhash(storage, body);
  const quote = orderQuote(body);
  const reference = parsePublicKey(body.reference, false);
  if (quote === undefined || !reference) return fail("invalid_order", 400);
  if ([settings.mint, settings.recipient, settings.signer.publicKey, settings.concierge].some((key) => key?.equals(reference))) {
    return fail("invalid_order", 400);
  }
  if (body.mode !== undefined && body.mode !== "direct" && body.mode !== "escrow") return fail("invalid_order", 400);
  // Add-ons are paid in the same transaction as a direct stay payment; escrow holds the stay amount only.
  if (quote.addOns && body.mode === "escrow") return fail("invalid_order", 400);
  if (quote.addOns && !settings.concierge) return fail("add_ons_unavailable", 503);
  let escrow: EscrowOrder | undefined;
  if (body.mode === "escrow") {
    if (!program) return fail("escrow_unavailable", 503);
    if (!isCapabilityHash(body.hostCapabilityHash)) return fail("invalid_order", 400);
    escrow = createEscrowOrder(program, settings.signer.publicKey, reference, body.hostCapabilityHash);
  }
  const now = Date.now();
  const order: Order = {
    id: crypto.randomUUID(),
    listingId: body.listingId as string,
    checkIn: body.checkIn as string,
    checkOut: body.checkOut as string,
    guests: body.guests as number,
    reference: reference.toBase58(),
    amount: quote.amount,
    ...(quote.addOns && settings.concierge ? { addOns: { ...quote.addOns, wallet: settings.concierge.toBase58() } } : {}),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + HOLD_MS).toISOString(),
    ...(escrow ? { escrow } : {}),
  };
  const reservation = await storage.transaction(async (tx) => {
    const referenceKey = `reference:${order.reference}`;
    const existingId = await tx.get<string>(referenceKey);
    if (existingId) {
      const existing = await tx.get<Order>(storageKey(existingId));
      if (existing && existing.listingId === order.listingId && existing.checkIn === order.checkIn &&
          existing.checkOut === order.checkOut && existing.guests === order.guests && addOnKey(existing.addOns) === addOnKey(order.addOns) &&
          existing.escrow?.hostCapabilityHash === escrow?.hostCapabilityHash) return { order: existing };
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
    createdAt: stored.createdAt, expiresAt: stored.expiresAt,
    ...(stored.addOns ? { addOns: { ids: stored.addOns.ids, amount: stored.addOns.amount, wallet: stored.addOns.wallet } } : {}),
    ...(stored.escrow ? { mode: "escrow", escrow: { program: stored.escrow.program, address: stored.escrow.address } } : {}),
  }, stored.id === order.id ? 201 : 200);
}

export async function handlePaymentRequest(request: Request, id: string, settings: DevnetSettings, storage: DurableObjectState["storage"], env: Env) {
  const order = await storage.get<Order>(storageKey(id));
  if (!order) return fail("order_not_found", 404);
  if (request.method === "GET") return json({ label: "Dandi Trip", icon: ICON });
  if (request.method === "POST") return createPayment(request, order, settings, storage, env);
  return fail("method_not_allowed", 405);
}

export async function handleEscrowAction(request: Request, id: string, settings: DevnetSettings, storage: DurableObjectState["storage"], env: Env) {
  if (request.method !== "POST") return fail("method_not_allowed", 405);
  const order = await storage.get<Order>(storageKey(id));
  if (!order?.escrow) return fail("order_not_found", 404);
  if (!order.payer) return fail("escrow_payment_required", 409);
  return signEscrowAction(request, { ...order, escrow: order.escrow, payer: order.payer }, settings, storage, env);
}

async function createPayment(request: Request, order: Order, settings: DevnetSettings, storage: DurableObjectState["storage"], env: Env) {
  const body = await readJson(request);
  if (!body) return fail("invalid_json", 400);
  const account = parsePublicKey(body.account);
  if (!account) return fail("invalid_account", 400);
  if ([settings.signer.publicKey, settings.recipient, settings.concierge].some((key) => key?.equals(account))) return fail("invalid_account", 400);
  if (Date.now() >= Date.parse(order.expiresAt)) return fail("order_expired", 409);

  const connection = await connectDevnet(env).catch(() => undefined);
  const relayed = connection ? undefined : await relayedBlockhash(storage, body);
  if (!connection && !relayed) return fail("devnet_unavailable", 503);
  if (connection) {
    const { escrow } = order;
    const paid = escrow
      ? await connection.getAccountInfo(new PublicKey(escrow.address), "confirmed")
        .then((info) => info?.owner.toBase58() === escrow.program).catch(() => undefined)
      : await hasSuccessfulPayment(connection, order, settings.mint, settings.recipient).catch(() => undefined);
    if (paid === undefined) return fail("devnet_unavailable", 503);
    if (paid) return fail("payment_already_received", 409);
  }
  const priorOrder = await storage.get<Order>(storageKey(order.id));
  if (priorOrder?.payer && priorOrder.payer !== account.toBase58()) return fail("order_already_claimed", 409);
  if (priorOrder?.transaction && priorOrder.lastValidBlockHeight !== undefined && priorOrder.transactionSignature && relayed) {
    if (priorOrder.lastValidBlockHeight > relayed.lastValidBlockHeight - BLOCKHASH_LIFETIME) {
      return json({ transaction: priorOrder.transaction, message: PAYMENT_MESSAGE });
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
      return json({ transaction: priorOrder.transaction, message: PAYMENT_MESSAGE });
    }
  }
  const source = payerAta(settings.mint, account);
  if (connection) {
    const sourceBalance = await connection.getTokenAccountBalance(source).catch(() => undefined);
    const due = toUnits(order.amount) + toUnits(order.addOns?.amount ?? 0);
    if (!sourceBalance || BigInt(sourceBalance.value.amount) < BigInt(due)) {
      return fail("insufficient_token_balance", 422);
    }
  }
  const observedSignature = priorOrder?.transactionSignature;

  const claim = await storage.transaction(async (tx) => {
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
  if ("transaction" in claim) return json({ transaction: claim.transaction, message: PAYMENT_MESSAGE });

  try {
    const recent = connection ? await connection.getLatestBlockhash("confirmed") : relayed!;
    const { lastValidBlockHeight } = recent;
    const { serialized, signature: transactionSignature } = order.escrow
      ? buildEscrowDeposit(settings, recent, account, { ...order, escrow: order.escrow })
      : buildSponsoredTransfer(settings, recent, account, order);
    const saved = await storage.transaction(async (tx) => {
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
    return json({ transaction: serialized, message: PAYMENT_MESSAGE });
  } catch {
    await storage.transaction(async (tx) => {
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
