"use client";

import { ArrowLeft, CalendarDays, CalendarPlus, Check, ChevronRight, CircleAlert, CircleCheck, Clock3, ExternalLink, LoaderCircle, Lock, QrCode, ReceiptText, ShieldCheck, Smartphone, Sparkles, Users, Wallet } from "lucide-react";
import Image from "next/image";
import QRCode from "qrcode";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  CheckoutError,
  confirmReservation,
  createReservation,
  getBookingIds,
  getReservation,
  getSavedSignature,
  isPaymentInProgress,
  isPaymentUncertain,
  markPaymentUncertain,
  observePayment,
  payOnce,
  prepareWalletPayment,
  ReservationError,
  saveSignature,
  type Reservation,
} from "@/features/checkout-service";
import { DUSD_MAX_NIGHTS } from "@/features/devnet-checkout";
import { recentDevnetBlockhash } from "@/features/solana";
import { type Language, useLanguage } from "@/features/language";
import { type Listing, listings, translateListing } from "@/features/listings";
import {
  observePaymentWallets,
  type PaymentWallet,
  sendWalletPayment,
  supportsWalletAccount,
  supportsWalletPayment,
  WalletSubmissionUncertain,
} from "@/features/wallet";
import { useDevnetWallet } from "@/features/wallet-session";

const STATUS = {
  pending: ["결제 대기", "Awaiting payment"],
  confirmed: ["예약 확정", "Booking confirmed"],
  expired: ["결제 만료", "Payment expired"],
} satisfies Record<Reservation["status"], [string, string]>;

type Translate = ReturnType<typeof useLanguage>["text"];
const locales = { ko: "ko-KR", en: "en-US" } satisfies Record<Language, string>;
const seoulDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
const deadlineOptions = {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit",
} satisfies Intl.DateTimeFormatOptions;
const stayDateOptions = {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
} satisfies Intl.DateTimeFormatOptions;
const amountFormatter = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const fieldClass = "flex min-w-0 flex-col gap-2 text-sm font-medium";
const selectClass = "h-11 min-w-0 border border-input bg-background px-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/55 disabled:opacity-50";

function nextDay(date: string, days = 1) {
  const time = Date.parse(date);
  if (Number.isNaN(time)) return "";
  const result = new Date(time + days * 86_400_000);
  return result.getUTCFullYear() > 9999 ? "9999-12-31" : result.toISOString().slice(0, 10);
}

