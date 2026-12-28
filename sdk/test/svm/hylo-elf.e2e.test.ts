/**
 * The Hylo exchange program's mint and redeem, held to what the program pays. Every case executes
 * the program itself (mainnet's ELF at HYEXCH…, the `hylo` pin in `fixtures/svm-exact-in-programs/
 * manifest.json`, sha256 a201e7c8…, redeployed at slot 484009318) in LiteSVM, on the accounts of one
 * finalized read at slot 486821645 (`fixtures/hylo`, its provenance beside it), sending the
 * instruction the adapter's own `buildSwap` builds. It then holds, case by case:
 *
 *   - the program's payout is the literal in the table, and the quote the SDK gives for the same
 *     state is that payout exactly: `hylo.referenceQuote`, and the emitted quote fragment executed on
 *     the engine, so neither the TypeScript mirror nor the SauceScript it mirrors can drift from the
 *     program;
 *   - where the program refuses, it refuses with the table's error (name and number, from its own
 *     log), moves nothing, and both quotes are 0.
 *
 * The literals were measured on that ELF, never derived from the SDK: a case that fails is a
 * disagreement between the SDK and the program, and its expected value is not edited to fit.
 * `venues/hylo.test.ts` and `hylo-quote.e2e.test.ts` compare the SDK's fragment with its own mirror
 * and do not execute Hylo, so neither can tell the quote from the program's behaviour.
 *
 * The stale feed is not in the quote: the program refuses a feed past its publish time plus the
 * pair's interval, and the SDK's gate (`hyloGate`) refuses the same, so the stale cases here hold the
 * program to that threshold alone.
 *
 * GATED on the engine artifacts like every engine-executing suite, and a hard failure without them
 * in CI (`engine-harness.ts`); the Hylo ELF itself comes from `fetch-program-fixtures`.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { AccountRole, generateKeyPairSigner } from "@solana/kit";
import type { Address, Instruction } from "@solana/kit";
import { Clock } from "litesvm";
import { buildComputeBudgetPrepend } from "../../src/svm/index.js";
import {
  HYLO_PROGRAM_ID,
  HYUSD_MINT,
  hylo,
  hyloMintCapacity,
  hyloRedeemCapacity,
  liveStateFrom,
  USDC_COLLATERAL_VAULT,
  USDC_MINT,
  USDC_PAIR_ACCOUNT,
  USDC_USD_PYTH_FEED,
} from "../../src/svm/venues/hylo/index.js";
import type { HyloPoolConfig } from "../../src/svm/venues/hylo/index.js";
import type { VenueAccount } from "../../src/svm/venues/types.js";
import { compileSvm, wrapQuoteMain } from "./rs-compile.js";
import { fixtureBytesMap, fixtureData, fixtureLoader, loadFixtures } from "./fixtures.js";
import type { AccountFixture } from "./fixtures.js";
import {
  describeSvm,
  execute,
  expectOk,
  loadFixtureAccounts,
  sendInstructions,
  setTokenAccount,
  startEngine,
  tokenAmount,
  toBigInt,
} from "./engine-harness.js";
import type { ExecutableOutput } from "./engine-harness.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROGRAMS = join(HERE, "..", "fixtures", "svm-exact-in-programs");
const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111";

const PROVENANCE = JSON.parse(
  readFileSync(join(HERE, "fixtures", "hylo-provenance.json"), "utf8"),
) as {
  slot: number;
  unixTimestamp: string;
};
/** The slot and the cluster time of the fixtures (`hylo-provenance.json`). */
const FIXTURE_SLOT = BigInt(PROVENANCE.slot);
const FIXTURE_UNIX = BigInt(PROVENANCE.unixTimestamp);

const FIXTURES: AccountFixture[] = loadFixtures(join(HERE, "fixtures", "hylo")).filter(
  (fixture) => fixture.address !== CLOCK_SYSVAR,
);

