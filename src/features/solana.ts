export const DEVNET_RPC = "https://api.devnet.solana.com";
export const DEVNET_CHAIN = "solana:devnet";

export function explorerTxUrl(signature: string) {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`;
}

export function explorerAddressUrl(address: string) {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}?cluster=devnet`;
}

async function devnetCall(method: string, params: unknown[], timeout = 8_000) {
  const response = await fetch(DEVNET_RPC, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(timeout),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return await response.json().catch(() => undefined) as { result?: unknown; error?: { message?: string } } | undefined;
}

// Cloudflare Workers can't reach the free public Devnet RPC, so the browser lends the Worker a recent blockhash.
export async function recentDevnetBlockhash(): Promise<{ blockhash?: string; lastValidBlockHeight?: number }> {
  try {
    const value = (await devnetCall("getLatestBlockhash", [{ commitment: "confirmed" }]))?.result as
      { value?: { blockhash?: unknown; lastValidBlockHeight?: unknown } } | undefined;
    const { blockhash, lastValidBlockHeight } = value?.value ?? {};
    if (typeof blockhash === "string" && typeof lastValidBlockHeight === "number") return { blockhash, lastValidBlockHeight };
  } catch {
    // The Worker falls back to its own RPC or its cached relay.
  }
  return {};
}

export async function sendSignedDevnetTransaction(base64: string) {
  const reply = await devnetCall("sendTransaction", [base64, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 }], 15_000);
  if (typeof reply?.result === "string") return reply.result;
  const message = reply?.error?.message ?? "";
  if (/already been processed/i.test(message)) return;
  throw new Error(message || "Devnet transaction submission failed");
}

// Resolves to undefined when Devnet can't be reached, so callers can tell "missing" from "unknown".
export async function devnetAccountExists(address: string): Promise<boolean | undefined> {
  try {
    const reply = await devnetCall("getAccountInfo", [address, { encoding: "base64", commitment: "confirmed" }]);
    if (!reply || reply.error) return undefined;
    return (reply.result as { value?: unknown } | undefined)?.value != null;
  } catch {
    return undefined;
  }
}

export async function waitForDevnetAccount(address: string, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await devnetAccountExists(address)) return true;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
  return false;
}

// A token account that was never created holds zero.
export async function devnetTokenBalance(account: string): Promise<number | undefined> {
  try {
    const reply = await devnetCall("getTokenAccountBalance", [account, { commitment: "confirmed" }]);
    if (!reply) return undefined;
    if (reply.error) return /could not find account|invalid param/i.test(reply.error.message ?? "") ? 0 : undefined;
    const amount = (reply.result as { value?: { amount?: unknown } } | undefined)?.value?.amount;
    return typeof amount === "string" && /^\d+$/.test(amount) ? Number(amount) : undefined;
  } catch {
    return undefined;
  }
}