function nightsBetween(checkIn: string, checkOut: string) {
  return Math.max(0, (Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000) || 0;
}

function errorText(error: unknown, text: Translate) {
  return error instanceof CheckoutError
    ? text(error.message, error.english)
    : text("일시적인 오류가 발생했어요. 다시 시도해 주세요.", "Something went wrong. Try again in a moment.");
}

function guestCount(guests: number, text: Translate) {
  return text(`${guests}명`, `${guests} ${guests === 1 ? "guest" : "guests"}`);
}

function stayDates(order: Reservation, language: Language) {
  return new Intl.DateTimeFormat(locales[language], stayDateOptions).formatRange(new Date(order.checkIn), new Date(order.checkOut));
}

function bookingName(id: string, language: Language, text: Translate) {
  const listing = listings.find((listing) => listing.id === id);
  return listing ? translateListing(listing, language).name : text("숙소 예약", "Stay booking");
}

function amount(value: number, sponsored = true) {
  return `${amountFormatter.format(value)} ${sponsored ? "DUSD" : "USDC"}`;
}

function locator(signature: string) {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`;
}

function BookingAmount({ total, nights, nightly, sponsored = true }: { total: number; nights: number; nightly?: number; sponsored?: boolean }) {
  const { text } = useLanguage();

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
      <div className="grid gap-1">
        <span className="text-sm font-semibold">{text("결제 금액", "Payment total")}</span>
        <span className="text-xs text-muted-foreground">
          {nightly !== undefined && `${amount(nightly, sponsored)} × `}{text(`${nights}박`, `${nights} ${nights === 1 ? "night" : "nights"}`)}
        </span>
      </div>
      <strong className="text-xl font-semibold tracking-tight tabular-nums">{amount(total, sponsored)}</strong>
    </div>
  );
}

function NetworkHelp({ sponsored }: { sponsored: boolean }) {
  const { text } = useLanguage();

  return (
    <div className="flex gap-3 bg-secondary px-4 py-3 text-sm leading-relaxed">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <div className="grid gap-2">
        {sponsored ? (
          <p>{text("지갑을 Solana Devnet으로 전환해 주세요. DUSD 테스트 토큰으로 결제하며 네트워크 수수료는 단디트립이 부담해요. 토큰이 필요하면 상단의 DUSD 받기를 이용해 주세요.", "Switch your wallet to Solana Devnet. Pay with test DUSD and Dandi Trip covers the network fee. Use Get DUSD in the header if you need tokens.")}</p>
        ) : (
          <p>{text("기존 예약은 Devnet USDC로 결제하며 네트워크 수수료에 Devnet SOL이 필요해요.", "This existing booking uses Devnet USDC and requires Devnet SOL for network fees.")}</p>
        )}
        {!sponsored && <div className="flex flex-wrap gap-x-4 gap-y-2 font-semibold text-primary">
          <a className="inline-flex items-center gap-1 underline underline-offset-4" href="https://faucet.circle.com/?chain=SOL" target="_blank" rel="noreferrer">
            {text("테스트 USDC 받기", "Get test USDC")} <ExternalLink className="size-3" aria-hidden="true" />
          </a>
          <a className="inline-flex items-center gap-1 underline underline-offset-4" href="https://faucet.solana.com/" target="_blank" rel="noreferrer">
            {text("테스트 SOL 받기", "Get test SOL")} <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        </div>}
      </div>
    </div>
  );
}

type ConfirmationIssue = ReservationError | "throttled" | "unavailable";

function issueText(issue: ConfirmationIssue, text: Translate) {
  if (issue === "throttled") return text("결제 확인 요청이 몰렸어요. 잠시 후 자동으로 다시 확인해요.", "Devnet is busy. We'll check your payment again automatically.");
  if (issue === "unavailable") return text("지금은 결제를 확인하기 어려워요. 잠시 후 자동으로 다시 확인해요.", "We couldn't check your payment right now. We'll retry automatically.");
  return `${errorText(issue, text)} ${text("이 예약에 연결된 결제를 계속 확인해요.", "We'll keep checking for a payment linked to this booking.")}`;
}

function usePaymentConfirmation(order: Reservation, language: Language, onUpdate: (order: Reservation) => void) {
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
      <p className="text-sm leading-relaxed text-muted-foreground">{order.sponsored
        ? text("Devnet과 Solana Pay 거래 요청을 지원하는 지갑으로 QR을 스캔하고 한 번만 승인해 주세요.", "Scan with a wallet that supports Devnet and Solana Pay transaction requests, then approve once.")
        : text("Devnet으로 설정한 지갑 앱에서 QR을 스캔하고 한 번만 전송해 주세요.", "Scan the QR code with your wallet set to Devnet, then send the payment once.")}</p>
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

function WalletPayment({ order, waiting, onUpdate, onSent, onRetry }: {
  order: Reservation;
  waiting: boolean;
  onUpdate: (order: Reservation) => void;
  onSent: () => void;
  onRetry: (error: ReservationError) => void;
}) {
  const { language, text } = useLanguage();
  const { wallet, accounts, address, selectAddress, connect: connectWallet, disconnect } = useDevnetWallet();
  const [wallets, setWallets] = useState<readonly PaymentWallet[]>();
  const [step, setStep] = useState<"connecting" | "disconnecting" | "preparing" | "authorizing">();
  const [error, setError] = useState<unknown>();
  const busy = useRef(false);
  const sponsored = Boolean(order.sponsored);
  const compatibleWallets = wallets?.filter((candidate) => supportsWalletPayment(candidate, sponsored));
  const compatibleAccounts = accounts.filter((account) => supportsWalletAccount(account, sponsored));
  const account = compatibleAccounts.find((account) => account.address === address) ?? compatibleAccounts[0];
  const activeWallet = wallet && supportsWalletPayment(wallet, sponsored) && (!wallets || wallets.includes(wallet)) ? wallet : undefined;
  const total = amount(order.total, sponsored);

  useEffect(() => observePaymentWallets(setWallets), []);

  async function changeWallet(candidate?: PaymentWallet) {
    if (busy.current) return;
    busy.current = true;
    setStep(candidate ? "connecting" : "disconnecting");
    setError(undefined);

    try {
      if (candidate) await connectWallet(candidate);
      else await disconnect();
    } catch (cause) {
      setError(cause);
    } finally {
      busy.current = false;
      setStep(undefined);
    }
  }

  async function pay() {
    if (!activeWallet || !account || busy.current || waiting) return;
    busy.current = true;
    setStep("preparing");
    setError(undefined);

    try {
      await payOnce(order.id, async () => {
        if (getSavedSignature(order.id) || isPaymentUncertain(order.id)) {
          onSent();
          return;
        }

        const latest = await getReservation(order.id, language);
        onUpdate(latest);
        if (latest.status !== "pending" || latest.paymentObserved || Date.now() >= Date.parse(latest.expiresAt)) return;

        const transaction = await prepareWalletPayment(order.id, account.address, language);
        if (Date.now() >= Date.parse(order.expiresAt)) return;
        setStep("authorizing");
        try {
          const signature = await sendWalletPayment(activeWallet, account, transaction, order.sponsored?.feePayer);
          saveSignature(order.id, signature);
          onSent();
        } catch (cause) {
          if (cause instanceof WalletSubmissionUncertain) {
            if (cause.signature) saveSignature(order.id, cause.signature);
            else markPaymentUncertain(order.id);
            onSent();
            return;
          }
          throw cause;
        }
      });
    } catch (cause) {
      if (cause instanceof ReservationError) {
        if (cause.status === 429 || cause.status === 503) onRetry(cause);
        if (cause.status === 409 || cause.status === 410) onSent();
      }
      setError(cause);
    } finally {
      busy.current = false;
      setStep(undefined);
    }
  }

  return (
    <section className="grid gap-3 border border-border p-4" aria-busy={step !== undefined}>
      <h3 className="text-base font-semibold">{text("브라우저 지갑", "Browser wallet")}</h3>
      {wallets === undefined ? <p role="status" className="text-sm text-muted-foreground">{text("연결할 수 있는 지갑을 찾고 있어요.", "Looking for available wallets.")}</p> : null}
      {compatibleWallets?.length === 0 ? (
        <p className="text-sm leading-relaxed text-muted-foreground">{text("사용 가능한 Solana 지갑 확장 프로그램이 없어요. 확장 프로그램을 설치하거나 Solana Pay QR을 이용해 주세요.", "No compatible Solana wallet extension was found. Install a wallet extension or use the Solana Pay QR code.")}</p>
      ) : null}
      {compatibleWallets?.length && !activeWallet ? (
        <div className="grid gap-2">
          {compatibleWallets.map((candidate) => (
            <Button key={candidate.name} variant="outline" className="justify-start" disabled={step !== undefined} onClick={() => { void changeWallet(candidate); }}>
              <Wallet aria-hidden="true" /> {text(`${candidate.name} 연결`, `Connect ${candidate.name}`)}
            </Button>
          ))}
        </div>
      ) : null}
      {activeWallet ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium">{activeWallet.name} <span className="text-muted-foreground">· Solana Devnet</span></span>
            <Button size="sm" variant="ghost" disabled={step !== undefined} onClick={() => { void changeWallet(); }}>{text("지갑 바꾸기", "Change wallet")}</Button>
          </div>
          {account ? (
            <label className={fieldClass}>
              {text("결제 계정", "Payment account")}
              <select value={account.address} className={selectClass} disabled={step !== undefined} onChange={(event) => selectAddress(event.target.value)}>
                {compatibleAccounts.map(({ address, label }) => (
                  <option key={address} value={address}>{label ? `${label} · ` : ""}{address.slice(0, 6)}…{address.slice(-6)}</option>
                ))}
              </select>
            </label>
          ) : <p className="text-sm text-muted-foreground">{text("지갑에 활성화된 Devnet 계정이 없어요. 지갑을 다시 연결해 주세요.", "Your wallet has no active Devnet account. Reconnect your wallet to continue.")}</p>}
          <Button disabled={step !== undefined || !account || waiting} onClick={() => { void pay(); }}>
            {step === "preparing" || step === "authorizing" ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <Wallet aria-hidden="true" />}
            {step === "preparing" ? text("결제 준비 중", "Preparing payment") : step === "authorizing" ? text("지갑에서 승인해 주세요", "Approve in your wallet") : text(`${total} 결제`, `Pay ${total}`)}
          </Button>
        </>
      ) : null}
      {step === "connecting" ? <p role="status" className="text-sm text-muted-foreground">{text("지갑에서 연결을 승인해 주세요.", "Approve the connection in your wallet.")}</p> : null}
      {step === "disconnecting" ? <p role="status" className="text-sm text-muted-foreground">{text("지갑 연결 해제 중", "Disconnecting wallet")}</p> : null}
      {error ? <p role="alert" className="text-sm leading-relaxed text-destructive">{errorText(error, text)}</p> : null}
    </section>
  );
}

function PaymentPanel({ order, onUpdate, onClose }: { order: Reservation; onUpdate: (order: Reservation) => void; onClose: () => void }) {
  const { language, text } = useLanguage();
  const summary = useRef<HTMLDivElement>(null);
  const [method, setMethod] = useState<"wallet" | "qr">();
  const [signature, setSignature] = useState<string>();
  const [uncertain, setUncertain] = useState(false);
  const [paying, setPaying] = useState(false);
  const [pastDeadline, setPastDeadline] = useState(() => Date.now() >= Date.parse(order.expiresAt));
  const confirmation = usePaymentConfirmation(order, language, onUpdate);
  const paymentSent = Boolean(signature || order.paymentObserved || uncertain);

  useEffect(() => summary.current?.focus(), []);

  useEffect(() => observePayment(() => {
    setSignature(getSavedSignature(order.id));
    setUncertain(isPaymentUncertain(order.id));
    setPaying(isPaymentInProgress(order.id));
  }), [order.id]);

  useEffect(() => {
    const delay = Date.parse(order.expiresAt) - Date.now();
    if (pastDeadline) return;
    const timer = window.setTimeout(() => setPastDeadline(true), Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [order.expiresAt, pastDeadline]);

  const paidSignature = order.signature ?? signature;
  const StatusIcon = order.status === "confirmed" ? Check : order.status === "expired" ? CircleAlert : Clock3;
  const showMethods = order.status === "pending" && !paymentSent && !pastDeadline;
  const statusTitle = order.status === "pending" && (paymentSent || pastDeadline)
    ? text("결제 확인 중", "Checking payment")
    : order.status === "pending" && paying
      ? text("지갑 결제 진행 중", "Wallet payment in progress")
      : text(...STATUS[order.status]);

  let statusDetail: string;
  if (order.status === "confirmed") {
    statusDetail = text("Solana Devnet에서 결제가 확인되었어요.", "Your payment was confirmed on Solana Devnet.");
  } else if (order.status === "expired") {
    statusDetail = text("결제 시간이 지났어요. 숙소를 다시 선택해 새 예약을 시작해 주세요.", "The payment window has ended. Choose a stay to start a new booking.");
  } else if (uncertain) {
    statusDetail = text("지갑의 전송 결과를 확인하고 있어요. 같은 결제를 다시 보내지 마세요.", "We're checking whether your wallet sent the payment. Please avoid sending it again.");
  } else if (paymentSent) {
    statusDetail = text("거래가 최종 확정되면 예약이 완료돼요.", "Your booking will be confirmed once the transaction is final.");
  } else if (pastDeadline) {
    statusDetail = text("결제 시간이 지나 기존 전송 내역을 확인하고 있어요.", "The payment window has ended. We're checking for any payments already sent.");
  } else {
    const deadline = new Intl.DateTimeFormat(locales[language], deadlineOptions).format(new Date(order.expiresAt));
    statusDetail = text(`${deadline} (한국 시간)까지 결제할 수 있어요.`, `Pay by ${deadline} KST.`);
  }

  return (
    <div className="grid gap-4">
      <div ref={summary} tabIndex={-1} className="grid gap-3 border border-border bg-muted/35 p-4 outline-none">
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <CalendarDays className="size-4" aria-hidden="true" /> {stayDates(order, language)} <span>· {guestCount(order.guests, text)}</span>
        </p>
        <BookingAmount total={order.total} nights={order.nights} sponsored={Boolean(order.sponsored)} />
      </div>

      <div className="grid gap-1" aria-live="polite" aria-atomic="true">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <StatusIcon className={`size-4 ${order.status === "confirmed" ? "text-primary" : "text-muted-foreground"}`} aria-hidden="true" />
          {statusTitle}
        </p>
        <p className="text-sm leading-relaxed text-muted-foreground">{statusDetail}</p>
        {order.status === "pending" && confirmation.issue ? <p className="text-sm text-muted-foreground">{issueText(confirmation.issue, text)}</p> : null}
      </div>

      {showMethods && !method && !paying && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="outline" onClick={() => setMethod("wallet")}><Wallet aria-hidden="true" /> {text("브라우저 지갑", "Browser wallet")}</Button>
          <Button variant="outline" onClick={() => setMethod("qr")}><QrCode aria-hidden="true" /> Solana Pay QR</Button>
        </div>
      )}

      {showMethods && method === "qr" && !paying ? <QrPayment order={order} /> : null}
      {showMethods && method === "wallet" ? <WalletPayment order={order} waiting={confirmation.waiting} onUpdate={onUpdate} onSent={confirmation.checkNow} onRetry={confirmation.defer} /> : null}
      {showMethods && method && (
        <Button variant="ghost" size="sm" className="justify-self-start" disabled={paying} onClick={() => setMethod(undefined)}>
          <ArrowLeft aria-hidden="true" /> {text("결제 방법", "Payment methods")}
        </Button>
      )}
      {showMethods ? <NetworkHelp sponsored={Boolean(order.sponsored)} /> : null}

      {paidSignature ? (
        <a className="inline-flex items-center gap-2 justify-self-start text-sm font-semibold text-primary underline underline-offset-4" href={locator(paidSignature)} target="_blank" rel="noreferrer">
          {text("Solana Explorer에서 거래 보기", "View transaction on Solana Explorer")} <ExternalLink className="size-3" aria-hidden="true" />
        </a>
      ) : null}
      {order.status === "pending" ? (
        <Button type="button" variant={paymentSent || pastDeadline ? "default" : "outline"} disabled={confirmation.checking || confirmation.waiting} onClick={confirmation.checkNow}>
          {confirmation.checking ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : null}
          {text("결제 상태 확인", "Check payment status")}
        </Button>
      ) : <Button onClick={onClose}>{text("확인", "Done")}</Button>}
    </div>
  );
}

type CheckoutProps = {
  listing: Listing;
  checkIn: string;
  checkOut: string;
  guests: number;
  onClose: () => void;
};

type PayMethod = "wallet" | "qr";
type Stage = "hold" | "approve" | "chain" | "done";

const STAGES: { id: Stage; ko: string; en: string }[] = [
  { id: "hold", ko: "예약 만들기", en: "Creating your booking" },
  { id: "approve", ko: "결제 승인", en: "Approve payment" },
  { id: "chain", ko: "블록체인 기록", en: "Recording on Solana" },
  { id: "done", ko: "예약 확정", en: "Booking confirmed" },
];

function dateRange(checkIn: string, checkOut: string, language: Language) {
  return new Intl.DateTimeFormat(locales[language], stayDateOptions).formatRange(new Date(checkIn), new Date(checkOut));
}

function bookingCode(id: string) {
  const code = id.slice(0, 8).toUpperCase();
  return `DT-${code.slice(0, 4)}-${code.slice(4)}`;
}

function shortAddress(address: string) {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

function nightsLabel(nights: number, text: Translate) {
  return text(`${nights}박`, `${nights} ${nights === 1 ? "night" : "nights"}`);
}

export function PriceDetails({ nightly, nights, className = "" }: { nightly: number; nights: number; className?: string }) {
  const { text } = useLanguage();
  const subtotal = Math.round(nightly * nights * 1_000_000) / 1_000_000;

  return (
    <dl className={`grid gap-2 text-sm ${className}`}>
      <div className="flex justify-between gap-3"><dt className="underline decoration-dotted underline-offset-4">{amount(nightly)} × {nightsLabel(nights, text)}</dt><dd className="tabular-nums">{amount(subtotal)}</dd></div>
      <div className="flex justify-between gap-3"><dt>{text("게스트 서비스 수수료", "Guest service fee")}</dt><dd className="tabular-nums">{amount(0)}</dd></div>
      <div className="flex justify-between gap-3"><dt>{text("네트워크 수수료", "Network fee")}</dt><dd className="text-right"><span className="tabular-nums">{amount(0)}</span> <span className="text-xs text-muted-foreground">{text("· 단디트립 부담", "· covered by Dandi Trip")}</span></dd></div>
      <div className="mt-1 flex justify-between gap-3 border-t border-border pt-3 text-base font-bold"><dt>{text("총 합계", "Total")}</dt><dd className="tabular-nums">{amount(subtotal)}</dd></div>
    </dl>
  );
}

function SummaryCard({ listing, checkIn, checkOut, guests }: { listing: Listing; checkIn: string; checkOut: string; guests: number }) {
  const { language, text } = useLanguage();
  const display = translateListing(listing, language);
  const nights = nightsBetween(checkIn, checkOut);

  return (
    <div className="grid gap-4 border border-border bg-card p-5 shadow-[var(--frame-shadow)]">
      <div className="flex gap-4">
        <Image src={listing.image} alt={display.alt} width={120} height={104} className="h-[104px] w-[120px] shrink-0 object-cover" />
        <div className="grid content-start gap-1">
          <span className="text-xs text-muted-foreground">{display.city} · {display.categoryLabel}</span>
          <span className="font-bold leading-snug">{display.name}</span>
          <span className="flex items-center gap-1 text-sm"><Sparkles className="size-3.5 text-primary" aria-hidden="true" /> {listing.rating} <span className="text-muted-foreground">· {display.details}</span></span>
        </div>
      </div>
      <div className="grid gap-1 border-t border-border pt-4 text-sm">
        <p className="flex items-center gap-2"><CalendarDays className="size-4 text-primary" aria-hidden="true" /> {dateRange(checkIn, checkOut, language)} · {nightsLabel(nights, text)}</p>
        <p className="flex items-center gap-2"><Users className="size-4 text-primary" aria-hidden="true" /> {guestCount(guests, text)}</p>
      </div>
      <div className="grid gap-3 border-t border-border pt-4">
        <h3 className="font-bold">{text("요금 세부정보", "Price details")}</h3>
        <PriceDetails nightly={listing.price} nights={nights} />
      </div>
      <p className="flex items-center gap-2 bg-secondary px-3 py-2 text-xs font-semibold text-secondary-foreground"><ShieldCheck className="size-4 shrink-0" aria-hidden="true" /> {text("블록체인에서 결제가 확정되는 즉시 예약이 확정돼요", "Your booking is confirmed as soon as the payment is final on Solana")}</p>
    </div>
  );
}

function useWalletChoice() {
  const { wallet, accounts, address, selectAddress, connect, disconnect } = useDevnetWallet();
  const [wallets, setWallets] = useState<readonly PaymentWallet[]>();
  useEffect(() => observePaymentWallets(setWallets), []);
  const compatibleWallets = wallets?.filter((candidate) => supportsWalletPayment(candidate, true));
  const compatibleAccounts = accounts.filter((account) => supportsWalletAccount(account, true));
  const account = compatibleAccounts.find((account) => account.address === address) ?? compatibleAccounts[0];
  const activeWallet = wallet && supportsWalletPayment(wallet, true) && (!wallets || wallets.includes(wallet)) ? wallet : undefined;
  return { wallets, compatibleWallets, compatibleAccounts, account, activeWallet, selectAddress, connect, disconnect };
}

function WalletChooser({ choice, disabled }: { choice: ReturnType<typeof useWalletChoice>; disabled: boolean }) {
  const { text } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const { wallets, compatibleWallets, compatibleAccounts, account, activeWallet, selectAddress, connect, disconnect } = choice;

  async function change(candidate?: PaymentWallet) {
    setBusy(true);
    setError(undefined);
    try {
      if (candidate) await connect(candidate);
      else await disconnect();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 border-t border-border pt-4">
      {wallets === undefined ? <p role="status" className="text-sm text-muted-foreground">{text("지갑을 찾고 있어요…", "Looking for wallets…")}</p> : null}
      {compatibleWallets?.length === 0 ? (
        <p className="text-sm leading-relaxed text-muted-foreground">{text("Solana 지갑 확장 프로그램이 없어요. Phantom을 설치하거나 Solana Pay QR로 결제해 주세요.", "No Solana wallet extension was found. Install Phantom or pay with the Solana Pay QR.")} <a className="font-semibold text-primary underline underline-offset-4" href="https://phantom.com/download" target="_blank" rel="noreferrer">Phantom</a></p>
      ) : null}
      {compatibleWallets?.length && !activeWallet ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {compatibleWallets.map((candidate) => (
            <Button key={candidate.name} variant="outline" className="justify-start" disabled={busy || disabled} onClick={() => { void change(candidate); }}>
              {busy ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : <Wallet aria-hidden="true" />} {text(`${candidate.name} 연결`, `Connect ${candidate.name}`)}
            </Button>
          ))}
        </div>
      ) : null}
      {activeWallet ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-semibold">
              <CircleCheck className="size-4 text-primary" aria-hidden="true" /> {activeWallet.name} {account ? <span className="font-normal text-muted-foreground">· {shortAddress(account.address)}</span> : null}
            </span>
            <Button size="sm" variant="ghost" disabled={busy || disabled} onClick={() => { void change(); }}>{text("지갑 바꾸기", "Change wallet")}</Button>
          </div>
          {compatibleAccounts.length > 1 && account ? (
            <label className={fieldClass}>
              {text("결제 계정", "Payment account")}
              <select value={account.address} className={selectClass} disabled={busy || disabled} onChange={(event) => selectAddress(event.target.value)}>
                {compatibleAccounts.map(({ address, label }) => <option key={address} value={address}>{label ? `${label} · ` : ""}{shortAddress(address)}</option>)}
              </select>
            </label>
          ) : null}
          {!account ? <p className="text-sm text-muted-foreground">{text("지갑에 Devnet 계정이 없어요. 지갑을 다시 연결해 주세요.", "Your wallet has no Devnet account. Reconnect your wallet.")}</p> : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{errorText(error, text)}</p> : null}
    </div>
  );
}

function MethodOption({ selected, onSelect, icon, title, detail, children, disabled }: {
  selected: boolean; onSelect: () => void; icon: ReactNode; title: string; detail: string; children?: ReactNode; disabled?: boolean;
}) {
  return (
    <div className={`grid gap-3 border p-4 transition-colors ${selected ? "border-primary bg-card shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border bg-card hover:border-primary/60"}`}>
      <button type="button" role="radio" aria-checked={selected} disabled={disabled} onClick={onSelect} className="flex w-full items-center gap-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/55">
        <span className="grid size-10 shrink-0 place-items-center bg-secondary text-primary">{icon}</span>
        <span className="grid flex-1 gap-0.5"><span className="font-semibold">{title}</span><span className="text-sm text-muted-foreground">{detail}</span></span>
        <span className={`grid size-5 shrink-0 place-items-center rounded-full border-2 ${selected ? "border-primary" : "border-border"}`} aria-hidden="true">{selected ? <span className="size-2.5 rounded-full bg-primary" /> : null}</span>
      </button>
      {selected ? children : null}
    </div>
  );
}

function ProgressSteps({ stage, detail, failed }: { stage: Stage; detail: string; failed?: boolean }) {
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

function downloadCalendar(order: Reservation, name: string) {
  const day = (value: string) => value.replaceAll("-", "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Dandi Trip//Booking//KO", "BEGIN:VEVENT", `UID:${order.id}@danditrip`, `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${day(order.checkIn)}`, `DTEND;VALUE=DATE:${day(order.checkOut)}`, `SUMMARY:${name} · Dandi Trip`,
    `DESCRIPTION:${bookingCode(order.id)}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const url = URL.createObjectURL(new Blob([body], { type: "text/calendar;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `dandi-trip-${bookingCode(order.id)}.ics`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function ReceiptView({ order, celebrate, onDone }: { order: Reservation; celebrate: boolean; onDone: () => void }) {
  const { language, text } = useLanguage();
  const listing = listings.find(({ id }) => id === order.listingId);
  const display = listing ? translateListing(listing, language) : undefined;
  const name = display?.name ?? text("숙소 예약", "Stay booking");

  return (
    <div className="grid gap-6">
      <div className="relative grid justify-items-center gap-3 overflow-hidden px-2 pt-4 text-center">
        {celebrate ? <span className="booking-confetti" aria-hidden="true">{Array.from({ length: 14 }, (_, index) => <i key={index} />)}</span> : null}
        <span className="booking-check grid size-16 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-8" strokeWidth={3} aria-hidden="true" /></span>
        <h2 className="text-2xl font-bold tracking-tight">{text("예약이 확정되었어요!", "You're booked!")}</h2>
        <p className="text-muted-foreground">{text(`${name}에서 만나요.`, `See you at ${name}.`)}</p>
        <p className="border border-border bg-secondary px-3 py-1 text-sm font-bold tracking-wider text-secondary-foreground">{text("예약 번호", "Booking no.")} {bookingCode(order.id)}</p>
      </div>

      <div className="grid gap-0 border border-border bg-card">
        {listing && display ? (
          <div className="flex gap-4 p-4">
            <Image src={listing.image} alt={display.alt} width={112} height={96} className="h-24 w-28 shrink-0 object-cover" />
            <div className="grid content-start gap-1">
              <span className="font-bold">{display.name}</span>
              <span className="text-sm text-muted-foreground">{display.city} · {display.district}</span>
              <span className="text-sm text-muted-foreground">{guestCount(order.guests, text)} · {nightsLabel(order.nights, text)}</span>
            </div>
          </div>
        ) : null}
        <div className="grid grid-cols-2 border-t border-border">
          <div className="grid gap-1 border-r border-border p-4"><span className="text-xs font-semibold text-muted-foreground">{text("체크인", "Check-in")}</span><span className="font-bold">{new Intl.DateTimeFormat(locales[language], { timeZone: "UTC", month: "short", day: "numeric", weekday: "short" }).format(new Date(order.checkIn))}</span></div>
          <div className="grid gap-1 p-4"><span className="text-xs font-semibold text-muted-foreground">{text("체크아웃", "Check-out")}</span><span className="font-bold">{new Intl.DateTimeFormat(locales[language], { timeZone: "UTC", month: "short", day: "numeric", weekday: "short" }).format(new Date(order.checkOut))}</span></div>
        </div>
        <dl className="grid gap-2 border-t border-border p-4 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("결제 금액", "Amount paid")}</dt><dd className="font-bold tabular-nums">{amount(order.total, Boolean(order.sponsored))}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("결제 방법", "Payment")}</dt><dd>Solana Devnet · {order.sponsored ? "DUSD" : "USDC"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("네트워크 수수료", "Network fee")}</dt><dd>{order.sponsored ? text("0 · 단디트립 부담", "0 · covered by Dandi Trip") : "SOL"}</dd></div>
          {order.signature ? (
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{text("블록체인 영수증", "On-chain receipt")}</dt>
              <dd><a className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-4" href={locator(order.signature)} target="_blank" rel="noreferrer">{shortAddress(order.signature)} <ExternalLink className="size-3" aria-hidden="true" /></a></dd></div>
          ) : null}
        </dl>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Button variant="outline" onClick={() => downloadCalendar(order, name)}><CalendarPlus aria-hidden="true" /> {text("캘린더에 추가", "Add to calendar")}</Button>
        <Button onClick={onDone}><Check aria-hidden="true" /> {text("완료", "Done")}</Button>
      </div>
      <p className="text-center text-xs text-muted-foreground">{text("이 예약은 상단의 '내 예약'에서 언제든 다시 볼 수 있어요. Solana Devnet 테스트 예약이에요.", "Find this booking any time under My bookings. This is a Solana Devnet test booking.")}</p>
    </div>
  );
}

function PaymentProgress({ order, method, choice, onUpdate, onBack }: {
  order: Reservation;
  method: PayMethod;
  choice: ReturnType<typeof useWalletChoice>;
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
          const result = await sendWalletPayment(activeWallet, account, transaction, order.sponsored?.feePayer);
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
  }, [choice, order.id, order.sponsored?.feePayer, language, checkNow]);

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
        <a className="inline-flex items-center gap-2 justify-self-start text-sm font-semibold text-primary underline underline-offset-4" href={locator(signature)} target="_blank" rel="noreferrer">
          {text("Solana Explorer에서 거래 보기", "View transaction on Solana Explorer")} <ExternalLink className="size-3" aria-hidden="true" />
        </a>
      ) : null}
    </section>
  );
}

