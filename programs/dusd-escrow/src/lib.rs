use solana_program::{
    account_info::{next_account_info, AccountInfo},
    entrypoint,
    entrypoint::ProgramResult,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey::Pubkey,
    system_instruction,
    sysvar::{rent::Rent, Sysvar},
};
use spl_token_2022::{
    extension::StateWithExtensions,
    instruction as token_ix,
    state::{Account, Mint},
};

pub const STATE_VERSION: u8 = 1;
pub const STATUS_FUNDED: u8 = 0;
pub const STATUS_CHECKED_IN: u8 = 1;
pub const STATUS_CANCELLED: u8 = 2;
pub const STATUS_SETTLED: u8 = 3;
pub const RELEASE_DELAY_SECONDS: i64 = 30;
pub const STATE_LEN: usize = 1 + 32 * 5 + 8 + 1 + 1 + 8 + 1;
pub const TAG_DEPOSIT: u8 = 0;
pub const TAG_CHECK_IN: u8 = 1;
pub const TAG_CANCEL: u8 = 2;
pub const TAG_SETTLE: u8 = 3;
pub const FEE_BPS: u64 = 750;
pub const MERCHANT_BPS: u64 = 9_200;

solana_program::declare_id!("21FFMgFPcrmxZ7QZ1kcUtxZ79WeiXAH7nF2zUtjJpR4S");

entrypoint!(process_instruction);

#[derive(Clone, Debug, PartialEq)]
pub struct Escrow {
    pub reference: Pubkey,
    pub sponsor: Pubkey,
    pub buyer: Pubkey,
    pub merchant: Pubkey,
    pub mint: Pubkey,
    pub units: u64,
    pub mode: u8,
    pub status: u8,
    pub release_at: i64,
    pub bump: u8,
}
impl Escrow {
    pub fn encode(&self) -> [u8; STATE_LEN] {
        let mut out = [0u8; STATE_LEN];
        let mut i = 0;
        out[i] = STATE_VERSION;
        i += 1;
        for key in [
            &self.reference,
            &self.sponsor,
            &self.buyer,
            &self.merchant,
            &self.mint,
        ] {
            out[i..i + 32].copy_from_slice(key.as_ref());
            i += 32;
        }
        out[i..i + 8].copy_from_slice(&self.units.to_le_bytes());
        i += 8;
        out[i] = self.mode;
        i += 1;
        out[i] = self.status;
        i += 1;
        out[i..i + 8].copy_from_slice(&self.release_at.to_le_bytes());
        i += 8;
        out[i] = self.bump;
        out
    }
    pub fn decode(data: &[u8]) -> Result<Self, ProgramError> {
        if data.len() != STATE_LEN || data[0] != STATE_VERSION {
            return Err(ProgramError::InvalidAccountData);
        }
        let key = |i: usize| -> Result<Pubkey, ProgramError> {
            Ok(Pubkey::new_from_array(
                data[i..i + 32]
                    .try_into()
                    .map_err(|_| ProgramError::InvalidAccountData)?,
            ))
        };
        let units = u64::from_le_bytes(
            data[161..169]
                .try_into()
                .map_err(|_| ProgramError::InvalidAccountData)?,
        );
        let release_at = i64::from_le_bytes(
            data[171..179]
                .try_into()
                .map_err(|_| ProgramError::InvalidAccountData)?,
        );
        Ok(Self {
            reference: key(1)?,
            sponsor: key(33)?,
            buyer: key(65)?,
            merchant: key(97)?,
            mint: key(129)?,
            units,
            mode: data[169],
            status: data[170],
            release_at,
            bump: data[179],
        })
    }
}

