import { SolanaSignTransaction, type SolanaSignTransactionFeature } from "@solana/wallet-standard-features";
import { Connection, SendTransactionError, Transaction } from "@solana/web3.js";
import { getWallets } from "@wallet-standard/app";
import {
  StandardConnect,
  StandardDisconnect,
  StandardEvents,
  type StandardConnectFeature,
  type StandardDisconnectFeature,
  type StandardEventsFeature,
} from "@wallet-standard/features";
import bs58 from "bs58";
import { CheckoutError } from "@/features/checkout-errors";
import { DEVNET_CHAIN, DEVNET_RPC } from "@/features/solana";

export type PaymentWallet = ReturnType<ReturnType<typeof getWallets>["get"]>[number];
export type PaymentAccount = PaymentWallet["accounts"][number];

function connection(wallet: PaymentWallet) {
  const feature = wallet.features[StandardConnect];
  return canConnect(feature) ? feature : null;
}

function canConnect(feature: unknown): feature is StandardConnectFeature[typeof StandardConnect] {
  return typeof feature === "object" && feature !== null &&
    "connect" in feature && typeof feature.connect === "function";
}

function canSign(feature: unknown): feature is SolanaSignTransactionFeature[typeof SolanaSignTransaction] {
  return typeof feature === "object" && feature !== null &&
    "signTransaction" in feature && typeof feature.signTransaction === "function" &&
    "supportedTransactionVersions" in feature && Array.isArray(feature.supportedTransactionVersions) &&
    feature.supportedTransactionVersions.includes("legacy");
}

// Checkout is always fee-sponsored, so a wallet only needs to co-sign the transaction Dandi Trip prepares.
export function supportsWalletPayment(wallet: PaymentWallet) {
  return canSign(wallet.features[SolanaSignTransaction]);
}

export function supportsWalletAccount(account: PaymentAccount) {
  return account.chains.includes(DEVNET_CHAIN) && account.features.includes(SolanaSignTransaction);
}

function canObserve(feature: unknown): feature is StandardEventsFeature[typeof StandardEvents] {
  return typeof feature === "object" && feature !== null &&
    "on" in feature && typeof feature.on === "function";
}

export function observePaymentWallets(update: (wallets: readonly PaymentWallet[]) => void) {
  const registry = getWallets();
  const refresh = () => update(registry.get().filter((wallet) => (
    wallet.chains.some((chain) => chain.startsWith("solana:")) &&
    connection(wallet) && supportsWalletPayment(wallet)
  )));
  const offRegister = registry.on("register", refresh);
  const offUnregister = registry.on("unregister", refresh);
  refresh();

  return () => {
    offRegister();
    offUnregister();
  };
}

function devnetAccounts(accounts: readonly PaymentAccount[]) {
  return accounts.filter((account) => (
    /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(account.address) &&
    supportsWalletAccount(account)
  ));
}

export async function connectPaymentWallet(wallet: PaymentWallet) {
  const feature = connection(wallet);
  if (!feature) throw new CheckoutError("이 지갑은 브라우저 결제를 지원하지 않아요.", "This wallet doesn't support browser payments.");

  let result;
  try {
    result = await feature.connect();
  } catch {
    throw new CheckoutError("지갑을 연결하지 못했어요. 지갑 연결을 승인한 뒤 다시 시도해 주세요.", "We couldn't connect your wallet. Approve the connection in your wallet and try again.");
  }

  const accounts = devnetAccounts(result.accounts);
  if (!accounts.length) {
    throw new CheckoutError("지갑에서 Solana Devnet을 활성화한 뒤 다시 연결해 주세요.", "Enable Solana Devnet in your wallet, then reconnect.");
  }
  return accounts;
}

export async function disconnectPaymentWallet(wallet: PaymentWallet) {
  const feature = wallet.features[StandardDisconnect] as StandardDisconnectFeature[typeof StandardDisconnect] | undefined;
  if (typeof feature?.disconnect === "function") {
    try {
      await feature.disconnect();
    } catch {
      throw new CheckoutError("지갑 연결을 해제하지 못했어요.", "We couldn't disconnect the wallet.");
    }
  }
}

