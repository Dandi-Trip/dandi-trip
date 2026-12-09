import { Keypair, PublicKey } from "@solana/web3.js";
import { DevnetState } from "../../worker/index";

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

export function createWorker(extra: { DANDI_DEVNET_RPC_URL?: string } = {}) {
  const signer = Keypair.generate();
  const recipient = Keypair.generate();
  const mint = Keypair.generate().publicKey;
  const storage = new MemoryStorage();
  const worker = new DevnetState({ storage }, {
    ASSETS: { fetch: async () => new Response("static") },
    DEVNET_STATE: {} as never,
    DANDI_DEVNET_MINT: mint.toBase58(),
    DANDI_DEVNET_RECIPIENT: recipient.publicKey.toBase58(),
    DANDI_DEVNET_SIGNER_KEY: JSON.stringify(Array.from(signer.secretKey)),
    ...extra,
  });
  return { worker, storage, signer, recipient, mint };
}

export function offCurveReference() {
  let candidate = new PublicKey(new Uint8Array(32));
  while (PublicKey.isOnCurve(candidate.toBytes())) {
    candidate = new PublicKey(crypto.getRandomValues(new Uint8Array(32)));
  }
  return candidate.toBase58();
}
