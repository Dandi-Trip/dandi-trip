"use client";

import { ArrowLeft, ArrowRight, CalendarDays, Check, ChevronRight, CircleAlert, Clock3, ExternalLink, LoaderCircle, QrCode, ReceiptText, ShieldCheck, Wallet } from "lucide-react";
import Image from "next/image";
import QRCode from "qrcode";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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

function StayPreview({ listing }: { listing: Listing }) {
  return (
    <div className="flex items-center gap-4 border border-border p-3">
      <Image src={listing.image} alt={listing.alt} width={76} height={66} className="h-[66px] w-[76px] shrink-0 object-cover" />
      <div className="grid gap-1">
        <span className="text-sm text-muted-foreground">{listing.city}</span>
        <span className="font-semibold">{listing.name}</span>
        <span className="text-sm text-muted-foreground">{listing.details}</span>
      </div>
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
        if (next.status === "pending") schedule(Math.max(6_000, retryAt - Date.now()));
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
    schedule(4_000);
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

export function CheckoutDialog({ listing, checkIn, checkOut, guests, onClose }: CheckoutProps) {
  const { language, text } = useLanguage();
  const displayListing = translateListing(listing, language);
  const today = seoulDate.format(new Date());
  const firstDay = checkIn && checkIn >= today ? checkIn : today;
  const [arrival, setArrival] = useState(firstDay);
  const [departure, setDeparture] = useState(checkOut && checkOut > firstDay ? checkOut : nextDay(firstDay));
  const [party, setParty] = useState(Math.max(1, Math.min(listing.guests, guests)));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>();
  const [order, setOrder] = useState<Reservation>();
  const sending = useRef(false);
  const nights = nightsBetween(arrival, departure);
  const canBook = nights > 0 && nights <= DUSD_MAX_NIGHTS;

  const updateOrder = useCallback((next: Reservation) => {
    setOrder((current) => current?.status === "pending" ? { ...next, paymentObserved: current.paymentObserved || next.paymentObserved } : current);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !canBook) return;
    sending.current = true;
    setSubmitting(true);
    setError(undefined);

    try {
      const reservation = await createReservation({ listingId: listing.id, checkIn: arrival, checkOut: departure, guests: party }, language);
      setOrder(reservation);
    } catch (cause) {
      setError(cause);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{order ? (order.status === "pending" ? text("Devnet 결제", "Devnet payment") : text(...STATUS[order.status])) : text("예약 정보", "Booking details")}</DialogTitle>
          <DialogDescription>{order ? displayListing.name : text("일정과 인원을 확인해 주세요. 데모 예약은 이 브라우저에만 저장돼요.", "Review your dates and guest count. Demo bookings are saved only in this browser.")}</DialogDescription>
        </DialogHeader>

        {order ? <PaymentPanel key={order.id} order={order} onUpdate={updateOrder} onClose={onClose} /> : (
          <form className="grid gap-4" onSubmit={(event) => { void submit(event); }}>
            <StayPreview listing={displayListing} />
            <div className="grid gap-3 min-[380px]:grid-cols-2">
              <label className={fieldClass}>
                {text("체크인", "Check-in")}
                <Input type="date" name="checkIn" min={today} max="9999-12-30" required value={arrival} disabled={submitting} onChange={(event) => {
                  const value = event.target.value;
                  setArrival(value);
                  if (value && value >= departure) setDeparture(nextDay(value));
                }} />
              </label>
              <label className={fieldClass}>
                {text("체크아웃", "Check-out")}
                <Input type="date" name="checkOut" min={nextDay(arrival || today)} max={nextDay(arrival || today, DUSD_MAX_NIGHTS)} required value={departure} disabled={submitting} onChange={(event) => setDeparture(event.target.value)} />
              </label>
            </div>
            <label className={fieldClass}>
              {text("인원", "Guests")}
              <select name="guests" className={selectClass} value={party} disabled={submitting} onChange={(event) => setParty(Number(event.target.value))}>
                {Array.from({ length: listing.guests }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{guestCount(count, text)}</option>)}
              </select>
            </label>
            {nights > 0 ? <BookingAmount total={listing.price * nights} nights={nights} nightly={listing.price} /> : <p className="text-sm text-muted-foreground">{text("체크인과 체크아웃 날짜를 선택해 주세요.", "Choose your check-in and check-out dates.")}</p>}
            {nights > DUSD_MAX_NIGHTS ? <p role="alert" className="text-sm text-destructive">{text(`한 번에 최대 ${DUSD_MAX_NIGHTS}박을 예약할 수 있어요.`, `You can book up to ${DUSD_MAX_NIGHTS} nights at a time.`)}</p> : null}
            {error ? <p role="alert" className="text-sm leading-relaxed text-destructive">{errorText(error, text)}</p> : null}
            <Button type="submit" size="lg" variant="highlight" disabled={submitting || !canBook}>
              {submitting ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden="true" /> : null}
              {submitting ? text("예약 준비 중", "Preparing your booking") : text("Devnet DUSD 결제하기", "Pay with Devnet DUSD")}
              {!submitting ? <ArrowRight aria-hidden="true" /> : null}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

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
        <PaymentPanel key={selected.id} order={selected} onUpdate={updateOrder} onClose={onClose} />
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{text("내 예약", "My bookings")}</DialogTitle>
        <DialogDescription>{text("데모 예약은 이 브라우저에만 저장돼요.", "Demo bookings are saved only in this browser.")}</DialogDescription>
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
            return (
              <li key={order.id}>
                <button className="flex w-full items-center justify-between gap-3 border border-border p-3 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/55" onClick={() => setSelectedId(order.id)}>
                  <span className="grid gap-1">
                    <span className="font-semibold">{bookingName(order.listingId, language, text)}</span>
                    <span className="text-sm text-muted-foreground">{stayDates(order, language)}</span>
                    <span className="text-sm">{amount(order.total, Boolean(order.sponsored))}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="bg-secondary px-2 py-1 text-xs font-semibold text-primary">{order.status === "pending" && (order.paymentObserved || getSavedSignature(order.id)) ? text("결제 확인 중", "Checking payment") : text(...STATUS[order.status])}</span>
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
