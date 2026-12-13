"use client";

// Host and partner settlement preview for the latest booking in this browser (or a sample booking).
// Rates and the KRW payout option are a simulation; nothing is paid out from this screen.
import { Banknote, Info, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { PAYEES, settlement, type AddOnId } from "@/features/add-ons";
import { bookingCode, bookingName, won } from "@/features/checkout/format";
import { MethodOption } from "@/features/checkout/wallet-choice";
import { getBookingIds, getReservation, type Reservation } from "@/features/checkout-service";
import { useLanguage } from "@/features/language";
import { listings } from "@/features/listings";

type Basis = { listingId: string; nights: number; ids: AddOnId[]; order?: Reservation };

const SAMPLE: Basis = { listingId: "gwangan-window", nights: 2, ids: ["pickup"] };

async function latestBooking(): Promise<Basis | undefined> {
  const orders: Reservation[] = [];
  for (const id of getBookingIds()) {
    const order = await getReservation(id, "ko").catch(() => undefined);
    if (order?.status === "confirmed") orders.push(order);
  }
  orders.sort((a, b) => Number(Boolean(b.addOns)) - Number(Boolean(a.addOns)) || b.createdAt.localeCompare(a.createdAt));
  const order = orders[0];
  return order ? { listingId: order.listingId, nights: order.nights, ids: order.addOns?.ids ?? [], order } : undefined;
}

export function HostSettlement() {
  const { language, text } = useLanguage();
  const [basis, setBasis] = useState<Basis>(SAMPLE);
  const [payout, setPayout] = useState<"wallet" | "krw">("wallet");

  useEffect(() => {
    let active = true;
    void latestBooking().then((found) => { if (active && found) setBasis(found); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const listing = listings.find(({ id }) => id === basis.listingId) ?? listings[0];
  const stayKrw = listing.krw * basis.nights;
  const { rows, platform, stayOnly, total } = settlement(stayKrw, basis.ids);
  const growth = stayOnly > 0 ? Math.round(((platform - stayOnly) / stayOnly) * 100) : 0;
  const name = bookingName(listing.id, language, text);

  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-4 py-8 sm:px-6 md:py-12">
      <header className="grid gap-2">
        <span className="w-fit bg-secondary px-2 py-1 text-xs font-semibold text-secondary-foreground">{text("호스트 · 파트너 · 데모", "Hosts and partners · demo")}</span>
        <h1 className="text-3xl font-bold tracking-tight">{text("정산 예정 내역", "Upcoming payouts")}</h1>
        <p className="text-muted-foreground">
          {basis.order
            ? text(`${name} · ${basis.nights}박 · ${bookingCode(basis.order.id)} · 총 ${won(total)} 결제 건 기준`, `${name} · ${basis.nights} nights · ${bookingCode(basis.order.id)} · ${won(total)} booking`)
            : text(`예시 예약 기준: ${name} ${basis.nights}박 + 공항 픽업 · 총 ${won(total)}`, `Sample booking: ${name}, ${basis.nights} nights + airport pickup · ${won(total)}`)}
        </p>
      </header>

      <div className="overflow-x-auto border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr><th className="p-3 font-semibold">{text("받는 곳", "Payee")}</th><th className="p-3 text-right font-semibold">{text("거래금액", "Gross")}</th><th className="p-3 text-right font-semibold">{text("수수료", "Fee")}</th><th className="p-3 text-right font-semibold">{text("정산 예정액", "Payout")}</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.payee}>
                <td className="p-3 font-semibold">{text(PAYEES[row.payee].ko, PAYEES[row.payee].en)}</td>
                <td className="p-3 text-right tabular-nums">{won(row.gross)}</td>
                <td className="p-3 text-right tabular-nums">{Math.round(PAYEES[row.payee].rate * 100)}%</td>
                <td className="p-3 text-right font-bold tabular-nums">{won(row.net)}</td>
              </tr>
            ))}
            <tr className="bg-secondary text-secondary-foreground">
              <td className="p-3 font-bold">{text("단디트립 매출", "Dandi Trip revenue")}</td>
              <td className="p-3" /><td className="p-3" />
              <td className="p-3 text-right font-bold tabular-nums">{won(platform)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {basis.ids.length > 0 ? (
        <p className="border-l-4 border-primary bg-card p-4 text-sm leading-relaxed">
          {text(
            `숙박만 판매하면 플랫폼 매출은 ${won(stayOnly)}이에요. 부가서비스를 함께 팔면 ${won(platform)}으로 약 ${growth}% 늘어나요.`,
            `Selling only the stay earns ${won(stayOnly)}. Adding services raises it to ${won(platform)}, about ${growth}% more.`,
          )}
        </p>
      ) : null}

      <section className="grid gap-3" aria-labelledby="payout-title">
        <h2 id="payout-title" className="text-xl font-bold">{text("정산 방식", "Payout method")}</h2>
        <div role="radiogroup" aria-labelledby="payout-title" className="grid gap-3">
          <MethodOption selected={payout === "wallet"} onSelect={() => setPayout("wallet")} icon={<Wallet className="size-5" aria-hidden="true" />}
            title={text("USDC 지갑 정산", "USDC wallet payout")} detail={text("스테이블코인으로 지갑에 바로 정산해요. Devnet 시연은 DUSD로 보여드려요.", "Paid straight to a wallet in stablecoins. The Devnet demo uses DUSD.")} />
          <MethodOption selected={payout === "krw"} onSelect={() => setPayout("krw")} icon={<Banknote className="size-5" aria-hidden="true" />}
            title={text("원화 계좌 정산", "KRW bank payout")} detail={text("제휴 예정 사업자를 통해 원화로 입금해요. 지금은 시뮬레이션이에요.", "Paid in KRW through a planned licensed partner. Simulation only for now.")}>
            <p className="bg-secondary p-3 text-sm text-secondary-foreground">{text("시뮬레이션: 정산일에 원화로 환전해 등록 계좌로 입금돼요.", "Simulation: converted to KRW and sent to the registered account on payout day.")}</p>
          </MethodOption>
        </div>
      </section>

      <p className="flex items-start gap-2 text-xs text-muted-foreground"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{text("위 금액은 환전비용 차감 전이에요. 수수료율은 시연용 예시예요.", "Amounts are before conversion costs. Fee rates are demo examples.")}</p>
    </main>
  );
}
