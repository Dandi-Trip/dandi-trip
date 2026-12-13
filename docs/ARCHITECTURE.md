# 단디트립 아키텍처

이 문서는 단디트립 체험판이 어떻게 동작하는지 설명해요. 실행 방법과 배포는 [개발자 가이드](DEVELOPMENT.md)에 있어요.

## 1. 한눈에 보기

```mermaid
flowchart TB
  Ext["Phantom 확장<br/>(브라우저 지갑)"] <-->|서명| Site["게스트 브라우저<br/>단디트립 사이트"]
  Site --> LS[("localStorage<br/>예약 기록 · 영수증")]
  Site -->|"① 주문 · 결제 요청"| API["Cloudflare Worker<br/>/api/devnet/*"]
  Phone["휴대폰 지갑<br/>(Solana Pay QR)"] -->|"① GET · POST /pay/:id"| API
  API --- DO[("Durable Object<br/>주문 홀드 · 일일 한도")]
  API -->|"② 대납 서명된 거래"| Site
  API -->|"② 대납 서명된 거래"| Phone
  Site -->|"③ 거래 전송"| Tx["Solana Devnet<br/>USDC 결제 거래 (Token-2022 · reference)<br/>네트워크 수수료는 대납 계정이 지불"]
  Phone -->|"③ 거래 전송"| Tx
  Site -.->|"④ reference로 finalized 확인"| Tx
```

| 구성 요소 | 하는 일 | 코드 |
|---|---|---|
| 정적 사이트 | 숙소 목록, 상세, 달력, 결제 화면, 내 예약 | [`src/app`](../src/app), [`src/features`](../src/features) |
| Cloudflare Worker | 주문 생성, 대납 거래 만들기, Solana Pay 응답, Faucet | [`worker/index.ts`](../worker/index.ts) |
| Durable Object | 주문 20분 홀드, 대납·Faucet 일일 한도를 여러 Worker 인스턴스에서 일관되게 관리 | [`worker/index.ts`](../worker/index.ts) (`DevnetState`) |
| 브라우저 결제 검증 | 블록체인에서 결제를 찾아 금액·수령인·토큰·대납 계정·확정 상태를 확인 | [`src/features/browser-payment.ts`](../src/features/browser-payment.ts), [`src/features/payment-proof.ts`](../src/features/payment-proof.ts) |
| Solana Devnet | USDC 결제 거래가 공개 영수증으로 남는 곳 | — |

## 2. 결제 흐름 ① 브라우저 지갑 (Phantom 확장)

```mermaid
sequenceDiagram
  autonumber
  participant B as 게스트 브라우저
  participant W as Worker
  participant P as Phantom
  participant S as Solana Devnet
  B->>W: POST /orders (숙소 · 날짜 · 인원 · reference)
  W-->>B: 주문 (서버가 계산한 금액, 20분 홀드)
  B->>W: POST /pay/:id (게스트 지갑 주소)
  W-->>B: USDC 송금 거래 (대납 계정이 먼저 서명)
  B->>B: 거래가 주문과 같은지 재검증
  B->>P: 서명 요청 (signTransaction)
  P-->>B: 게스트 서명
  B->>B: 지갑이 거래를 바꾸지 않았는지 확인
  B->>S: 거래 전송
  loop 확정될 때까지
    B->>S: reference로 거래 조회
  end
  B->>B: finalized + 금액 · 수령인 · 토큰 · 대납 계정 일치 → 예약 확정, 영수증 저장
```

## 3. 결제 흐름 ② Solana Pay QR (휴대폰 지갑)

```mermaid
sequenceDiagram
  autonumber
  participant B as PC 브라우저
  participant W as Worker
  participant M as 휴대폰 지갑
  participant S as Solana Devnet
  B->>W: POST /orders
  W-->>B: 주문 + solana:https://…/api/devnet/pay/{주문 ID}
  B->>B: QR 표시 (최근 블록해시를 Worker에 계속 전달)
  M->>W: GET /pay/:id
  W-->>M: 라벨 "Dandi Trip" · 아이콘
  M->>W: POST /pay/:id (휴대폰 지갑 주소)
  W-->>M: 대납 서명된 USDC 송금 거래 + 안내 메시지
  M->>S: 게스트 서명 후 전송
  loop 확정될 때까지
    B->>S: reference로 거래 조회
  end
  B->>B: 예약 확정, 영수증 저장
```

## 4. 솔라나 기능을 어디에 쓰나

