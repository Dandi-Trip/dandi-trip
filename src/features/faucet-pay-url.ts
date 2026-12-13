// Solana Pay requires the entire HTTPS link to be encoded when it contains a query string.
export function faucetPayUrl(origin: string, claimId: string) {
  const endpoint = new URL("/api/devnet/faucet/pay", origin);
  if (endpoint.protocol !== "https:") return "";
  endpoint.searchParams.set("claimId", claimId);
  return `solana:${encodeURIComponent(endpoint.href)}`;
}
