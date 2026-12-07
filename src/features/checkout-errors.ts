export class CheckoutError extends Error {
  constructor(korean: string, readonly english: string) {
    super(korean);
  }
}

export class ReservationError extends CheckoutError {
  constructor(korean: string, english: string, readonly status: number, readonly retryAfterMs?: number) {
    super(korean, english);
  }
}
