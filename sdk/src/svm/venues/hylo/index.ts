/**
 * This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy
 * of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
 *
 * Its quote math is a transliteration of hylo-so/sdk (https://github.com/hylo-so/sdk), which is
 * licensed under the Mozilla Public License 2.0; see THIRD_PARTY_NOTICES.md.
 */

/**
 * Hylo Exchange — a mint/redeem stablecoin venue on Solana, program
 * HYEXCHtHkBagdStcJCp3xbbb9B7sdMdWXFNj6mdsG4hn. hyUSD is minted/redeemed
 * against USDC 1:1-by-USD-value (fee + oracle adjusted) through a SINGLE
 * global `UsdcPair` account — there is no per-pair pool to discover: the
 * `Hylo`, `UsdcPair`, vault and Pyth-feed addresses are all deterministic
 * PDAs/constants of the immutable program id (see PDA DERIVATION below), so
 * this family is a SINGLETON, not a scanned-by-mint universe like every
 * other SVM family here (see discovery.ts's `knownAddresses` mechanism this
 * venue is the first to need).
 *
 * SOURCE: this program's own on-chain Anchor IDL (fetched from the IDL PDA:
 * `createAddressWithSeed(findProgramAddress([], programId), "anchor:idl",
 * programId)`, 15,980 bytes, 150,227 decompressed) for every account layout
 * and instruction shape, cross-checked byte-for-byte against the OPEN-SOURCE
 * `hylo-so/sdk` Rust workspace (`hylo-core`/`hylo-quotes`, github.com/hylo-so/sdk,
 * licensed under MPL-2.0 — unlike Perena/SolFi this venue's quote math has a
 * real, public reference implementation, so this port is a DIRECT transliteration
 * of `hylo-core::exchange_math`/`conversion::UsdcStablecoinConversion`/
 * `fees::controller::FeeExtract`/`pyth::query_pyth_price` and
 * `hylo-quotes::token_operation::exchange`'s `TokenOperation<USDC,HYUSD>` /
 * `TokenOperation<HYUSD,USDC>` impls — NOT a reverse-engineered approximation,
 * so (unlike Perena's disclosed MARGIN_BPS haircut) this quote is EXACT, no
 * safety margin needed; see hylo.test.ts for the byte-identical validation
 * against the real accounts and hylo-core's own fixed-point (`fix` crate)
 * semantics (`Fix<Bits,Base=10,Exp>`: value = bits · 10^Exp; `mul_div_floor`
 * = floor(a·b/c); `checked_convert` between exponents = floor/exact-scale).
 *
 * SCOPE (disclosed): only the USDC<->hyUSD leg (`mint_stablecoin_usdc` /
 * `redeem_stablecoin_usdc`), NOT the LST<->hyUSD or exogenous-collateral
 * (`ExoPair`, cbBTC) legs, and NOT the xSOL levercoin mint/redeem/swap
 * instructions — those need a SOL/USD (or BTC/USD) Pyth feed plus the
 * protocol-wide collateral-ratio machinery (`Hylo.stablecoin_mint_threshold`,
 * `total_sol_cache`) that genuinely does not apply to this leg (see GATES
 * below for why). USDC<->hyUSD is the highest-liquidity, simplest-to-verify
 * leg and is a real, complete, standalone venue integration on its own.
 *
 * GATES — THE PLAN'S "collateral-ratio threshold" DOES NOT APPLY TO THIS LEG
 * (correcting the assumption at design time): `Hylo.stablecoin_mint_threshold`
 * (offset 365, a `UFixValue64`) feeds `exchange_math::max_mintable_stablecoin`,
 * which is used ONLY by the LST/exogenous mint routes
 * (`TokenOperation<L,HYUSD>::max_input_ungated` in hylo-quotes'
 * `token_operation/exchange.rs`) — never by `TokenOperation<USDC,HYUSD>` /
 * `TokenOperation<HYUSD,USDC>`, whose `preconditions()` is just
 * `usdc_pair_gates()` (protocol_paused + UsdcPair.paused, no CR check at all).
 * The real self-drop surface for the USDC leg is: (1) LIVE PAUSE state
 * (`Hylo.protocol_paused` @478 OR `UsdcPair.paused` @45 — recoverable,
 * `SvmWindowDriftError`); (2) the USDC/USD Pyth oracle's OWN validity —
 * `VerificationLevel::Full`, `publish_time` within `UsdcPair.oracle_interval_secs`
 * of `now` (recoverable staleness), and `conf/price <= UsdcPair.oracle_conf_tolerance`
 * (recoverable confidence blowout) — mirroring `hylo_core::pyth::query_pyth_oracle`
 * exactly EXCEPT the `posted_slot` sub-check (that needs the live SLOT, not the
 * unix `now` this family's `gate(cfg, now)` hook receives — a disclosed,
 * narrower-than-the-real-gate residual: a feed could pass this staleness check
 * on `publish_time` alone while failing the real program's `posted_slot` check,
 * in which case the real CPI reverts loudly rather than silently mispricing —
 * no fund-safety gap, just a slightly less proactive self-drop); and
 * (3) the REDEEM leg's three REAL on-chain caps — `UsdcPair.virtual_stablecoin.supply`
 * (a burn-underflow revert bound), the USDC collateral vault's live SPL balance
 * (an insufficient-liquidity revert bound), and the reserve floor the vault must stay
 * at or above after a redeem (`UsdcPair` bytes 82..91, `UsdcReserveBelowMinimum`) — all
 * enforced as a CAPACITY CLAMP in the fragment (see CAPACITY below), not a prepare-time
 * self-drop, because they are amount-DEPENDENT, not pool-state-dependent. The hyUSD mint's
 * supply and the room the hyUSD fee vault has left for the fee are a further clamp of the same
 * kind, held for parity with sauce-recipes and not measured as a program refusal (see CAPACITY).
 * The MINT leg is bounded by the room under u64 that both the hyUSD supply and the virtual stablecoin
 * supply leave (measured: hyUSD supply U64-1000 takes 1000 and refuses 1001 with Overflow, and the
 * virtual supply U64-1000 takes 1000 and refuses 1001 with MintOverflow, 13052), so `hyloMintCapacity`
 * clamps there (see CAPACITY). The par band and the oracle's confidence tolerance gate the mint as they
 * gate the redeem (`parAndConfidenceOk`; measured on chain, a par exponent of -8 is refused with
 * FixValueConversion and a confidence exponent of -8 with InvalidNumericConversion). The mint fee's
 * exponent must be -4 whatever the fee is: the program refuses exponent 0 and -6 with FixValueConversion
 * at a zero fee and at a nonzero one. The redeem's fee exponent is the same: exponent 0 is refused with
 * FixValueConversion at the live fee (`hylo-elf.e2e.test.ts`). The SDK quotes 0 for any other exponent on
 * either leg.
 *
 * MATH (exact, from `hylo-core`):
 *   MINT (aToB, USDC amount x, 6dp -> hyUSD, 6dp), measured on the same ELF with the live fixture
 *   accounts at slot 486821645: the mint charges the mint fee (UsdcPair bytes 10..18, 0 on the live pair)
 *   and pays the remainder out at PAR, one base unit for one, as the redeem does:
 *     remain    = floor(x * (10000-fee) / 10000)     // FeeExtract, fee is UFix64<N4>
 *     out       = remain                             // par: the price is not in the payout
 *   The price 0.99979 on the live pair mints 1,000,000,000 for 1,000,000,000 in, and 1 USDC at a 50 bps
 *   fee mints 995,000. The mint is refused (quote 0) outside the par band (ParToleranceExceeded, 13115),
 *   at each edge as the redeem's is, past the oracle's confidence tolerance (PythOracleConfidence,
 *   13011), and for a zero input (ZeroAmount, 13108). (`FeeExtract::split`'s identity
 *   `a - ceil(a·fee/D) == floor(a·(D-fee)/D)` for nonnegative integer a, fee, D lets this port use only
 *   the floored `Math.mulDiv` intrinsic the SVM codegen exposes, with no separate ceil primitive.)
 *
 *   REDEEM (bToA, hyUSD amount x, 6dp -> USDC, 6dp), measured on the upgraded program's ELF
 *   (sha256 a201e7c8…) with the live fixture accounts at slot 486821645: the redeem charges
 *   `redeem_fee` (UsdcPair bytes 55..63, 20 bps), not the mint fee, and inside the par band it
 *   pays the remainder out at PAR, one base unit for one:
 *     remainN6  = floor(x * (10000-redeemFee) / 10000)     // FeeExtract
 *     out       = remainN6                                 // par: no price in the payout
 *   The redeem is refused (quote 0) outside the par band (ParToleranceExceeded, 13115), when
 *   the oracle's confidence exceeds its tolerance (measured: confRaw 149968 paid, 149969 refused
 *   with 13011), below the reserve floor, and for any input above the capacity (see CAPACITY).
 *   The band is |priceRaw * priceScale - 1e9| <= parTolerance (UsdcPair bytes 46..54, N9,
 *   exponent -9); the edge at one tolerance is measured inside (paid), and one raw unit past it
 *   is measured refused, on both sides.
 *
 *   The confidence is compared as the program floors it: floor(conf * 1e9 / price) <= tolerance, which is
 *   conf * 1e9 < (tolerance + 1) * price with no division. Measured on both legs at raw price 100049293
 *   (confidence 150074 pays, 150075 is refused) and at 99999300 (149999 pays, 150000 is refused).
 *
 *   The par band and the confidence tolerance are checked with the LIVE price and conf words (read
 *   every trade) and a `priceScale` (= 10^(9-|exponent|)) BAKED at prepare time from the feed's
 *   exponent (a Pyth exponent is metadata that essentially never changes trade-to-trade — the same
 *   "immutable curve constant, baked once" treatment this repo's other closed-form ladders give their
 *   own pool constants, e.g. perena.ts's WAD rescale). No leg prices with the confidence.
 *
 * CAPACITY (redeem; the mint's bound is at its end): the redeem pays `remainN6` at par, so the program accepts an input
 * `x` only while `remainN6 <= payable`, where `payable` is the virtual supply (its burn
 * underflows past it) and the vault's balance less the reserve floor (`UsdcReserveBelowMinimum`
 * past it). The largest such `x` is `maxInForRemainingCap(payable, fee) = floor(((payable+1)*D -
 * 1) / (D-fee))`, from the integer identity `floor(y/D) <= W  <=>  y < (W+1)*D`. The capacity is
 * zero wherever the program refuses (see hyloRedeemCapacity). The fragment computes the same
 * capacity on chain and quotes zero for any input above it, so a route never selects a redeem the
 * program would revert; the swap's own amount is the caller's, and the quote gates it.
 *
 * The SDK also bounds `payable` by the hyUSD mint's supply, and bounds the capacity by the room
 * the hyUSD fee vault has for the fee: `(U64 - feeVaultBalance) * D / fee`, the largest input whose
 * fee still fits the vault. These are sauce-recipes' two redeem caps, held for parity; the program
 * is not measured to refuse at either, and a zero redeem fee never caps by the fee vault. As in
 * sauce-recipes, the capacity is at most U64, the largest amount an instruction carries.
 *
 * The MINT's capacity (`hyloMintCapacity`) is the largest input whose remainder fits under the u64
 * supply of hyUSD, because the program's supply addition overflows past it (measured: supply U64-1000
 * takes an input of 1000 and refuses 1001). The mint is quoted zero above it, and the capacity is at
 * most U64 like the redeem's.
 *
 * PDA DERIVATION (all fixed, no RPC needed to compute — only to READ their
 * data): `hylo` = PDA(["hylo"]); `usdc_pair` = PDA(["usdc_pair"]);
 * `stablecoin_mint` (hyUSD) = PDA(["hyUSD"]); `stablecoin_auth` =
 * PDA(["mint_auth", stablecoin_mint]); `usdc_vault_auth` =
 * PDA(["usdc_vault_auth", USDC_MINT]); `usdc_fee_auth` = PDA(["fee_auth",
 * USDC_MINT]); `stablecoin_fee_auth` = PDA(["fee_auth", stablecoin_mint]);
 * `event_authority` = PDA(["__event_authority"]) — all seeded off this
 * program id. The three token VAULTS are plain Associated Token Accounts of
 * their respective auth PDAs (`usdc_collateral_vault` = ATA(usdc_vault_auth,
 * USDC_MINT), etc.) — every one of these 11 derived addresses was confirmed
 * against real mainnet reads (correct owner + expected account size) when
 * this venue was integrated.
 *
 * CPI: `mint_stablecoin_usdc` (disc 0e0ea31ae0b69f9b) / `redeem_stablecoin_usdc`
 * (disc aaed62683c5248a1) — `amount: u64` (runtime-patched) + `slippage_config:
 * Option<SlippageConfig>` encoded as `None` (a single 0x00 byte): this venue's
 * own optional client-side slippage guard is unused, exactly like every other
 * venue's `min_out=1` convention — the recipe's own terminal outAta delta
 * check is the real floor. Both instructions share IDENTICAL 18-account
 * lists/order (same on-chain Anchor Accounts struct); direction only swaps
 * which of `user_stablecoin_ta`/`user_usdc_ta` is the caller's in/out ATA.
 */
