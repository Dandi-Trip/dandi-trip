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
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import bs58 from "bs58";
import { DUSD_DECIMALS as DECIMALS, toUnits } from "../src/features/dusd";
import type { DurableStorage, Env } from "./bindings";

const DEVNET_RPC = "https://solana-devnet.api.onfinality.io/public";
const BASE58_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function parsePublicKey(value: unknown, requireOnCurve = true): PublicKey | undefined {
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

function parseConcierge(env: Env, reserved: PublicKey[]) {
  const concierge = parsePublicKey(env.DANDI_DEVNET_CONCIERGE);
  return concierge && !reserved.some((key) => key.equals(concierge)) ? concierge : undefined;
}

export function configured(env: Env) {
  const mint = parseMint(env);
  const recipient = parseRecipient(env);
  const signer = parseSigner(env);
  if (!mint || !recipient || !signer) return undefined;
  if (mint.equals(recipient) || mint.equals(signer.publicKey) || recipient.equals(signer.publicKey)) return undefined;
  const concierge = parseConcierge(env, [mint, recipient, signer.publicKey]);
  return { mint, recipient, signer, concierge };
}

export type DevnetSettings = NonNullable<ReturnType<typeof configured>>;

export function payerAta(mint: PublicKey, owner: PublicKey) {
  return getAssociatedTokenAddressSync(mint, owner, false, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
}

type Blockhash = { blockhash: string; lastValidBlockHeight: number };
const RELAY_KEY = "relay-blockhash";
const RELAY_FRESH_MS = 45_000;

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

// A Helius API key works on every cluster. When the secret holds another Helius URL (e.g. Mainnet),
// also try the same key on the Devnet host. The genesis check below still rejects any non-Devnet cluster.
function heliusDevnetFallback(raw?: string) {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    const key = url.searchParams.get("api-key");
    if (!key || url.hostname === "devnet.helius-rpc.com") return undefined;
    if (!/(^|\.)helius-rpc\.com$|(^|\.)helius\.xyz$/.test(url.hostname)) return undefined;
    const devnet = new URL("https://devnet.helius-rpc.com/");
    devnet.searchParams.set("api-key", key);
    return devnet.toString();
  } catch {
    return undefined;
  }
}

export async function connectDevnet(env: Env) {
  // Log only the configured provider, never the URL or its API key.
  let configuredProvider = "not_configured";
  if (env.DANDI_DEVNET_RPC_URL) {
    try {
      const configuredUrl = new URL(env.DANDI_DEVNET_RPC_URL);
      configuredProvider = configuredUrl.hostname === "devnet.helius-rpc.com"
        ? (configuredUrl.searchParams.has("api-key") ? "helius_devnet_key_present" : "helius_devnet_key_missing")
        : (heliusDevnetFallback(env.DANDI_DEVNET_RPC_URL) ? "helius_other_cluster_key_present" : "other_provider");
    } catch {
      configuredProvider = "invalid_url";
    }
  }
  console.warn("Devnet RPC configuration", { provider: configuredProvider });
  // Reject malformed overrides; fallbacks are only for valid but unreachable endpoints.
  if (env.DANDI_DEVNET_RPC_URL) new URL(env.DANDI_DEVNET_RPC_URL);
  // Validate every fallback against the Devnet genesis hash before using it.
  const endpoints = env.DANDI_DEVNET_DEBUG === "true" && env.DANDI_DEVNET_RPC_URL
    ? [env.DANDI_DEVNET_RPC_URL]
    : [...new Set([heliusDevnetFallback(env.DANDI_DEVNET_RPC_URL), env.DANDI_DEVNET_RPC_URL, DEVNET_RPC, "https://api.devnet.solana.com"].filter((endpoint): endpoint is string => Boolean(endpoint)))];
  const connections = endpoints.map(async (endpoint) => {
    const url = new URL(endpoint);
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
    let genesis: string;
    try {
      genesis = await connection.getGenesisHash();
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/https?:\/\/[^\s]+/g, "[rpc endpoint]").slice(0, 300) : "unknown error";
      console.error("Devnet RPC request failed", { host: url.hostname, message });
      throw error;
    }
    if (genesis !== "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") throw new Error("unexpected_cluster");
    console.warn("Devnet RPC verified", { provider: url.hostname === "devnet.helius-rpc.com" ? "helius_devnet" : "other_provider" });
    return connection;
  });
  try {
    return await Promise.any(connections);
  } catch {
    throw new Error("devnet_unavailable");
  }
}