export function observePaymentAccounts(wallet: PaymentWallet, update: (accounts: readonly PaymentAccount[]) => void) {
  const feature = wallet.features[StandardEvents];
  if (!canObserve(feature)) return;

  return feature.on("change", ({ accounts, chains }) => {
    if (accounts || chains) update(devnetAccounts(accounts ?? wallet.accounts));
  });
}

export class WalletSubmissionUncertain extends CheckoutError {
  constructor(readonly signature?: string) {
    super("지갑의 전송 결과를 확인하고 있어요. 같은 결제를 다시 보내지 마세요.", "We're checking whether your wallet sent the payment. Please avoid sending it again.");
  }
}

function userDeclined(error: unknown) {
  return typeof error === "object" && error !== null && (
    ("code" in error && (error.code === 4001 || error.code === "4001")) ||
    ("message" in error && typeof error.message === "string" && /\buser (?:reject|declin|cancel)|^request (?:was )?(?:reject|cancel)/i.test(error.message))
  );
}

function cancelledPayment() {
  return new CheckoutError("지갑에서 결제를 취소했어요. 원할 때 다시 시도할 수 있어요.", "You canceled the payment in your wallet. You can try again when you're ready.");
}

async function sendSponsoredPayment(wallet: PaymentWallet, account: PaymentAccount, transaction: Uint8Array, feePayer: string) {
  const feature = wallet.features[SolanaSignTransaction];
  if (!canSign(feature) || !account.features.includes(SolanaSignTransaction)) {
    throw new CheckoutError("이 지갑은 수수료 대납 결제를 지원하지 않아요. 다른 지갑을 선택해 주세요.", "This wallet doesn't support sponsored payments. Choose another wallet.");
  }
  const original = Transaction.from(transaction);
  const feeSignature = original.signatures[0]?.signature;
  if (original.feePayer?.toBase58() !== feePayer || !feeSignature || !original.verifySignatures(false)) {
    throw new CheckoutError("대납 수수료 서명을 확인할 수 없어요.", "We couldn't verify the sponsored fee signature.");
  }

  let signed: Uint8Array;
  try {
    const [result] = await feature.signTransaction({ account, chain: DEVNET_CHAIN, transaction });
    signed = result.signedTransaction;
  } catch (error) {
    if (userDeclined(error)) throw cancelledPayment();
    throw new CheckoutError("지갑에서 대납 거래에 서명하지 못했어요.", "Your wallet couldn't sign the sponsored transaction.");
  }

  try {
    const completed = Transaction.from(signed);
    if (!completed.serializeMessage().equals(original.serializeMessage()) ||
      !completed.signatures[0]?.signature?.equals(feeSignature) || !completed.verifySignatures()) {
      throw new Error("Changed transaction");
    }
  } catch {
    throw new CheckoutError("지갑이 대납 거래를 변경했어요. 수수료 대납 서명을 유지하는 지갑을 이용해 주세요.", "The wallet changed the sponsored transaction. Try a wallet that preserves the fee payer's signature.");
  }

  const signature = bs58.encode(feeSignature);
  const connection = new Connection(DEVNET_RPC, {
    commitment: "confirmed", disableRetryOnRateLimit: true,
    fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8_000) }),
  });
  try {
    const submitted = await connection.sendRawTransaction(signed, { preflightCommitment: "confirmed", maxRetries: 3 });
    if (submitted === signature) return signature;
  } catch (error) {
    if (error instanceof SendTransactionError && /transaction simulation failed|blockhash not found/i.test(error.transactionError.message)) {
      throw new CheckoutError("Devnet에서 결제 거래를 승인하지 않았어요. DUSD 잔액을 확인하고 다시 시도해 주세요.", "Devnet rejected the transaction before sending. Check your DUSD balance and try again.");
    }
  }
  throw new WalletSubmissionUncertain(signature);
}

export async function sendWalletPayment(wallet: PaymentWallet, account: PaymentAccount, transactionBase64: string, feePayer: string) {
  const activeAccount = devnetAccounts(wallet.accounts).find(({ address }) => address === account.address);
  if (!activeAccount) {
    throw new CheckoutError("지갑에서 Solana Devnet 계정을 다시 연결해 주세요.", "Reconnect your Solana Devnet account in your wallet.");
  }

  const transaction = Uint8Array.from(atob(transactionBase64), (byte) => byte.charCodeAt(0));
  return sendSponsoredPayment(wallet, activeAccount, transaction, feePayer);
}