import { address } from "@solana/kit";
import type { Address } from "@solana/kit";
import { readUintLE } from "../math.js";
import type {
  AccountBytesMap,
  OwnedAccountLoader,
  PoolConfig,
  SvmVenueAdapter,
  SwapUser,
  VenueAccount,
  VenueSwap,
} from "../types.js";
import { TOKEN_2022_PROGRAM_ID, classifyMintProgram } from "../../token-program.js";
import { parseMintExtensions } from "../../token-extensions.js";
import { accountDataLoader } from "../../loader.js";

const SLUG = "hylo";
export const HYLO_PROGRAM_ID = address("HYEXCHtHkBagdStcJCp3xbbb9B7sdMdWXFNj6mdsG4hn");
const TOKEN_PROGRAM = address("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const USDC_MINT = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
/** PDA(["hyUSD"], HYLO_PROGRAM_ID). */
export const HYUSD_MINT = address("5YMkXAYccHSGnHn9nob9xEvv6Pvka9DZWH7nTbotTu9E");
/** PDA(["hylo"], HYLO_PROGRAM_ID) — the program's singleton config account. */
export const HYLO_ACCOUNT = address("9cd2sAfbBvKs4SX9YKo4dcjwP3TgTVQ8dT5koshGcDND");
/** PDA(["usdc_pair"], HYLO_PROGRAM_ID) — the singleton USDC<->hyUSD pair account (this venue's `pool`). */
export const USDC_PAIR_ACCOUNT = address("CMNPACEDebyvNJDgBxRc5fbScF8kmx52ZPBY4Cu4wuwS");
/** PDA(["mint_auth", HYUSD_MINT]). */
const STABLECOIN_AUTH = address("CfuSViqf6wvUKEprLhtuCsSanvfAsMbDmkAW92FP95qe");
/** PDA(["usdc_vault_auth", USDC_MINT]). */
const USDC_VAULT_AUTH = address("FVVUPkXtkiwYz8epMSGMgNwZNVKcyyWfN9iQSJ9z5SX4");
/** PDA(["fee_auth", USDC_MINT]). */
const USDC_FEE_AUTH = address("39ACqviD7R5XyGBcwwV1YVru4uvSmz5Pgt7S9RxPRPkL");
/** PDA(["fee_auth", HYUSD_MINT]). */
const STABLECOIN_FEE_AUTH = address("3HT6dD6APJh89XJs9rkn3BmsvkXE9jPG9dWJmUjWu6TS");
/** ATA(USDC_VAULT_AUTH, USDC_MINT) — the real USDC collateral backing hyUSD minted via this leg. */
export const USDC_COLLATERAL_VAULT = address("5ykRvDpEXwKEdoE6yfZ45zeuZ62CcRQRUoZoye4tTJd7");
/** ATA(USDC_FEE_AUTH, USDC_MINT). */
const USDC_FEE_VAULT = address("Bz6Xsr7vTo2oSFxjmJVpoC4bVNGVpP5egbdVk4Jeu1JZ");
/** ATA(STABLECOIN_FEE_AUTH, HYUSD_MINT). */
const STABLECOIN_FEE_VAULT = address("Hh8N3Fdauxgq1jjcKdzGBR3D8cdkpLZrFEVumL1tYQLp");
/** PDA(["__event_authority"], HYLO_PROGRAM_ID) — Anchor's emit_cpi! self-invoke authority. */
const EVENT_AUTHORITY = address("4VzpNE51Be5vD5Yg8MC3z6TVHq5gGbLJptjv18QbD6WP");
/** The live USDC/USD Pyth push-oracle account (pyth-solana-receiver PriceUpdateV2), program-agnostic. */
export const USDC_USD_PYTH_FEED = address("6HAuqASbHEh4w4REJEUUUCginTLfj1kwCh215ZLtMkrT");

/** sha256('global:mint_stablecoin_usdc')[0..8]. */
const MINT_STABLECOIN_USDC_DISCRIMINATOR = Uint8Array.from([14, 14, 163, 26, 224, 182, 159, 155]);
/** sha256('global:redeem_stablecoin_usdc')[0..8]. */
const REDEEM_STABLECOIN_USDC_DISCRIMINATOR = Uint8Array.from([170, 237, 98, 104, 60, 82, 72, 161]);
/** Option<SlippageConfig>::None — this venue's own optional slippage guard, unused (see module header CPI). */
const SLIPPAGE_CONFIG_NONE = Uint8Array.from([0]);

// ---- Hylo account (639 bytes incl. 8-byte disc) — offsets IDL-derived, see module header.
// It was 511 until an on-chain migration appended 128 bytes (mainnet slot 481925614); every field
// read here keeps its offset.
export const HYLO_ACCOUNT_SIZE = 639;
/** sha256('account:Hylo')[0..8]. */
export const HYLO_DISCRIMINATOR = [0x72, 0xa1, 0xa9, 0xd2, 0xcc, 0xaf, 0x95, 0xae];
const OFF_HYLO_PROTOCOL_PAUSED = 478;

// ---- UsdcPair account (173 bytes incl. 8-byte disc) ----
export const USDC_PAIR_ACCOUNT_SIZE = 173;
/** sha256('account:UsdcPair')[0..8]. */
export const USDC_PAIR_DISCRIMINATOR = [0x82, 0x61, 0xc2, 0x4e, 0x16, 0xfe, 0x89, 0x6b];
const OFF_SWAP_FEE_BITS = 10; // UFixValue64 { bits: u64 @10..18, exp: i8 @18 } — exp is always -4 (N4, bps)
const OFF_SWAP_FEE_EXP = 18;
/** -4 as an i8: the mint fee's exponent (N4 bps). */
const MINT_FEE_EXP_BYTE = 0xfc;
const OFF_ORACLE_INTERVAL_SECS = 19; // u64
const OFF_ORACLE_CONF_TOLERANCE_BITS = 27; // UFixValue64 { bits @27..35, exp @35 } — always -9 (N9)
const OFF_VIRTUAL_STABLECOIN_SUPPLY_BITS = 36; // UFixValue64 { bits @36..44, exp @44 } — always -6 (N6)
const OFF_USDC_PAIR_PAUSED = 45;
/** UFixValue64 { bits @27..35, exp @35 } — the oracle's confidence tolerance (N9). */
const OFF_CONF_TOLERANCE_EXP = 35;
/** -9 as an i8: the confidence tolerance's exponent. */
const CONF_TOLERANCE_EXP_BYTE = 0xf7;
/**
 * The redeem's reserve floor: a UFixValue64 the USDC vault must stay at or above after a redeem.
 * The on-chain IDL names bytes 82..173 `_reserved`, but the program's redeem reads 82..90 as this
 * floor (measured on the new image, see the commit). Its exponent must be -6 or the program refuses
 * the redeem.
 */
const OFF_RESERVE_FLOOR_BITS = 82; // u64 N6 USDC when the exponent is -6
const OFF_RESERVE_FLOOR_EXP = 90; // i8
/** -6 as an i8. */
const RESERVE_FLOOR_EXP_BYTE = 0xfa;
/**
 * The redeem's fee: a UFixValue64 { bits @55..63, exp @63 } in N4 bps (20 bps on the live pair).
 * The mint charges the mint fee at OFF_SWAP_FEE_BITS (bytes 10..18); the redeem charges this one,
 * measured on the new image (the mint fee is 0 there).
 */
const OFF_REDEEM_FEE_BITS = 55;
const OFF_REDEEM_FEE_EXP = 63;
/** -4 as an i8. */
const REDEEM_FEE_EXP_BYTE = 0xfc;
/**
 * The par tolerance: a UFixValue64 { bits @46..54, exp @54 } in N9. A redeem settles at par when the
 * USDC/USD price is within it of 1; outside it the program refuses (ParToleranceExceeded, 13115).
 */
const OFF_PAR_TOLERANCE_BITS = 46;
const OFF_PAR_TOLERANCE_EXP = 54;
/** -9 as an i8. */
const PAR_TOLERANCE_EXP_BYTE = 0xf7;

// ---- PriceUpdateV2 (pyth-solana-receiver) — offsets confirmed against the real USDC/USD feed account ----
const OFF_PYTH_VERIFICATION_LEVEL = 40; // enum tag: 0=Partial(+1 byte), 1=Full
const OFF_PYTH_PRICE = 73; // i64 (always read as accountUint — self-dropped if <= 0, see GATES)
const OFF_PYTH_CONF = 81; // u64
const OFF_PYTH_EXPONENT = 89; // i32 — read ONCE at fetch time only (see module header MATH)
const OFF_PYTH_PUBLISH_TIME = 93; // i64

// ---- SPL token account (collateral vault) ----
const TOKEN_ACCOUNT_AMOUNT_OFFSET = 64; // u64, no discriminator prefix (native SPL layout)
/** The SPL mint's supply (hyUSD): a u64 after the 36-byte mint-authority COption. */
const MINT_SUPPLY_OFFSET = 36;

const N4_ONE = 10_000n;
const N9_ONE = 1_000_000_000n;
const U64_MAX = (1n << 64n) - 1n;
/** floor(a*b/c), 0 on a non-positive denominator (mirrors the engine's Math.mulDiv/DIV rule). */
function mulDivFloor(a: bigint, b: bigint, c: bigint): bigint {
  return c <= 0n ? 0n : (a * b) / c;
}

/**
 * Largest integer `in` such that `floor(in*(D-fee)/D) <= target` — the exact
 * inverse of the `FeeExtract` floor, from `floor(y/D) <= W <=> y < (W+1)*D`
 * (see module header CAPACITY). `fee` must be `< D`; callers guard this.
 */
function maxInForRemainingCap(target: bigint, fee: bigint, denom: bigint = N4_ONE): bigint {
  const kept = denom - fee;
  if (kept <= 0n) return 0n;
  return ((target + 1n) * denom - 1n) / kept;
}

export interface HyloPoolConfig extends PoolConfig {
  venue: typeof SLUG;
  /** 'aToB': mint (USDC in -> hyUSD out). 'bToA': redeem (hyUSD in -> USDC out). */
  direction: "aToB" | "bToA";
  /** 10^(9-|exponent|) — baked from the Pyth feed's exponent at fetch time (see module header MATH). */
  priceScale: bigint;
  /** Prepare-time snapshot — see module header GATES; `gate()` re-derives freshness from these. */
  protocolPausedAtFetch: boolean;
  pairPausedAtFetch: boolean;
  verificationTagAtFetch: number;
  priceRawAtFetch: bigint;
  confRawAtFetch: bigint;
  publishTimeAtFetch: bigint;
  intervalSecsAtFetch: bigint;
  confToleranceBitsAtFetch: bigint;
}

function asHyloConfig(cfg: PoolConfig): HyloPoolConfig {
  if (cfg.venue !== SLUG)
    throw new Error(`${SLUG} ladder/adapter got a '${cfg.venue}' pool config`);
  return cfg as HyloPoolConfig;
}

/**
 * Decodes the three fixed singleton accounts (Hylo config, the UsdcPair, and
 * the live USDC/USD Pyth feed) plus the USDC collateral vault's SPL balance.
 * `pool` MUST be {@link USDC_PAIR_ACCOUNT} — this family has no other pool
 * (see module header — a SINGLETON, not a scanned universe).
 */
async function fetchPoolConfig(owned: OwnedAccountLoader, pool: Address): Promise<HyloPoolConfig> {
  const load = accountDataLoader(owned);
  if (pool !== USDC_PAIR_ACCOUNT) {
    throw new Error(`${SLUG} only serves the singleton pair ${USDC_PAIR_ACCOUNT}, got ${pool}`);
  }
  // This leg's two mints are compile-time PROTOCOL CONSTANTS (USDC / hyUSD), so
  // they are "known" from the top — no pool decode is needed to name them. The
  // mint_/redeem_stablecoin_usdc CPI is legacy-SPL only, so SELF-DROP a
  // Token-2022 mint (or one carrying an un-routable extension) by throwing — the
  // SvmRoute orchestrator catches a fetchPoolConfig throw and drops the venue.
  // Legacy path stays byte-identical: a Tokenkeg-owned mint classifies legacy,
  // parses no blocking extension, and the Promise.all below runs exactly as before.
  // The mint's token program is its OWNER (an extensionless Token-2022 mint is
  // byte-identical to a legacy one).
  const _mints = [USDC_MINT, HYUSD_MINT];
  const _mintAccounts = await Promise.all(_mints.map((mint) => owned(mint)));
  for (let _i = 0; _i < _mints.length; _i++) {
    const mint = _mints[_i]!;
    const mintAccount = _mintAccounts[_i]!;
    if (mintAccount === null) continue; // unreadable mint → legacy assumption (keeps existing tests green)
    const mintData = mintAccount.data;
    if (classifyMintProgram(mint, mintData, mintAccount.owner) === TOKEN_2022_PROGRAM_ID) {
      throw new Error(
        `${SLUG}: dropping pool ${pool} — mint ${mint} is Token-2022 (this venue's swap is legacy-SPL only)`,
      );
    }
    const { blocking } = parseMintExtensions(mintData);
    if (blocking.length > 0) {
      throw new Error(
        `${SLUG}: dropping pool ${pool} — mint ${mint} is un-routable: ${blocking.join("; ")}`,
      );
    }
  }
  const [hyloData, pairData, pythData, vaultData] = await Promise.all([
    load(HYLO_ACCOUNT),
    load(USDC_PAIR_ACCOUNT),
    load(USDC_USD_PYTH_FEED),
    load(USDC_COLLATERAL_VAULT),
  ]);
  if (hyloData === null) throw new Error(`${SLUG} Hylo config account ${HYLO_ACCOUNT} not found`);
  if (pairData === null) throw new Error(`${SLUG} UsdcPair account ${USDC_PAIR_ACCOUNT} not found`);
  if (pythData === null)
    throw new Error(`${SLUG} USDC/USD Pyth feed ${USDC_USD_PYTH_FEED} not found`);
  if (vaultData === null)
    throw new Error(`${SLUG} USDC collateral vault ${USDC_COLLATERAL_VAULT} not found`);

  if (hyloData.length !== HYLO_ACCOUNT_SIZE) {
    throw new Error(
      `${SLUG} Hylo account has unexpected size ${hyloData.length} (want ${HYLO_ACCOUNT_SIZE})`,
    );
  }
  for (let i = 0; i < 8; i++) {
    if (hyloData[i] !== HYLO_DISCRIMINATOR[i])
      throw new Error(`${SLUG} Hylo account has a wrong discriminator`);
  }
  if (pairData.length !== USDC_PAIR_ACCOUNT_SIZE) {
    throw new Error(
      `${SLUG} UsdcPair account has unexpected size ${pairData.length} (want ${USDC_PAIR_ACCOUNT_SIZE})`,
    );
  }
  for (let i = 0; i < 8; i++) {
    if (pairData[i] !== USDC_PAIR_DISCRIMINATOR[i])
      throw new Error(`${SLUG} UsdcPair account has a wrong discriminator`);
  }

  const exponentBits = Number(readUintLE(pythData, OFF_PYTH_EXPONENT, 4) & 0xffffffffn);
  // exponent is stored i32 LE; the field is always small-magnitude and negative for a real
  // feed, so re-interpret the raw 32-bit pattern as signed.
  const signedExponent = exponentBits >= 0x80000000 ? exponentBits - 0x100000000 : exponentBits;
  if (signedExponent < -9 || signedExponent > -2) {
    throw new Error(
      `${SLUG} USDC/USD feed has an unsupported exponent ${signedExponent} (want -9..-2)`,
    );
  }
  const priceScale = 10n ** BigInt(9 + signedExponent);

  return {
    venue: SLUG,
    pool,
    direction: "aToB",
    priceScale,
    protocolPausedAtFetch: hyloData[OFF_HYLO_PROTOCOL_PAUSED] !== 0,
    pairPausedAtFetch: pairData[OFF_USDC_PAIR_PAUSED] !== 0,
    verificationTagAtFetch: pythData[OFF_PYTH_VERIFICATION_LEVEL],
    priceRawAtFetch: readUintLE(pythData, OFF_PYTH_PRICE, 8),
    confRawAtFetch: readUintLE(pythData, OFF_PYTH_CONF, 8),
    publishTimeAtFetch: readUintLE(pythData, OFF_PYTH_PUBLISH_TIME, 8),
    intervalSecsAtFetch: readUintLE(pairData, OFF_ORACLE_INTERVAL_SECS, 8),
    confToleranceBitsAtFetch: readUintLE(pairData, OFF_ORACLE_CONF_TOLERANCE_BITS, 8),
  } satisfies HyloPoolConfig;
}

/**
 * Prepare-time SELF-DROP gate (see module header GATES): pause state (recoverable) and the
 * USDC/USD Pyth oracle's own validity (verification level, confidence, staleness vs `now` —
 * mirrors `hylo_core::pyth::query_pyth_oracle` except the `posted_slot` sub-check, which needs
 * the live SLOT this hook does not receive — disclosed narrower-than-real-gate residual). All
 * from the FETCH-TIME snapshot (this hook has no loader) — a live CPI still enforces the real,
 * current state regardless (SVM execution-time re-check is a platform impossibility).
 */
export function hyloGate(cfg: PoolConfig, now: bigint): void {
  const c = asHyloConfig(cfg);
  if (c.protocolPausedAtFetch)
    throw new SvmHyloDriftError(`${SLUG}: protocol is paused (snapshot at fetch time)`);
  if (c.pairPausedAtFetch)
    throw new SvmHyloDriftError(`${SLUG}: USDC pair is paused (snapshot at fetch time)`);
  if (c.verificationTagAtFetch !== 1) {
    throw new SvmHyloDriftError(
      `${SLUG}: USDC/USD oracle is not fully verified (snapshot at fetch time)`,
    );
  }
  if (c.priceRawAtFetch <= 0n)
    throw new SvmHyloDriftError(`${SLUG}: USDC/USD oracle price is non-positive`);
  // The program floors conf * 1e9 / price against the tolerance, so the refusal starts at (tolerance + 1) * price.
  if (c.confRawAtFetch * N9_ONE >= (c.confToleranceBitsAtFetch + 1n) * c.priceRawAtFetch) {
    throw new SvmHyloDriftError(`${SLUG}: USDC/USD oracle confidence exceeds tolerance`);
  }
  if (
    c.publishTimeAtFetch < 0n ||
    c.publishTimeAtFetch > now ||
    c.publishTimeAtFetch + c.intervalSecsAtFetch < now
  ) {
    throw new SvmHyloDriftError(
      `${SLUG}: USDC/USD oracle is stale (publish_time outside the interval)`,
    );
  }
}

/**
 * Recoverable live-state drift (pause / stale-or-low-confidence oracle) between discovery and
 * prepare — the SAME class `the consuming app SVM solver entry`'s own `SvmWindowDriftError` names (that class
 * is private to index.ts, so this venue module carries an identically-treated local marker;
 * `the consuming app SVM solver entry`'s FAMILIES wiring re-throws this as its own `SvmWindowDriftError` so the
 * self-drop classification stays centralized there).
 */
export class SvmHyloDriftError extends Error {}

/** The pair and oracle state the mint quote needs, read fresh (not cached) every trade. */
export interface HyloMintState {
  feeBits: bigint; // N4
  vsupply: bigint; // N6
  priceRaw: bigint;
  confRaw: bigint;
  vaultBalance: bigint; // N6, only meaningful for the redeem direction
}

/** Live oracle + pair state a redeem quote needs — read fresh (not cached) every trade. */
export interface HyloLiveState extends HyloMintState {
  reserveFloorBits: bigint; // the reserve floor's mantissa, N6 when reserveFloorExpByte is RESERVE_FLOOR_EXP_BYTE
  reserveFloorExpByte: number; // the floor's exponent as its raw i8 byte
  redeemFeeBits: bigint; // N4, the redeem's fee (feeBits is the mint's)
  redeemFeeExpByte: number;
  parToleranceBits: bigint; // N9, the par band's half-width
  parToleranceExpByte: number;
  confToleranceBits: bigint; // N9, the oracle's confidence tolerance (conf * 1e9 < (tolerance + 1) * price)
  confToleranceExpByte: number;
  /** The hyUSD mint's total supply, N6 — the redeem's clamp on what it may pay out. */
  stablecoinMintSupply: bigint;
  /** The hyUSD fee vault's balance, N6 — the room left for the redeem fee (see hyloRedeemCapacity). */
  stablecoinFeeVaultBalance: bigint;
}

/** The live state the mint quote needs: the redeem's, plus the mint fee's exponent (read fresh). */
export interface HyloMintLiveState extends HyloLiveState {
  mintFeeExpByte: number; // the mint fee's exponent as its raw i8 byte
}

export function liveStateFrom(state: AccountBytesMap): HyloMintLiveState {
  const pair = state[USDC_PAIR_ACCOUNT];
  const pyth = state[USDC_USD_PYTH_FEED];
  const vault = state[USDC_COLLATERAL_VAULT];
  const mint = state[HYUSD_MINT];
  const feeVault = state[STABLECOIN_FEE_VAULT];
  if (pair === undefined) throw new Error(`${SLUG} reference is missing ${USDC_PAIR_ACCOUNT}`);
  if (pyth === undefined) throw new Error(`${SLUG} reference is missing ${USDC_USD_PYTH_FEED}`);
  if (vault === undefined) throw new Error(`${SLUG} reference is missing ${USDC_COLLATERAL_VAULT}`);
  if (mint === undefined) throw new Error(`${SLUG} reference is missing ${HYUSD_MINT}`);
  if (feeVault === undefined)
    throw new Error(`${SLUG} reference is missing ${STABLECOIN_FEE_VAULT}`);
  return {
    feeBits: readUintLE(pair, OFF_SWAP_FEE_BITS, 8),
    mintFeeExpByte: Number(readUintLE(pair, OFF_SWAP_FEE_EXP, 1)),
    vsupply: readUintLE(pair, OFF_VIRTUAL_STABLECOIN_SUPPLY_BITS, 8),
    priceRaw: readUintLE(pyth, OFF_PYTH_PRICE, 8),
    confRaw: readUintLE(pyth, OFF_PYTH_CONF, 8),
    vaultBalance: readUintLE(vault, TOKEN_ACCOUNT_AMOUNT_OFFSET, 8),
    reserveFloorBits: readUintLE(pair, OFF_RESERVE_FLOOR_BITS, 8),
    reserveFloorExpByte: Number(readUintLE(pair, OFF_RESERVE_FLOOR_EXP, 1)),
    redeemFeeBits: readUintLE(pair, OFF_REDEEM_FEE_BITS, 8),
    redeemFeeExpByte: Number(readUintLE(pair, OFF_REDEEM_FEE_EXP, 1)),
    parToleranceBits: readUintLE(pair, OFF_PAR_TOLERANCE_BITS, 8),
    parToleranceExpByte: Number(readUintLE(pair, OFF_PAR_TOLERANCE_EXP, 1)),
    confToleranceBits: readUintLE(pair, OFF_ORACLE_CONF_TOLERANCE_BITS, 8),
    confToleranceExpByte: Number(readUintLE(pair, OFF_CONF_TOLERANCE_EXP, 1)),
    stablecoinMintSupply: readUintLE(mint, MINT_SUPPLY_OFFSET, 8),
    stablecoinFeeVaultBalance: readUintLE(feeVault, TOKEN_ACCOUNT_AMOUNT_OFFSET, 8),
  };
}

/** The input less its fee, the FeeExtract both legs pay out of: floor(x * (D - fee) / D). */
function remainderAfterFee(x: bigint, feeBits: bigint): bigint {
  if (x <= 0n || feeBits >= N4_ONE) return 0n;
  return mulDivFloor(x, N4_ONE - feeBits, N4_ONE);
}

/**
 * The par band and the oracle's confidence tolerance, the gate both legs share: the program refuses a
 * mint and a redeem alike outside the band (ParToleranceExceeded) and past the tolerance
 * (PythOracleConfidence), and reads the same exponents for both (see module header MATH).
 */
function parAndConfidenceOk(live: HyloLiveState, priceScale: bigint): boolean {
  if (live.parToleranceExpByte !== PAR_TOLERANCE_EXP_BYTE) return false;
  if (live.confToleranceExpByte !== CONF_TOLERANCE_EXP_BYTE) return false;
  const priceN9 = live.priceRaw * priceScale;
  const distance = priceN9 > N9_ONE ? priceN9 - N9_ONE : N9_ONE - priceN9;
  if (distance > live.parToleranceBits) return false;
  // The program floors conf * 1e9 / price before it compares with the tolerance. Measured on both legs:
  // raw price 100049293 pays confidence 150074 and refuses 150075; 99999300 pays 149999 and refuses 150000.
  // So the confidence is inside exactly when conf * 1e9 < (tolerance + 1) * price, with no division.
  return live.confRaw * N9_ONE < (live.confToleranceBits + 1n) * live.priceRaw;
}

/** TS mirror of the emitted mint (aToB) fragment: the input less the mint fee, paid at par. The price
 *  is not in the payout (measured). `x` is clamped to the capacity by the caller. */
export function hyloMintOut(live: HyloMintState, _priceScale: bigint, x: bigint): bigint {
  return remainderAfterFee(x, live.feeBits);
}

/**
 * The mint-direction input cap (see module header CAPACITY): the largest input the program accepts,
 * zero where it refuses every mint. The mint pays its remainder at par, so the remainder must fit
 * under u64 beside both the hyUSD supply and the virtual supply, whichever is larger; the capacity is at
 * most U64.
 */
export function hyloMintCapacity(live: HyloMintLiveState, priceScale: bigint): bigint {
  if (live.feeBits >= N4_ONE) return 0n;
  if (live.mintFeeExpByte !== MINT_FEE_EXP_BYTE) return 0n;
  if (!parAndConfidenceOk(live, priceScale)) return 0n;
  // The mint adds its remainder to both the hyUSD supply and the virtual supply; the program refuses
  // past the room under u64 of whichever is larger.
  const taken = live.stablecoinMintSupply > live.vsupply ? live.stablecoinMintSupply : live.vsupply;
  let capacity = maxInForRemainingCap(U64_MAX - taken, live.feeBits);
  if (capacity > U64_MAX) capacity = U64_MAX;
  return capacity;
}

/**
 * The redeem-direction input cap (see module header CAPACITY): the largest input the program accepts,
 * zero when it refuses every redeem — a redeem fee whose exponent is not -4, a reserve floor or par
 * tolerance whose exponent is not -6 or -9, or a price outside the par band. Otherwise the redeem pays
 * its remainder out at par, so the remainder must stay within the virtual supply and within what the
 * vault pays above its reserve floor, and within the hyUSD mint's supply; and the fee the input pays
 * must fit the room the hyUSD fee vault has left (sauce-recipes' second cap). The capacity is at
 * most U64, as sauce-recipes' is.
 */
export function hyloRedeemCapacity(live: HyloLiveState, priceScale: bigint): bigint {
  const {
    redeemFeeBits,
    redeemFeeExpByte,
    reserveFloorBits,
    reserveFloorExpByte,
    vsupply,
    vaultBalance,
    stablecoinMintSupply,
    stablecoinFeeVaultBalance,
  } = live;
  if (redeemFeeBits >= N4_ONE) return 0n;
  if (redeemFeeExpByte !== REDEEM_FEE_EXP_BYTE) return 0n;
  if (reserveFloorExpByte !== RESERVE_FLOOR_EXP_BYTE) return 0n;
  if (!parAndConfidenceOk(live, priceScale)) return 0n;
  // The program refuses below the floor even a redeem that pays nothing (measured: vault 1, input 1).
  if (vaultBalance < reserveFloorBits) return 0n;
  const spendable = vaultBalance - reserveFloorBits;
  let payable = spendable < vsupply ? spendable : vsupply;
  if (stablecoinMintSupply < payable) payable = stablecoinMintSupply;
  let capacity = maxInForRemainingCap(payable, redeemFeeBits);
  // sauce-recipes' outer bound: an instruction amount is a u64, so no larger input is quoted.
  if (capacity > U64_MAX) capacity = U64_MAX;
  // sauce-recipes' second cap: the fee an input pays must fit the hyUSD fee vault. A zero fee pays
  // nothing into it, so it never caps.
  if (redeemFeeBits > 0n) {
    const feeRoom = ((U64_MAX - stablecoinFeeVaultBalance) * N4_ONE) / redeemFeeBits;
    if (feeRoom < capacity) capacity = feeRoom;
  }
  return capacity;
}

/**
 * TS mirror of the emitted redeem (bToA) fragment: the input less the redeem fee, paid at par.
 * `x` is already clamped to the capacity above. `_priceScale` is not used: the redeem pays at par.
 * The argument keeps the three-argument signature `hyloRedeemOut(live, priceScale, x)` that main
 * exports, so a caller of the export is not broken.
 */
export function hyloRedeemOut(live: HyloLiveState, _priceScale: bigint, x: bigint): bigint {
  return remainderAfterFee(x, live.redeemFeeBits);
}

/**
 * Note: neither this nor the ladder's `quoteRefs` attaches {@link HYLO_ACCOUNT} — the quote
 * fragment never reads it live (`Hylo.protocol_paused` is a prepare-time-only self-drop via
 * `hyloGate`, see module header GATES), so attaching it here would waste an account slot for
 * nothing; it still rides the swap CPI's own account list (`swapAccounts`), which the real
 * on-chain instruction requires regardless.
 */
function quoteAccounts(_cfg: PoolConfig): VenueAccount[] {
  // The vault ref is fetched UNCONDITIONALLY (both directions) even though the mint direction's
  // ON-CHAIN fragment never reads it (see emitSetup) — depthReserves/continuousFees (the
  // off-chain relative-depth ranking, not the compiled bytecode) read it for BOTH directions, and
  // omitting it here for aToB would leave `state` missing the account those need at prepare time.
  // The hyUSD mint and fee vault are attached the same way, in both directions: the mint's and the
  // redeem's caps read them (see hyloMintCapacity and hyloRedeemCapacity), and referenceQuote reads
  // the live state for both directions, so a state without them would throw there. A cook that also
  // swaps shares these slots, since swapAccounts names the same refs.
  return [
    { ref: `${SLUG}:pair`, address: USDC_PAIR_ACCOUNT },
    { ref: `${SLUG}:pyth`, address: USDC_USD_PYTH_FEED },
    { ref: `${SLUG}:vault`, address: USDC_COLLATERAL_VAULT },
    { ref: `${SLUG}:stablecoinMint`, address: HYUSD_MINT },
    { ref: `${SLUG}:stablecoinFeeVault`, address: STABLECOIN_FEE_VAULT },
  ];
}

function emitQuote(cfg: PoolConfig, i: number, amountIn: bigint): string {
  const c = asHyloConfig(cfg);
  const p = `h${i}`; // local-variable namespace for THIS call site (i-scoped)
  return [...readLines(c, p), ...arithmeticLines(c, p, p, String(amountIn), `q${i}`)].join("\n");
}

/**
 * The LIVE reads each direction's quote needs, read ONCE per trade (matching
 * every other family's emitSetup/arithmetic split — see perena.ts's
 * `readLines` for the identical convention). `p` namespaces the LOCAL
 * VARIABLES only (call-site-scoped, so multiple `emitQuote` sites never
 * collide) — the ACCOUNT REFS below are the STABLE `${SLUG}:pair`/`:pyth`/
 * `:vault` names from `quoteAccounts` (this family has exactly one instance
 * of each, unlike a multi-pool family whose ref must key off the pool
 * address), so every call site shares one deduplicated account slot.
 */
function readLines(c: HyloPoolConfig, p: string): string[] {
  // Account model (RS/svm target): reads go through main()'s ordered `acc<k>`
  // params (k = the ref's index in quoteAccounts) — [pair=acc0, pyth=acc1,
  // vault=acc2, stablecoin mint=acc3, stablecoin fee vault=acc4] — not
  // `accountUint("<ref>", …)`. `accountUint` lowered to CAST_LE, so `.toLe()` is the exact
  // endianness match.
  const pair = "acc0";
  const pyth = "acc1";
  const mint = "acc3";
  const lines = [
    `  const ${p}price = svm.sload(${pyth}, ${OFF_PYTH_PRICE}, 8).toLe();`,
    `  const ${p}conf = svm.sload(${pyth}, ${OFF_PYTH_CONF}, 8).toLe();`,
    `  const ${p}parBits = svm.sload(${pair}, ${OFF_PAR_TOLERANCE_BITS}, 8).toLe();`,
    `  const ${p}parExp = svm.sload(${pair}, ${OFF_PAR_TOLERANCE_EXP}, 1).toLe();`,
    `  const ${p}confTol = svm.sload(${pair}, ${OFF_ORACLE_CONF_TOLERANCE_BITS}, 8).toLe();`,
    `  const ${p}confTolExp = svm.sload(${pair}, ${OFF_CONF_TOLERANCE_EXP}, 1).toLe();`,
    `  const ${p}mintSupply = svm.sload(${mint}, ${MINT_SUPPLY_OFFSET}, 8).toLe();`,
    `  const ${p}vsupply = svm.sload(${pair}, ${OFF_VIRTUAL_STABLECOIN_SUPPLY_BITS}, 8).toLe();`,
  ];
  if (c.direction === "aToB") {
    // Only the mint charges the mint fee, so only the mint reads its rate and exponent.
    lines.push(
      `  const ${p}fee = svm.sload(${pair}, ${OFF_SWAP_FEE_BITS}, 8).toLe();`,
      `  const ${p}feeExp = svm.sload(${pair}, ${OFF_SWAP_FEE_EXP}, 1).toLe();`,
    );
  }
  if (c.direction === "bToA") {
    const vault = "acc2";
    const feeVault = "acc4";
    lines.push(
      `  const ${p}vault = svm.sload(${vault}, ${TOKEN_ACCOUNT_AMOUNT_OFFSET}, 8).toLe();`,
      `  const ${p}floor = svm.sload(${pair}, ${OFF_RESERVE_FLOOR_BITS}, 8).toLe();`,
      `  const ${p}floorExp = svm.sload(${pair}, ${OFF_RESERVE_FLOOR_EXP}, 1).toLe();`,
      `  const ${p}rfee = svm.sload(${pair}, ${OFF_REDEEM_FEE_BITS}, 8).toLe();`,
      `  const ${p}rfeeExp = svm.sload(${pair}, ${OFF_REDEEM_FEE_EXP}, 1).toLe();`,
      `  const ${p}feeCash = svm.sload(${feeVault}, ${TOKEN_ACCOUNT_AMOUNT_OFFSET}, 8).toLe();`,
    );
  }
  return lines;
}

/** Statement lines computing `outVar` from expression `x`, referencing the already-read `p`-prefixed locals. */
function arithmeticLines(
  c: HyloPoolConfig,
  p: string,
  tmp: string,
  x: string,
  outVar: string,
): string[] {
  const scale = c.priceScale.toString();
  // Both legs gate on the par band and the confidence tolerance (parAndConfidenceOk) and pay the input
  // less its fee at par (remainderAfterFee): one emitted copy of each, whichever direction it is.
  const paidAfterFee = (fee: string): string => `Math.mulDiv(${x}, 10000 - ${fee}, 10000)`;
  const band = [
    `  let ${outVar} = 0;`,
    `  const ${tmp}priceN9 = ${p}price * ${scale};`,
    `  let ${tmp}dist = 0;`,
    `  if (${tmp}priceN9 > 1000000000) { ${tmp}dist = ${tmp}priceN9 - 1000000000; }`,
    `  if (${tmp}priceN9 <= 1000000000) { ${tmp}dist = 1000000000 - ${tmp}priceN9; }`,
  ];
  const inBand = `${p}parExp == ${PAR_TOLERANCE_EXP_BYTE} && ${p}confTolExp == ${CONF_TOLERANCE_EXP_BYTE} && ${tmp}dist <= ${p}parBits && ${p}conf * 1000000000 < (${p}confTol + 1) * ${p}price`;
  if (c.direction === "aToB") {
    return [
      ...band,
      `  if (${x} > 0 && ${p}fee < 10000 && ${p}feeExp == ${MINT_FEE_EXP_BYTE} && ${inBand}) {`,
      `    let ${tmp}taken = ${p}mintSupply;`,
      `    if (${p}vsupply > ${tmp}taken) { ${tmp}taken = ${p}vsupply; }`,
      `    let ${tmp}cap = ((${U64_MAX} - ${tmp}taken + 1) * 10000 - 1) / (10000 - ${p}fee);`,
      `    if (${tmp}cap > ${U64_MAX}) { ${tmp}cap = ${U64_MAX}; }`,
      `    if (${x} <= ${tmp}cap) { ${outVar} = ${paidAfterFee(`${p}fee`)}; }`,
      "  }",
    ];
  }
  return [
    ...band,
    `  if (${x} > 0 && ${p}rfee < 10000 && ${p}rfeeExp == ${REDEEM_FEE_EXP_BYTE} && ${p}floorExp == ${RESERVE_FLOOR_EXP_BYTE} && ${inBand} && ${p}vault >= ${p}floor) {`,
    `    const ${tmp}spendable = ${p}vault - ${p}floor;`,
    `    let ${tmp}payable = ${p}vsupply;`,
    `    if (${tmp}spendable < ${p}vsupply) { ${tmp}payable = ${tmp}spendable; }`,
    `    if (${p}mintSupply < ${tmp}payable) { ${tmp}payable = ${p}mintSupply; }`,
    `    let ${tmp}cap = ((${tmp}payable + 1) * 10000 - 1) / (10000 - ${p}rfee);`,
    `    if (${tmp}cap > ${U64_MAX}) { ${tmp}cap = ${U64_MAX}; }`,
    `    let ${tmp}feeRoom = ${U64_MAX};`,
    `    if (${p}rfee > 0) { ${tmp}feeRoom = (${U64_MAX} - ${p}feeCash) * 10000 / ${p}rfee; }`,
    `    if (${tmp}feeRoom < ${tmp}cap) { ${tmp}cap = ${tmp}feeRoom; }`,
    `    if (${x} <= ${tmp}cap) { ${outVar} = ${paidAfterFee(`${p}rfee`)}; }`,
    "  }",
  ];
}

/**
 * Ordered account list BOTH `mint_stablecoin_usdc` and `redeem_stablecoin_usdc` expect (one
 * shared Anchor Accounts struct — see module header CPI). `refFn(role)` supplies the ref for
 * every program-derived account (the plain adapter keys it by a fixed `hylo:<role>` string, the
 * ladder keys it by slot — matching every other family's `buildSwap`/`buildSwapV2` split, e.g.
 * perena.ts's `perenaAccounts`). The `pair`/`pyth`/`vault` roles are named to MATCH
 * `quoteAccounts`/`quoteRefs` exactly (same ref string) — those refs are shared, deduplicated
 * slots between the quote read and the CPI's own (writable) use of the same accounts, exactly
 * like perena.ts's `pool` ref.
 */
function swapAccounts(
  c: HyloPoolConfig,
  user: SwapUser,
  refFn: (role: string) => string,
): VenueAccount[] {
  const ro = (role: string, addr: Address): VenueAccount => ({ ref: refFn(role), address: addr });
  const rw = (role: string, addr: Address): VenueAccount => ({
    ref: refFn(role),
    address: addr,
    writable: true,
  });
  const userUsdcTa = c.direction === "aToB" ? user.inAta : user.outAta;
  const userStablecoinTa = c.direction === "aToB" ? user.outAta : user.inAta;
  return [
    { ref: user.owner, signer: true },
    ro("hylo", HYLO_ACCOUNT),
    rw("pair", USDC_PAIR_ACCOUNT),
    ro("stablecoinAuth", STABLECOIN_AUTH),
    ro("usdcVaultAuth", USDC_VAULT_AUTH),
    ro("usdcFeeAuth", USDC_FEE_AUTH),
    ro("stablecoinFeeAuth", STABLECOIN_FEE_AUTH),
    rw("vault", USDC_COLLATERAL_VAULT),
    rw("usdcFeeVault", USDC_FEE_VAULT),
    rw("stablecoinFeeVault", STABLECOIN_FEE_VAULT),
    { ref: userStablecoinTa, writable: true }, // user_stablecoin_ta
    { ref: userUsdcTa, writable: true }, // user_usdc_ta
    rw("stablecoinMint", HYUSD_MINT),
    ro("usdcMint", USDC_MINT),
    ro("pyth", USDC_USD_PYTH_FEED),
    ro("tokenProgram", TOKEN_PROGRAM),
    ro("eventAuthority", EVENT_AUTHORITY),
    ro("program", HYLO_PROGRAM_ID),
  ];
}

function buildSwap(cfg: PoolConfig, user: SwapUser, amountIn: bigint): VenueSwap {
  const c = asHyloConfig(cfg);
  const disc =
    c.direction === "aToB"
      ? MINT_STABLECOIN_USDC_DISCRIMINATOR
      : REDEEM_STABLECOIN_USDC_DISCRIMINATOR;
  const data = new Uint8Array(8 + 8 + 1);
  data.set(disc, 0);
  new DataView(data.buffer).setBigUint64(8, amountIn, true);
  data.set(SLIPPAGE_CONFIG_NONE, 16);
  return {
    programId: HYLO_PROGRAM_ID,
    data,
    accounts: swapAccounts(c, user, (role) => `${SLUG}:${role}`),
  };
}

/**
 * TS mirror of `emitQuote`/the ladder's cold quote — LAMPORT-EXACT to the on-chain fragment,
 * which performs NO pause/oracle-staleness check itself (that is a prepare-time-only self-drop
 * via `hyloGate`, see module header GATES) — only the par band, confidence, fee and capacity guards
 * the fragment carries, matching every field this reads live.
 */
function referenceQuote(cfg: PoolConfig, state: AccountBytesMap, amountIn: bigint): bigint {
  const c = asHyloConfig(cfg);
  const live = liveStateFrom(state);
  if (c.direction === "aToB") {
    const mintCap = hyloMintCapacity(live, c.priceScale);
    return amountIn > mintCap ? 0n : hyloMintOut(live, c.priceScale, amountIn);
  }
  const cap = hyloRedeemCapacity(live, c.priceScale);
  // Above the capacity the program refuses the redeem, so the quote is zero, not the capacity's payout.
  return amountIn > cap ? 0n : hyloRedeemOut(live, c.priceScale, amountIn);
}

export const hylo: SvmVenueAdapter = {
  slug: SLUG,
  kind: "constant-product",
  programId: HYLO_PROGRAM_ID,
  fetchPoolConfig,
  quoteAccounts,
  emitQuote,
  buildSwap,
  referenceQuote,
};
