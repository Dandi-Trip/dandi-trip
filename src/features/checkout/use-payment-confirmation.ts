import { useEffect, useRef, useState } from "react";
import { confirmReservation, getSavedSignature, ReservationError, type Reservation } from "@/features/checkout-service";
import type { Language } from "@/features/language";
import { errorText, type Translate } from "./format";

// Polls Solana for the booking's payment until it is final, backing off when Devnet is busy.
export type ConfirmationIssue = ReservationError | "throttled" | "unavailable";

export function issueText(issue: ConfirmationIssue, text: Translate) {
  if (issue === "throttled") return text("결제 확인 요청이 몰렸어요. 잠시 후 자동으로 다시 확인해요.", "Devnet is busy. We'll check your payment again automatically.");
  if (issue === "unavailable") return text("지금은 결제를 확인하기 어려워요. 잠시 후 자동으로 다시 확인해요.", "We couldn't check your payment right now. We'll retry automatically.");
  return `${errorText(issue, text)} ${text("이 예약에 연결된 결제를 계속 확인해요.", "We'll keep checking for a payment linked to this booking.")}`;
}

export function usePaymentConfirmation(order: Reservation, language: Language, onUpdate: (order: Reservation) => void) {
  const [progress, setProgress] = useState<{ checking: boolean; waiting: boolean; issue?: ConfirmationIssue }>({ checking: false, waiting: false });
  const refresh = useRef<() => void>(() => {});
  const defer = useRef<(error: ReservationError) => void>(() => {});

  useEffect(() => {
    if (order.status !== "pending") return;

    const controller = new AbortController();
    let timer: number | undefined;
    let busy = false;
    let retryAt = 0;
    let failures = 0;
    let ignoredSignature: string | undefined;
    let signatureError: ReservationError | undefined;

    function schedule(delay: number) {
      window.clearTimeout(timer);
      timer = window.setTimeout(check, Math.min(delay, 2_147_483_647));
    }

    function retry(error: unknown) {
      failures += 1;
      const throttled = error instanceof ReservationError && error.status === 429;
      const retryAfter = error instanceof ReservationError ? error.retryAfterMs ?? 0 : 0;
      const delay = Math.max(throttled ? 12_000 : 6_000, Math.min(60_000, 3_000 * 2 ** failures), retryAfter);
      retryAt = Math.max(retryAt, Date.now() + delay);
      setProgress({
        checking: false,
        waiting: true,
        issue: throttled ? "throttled" : "unavailable",
      });
      schedule(delay);
    }

    async function check() {
      if (controller.signal.aborted || busy) return;
      if (retryAt > Date.now()) {
        schedule(retryAt - Date.now());
        return;
      }

      busy = true;
      setProgress((current) => ({ ...current, checking: true, waiting: false }));
      const saved = getSavedSignature(order.id);
      const signature = saved === ignoredSignature ? undefined : saved;

      try {
        const next = await confirmReservation(order.id, language, signature, controller.signal);
        if (controller.signal.aborted) return;

        onUpdate(next);
        if (Date.now() >= retryAt || next.status !== "pending") {
          failures = 0;
          setProgress({ checking: false, waiting: false, issue: signatureError });
        }
        if (next.status === "pending") schedule(Math.max(getSavedSignature(order.id) || next.paymentObserved ? 2_500 : 6_000, retryAt - Date.now()));
      } catch (error) {
        if (controller.signal.aborted) return;

        if (signature && error instanceof ReservationError && error.status === 422) {
          ignoredSignature = signature;
          signatureError = error;
          setProgress({ checking: false, waiting: false, issue: signatureError });
          schedule(3_000);
          return;
        }

        retry(error);
      } finally {
        busy = false;
      }
    }

    refresh.current = () => { void check(); };
    defer.current = retry;
    schedule(getSavedSignature(order.id) ? 1_000 : 4_000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      refresh.current = () => {};
      defer.current = () => {};
    };
  }, [order.id, order.status, language, onUpdate]);

  return { ...progress, checkNow: () => refresh.current(), defer: (error: ReservationError) => defer.current(error) };
}
