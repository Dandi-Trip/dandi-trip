import type { DurableObjectState, Env } from "./bindings";
import { configured, rememberRelayedBlockhash } from "./devnet";
import { escrowProgram } from "./escrow";
import { claimFaucet, faucetPayMetadata, FAUCET_AMOUNT } from "./faucet";
import { CORS_HEADERS, fail, json, readJson } from "./http";
import { createOrder, handleEscrowAction, handlePaymentRequest } from "./orders";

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
      if (!settings) return json({ mint: null, recipient: null, feePayer: null, faucetAmount: FAUCET_AMOUNT });
      const program = escrowProgram(this.env);
      return json({
        mint: settings.mint.toBase58(), recipient: settings.recipient.toBase58(), feePayer: settings.signer.publicKey.toBase58(),
        faucetAmount: FAUCET_AMOUNT, ...(program ? { escrowProgram: program.toBase58() } : {}),
        ...(settings.concierge ? { concierge: settings.concierge.toBase58() } : {}),
      });
    }
    if (!settings) return fail("devnet_service_not_configured", 503);
    if (pathname === "/api/devnet/blockhash" && request.method === "POST") {
      return await rememberRelayedBlockhash(this.state.storage, await readJson(request)) ? json({ ok: true }) : fail("invalid_blockhash", 400);
    }

    if (pathname === "/api/devnet/faucet/pay") {
      if (request.method === "GET") return faucetPayMetadata(request);
      if (request.method === "POST") return claimFaucet(request, settings, this.state.storage, this.env, true);
    }
    if (pathname === "/api/devnet/faucet" && request.method === "POST") {
      return claimFaucet(request, settings, this.state.storage, this.env);
    }
    if (pathname === "/api/devnet/orders" && request.method === "POST") return createOrder(request, settings, this.state.storage, escrowProgram(this.env));

    const host = pathname.match(/^\/api\/devnet\/escrow\/([a-f\d-]{36})$/i);
    if (host) return handleEscrowAction(request, host[1], settings, this.state.storage, this.env);

    const match = pathname.match(/^\/api\/devnet\/pay\/([a-f\d-]{36})$/i);
    if (!match) return fail("not_found", 404);
    return handlePaymentRequest(request, match[1], settings, this.state.storage, this.env);
  }
}