| 솔라나 기능 | 단디에서 쓰는 곳 | 코드 |
|---|---|---|
| **Solana Pay 거래 요청** | QR을 찍은 지갑이 Worker에서 결제 거래를 받아 서명 | [`worker/index.ts`](../worker/index.ts) `GET/POST /api/devnet/pay/:id` |
| **수수료 대납 (fee payer)** | 결제와 Faucet 거래의 네트워크 수수료를 단디 대납 계정이 냄. 게스트는 SOL이 없어도 됨 | [`worker/orders.ts`](../worker/orders.ts) `createPayment`, `faucet` |
| **Token-2022** | 테스트 토큰 USDC (소수점 6자리, 토큰 안에 메타데이터), `transferChecked`로 송금 | [`worker/index.ts`](../worker/index.ts), [`src/features/browser-payment.ts`](../src/features/browser-payment.ts) |
| **reference 키** | 송금 명령에 주문별 reference를 붙여, 브라우저가 서버 없이도 블록체인에서 결제를 찾음 | [`src/features/browser-payment.ts`](../src/features/browser-payment.ts) `findBrowserPayment` |
| **finalized 확정 확인** | 되돌릴 수 없는 상태가 된 뒤에만 예약 확정 | [`src/features/browser-payment.ts`](../src/features/browser-payment.ts) `findBrowserPayment` |
| **한 거래 안의 분리 송금** | 숙박비는 숙소 수령 지갑, 부가서비스(공항 픽업 등)는 컨시어지 지갑으로 같은 거래 안에서 따로 보냄. 둘 다 성공하거나 둘 다 실패 | [`worker/devnet.ts`](../worker/devnet.ts) `buildSponsoredTransfer`, [`src/features/add-ons.ts`](../src/features/add-ons.ts) |
| **Wallet Standard** | Phantom 등 확장 지갑을 표준 방식으로 찾아 연결하고 서명 요청 | [`src/features/wallet.ts`](../src/features/wallet.ts) |

## 5. 데이터는 어디에 있나

| 데이터 | 위치 | 보관 기간 |
|---|---|---|
| 결제 거래 (영수증) | Solana Devnet (공개) | 블록체인에 영구 기록 |
| 주문 · 대납 거래 · 일일 한도 | Worker Durable Object | 주문은 20분 홀드 |
| 예약 기록 · 영수증 증거 | 게스트 브라우저 localStorage | 브라우저 데이터를 지우기 전까지 |

## 6. 안전 장치

| 장치 | 내용 | 코드 |
|---|---|---|
| 서버가 금액 계산 | 브라우저가 보낸 금액을 믿지 않고 원화 공시 가격 × 박수 + 부가서비스 가격을 시연용 고정환율(1 USDC = 1,500원)로 계산 | [`worker/orders.ts`](../worker/orders.ts) `createOrder` |
| 결제 계정 제한 | 대납 계정과 수령 지갑으로는 결제 거래를 만들지 않음 | [`worker/orders.ts`](../worker/orders.ts) `createPayment` |
| 주문 선점 | 처음 결제를 요청한 지갑만 그 주문을 결제할 수 있음 | [`worker/orders.ts`](../worker/orders.ts) `createPayment` |
| 거래 재검증 | 서버가 준 거래가 주문과 다르면 지갑에 보내지 않음 | [`src/features/browser-payment.ts`](../src/features/browser-payment.ts) `verifySponsoredTransaction` |
| 지갑 변조 차단 | 지갑이 거래 내용이나 대납 서명을 바꾸면 전송하지 않음 | [`src/features/wallet.ts`](../src/features/wallet.ts) |
| 확정 조건 | finalized + reference + 금액 · 수령인 · 토큰 · 대납 계정 · 결제 시간이 모두 맞아야 예약 확정 | [`src/features/browser-payment.ts`](../src/features/browser-payment.ts), [`src/features/payment-proof.ts`](../src/features/payment-proof.ts) `matchesPayment` |
| 일일 한도 | Faucet 클릭당 1,000 USDC와 0.002 Devnet SOL · 하루 전체 20,000 USDC (전송되지 않은 요청은 청구당 3번까지 다시 서명), 대납 거래 하루 100건, 주문 하루 1,000건 | [`worker/faucet.ts`](../worker/faucet.ts) |
| RPC 차단 대비 | Worker가 Devnet에 접속하지 못하면 브라우저가 최근 블록해시를 전달하고, Worker는 서명만 함 | [`worker/devnet.ts`](../worker/devnet.ts) `relayedBlockhash` |

## 7. 코드 구성