// Byte offsets: the SPL token account's amount, the UsdcPair's mint and redeem fees, virtual supply
// and par and confidence exponents, the hyUSD mint's supply, and the feed's price, confidence and
// publish time.
const TOKEN_AMOUNT = 64;
const PAIR_FEE = 10;
const PAIR_FEE_EXP = 18;
const PAIR_REDEEM_FEE_EXP = 63;
const PAIR_VIRTUAL_SUPPLY = 36;
const PAIR_CONF_EXP = 35;
const PAIR_PAR_EXP = 54;
const MINT_SUPPLY = 36;
const PYTH_PRICE = 73;
const PYTH_CONF = 81;
const PYTH_PUBLISH = 93;

const HUGE = 1_000_000_000_000_000n;
const FLOOR = 300_000_000_000n; // the pair's reserve floor, 300,000 USDC
const U64_MAX = (1n << 64n) - 1n;

/** The feed's publish time, the clock the stale cases are measured against. */
const PUBLISH = new DataView(
  fixtureData(FIXTURES.find((fixture) => fixture.address === USDC_USD_PYTH_FEED) as AccountFixture)
    .buffer,
).getBigInt64(PYTH_PUBLISH, true);

/** The error codes the table names, as the program logs them (`Error Code: <name>. Error Number: <code>`). */
const ERRORS = {
  FixValueConversion: 13096,
  InvalidNumericConversion: 4102,
  MintOverflow: 13052,
  PythOracleConfidence: 13011,
  PythOracleOutdated: 13015,
  ZeroAmount: 13108,
  BurnUnderflow: 13053,
  ParToleranceExceeded: 13115,
  UsdcReserveBelowMinimum: 13120,
  /** Not an Anchor error: the program's own checked addition of the hyUSD supply overflows. */
  Overflow: 0,
} as const;

/** What the program did with the trade: the tokens it paid out, or the error it refused with. */
type Program = { pays: bigint } | { refuses: keyof typeof ERRORS };

/** The state a case overwrites on the live accounts. */
interface State {
  /** The USDC collateral vault's amount. */
  vault?: bigint;
  /** The UsdcPair's virtual stablecoin supply. */
  virtualSupply?: bigint;
  /** The hyUSD mint's supply. */
  mintSupply?: bigint;
  /** The mint fee, N4 bps (UsdcPair bytes 10..18). */
  mintFee?: bigint;
  /** The mint fee's exponent byte (UsdcPair byte 18, -4 on the live pair). */
  mintFeeExp?: number;
  /** The redeem fee's exponent byte (UsdcPair byte 63, -4 on the live pair). */
  redeemFeeExp?: number;
  /** The feed's price and confidence words (exponent -8). */
  price?: bigint;
  conf?: bigint;
  /** The par band's and the confidence tolerance's exponent bytes (-9 on the live pair). */
  parExpByte?: number;
  confExpByte?: number;
}

interface Case {
  label: string;
  state?: State;
  /** The amount in: hyUSD to redeem, or USDC to mint. */
  amountIn: bigint;
  /** What `hyloMintCapacity` or `hyloRedeemCapacity` is for the state: the largest input the program
   *  accepts, 0 where it refuses every trade. */
  capacity: bigint;
  program: Program;
}

/** The capacity of the default redeem state: 100,000 USDC above the floor, less the 20 bps redeem fee. */
const REDEEM_CAPACITY = 100_200_400_802n;

