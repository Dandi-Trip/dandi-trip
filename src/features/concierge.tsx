"use client";

// Digital concierge demo: pick a service, send a request, see a partner quote, then the payment screen.
// Quotes and partner replies are preset demo data; no order is placed with a real partner.
import { ArrowLeft, Check, LoaderCircle, Lock, Send, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { amount, shortAddress, won } from "@/features/checkout/format";
import { getDevnetCheckoutConfig } from "@/features/devnet-checkout";
import { krwToDusd, KRW_PER_DUSD } from "@/features/dusd";
import { useLanguage } from "@/features/language";

type Service = {
  id: string; icon: string; ko: string; en: string; koDetail: string; enDetail: string;
  koRequest: string; enRequest: string;
  partner: [string, string]; eta: [string, string];
  lines: { ko: string; en: string; krw: number }[];
};

const SERVICES: Service[] = [
  {
    id: "food", icon: "🍗", ko: "음식 주문", en: "Food delivery", koDetail: "한국 음식 배달", enDetail: "Korean food delivered",
    koRequest: "숙소로 치킨 2마리 배달해 주세요. 양념 1, 후라이드 1이요.", enRequest: "Please deliver two fried chickens to my stay: one spicy, one original.",
    partner: ["광안 치킨 · 배달 대행", "Gwangan Chicken · delivery partner"], eta: ["약 50분", "About 50 min"],
    lines: [{ ko: "치킨 2마리", en: "2 fried chickens", krw: 42_000 }, { ko: "배달·주문 대행", en: "Delivery and ordering", krw: 5_000 }],
  },
  {
    id: "shopping", icon: "🛍️", ko: "쇼핑 대행", en: "Shopping", koDetail: "국내 쇼핑몰 구매 지원", enDetail: "Buy from Korean online stores",
    koRequest: "쿠팡에서 선크림 2개 주문해서 숙소로 받아 주세요.", enRequest: "Please order two sunscreens on Coupang and have them delivered to my stay.",
    partner: ["단디 쇼핑 대행", "Dandi shopping desk"], eta: ["내일 오전 도착", "Arrives tomorrow morning"],
    lines: [{ ko: "선크림 2개", en: "2 sunscreens", krw: 32_000 }, { ko: "구매 대행", en: "Purchase service", krw: 5_000 }],
  },
  {
    id: "ticketing", icon: "🎫", ko: "티케팅", en: "Tickets", koDetail: "공연·관광지 예약", enDetail: "Shows and attractions",
    koRequest: "내일 오후 해운대 전망대 입장권 4장 예약해 주세요.", enRequest: "Please book four observatory tickets in Haeundae for tomorrow afternoon.",
    partner: ["부산 티켓 데스크", "Busan ticket desk"], eta: ["10분 안에 확정", "Confirmed within 10 min"],
    lines: [{ ko: "입장권 4장", en: "4 tickets", krw: 108_000 }, { ko: "예약 대행", en: "Booking service", krw: 6_000 }],
  },
  {
    id: "laundry", icon: "🧺", ko: "세탁 서비스", en: "Laundry", koDetail: "세탁물 수거 및 배송", enDetail: "Pickup and delivery",
    koRequest: "세탁물 한 봉지 수거해서 내일 오후까지 숙소로 보내 주세요.", enRequest: "Please pick up one bag of laundry and return it to my stay by tomorrow afternoon.",
    partner: ["광안 런드리", "Gwangan Laundry"], eta: ["내일 오후 배송", "Back tomorrow afternoon"],
    lines: [{ ko: "세탁 1봉지 (수거·배송 포함)", en: "1 laundry bag, pickup and delivery", krw: 15_000 }],
  },
  {
    id: "transport", icon: "🚕", ko: "이동 서비스", en: "Rides", koDetail: "공항 픽업·샌딩", enDetail: "Airport pickup and drop-off",
    koRequest: "체크아웃 날 오전 11시에 숙소에서 김해공항까지 4명, 캐리어 4개예요.", enRequest: "Check-out day, 11 AM, from my stay to Gimhae Airport. 4 people, 4 suitcases.",
    partner: ["부산 공항 밴", "Busan Airport Van"], eta: ["배차 확정", "Ride confirmed"],
    lines: [{ ko: "숙소 → 김해공항 샌딩", en: "Stay → Gimhae Airport drop-off", krw: 79_000 }],
  },
  {
    id: "custom", icon: "💬", ko: "직접 요청", en: "Ask anything", koDetail: "원하는 서비스 요청", enDetail: "Request any service",
    koRequest: "자갈치시장에서 회 뜨는 곳 예약하고, 한국어 통역 2시간 부탁해요.", enRequest: "Book a seafood spot at Jagalchi Market and a Korean interpreter for 2 hours.",
    partner: ["단디 컨시어지", "Dandi Concierge"], eta: ["30분 안에 연락", "We'll reply within 30 min"],
    lines: [{ ko: "통역 2시간", en: "Interpreter, 2 hours", krw: 60_000 }, { ko: "예약 대행", en: "Booking service", krw: 10_000 }],
  },
];

type Step = "select" | "request" | "quoting" | "quote" | "pay" | "done";

export function Concierge() {
  const { text } = useLanguage();
  const [service, setService] = useState<Service>();
  const [request, setRequest] = useState("");
  const [step, setStep] = useState<Step>("select");
  const [wallet, setWallet] = useState<string>();
  const total = service?.lines.reduce((sum, line) => sum + line.krw, 0) ?? 0;

  useEffect(() => {
    let active = true;
    void getDevnetCheckoutConfig().then(({ concierge }) => { if (active) setWallet(concierge); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (step !== "quoting") return;
    const timer = window.setTimeout(() => setStep("quote"), 1_400);
    return () => window.clearTimeout(timer);
  }, [step]);

  function choose(next: Service) {
    setService(next);
    setRequest(text(next.koRequest, next.enRequest));
    setStep("request");
  }

  function back() {
    if (step === "request" || step === "done") { setService(undefined); setStep("select"); }
    else if (step === "quote") setStep("request");
    else if (step === "pay") setStep("quote");
  }

  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-4 py-8 sm:px-6 md:py-12">
      <header className="grid gap-2">
        <span className="inline-flex w-fit items-center gap-1 bg-secondary px-2 py-1 text-xs font-semibold text-secondary-foreground"><Sparkles className="size-3.5" aria-hidden="true" />{text("디지털 컨시어지 · 데모", "Digital concierge · demo")}</span>
        <h1 className="text-3xl font-bold tracking-tight">{text("단디 해주세요", "Dandi, help me")}</h1>
        <p className="text-muted-foreground">{text("한국 앱 가입, 본인인증, 결제가 어려운 일은 단디가 대신 해요.", "Korean apps, ID checks and payments are hard. Dandi handles them for you.")}</p>
      </header>

      {step !== "select" ? (
        <Button variant="ghost" className="w-fit" onClick={back} disabled={step === "quoting"}><ArrowLeft aria-hidden="true" />{text("뒤로", "Back")}</Button>
      ) : null}

      {step === "select" ? (
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label={text("서비스 선택", "Choose a service")}>
          {SERVICES.map((item) => (
            <button key={item.id} type="button" onClick={() => choose(item)}
              className="grid gap-2 border border-border bg-card p-4 text-left transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/55">
              <span className="text-3xl" aria-hidden="true">{item.icon}</span>
              <span className="font-bold">{text(item.ko, item.en)}</span>
              <span className="text-sm text-muted-foreground">{text(item.koDetail, item.enDetail)}</span>
            </button>
          ))}
        </section>
      ) : null}

      {service && step === "request" ? (
        <section className="grid gap-4 border border-border bg-card p-5">
          <h2 className="text-xl font-bold">{service.icon} {text(service.ko, service.en)} {text("요청", "request")}</h2>
          <label className="grid gap-2 text-sm font-semibold">{text("무엇을 도와드릴까요?", "What do you need?")}
            <textarea value={request} onChange={(event) => setRequest(event.target.value)} rows={4}
              className="border border-border bg-background p-3 text-base font-normal outline-none focus-visible:ring-3 focus-visible:ring-ring/55" />
          </label>
          <Button size="lg" variant="highlight" disabled={!request.trim()} onClick={() => setStep("quoting")}><Send aria-hidden="true" />{text("요청 보내기", "Send request")}</Button>
        </section>
      ) : null}

      {service && step === "quoting" ? (
        <section className="grid justify-items-center gap-3 border border-border bg-card p-8 text-center" aria-live="polite">
          <LoaderCircle className="size-8 animate-spin text-primary" aria-hidden="true" />
          <p className="font-semibold">{text("제휴 업체에 요청을 전달하고 견적을 받고 있어요", "Sending your request to partners and collecting a quote")}</p>
        </section>
      ) : null}

      {service && (step === "quote" || step === "pay") ? (
        <section className="grid gap-4 border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><h2 className="text-xl font-bold">{text("견적이 도착했어요", "Your quote is ready")}</h2>
              <p className="text-sm text-muted-foreground">{text(service.partner[0], service.partner[1])} · {text(service.eta[0], service.eta[1])}</p></div>
            <span className="bg-secondary px-2 py-1 text-xs font-semibold text-secondary-foreground">{text("데모 견적", "Demo quote")}</span>
          </div>
          <p className="border-l-2 border-primary pl-3 text-sm text-muted-foreground">{request}</p>
          <dl className="grid gap-2 text-sm">
            {service.lines.map((line) => <div key={line.ko} className="flex justify-between gap-3"><dt>{text(line.ko, line.en)}</dt><dd className="tabular-nums">{won(line.krw)}</dd></div>)}
            <div className="flex justify-between gap-3 border-t border-border pt-3 text-base font-bold"><dt>{text("합계", "Total")}</dt><dd className="tabular-nums">{won(total)}</dd></div>
          </dl>
          {step === "quote" ? <Button size="lg" variant="highlight" onClick={() => setStep("pay")}><Check aria-hidden="true" />{text("견적 수락하고 결제하기", "Accept and pay")}</Button> : null}
        </section>
      ) : null}

      {service && step === "pay" ? (
        <section className="grid gap-4 border border-primary bg-card p-5 shadow-[inset_0_0_0_1px_var(--primary)]">
          <h2 className="text-xl font-bold">{text("결제", "Payment")}</h2>
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between gap-3"><dt>{text("결제 금액", "Amount")}</dt><dd className="font-bold tabular-nums">{won(total)}</dd></div>
            <div className="flex justify-between gap-3"><dt>{text("Solana Pay 결제", "Solana Pay")}</dt><dd className="font-semibold text-primary tabular-nums">{amount(krwToDusd(total))}</dd></div>
            <div className="flex justify-between gap-3"><dt>{text("받는 곳", "Paid to")}</dt><dd>{text("단디 컨시어지 정산 지갑", "Dandi concierge wallet")}{wallet ? ` · ${shortAddress(wallet)}` : ""}</dd></div>
            <div className="flex justify-between gap-3"><dt>{text("네트워크 수수료", "Network fee")}</dt><dd>{text("0원 · 단디트립 부담", "₩0 · covered by Dandi Trip")}</dd></div>
          </dl>
          <p className="text-xs text-muted-foreground">{text(`시연용 고정환율 1 DUSD = ${KRW_PER_DUSD.toLocaleString("ko-KR")}원 · 숙소 결제와 같은 Solana Pay 흐름으로 결제해요.`, `Demo fixed rate: 1 DUSD = ₩${KRW_PER_DUSD.toLocaleString("en-US")} · Paid with the same Solana Pay flow as stays.`)}</p>
          <Button size="lg" variant="highlight" onClick={() => setStep("done")}><Lock aria-hidden="true" />{text(`결제하기 (데모) · ${won(total)}`, `Pay (demo) · ${won(total)}`)}</Button>
        </section>
      ) : null}

      {service && step === "done" ? (
        <section className="grid justify-items-center gap-3 border border-border bg-card p-8 text-center">
          <span className="grid size-14 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="size-7" strokeWidth={3} aria-hidden="true" /></span>
          <h2 className="text-xl font-bold">{text("요청이 접수됐어요", "Request received")}</h2>
          <p className="text-sm text-muted-foreground">{text(`${service.partner[0]}에서 진행 상황을 알려드릴게요. (데모 화면이에요)`, `${service.partner[1]} will keep you posted. (This is a demo screen.)`)}</p>
          <Button variant="outline" onClick={back}>{text("다른 요청 하기", "Make another request")}</Button>
        </section>
      ) : null}
    </main>
  );
}
