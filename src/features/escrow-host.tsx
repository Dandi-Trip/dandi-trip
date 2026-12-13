"use client";

import { useCallback, useEffect, useState } from "react";
import { Connection, PublicKey } from "@solana/web3.js";
import { ExternalLink, LoaderCircle, ReceiptText, ShieldCheck, Store } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { decodeEscrowState, deriveEscrowAddress } from "@/lib/escrow-instructions";
import { getBookingIds, getReservation, getEscrowCapability, type Reservation } from "@/features/checkout-service";
import { toUnits } from "@/features/dusd";
import { listings, translateListing } from "@/features/listings";
import { useLanguage } from "@/features/language";
import { DEVNET_RPC, recentDevnetBlockhash, sendSignedDevnetTransaction } from "@/features/solana";

type HostOrder = Reservation & { sponsoredId: string; escrowAddress: string; escrowProgram: string; capability: string };
type ChainState = ReturnType<typeof decodeEscrowState> | null;
type Action = "checkin" | "cancel" | "settle";

const connection = new Connection(DEVNET_RPC, { commitment: "finalized", confirmTransactionInitialTimeout: 20_000 });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function explorer(address: string) {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}?cluster=devnet`;
}

export function EscrowHost() {
  const { language, text } = useLanguage();
  const [open, setOpen] = useState(false);
  const [orders, setOrders] = useState<HostOrder[] | undefined>();
  const [chain, setChain] = useState<Record<string, ChainState>>({});
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<string>();
  const [pendingSignatures, setPendingSignatures] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setProblem("");
    try {
      const saved = await Promise.all(getBookingIds().map(async (id) => {
        const booking = await getReservation(id, language);
        const escrow = booking.sponsored?.mode === "escrow" ? booking.sponsored.escrow : undefined;
        const capability = getEscrowCapability(id);
        return escrow && booking.sponsored && capability ? { ...booking, sponsoredId: booking.sponsored.id, escrowAddress: escrow.address, escrowProgram: escrow.program, capability } : undefined;
      }));
      setOrders(saved.filter((order): order is HostOrder => Boolean(order)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    } catch {
      setProblem(text("이 브라우저의 예약을 읽지 못했어요. 다시 불러와 주세요.", "Couldn't read bookings saved in this browser. Reload and try again."));
      setOrders(undefined);
    }
  }, [language, text]);

  useEffect(() => { if (open) void load(); }, [open, load]);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  const refreshChain = useCallback(async (current: HostOrder[]) => {
    const next: Record<string, ChainState> = {};
    let failed = false;
    await Promise.all(current.map(async (order) => {
      try {
        const address = new PublicKey(order.escrowAddress);
        const account = await connection.getAccountInfo(address, "finalized");
        if (!account) { next[order.id] = null; return; }
        if (account.owner.toBase58() !== order.escrowProgram) throw new Error("Account owner mismatch");
        const state = decodeEscrowState(account.data);
        const program = new PublicKey(order.escrowProgram);
        const sponsor = new PublicKey(order.sponsored?.feePayer ?? "");
        const reference = new PublicKey(order.reference);
        if (!state || deriveEscrowAddress(program, sponsor, reference).toBase58() !== order.escrowAddress ||
          state.reference.toBase58() !== order.reference || state.sponsor.toBase58() !== order.sponsored?.feePayer ||
          state.merchant.toBase58() !== order.sponsored?.recipient || state.mint.toBase58() !== order.sponsored?.mint ||
          state.units !== BigInt(toUnits(order.total))) {
          throw new Error("Escrow does not match this booking");
        }
        next[order.id] = state;
      } catch {
        failed = true;
      }
    }));
    setChain((previous) => ({ ...previous, ...next }));
    if (failed) setProblem(text("일부 Devnet 상태를 불러오지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.", "Some Devnet states couldn't be loaded. Check the network and retry."));
  }, [text]);

  useEffect(() => {
    if (!open || !orders?.length) return;
    let active = true;
    const poll = async () => { if (active) await refreshChain(orders); };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [open, orders, refreshChain]);

  async function act(order: HostOrder, action: Action) {
    setBusy(`${order.id}:${action}`);
    setProblem("");
    try {
      const recent = await recentDevnetBlockhash();
      const response = await fetch(`/api/devnet/escrow/${encodeURIComponent(order.sponsoredId)}`, {
        method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, hostCapability: order.capability, ...recent }),
      });
      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok || !isRecord(payload) || typeof payload.transaction !== "string") {
        throw new Error(text("요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.", "The request couldn't be processed. Try again shortly."));
      }
      if (typeof payload.signature === "string") setPendingSignatures((previous) => ({ ...previous, [order.id]: payload.signature as string }));
      await sendSignedDevnetTransaction(payload.transaction);
      // Keep showing the pending state until the account read observes finalized state.
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
      if (orders) await refreshChain(orders);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : text("Devnet 요청에 실패했어요.", "The Devnet request failed."));
    } finally {
      setBusy(undefined);
    }
  }

  return <>
    <Button className="fixed z-40 bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 shadow-lg md:right-6" onClick={() => setOpen(true)} aria-label={text("호스트 예약 관리 열기", "Open host booking manager")}>
      <Store aria-hidden="true" />{text("호스트", "Host")}
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{text("호스트 예약 관리", "Host bookings")}</DialogTitle>
          <DialogDescription>{text("이 브라우저에서 만든 Devnet 에스크로 예약을 관리해요.", "Manage Devnet escrow bookings created in this browser.")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Button asChild variant="highlight"><Link href="/host/" onClick={() => setOpen(false)}><ReceiptText aria-hidden="true" />{text("정산 예정 내역 보기", "View upcoming payouts")}</Link></Button>
          <p className="flex items-start gap-2 border border-border bg-secondary p-3 text-sm text-secondary-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{text("체크인은 시연용 호스트 동작이에요. 정산은 온체인 체크인 후 30초가 지나면 가능해요.", "Check-in is a demo host action. Settlement unlocks 30 seconds after on-chain check-in.")}</p>
          {problem ? <p className="border border-destructive/40 p-3 text-sm text-destructive" role="alert">{problem}</p> : null}
          {orders === undefined ? <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />{text("예약을 불러오고 있어요.", "Loading bookings.")}</p> : null}
          {orders?.length === 0 ? <div className="border border-dashed border-border p-6 text-center"><p className="font-semibold">{text("호스트 관리 예약이 없어요", "No host bookings yet")}</p><p className="mt-1 text-sm text-muted-foreground">{text("이 브라우저에서 Devnet 에스크로 예약을 만들면 여기에 표시돼요.", "Create a Devnet escrow booking in this browser and it will appear here.")}</p></div> : null}
          {orders?.map((order) => {
            const state = chain[order.id];
            const status = state?.status;
            const seconds = state?.status === "checked-in" ? Math.max(0, Math.ceil((state.releaseAt * 1000 - now) / 1000)) : undefined;
            const listing = listings.find((item) => item.id === order.listingId);
            const name = listing ? translateListing(listing, language).name : text("숙소 예약", "Stay booking");
            const pending = busy?.startsWith(`${order.id}:`) ?? false;
            const pendingSignature = pendingSignatures[order.id];
            const label = status === "funded" ? text("결제 완료 · 체크인 전", "Paid · awaiting check-in") : status === "checked-in" ? text("체크인 완료", "Checked in") : status === "cancelled" ? text("취소 및 환불 완료", "Cancelled and refunded") : status === "settled" ? text("정산 완료", "Settled") : chain[order.id] === null ? text("온체인 에스크로를 찾지 못했어요", "On-chain escrow not found") : text("Devnet 상태 확인 중", "Checking Devnet status");
            return <article key={order.id} className="grid gap-3 border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h3 className="font-semibold">{name}</h3><p className="mt-1 text-sm text-muted-foreground">{order.checkIn} – {order.checkOut} · {order.guests} {text("명", "guests")} · {order.total.toFixed(2)} USDC</p></div>
                <span className="bg-secondary px-2 py-1 text-xs font-semibold text-secondary-foreground">{label}</span>
              </div>
              {status === "checked-in" ? <p className="text-sm" role="timer" aria-live="polite">{seconds && seconds > 0 ? text(`정산 가능까지 ${seconds}초`, `${seconds} seconds until settlement`) : text("정산을 진행할 수 있어요.", "Settlement is ready.")}</p> : null}
              {pendingSignature && status !== "checked-in" && status !== "cancelled" && status !== "settled" ? <p className="text-sm text-muted-foreground" role="status">{text("체인 최종 확정을 기다리고 있어요.", "Waiting for final confirmation on chain.")} <a className="underline underline-offset-4" href={`https://explorer.solana.com/tx/${encodeURIComponent(pendingSignature)}?cluster=devnet`} target="_blank" rel="noreferrer">{text("거래 보기", "View transaction")}</a></p> : null}
              <div className="flex flex-wrap gap-2">
                {status === "funded" ? <>
                  <Button size="sm" disabled={pending} onClick={() => void act(order, "checkin")}>{pending ? <LoaderCircle className="animate-spin" /> : null}{text("체크인 처리 (데모)", "Check in (demo)")}</Button>
                  <Button size="sm" variant="outline" disabled={pending} onClick={() => void act(order, "cancel")}>{text("취소 및 환불", "Cancel and refund")}</Button>
                </> : null}
                {status === "checked-in" && seconds === 0 ? <Button size="sm" disabled={pending} onClick={() => void act(order, "settle")}>{pending ? <LoaderCircle className="animate-spin" /> : null}{text("정산", "Settle")}</Button> : null}
                <a className="inline-flex h-9 items-center gap-1 border border-border px-3 text-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/55" href={explorer(order.escrowAddress)} target="_blank" rel="noreferrer">{text("Devnet 계정", "Devnet account")}<ExternalLink className="size-3.5" aria-hidden="true" /></a>
              </div>
            </article>;
          })}
          <Button variant="outline" onClick={() => { void load(); }}>{text("예약 다시 불러오기", "Reload bookings")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
