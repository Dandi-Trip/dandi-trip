"use client";

import { useCallback, useEffect, useState } from "react";
import { Coins, ExternalLink, Gift, Lock, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { errorText } from "./checkout/format";
import { getPointsConfig, requestVoucher, type PointsConfig } from "./devnet-checkout";
import { useLanguage } from "./language";
import { POINTS_PER_NIGHT, VOUCHER_MAX, VOUCHER_STEP } from "./points";
import {
  getPointsBalance, pointsAccountAddress, readVouchers, saveVoucher, verifyVoucherTransaction, type VoucherRequest,
} from "./points-client";
import { explorerAddressUrl, explorerTxUrl } from "./solana";
import { sendWalletPayment, WalletSubmissionUncertain } from "./wallet";
import { WalletMenu } from "./wallet-menu";
import { useDevnetWallet } from "./wallet-session";

const won = new Intl.NumberFormat("ko-KR");

export function DandiPoints() {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button variant="outline" size="sm" className="gap-1.5 max-[500px]:px-2" aria-label={text("단디 포인트", "Dandi Points")}><Coins aria-hidden="true" /><span className="header-compact-label">{text("포인트", "Points")}</span></Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{text("단디 포인트", "Dandi Points")}</DialogTitle>
        <DialogDescription>{text(
          `부산에서 1박할 때마다 ${won.format(POINTS_PER_NIGHT)}P가 쌓여요. ${won.format(VOUCHER_STEP)}P 단위로 부산 지역화폐 동백전 교환을 신청할 수 있어요.`,
          `Earn ${won.format(POINTS_PER_NIGHT)}P for every night in Busan, then request Busan local currency (Dongbaekjeon) in ${won.format(VOUCHER_STEP)}P steps.`,
        )}</DialogDescription>
      </DialogHeader>
      {open && <PointsPanel />}
    </DialogContent>
  </Dialog>;
}

function PointsPanel() {
  const { text } = useLanguage();
  const { wallet, accounts, address } = useDevnetWallet();
  const account = accounts.find((candidate) => candidate.address === address);
  const [config, setConfig] = useState<PointsConfig>();
  const [balance, setBalance] = useState<number | null>();
  const [amount, setAmount] = useState(VOUCHER_STEP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<VoucherRequest>();
  const [history, setHistory] = useState<VoucherRequest[]>([]);

  const refresh = useCallback(async (settings: PointsConfig, owner: string) => {
    const value = await getPointsBalance(settings.pointsMint, owner);
    setBalance(value ?? null);
    return value;
  }, []);

  useEffect(() => {
    let active = true;
    setBalance(undefined);
    setLatest(undefined);
    setError("");
    setHistory(address ? readVouchers(address) : []);
    void getPointsConfig().then(async (settings) => {
      if (!active) return;
      setConfig(settings);
      if (address) await refresh(settings, address);
    }, () => { if (active) setBalance(null); });
    return () => { active = false; };
  }, [address, refresh]);

  const available = typeof balance === "number" ? Math.min(VOUCHER_MAX, Math.floor(balance / VOUCHER_STEP) * VOUCHER_STEP) : 0;
  const chosen = Math.min(Math.max(amount, VOUCHER_STEP), Math.max(available, VOUCHER_STEP));

  async function exchange() {
    if (!wallet || !account || !config) return;
    setBusy(true);
    setError("");
    setLatest(undefined);
    try {
      const { code, transaction } = await requestVoucher(account.address, chosen);
      verifyVoucherTransaction(account.address, config.feePayer, config.pointsMint, chosen, code, transaction);
      let signature: string | undefined;
      try {
        signature = await sendWalletPayment(wallet, account, transaction, config.feePayer);
      } catch (failure) {
        if (!(failure instanceof WalletSubmissionUncertain)) throw failure;
        signature = failure.signature;
      }
      const request = { code, amount: chosen, account: account.address, signature, createdAt: new Date().toISOString() };
      saveVoucher(request);
      setHistory(readVouchers(account.address));
      setLatest(request);
      setBalance((current) => typeof current === "number" ? Math.max(0, current - chosen) : current);
      window.setTimeout(() => { void refresh(config, account.address); }, 4_000);
    } catch (failure) {
      setError(errorText(failure, text));
    } finally {
      setBusy(false);
    }
  }

  if (!address) {
    return <div className="grid gap-3">
      <p className="text-sm">{text("지갑을 연결하면 쌓인 포인트를 볼 수 있어요.", "Connect your wallet to see your points.")}</p>
      <div><WalletMenu /></div>
      <PilotNotice />
    </div>;
  }

  return <div className="grid gap-4">
    <section className="grid gap-2 border border-border bg-muted p-4" aria-live="polite">
      <span className="text-sm text-muted-foreground">{text("보유 포인트", "Your points")}</span>
      <strong className="text-3xl tabular-nums">{balance === undefined ? "…" : balance === null ? "—" : `${won.format(balance)}P`}</strong>
      {typeof balance === "number" && <span className="text-sm">{text(`동백전 ${won.format(Math.floor(balance / VOUCHER_STEP) * VOUCHER_STEP)}원까지 신청할 수 있어요`, `Exchangeable for up to ₩${won.format(Math.floor(balance / VOUCHER_STEP) * VOUCHER_STEP)} in Dongbaekjeon`)}</span>}
      {balance === null && <span className="text-sm">{text("지금은 Devnet에서 잔액을 읽을 수 없어요.", "We can't read your balance from Devnet right now.")}</span>}
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="size-3.5" aria-hidden="true" />{text("다른 사람에게 보내거나 팔 수 없는 포인트예요.", "Points can't be sent to or sold to anyone else.")}</span>
      {config && <a className="inline-flex items-center gap-1 text-sm font-semibold text-primary underline underline-offset-4" href={explorerAddressUrl(pointsAccountAddress(config.pointsMint, address))} target="_blank" rel="noreferrer">
        {text("블록체인에서 포인트 확인", "View points on Devnet Explorer")}<ExternalLink className="size-3.5" aria-hidden="true" /></a>}
    </section>

    <section className="grid gap-3">
      <h3 className="font-bold">{text("동백전으로 바꾸기", "Exchange for Dongbaekjeon")}</h3>
      {available >= VOUCHER_STEP ? <>
        <div className="flex items-center gap-3">
          <Button variant="outline" size="icon" aria-label={text("1,000P 줄이기", "1,000P less")} disabled={busy || chosen <= VOUCHER_STEP} onClick={() => setAmount(chosen - VOUCHER_STEP)}><Minus /></Button>
          <span className="min-w-24 text-center text-lg font-bold tabular-nums">{won.format(chosen)}P</span>
          <Button variant="outline" size="icon" aria-label={text("1,000P 늘리기", "1,000P more")} disabled={busy || chosen >= available} onClick={() => setAmount(chosen + VOUCHER_STEP)}><Plus /></Button>
          <span className="text-sm text-muted-foreground">= {text(`동백전 ${won.format(chosen)}원`, `₩${won.format(chosen)}`)}</span>
        </div>
        <Button disabled={busy || !wallet || !account || !config} onClick={() => { void exchange(); }}><Gift />{busy ? text("지갑 승인을 기다리는 중…", "Waiting for wallet approval…") : text(`동백전 ${won.format(chosen)}원으로 바꾸기`, `Request ₩${won.format(chosen)} Dongbaekjeon`)}</Button>
      </> : <p className="text-sm text-muted-foreground">{text(
        `${won.format(VOUCHER_STEP)}P부터 바꿀 수 있어요. 숙소를 1박 예약하면 ${won.format(POINTS_PER_NIGHT)}P가 쌓여요.`,
        `You can exchange from ${won.format(VOUCHER_STEP)}P. Each night you book earns ${won.format(POINTS_PER_NIGHT)}P.`,
      )}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {latest && <div role="status" className="grid gap-1 border border-border bg-secondary p-3 text-sm text-secondary-foreground">
        <strong>{text("교환 신청을 보냈어요", "Exchange request sent")}</strong>
        <span>{text("신청 번호", "Request no.")} {latest.code} · {won.format(latest.amount)}P</span>
        {latest.signature && <a className="inline-flex items-center gap-1 font-semibold underline underline-offset-4" href={explorerTxUrl(latest.signature)} target="_blank" rel="noreferrer">
          {text("포인트 사용 기록 보기", "View the points burn")}<ExternalLink className="size-3.5" aria-hidden="true" /></a>}
      </div>}
    </section>

    {history.length > 0 && <section className="grid gap-2">
      <h3 className="font-bold">{text("교환 신청 내역", "Exchange requests")}</h3>
      <ul className="grid gap-1.5 text-sm">
        {history.map((item) => <li key={item.code} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-1.5">
          <span>{item.code} · {won.format(item.amount)}P</span>
          <span className="flex items-center gap-2 text-muted-foreground">{text("지급 대기", "Awaiting issue")}
            {item.signature && <a className="inline-flex items-center gap-1 text-primary underline underline-offset-4" href={explorerTxUrl(item.signature)} target="_blank" rel="noreferrer">{text("기록", "Record")}<ExternalLink className="size-3" aria-hidden="true" /></a>}
          </span>
        </li>)}
      </ul>
    </section>}
    <PilotNotice />
  </div>;
}

function PilotNotice() {
  const { text } = useLanguage();
  return <p className="border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">{text(
    "시범 기능이에요. 실제 동백전 지급은 부산시·동백전 운영사와 협약한 뒤 시작돼요. 지금은 교환 신청과 포인트 사용만 Solana Devnet에 기록돼요.",
    "Pilot feature. Actual Dongbaekjeon issuance starts only after an agreement with Busan City and its operator. For now, requests and point burns are recorded on Solana Devnet.",
  )}</p>;
}