export function CheckoutDialog({ listing, checkIn, checkOut, guests, onClose }: CheckoutProps) {
  const { language, text } = useLanguage();
  const display = translateListing(listing, language);
  const today = seoulDate.format(new Date());
  const arrival = checkIn && checkIn >= today ? checkIn : today;
  const departure = checkOut && checkOut > arrival ? checkOut : nextDay(arrival);
  const party = Math.max(1, Math.min(listing.guests, guests));
  const nights = nightsBetween(arrival, departure);
  const total = Math.round(listing.price * nights * 1_000_000) / 1_000_000;
  const choice = useWalletChoice();
  const [method, setMethod] = useState<PayMethod>("wallet");
  const [phase, setPhase] = useState<"review" | "creating" | "progress">("review");
  const [error, setError] = useState<unknown>();
  const [order, setOrder] = useState<Reservation>();
  const sending = useRef(false);
  const ready = nights > 0 && nights <= DUSD_MAX_NIGHTS && (method === "qr" || Boolean(choice.activeWallet && choice.account));

  const updateOrder = useCallback((next: Reservation) => {
    setOrder((current) => current?.status === "pending" ? { ...next, paymentObserved: current.paymentObserved || next.paymentObserved } : current);
  }, []);

  async function confirmAndPay() {
    if (sending.current) return;
    if (method === "wallet" && !(choice.activeWallet && choice.account)) {
      setError(new CheckoutError("결제할 지갑을 먼저 연결해 주세요.", "Connect a wallet to pay first."));
      return;
    }
    sending.current = true;
    setError(undefined);
    setPhase("creating");
    try {
      const reservation = order?.status === "pending" ? order : await createReservation({ listingId: listing.id, checkIn: arrival, checkOut: departure, guests: party }, language);
      setOrder(reservation);
      setPhase("progress");
    } catch (cause) {
      setError(cause);
      setPhase("review");
    } finally {
      sending.current = false;
    }
  }

  const confirmed = order?.status === "confirmed";

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="top-0 left-0 block h-dvh max-h-none w-full max-w-none translate-x-0 translate-y-0 gap-0 overflow-y-auto bg-background p-0">
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-background/95 px-3 py-2 backdrop-blur sm:px-6">
          <Button variant="ghost" size="icon" aria-label={text("뒤로", "Back")} onClick={() => (phase === "progress" && !confirmed ? setPhase("review") : onClose())}><ArrowLeft aria-hidden="true" /></Button>
          <DialogTitle className="text-lg">{confirmed ? text("예약 완료", "Booking complete") : text("확인 및 결제", "Confirm and pay")}</DialogTitle>
          <DialogDescription className="sr-only">{display.name}</DialogDescription>
        </header>

        {confirmed && order ? (
          <div className="mx-auto max-w-xl px-4 py-8"><ReceiptView order={order} celebrate onDone={onClose} /></div>
        ) : (
          <div className="mx-auto grid max-w-5xl gap-8 px-4 py-6 sm:px-6 md:grid-cols-[minmax(0,1fr)_22rem] md:gap-12 md:py-10">
            <div className="grid content-start gap-8 md:order-1">
              {phase === "progress" && order ? (
                <PaymentProgress order={order} method={method} choice={choice} onUpdate={updateOrder} onBack={() => setPhase("review")} />
              ) : phase === "creating" ? (
                <section className="grid gap-6" aria-live="polite">
                  <h2 className="text-2xl font-bold tracking-tight">{text("예약을 확정하고 있어요", "Confirming your booking")}</h2>
                  <ProgressSteps stage="hold" detail={text("숙소와 날짜를 확인하고 있어요", "Checking the stay and your dates")} />
                </section>
              ) : (
                <>
                  <section className="grid gap-4" aria-labelledby="trip-title">
                    <h2 id="trip-title" className="text-xl font-bold">{text("예약 정보", "Your trip")}</h2>
                    <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
                      <div className="grid gap-1"><span className="font-semibold">{text("날짜", "Dates")}</span><span className="text-muted-foreground">{dateRange(arrival, departure, language)} · {nightsLabel(nights, text)}</span></div>
                      <Button variant="ghost" size="sm" className="underline underline-offset-4" onClick={onClose}>{text("수정", "Edit")}</Button>
                    </div>
                    <div className="flex items-start justify-between gap-3 border-b border-border pb-4">
                      <div className="grid gap-1"><span className="font-semibold">{text("게스트", "Guests")}</span><span className="text-muted-foreground">{guestCount(party, text)}</span></div>
                      <Button variant="ghost" size="sm" className="underline underline-offset-4" onClick={onClose}>{text("수정", "Edit")}</Button>
                    </div>
                  </section>

                  <section className="grid gap-3" aria-labelledby="method-title">
                    <h2 id="method-title" className="text-xl font-bold">{text("결제 수단", "Pay with")}</h2>
                    <div role="radiogroup" aria-labelledby="method-title" className="grid gap-3">
                      <MethodOption selected={method === "wallet"} onSelect={() => setMethod("wallet")} icon={<Wallet className="size-5" aria-hidden="true" />}
                        title={text("브라우저 지갑", "Browser wallet")} detail={text("Phantom 등 Solana 지갑 · 가스비 없이 결제", "Phantom or another Solana wallet · no gas fee")}>
                        <WalletChooser choice={choice} disabled={false} />
                      </MethodOption>
                      <MethodOption selected={method === "qr"} onSelect={() => setMethod("qr")} icon={<Smartphone className="size-5" aria-hidden="true" />}
                        title="Solana Pay QR" detail={text("휴대폰 지갑으로 QR을 스캔해 결제", "Scan the QR with your phone wallet")} />
                    </div>
                  </section>

                  <section className="grid gap-3" aria-labelledby="policy-title">
                    <h2 id="policy-title" className="text-xl font-bold">{text("결제 전에 확인해 주세요", "Before you pay")}</h2>
                    <ul className="grid gap-2 text-sm leading-relaxed text-muted-foreground">
                      <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />{text("Solana Devnet 테스트 결제예요. 실제 돈은 나가지 않아요.", "This is a Solana Devnet test payment. No real money moves.")}</li>
                      <li className="flex gap-2"><Clock3 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />{text("결제가 블록체인에서 최종 확정되면 예약이 바로 확정돼요. 보통 15초 안팎 걸려요.", "Your booking is confirmed once the payment is final on Solana, usually in about 15 seconds.")}</li>
                      <li className="flex gap-2"><ReceiptText className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />{text("예약 기록과 영수증은 이 브라우저의 '내 예약'에 저장돼요.", "Your booking and receipt are saved under My bookings in this browser.")}</li>
                    </ul>
                  </section>

                  <div className="grid gap-3 border-t border-border pt-6">
                    {nights > DUSD_MAX_NIGHTS ? <p role="alert" className="text-sm text-destructive">{text(`한 번에 최대 ${DUSD_MAX_NIGHTS}박을 예약할 수 있어요.`, `You can book up to ${DUSD_MAX_NIGHTS} nights at a time.`)}</p> : null}
                    {error ? <p role="alert" className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 p-3 text-sm font-semibold text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {errorText(error, text)}</p> : null}
                    <p className="text-xs leading-relaxed text-muted-foreground">{text("아래 버튼을 누르면 위 내용과 숙소 이용 안내에 동의하는 것으로 봐요.", "By selecting the button below, you agree to the notes above and the house guide.")}</p>
                    <Button size="lg" variant="highlight" className="booking-cta h-14 w-full text-base md:w-auto md:justify-self-start md:px-10" disabled={!ready} onClick={() => { void confirmAndPay(); }}>
                      <Lock aria-hidden="true" /> {text(`확인 및 결제 · ${amount(total)}`, `Confirm and pay · ${amount(total)}`)}
                    </Button>
                    {method === "wallet" && !choice.activeWallet ? <p className="text-sm text-muted-foreground">{text("결제하려면 위에서 지갑을 연결해 주세요.", "Connect a wallet above to pay.")}</p> : null}
                  </div>
                </>
              )}
            </div>
            <aside className="md:order-2 md:sticky md:top-20 md:self-start" aria-label={text("예약 요약", "Booking summary")}>
              <SummaryCard listing={listing} checkIn={arrival} checkOut={departure} guests={party} />
            </aside>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const BADGE = {
  confirmed: "bg-primary text-primary-foreground",
  pending: "bg-highlight text-highlight-foreground",
  expired: "bg-muted text-muted-foreground",
} satisfies Record<Reservation["status"], string>;

function BookingHistory({ onClose }: { onClose: () => void }) {
  const { language, text } = useLanguage();
  const [orders, setOrders] = useState<Reservation[]>();
  const [selectedId, setSelectedId] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const selected = orders?.find(({ id }) => id === selectedId);

  useEffect(() => {
    const controller = new AbortController();
    let ids: string[];
    try {
      ids = getBookingIds();
    } catch {
      setOrders([]);
      setUnavailable(true);
      return;
    }
    void Promise.allSettled(ids.map((id) => getReservation(id, language, controller.signal))).then((results) => {
      if (controller.signal.aborted) return;

      const available: Reservation[] = [];
      let failed = false;
      for (const result of results) {
        if (result.status === "fulfilled") available.push(result.value);
        else if (!(result.reason instanceof ReservationError && result.reason.status === 404)) failed = true;
      }
      setOrders((current) => {
        const stored = new Map((current ?? []).map((order) => [order.id, order]));
        for (const order of available) stored.set(order.id, order);
        return [...stored.values()].sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt));
      });
      setUnavailable(failed);
    });
    return () => controller.abort();
  }, [attempt, language]);

  const updateOrder = useCallback((next: Reservation) => {
    setOrders((current) => current?.map((order) => order.id === next.id && order.status === "pending"
      ? { ...next, paymentObserved: order.paymentObserved || next.paymentObserved }
      : order));
  }, []);

  if (selected) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{selected.status === "pending" ? text("예약 결제", "Booking payment") : text(...STATUS[selected.status])}</DialogTitle>
          <DialogDescription>{bookingName(selected.listingId, language, text)}</DialogDescription>
        </DialogHeader>
        <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => setSelectedId(undefined)}><ArrowLeft aria-hidden="true" /> {text("예약 목록", "Back to bookings")}</Button>
        {selected.status === "confirmed"
          ? <ReceiptView order={selected} celebrate={false} onDone={() => setSelectedId(undefined)} />
          : <PaymentPanel key={selected.id} order={selected} onUpdate={updateOrder} onClose={onClose} />}
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{text("내 예약", "My bookings")}</DialogTitle>
        <DialogDescription>{text("테스트 예약은 이 브라우저에만 저장돼요.", "Test bookings are saved only in this browser.")}</DialogDescription>
      </DialogHeader>
      {!orders ? <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" /> {text("예약을 불러오고 있어요.", "Loading your bookings.")}</p> : null}
      {orders?.length === 0 && !unavailable && (
        <div className="grid justify-items-center gap-2 border border-border bg-muted/35 px-4 py-8 text-center">
          <ReceiptText className="size-6 text-primary" aria-hidden="true" />
          <p className="font-semibold">{text("아직 예약이 없어요", "No bookings yet")}</p>
          <p className="text-sm text-muted-foreground">{text("숙소를 골라 첫 예약을 시작해 보세요.", "Choose a stay to make your first booking.")}</p>
        </div>
      )}
      {orders?.length ? (
        <ul className="grid gap-2">
          {orders.map((order) => {
            const listing = listings.find(({ id }) => id === order.listingId);
            const checking = order.status === "pending" && (order.paymentObserved || getSavedSignature(order.id));
            return (
              <li key={order.id}>
                <button className="flex w-full items-center gap-3 border border-border bg-card p-2.5 text-left outline-none transition-colors hover:border-primary/60 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/55" onClick={() => setSelectedId(order.id)}>
                  {listing ? <Image src={listing.image} alt="" width={72} height={64} className="h-16 w-[72px] shrink-0 object-cover" /> : null}
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate font-semibold">{bookingName(order.listingId, language, text)}</span>
                    <span className="text-sm text-muted-foreground">{stayDates(order, language)}</span>
                    <span className="text-xs text-muted-foreground">{bookingCode(order.id)} · {amount(order.total, Boolean(order.sponsored))}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className={`px-2 py-1 text-xs font-bold ${checking ? BADGE.pending : BADGE[order.status]}`}>{checking ? text("확인 중", "Checking") : text(...STATUS[order.status])}</span>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {unavailable ? (
        <div className="grid gap-2">
          <p role="status" className="text-sm text-muted-foreground">{text("일부 예약을 불러오지 못했어요.", "We couldn't load some bookings.")}</p>
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>{text("다시 불러오기", "Reload bookings")}</Button>
        </div>
      ) : null}
    </>
  );
}

export function BookingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <DialogContent>{open ? <BookingHistory onClose={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}
