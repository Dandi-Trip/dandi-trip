import {
  SolanaSignAndSendTransaction,
  type SolanaSignAndSendTransactionFeature,
} from "@solana/wallet-standard-features";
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
import { DEVNET_CHAIN } from "@/features/solana";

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

function canSignAndSend(feature: unknown): feature is SolanaSignAndSendTransactionFeature[typeof SolanaSignAndSendTransaction] {
  return typeof feature === "object" && feature !== null &&
    "signAndSendTransaction" in feature && typeof feature.signAndSendTransaction === "function" &&
    "supportedTransactionVersions" in feature && Array.isArray(feature.supportedTransactionVersions) &&
    feature.supportedTransactionVersions.includes("legacy");
}

function canObserve(feature: unknown): feature is StandardEventsFeature[typeof StandardEvents] {
  return typeof feature === "object" && feature !== null &&
    "on" in feature && typeof feature.on === "function";
}

export function observePaymentWallets(update: (wallets: readonly PaymentWallet[]) => void) {
  const registry = getWallets();
  const refresh = () => update(registry.get().filter((wallet) => (
    wallet.chains.some((chain) => chain.startsWith("solana:")) &&
    connection(wallet) && canSignAndSend(wallet.features[SolanaSignAndSendTransaction])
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
    account.chains.includes(DEVNET_CHAIN) &&
    account.features.includes(SolanaSignAndSendTransaction)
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

export class WalletSubmissionUncertain extends CheckoutError {}

function userDeclined(error: unknown) {
  return typeof error === "object" && error !== null && (
    ("code" in error && (error.code === 4001 || error.code === "4001")) ||
    ("message" in error && typeof error.message === "string" && /reject|declin|cancel/i.test(error.message))
  );
}

export async function sendWalletPayment(wallet: PaymentWallet, account: PaymentAccount, transactionBase64: string) {
  const feature = wallet.features[SolanaSignAndSendTransaction];
  const activeAccount = devnetAccounts(wallet.accounts).find(({ address }) => address === account.address);
  if (!canSignAndSend(feature) || !activeAccount) {
    throw new CheckoutError("지갑에서 Solana Devnet 계정을 다시 연결해 주세요.", "Reconnect your Solana Devnet account in your wallet.");
  }

  const transaction = Uint8Array.from(atob(transactionBase64), (byte) => byte.charCodeAt(0));
  try {
    const [result] = await feature.signAndSendTransaction({
      account: activeAccount,
      chain: DEVNET_CHAIN,
      transaction,
      options: { preflightCommitment: "confirmed", maxRetries: 3 },
    });
    if (result?.signature instanceof Uint8Array && result.signature.length === 64) {
      return bs58.encode(result.signature);
    }
  } catch (error) {
    if (userDeclined(error)) throw new CheckoutError("지갑에서 결제를 취소했어요. 원할 때 다시 시도할 수 있어요.", "You canceled the payment in your wallet. You can try again when you're ready.");
  }

  throw new WalletSubmissionUncertain("지갑의 전송 결과를 확인하고 있어요. 같은 결제를 다시 보내지 마세요.", "We're checking whether your wallet sent the payment. Please avoid sending it again.");
}
