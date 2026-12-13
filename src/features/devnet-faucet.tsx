"use client";

import { useEffect, useState } from "react";
import { Droplets, ExternalLink, QrCode } from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useLanguage } from "./language";

function FaucetClaimQr() {
  const { text } = useLanguage();
  const [claimId, setClaimId] = useState("");
  const [walletUrl, setWalletUrl] = useState("");
  const [image, setImage] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => setClaimId(crypto.randomUUID()), []);

  useEffect(() => {
    if (!claimId) return;
    const endpoint = new URL(`/api/devnet/faucet/pay?claimId=${claimId}`, window.location.origin);
    const wallet = endpoint.protocol === "https:" ? `solana:${endpoint}` : "";
    let active = true;
    setImage(undefined);
    setFailed(false);
    setWalletUrl(wallet);
    if (!wallet) return;
    void import("qrcode").then(({ default: qr }) => qr.toDataURL(wallet, { width: 320, margin: 4, errorCorrectionLevel: "M" })).then(
      (dataUrl) => { if (active) setImage(dataUrl); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [claimId]);

  return (
    <section className="grid justify-items-center gap-3 border border-border bg-muted p-4 text-center" aria-label={text("Solana Pay로 Faucet 받기", "Claim faucet with Solana Pay")}>
      <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">{text("휴대폰 지갑으로 QR을 스캔하고 전송을 승인해 주세요. 사이트에 지갑을 연결할 필요가 없어요.", "Scan with your phone wallet and approve the transfer. You do not need to connect your wallet to this site.")}</p>
      {image ? <Image src={image} alt={text("Solana Pay USDC 받기 QR", "Solana Pay USDC claim QR")} width={224} height={224} unoptimized className="bg-white p-2" />
        : <p role="status" className="grid size-56 place-items-center bg-white text-sm text-muted-foreground">{failed ? text("QR을 만들지 못했어요. 새 QR을 눌러 다시 시도해 주세요.", "Could not create the QR. Select New QR to try again.") : walletUrl ? text("QR 준비 중…", "Preparing QR…") : text("HTTPS 사이트에서 QR을 열어 주세요.", "Open the QR on an HTTPS site.")}</p>}
      <div className="flex flex-wrap justify-center gap-2">
        {walletUrl ? <Button asChild variant="outline" size="sm"><a href={walletUrl}><ExternalLink aria-hidden="true" />{text("지갑 앱 열기", "Open wallet app")}</a></Button> : null}
        <Button variant="outline" size="sm" onClick={() => setClaimId(crypto.randomUUID())}><QrCode aria-hidden="true" />{text("새 받기 QR", "New claim QR")}</Button>
      </div>
    </section>
  );
}

export function DevnetFaucet() {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button variant="outline" size="sm" className="header-faucet gap-1.5 max-[500px]:px-2"><Droplets />Faucet</Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Image src="/brand/usdc-token.svg" alt="" width={40} height={40} aria-hidden="true" />{text("USDC 받기", "Get USDC")}</DialogTitle>
        <DialogDescription>{text("예약 시연용 1,000 USDC와 0.002 Devnet SOL을 Solana Pay로 받아요.", "Receive 1,000 USDC and 0.002 Devnet SOL for booking demos with Solana Pay.")}</DialogDescription>
      </DialogHeader>
      <FaucetClaimQr />
    </DialogContent>
  </Dialog>;
}
