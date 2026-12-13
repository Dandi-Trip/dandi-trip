"use client";

// Full-screen confirm-and-pay dialog: review, pick a payment method, then follow PaymentProgress.
import { ArrowLeft, CircleAlert, Clock3, Lock, ReceiptText, ShieldCheck, Wallet } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CheckoutError, createReservation, type Reservation } from "@/features/checkout-service";
import { DUSD_MAX_NIGHTS, getDevnetCheckoutConfig } from "@/features/devnet-checkout";
import { addOnKrw, parseAddOns, type AddOnId, type PickupDetails } from "@/features/add-ons";
import { checkoutUnits, DUSD_UNITS } from "@/features/dusd";
import { useLanguage } from "@/features/language";
import { type Listing, translateListing } from "@/features/listings";
import { AddOnsPicker } from "./add-ons-picker";
import { amount, dateRange, errorText, guestCount, nextDay, nightsBetween, nightsLabel, seoulDate, won } from "./format";
import { PaymentProgress, ProgressSteps } from "./payment-progress";
import { SummaryCard } from "./price";
import { ReceiptView } from "./receipt";
import { MethodOption, PaymentMethods, type PayMethod, useWalletChoice } from "./wallet-choice";

type CheckoutProps = {
  listing: Listing;
  checkIn: string;
  checkOut: string;
  guests: number;
  onClose: () => void;
};

