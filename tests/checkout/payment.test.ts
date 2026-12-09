import { strict as assert } from "node:assert";
import { test } from "node:test";
import { matchesPayment } from "../../src/features/payment-proof";

const order = { mint: "DUSD", destination: "receiver-ata", reference: "booking-reference", units: 1800000, starts: 1000, expires: 2000 };
const proof = {
  time: 1200,
  success: true,
  credits: [{ destination: "receiver-ata", mint: "DUSD", delta: 1800000n }],
  transfers: [{ destination: "receiver-ata", mint: "DUSD", reference: "booking-reference", units: 1800000n }],
};

test("accepts the exact finalized, referenced DUSD transfer", () => {
  assert.equal(matchesPayment(order, proof), true);
});

test("rejects missing settlement, a mismatched transfer, and payment outside the window", () => {
  assert.equal(matchesPayment(order, { ...proof, success: false }), false);
  assert.equal(matchesPayment(order, { ...proof, time: null }), false);
  assert.equal(matchesPayment(order, { ...proof, time: 999 }), false);
  assert.equal(matchesPayment(order, { ...proof, time: 2001 }), false);
  assert.equal(matchesPayment(order, {
    ...proof, transfers: [{ ...proof.transfers[0], reference: "different-order" }],
  }), false);
  assert.equal(matchesPayment(order, {
    ...proof, transfers: [{ ...proof.transfers[0], destination: "different-recipient" }],
  }), false);
  assert.equal(matchesPayment(order, {
    ...proof, transfers: [{ ...proof.transfers[0], mint: "different-token" }],
  }), false);
  assert.equal(matchesPayment(order, {
    ...proof, transfers: [{ ...proof.transfers[0], units: 1_799_999n }],
  }), false);
  assert.equal(matchesPayment(order, {
    ...proof, credits: [{ ...proof.credits[0], delta: 1_799_999n }],
  }), false);
});
