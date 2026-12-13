import { Keypair, PublicKey } from "@solana/web3.js";
import type { Env } from "../../worker/bindings";
import workerEntry, { DevnetState } from "../../worker/index";

export class MemoryStorage {
  private readonly values = new Map<string, unknown>();

  async get<T>(key: string) {
    return this.values.get(key) as T | undefined;
  }

  async put<T>(key: string, value: T) {
    this.values.set(key, value);
  }

  async delete(key: string) {
    return this.values.delete(key);
  }

  async transaction<T>(callback: (storage: this) => Promise<T>) {
    return callback(this);
  }
}

export function createWorker(extra: Pick<Env, "DANDI_DEVNET_RPC_URL" | "DANDI_ESCROW_PROGRAM_ID" | "DANDI_DEVNET_CONCIERGE"> = {}) {
  const signer = Keypair.generate();
  const recipient = Keypair.generate();
  const mint = Keypair.generate().publicKey;
  const storage = new MemoryStorage();
  const env: Env = {
    ASSETS: { fetch: async () => new Response("static") },
    DEVNET_STATE: { idFromName: (name) => name, get: () => state },
    DANDI_DEVNET_MINT: mint.toBase58(),
    DANDI_DEVNET_RECIPIENT: recipient.publicKey.toBase58(),
    DANDI_DEVNET_SIGNER_KEY: JSON.stringify(Array.from(signer.secretKey)),
    ...extra,
  };
  const state = new DevnetState({ storage }, env);
  const worker = { fetch: (request: Request) => workerEntry.fetch(request, env) };
  return { worker, storage, signer, recipient, mint };
}

export function offCurveReference() {
  let candidate = new PublicKey(new Uint8Array(32));
  while (PublicKey.isOnCurve(candidate.toBytes())) {
    candidate = new PublicKey(crypto.getRandomValues(new Uint8Array(32)));
  }
  return candidate.toBase58();
}
