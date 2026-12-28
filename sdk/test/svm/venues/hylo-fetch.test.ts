/**
 * The Hylo adapter's fetchPoolConfig on the account mainnet holds now. The Hylo exchange account
 * grew from 511 to 639 bytes in ExtendHylo (mainnet slot 481925614), and the upgraded program
 * takes that layout, so the adapter must read it. The fixture is the live account at slot
 * 486821645 (test/svm/fixtures/hylo-provenance.json), and every value asserted is one
 * that account and its pair and oracle hold at that slot.
 */
import { resolve } from "node:path";
import {
  hylo,
  hyloGate,
  hyloMintOut,
  hyloRedeemCapacity,
  hyloRedeemOut,
  liveStateFrom,
  USDC_COLLATERAL_VAULT,
  USDC_PAIR_ACCOUNT,
  USDC_USD_PYTH_FEED,
} from "../../../src/svm/venues/hylo/index.js";
import type {
  HyloLiveState,
  HyloMintState,
  HyloPoolConfig,
} from "../../../src/svm/venues/hylo/index.js";
import type { AccountBytesMap } from "../../../src/svm/venues/types.js";
import { fixtureBytesMap, fixtureLoader, loadFixtures } from "../fixtures.js";

const FIXTURES = resolve(process.cwd(), "test/svm/fixtures/hylo");
const fixtures = loadFixtures(FIXTURES);

// Byte offsets the redeem reads (the adapter's module header), and the pyth price word.
const PAIR_VIRTUAL_SUPPLY = 36;
const PYTH_PRICE = 73;
const PYTH_CONF = 81;
const PAIR_PAR_TOLERANCE_EXP = 54;
const PAIR_REDEEM_FEE_EXP = 63;
const PAIR_RESERVE_FLOOR_EXP = 90;
const VAULT_AMOUNT = 64;
const HUGE = 1_000_000_000_000_000n;
const FLOOR = 300_000_000_000n;
// The USDC/USD feed's price scale (exponent -8). The redeem pays at par and ignores it; the export
// takes it, so the tests pass the feed's own.
const PRICE_SCALE = 10n;

const copyOf = (state: AccountBytesMap, address: string): Uint8Array => {
  const bytes = state[address];
  if (bytes === undefined) throw new Error(`fixture state has no ${address}`);
  return bytes.slice();
};

const withU64 = (state: AccountBytesMap, address: string, offset: number, value: bigint) => {
  const copy = copyOf(state, address);
  new DataView(copy.buffer).setBigUint64(offset, value, true);
  return { ...state, [address]: copy };
};

const withByte = (state: AccountBytesMap, address: string, offset: number, value: number) => {
  const copy = copyOf(state, address);
  copy[offset] = value;
  return { ...state, [address]: copy };
};

describe("hylo fetchPoolConfig on the upgraded Hylo account", () => {
  it("reads the 639-byte Hylo account, its pair and the USDC/USD feed at slot 486821645", async () => {
    const load = fixtureLoader(fixtures);
    await expect(hylo.fetchPoolConfig(load, USDC_PAIR_ACCOUNT)).resolves.toMatchObject({
      venue: "hylo",
      pool: USDC_PAIR_ACCOUNT,
      direction: "aToB",
      protocolPausedAtFetch: false,
      pairPausedAtFetch: false,
      verificationTagAtFetch: 1,
      priceRawAtFetch: 99_979_000n,
      intervalSecsAtFetch: 60n,
      priceScale: 10n,
    });
  });
});

describe("hylo quote helpers keep the signatures the export has always had", () => {
  it("prices the mint from the five fields it always read, typed as HyloMintState", () => {
    // A literal of only those five fields type-checks; a required redeem-only field would not.
    const mint: HyloMintState = {
      feeBits: 0n,
      vsupply: 1_000_000_000_000n,
      priceRaw: 100_000_000n,
      confRaw: 0n,
      vaultBalance: 0n,
    };
    // 1 USDC at a price of exactly 1.00 (raw 100000000, exponent -8) and a zero fee: 1 hyUSD.
    expect(hyloMintOut(mint, 10n, 1_000_000n)).toBe(1_000_000n);
  });

  it("takes the redeem's price scale second and the input last, so distinct values cannot swap", () => {
    const live = liveStateFrom(fixtureBytesMap(fixtures));
    // The redeem pays at par less its 20 bps fee: 1e6 in pays 998000, whatever the scale is.
    expect(hyloRedeemOut(live, 7n, 1_000_000n)).toBe(998_000n);
  });

  it("takes a redeem state with no mint fee exponent, which the mint's state adds to it", () => {
    // The mint fee's exponent is the mint's alone: a redeem state without it still satisfies
    // HyloLiveState, so a caller that builds one itself is not asked for the field.
    const full = liveStateFrom(fixtureBytesMap(fixtures));
    const { mintFeeExpByte: _mintFeeExpByte, ...redeem } = full;
    const live: HyloLiveState = redeem;
    expect(hyloRedeemOut(live, 7n, 1_000_000n)).toBe(998_000n);
    expect(hyloRedeemCapacity(live, 7n)).toBe(hyloRedeemCapacity(full, 7n));
  });
});

