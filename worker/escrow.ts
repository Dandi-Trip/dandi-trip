import { createAssociatedTokenAccountIdempotentInstruction, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { deriveEscrowAddress, escrowActionInstruction, escrowDepositInstruction } from "../src/lib/escrow-instructions";
import { toUnits } from "../src/features/dusd";
import type { DurableObjectState, Env } from "./bindings";
import { connectDevnet, parsePublicKey, payerAta, relayedBlockhash, type DevnetSettings } from "./devnet";
import { fail, json, readJson } from "./http";

type Blockhash = { blockhash: string; lastValidBlockHeight: number };

export type EscrowOrder = {
  program: string;
  address: string;
  hostCapabilityHash: string;
};

export function escrowProgram(env: Env) {
  return parsePublicKey(env.DANDI_ESCROW_PROGRAM_ID, false);
}

export function createEscrowOrder(program: PublicKey, sponsor: PublicKey, reference: PublicKey, hostCapabilityHash: string): EscrowOrder {
  return {
    program: program.toBase58(),
    address: deriveEscrowAddress(program, sponsor, reference).toBase58(),
    hostCapabilityHash,
  };
}

export function buildEscrowDeposit(settings: DevnetSettings, recent: Blockhash, buyer: PublicKey, order: { escrow: EscrowOrder; reference: string; amount: number }) {
  const { signer, recipient: merchant, mint } = settings;
  const transaction = new Transaction({ ...recent, feePayer: signer.publicKey }).add(escrowDepositInstruction({
    program: new PublicKey(order.escrow.program),
    sponsor: signer.publicKey,
    buyer,
    merchant,
    mint,
    reference: new PublicKey(order.reference),
    units: BigInt(toUnits(order.amount)),
  }));
  transaction.partialSign(signer);
  return {
    serialized: transaction.serialize({ requireAllSignatures: false, verifySignatures: true }).toString("base64"),
    signature: bs58.encode(transaction.signature!),
  };
}

export function isCapabilityHash(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

async function matchesCapability(secret: unknown, expected: string) {
  if (!isCapabilityHash(secret)) return false;
  const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(Buffer.from(secret, "hex")));
  const encoded = Buffer.from(digest).toString("hex");
  let mismatch = 0;
  for (let i = 0; i < encoded.length; i++) mismatch |= encoded.charCodeAt(i) ^ expected.charCodeAt(i);
  return mismatch === 0;
}

type HostOrder = { id: string; escrow: EscrowOrder; reference: string; payer: string };
type SignedHostAction = { signature: string; transaction: string; lastValidBlockHeight: number };
type ActionAuthorization = { blockhash: string; count: number; response: SignedHostAction };

export async function signEscrowAction(request: Request, order: HostOrder, settings: DevnetSettings, storage: DurableObjectState["storage"], env: Env) {
  const body = await readJson(request);
  if (!body) return fail("invalid_json", 400);
  if (!(await matchesCapability(body.hostCapability, order.escrow.hostCapabilityHash))) return fail("escrow_access_denied", 403);
  const { action } = body;
  if (action !== "checkin" && action !== "cancel" && action !== "settle") return fail("invalid_escrow_action", 400);

  const { signer, recipient: merchant, mint } = settings;
  const program = new PublicKey(order.escrow.program);
  const reference = new PublicKey(order.reference);
  const buyer = new PublicKey(order.payer);
  if (deriveEscrowAddress(program, signer.publicKey, reference).toBase58() !== order.escrow.address) return fail("escrow_unavailable", 503);
  const connection = await connectDevnet(env).catch(() => undefined);
  const recent = await connection?.getLatestBlockhash("confirmed").catch(() => undefined) ?? await relayedBlockhash(storage, body);
  if (!recent) return fail("devnet_unavailable", 503);

  const date = new Date().toISOString().slice(0, 10);
  const cacheKey = `escrow-action:${order.id}:${action}:${date}`;
  const authorization = await storage.transaction(async (tx) => {
    const prior = await tx.get<ActionAuthorization>(cacheKey);
    if (prior?.blockhash === recent.blockhash) return prior.response;
    if ((prior?.count ?? 0) >= 8) return;
    const transaction = new Transaction({ ...recent, feePayer: signer.publicKey });
    if (action !== "checkin") {
      const owner = action === "cancel" ? buyer : merchant;
      transaction.add(createAssociatedTokenAccountIdempotentInstruction(
        signer.publicKey, payerAta(mint, owner), owner, mint, TOKEN_2022_PROGRAM_ID,
      ));
    }
    transaction.add(escrowActionInstruction({ program, sponsor: signer.publicKey, buyer, merchant, mint, reference }, action));
    transaction.sign(signer);
    const response = {
      signature: bs58.encode(transaction.signature!),
      transaction: transaction.serialize().toString("base64"),
      lastValidBlockHeight: recent.lastValidBlockHeight,
    };
    await tx.put(cacheKey, { blockhash: recent.blockhash, count: (prior?.count ?? 0) + 1, response } satisfies ActionAuthorization);
    return response;
  });
  return authorization ? json(authorization) : fail("escrow_action_limit", 429);
}