/** The redeem: the par band, the oracle's confidence, the reserve floor and the virtual supply. */
const REDEEM_CASES: Case[] = [
  {
    label: "redeem, redeem fee 20 bps with exponent 0: refused, the fee's exponent is not -4",
    state: { redeemFeeExp: 0 },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "FixValueConversion" },
  },
  {
    label: "redeem, par tolerance exponent -8 on the live -9: refused",
    state: { parExpByte: 0xf8 },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "FixValueConversion" },
  },
  {
    label: "redeem, confidence tolerance exponent -8 on the live -9: refused",
    state: { confExpByte: 0xf8 },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "InvalidNumericConversion" },
  },
  {
    label: "redeem, in band, at the capacity: pays the headroom above the floor",
    amountIn: 100_200_400_802n,
    capacity: REDEEM_CAPACITY,
    program: { pays: 100_000_000_000n },
  },
  {
    label: "redeem, in band, one above the capacity: refused below the reserve floor",
    amountIn: 100_200_400_803n,
    capacity: REDEEM_CAPACITY,
    program: { refuses: "UsdcReserveBelowMinimum" },
  },
  {
    label: "redeem, in band, 1,000 hyUSD: pays par less the 20 bps redeem fee",
    amountIn: 1_000_000_000n,
    capacity: REDEEM_CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "redeem, price 0.999, the band's lower edge: pays",
    state: { price: 99_900_000n },
    amountIn: 1_000_000_000n,
    capacity: REDEEM_CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "redeem, price 0.998999, one raw unit below the band: refused",
    state: { price: 99_899_999n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "ParToleranceExceeded" },
  },
  {
    label: "redeem, price 1.001, the band's upper edge: pays",
    state: { price: 100_100_000n },
    amountIn: 1_000_000_000n,
    capacity: REDEEM_CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "redeem, price 1.001001, one raw unit above the band: refused",
    state: { price: 100_100_001n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "ParToleranceExceeded" },
  },
  {
    label: "redeem, confidence 149968, at the oracle's tolerance at the live price: pays",
    state: { conf: 149_968n },
    amountIn: 1_000_000_000n,
    capacity: REDEEM_CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "redeem, confidence 149969, one raw unit past the tolerance: refused",
    state: { conf: 149_969n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "PythOracleConfidence" },
  },
  {
    label: "redeem, vault one base unit under the floor, price 1.001: refused for 1 hyUSD",
    state: { vault: FLOOR - 1n, price: 100_100_000n },
    amountIn: 1n,
    capacity: 0n,
    program: { refuses: "UsdcReserveBelowMinimum" },
  },
  {
    label: "redeem, vault at the floor: 1 hyUSD, which pays nothing out of the vault",
    state: { vault: FLOOR },
    amountIn: 1n,
    capacity: 1n,
    program: { pays: 0n },
  },
  {
    label: "redeem, vault at the floor: 2 hyUSD, which pays 1 below it, refused",
    state: { vault: FLOOR },
    amountIn: 2n,
    capacity: 1n,
    program: { refuses: "UsdcReserveBelowMinimum" },
  },
  {
    label: "redeem, virtual supply 5e10, at the capacity it sets: pays the supply",
    state: { virtualSupply: 50_000_000_000n },
    amountIn: 50_100_200_401n,
    capacity: 50_100_200_401n,
    program: { pays: 50_000_000_000n },
  },
  {
    label: "redeem, virtual supply 5e10, one above the capacity it sets: refused",
    state: { virtualSupply: 50_000_000_000n },
    amountIn: 50_100_200_402n,
    capacity: 50_100_200_401n,
    program: { refuses: "BurnUnderflow" },
  },
  {
    label: "redeem, price 1.00049293, confidence 150074: pays, the rounding decides",
    state: { price: 100_049_293n, conf: 150_074n },
    amountIn: 1_000_000_000n,
    capacity: REDEEM_CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "redeem, price 1.00049293, confidence 150075, one past the rounding: refused",
    state: { price: 100_049_293n, conf: 150_075n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "PythOracleConfidence" },
  },
  {
    label: "redeem, price 0.99999930, confidence 149999: pays, the rounding decides",
    state: { price: 99_999_300n, conf: 149_999n },
    amountIn: 1_000_000_000n,
    capacity: REDEEM_CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "redeem, price 0.99999930, confidence 150000, one past the rounding: refused",
    state: { price: 99_999_300n, conf: 150_000n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "PythOracleConfidence" },
  },
];

