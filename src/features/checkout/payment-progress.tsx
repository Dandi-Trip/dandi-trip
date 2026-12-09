"use client";

// Payment progress after a booking is created: wallet approval or Solana Pay QR, then on-chain confirmation.
import { ArrowLeft, Check, CircleAlert, ExternalLink, LoaderCircle } from "lucide-react";
import Image from "next/image";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  getSavedSignature,
  isPaymentUncertain,
  markPaymentUncertain,
  observePayment,
  payOnce,
  prepareWalletPayment,
  ReservationError,
  saveSignature,
  type Reservation,
} from "@/features/checkout-service";
import { useLanguage } from "@/features/language";
import { explorerTxUrl, recentDevnetBlockhash } from "@/features/solana";
import { sendWalletPayment, WalletSubmissionUncertain } from "@/features/wallet";
import { errorText } from "./format";
import { issueText, usePaymentConfirmation } from "./use-payment-confirmation";
import type { PayMethod, WalletChoice } from "./wallet-choice";

export type Stage = "hold" | "approve" | "chain" | "done";

const STAGES: { id: Stage; ko: string; en: string }[] = [
  { id: "hold", ko: "예약 만들기", en: "Creating your booking" },
  { id: "approve", ko: "결제 승인", en: "Approve payment" },
  { id: "chain", ko: "블록체인 기록", en: "Recording on Solana" },
  { id: "done", ko: "예약 확정", en: "Booking confirmed" },
];