| 폴더 · 파일 | 역할 |
|---|---|
| `src/app` | 페이지 경로 (홈, 부산 숙소 목록, 숙소 상세) |
| `src/features/stay-*` | 숙소 목록, 상세, 달력, 홈 화면 |
| `src/features/checkout/` | 결제 화면 모듈: `checkout-dialog`(확인 및 결제), `payment-progress`(승인·QR·확정 단계), `receipt`(영수증), `bookings`(내 예약·이어서 결제), `price`(요금표), `wallet-choice`(결제 수단·지갑 연결), `format`(표시 형식) |
| `src/features/dusd.ts` | USDC 단위 변환과 숙박 금액 계산 (Worker와 화면이 같은 함수를 씀) |
| `src/features/checkout-service.ts` | 주문·결제·예약 확정 흐름 조율 |
| `src/features/devnet-checkout.ts` | Worker 주문·결제 API 클라이언트 |
| `src/features/browser-payment.ts` · `payment-proof.ts` | 블록체인 결제 조회와 검증 |
| `src/features/wallet*.ts(x)` | 지갑 연결, 서명 요청, 지갑 메뉴 |
| `src/features/devnet-faucet.tsx` | 테스트 토큰 받기 (주소 입력, 지갑 QR 스캔, 휴대폰 받기 QR) |
| `worker/index.ts` | Cloudflare Worker 라우팅과 Durable Object 진입점 |
| `worker/faucet.ts` · `worker/orders.ts` · `worker/devnet.ts` | Faucet 지급, 주문과 대납, Token-2022 거래 생성과 검증 |
| `tests/` | 단위 테스트 (아래 표) |

## 8. 테스트

`npm test`로 실행해요. GitHub에 올라오는 모든 변경은 [CI](../.github/workflows/ci.yml)에서 타입 검사, 테스트, 빌드를 거쳐요.

| 파일 | 확인하는 것 |
|---|---|
| [`tests/solana-pay.test.ts`](../tests/solana-pay.test.ts) | Solana Pay 링크 형식, 대납 서명된 USDC 송금 거래(금액·수령인·reference), 대납·수령 지갑 결제 거부, 주문 선점 |
| [`tests/worker/devnet-api.test.ts`](../tests/worker/devnet-api.test.ts) | 서버 가격 계산과 20분 홀드, 잘못된 주문 거부, Faucet 검증, RPC 차단 시 블록해시 전달 |
| [`tests/checkout/sponsored-wallet.test.ts`](../tests/checkout/sponsored-wallet.test.ts) | 지갑이 블록해시를 바꾸면 전송 거부, 바뀌지 않은 거래만 전송 |
| [`tests/checkout/payment.test.ts`](../tests/checkout/payment.test.ts) | 확정·reference·금액이 맞는 결제만 인정, 시간 밖 결제 거부 |
| [`tests/checkout/payment-finality.test.ts`](../tests/checkout/payment-finality.test.ts) | 확정 전 결제는 '기록됨'으로만 표시, Token-2022 송금과 대납 계정 확인, 요청 한도 처리 |
| [`tests/checkout/reservations.test.ts`](../tests/checkout/reservations.test.ts) | 같은 주문 홀드 재사용, 만료 처리, 손상되거나 대납 주문이 없는 기록 거부 |

## 9. 에스크로와 호스트 데모

기존 즉시 결제와 함께 단디 커버 에스크로를 선택할 수 있어요. Worker는 예약별 PDA의 Token-2022 금고에 USDC를 예치하는 Solana Pay 거래를 만들고 수수료를 대납해요. 예약 확정은 예치 거래와 PDA 상태가 Devnet에서 최종 확정되었을 때 기록해요.

```mermaid
stateDiagram-v2
    [*] --> Funded
    Funded --> Refunded: 체크인 전 호스트 취소
    Funded --> CheckedIn: 체크인 처리
    CheckedIn --> Settled: 30초 경과 후 정산
    Refunded --> [*]
    Settled --> [*]
```

**호스트** 버튼은 이 브라우저에서 만든 예약을 보여 줘요. 브라우저는 예약할 때 만든 권한을 제시하고 Worker는 일치하는 해시를 확인해요. Devnet 운영 지갑이 거래에 서명하며, 프로그램은 예약에 기록한 서명자와 수령 주소, 상태, 정산 시점을 확인해요. 정산은 숙소 92%, 단디 7.5%, 커버 금고 0.5%로 분배하고, 정수 단위로 발생한 나머지는 커버 금고로 가요.

프로그램 ABI와 상태 레이아웃은 [프로그램 문서](../programs/dusd-escrow/README.md), 설치·배포는 [개발자 가이드](DEVELOPMENT.md#deploy-the-escrow-program-on-devnet)에 있어요.

## 10. 알려진 한계와 다음 단계

| 지금 한계 | 다음 단계 |
|---|---|
| 예약 기록이 브라우저에만 저장돼, 다른 기기와 재고가 공유되지 않아요 | 숙소·날짜별 PDA 계정으로 재고를 온체인에 기록해 이중 예약을 막아요 |
| Devnet 호스트 데모는 예약을 만든 브라우저에서 체크인·환불·정산을 시연해요 | 실제 호스트 권한과 운영 정책을 연동해요 |
| 예약 증명이 영수증뿐이에요 | Token-2022 양도 불가 예약권으로 체크인 증명과 되팔기 방지를 해요 |
| 합법 숙소 여부를 화면으로만 안내해요 | Solana Attestation Service로 등록 숙소 증명을 호스트 지갑에 발급해요 |
| 현재 Devnet 시연용 USDC 민트만 써요 | 메인넷 전환 시 공식 USDC 민트를 연동해요 |