/**
 * The mint: at par, inside the band, less the mint fee, against the same gates as the redeem. The
 * default state's virtual supply is HUGE, so a default mint's room under u64 is U64 - HUGE.
 */
const MINT_CASES: Case[] = [
  {
    label: "mint, mint fee 50 bps with exponent 0: refused, the fee's exponent is not -4",
    state: { mintFee: 50n, mintFeeExp: 0 },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "FixValueConversion" },
  },
  {
    label: "mint, mint fee 50 bps with exponent -6: refused, the fee's exponent is not -4",
    state: { mintFee: 50n, mintFeeExp: 0xfa },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "FixValueConversion" },
  },
  {
    label: "mint, mint fee 0 with exponent 0: refused, the fee's exponent is not -4 at no fee",
    state: { mintFee: 0n, mintFeeExp: 0 },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "FixValueConversion" },
  },
  {
    label: "mint, mint fee 0 with exponent -6: refused, the fee's exponent is not -4 at no fee",
    state: { mintFee: 0n, mintFeeExp: 0xfa },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "FixValueConversion" },
  },
  {
    label: "mint, virtual supply U64 - 1000, 1,000 in: pays 1,000, the room under u64",
    state: { virtualSupply: U64_MAX - 1_000n },
    amountIn: 1_000n,
    capacity: 1_000n,
    program: { pays: 1_000n },
  },
  {
    label: "mint, virtual supply U64 - 1000, one past the room: refused, the supply overflows",
    state: { virtualSupply: U64_MAX - 1_000n },
    amountIn: 1_001n,
    capacity: 1_000n,
    program: { refuses: "MintOverflow" },
  },
  {
    label: "mint, par tolerance exponent -8 on the live -9: refused",
    state: { parExpByte: 0xf8 },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "FixValueConversion" },
  },
  {
    label: "mint, confidence tolerance exponent -8 on the live -9: refused",
    state: { confExpByte: 0xf8 },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "InvalidNumericConversion" },
  },
  {
    label: "mint, the live price 0.99979: pays par, the price is not in the payout",
    amountIn: 1_000_000_000n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1_000_000_000n },
  },
  {
    label: "mint, price 0.999, the band's lower edge: pays",
    state: { price: 99_900_000n },
    amountIn: 1_000_000_000n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1_000_000_000n },
  },
  {
    label: "mint, price 0.999 one raw unit below the band: refused",
    state: { price: 99_899_999n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "ParToleranceExceeded" },
  },
  {
    label: "mint, price 1.001, the band's upper edge: pays",
    state: { price: 100_100_000n },
    amountIn: 1_000_000_000n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1_000_000_000n },
  },
  {
    label: "mint, price 1.001001, one raw unit above the band: refused",
    state: { price: 100_100_001n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "ParToleranceExceeded" },
  },
  {
    label: "mint, price 0.99, outside the band: refused",
    state: { price: 99_000_000n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "ParToleranceExceeded" },
  },
  {
    label: "mint, confidence 150000 at par, the tolerance's edge: pays",
    state: { price: 100_000_000n, conf: 150_000n },
    amountIn: 1_000_000_000n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1_000_000_000n },
  },
  {
    label: "mint, confidence 150001 at par, one raw unit past the tolerance: refused",
    state: { price: 100_000_000n, conf: 150_001n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "PythOracleConfidence" },
  },
  {
    label: "mint, confidence 149968 at the live price: pays",
    state: { conf: 149_968n },
    amountIn: 1_000_000_000n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1_000_000_000n },
  },
  {
    label: "mint, confidence 149969 at the live price, one raw unit past: refused",
    state: { conf: 149_969n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "PythOracleConfidence" },
  },
  {
    label: "mint, zero input: refused",
    amountIn: 0n,
    capacity: U64_MAX - HUGE,
    program: { refuses: "ZeroAmount" },
  },
  {
    label: "mint, 1 base unit: pays 1",
    amountIn: 1n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1n },
  },
  {
    label: "mint, 999 base units: pays 999",
    amountIn: 999n,
    capacity: U64_MAX - HUGE,
    program: { pays: 999n },
  },
  {
    label: "mint, 1 USDC: pays 1 hyUSD",
    amountIn: 1_000_000n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1_000_000n },
  },
  {
    label: "mint, 1,000,000 USDC: pays 1,000,000 hyUSD",
    amountIn: 1_000_000_000_000n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1_000_000_000_000n },
  },
  {
    label: "mint, 50 bps fee, 1 base unit: pays 0",
    state: { mintFee: 50n },
    amountIn: 1n,
    capacity: U64_MAX,
    program: { pays: 0n },
  },
  {
    label: "mint, 50 bps fee, 3 base units: pays 2",
    state: { mintFee: 50n },
    amountIn: 3n,
    capacity: U64_MAX,
    program: { pays: 2n },
  },
  {
    label: "mint, 50 bps fee, 999 base units: pays 994",
    state: { mintFee: 50n },
    amountIn: 999n,
    capacity: U64_MAX,
    program: { pays: 994n },
  },
  {
    label: "mint, 50 bps fee, 1 USDC: pays 995,000",
    state: { mintFee: 50n },
    amountIn: 1_000_000n,
    capacity: U64_MAX,
    program: { pays: 995_000n },
  },
  {
    label: "mint, 50 bps fee, 1,000 USDC + 3: pays 995,000,002",
    state: { mintFee: 50n },
    amountIn: 1_000_000_003n,
    capacity: U64_MAX,
    program: { pays: 995_000_002n },
  },
  {
    label: "mint, 1 bps fee, 99 base units: pays 98",
    state: { mintFee: 1n },
    amountIn: 99n,
    capacity: U64_MAX,
    program: { pays: 98n },
  },
  {
    label: "mint, 1 bps fee, 100 base units: pays 99",
    state: { mintFee: 1n },
    amountIn: 100n,
    capacity: U64_MAX,
    program: { pays: 99n },
  },
  {
    label: "mint, 1 bps fee, 1,000 USDC: pays 999,900,000",
    state: { mintFee: 1n },
    amountIn: 1_000_000_000n,
    capacity: U64_MAX,
    program: { pays: 999_900_000n },
  },
  {
    label: "mint, 3,333 bps fee, 7 base units: pays 4",
    state: { mintFee: 3_333n },
    amountIn: 7n,
    capacity: U64_MAX,
    program: { pays: 4n },
  },
  {
    label: "mint, 3,333 bps fee, 1,000 USDC: pays 666,700,000",
    state: { mintFee: 3_333n },
    amountIn: 1_000_000_000n,
    capacity: U64_MAX,
    program: { pays: 666_700_000n },
  },
  {
    label: "mint, hyUSD supply U64 - 1000, 1,000 in: pays 1,000, the room under u64",
    state: { mintSupply: U64_MAX - 1_000n },
    amountIn: 1_000n,
    capacity: 1_000n,
    program: { pays: 1_000n },
  },
  {
    label: "mint, hyUSD supply U64 - 1000, one past the room: refused, the supply overflows",
    state: { mintSupply: U64_MAX - 1_000n },
    amountIn: 1_001n,
    capacity: 1_000n,
    program: { refuses: "Overflow" },
  },
  {
    label: "mint, 50 bps fee, hyUSD supply U64 - 995,000,000, 1,000,000,001 in: pays 995,000,000",
    state: { mintFee: 50n, mintSupply: U64_MAX - 995_000_000n },
    amountIn: 1_000_000_001n,
    capacity: 1_000_000_001n,
    program: { pays: 995_000_000n },
  },
  {
    label: "mint, 50 bps fee, the same supply, 1,000,000,002 in: refused, the supply overflows",
    state: { mintFee: 50n, mintSupply: U64_MAX - 995_000_000n },
    amountIn: 1_000_000_002n,
    capacity: 1_000_000_001n,
    program: { refuses: "Overflow" },
  },
  {
    label: "mint, price 1.00049293, confidence 150074, 50 bps: pays 995,000, the rounding decides",
    state: { price: 100_049_293n, conf: 150_074n, mintFee: 50n },
    amountIn: 1_000_000n,
    capacity: U64_MAX,
    program: { pays: 995_000n },
  },
  {
    label: "mint, price 1.00049293, confidence 150075, one past the rounding: refused",
    state: { price: 100_049_293n, conf: 150_075n, mintFee: 50n },
    amountIn: 1_000_000n,
    capacity: 0n,
    program: { refuses: "PythOracleConfidence" },
  },
  {
    label: "mint, price 0.99999930, confidence 149999, pays par: the rounding decides",
    state: { price: 99_999_300n, conf: 149_999n },
    amountIn: 1_000_000_000n,
    capacity: U64_MAX - HUGE,
    program: { pays: 1_000_000_000n },
  },
  {
    label: "mint, price 0.99999930, confidence 150000, one past the rounding: refused",
    state: { price: 99_999_300n, conf: 150_000n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "PythOracleConfidence" },
  },
];