export function ProgressSteps({ stage, detail, failed }: { stage: Stage; detail: string; failed?: boolean }) {
  const { text } = useLanguage();
  const current = STAGES.findIndex(({ id }) => id === stage);

  return (
    <ol className="grid gap-0">
      {STAGES.map(({ id, ko, en }, index) => {
        const done = index < current || stage === "done";
        const active = index === current && stage !== "done";
        return (
          <li key={id} className="booking-step grid grid-cols-[2.25rem_1fr] gap-3" data-state={done ? "done" : active ? (failed ? "failed" : "active") : "todo"}>
            <span className="booking-step-mark grid size-9 place-items-center rounded-full border-2 text-sm font-bold" aria-hidden="true">
              {done ? <Check className="size-4" /> : active ? (failed ? <CircleAlert className="size-4" /> : <LoaderCircle className="size-4 motion-safe:animate-spin" />) : index + 1}
            </span>
            <span className="grid content-start gap-1 pb-6">
              <span className="pt-1.5 font-semibold">{text(ko, en)}</span>
              {active ? <span className="text-sm leading-relaxed text-muted-foreground" aria-live="polite">{detail}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function QrPayment({ order }: { order: Reservation }) {
  const { text } = useLanguage();
  const [qr, setQr] = useState<{ url: string; image?: string }>();
  const { payUrl } = order;
  const currentQr = qr?.url === payUrl ? qr : undefined;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(payUrl, { width: 256, margin: 4, errorCorrectionLevel: "M" }).then(
      (image) => { if (active) setQr({ url: payUrl, image }); },
      () => { if (active) setQr({ url: payUrl }); },
    );
    return () => { active = false; };
  }, [payUrl]);

  // Keeps a fresh blockhash on the Worker so a wallet scanning this QR can still get a sponsored transaction.
  useEffect(() => {
    const relay = () => void recentDevnetBlockhash().then((recent) => recent.blockhash ? fetch("/api/devnet/blockhash", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(recent),
    }) : undefined).catch(() => undefined);
    relay();
    const timer = window.setInterval(relay, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <section className="grid justify-items-center gap-3 border border-border p-4 text-center">
      <h3 className="text-base font-semibold">Solana Pay QR</h3>
      <p className="text-sm leading-relaxed text-muted-foreground">{text("Devnet과 Solana Pay 거래 요청을 지원하는 지갑으로 QR을 스캔하고 한 번만 승인해 주세요.", "Scan with a wallet that supports Devnet and Solana Pay transaction requests, then approve once.")}</p>
      {currentQr && !currentQr.image ? <p role="status" className="text-sm">{text("QR을 표시하지 못했어요. 지갑 앱 열기로 계속할 수 있어요.", "We couldn't display the QR code. You can still open your wallet app.")}</p> : (
        <div className="grid size-44 place-items-center bg-white">
          {currentQr?.image ? <Image src={currentQr.image} alt={text("Solana Pay 결제 QR", "Solana Pay payment QR code")} width={176} height={176} unoptimized /> : <LoaderCircle className="size-5 text-black motion-safe:animate-spin" aria-label={text("QR 준비 중", "Preparing the QR code")} />}
        </div>
      )}
      <Button asChild variant="outline" className="w-full">
        <a href={payUrl}><ExternalLink aria-hidden="true" /> {text("지갑 앱 열기", "Open wallet app")}</a>
      </Button>
    </section>
  );
}

export function PaymentProgress({ order, method, choice, onUpdate, onBack }: {
  order: Reservation;
  method: PayMethod;
  choice: WalletChoice;
  onUpdate: (order: Reservation) => void;
  onBack: () => void;
}) {
  const { language, text } = useLanguage();
  const confirmation = usePaymentConfirmation(order, language, onUpdate);
  const [step, setStep] = useState<"preparing" | "authorizing">();
  const [error, setError] = useState<unknown>();
  const [signature, setSignature] = useState(() => getSavedSignature(order.id));
  const [uncertain, setUncertain] = useState(() => isPaymentUncertain(order.id));
  const [sentAt, setSentAt] = useState<number>();
  const [now, setNow] = useState(() => Date.now());
  const started = useRef(false);
  const busy = useRef(false);
  const sent = Boolean(signature || uncertain || order.paymentObserved);
  const checkNow = confirmation.checkNow;

  useEffect(() => observePayment(() => {
    setSignature(getSavedSignature(order.id));
    setUncertain(isPaymentUncertain(order.id));
  }), [order.id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const pay = useCallback(async () => {
    const { activeWallet, account } = choice;
    if (busy.current || !activeWallet || !account) return;
    busy.current = true;
    setError(undefined);
    setStep("preparing");
    try {
      await payOnce(order.id, async () => {
        if (getSavedSignature(order.id) || isPaymentUncertain(order.id)) return;
        const transaction = await prepareWalletPayment(order.id, account.address, language);
        setStep("authorizing");
        try {
          const result = await sendWalletPayment(activeWallet, account, transaction, order.sponsored.feePayer);
          saveSignature(order.id, result);
        } catch (cause) {
          if (cause instanceof WalletSubmissionUncertain) {
            if (cause.signature) saveSignature(order.id, cause.signature);
            else markPaymentUncertain(order.id);
            return;
          }
          throw cause;
        }
      });
      setSentAt(Date.now());
      checkNow();
    } catch (cause) {
      if (cause instanceof ReservationError && (cause.status === 409 || cause.status === 410)) checkNow();
      setError(cause);
    } finally {
      busy.current = false;
      setStep(undefined);
    }
  }, [choice, order.id, order.sponsored.feePayer, language, checkNow]);

  useEffect(() => {
    if (started.current || method !== "wallet" || sent || order.status !== "pending") return;
    started.current = true;
    void pay();
  }, [method, sent, order.status, pay]);

  const remaining = Math.max(0, Date.parse(order.expiresAt) - now);
  const clock = `${Math.floor(remaining / 60_000)}:${String(Math.floor(remaining / 1_000) % 60).padStart(2, "0")}`;
  const elapsed = sentAt ? Math.round((now - sentAt) / 1_000) : undefined;
  const stage: Stage = order.status === "confirmed" ? "done" : sent ? "chain" : "approve";

  let detail: string;
  if (order.status === "expired") {
    detail = text("결제 가능 시간이 지났어요. 날짜를 다시 골라 새로 예약해 주세요.", "The payment window ended. Pick your dates again to start a new booking.");
  } else if (stage === "chain") {
    detail = order.paymentObserved
      ? text("블록체인에 기록됐어요. 최종 확정을 기다리고 있어요.", "Recorded on Solana. Waiting for final confirmation.")
      : text(`거래를 보냈어요. Solana에서 확인하고 있어요${elapsed !== undefined ? ` · ${elapsed}초` : ""}`, `Payment sent. Checking it on Solana${elapsed !== undefined ? ` · ${elapsed}s` : ""}`);
    if (confirmation.issue) detail += ` ${issueText(confirmation.issue, text)}`;
  } else if (method === "qr") {
    detail = text(`휴대폰 지갑으로 QR을 스캔하고 승인해 주세요 · ${clock} 남음`, `Scan the QR with your phone wallet and approve · ${clock} left`);
  } else if (step === "authorizing") {
    detail = text(`${choice.activeWallet?.name ?? "지갑"} 창에서 결제를 승인해 주세요`, `Approve the payment in ${choice.activeWallet?.name ?? "your wallet"}`);
  } else if (step === "preparing") {
    detail = text("가스비 대납 거래를 준비하고 있어요", "Preparing your sponsored transaction");
  } else {
    detail = text(`결제를 기다리고 있어요 · ${clock} 남음`, `Waiting for payment · ${clock} left`);
  }

  const failed = Boolean(error) || order.status === "expired";

  return (
    <section className="grid gap-6" aria-labelledby="progress-title">
      <div className="grid gap-1">
        <h2 id="progress-title" className="text-2xl font-bold tracking-tight">{failed ? text("결제를 마치지 못했어요", "Payment didn't go through") : text("예약을 확정하고 있어요", "Confirming your booking")}</h2>
        <p className="text-sm text-muted-foreground">{text("이 창을 닫아도 '내 예약'에서 이어서 확인할 수 있어요.", "You can close this and pick up again from My bookings.")}</p>
      </div>
      <ProgressSteps stage={stage} detail={detail} failed={failed} />
      {method === "qr" && stage === "approve" && order.status === "pending" ? <QrPayment order={order} /> : null}
      {error ? (
        <div role="alert" className="grid gap-3 border border-destructive/40 bg-destructive/5 p-4">
          <p className="flex items-start gap-2 text-sm font-semibold text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {errorText(error, text)}</p>
          <div className="flex flex-wrap gap-2">
            {!sent && order.status === "pending" ? <Button size="sm" onClick={() => { void pay(); }}>{text("다시 시도", "Try again")}</Button> : null}
            <Button size="sm" variant="outline" onClick={onBack}><ArrowLeft aria-hidden="true" /> {text("결제 수단 바꾸기", "Change payment method")}</Button>
          </div>
        </div>
      ) : null}
      {order.status === "expired" ? <Button variant="outline" onClick={onBack}><ArrowLeft aria-hidden="true" /> {text("처음으로", "Start over")}</Button> : null}
      {signature ? (
        <a className="inline-flex items-center gap-2 justify-self-start text-sm font-semibold text-primary underline underline-offset-4" href={explorerTxUrl(signature)} target="_blank" rel="noreferrer">
          {text("Solana Explorer에서 거래 보기", "View transaction on Solana Explorer")} <ExternalLink className="size-3" aria-hidden="true" />
        </a>
      ) : null}
    </section>
  );
}
