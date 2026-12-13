"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Droplets, ExternalLink, QrCode } from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { faucetPayUrl } from "./faucet-pay-url";
import { useLanguage } from "./language";
import { explorerTxUrl, recentDevnetBlockhash, devnetSignatureStatus, sendSignedDevnetTransaction } from "./solana";
import { checkWalletAddress } from "./wallet-address";

function FaucetClaimQr() {
  const { text } = useLanguage();
  const [claimId, setClaimId] = useState("");
  const [walletUrl, setWalletUrl] = useState("");
  const [image, setImage] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => setClaimId(crypto.randomUUID()), []);

  useEffect(() => {
    if (!claimId) return;
    const wallet = faucetPayUrl(window.location.origin, claimId);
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

function FaucetAddressClaim() {
  const { text } = useLanguage();
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ signature: string; amount: number }>();
  const inputRef = useRef<HTMLInputElement>(null);

  function addressError(problem: string) {
    if (problem === "empty") return text("받을 지갑 주소를 입력해 주세요.", "Enter the receiving wallet address.");
    if (problem === "not_wallet" || problem === "address_not_wallet") {
      return text("토큰 계정 대신 지갑 앱의 '받기' 화면에 나온 주소를 넣어 주세요.", "Use the address from your wallet's Receive screen, not a token account.");
    }
    if (problem === "reserved_address") return text("단디트립 운영 지갑은 받을 수 없어요.", "The Dandi Trip operating wallet cannot claim.");
    return text("Solana 지갑 주소를 다시 확인해 주세요.", "Check the Solana wallet address.");
  }

  async function claim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setReceipt(undefined);
    const checked = checkWalletAddress(address);
    if (!checked.ok) {
      setError(addressError(checked.problem));
      inputRef.current?.focus();
      return;
    }
    const claimId = crypto.randomUUID();
    const request = async (retry?: string) => {
      const response = await fetch("/api/devnet/faucet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: checked.address, claimId, ...(retry ? { retry } : {}), ...(await recentDevnetBlockhash()) }),
      });
      return { response, result: await response.json().catch(() => null) };
    };

    setBusy(true);
    try {
      let { response, result } = await request();
      if (response.ok && typeof result?.signature === "string" && typeof result.transaction === "string") {
        try {
          await sendSignedDevnetTransaction(result.transaction);
        } catch (submissionError) {
          if (await devnetSignatureStatus(result.signature) !== "missing") throw submissionError;
          ({ response, result } = await request(result.signature));
          if (response.ok && typeof result?.transaction === "string") await sendSignedDevnetTransaction(result.transaction);
        }
      }
      if (response.status === 429) {
        setError(text("오늘의 Faucet 전체 지급 한도에 도달했어요.", "The faucet's daily total has been reached."));
      } else if (response.status === 400) {
        setError(addressError(typeof result?.error === "string" ? result.error : "invalid_address"));
        inputRef.current?.focus();
      } else if (response.ok && typeof result?.signature === "string" && typeof result.amount === "number") {
        setReceipt({ signature: result.signature, amount: result.amount });
      } else {
        throw new Error("faucet unavailable");
      }
    } catch {
      setError(text("지금은 Devnet 토큰을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.", "Devnet tokens are unavailable right now. Try again later."));
    } finally {
      setBusy(false);
    }
  }

  return <form className="grid gap-3 border border-border bg-muted p-4" onSubmit={claim} noValidate>
    <div className="grid gap-1.5">
      <label htmlFor="faucet-address" className="text-sm font-semibold">{text("받을 지갑 주소", "Recipient wallet address")}</label>
      <Input ref={inputRef} id="faucet-address" name="address" value={address} onChange={(event) => { setAddress(event.target.value); setError(""); setReceipt(undefined); }}
        autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={busy} aria-invalid={Boolean(error && !checkWalletAddress(address).ok)} />
    </div>
    <p className="text-sm text-muted-foreground">{text("지갑 앱의 '받기' 주소를 붙여넣으세요. 지갑 연결이나 SOL 잔액은 필요 없어요.", "Paste the address from your wallet's Receive screen. No wallet connection or SOL balance is needed.")}</p>
    {error && <p role="alert" className="text-sm text-foreground">{error}</p>}
    {receipt && <div role="status" aria-live="polite" className="grid gap-1.5 text-sm">
      <span>{text(`${receipt.amount} USDC와 0.002 Devnet SOL 전송을 제출했어요.`, `Submitted ${receipt.amount} USDC and 0.002 Devnet SOL.`)}</span>
      <a href={explorerTxUrl(receipt.signature)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary underline underline-offset-2">{text("Devnet에서 거래 확인", "View on Devnet Explorer")}<ExternalLink className="size-3.5" aria-hidden="true" /></a>
    </div>}
    <Button type="submit" disabled={busy}>{busy ? text("전송 중…", "Submitting…") : text("1,000 USDC + SOL 받기", "Get 1,000 USDC + SOL")}</Button>
  </form>;
}

export function DevnetFaucet() {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);
  const [addressMode, setAddressMode] = useState(false);

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button variant="outline" size="sm" className="header-faucet gap-1.5 max-[500px]:px-2"><Droplets />Faucet</Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Image src="/brand/usdc-token.svg" alt="" width={40} height={40} aria-hidden="true" />{text("USDC 받기", "Get USDC")}</DialogTitle>
        <DialogDescription>{text("예약 시연용 1,000 USDC와 0.002 Devnet SOL을 QR이나 지갑 주소로 받아요.", "Receive 1,000 USDC and 0.002 Devnet SOL for booking demos by QR or wallet address.")}</DialogDescription>
      </DialogHeader>
      {addressMode ? <FaucetAddressClaim /> : <FaucetClaimQr />}
      <Button variant="outline" size="sm" onClick={() => setAddressMode(!addressMode)}>
        {addressMode ? text("QR로 받기", "Claim with QR") : text("지갑 주소 붙여넣어 받기", "Claim with pasted address")}
      </Button>
    </DialogContent>
  </Dialog>;
}