function transferInstructions(settings: DevnetSettings, owner: PublicKey, recipient: PublicKey, amount: number, reference?: PublicKey) {
  const { signer, mint } = settings;
  const destination = payerAta(mint, recipient);
  const createAccount = createAssociatedTokenAccountIdempotentInstruction(
    signer.publicKey, destination, recipient, mint, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  const transfer = createTransferCheckedInstruction(
    payerAta(mint, owner), mint, destination, owner, toUnits(amount), DECIMALS, [], TOKEN_2022_PROGRAM_ID,
  );
  if (reference) transfer.keys.push({ pubkey: reference, isSigner: false, isWritable: false });
  return [createAccount, transfer];
}

function tokenTransfer(settings: DevnetSettings, recent: Blockhash, owner: PublicKey, recipient: PublicKey, amount: number, reference?: PublicKey) {
  return new Transaction({ feePayer: settings.signer.publicKey, ...recent }).add(...transferInstructions(settings, owner, recipient, amount, reference));
}

const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const FAUCET_SOL_LAMPORTS = 2_000_000;

export function buildFaucetTransfer(settings: DevnetSettings, recent: Blockhash, recipient: PublicKey, amount: number, claimId: string,
  walletApproval = false) {
  const transaction = tokenTransfer(settings, recent, settings.signer.publicKey, recipient, amount);
  transaction.add(
    SystemProgram.transfer({ fromPubkey: settings.signer.publicKey, toPubkey: recipient, lamports: FAUCET_SOL_LAMPORTS }),
    new TransactionInstruction({
      keys: walletApproval ? [{ pubkey: recipient, isSigner: true, isWritable: false }] : [],
      programId: MEMO_PROGRAM_ID,
      data: Buffer.from(`dandi-faucet:${claimId}`),
    }),
  );
  transaction.partialSign(settings.signer);
  return {
    raw: transaction.serialize({ requireAllSignatures: !walletApproval }),
    signature: bs58.encode(transaction.signatures.find(({ publicKey }) => publicKey.equals(settings.signer.publicKey))!.signature!),
  };
}

type PaymentQuote = { reference: string; amount: number; addOns?: { amount: number } };

// One transaction, two destinations: the stay amount goes to the stay recipient and the
// add-on amount goes to the concierge wallet. Both transfers carry the order reference.
export function buildSponsoredTransfer(settings: DevnetSettings, recent: Blockhash, buyer: PublicKey, quote: PaymentQuote) {
  const reference = new PublicKey(quote.reference);
  const transaction = tokenTransfer(settings, recent, buyer, settings.recipient, quote.amount, reference);
  if (quote.addOns) {
    if (!settings.concierge) throw new Error("concierge_not_configured");
    transaction.add(...transferInstructions(settings, buyer, settings.concierge, quote.addOns.amount, reference));
  }
  transaction.partialSign(settings.signer);
  const raw = transaction.serialize({ requireAllSignatures: false, verifySignatures: true });
  const signature = bs58.encode(transaction.signatures.find(({ publicKey }) => publicKey.equals(settings.signer.publicKey))!.signature!);
  return { serialized: Buffer.from(raw).toString("base64"), signature };
}

export async function hasSuccessfulPayment(connection: Connection, order: PaymentQuote, mint: PublicKey, recipient: PublicKey) {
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

// The browser provides a recent blockhash when the Worker cannot reach Devnet RPC.
export async function rememberRelayedBlockhash(storage: DurableStorage, body: Record<string, unknown> | undefined) {
  const supplied = parseBlockhash(body);
  if (supplied) await storage.put(RELAY_KEY, { ...supplied, at: Date.now() });
  return supplied;
}

export async function relayedBlockhash(storage: DurableStorage, body: Record<string, unknown>) {
  const supplied = await rememberRelayedBlockhash(storage, body);
  if (supplied) return supplied;
  const cached = await storage.get<Blockhash & { at: number }>(RELAY_KEY);
  if (cached && Date.now() - cached.at < RELAY_FRESH_MS) {
    return { blockhash: cached.blockhash, lastValidBlockHeight: cached.lastValidBlockHeight };
  }
}
