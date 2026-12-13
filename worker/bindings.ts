export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DEVNET_STATE: DurableObjectNamespace;
  DANDI_DEVNET_MINT?: string;
  DANDI_ESCROW_PROGRAM_ID?: string;
  DANDI_DEVNET_RECIPIENT?: string;
  // Public wallet that collects add-on (concierge) payments, separate from the stay payment.
  DANDI_DEVNET_CONCIERGE?: string;
  DANDI_DEVNET_SIGNER_KEY?: string;
  DANDI_DEVNET_DEBUG?: string;
  DANDI_DEVNET_RPC_URL?: string;
}

interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

export interface DurableObjectState {
  storage: DurableStorage & { transaction<T>(callback: (transaction: DurableStorage) => Promise<T>): Promise<T> };
}

export interface DurableStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
}
