export type ExpectedPayment = {
  mint: string;
  destination: string;
  reference: string;
  units: number;
  starts: number;
  expires: number;
};

export type PaymentProof = {
  time: number | null;
  success: boolean;
  credits: { destination: string; mint: string; delta: bigint }[];
  transfers: { destination: string; mint: string; reference: string; units: bigint }[];
};

export function matchesPayment(order: ExpectedPayment, proof: PaymentProof): boolean {
  if (!proof.success || proof.time === null || proof.time < order.starts || proof.time > order.expires) {
    return false;
  }

  const units = BigInt(order.units);
  const transfers = proof.transfers.filter((transfer) =>
    transfer.destination === order.destination &&
    transfer.mint === order.mint &&
    transfer.reference === order.reference,
  );
  const credits = proof.credits.filter((credit) =>
    credit.destination === order.destination && credit.mint === order.mint,
  );

  return transfers.length === 1 && transfers[0].units === units &&
    credits.length === 1 && credits[0].delta === units;
}
