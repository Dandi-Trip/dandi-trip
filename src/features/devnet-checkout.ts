import { PublicKey } from "@solana/web3.js";
import { CheckoutError, ReservationError } from "./checkout-errors";
import type { StaySelection } from "./checkout-service";
import { pointsForNights, pointsMintAddress } from "./points";
import { devnetAccountExists, recentDevnetBlockhash, sendSignedDevnetTransaction, waitForDevnetAccount } from "./solana";

export type SponsoredOrder = {
  id: string;
  mint: string;
  recipient: string;
  feePayer: string;
  amount: number;
  points: number;
  pointsMint?: string;
  payUrl: string;
  createdAt: string;
  expiresAt: string;
};

export type PointsConfig = { feePayer: string; pointsMint: string };

export const DUSD_MAX_NIGHTS = 30;
const endpoint = "/api/devnet";
const publicKey = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const orderId = /^[a-z\d_-]{1,128}$/i;
const errors = new Map<string, [string, string]>([
  ["invalid_account", ["이 지갑 계정으로는 결제할 수 없어요. 사이트 운영 지갑이 아닌 다른 Devnet 계정을 선택해 주세요.", "This wallet account can't pay. Choose a Devnet account other than the site's operator wallet."]],
  ["order_not_found", ["결제 주문을 찾을 수 없어요.", "This payment order could not be found."]],
  ["order_expired", ["이 예약의 결제 시간이 끝났어요.", "The payment window for this booking has ended."]],
  ["order_already_claimed", ["이 결제 QR을 처음 열었던 지갑으로 계속해 주세요.", "Continue with the wallet that first requested this payment."]],
  ["payment_request_in_progress", ["결제 거래를 만드는 중이에요. 잠시 후 다시 시도해 주세요.", "Your payment is being prepared. Try again in a moment."]],
  ["payment_already_received", ["전송된 결제를 확인하는 중이에요.", "We're checking the payment you already submitted."]],
  ["sponsor_daily_limit", ["오늘의 수수료 대납 한도에 도달했어요.", "Today's sponsored-payment limit was reached."]],
  ["order_daily_limit", ["오늘의 데모 예약 한도에 도달했어요.", "Today's demo booking limit was reached."]],
  ["insufficient_token_balance", ["DUSD 잔액이 부족해요. 상단의 DUSD 받기에서 토큰을 받은 뒤 다시 시도해 주세요.", "Your DUSD balance is too low. Use Get DUSD in the header, then try again."]],
  ["insufficient_points", ["포인트가 부족해요.", "You don't have enough points."]],
  ["invalid_voucher_amount", ["포인트는 1,000P 단위로 한 번에 최대 50,000P까지 쓸 수 있어요.", "Use points in steps of 1,000P, up to 50,000P at a time."]],
  ["voucher_daily_limit", ["오늘의 포인트 사용 한도에 도달했어요.", "Today's points use limit was reached."]],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPublicKey(value: unknown): value is string {
  if (typeof value !== "string" || !publicKey.test(value)) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function localPayUrl(value: string, id: string) {
  if (!value.startsWith("solana:")) return;
  try {
    const link = new URL(value.slice("solana:".length));
    if (!["https:", "http:"].includes(link.protocol) || link.username || link.password ||
      link.pathname !== `${endpoint}/pay/${id}` || link.search || link.hash) return;
    // Wrangler can replace the request origin with its configured custom domain.
    return `solana:${new URL(link.pathname, window.location.origin)}`;
  } catch {
    return;
  }
}

function validInstant(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

export function parseSponsoredOrder(value: unknown): SponsoredOrder | undefined {
  if (!isRecord(value)) return;
  const { id, mint, recipient, feePayer, amount, payUrl, createdAt, expiresAt, pointsMint } = value;
  // Orders saved before points existed carry no points field.
  const points = value.points ?? 0;
  if (typeof points !== "number" || !Number.isSafeInteger(points) || points < 0 || points > pointsForNights(DUSD_MAX_NIGHTS)) return;
  if (points > 0 && (!isPublicKey(pointsMint) || [mint, recipient, feePayer].includes(pointsMint))) return;
  if (typeof id !== "string" || !orderId.test(id) || !isPublicKey(mint) ||
    !isPublicKey(recipient) || !isPublicKey(feePayer) || mint === recipient || mint === feePayer ||
    typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 ||
    !validInstant(createdAt) || !validInstant(expiresAt) || expiresAt <= createdAt || typeof payUrl !== "string") return;
  const sameOriginPayUrl = localPayUrl(payUrl, id);
  if (!sameOriginPayUrl) return;
  return { id, mint, recipient, feePayer, amount, points, ...(points > 0 ? { pointsMint: pointsMint as string } : {}),
    payUrl: sameOriginPayUrl, createdAt, expiresAt };
}

export function newOrderReference() {
  const bytes = new Uint8Array(32);
  do crypto.getRandomValues(bytes); while (!PublicKey.isOnCurve(bytes));
  return new PublicKey(bytes).toBase58();
}

function unavailablePaymentService() {
  return new ReservationError("Devnet 결제 서비스에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.", "The Devnet payment service is unavailable. Try again in a moment.", 503);
}

async function request(path: string, body?: object) {
  let response: Response;
  try {
    response = await fetch(`${endpoint}${path}`, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw unavailablePaymentService();
  }
  const value: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const error = isRecord(value) && typeof value.error === "string" ? errors.get(value.error) : undefined;
    const retryAfter = Number(response.headers.get("Retry-After"));
    throw new ReservationError(
      error?.[0] ?? "Devnet 결제 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.",
      error?.[1] ?? "We couldn't process the Devnet payment request. Try again in a moment.",
      response.status,
      retryAfter > 0 && Number.isFinite(retryAfter) ? retryAfter * 1_000 : undefined,
    );
  }
  return value;
}

let pointsReady: Promise<boolean> | undefined;

async function preparePoints({ feePayer, pointsMint }: PointsConfig) {
  try {
    if ((await pointsMintAddress(new PublicKey(feePayer))).toBase58() !== pointsMint) return false;
    const exists = await devnetAccountExists(pointsMint);
    if (exists !== false) return exists === true;
    const setup = await request("/points/setup", await recentDevnetBlockhash());
    if (isRecord(setup) && setup.ready === true) return true;
    if (isRecord(setup) && typeof setup.transaction === "string") {
      await sendSignedDevnetTransaction(setup.transaction).catch(() => undefined);
    }
    return await waitForDevnetAccount(pointsMint);
  } catch {
    return false;
  }
}

// The points mint is created once, by whichever checkout first finds it missing. A failure only skips points.
function ensurePoints(config: PointsConfig) {
  pointsReady ??= preparePoints(config).then((ready) => {
    if (!ready) pointsReady = undefined;
    return ready;
  });
  return pointsReady;
}

export async function getPointsConfig(): Promise<PointsConfig> {
  const config = await request("/config");
  if (!isRecord(config) || !isPublicKey(config.feePayer) || !isPublicKey(config.pointsMint)) throw unavailablePaymentService();
  return { feePayer: config.feePayer, pointsMint: config.pointsMint };
}

export async function requestVoucher(account: string, amount: number) {
  const value = await request("/points/redeem", { account, amount, ...(await recentDevnetBlockhash()) });
  if (!isRecord(value) || typeof value.code !== "string" || value.amount !== amount || typeof value.transaction !== "string" ||
    value.transaction.length > 1_644 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.transaction)) {
    throw new CheckoutError("포인트 사용 거래를 읽지 못했어요.", "We couldn't read the points transaction.");
  }
  return { code: value.code, transaction: value.transaction };
}

function stayNights({ checkIn, checkOut }: StaySelection) {
  return (Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000;
}

export async function createSponsoredOrder(selection: StaySelection, reference: string, amount: number) {
  const config = await request("/config");
  if (!isRecord(config) || !isPublicKey(config.mint) ||
    !isPublicKey(config.recipient) || !isPublicKey(config.feePayer)) throw unavailablePaymentService();
  const pointsMint = isPublicKey(config.pointsMint) ? config.pointsMint : undefined;
  const points = pointsMint ? await ensurePoints({ feePayer: config.feePayer, pointsMint }) : false;

  const order = parseSponsoredOrder(await request("/orders", { ...selection, reference, points, ...(await recentDevnetBlockhash()) }));
  const pointsMatch = order?.points === 0 || (order?.points === pointsForNights(stayNights(selection)) && order.pointsMint === pointsMint);
  if (!order || !pointsMatch || order.mint !== config.mint || order.recipient !== config.recipient ||
    order.feePayer !== config.feePayer || order.amount !== amount || Date.parse(order.expiresAt) <= Date.now()) {
    throw new CheckoutError("Devnet 결제 주문의 정보를 확인할 수 없어요.", "We couldn't verify the Devnet payment order.");
  }
  return order;
}

export async function getSponsoredTransaction(order: SponsoredOrder, account: string) {
  const value = await request(`/pay/${order.id}`, { account, ...(await recentDevnetBlockhash()) });
  if (!isRecord(value) || typeof value.transaction !== "string" || value.transaction.length > 1_644 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value.transaction)) {
    throw new CheckoutError("수수료 대납 거래를 읽지 못했어요.", "We couldn't read the sponsored transaction.");
  }
  return value.transaction;
}
