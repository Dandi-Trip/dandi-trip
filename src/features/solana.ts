export const DEVNET_RPC = "https://api.devnet.solana.com";
export const DEVNET_CHAIN = "solana:devnet";

export function explorerTxUrl(signature: string) {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`;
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

// Whether a transaction reached Devnet: "missing" means it never landed and can safely be replaced.
export async function devnetSignatureStatus(signature: string): Promise<"landed" | "missing" | "unknown"> {
  try {
    const reply = await devnetCall("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
    const value = (reply?.result as { value?: unknown[] } | undefined)?.value;
    if (!Array.isArray(value)) return "unknown";
    return value[0] === null ? "missing" : "landed";
  } catch {
    return "unknown";
  }
}

// The first successful transaction that carries a Solana Pay reference key, if any.
export async function findReferenceSignature(reference: string): Promise<string | undefined> {
  try {
    const reply = await devnetCall("getSignaturesForAddress", [reference, { limit: 1, commitment: "confirmed" }]);
    const found = (reply?.result as { signature?: unknown; err?: unknown }[] | undefined)?.[0];
    return found && found.err === null && typeof found.signature === "string" ? found.signature : undefined;
  } catch {
    return undefined;
  }
}

export async function sendSignedDevnetTransaction(base64: string) {
  const reply = await devnetCall("sendTransaction", [base64, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 }], 15_000);
  if (typeof reply?.result === "string") return reply.result;
  const message = reply?.error?.message ?? "";
  if (/already been processed/i.test(message)) return;
  throw new Error(message || "Devnet transaction submission failed");
}