describe("hylo redeem against the live pair (slot 486821645)", () => {
  const base = fixtureBytesMap(fixtures);
  const redeemCfg = async (): Promise<HyloPoolConfig> => ({
    ...((await hylo.fetchPoolConfig(fixtureLoader(fixtures), USDC_PAIR_ACCOUNT)) as HyloPoolConfig),
    direction: "bToA",
  });

  /** The virtual supply is lifted so the vault's headroom above the floor is the binding cap. */
  const withRoomyLiquidity = (state: AccountBytesMap, vault: bigint): AccountBytesMap =>
    withU64(
      withU64(state, USDC_PAIR_ACCOUNT, PAIR_VIRTUAL_SUPPLY, HUGE),
      USDC_COLLATERAL_VAULT,
      VAULT_AMOUNT,
      vault,
    );

  /** The pyth price word set to `raw` (exponent -8, so 1 raw unit is 10 N9 units), confidence zero. */
  const withPrice = (state: AccountBytesMap, raw: bigint): AccountBytesMap =>
    withU64(state, USDC_USD_PYTH_FEED, PYTH_PRICE, raw);

  it("reads the redeem fee at bytes 55..63 (20 bps) and the par tolerance at 46..54 (1e6, exponent -9)", () => {
    const live = liveStateFrom(base);
    expect(live.redeemFeeBits).toBe(20n);
    expect(live.redeemFeeExpByte).toBe(0xfc);
    expect(live.parToleranceBits).toBe(1_000_000n);
    expect(live.parToleranceExpByte).toBe(0xf7);
    expect(live.feeBits).toBe(0n);
  });

  it("refuses every redeem on the live state, whose vault holds one base unit, under the floor", async () => {
    expect(hyloRedeemCapacity(liveStateFrom(base), (await redeemCfg()).priceScale)).toBe(0n);
  });

  it.each([
    ["at the floor's headroom", 100_000_000_000n],
    ["one base unit under it", 99_999_999_999n],
  ])(
    "caps the redeem at exactly what the vault pays above its floor, %s",
    async (_label, headroom) => {
      const state = withRoomyLiquidity(base, FLOOR + headroom);
      const cap = hyloRedeemCapacity(liveStateFrom(state), (await redeemCfg()).priceScale);
      expect(cap).toBeGreaterThan(0n);
      expect(hyloRedeemOut(liveStateFrom(state), PRICE_SCALE, cap)).toBeLessThanOrEqual(headroom);
      expect(hyloRedeemOut(liveStateFrom(state), PRICE_SCALE, cap + 1n)).toBeGreaterThan(headroom);
    },
  );

  it("refuses every redeem below the floor, and at the floor pays only the dust one unit rounds to", async () => {
    const scale = (await redeemCfg()).priceScale;
    // The program refuses below the floor even a redeem that pays nothing.
    expect(hyloRedeemCapacity(liveStateFrom(withRoomyLiquidity(base, FLOOR - 1n)), scale)).toBe(0n);
    // At the floor the vault can pay nothing more: one unit pays 0, two pay 1 and are refused.
    const atFloor = liveStateFrom(withRoomyLiquidity(base, FLOOR));
    const cap = hyloRedeemCapacity(atFloor, scale);
    expect(cap).toBe(1n);
    expect(hyloRedeemOut(atFloor, PRICE_SCALE, cap)).toBe(0n);
    expect(hyloRedeemOut(atFloor, PRICE_SCALE, cap + 1n)).toBeGreaterThan(0n);
  });

  it("keeps the virtual supply as a cap when it is below the vault's headroom", async () => {
    // The payable remainder is 1e9 base units. Inputs pay 0.2% less, so the largest input is
    // floor((1e9 + 1) * 10000 - 1) / 9980 = 1,002,004,009.
    const state = withU64(
      withRoomyLiquidity(base, 800_000_000_000n),
      USDC_PAIR_ACCOUNT,
      PAIR_VIRTUAL_SUPPLY,
      1_000_000_000n,
    );
    const cap = hyloRedeemCapacity(liveStateFrom(state), (await redeemCfg()).priceScale);
    expect(cap).toBe(1_002_004_009n);
    expect(hyloRedeemOut(liveStateFrom(state), PRICE_SCALE, cap)).toBe(1_000_000_000n);
    // One input past the capacity pays one base unit past the virtual supply: the boundary is the
    // capacity, and the mirror refuses it (quote zero) rather than paying the capacity's amount.
    expect(hyloRedeemOut(liveStateFrom(state), PRICE_SCALE, cap + 1n)).toBe(1_000_000_001n);
    expect(hylo.referenceQuote(await redeemCfg(), state, cap + 1n, 0n)).toBe(0n);
  });

  it.each([
    ["the redeem fee's exponent", PAIR_REDEEM_FEE_EXP],
    ["the reserve floor's exponent", PAIR_RESERVE_FLOOR_EXP],
    ["the par tolerance's exponent", PAIR_PAR_TOLERANCE_EXP],
  ])("refuses every redeem when %s is not the one the program requires", async (_label, offset) => {
    const state = withByte(
      withRoomyLiquidity(base, 400_000_000_000n),
      USDC_PAIR_ACCOUNT,
      offset,
      0,
    );
    const cfg = await redeemCfg();
    expect(hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale)).toBe(0n);
    expect(hylo.referenceQuote(cfg, state, 1_000_000n, 0n)).toBe(0n);
  });

  it("settles the redeem at par, less the redeem fee", async () => {
    const state = withRoomyLiquidity(base, 400_000_000_000n);
    const cfg = await redeemCfg();
    expect(hylo.referenceQuote(cfg, state, 1_000_000n, 0n)).toBe(998_000n);
    const cap = hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale);
    expect(hylo.referenceQuote(cfg, state, cap, 0n)).toBe((cap * 9_980n) / 10_000n);
  });

  it("pays the redeem inside the par band, edges included, and refuses it outside, on each side", async () => {
    const cfg = await redeemCfg();
    const roomy = withRoomyLiquidity(base, 400_000_000_000n);
    const quotable = (raw: bigint): boolean =>
      hyloRedeemCapacity(liveStateFrom(withPrice(roomy, raw)), cfg.priceScale) > 0n;
    // Price 0.999 and 1.001 sit exactly one tolerance (1e6 N9) from par: inside.
    expect(quotable(99_900_000n)).toBe(true);
    expect(quotable(100_100_000n)).toBe(true);
    // One raw unit (10 N9) further out is refused, as the program refuses (ParToleranceExceeded).
    expect(quotable(99_899_999n)).toBe(false);
    expect(quotable(100_100_001n)).toBe(false);
  });

  it("refuses the redeem when the oracle's confidence exceeds its tolerance, at the measured edge", async () => {
    // Measured on the program: confRaw 149968 paid, 149969 refused (13011). The rule is
    // conf * 1e9 < (tolerance + 1) * price, with the tolerance 1500000 and the price raw 99979000.
    const cfg = await redeemCfg();
    const withConf = (confRaw: bigint): AccountBytesMap =>
      withU64(withRoomyLiquidity(base, 400_000_000_000n), USDC_USD_PYTH_FEED, PYTH_CONF, confRaw);
    expect(hylo.referenceQuote(cfg, withConf(149_968n), 1_000_000n, 0n)).toBe(998_000n);
    expect(hylo.referenceQuote(cfg, withConf(149_969n), 1_000_000n, 0n)).toBe(0n);
  });

  it("gates the oracle's confidence as the program floors it, one unit each side at two prices", async () => {
    // Measured on both legs: at raw price 100049293 confidence 150074 pays and 150075 is refused; at
    // 99999300, 149999 pays and 150000 is refused. The gate refuses from conf * 1e9 >= (tolerance + 1) * price.
    const cfg = await redeemCfg();
    const gated = (confRaw: bigint, priceRaw: bigint) => {
      const at: HyloPoolConfig = { ...cfg, confRawAtFetch: confRaw, priceRawAtFetch: priceRaw };
      return () => hyloGate(at, at.publishTimeAtFetch);
    };
    expect(gated(150_074n, 100_049_293n)).not.toThrow();
    expect(gated(150_075n, 100_049_293n)).toThrow("confidence exceeds tolerance");
    expect(gated(149_999n, 99_999_300n)).not.toThrow();
    expect(gated(150_000n, 99_999_300n)).toThrow("confidence exceeds tolerance");
  });

  it("quotes zero above the capacity, so a route never selects a redeem the program would revert", async () => {
    const state = withRoomyLiquidity(base, 400_000_000_000n);
    const cfg = await redeemCfg();
    const cap = hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale);
    expect(hylo.referenceQuote(cfg, state, cap, 0n)).toBeGreaterThan(0n);
    expect(hylo.referenceQuote(cfg, state, cap + 1n, 0n)).toBe(0n);
  });

  it("quotes zero for a price above par while the vault sits below its floor", async () => {
    const state = withU64(
      withU64(base, USDC_PAIR_ACCOUNT, PAIR_VIRTUAL_SUPPLY, HUGE),
      USDC_COLLATERAL_VAULT,
      VAULT_AMOUNT,
      FLOOR - 1n,
    );
    const priced = withU64(state, USDC_USD_PYTH_FEED, PYTH_PRICE, 100_100_000n);
    const cfg = await redeemCfg();
    expect(hylo.referenceQuote(cfg, priced, 1n, 0n)).toBe(0n);
    expect(hyloRedeemCapacity(liveStateFrom(priced), cfg.priceScale)).toBe(0n);
  });

  it("pays the mint at par less the fee, the live price not in the payout", async () => {
    const mintCfg = { ...(await redeemCfg()), direction: "aToB" as const };
    // The live price is 0.99979 and the fee zero: 1,000,000,000 in pays 1,000,000,000 (measured).
    expect(hylo.referenceQuote(mintCfg, base, 1_000_000_000n, 0n)).toBe(1_000_000_000n);
  });
});