interface Outcome {
  /** The capacity the SDK reports for the case's state. */
  capacity: bigint;
  /** `hylo.referenceQuote`, the TypeScript mirror. */
  mirror: bigint;
  /** The emitted quote fragment, executed on the engine. */
  fragment: bigint;
  /** The program's transaction: whether it succeeded, and else its error and logs. */
  ok: boolean;
  err?: string;
  logs: string[];
  /** The error the program refused with: the Anchor error named in its log, or the overflow. */
  error?: { name: string; code: number };
  /** The tokens the user received, and the tokens it gave up. */
  paid: bigint;
  spent: bigint;
}

const patched = (
  list: AccountFixture[],
  address: string,
  mutate: (data: Uint8Array) => void,
): AccountFixture[] =>
  list.map((fixture) => {
    if (fixture.address !== address) return fixture;
    const data = fixtureData(fixture);
    mutate(data);
    return { ...fixture, base64Data: Buffer.from(data).toString("base64") };
  });

const setU64 = (offset: number, value: bigint) => (data: Uint8Array) =>
  new DataView(data.buffer).setBigUint64(offset, value, true);

const roleOf = (account: VenueAccount): AccountRole => {
  if (account.signer)
    return account.writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER;
  return account.writable ? AccountRole.WRITABLE : AccountRole.READONLY;
};

