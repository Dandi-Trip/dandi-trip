# Dandi Trip developer guide

This guide covers local development, Devnet token setup, Worker configuration, and deployment. For the step-by-step judge walkthrough in Korean, see the [main README](../README.md).

A Korean and English booking demo for three fictional stays in Busan. Next.js exports the frontend to `out/`. Cloudflare Workers handles the Devnet faucet and sponsored Solana Pay requests. Bookings and public receipts are stored in the current browser's `localStorage`. A Durable Object keeps payment requests and rate limits consistent across Worker instances.

## Run locally

Use Node.js 22.13 or later and install the pinned dependencies.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
```

Open [the frontend on localhost](http://127.0.0.1:3000) to preview the UI. The home banner cycles through four Busan scenes every five seconds. Drag across the desktop banner, swipe horizontally on touch screens, or select a photo along the progress bar. The pause button sits beside the slide counter. Reduced-motion preferences pause autoplay until you enable it.

To exercise the faucet and checkout, configure the [Worker settings](#configure-the-worker) and run the exported site through Wrangler.

```sh
npm run build
CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false npx wrangler dev --ip 127.0.0.1 --port 8787
```

Open [the Worker on localhost](http://127.0.0.1:8787). The same URL serves the homepage, API, and both payment paths. Once credentials are configured, the [local configuration endpoint](http://127.0.0.1:8787/api/devnet/config) shows the public mint, recipient, fee payer, and faucet amount. Restart Wrangler after editing `.dev.vars`.

If a public RPC rejects requests from local Workerd, run the loopback relay in a separate terminal and restart the local Worker with the relay URL. The relay listens only on the development machine and forwards the supported methods to Solana Devnet.

```sh
node scripts/devnet-local-rpc.mjs
```

```sh
CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false npx wrangler dev --local --ip 127.0.0.1 --port 8787 \
  --var DANDI_DEVNET_DEBUG:true --var DANDI_DEVNET_RPC_URL:http://127.0.0.1:8896
```

## Configure the Devnet token

USDC is Dandi Trip's Devnet test token. It uses the standard SPL Token-2022 program with six decimals and the on-mint metadata extension. The site uses direct transfers to the booking recipient.

The demo mint is `7i2L1n4jU3ydcbzQaQEiboB3JiN3F1yNpHHKXmowkJF4`. To issue a separate mint, follow the provisioning steps below. [View the demo mint on Devnet](https://explorer.solana.com/address/7i2L1n4jU3ydcbzQaQEiboB3JiN3F1yNpHHKXmowkJF4?cluster=devnet).

Install the [Solana CLI and SPL Token CLI](https://solana.com/developers/docs/references/spl-token-cli). Use separate Devnet keypairs for the mint authority and the sponsor. The sponsor needs test SOL for network fees and associated token account rent. Fund the mint authority with test SOL for provisioning. Define `DANDI_MINT_AUTHORITY_KEYPAIR` as the local path to the mint authority keypair and `DANDI_SPONSOR_ADDRESS` as the sponsor's public address.

Create the mint using the explicit Devnet RPC and Token-2022 program. Set `DANDI_MINT_ADDRESS` to the public mint address printed by the first command.

```sh
dandi_rpc=https://api.devnet.solana.com
dandi_token_program=TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb
spl-token --url "$dandi_rpc" --program-id "$dandi_token_program" --fee-payer "$DANDI_MINT_AUTHORITY_KEYPAIR" --owner "$DANDI_MINT_AUTHORITY_KEYPAIR" \
  create-token --decimals 6 --enable-metadata

spl-token --url "$dandi_rpc" --program-id "$dandi_token_program" --fee-payer "$DANDI_MINT_AUTHORITY_KEYPAIR" --owner "$DANDI_MINT_AUTHORITY_KEYPAIR" \
  initialize-metadata "$DANDI_MINT_ADDRESS" "USD Coin" USDC https://danditrip.moaseoul.com/brand/usdc.json

spl-token --url "$dandi_rpc" --program-id "$dandi_token_program" --fee-payer "$DANDI_MINT_AUTHORITY_KEYPAIR" --owner "$DANDI_MINT_AUTHORITY_KEYPAIR" \
  create-account "$DANDI_MINT_ADDRESS"
spl-token --url "$dandi_rpc" --program-id "$dandi_token_program" --fee-payer "$DANDI_MINT_AUTHORITY_KEYPAIR" --owner "$DANDI_MINT_AUTHORITY_KEYPAIR" \
  mint "$DANDI_MINT_ADDRESS" 1000
