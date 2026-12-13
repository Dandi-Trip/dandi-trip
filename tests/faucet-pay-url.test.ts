import assert from "node:assert/strict";
import test from "node:test";
import { faucetPayUrl } from "../src/features/faucet-pay-url";

const claimId = "11111111-1111-4111-8111-111111111111";

test("Solana Pay QR encodes the transaction request URL and its claim ID together", () => {
  const url = faucetPayUrl("https://danditrip.example", claimId);
  assert.equal(url, `solana:https%3A%2F%2Fdanditrip.example%2Fapi%2Fdevnet%2Ffaucet%2Fpay%3FclaimId%3D${claimId}`);
  assert.equal(decodeURIComponent(url.slice("solana:".length)),
    `https://danditrip.example/api/devnet/faucet/pay?claimId=${claimId}`);
});

test("Solana Pay QR is available only from HTTPS", () => {
  assert.equal(faucetPayUrl("http://127.0.0.1:8787", claimId), "");
});
