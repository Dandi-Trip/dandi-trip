"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Camera, Droplets, ExternalLink, ImagePlus, QrCode, Wallet } from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useLanguage } from "./language";
import { explorerTxUrl, recentDevnetBlockhash, devnetSignatureStatus, sendSignedDevnetTransaction } from "./solana";
import { checkWalletAddress, walletAddress } from "./wallet-address";
import { WalletMenu } from "./wallet-menu";
import { useDevnetWallet } from "./wallet-session";

type FaucetReceipt = { signature: string; amount: number | string };
type DecodeQr = typeof import("jsqr").default;
const faucetParameter = "faucet";

function FaucetClaimQr() {
  const { text } = useLanguage();
  const [claimId, setClaimId] = useState(() => crypto.randomUUID());
  const [claimLinks, setClaimLinks] = useState<{ browser: string; wallet?: string }>();
  const [image, setImage] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const url = new URL("/", window.location.origin);
    url.searchParams.set(faucetParameter, "1");
    const wallet = url.protocol === "https:"
      ? `solana:${new URL(`/api/devnet/faucet/pay?claimId=${claimId}`, url.origin)}`
      : undefined;
    let active = true;
    setImage(undefined);
    setFailed(false);
    setClaimLinks({ browser: url.href, wallet });
    void import("qrcode").then(({ default: qr }) => qr.toDataURL(wallet ?? url.href, { width: 256, margin: 4 })).then(
      (url) => { if (active) setImage(url); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [claimId]);

  return <section className="grid justify-items-center gap-2 border border-border bg-muted p-4 text-center" id="faucet-claim-qr">
    <p className="text-sm text-muted-foreground">{claimLinks?.wallet
      ? text("지갑을 Devnet으로 바꾸고 QR을 스캔한 뒤 받기를 승인해 주세요.", "Switch your wallet to Devnet, scan the QR code, then approve the claim.")
      : text("지갑 앱에서 QR을 스캔하려면 휴대폰이 접속할 수 있는 HTTPS 사이트에서 열어 주세요.", "For wallet scans, open this on an HTTPS site your phone can reach.")}</p>
    {image ? <Image src={image} alt={claimLinks?.wallet ? text("Solana Pay로 USDC 받기 QR", "Solana Pay QR to claim USDC") : text("USDC 받기 링크 QR", "QR for the USDC claim page")} width={144} height={144} unoptimized />
      : <p role="status" className="text-sm">{failed ? text("아래 링크로 받을 수 있어요.", "You can use the link below.") : text("QR 준비 중…", "Preparing QR…")}</p>}
    <div className="flex flex-wrap justify-center gap-2">
      {claimLinks?.wallet && <Button asChild variant="outline" size="sm"><a href={claimLinks.wallet}>{text("지갑에서 열기", "Open in wallet")}</a></Button>}
      {claimLinks && <Button asChild variant="outline" size="sm"><a href={claimLinks.browser}>{text("브라우저에서 받기", "Claim in browser")}</a></Button>}
      {claimLinks?.wallet && <Button variant="outline" size="sm" onClick={() => setClaimId(crypto.randomUUID())}>{text("새 받기 QR", "New claim QR")}</Button>}
    </div>
  </section>;
}

function decodeWallet(image: CanvasImageSource, width: number, height: number, canvas: HTMLCanvasElement, decode: DecodeQr) {
  const scale = Math.min(1, 1024 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const qr = decode(pixels.data, pixels.width, pixels.height);
  return qr && walletAddress(qr.data);
}

function FaucetCamera({ onAddress, onFailure }: { onAddress: (address: string) => void; onFailure: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const handlers = useRef({ onAddress, onFailure });
  useEffect(() => { handlers.current = { onAddress, onFailure }; }, [onAddress, onFailure]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement("canvas");
    let cancelled = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;

    async function start() {
      if (!video || !navigator.mediaDevices?.getUserMedia) throw new Error("camera unavailable");
      const { default: decode } = await import("jsqr");
      if (cancelled) return;
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      video.srcObject = stream;
      await video.play();
      if (cancelled) return;
      timer = window.setInterval(() => {
        if (!video.videoWidth || video.readyState < 2) return;
        const address = decodeWallet(video, video.videoWidth, video.videoHeight, canvas, decode);
        if (address) handlers.current.onAddress(address);
      }, 175);
    }

    void start().catch(() => { if (!cancelled) handlers.current.onFailure(); });
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    };
  }, []);

  return <video ref={videoRef} muted playsInline aria-hidden="true" className="aspect-video w-full border border-border bg-black object-contain" />;
}

export function DevnetFaucet() {
  const { text } = useLanguage();
  const [open, setOpen] = useState(false);
  const [fromClaimLink, setFromClaimLink] = useState(false);
  const [showQr, setShowQr] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get(faucetParameter) === "1") {
      setFromClaimLink(true);
      setOpen(true);
    }
  }, []);

  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) return;
    setShowQr(false);
    if (fromClaimLink) {
      const url = new URL(window.location.href);
      url.searchParams.delete(faucetParameter);
      window.history.replaceState(null, "", url);
      setFromClaimLink(false);
    }
  }

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild>
      <Button variant="outline" size="sm" className="header-faucet gap-1.5 max-[500px]:px-2"><Droplets />Faucet</Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Image src="/brand/usdc-token.svg" alt="" width={40} height={40} aria-hidden="true" />{text("USDC 받기", "Get USDC")}</DialogTitle>
        <DialogDescription>{fromClaimLink
          ? text("받을 지갑을 연결하거나 주소를 붙여넣고 받기를 눌러 주세요. 클릭마다 1,000 USDC와 0.002 Devnet SOL을 보내요.", "Connect the receiving wallet or paste its address. Each claim sends 1,000 USDC and 0.002 Devnet SOL.")
          : text("클릭마다 예약용 1,000 USDC와 0.002 Devnet SOL을 받을 수 있어요.", "Each claim sends 1,000 USDC and 0.002 Devnet SOL for bookings.")}</DialogDescription>
      </DialogHeader>
      <FaucetForm />
      {!fromClaimLink && <div className="grid gap-2 border-t border-border pt-3">
        <Button variant="outline" size="sm" className="justify-self-start" aria-expanded={showQr} aria-controls={showQr ? "faucet-claim-qr" : undefined} onClick={() => setShowQr(!showQr)}>
          <QrCode />{showQr ? text("받기 QR 닫기", "Hide claim QR") : text("휴대폰으로 받기 QR", "Show QR to claim on phone")}
        </Button>
        {showQr && <FaucetClaimQr />}
      </div>}
    </DialogContent>
  </Dialog>;
}