/** The error a program's log names: `Error Code: <name>. Error Number: <code>.`, or the overflow. */
const programError = (logs: string[]): { name: string; code: number } | undefined => {
  for (const line of logs) {
    const match = /Error Code: (\w+)\. Error Number: (\d+)\./.exec(line);
    if (match !== null) return { name: match[1] as string, code: Number(match[2]) };
  }
  if (logs.some((line) => line.includes("Operation overflowed")))
    return { name: "Overflow", code: 0 };
  return undefined;
};

/** One trade on the program: a mint (`aToB`, USDC in, hyUSD out) or a redeem (`bToA`). */
const run = async (
  direction: "aToB" | "bToA",
  amountIn: bigint,
  state: State = {},
  clockUnix: bigint = FIXTURE_UNIX,
): Promise<Outcome> => {
  let list = patched(
    FIXTURES,
    USDC_COLLATERAL_VAULT,
    setU64(TOKEN_AMOUNT, state.vault ?? 400_000_000_000n),
  );
  list = patched(list, USDC_PAIR_ACCOUNT, (data) => {
    setU64(PAIR_VIRTUAL_SUPPLY, state.virtualSupply ?? HUGE)(data);
    if (state.mintFee !== undefined) setU64(PAIR_FEE, state.mintFee)(data);
    if (state.mintFeeExp !== undefined) data[PAIR_FEE_EXP] = state.mintFeeExp;
    if (state.redeemFeeExp !== undefined) data[PAIR_REDEEM_FEE_EXP] = state.redeemFeeExp;
    if (state.parExpByte !== undefined) data[PAIR_PAR_EXP] = state.parExpByte;
    if (state.confExpByte !== undefined) data[PAIR_CONF_EXP] = state.confExpByte;
  });
  list = patched(list, USDC_USD_PYTH_FEED, (data) => {
    if (state.price !== undefined) setU64(PYTH_PRICE, state.price)(data);
    if (state.conf !== undefined) setU64(PYTH_CONF, state.conf)(data);
  });
  if (state.mintSupply !== undefined)
    list = patched(list, HYUSD_MINT, setU64(MINT_SUPPLY, state.mintSupply));

  const cfg: HyloPoolConfig = {
    ...((await hylo.fetchPoolConfig(fixtureLoader(list), USDC_PAIR_ACCOUNT)) as HyloPoolConfig),
    direction,
  };
  const bytes = fixtureBytesMap(list);
  const live = liveStateFrom(bytes);
  const capacity =
    direction === "aToB"
      ? hyloMintCapacity(live, cfg.priceScale)
      : hyloRedeemCapacity(live, cfg.priceScale);
  const mirror = hylo.referenceQuote!(cfg, bytes, amountIn, 0n);

  const harness = await startEngine(FIXTURE_UNIX);
  loadFixtureAccounts(harness, list);

  // The emitted fragment, run on the engine over the same accounts, before the swap moves any.
  const refs = hylo.quoteAccounts(cfg);
  const { bytecode, manifest } = compileSvm(
    wrapQuoteMain(refs.length, hylo.emitQuote(cfg, 0, amountIn), "q0"),
  );
  const fragment = toBigInt(
    expectOk(
      await execute(
        harness,
        { bytecode, manifest } as ExecutableOutput,
        Object.fromEntries(refs.map((ref, k) => [`acc${k}`, ref.address as Address])),
      ),
    ).returnData,
  );

  // The program itself, at the fixtures' slot and the case's time, called with the SDK's own instruction.
  const elf = new Uint8Array(gunzipSync(readFileSync(join(PROGRAMS, "hylo.so.gz"))));
  harness.svm.addProgram(HYLO_PROGRAM_ID, elf);
  harness.svm.warpToSlot(FIXTURE_SLOT);
  harness.svm.setClock(new Clock(FIXTURE_SLOT, 0n, 0n, 0n, clockUnix));
  const user = harness.payer.address;
  // The user holds the tokens it trades, no more: far below the mint's supply, as on chain.
  const inAta = setTokenAccount(
    harness,
    (await generateKeyPairSigner()).address,
    direction === "aToB" ? USDC_MINT : HYUSD_MINT,
    user,
    amountIn,
  );
  const outAta = setTokenAccount(
    harness,
    (await generateKeyPairSigner()).address,
    direction === "aToB" ? HYUSD_MINT : USDC_MINT,
    user,
    0n,
  );
  const swap = hylo.buildSwap(cfg, { owner: user, inAta, outAta }, amountIn);
  const instruction: Instruction = {
    programAddress: swap.programId,
    accounts: swap.accounts.map((account) => ({
      address: (account.address ?? account.ref) as Address,
      role: roleOf(account),
    })),
    data: swap.data,
  };
  const result = await sendInstructions(harness, [
    ...buildComputeBudgetPrepend({ unitLimit: 1_400_000 }),
    instruction,
  ]);
  return {
    capacity,
    mirror,
    fragment,
    ok: result.ok,
    err: result.ok ? undefined : result.err,
    logs: result.logs,
    error: result.ok ? undefined : programError(result.logs),
    paid: tokenAmount(harness, outAta),
    spent: amountIn - tokenAmount(harness, inAta),
  };
};

