"use client";

// Devnet DUSD faucet as a Solana Pay QR: scan with a phone wallet, approve once, and the faucet
// wallet sends DUSD and pays the network fee. No address typing or wallet connection.
import { useEffect, useState } from "react";
import { CheckCircle2, Droplets, ExternalLink, LoaderCircle } from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { newOrderReference } from "./devnet-checkout";
import { useLanguage } from "./language";
import { explorerTxUrl, findReferenceSignature, recentDevnetBlockhash } from "./solana";

const faucetParameter = "faucet";

function FaucetQr() {
  const { text } = useLanguage();
  const [reference] = useState(() => newOrderReference());
  const [payUrl, setPayUrl] = useState<string>();
  const [image, setImage] = useState<string>();
  const [amount, setAmount] = useState<number>();
  const [signature, setSignature] = useState<string>();

  useEffect(() => {
    const url = `solana:${new URL(`/api/devnet/faucet/pay/${reference}`, window.location.origin)}`;
    let active = true;
    setPayUrl(url);
    void import("qrcode").then(({ default: qr }) => qr.toDataURL(url, { width: 256, margin: 4, errorCorrectionLevel: "M" }))
      .then((data) => { if (active) setImage(data); }, () => undefined);
    void fetch("/api/devnet/config", { cache: "no-store" }).then((response) => response.json())
      .then((config: { faucetAmount?: unknown }) => { if (active && typeof config.faucetAmount === "number") setAmount(config.faucetAmount); }, () => undefined);
    return () => { active = false; };
  }, [reference]);

  // Keeps a fresh blockhash on the Worker so the scanning wallet gets a transaction it can still submit.
  useEffect(() => {
    if (signature) return;
    const relay = () => void recentDevnetBlockhash().then((recent) => recent.blockhash ? fetch("/api/devnet/blockhash", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(recent),
    }) : undefined).catch(() => undefined);
    relay();
    const timer = window.setInterval(relay, 20_000);
    return () => window.clearInterval(timer);
  }, [signature]);

  // Watches Devnet for the transfer that carries this QR's reference.
  useEffect(() => {
    if (signature) return;
    let active = true;
    const timer = window.setInterval(() => {
      void findReferenceSignature(reference).then((found) => { if (active && found) setSignature(found); });
    }, 4_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [reference, signature]);

  const dusd = amount ? `${amount} DUSD` : "DUSD";
  if (signature) {
    return <section className="grid justify-items-center gap-3 border border-border p-4 text-center" role="status">
      <CheckCircle2 className="size-8 text-primary" aria-hidden="true" />
      <p className="font-semibold">{text(`${dusd}를 받았어요`, `You received ${dusd}`)}</p>
      <a className="inline-flex items-center gap-1 text-sm font-semibold text-primary underline underline-offset-4" href={explorerTxUrl(signature)} target="_blank" rel="noreferrer">
        {text("Solana Explorer에서 보기", "View on Solana Explorer")} <ExternalLink className="size-3.5" aria-hidden="true" />
      </a>
    </section>;
  }
  return <section className="grid justify-items-center gap-3 border border-border p-4 text-center">
    <h3 className="text-base font-semibold">Solana Pay QR</h3>
    <p className="text-sm leading-relaxed text-muted-foreground">{text(
      `휴대폰 지갑(Phantom 등)으로 QR을 찍고 승인하면 ${dusd}가 들어와요. 수수료는 단디트립이 내요.`,
      `Scan with a phone wallet such as Phantom and approve to receive ${dusd}. Dandi Trip pays the fee.`,
    )}</p>
    <div className="grid size-44 place-items-center bg-white">
      {image ? <Image src={image} alt={text("DUSD 받기 Solana Pay QR", "Solana Pay QR to receive DUSD")} width={176} height={176} unoptimized />
        : <LoaderCircle className="size-5 text-black motion-safe:animate-spin" aria-label={text("QR 준비 중", "Preparing the QR code")} />}
    </div>
    {payUrl ? <Button asChild variant="outline" className="w-full"><a href={payUrl}><ExternalLink aria-hidden="true" /> {text("이 휴대폰의 지갑 앱 열기", "Open the wallet app on this phone")}</a></Button> : null}
    <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status"><LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />{text("승인을 기다리고 있어요. 들어오면 이 화면이 바뀌어요.", "Waiting for approval. This screen updates when the tokens arrive.")}</p>
    <p className="text-xs text-muted-foreground">{text("지갑 하나당 하루 1번 받을 수 있어요.", "One claim per wallet per day.")}</p>
  </section>;
}

export function DevnetFaucet() {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get(faucetParameter) === "1") setOpen(true);
  }, []);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has(faucetParameter)) {
      url.searchParams.delete(faucetParameter);
      window.history.replaceState(null, "", url);
    }
  }

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild>
      <Button variant="outline" size="sm" className="header-faucet gap-1.5 max-[500px]:px-2"><Droplets />Faucet</Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{text("Devnet 토큰 받기", "Get Devnet tokens")}</DialogTitle>
        <DialogDescription>{text("예약 결제에 쓸 DUSD 테스트 토큰을 Solana Pay QR로 받아요.", "Get DUSD test tokens for a demo booking with a Solana Pay QR.")}</DialogDescription>
      </DialogHeader>
      {open ? <FaucetQr /> : null}
    </DialogContent>
  </Dialog>;
}