function FaucetForm() {
  const { text } = useLanguage();
  const { address: connectedAddress } = useDevnetWallet();
  const [enteredAddress, setAddress] = useState<string>();
  const address = enteredAddress ?? connectedAddress;
  const [scanning, setScanning] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<FaucetReceipt>();
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);

  function selectAddress(value: string) {
    setAddress(value);
    setError("");
    setReceipt(undefined);
    setScanning(false);
  }

  async function readImage(file?: File) {
    if (!file) return;
    setError("");
    setReading(true);
    try {
      if (file.size > 12_000_000) throw new Error("image too large");
      const { default: decode } = await import("jsqr");
      const image = await createImageBitmap(file);
      try {
        const result = decodeWallet(image, image.width, image.height, document.createElement("canvas"), decode);
        if (!result) throw new Error("wallet QR missing");
        selectAddress(result);
        inputRef.current?.focus();
      } finally {
        image.close();
      }
    } catch {
      setError(text("이미지에서 Solana 지갑 주소를 찾지 못했어요. 다른 이미지나 주소를 사용해 주세요.", "Could not read a Solana address from that image. Try another image or enter the address."));
    } finally {
      setReading(false);
    }
  }

  function addressError(problem: string) {
    if (problem === "empty") return text("받을 지갑 주소를 입력해 주세요.", "Enter the receiving wallet address.");
    if (problem === "not_wallet" || problem === "address_not_wallet") {
      return text("토큰 계정이나 프로그램 주소는 받을 수 없어요. 지갑 앱의 '받기' 화면에 나오는 지갑 주소를 넣어 주세요.",
        "Token-account and program addresses can't receive tokens here. Use the wallet address from your wallet's Receive screen.");
    }
    if (problem === "reserved_address") {
      return text("단디트립 운영용 지갑(정산·수수료 대납·토큰 발행) 주소예요. 다른 개인 지갑 주소를 넣어 주세요.",
        "That is a Dandi Trip operating wallet (settlement, fee payer or token mint). Use a different personal wallet.");
    }
    return text("Solana 지갑 주소 형식이 아니에요. 주소 전체(32~44자)를 다시 복사해 붙여넣어 주세요.",
      "That isn't a Solana wallet address. Copy the full address (32–44 characters) and paste it again.");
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
    const recipient = checked.address;
    const claimId = crypto.randomUUID();
    setBusy(true);
    setScanning(false);
    const request = async (extra: Record<string, string> = {}) => {
      const response = await fetch("/api/devnet/faucet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: recipient, claimId, ...extra, ...(await recentDevnetBlockhash()) }),
      });
      return { response, result: await response.json().catch(() => null) };
    };
    try {
      let { response, result } = await request();
      // If this claim's signed transaction never landed, ask for a fresh signature for the same click.
      if (response.ok && typeof result?.signature === "string" && typeof result.transaction === "string") {
        try {
          await sendSignedDevnetTransaction(result.transaction);
        } catch (error) {
          if (await devnetSignatureStatus(result.signature) !== "missing") throw error;
          ({ response, result } = await request({ retry: result.signature }));
          if (response.ok && typeof result?.transaction === "string") await sendSignedDevnetTransaction(result.transaction);
        }
      }
      if (response.status === 429) {
        setError(text("오늘의 Faucet 전체 지급 한도에 도달했어요. 나중에 다시 시도해 주세요.", "The faucet's daily total has been reached. Try again later."));
      } else if (response.status === 400) {
        setError(addressError(typeof result?.error === "string" ? result.error : "invalid_address"));
        inputRef.current?.focus();
      } else if (response.ok && typeof result?.signature === "string" && (typeof result.amount === "number" || typeof result.amount === "string")) {
        setReceipt({ signature: result.signature, amount: result.amount });
      } else {
        throw new Error("faucet unavailable");
      }
    } catch (error) {
      // Token-2022 error 0x1 is "insufficient funds": the faucet wallet itself is running low.
      const empty = error instanceof Error && /custom program error: 0x1\b|insufficient (funds|lamports)|no record of a prior credit/i.test(error.message);
      setError(empty
        ? text("Faucet에 남은 USDC가 부족해요. 운영자가 채운 뒤 다시 시도해 주세요.", "The faucet is running low on USDC. Try again after the operator refills it.")
        : text("지금은 Devnet 토큰을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.", "Devnet tokens are unavailable right now. Try again later."));
    } finally {
      setBusy(false);
    }
  }

  return <form className="grid gap-4" onSubmit={claim} noValidate>
    <div className="grid gap-1.5">
      <label htmlFor="faucet-address" className="text-sm font-semibold">{text("받을 지갑 주소", "Recipient wallet address")}</label>
      <Input ref={inputRef} id="faucet-address" name="address" value={address ?? ""} autoComplete="off" spellCheck={false} autoCapitalize="off" disabled={busy} aria-invalid={Boolean(error && !checkWalletAddress(address).ok)} onChange={(event) => selectAddress(event.target.value)} />
    </div>
    <div className="flex flex-wrap gap-2">
      {connectedAddress ? <Button variant="outline" size="sm" disabled={busy} onClick={() => selectAddress(connectedAddress)}><Wallet />{text("연결된 지갑 사용", "Use connected wallet")}</Button>
        : <WalletMenu forFaucet />}
      <Button variant="outline" size="sm" disabled={busy || reading} aria-expanded={scanning} onClick={() => { setError(""); setScanning(!scanning); }}><Camera />{scanning ? text("카메라 끄기", "Stop camera") : text("지갑 QR 스캔", "Scan wallet QR")}</Button>
      <Button variant="outline" size="sm" disabled={busy || reading} onClick={() => uploadRef.current?.click()}><ImagePlus />{text("QR 이미지 선택", "Choose QR image")}</Button>
      <input ref={uploadRef} type="file" accept="image/*" hidden onChange={(event) => { void readImage(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
    </div>
    {scanning && <FaucetCamera onAddress={(value) => { selectAddress(value); inputRef.current?.focus(); }} onFailure={() => {
      setScanning(false);
      setError(text("카메라를 열지 못했어요. QR 이미지를 선택하거나 지갑 주소를 입력해 주세요.", "Could not open the camera. Choose a QR image or enter the wallet address."));
    }} />}
    {error && <p role="alert" className="text-sm text-foreground">{error}</p>}
    {receipt && <div role="status" className="grid gap-1.5 border border-border bg-muted p-3 text-sm">
      <span>{text(`${receipt.amount} USDC와 0.002 Devnet SOL 전송을 제출했어요.`, `Submitted ${receipt.amount} USDC and 0.002 Devnet SOL.`)}</span>
      <a href={explorerTxUrl(receipt.signature)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary underline underline-offset-2">{text("Devnet에서 거래 확인", "View on Devnet Explorer")}<ExternalLink className="size-3.5" aria-hidden="true" /></a>
    </div>}
    <Button type="submit" disabled={busy || reading}>{busy ? text("전송 중…", "Submitting…") : text("1,000 USDC + SOL 받기", "Get 1,000 USDC + SOL")}</Button>
  </form>;
}
