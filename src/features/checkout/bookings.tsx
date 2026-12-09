"use client";

// My bookings: the list of bookings saved in this browser, receipts, and resuming an unpaid booking.
import { ArrowLeft, ChevronRight, LoaderCircle, Lock, ReceiptText } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getBookingIds, getReservation, getSavedSignature, isPaymentUncertain, ReservationError, type Reservation } from "@/features/checkout-service";
import { useLanguage } from "@/features/language";
import { listings } from "@/features/listings";
import { amount, bookingCode, bookingName, STATUS, stayDates } from "./format";
import { PaymentProgress } from "./payment-progress";
import { ReceiptView } from "./receipt";
import { PaymentMethods, type PayMethod, useWalletChoice } from "./wallet-choice";

// Resumes an unpaid booking from My bookings with the same payment flow as checkout.
function ResumePayment({ order, onUpdate, onBack }: { order: Reservation; onUpdate: (order: Reservation) => void; onBack: () => void }) {
  const { text } = useLanguage();
  const choice = useWalletChoice();
  const [method, setMethod] = useState<PayMethod>("wallet");
  const [started, setStarted] = useState(() => order.status !== "pending" || Boolean(
    order.paymentObserved || getSavedSignature(order.id) || isPaymentUncertain(order.id),
  ));

  if (started) {
    return <PaymentProgress order={order} method={method} choice={choice} onUpdate={onUpdate}
      onBack={() => (order.status === "pending" ? setStarted(false) : onBack())} />;
  }

  return (
    <section className="grid gap-4" aria-labelledby="method-title">
      <h3 id="method-title" className="font-bold">{text("결제 수단", "Pay with")}</h3>
      <PaymentMethods method={method} onChange={setMethod} choice={choice} />
      <Button variant="highlight" disabled={method === "wallet" && !(choice.activeWallet && choice.account)} onClick={() => setStarted(true)}>
        <Lock aria-hidden="true" /> {text(`결제 계속하기 · ${amount(order.total)}`, `Continue to pay · ${amount(order.total)}`)}
      </Button>
    </section>
  );
}

const BADGE = {
  confirmed: "bg-primary text-primary-foreground",
  pending: "bg-highlight text-highlight-foreground",
  expired: "bg-muted text-muted-foreground",
} satisfies Record<Reservation["status"], string>;

function BookingHistory() {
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
          : <ResumePayment key={selected.id} order={selected} onUpdate={updateOrder} onBack={() => setSelectedId(undefined)} />}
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
                    <span className="text-xs text-muted-foreground">{bookingCode(order.id)} · {amount(order.total)}</span>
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
      <DialogContent>{open ? <BookingHistory /> : null}</DialogContent>
    </Dialog>
  );
}
