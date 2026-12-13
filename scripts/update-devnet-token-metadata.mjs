import { readFile } from "node:fs/promises";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getTokenMetadata, tokenMetadataUpdateField, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";

const MINT = new PublicKey("7i2L1n4jU3ydcbzQaQEiboB3JiN3F1yNpHHKXmowkJF4");
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TARGET = {
  name: "USD Coin",
  symbol: "USDC",
  uri: "https://danditrip.moaseoul.com/brand/usdc.json",
};

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply") || args.includes("--apply-name-symbol");
  if (args.some((arg) => !["--apply", "--apply-name-symbol"].includes(arg)) || args.length > 1) {
    throw new Error("Use --apply-name-symbol or --apply");
  }
  const fields = args.includes("--apply-name-symbol") ? ["name", "symbol"] : ["name", "symbol", "uri"];
  const connection = new Connection("https://api.devnet.solana.com", "confirmed");
  if (await connection.getGenesisHash() !== DEVNET_GENESIS) throw new Error("RPC is not Solana Devnet");
  const current = await getTokenMetadata(connection, MINT, "confirmed", TOKEN_2022_PROGRAM_ID);
  if (!current?.updateAuthority) throw new Error("Mint metadata has no update authority");
  console.log(JSON.stringify({ mint: MINT.toBase58(), current: {
    name: current.name, symbol: current.symbol, uri: current.uri,
  }, target: Object.fromEntries(fields.map((field) => [field, TARGET[field]])),
  updateAuthority: current.updateAuthority.toBase58(), apply }, null, 2));
  if (!apply) return;

  const keypairPath = process.env.DANDI_MINT_AUTHORITY_KEYPAIR;
  if (!keypairPath) throw new Error("Set DANDI_MINT_AUTHORITY_KEYPAIR to the local authority keypair file path");
  const signer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(keypairPath, "utf8"))));
  if (!signer.publicKey.equals(current.updateAuthority)) throw new Error("The keypair is not this mint's metadata update authority");
  const feePayerPath = process.env.DANDI_METADATA_FEE_PAYER_KEYPAIR;
  if (!feePayerPath) throw new Error("Set DANDI_METADATA_FEE_PAYER_KEYPAIR to the local sponsor keypair file path");
  const feePayer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(feePayerPath, "utf8"))));
  if (feePayer.publicKey.toBase58() !== "AF4BNh2naTp65dRuVSiWcTBMYvtY8GFdJURkm5ss71o4") {
    throw new Error("The fee payer is not the configured Faucet sponsor");
  }

  for (const field of fields) {
    const value = TARGET[field];
    if (current[field] === value) continue;
    const signature = await tokenMetadataUpdateField(
      connection, feePayer, MINT, signer, field, value, [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID,
    );
    console.log(`${field} updated: ${signature}`);
  }
  const updated = await getTokenMetadata(connection, MINT, "confirmed", TOKEN_2022_PROGRAM_ID);
  if (fields.some((field) => updated?.[field] !== TARGET[field])) {
    throw new Error("Metadata verification did not match the requested values");
  }
  console.log("Metadata verified");
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "Metadata update failed"); process.exitCode = 1; });
