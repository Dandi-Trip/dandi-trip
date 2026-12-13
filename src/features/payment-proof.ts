export type ExpectedPayment = {
  mint: string;
  destination: string;
  reference: string;
  units: number;
  starts: number;
  expires: number;
  // Optional second transfer in the same transaction (add-ons to the concierge wallet).
  addOn?: { destination: string; units: number };
};

export type PaymentProof = {
  time: number | null;
  success: boolean;
  credits: { destination: string; mint: string; delta: bigint }[];
  transfers: { destination: string; mint: string; reference: string; units: bigint }[];
};

function receives(order: ExpectedPayment, proof: PaymentProof, destination: string, amount: number) {
  const units = BigInt(amount);
  const transfers = proof.transfers.filter((transfer) =>
    transfer.destination === destination &&
    transfer.mint === order.mint &&
    transfer.reference === order.reference,
  );
  const credits = proof.credits.filter((credit) =>
    credit.destination === destination && credit.mint === order.mint,
  );

  return transfers.length === 1 && transfers[0].units === units &&
    credits.length === 1 && credits[0].delta === units;
}

export function matchesPayment(order: ExpectedPayment, proof: PaymentProof): boolean {
  if (!proof.success || proof.time === null || proof.time < order.starts || proof.time > order.expires) {
    return false;
  }
  return receives(order, proof, order.destination, order.units) &&
    (!order.addOn || receives(order, proof, order.addOn.destination, order.addOn.units));
}
