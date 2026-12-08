"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Camera, Droplets, ExternalLink, ImagePlus, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useLanguage } from "./language";
import { useDevnetWallet } from "./wallet-session";

type FaucetReceipt = { signature: string; amount: number | string };
type DecodeQr = typeof import("jsqr").default;

function walletAddress(value: string) {
  const candidate = value.trim().replace(/^solana:/i, "").split("?", 1)[0];
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(candidate) ? candidate : null;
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
  return <Dialog>
    <DialogTrigger asChild>
      <Button variant="outline" size="sm" className="header-faucet gap-1.5 max-[500px]:px-2"><Droplets />Faucet</Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{text("Devnet 토큰 받기", "Get Devnet tokens")}</DialogTitle>
        <DialogDescription>{text("예약 결제에 쓸 DUSD 테스트 토큰을 받을 수 있어요.", "Get DUSD test tokens for a demo booking on Solana Devnet.")}</DialogDescription>
      </DialogHeader>
      <FaucetForm />
    </DialogContent>
  </Dialog>;
}

function FaucetForm() {
  const { text } = useLanguage();
  const { address: connectedAddress } = useDevnetWallet();
  const [address, setAddress] = useState(connectedAddress);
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

  async function claim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setReceipt(undefined);
    const recipient = walletAddress(address);
    if (!recipient) {
      setError(text("올바른 Solana 지갑 주소를 입력해 주세요.", "Enter a valid Solana wallet address."));
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setScanning(false);
    try {
      const response = await fetch("/api/devnet/faucet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: recipient }),
      });
      const result = await response.json().catch(() => null);
      if (response.status === 429) {
        setError(text("Faucet 요청 한도에 도달했어요. 나중에 다시 시도해 주세요.", "The faucet request limit was reached. Try again later."));
      } else if (response.status === 400) {
        setError(text("올바른 Solana 지갑 주소를 입력해 주세요.", "Enter a valid Solana wallet address."));
        inputRef.current?.focus();
      } else if (response.ok && typeof result?.signature === "string" && (typeof result.amount === "number" || typeof result.amount === "string")) {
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

  return <form className="grid gap-4" onSubmit={claim} noValidate>
    <div className="grid gap-1.5">
      <label htmlFor="faucet-address" className="text-sm font-semibold">{text("받을 지갑 주소", "Recipient wallet address")}</label>
      <Input ref={inputRef} id="faucet-address" name="address" value={address} autoComplete="off" spellCheck={false} autoCapitalize="off" disabled={busy} aria-invalid={Boolean(error && !walletAddress(address))} onChange={(event) => selectAddress(event.target.value)} />
    </div>
    <div className="flex flex-wrap gap-2">
      {connectedAddress && <Button variant="outline" size="sm" disabled={busy} onClick={() => selectAddress(connectedAddress)}><Wallet />{text("연결된 지갑 사용", "Use connected wallet")}</Button>}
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
      <span>{text(`${receipt.amount} DUSD 전송을 제출했어요.`, `Submitted a transfer of ${receipt.amount} DUSD.`)}</span>
      <a href={`https://explorer.solana.com/tx/${encodeURIComponent(receipt.signature)}?cluster=devnet`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary underline underline-offset-2">{text("Devnet에서 거래 확인", "View on Devnet Explorer")}<ExternalLink className="size-3.5" aria-hidden="true" /></a>
    </div>}
    <Button type="submit" disabled={busy || reading}>{busy ? text("전송 중…", "Submitting…") : text("DUSD 받기", "Get DUSD")}</Button>
  </form>;
}