describeSvm("hylo mint and redeem, held to the program's payouts", () => {
  let hyloElf: Uint8Array;

  beforeAll(() => {
    const manifest = JSON.parse(readFileSync(join(PROGRAMS, "manifest.json"), "utf8")) as {
      programs: { name: string; programId: string; file: string; sha256: string }[];
    };
    const pin = manifest.programs.find((program) => program.name === "hylo");
    if (pin === undefined) throw new Error("manifest.json has no hylo program");
    expect(pin.programId).toBe(HYLO_PROGRAM_ID);
    hyloElf = new Uint8Array(gunzipSync(readFileSync(join(PROGRAMS, pin.file))));
    // A locally stale file is a different program: refuse it rather than measure the wrong one.
    expect(createHash("sha256").update(hyloElf).digest("hex")).toBe(pin.sha256);
  });

  it("runs the program pinned as hylo", () => {
    // The ELF the cases below run is the manifest's hylo pin, deployed at slot 484009318.
    expect(createHash("sha256").update(hyloElf).digest("hex")).toBe(
      "a201e7c87edcd8a8226e1d28096820165ba016f04f956642e67dce5a3a9c37eb",
    );
  });

  /** Holds one case: the capacity, the program's outcome, and both quotes. */
  // Amounts are compared as strings: a failure's values cross jest's worker boundary as JSON.
  const amounts = (outcome: Outcome) => ({
    capacity: String(outcome.capacity),
    mirror: String(outcome.mirror),
    fragment: String(outcome.fragment),
    paid: String(outcome.paid),
    spent: String(outcome.spent),
  });
  const expectCase = (outcome: Outcome, c: Case) => {
    const why = `${outcome.err ?? "ok"}\n${outcome.logs.join("\n")}`;
    if ("pays" in c.program) {
      expect({ ok: outcome.ok, why: outcome.ok ? "" : why }).toEqual({ ok: true, why: "" });
      expect(amounts(outcome)).toEqual({
        capacity: String(c.capacity),
        mirror: String(c.program.pays),
        fragment: String(c.program.pays),
        paid: String(c.program.pays),
        spent: String(c.amountIn),
      });
    } else {
      expect({ ok: outcome.ok, error: outcome.error, why: outcome.ok ? "" : why }).toEqual({
        ok: false,
        error: { name: c.program.refuses, code: ERRORS[c.program.refuses] },
        why,
      });
      expect(amounts(outcome)).toEqual({
        capacity: String(c.capacity),
        mirror: "0",
        fragment: "0",
        paid: "0",
        spent: "0",
      });
    }
  };

  it.each(REDEEM_CASES.map((c) => [c.label, c] as const))("%s", async (_label, c) => {
    expectCase(await run("bToA", c.amountIn, c.state), c);
  });

  it.each(MINT_CASES.map((c) => [c.label, c] as const))("%s", async (_label, c) => {
    expectCase(await run("aToB", c.amountIn, c.state), c);
  });

  it("refuses a mint at one second past the pair's interval after the publish time, and pays at the interval", async () => {
    // The program's staleness threshold, measured: publish + 60 pays, publish + 61 refused (13015).
    const at = await run("aToB", 1_000_000_000n, {}, PUBLISH + 60n);
    expect({ ok: at.ok, paid: String(at.paid) }).toEqual({ ok: true, paid: "1000000000" });
    const past = await run("aToB", 1_000_000_000n, {}, PUBLISH + 61n);
    expect({ ok: past.ok, error: past.error }).toEqual({
      ok: false,
      error: { name: "PythOracleOutdated", code: ERRORS.PythOracleOutdated },
    });
  });
});
