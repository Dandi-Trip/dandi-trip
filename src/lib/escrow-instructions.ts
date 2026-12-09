import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";

type EscrowParties = {
  program: PublicKey;
  sponsor: PublicKey;
  buyer: PublicKey;
  merchant: PublicKey;
  mint: PublicKey;
  reference: PublicKey;
};

const escrowStatuses = ["funded", "checked-in", "cancelled", "settled"] as const;

export function decodeEscrowState(data: Uint8Array) {
  if (data.length !== 180 || data[0] !== 1 || data[169] !== 0) return;
  const status = escrowStatuses[data[170]];
  if (!status) return;
  const bytes = Buffer.from(data);
  const releaseAt = Number(bytes.readBigInt64LE(171));
  const units = bytes.readBigUInt64LE(161);
  if (!Number.isSafeInteger(releaseAt) || releaseAt < 0 || units <= 0n) return;
  return {
    reference: new PublicKey(bytes.subarray(1, 33)),
    sponsor: new PublicKey(bytes.subarray(33, 65)),
    buyer: new PublicKey(bytes.subarray(65, 97)),
    merchant: new PublicKey(bytes.subarray(97, 129)),
    mint: new PublicKey(bytes.subarray(129, 161)),
    units,
    status,
    releaseAt,
  };
}

export function deriveEscrowAddress(program: PublicKey, sponsor: PublicKey, reference: PublicKey) {
  return PublicKey.findProgramAddressSync([Buffer.from("escrow"), sponsor.toBytes(), reference.toBytes()], program)[0];
}

export function deriveCoverAddress(program: PublicKey, mint: PublicKey) {
  return PublicKey.findProgramAddressSync([Buffer.from("cover"), mint.toBytes()], program)[0];
}

function tokenAccount(mint: PublicKey, owner: PublicKey) {
  return getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
}

function account(pubkey: PublicKey, isSigner = false, isWritable = false) {
  return { pubkey, isSigner, isWritable };
}

export function escrowDepositInstruction(parties: EscrowParties & { units: bigint }) {
  const { program, sponsor, buyer, merchant, mint, reference, units } = parties;
  const state = deriveEscrowAddress(program, sponsor, reference);
  const data = Buffer.alloc(41);
  reference.toBuffer().copy(data, 1);
  data.writeBigUInt64LE(units, 33);
  return new TransactionInstruction({
    programId: program,
    data,
    keys: [
      account(sponsor, true, true),
      account(buyer, true),
      account(merchant),
      account(mint),
      account(state, false, true),
      account(tokenAccount(mint, state), false, true),
      account(tokenAccount(mint, buyer), false, true),
      account(TOKEN_2022_PROGRAM_ID),
      account(ASSOCIATED_TOKEN_PROGRAM_ID),
      account(SystemProgram.programId),
    ],
  });
}

const actionDiscriminators = { checkin: 1, cancel: 2, settle: 3 } as const;
export type EscrowAction = keyof typeof actionDiscriminators;

export function escrowActionInstruction(parties: EscrowParties, action: EscrowAction) {
  const { program, sponsor, buyer, merchant, mint, reference } = parties;
  const state = deriveEscrowAddress(program, sponsor, reference);
  const keys = [
    account(sponsor, true, true),
    account(state, false, true),
    account(tokenAccount(mint, state), false, true),
    account(mint),
    account(TOKEN_2022_PROGRAM_ID),
  ];
  if (action === "cancel") keys.push(account(tokenAccount(mint, buyer), false, true));
  if (action === "settle") {
    const cover = deriveCoverAddress(program, mint);
    keys.push(
      account(tokenAccount(mint, merchant), false, true),
      account(tokenAccount(mint, sponsor), false, true),
      account(cover),
      account(tokenAccount(mint, cover), false, true),
      account(ASSOCIATED_TOKEN_PROGRAM_ID),
      account(SystemProgram.programId),
    );
  }
  return new TransactionInstruction({ programId: program, keys, data: Buffer.from([actionDiscriminators[action]]) });
}
