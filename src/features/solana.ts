export const DEVNET_RPC = "https://api.devnet.solana.com";
export const DEVNET_CHAIN = "solana:devnet";
export const USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

// Public address of the isolated Dandi Trip Devnet receiving wallet.
export const DEMO_RECIPIENT = "6SoeHp1Z5AWXTN7VcHhMeAAB9qvPyj81zCCJxJDEuNJR";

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
