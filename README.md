# Dandi Trip

A Korean and English booking demo for three fictional stays in Busan. The site is a static Next.js export. It stores demo bookings and public transaction signatures in the current browser's `localStorage` and reads Solana Devnet directly.

## Run locally

Use Node.js 22 or later.

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
npm test
npm run build
```

Open http://localhost:3000. The production build writes HTML, JavaScript and assets to `out/`. To serve that exact build locally, run `python3 -m http.server 3000 --bind 127.0.0.1 --directory out`.

## Try a Devnet payment

1. Switch a compatible Solana wallet to Devnet. Fund it with test SOL for fees and [Circle Devnet USDC](https://faucet.circle.com/).
2. Open a stay, pick dates, and choose Devnet USDC checkout. Use a Wallet Standard browser extension, or scan the Solana Pay QR in a Devnet-capable wallet. Some QR wallets need the receiving token account to be initialized first. Browser-wallet payment includes its creation.
3. Check the amount, recipient and Devnet network in the wallet, then approve the payment. The browser confirms the matching finalized SPL transfer, including its mint, amount, recipient token account and unique booking reference.
4. Open **My bookings** in the same browser to check the saved booking and reopen the transaction in the explorer.

A successful Devnet transfer stays on-chain. Booking records are specific to the browser profile and site origin. Clearing site data removes those records. The demo does not share inventory across users, browsers or devices. Bookings saved in the earlier server-backed version aren't copied into the browser.

The receiving wallet's public address is configured in `src/features/solana.ts`. Wallets sign transactions on the user's device. The site never ships the receiving wallet's private key and uses the existing SPL Token program.

## Deploy on Cloudflare Pages

Production runs at https://danditrip.moaseoul.com/ as a Cloudflare Pages project connected to this repository. Pages serves the `out/` directory as a static site. It needs no database, runtime environment variables or server functions.

Use these build settings for the Pages project:

| Setting | Value |
| --- | --- |
| Framework preset | Next.js (Static HTML Export) |
| Build command | `npm run build` |
| Build output directory | `out` |
| Node.js version | 22 (read from `.node-version`) |

`wrangler.toml` sets the same output directory. Every push to the production branch triggers a new deployment, and other branches get preview URLs. To deploy from a local machine instead, run `npm run build` and then `npx wrangler pages deploy`.

After deployment, open `/busan/`, follow a stay link, create a booking and reload to check that **My bookings** still lists it on that browser. For UI changes, see [the design system](DESIGN.md).
