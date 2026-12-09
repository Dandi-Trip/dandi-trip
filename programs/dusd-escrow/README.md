# DUSD Token-2022 escrow

Native Solana program for one-shot DUSD escrow on Devnet. `mode=0` is the only supported mode (direct escrow). Build with the Agave CLI:

```sh
cargo build-sbf --manifest-path programs/dusd-escrow/Cargo.toml
cargo test --manifest-path programs/dusd-escrow/Cargo.toml
```

The SBF artifact is `programs/dusd-escrow/target/deploy/dusd_escrow.so`.
See the [developer guide](../../docs/DEVELOPMENT.md) for deployment setup and
verification. This task only builds locally; deployment is handled separately.

## Instruction ABI

All instruction data starts with one tag byte. Actions have no trailing bytes.

- `0 | reference[32] | units:u64 LE`: deposit the given raw Token-2022 units.
  `reference` is interpreted as a Pubkey.
- `1`: sponsor check-in. Sets `release_at = Clock.unix_timestamp + 30`.
- `2`: sponsor cancellation before check-in; refunds the full amount to the
  buyer's canonical ATA.
- `3`: sponsor settlement after the release timestamp.

Deposit accounts, in order: sponsor (signer, writable), buyer (signer),
merchant (readonly), mint (readonly), state PDA (writable), vault ATA
(writable), buyer ATA (writable), Token-2022 program, Associated Token program,
System program.

The escrow PDA is `[b"escrow", sponsor, reference]`. The vault is the Token-2022
ATA owned by that PDA. The sponsor binds the reference namespace, preventing
other operators from front-running the same reference.

Check-in accounts: sponsor (signer), state (writable), vault (writable), mint,
Token-2022 program.

Cancel accounts: the same five accounts, then buyer ATA (writable).

Settle accounts: sponsor (signer, writable), state (writable), vault (writable),
mint, Token-2022 program, merchant ATA (writable), sponsor fee ATA (writable),
cover owner PDA, cover ATA (writable), Associated Token program, System program.
The cover PDA is `[b"cover", mint]`. The program creates its ATA idempotently during settlement. The merchant ATA and sponsor fee ATA must exist; the Worker should create a missing merchant ATA before settlement.

## State layout (180 bytes)

| Offset | Size | Field |
| ---: | ---: | --- |
| 0 | 1 | version (`1`) |
| 1 | 32 | reference Pubkey |
| 33 | 32 | sponsor Pubkey |
| 65 | 32 | buyer Pubkey |
| 97 | 32 | merchant Pubkey |
| 129 | 32 | mint Pubkey |
| 161 | 8 | deposited units, `u64` LE |
| 169 | 1 | mode (`0`, direct) |
| 170 | 1 | status: funded `0`, checked-in `1`, cancelled `2`, settled `3` |
| 171 | 8 | release timestamp, signed `i64` LE (Unix seconds) |
| 179 | 1 | escrow PDA bump |

Status is monotonic. Identities, mint, reference and units are fixed at deposit.
Only the recorded sponsor can check in, cancel, or settle. Cancellation is only
possible before check-in; settlement is only possible after the 30-second
release deadline. After a successful terminal transfer, remaining unsolicited vault dust is refunded to the buyer on cancellation or sent to cover on settlement. The vault closes to the sponsor when empty; state remains as a permanent terminal receipt.

Settlement distributes integer raw units using floor rounding for the merchant
(9,200 bps) and sponsor fee wallet (750 bps). The cover PDA receives the exact
remainder (`deposit - merchant - fee`), so all deposited units are accounted
for even when the amount is not divisible by 10,000.