fn token_program() -> Pubkey {
    spl_token_2022::id()
}
fn ata_program() -> Pubkey {
    spl_associated_token_account::id()
}
fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    spl_associated_token_account::get_associated_token_address_with_program_id(
        owner,
        mint,
        &token_program(),
    )
}
fn require(condition: bool) -> ProgramResult {
    if condition {
        Ok(())
    } else {
        Err(ProgramError::InvalidArgument)
    }
}
fn check_programs(
    token: &AccountInfo,
    associated: Option<&AccountInfo>,
    system: Option<&AccountInfo>,
) -> ProgramResult {
    require(*token.key == token_program())?;
    if let Some(a) = associated {
        require(*a.key == ata_program())?;
    }
    if let Some(s) = system {
        require(*s.key == solana_program::system_program::id())?;
    }
    Ok(())
}
fn read_state(program_id: &Pubkey, state: &AccountInfo) -> Result<Escrow, ProgramError> {
    require(state.owner == program_id)?;
    let data = state.try_borrow_data()?;
    Escrow::decode(&data)
}
fn write_state(state: &AccountInfo, escrow: &Escrow) -> ProgramResult {
    state
        .try_borrow_mut_data()?
        .copy_from_slice(&escrow.encode());
    Ok(())
}
fn state_seeds<'a>(sponsor: &'a Pubkey, reference: &'a Pubkey, bump: &'a [u8]) -> [&'a [u8]; 4] {
    [b"escrow", sponsor.as_ref(), reference.as_ref(), bump]
}