spl-token --url "$dandi_rpc" --program-id "$dandi_token_program" --fee-payer "$DANDI_MINT_AUTHORITY_KEYPAIR" --owner "$DANDI_MINT_AUTHORITY_KEYPAIR" \
  transfer "$DANDI_MINT_ADDRESS" 1000 "$DANDI_SPONSOR_ADDRESS" --fund-recipient --allow-unfunded-recipient
```

Keep the mint authority offline. The sponsor dispenses pre-minted USDC from its Token-2022 associated token account. The sponsor also pays for checkout transaction fees and any missing merchant token account. Use a distinct recipient wallet for booking proceeds and monitor the sponsor's Devnet SOL and USDC balances.

For the existing demo mint, `node scripts/update-devnet-token-metadata.mjs` previews the current and target on-chain name, symbol, and metadata URI. The mint metadata update authority is the keypair in `.data/dandi-devnet-mint-authority.json` in the original `yado` checkout. Set `DANDI_MINT_AUTHORITY_KEYPAIR` to that local file path and `DANDI_METADATA_FEE_PAYER_KEYPAIR` to `.data/escrow-devnet/local-deployment-payer.json`. `--apply-name-symbol` updates only the on-chain name and symbol without Cloudflare access. After `public/brand/usdc.json` and the token image are deployed, `--apply` also updates the metadata URI. The script verifies both public keys and Devnet before signing, then reads the mint again to confirm the result. The sponsor pays metadata transaction fees because the authority has no SOL. The mint address and token balances do not change.

## Test the Faucet Solana Pay QR

Open the Faucet on an HTTPS preview that the phone can reach. Switch the wallet to Solana Devnet, scan the claim QR, and approve the request. The Worker must reach a Devnet RPC to prepare the sponsored transaction and verify prior claims. The sponsor pays the network fee and token-account rent. Each claim sends 1,000 USDC and 0.002 Devnet SOL, including to wallets that already have SOL. Scanning the same QR again reuses its claim; select **New claim QR** for another payout to the same wallet. Browser and QR claims share the 20,000 USDC daily total limit.

## Configure the Worker

| Worker setting | Value |
| --- | --- |
| `DANDI_DEVNET_MINT` | Public Token-2022 mint address |
| `DANDI_DEVNET_RECIPIENT` | Public booking recipient wallet address |
| `DANDI_DEVNET_CONCIERGE` | Public wallet that receives add-on payments (set in `wrangler.toml`). Without it, checkout with add-ons returns `add_ons_unavailable`. |
| `DANDI_DEVNET_SIGNER_KEY` | Worker Secret containing the sponsor's 64-byte Solana CLI keypair as a JSON array |
| `DANDI_DEVNET_RPC_URL` | HTTPS Devnet JSON-RPC endpoint, required for Solana Pay QR claims. Store it as a Worker Secret when the URL includes an API credential. Without a reachable RPC, the browser can still relay a recent blockhash and submit a browser faucet transaction itself. |

### Local secrets

Create `.dev.vars` at the repository root and use the following layout. Replace the signer placeholder with the contents of the sponsor's Solana CLI JSON keypair file on one line. Restrict file access with `chmod 600 .dev.vars`. Git ignores this file.

```dotenv
DANDI_DEVNET_MINT=<public-mint-address>
DANDI_DEVNET_RECIPIENT=<public-booking-recipient-address>
DANDI_DEVNET_SIGNER_KEY=<sponsor-keypair-json-array>
```

Run `solana-keygen new --outfile "$DANDI_SPONSOR_KEYPAIR"` to create a dedicated sponsor keypair if needed. Set `DANDI_SPONSOR_KEYPAIR` to a local file path outside the Git checkout first. `solana-keygen pubkey "$DANDI_SPONSOR_KEYPAIR"` returns the public address to fund with Devnet SOL and USDC. Use a second keypair file for `DANDI_MINT_AUTHORITY_KEYPAIR` if you are provisioning a new mint. The Worker only needs the sponsor keypair.

### Cloudflare settings

Open **Workers & Pages → danditrip → Settings → Variables and Secrets**. Add the mint and recipient as **Text** and set the signer and any credentialed RPC URL as **Secret**. A CLI alternative for setting the sponsor secret is `npx wrangler secret put DANDI_DEVNET_SIGNER_KEY < "$DANDI_SPONSOR_KEYPAIR"`. The secret command changes the remote Worker.

## Try a Devnet payment

1. Create a separate test buyer wallet and switch it to Devnet. The buyer can start with zero SOL. On another device, open **Faucet → Show QR to claim on phone** and scan the Solana Pay QR in a compatible wallet to approve the sponsored claim. Select **New claim QR** for another payout. The **Claim in browser** link opens the faucet on the phone as an alternative: connect a wallet or paste its address, then select **Get USDC**. The faucet also accepts wallet address QR images directly. Use an HTTPS site your phone can reach to scan across devices.
2. Wait for the faucet transfer to confirm, then open a stay and choose dates. Use a Devnet Wallet Standard browser extension with `solana:signTransaction` support or a mobile wallet that supports Solana Pay transaction requests on Devnet. Use an HTTPS site reachable from the phone for mobile QR checkout.
3. Approve the USDC transfer. The Worker signs first as fee payer. The guest's wallet approves the token transfer. The browser checks the finalized Devnet transfer against the booking reference, Token-2022 mint, recipient, amount and fee payer.
4. Open **My bookings** in the same browser to check the saved booking or open its public transaction in the Devnet explorer.

Clearing browser data removes local booking records. The demo does not share lodging inventory across browsers or devices. The Worker keeps the payment request state separately. Previously saved browser bookings can still be opened in their original payment currency.

Each faucet click dispenses 1,000 USDC and 0.002 Devnet SOL in one sponsor-funded transaction. The recipient needs no SOL to receive the tokens: the sponsor also pays the transaction fee and the recipient token account's storage deposit. A client-generated claim ID keeps network retries idempotent while allowing another click for the same wallet. The faucet caps total daily distribution at 20,000 USDC (20 fresh claims) across all wallets. When a signed claim never lands on Devnet, the browser can ask for a fresh transaction up to three times for that claim; each re-sign counts against the UTC-day total. Checkout requests expire after 20 minutes. The Worker signs up to 100 sponsored transactions per UTC day. Refill the sponsor before fewer than 1,000 USDC remain. If a claim or payment fails, verify the RPC connection, the sponsor's SOL and USDC reserves, and the buyer's USDC balance before retrying. [Finalized faucet example](https://explorer.solana.com/tx/3cD7xStYssngfEW5Fb8JjNMSN6ugHfnbVCR75er7sRr8gNCbtpNYDTp1Zo92suuj9fbC322KEBt3WBA4BTfAEukW?cluster=devnet) · [Finalized sponsored payment example](https://explorer.solana.com/tx/3x7HnMLMZ74cYD5yu8AEfmEMSdqTj96VmAXeGTj2DgLEEt3TnoUH377mEcqiiiNvrozH9qdjdiSxBGM4i3Gbvshm?cluster=devnet).

## Deploy the escrow program on Devnet

The native Solana program lives in [programs/dusd-escrow](../programs/dusd-escrow/README.md). Build it with the Agave SBF toolchain. Use a Devnet deployment payer, a program keypair whose public key matches `declare_id!`, and a separate upgrade authority. The variables ending in `_KEYPAIR` below are paths to local keypair files.

```sh
cargo test --locked --manifest-path programs/dusd-escrow/Cargo.toml
cargo build-sbf --manifest-path programs/dusd-escrow/Cargo.toml