export function CheckoutDialog({ listing, checkIn, checkOut, guests, onClose }: CheckoutProps) {
  const { language, text } = useLanguage();
  const display = translateListing(listing, language);
  const today = seoulDate.format(new Date());
  const arrival = checkIn && checkIn >= today ? checkIn : today;
  const departure = checkOut && checkOut > arrival ? checkOut : nextDay(arrival);
  const party = Math.max(1, Math.min(listing.guests, guests));
  const nights = nightsBetween(arrival, departure);
  const choice = useWalletChoice();
  const [addOnIds, setAddOnIds] = useState<AddOnId[]>(["pickup"]);
  const [pickup, setPickup] = useState<PickupDetails>({ flight: "", arrival: "", party, bags: party });
  const addOns = parseAddOns({ ids: addOnIds, ...(addOnIds.includes("pickup") ? { pickup } : {}) }, listing.guests);
  const stayKrw = listing.krw * nights;
  const totalKrw = stayKrw + addOnKrw(addOnIds);
  const total = checkoutUnits(stayKrw, addOnKrw(addOnIds)).total / DUSD_UNITS;
  const [method, setMethod] = useState<PayMethod>("qr");
  const [paymentMode, setPaymentMode] = useState<"direct" | "escrow">("direct");
  const [escrowAvailable, setEscrowAvailable] = useState(false);
  const [phase, setPhase] = useState<"review" | "creating" | "progress">("review");
  const [error, setError] = useState<unknown>();
  const [order, setOrder] = useState<Reservation>();
  const sending = useRef(false);
  const ready = nights > 0 && nights <= DUSD_MAX_NIGHTS && addOns !== "invalid" && (method === "qr" || Boolean(choice.activeWallet && choice.account));

  function toggleAddOn(id: AddOnId) {
    setAddOnIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
    setPaymentMode("direct");
  }

  useEffect(() => {
    let active = true;
    void getDevnetCheckoutConfig().then(({ escrowProgram }) => {
      if (active) setEscrowAvailable(Boolean(escrowProgram));
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const updateOrder = useCallback((next: Reservation) => {
    setOrder((current) => current?.status === "pending" ? { ...next, paymentObserved: current.paymentObserved || next.paymentObserved } : current);
  }, []);

  async function confirmAndPay() {
    if (sending.current) return;
    if (addOns === "invalid") {
      setError(new CheckoutError("픽업 정보를 확인해 주세요. 항공편 번호와 도착 시간이 필요해요.", "Check the pickup details. A flight number and arrival time are required."));
      return;
    }
    if (method === "wallet" && !(choice.activeWallet && choice.account)) {
      setError(new CheckoutError("결제할 지갑을 먼저 연결해 주세요.", "Connect a wallet to pay first."));
      return;
    }
    sending.current = true;
    setError(undefined);
    setPhase("creating");
    try {
      const reservation = order?.status === "pending" ? order : await createReservation({ listingId: listing.id, checkIn: arrival, checkOut: departure, guests: party, ...(addOns ? { addOns } : {}) }, language, addOns ? "direct" : paymentMode);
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

                  <AddOnsPicker selected={addOnIds} onToggle={toggleAddOn} pickup={pickup} onPickup={setPickup} maxParty={listing.guests} disabled={Boolean(order)} />
                  {addOns === "invalid" ? <p className="-mt-4 text-sm text-muted-foreground">{text("항공편 번호와 도착 시간을 입력하면 결제할 수 있어요.", "Enter the flight number and arrival time to continue.")}</p> : null}

                  {escrowAvailable && addOnIds.length === 0 ? (
                    <section className="grid gap-3" aria-labelledby="settlement-title">
                      <h2 id="settlement-title" className="text-xl font-bold">{text("결제 정산 방식", "Payment settlement")}</h2>
                      <div role="radiogroup" aria-labelledby="settlement-title" className="grid gap-3">
                        <MethodOption selected={paymentMode === "direct"} onSelect={() => setPaymentMode("direct")} disabled={Boolean(order)}
                          icon={<Wallet className="size-5" aria-hidden="true" />} title={text("즉시 결제", "Pay directly")}
                          detail={text("DUSD를 숙소 수령 지갑으로 바로 보내요.", "Send DUSD directly to the stay’s receiving wallet.")} />
                        <MethodOption selected={paymentMode === "escrow"} onSelect={() => setPaymentMode("escrow")} disabled={Boolean(order)}
                          icon={<Lock className="size-5" aria-hidden="true" />} title={text("단디 커버 에스크로", "Dandi Cover escrow")}
                          detail={text("체크인을 확인할 때까지 결제금을 예약 금고에 보관해요.", "Hold your payment in the booking vault until check-in is confirmed.")} />
                      </div>
                    </section>
                  ) : null}

                  <section className="grid gap-3" aria-labelledby="method-title">
                    <h2 id="method-title" className="text-xl font-bold">{text("결제 수단", "Pay with")}</h2>
                    <PaymentMethods method={method} onChange={setMethod} choice={choice} />
                  </section>

                  <section className="grid gap-3" aria-labelledby="policy-title">
                    <h2 id="policy-title" className="text-xl font-bold">{text("결제 전에 확인해 주세요", "Before you pay")}</h2>
                    <ul className="grid gap-2 text-sm leading-relaxed text-muted-foreground">
                      <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />{text("Solana Devnet 테스트 결제예요. 실제 돈은 나가지 않아요.", "This is a Solana Devnet test payment. No real money moves.")}</li>
                      <li className="flex gap-2"><Clock3 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />{text("결제가 블록체인에서 최종 확정되면 예약이 바로 확정돼요.", "Your booking is confirmed as soon as the payment is final on Solana.")}</li>
                      <li className="flex gap-2"><ReceiptText className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />{text("예약 기록과 영수증은 이 브라우저의 '내 예약'에 저장돼요.", "Your booking and receipt are saved under My bookings in this browser.")}</li>
                    </ul>
                  </section>

                  <div className="grid gap-3 border-t border-border pt-6">
                    {nights > DUSD_MAX_NIGHTS ? <p role="alert" className="text-sm text-destructive">{text(`한 번에 최대 ${DUSD_MAX_NIGHTS}박을 예약할 수 있어요.`, `You can book up to ${DUSD_MAX_NIGHTS} nights at a time.`)}</p> : null}
                    {error ? <p role="alert" className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 p-3 text-sm font-semibold text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {errorText(error, text)}</p> : null}
                    <p className="text-xs leading-relaxed text-muted-foreground">{text("아래 버튼을 누르면 위 내용과 숙소 이용 안내에 동의하는 것으로 봐요.", "By selecting the button below, you agree to the notes above and the house guide.")}</p>
                    <Button size="lg" variant="highlight" className="booking-cta h-14 w-full text-base md:w-auto md:justify-self-start md:px-10" disabled={!ready} onClick={() => { void confirmAndPay(); }}>
                      <Lock aria-hidden="true" /> {text(`확인 및 결제 · ${won(totalKrw)} (${amount(total)})`, `Confirm and pay · ${won(totalKrw)} (${amount(total)})`)}
                    </Button>
                    {method === "wallet" && !choice.activeWallet ? <p className="text-sm text-muted-foreground">{text("결제하려면 위에서 지갑을 연결하거나 Solana Pay QR을 선택해 주세요.", "Connect a wallet above or choose Solana Pay QR to pay.")}</p> : null}
                  </div>
                </>
              )}
            </div>
            <aside className="md:order-2 md:sticky md:top-20 md:self-start" aria-label={text("예약 요약", "Booking summary")}>
              <SummaryCard listing={listing} checkIn={arrival} checkOut={departure} guests={party} addOns={addOnIds} />
            </aside>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