pub fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    data: &[u8],
) -> ProgramResult {
    let (&tag, payload) = data
        .split_first()
        .ok_or(ProgramError::InvalidInstructionData)?;
    match tag {
        TAG_DEPOSIT => deposit(program_id, accounts, payload),
        TAG_CHECK_IN => check_in(program_id, accounts, payload),
        TAG_CANCEL => cancel(program_id, accounts, payload),
        TAG_SETTLE => settle(program_id, accounts, payload),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}
fn deposit(program_id: &Pubkey, accounts: &[AccountInfo], payload: &[u8]) -> ProgramResult {
    if payload.len() != 40 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let mut it = accounts.iter();
    let sponsor = next_account_info(&mut it)?;
    let buyer = next_account_info(&mut it)?;
    let merchant = next_account_info(&mut it)?;
    let mint = next_account_info(&mut it)?;
    let state = next_account_info(&mut it)?;
    let vault = next_account_info(&mut it)?;
    let buyer_ata = next_account_info(&mut it)?;
    let token = next_account_info(&mut it)?;
    let associated = next_account_info(&mut it)?;
    let system = next_account_info(&mut it)?;
    require(sponsor.is_signer && sponsor.is_writable && buyer.is_signer)?;
    require(state.is_writable && vault.is_writable && buyer_ata.is_writable)?;
    check_programs(token, Some(associated), Some(system))?;
    require(mint.owner == token.key && buyer_ata.owner == token.key)?;
    require(*buyer_ata.key == ata(buyer.key, mint.key))?;
    let reference = Pubkey::new_from_array(
        payload[..32]
            .try_into()
            .map_err(|_| ProgramError::InvalidInstructionData)?,
    );
    let units = u64::from_le_bytes(
        payload[32..40]
            .try_into()
            .map_err(|_| ProgramError::InvalidInstructionData)?,
    );
    require(units > 0)?;
    let (expected_state, bump) = Pubkey::find_program_address(
        &[b"escrow", sponsor.key.as_ref(), reference.as_ref()],
        program_id,
    );
    require(*state.key == expected_state)?;
    require(state.owner == &solana_program::system_program::id() && state.data_is_empty())?;
    require(*vault.key == ata(state.key, mint.key))?;
    let rent = Rent::get()?.minimum_balance(STATE_LEN);
    let state_bump = [bump];
    let escrow_seeds = [
        b"escrow".as_ref(),
        sponsor.key.as_ref(),
        reference.as_ref(),
        state_bump.as_ref(),
    ];
    if state.lamports() == 0 {
        invoke_signed(
            &system_instruction::create_account(
                sponsor.key,
                state.key,
                rent,
                STATE_LEN as u64,
                program_id,
            ),
            &[sponsor.clone(), state.clone(), system.clone()],
            &[&escrow_seeds],
        )?;
    } else {
        // Anyone can send lamports to a PDA, so absorb pre-funding rather than
        // letting a zero-data system account permanently block this reference.
        if state.lamports() < rent {
            invoke(
                &system_instruction::transfer(sponsor.key, state.key, rent - state.lamports()),
                &[sponsor.clone(), state.clone(), system.clone()],
            )?;
        }
        invoke_signed(
            &system_instruction::allocate(state.key, STATE_LEN as u64),
            &[state.clone(), system.clone()],
            &[&escrow_seeds],
        )?;
        invoke_signed(
            &system_instruction::assign(state.key, program_id),
            &[state.clone(), system.clone()],
            &[&escrow_seeds],
        )?;
    }
    // Create the vault ATA idempotently; sponsor pays rent and the escrow PDA owns it.
    let create_ata =
        spl_associated_token_account::instruction::create_associated_token_account_idempotent(
            sponsor.key,
            state.key,
            mint.key,
            token.key,
        );
    invoke(
        &create_ata,
        &[
            sponsor.clone(),
            vault.clone(),
            state.clone(),
            mint.clone(),
            system.clone(),
            token.clone(),
            associated.clone(),
        ],
    )?;
    let mint_data = mint.try_borrow_data()?;
    let mint_state = StateWithExtensions::<Mint>::unpack(&mint_data)
        .map_err(|_| ProgramError::InvalidAccountData)?;
    let decimals = mint_state.base.decimals;
    let vault_before = vault_amount(vault)?;
    let transfer = token_ix::transfer_checked(
        token.key,
        buyer_ata.key,
        mint.key,
        vault.key,
        buyer.key,
        &[],
        units,
        decimals,
    )?;
    invoke(
        &transfer,
        &[
            buyer_ata.clone(),
            mint.clone(),
            vault.clone(),
            buyer.clone(),
            token.clone(),
        ],
    )?;
    require(vault_amount(vault)?.checked_sub(vault_before) == Some(units))?;
    write_state(
        state,
        &Escrow {
            reference,
            sponsor: *sponsor.key,
            buyer: *buyer.key,
            merchant: *merchant.key,
            mint: *mint.key,
            units,
            mode: 0,
            status: STATUS_FUNDED,
            release_at: 0,
            bump,
        },
    )
}
fn load_action<'a>(
    program_id: &Pubkey,
    accounts: &[AccountInfo<'a>],
    payload: &[u8],
) -> Result<
    (
        Escrow,
        AccountInfo<'a>,
        AccountInfo<'a>,
        AccountInfo<'a>,
        AccountInfo<'a>,
    ),
    ProgramError,
> {
    if !payload.is_empty() {
        return Err(ProgramError::InvalidInstructionData);
    }
    let mut it = accounts.iter();
    let authority = next_account_info(&mut it)?.clone();
    let state = next_account_info(&mut it)?.clone();
    let vault = next_account_info(&mut it)?.clone();
    let mint = next_account_info(&mut it)?.clone();
    let token = next_account_info(&mut it)?.clone();
    require(
        authority.is_signer && authority.is_writable && state.is_writable && vault.is_writable,
    )?;
    check_programs(&token, None, None)?;
    let e = read_state(program_id, &state)?;
    require(e.mint == *mint.key && mint.owner == token.key)?;
    require(vault.key == &ata(state.key, mint.key) && vault.owner == token.key)?;
    let (pda, bump) = Pubkey::find_program_address(
        &[b"escrow", e.sponsor.as_ref(), e.reference.as_ref()],
        program_id,
    );
    require(*state.key == pda && e.bump == bump)?;
    Ok((e, authority, state, vault, token))
}
fn check_in(program_id: &Pubkey, accounts: &[AccountInfo], payload: &[u8]) -> ProgramResult {
    let (mut e, authority, state, _vault, _token) = load_action(program_id, accounts, payload)?;
    require(authority.key == &e.sponsor && e.status == STATUS_FUNDED)?;
    let clock = solana_program::clock::Clock::get()?;
    e.status = STATUS_CHECKED_IN;
    e.release_at = clock
        .unix_timestamp
        .checked_add(RELEASE_DELAY_SECONDS)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    write_state(&state, &e)
}
fn cancel(program_id: &Pubkey, accounts: &[AccountInfo], payload: &[u8]) -> ProgramResult {
    let (mut e, authority, state, vault, token) = load_action(program_id, accounts, payload)?;
    let mut it = accounts.iter();
    for _ in 0..5 {
        next_account_info(&mut it)?;
    }
    let buyer_ata = next_account_info(&mut it)?;
    require(authority.key == &e.sponsor && e.status == STATUS_FUNDED)?;
    require(
        buyer_ata.key == &ata(&e.buyer, &e.mint)
            && buyer_ata.owner == token.key
            && buyer_ata.is_writable,
    )?;
    let refund_units = vault_amount(&vault)?;
    require(refund_units >= e.units)?;
    transfer_from_vault(
        program_id,
        &e,
        &state,
        &vault,
        buyer_ata,
        &token,
        &accounts[3],
        refund_units,
    )?;
    e.status = STATUS_CANCELLED;
    write_state(&state, &e)?;
    close_vault_if_empty(&e, &state, &vault, &token, &authority)
}
fn settle(program_id: &Pubkey, accounts: &[AccountInfo], payload: &[u8]) -> ProgramResult {
    let (mut e, authority, state, vault, token) = load_action(program_id, accounts, payload)?;
    let mut it = accounts.iter();
    for _ in 0..5 {
        next_account_info(&mut it)?;
    }
    let merchant_ata = next_account_info(&mut it)?;
    let fee_ata = next_account_info(&mut it)?;
    let cover_owner = next_account_info(&mut it)?;
    let cover_ata = next_account_info(&mut it)?;
    let associated = next_account_info(&mut it)?;
    let system = next_account_info(&mut it)?;
    require(authority.key == &e.sponsor && authority.is_signer)?;
    require(e.status == STATUS_CHECKED_IN)?;
    require(solana_program::clock::Clock::get()?.unix_timestamp >= e.release_at)?;
    require(
        merchant_ata.key == &ata(&e.merchant, &e.mint) && fee_ata.key == &ata(&e.sponsor, &e.mint),
    )?;
    let (cover, _bump) = Pubkey::find_program_address(&[b"cover", e.mint.as_ref()], program_id);
    require(cover_owner.key == &cover && cover_ata.key == &ata(&cover, &e.mint))?;
    require(merchant_ata.owner == token.key && fee_ata.owner == token.key)?;
    require(merchant_ata.is_writable && fee_ata.is_writable && cover_ata.is_writable)?;
    check_programs(&token, Some(&associated), Some(&system))?;
    // Ensure the per-mint cover ATA exists; anyone may own a token account, but
    // only the derived cover PDA is accepted as its authority.
    let create_cover =
        spl_associated_token_account::instruction::create_associated_token_account_idempotent(
            authority.key,
            cover_owner.key,
            &e.mint,
            token.key,
        );
    invoke(
        &create_cover,
        &[
            authority.clone(),
            cover_ata.clone(),
            cover_owner.clone(),
            accounts[3].clone(),
            system.clone(),
            token.clone(),
            associated.clone(),
        ],
    )?;
    require(cover_ata.owner == token.key)?;
    require(vault_amount(&vault)? >= e.units)?;
    let merchant_units = share(e.units, MERCHANT_BPS)?;
    let fee_units = share(e.units, FEE_BPS)?;
    let cover_units = e
        .units
        .checked_sub(merchant_units)
        .and_then(|x| x.checked_sub(fee_units))
        .ok_or(ProgramError::ArithmeticOverflow)?;
    transfer_from_vault(
        program_id,
        &e,
        &state,
        &vault,
        merchant_ata,
        &token,
        &accounts[3],
        merchant_units,
    )?;
    transfer_from_vault(
        program_id,
        &e,
        &state,
        &vault,
        fee_ata,
        &token,
        &accounts[3],
        fee_units,
    )?;
    transfer_from_vault(
        program_id,
        &e,
        &state,
        &vault,
        cover_ata,
        &token,
        &accounts[3],
        cover_units,
    )?;
    let dust = vault_amount(&vault)?;
    transfer_from_vault(
        program_id,
        &e,
        &state,
        &vault,
        cover_ata,
        &token,
        &accounts[3],
        dust,
    )?;
    e.status = STATUS_SETTLED;
    write_state(&state, &e)?;
    close_vault_if_empty(&e, &state, &vault, &token, &authority)
}
fn share(units: u64, bps: u64) -> Result<u64, ProgramError> {
    (units / 10_000)
        .checked_mul(bps)
        .and_then(|whole| {
            (units % 10_000)
                .checked_mul(bps)
                .map(|fraction| whole + fraction / 10_000)
        })
        .ok_or(ProgramError::ArithmeticOverflow)
}
fn transfer_from_vault<'a>(
    _program_id: &Pubkey,
    e: &Escrow,
    state: &AccountInfo<'a>,
    vault: &AccountInfo<'a>,
    dest: &AccountInfo<'a>,
    token: &AccountInfo<'a>,
    mint: &AccountInfo<'a>,
    units: u64,
) -> ProgramResult {
    if units == 0 {
        return Ok(());
    }
    let bump = [e.bump];
    let seeds = state_seeds(&e.sponsor, &e.reference, &bump);
    let mint_data = mint.try_borrow_data()?;
    let mint_state = StateWithExtensions::<Mint>::unpack(&mint_data)
        .map_err(|_| ProgramError::InvalidAccountData)?;
    let ix = token_ix::transfer_checked(
        token.key,
        vault.key,
        mint.key,
        dest.key,
        state.key,
        &[],
        units,
        mint_state.base.decimals,
    )?;
    invoke_signed(
        &ix,
        &[
            vault.clone(),
            mint.clone(),
            dest.clone(),
            state.clone(),
            token.clone(),
        ],
        &[&seeds],
    )
}
fn vault_amount(vault: &AccountInfo) -> Result<u64, ProgramError> {
    let data = vault.try_borrow_data()?;
    let account = StateWithExtensions::<Account>::unpack(&data)
        .map_err(|_| ProgramError::InvalidAccountData)?;
    Ok(account.base.amount)
}
fn close_vault_if_empty<'a>(
    e: &Escrow,
    state: &AccountInfo<'a>,
    vault: &AccountInfo<'a>,
    token: &AccountInfo<'a>,
    recipient: &AccountInfo<'a>,
) -> ProgramResult {
    if vault_amount(vault)? != 0 {
        return Ok(());
    }
    let bump = [e.bump];
    let seeds = state_seeds(&e.sponsor, &e.reference, &bump);
    let ix = token_ix::close_account(token.key, vault.key, recipient.key, state.key, &[])?;
    invoke_signed(
        &ix,
        &[
            vault.clone(),
            recipient.clone(),
            state.clone(),
            token.clone(),
        ],
        &[&seeds],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use solana_program::program_option::COption;
    use spl_token_2022::{
        extension::{
            immutable_owner::ImmutableOwner, BaseStateWithExtensionsMut, ExtensionType,
            StateWithExtensionsMut,
        },
        state::{Account, AccountState},
    };

    #[test]
    fn vault_amount_reads_token_2022_ata_with_immutable_owner() {
        let size =
            ExtensionType::try_calculate_account_len::<Account>(&[ExtensionType::ImmutableOwner])
                .unwrap();
        let mut data = vec![0; size];
        {
            let mut token =
                StateWithExtensionsMut::<Account>::unpack_uninitialized(&mut data).unwrap();
            token.base = Account {
                mint: Pubkey::new_unique(),
                owner: Pubkey::new_unique(),
                amount: 42,
                delegate: COption::None,
                state: AccountState::Initialized,
                is_native: COption::None,
                delegated_amount: 0,
                close_authority: COption::None,
            };
            token.init_extension::<ImmutableOwner>(true).unwrap();
            token.init_account_type().unwrap();
            token.pack_base();
        }
        let key = Pubkey::new_unique();
        let owner = spl_token_2022::id();
        let mut lamports = 1;
        let info = AccountInfo::new(
            &key,
            false,
            true,
            &mut lamports,
            &mut data,
            &owner,
            false,
            0,
        );
        assert_eq!(vault_amount(&info).unwrap(), 42);
    }

    #[test]
    fn state_roundtrip_and_offsets() {
        let e = Escrow {
            reference: Pubkey::new_unique(),
            sponsor: Pubkey::new_unique(),
            buyer: Pubkey::new_unique(),
            merchant: Pubkey::new_unique(),
            mint: Pubkey::new_unique(),
            units: 123_456,
            mode: 0,
            status: STATUS_CHECKED_IN,
            release_at: 1_800_000_000,
            bump: 254,
        };
        assert_eq!(Escrow::decode(&e.encode()).unwrap(), e);
        assert_eq!(STATE_LEN, 180);
    }
    #[test]
    fn settlement_remainder_is_cover() {
        let units = 1_000_003u64;
        let merchant = share(units, MERCHANT_BPS).unwrap();
        let fee = share(units, FEE_BPS).unwrap();
        let cover = units - merchant - fee;
        assert_eq!(merchant + fee + cover, units);
        assert_eq!(cover, 5_001);
    }
}