solana --url https://api.devnet.solana.com --keypair "$DANDI_DEPLOY_PAYER_KEYPAIR" program deploy \
  --program-id "$DANDI_ESCROW_PROGRAM_KEYPAIR" \
  --upgrade-authority "$DANDI_ESCROW_UPGRADE_KEYPAIR" \
  programs/dusd-escrow/target/deploy/dusd_escrow.so

solana --url https://api.devnet.solana.com program show "$DANDI_ESCROW_PROGRAM_ID"
```

The Worker uses the public `DANDI_ESCROW_PROGRAM_ID` to enable the escrow payment option. Its existing Devnet sponsor pays fees and signs demo host actions. The program ID keypair and upgrade authority stay outside the Worker. Verify that `GET /api/devnet/config` returns `escrowProgram` and that the configured program is executable on Devnet.

To demonstrate the flow, pay with escrow and open **Host** at the bottom right of the same browser. Confirm check-in, wait 30 seconds after the on-chain check-in, and settle. Use a second deposit to demonstrate cancellation before check-in and a full refund. The browser holds a per-order authorization for these demo actions. **Host** can open without a wallet connection, and the Worker accepts only the authorization created with that booking.

## Deploy on Cloudflare Workers

The project uses the `danditrip` Worker and the Durable Object migration in `wrangler.toml`. Configure the three required Worker settings above. The public RPC can throttle requests from Workerd, so set an authenticated HTTPS Devnet RPC endpoint for the hosted demo. The Worker verifies the RPC's Devnet genesis hash on connection. [Dandi Trip production site](https://danditrip.moaseoul.com/).

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Node.js version | 22, from `.node-version` |

After configuring the Worker and deploying, check the Faucet and both checkout paths on Devnet. For UI changes, see [the design system](../DESIGN.md).

Use the following checks before deployment.

```sh
npm test
npm run build
npx wrangler deploy --dry-run
```
