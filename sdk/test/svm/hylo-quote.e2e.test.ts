/**
 * Hylo's emitted quote, EXECUTED on the released engine against the live USDC pair, collateral vault
 * and USDC/USD feed (test/svm/fixtures/hylo-upgraded, slot 484279770), and held to `referenceQuote`,
 * its TypeScript mirror. `venues/hylo.test.ts` only compiles the fragment; compiling proves nothing
 * about the redeem's clamp at the vault's reserve floor, which the program refuses above.
 *
 * GATED on the engine artifacts like every engine-executing suite, and a hard failure without them
 * in CI (`engine-harness.ts`).
 */
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import type { Address } from "@solana/kit";
import {
  HYUSD_MINT,
  hylo,
  hyloRedeemCapacity,
  liveStateFrom,
  USDC_COLLATERAL_VAULT,
  USDC_PAIR_ACCOUNT,
  USDC_USD_PYTH_FEED,
} from "../../src/svm/venues/hylo/index.js";
import type { HyloPoolConfig } from "../../src/svm/venues/hylo/index.js";
import type { AccountBytesMap } from "../../src/svm/venues/types.js";
import { compileSvm, wrapQuoteMain } from "./rs-compile.js";
import { fixtureBytesMap, fixtureData, fixtureLoader, loadFixtures } from "./fixtures.js";
import type { AccountFixture } from "./fixtures.js";
import {
  describeSvm,
  execute,
  expectOk,
  loadFixtureAccounts,
  startEngine,
  toBigInt,
} from "./engine-harness.js";
import type { EngineHarness, ExecutableOutput } from "./engine-harness.js";

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "hylo-upgraded");
const LIVE_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "hylo-live");
const STABLECOIN_FEE_VAULT = "Hh8N3Fdauxgq1jjcKdzGBR3D8cdkpLZrFEVumL1tYQLp";
// The hyUSD fee vault is not in the upgraded capture; it comes from the earlier hylo-live read, as
// hylo-redeem-elf's does. The cases that bind on it set its amount.
const fixtures = [
  ...loadFixtures(FIXTURE_DIR),
  ...loadFixtures(LIVE_DIR).filter((fixture) => fixture.address === STABLECOIN_FEE_VAULT),
];
const HUGE = 1_000_000_000_000_000n;
const FLOOR = 300_000_000_000n;
const U64_MAX = (1n << 64n) - 1n;

// The UsdcPair's virtual supply, redeem fee and reserve floor's exponent byte, the hyUSD mint's
// supply, and the SPL amount of a token account (the vault, the fee vault).
const PAIR_VIRTUAL_SUPPLY = 36;
const PAIR_REDEEM_FEE = 55;
const PAIR_RESERVE_FLOOR_EXP = 90;
const MINT_SUPPLY = 36;
const VAULT_AMOUNT = 64;
const PYTH_PRICE = 73;
const PYTH_CONF = 81;

const setU64 = (data: Uint8Array, offset: number, value: bigint): void => {
  new DataView(data.buffer).setBigUint64(offset, value, true);
};

describeSvm("hylo emitQuote, executed on the engine", () => {
  let harness: EngineHarness;

  beforeAll(async () => {
    harness = await startEngine(1_797_873_187n);
    // Every account the quote reads (the pair, the oracle and the vault) must exist in the bank.
    loadFixtureAccounts(harness, fixtures);
  });

  /** One account's fixture bytes with `mutate` applied, loaded into the bank in place. */
  const setAccount = (address: string, mutate: (data: Uint8Array) => void): Uint8Array => {
    const fixture = fixtures.find((candidate) => candidate.address === address) as AccountFixture;
    const data = fixtureData(fixture);
    mutate(data);
    const doctored: AccountFixture = {
      ...fixture,
      base64Data: Buffer.from(data).toString("base64"),
    };
    loadFixtureAccounts(harness, [doctored]);
    return data;
  };

  /**
   * The live pair and vault, with the virtual supply (when given) and the floor's exponent byte
   * (when given) overwritten, and the vault holding `vault`. Returns the referenceQuote state.
   */
  const scenario = (
    vault: bigint,
    options: {
      virtualSupply?: bigint;
      floorExpByte?: number;
      price?: bigint;
      conf?: bigint;
      redeemFee?: bigint;
      mintSupply?: bigint;
      feeVault?: bigint;
    } = {},
  ): AccountBytesMap => {
    const pair = setAccount(USDC_PAIR_ACCOUNT, (data) => {
      if (options.virtualSupply !== undefined)
        setU64(data, PAIR_VIRTUAL_SUPPLY, options.virtualSupply);
      if (options.floorExpByte !== undefined) data[PAIR_RESERVE_FLOOR_EXP] = options.floorExpByte;
      if (options.redeemFee !== undefined) setU64(data, PAIR_REDEEM_FEE, options.redeemFee);
    });
    const collateral = setAccount(USDC_COLLATERAL_VAULT, (data) =>
      setU64(data, VAULT_AMOUNT, vault),
    );
    const pyth = setAccount(USDC_USD_PYTH_FEED, (data) => {
      if (options.price !== undefined) setU64(data, PYTH_PRICE, options.price);
      if (options.conf !== undefined) setU64(data, PYTH_CONF, options.conf);
    });
    const mint = setAccount(HYUSD_MINT, (data) => {
      if (options.mintSupply !== undefined) setU64(data, MINT_SUPPLY, options.mintSupply);
    });
    const feeVault = setAccount(STABLECOIN_FEE_VAULT, (data) => {
      if (options.feeVault !== undefined) setU64(data, VAULT_AMOUNT, options.feeVault);
    });
    return {
      ...fixtureBytesMap(fixtures),
      [USDC_PAIR_ACCOUNT]: pair,
      [USDC_COLLATERAL_VAULT]: collateral,
      [USDC_USD_PYTH_FEED]: pyth,
      [HYUSD_MINT]: mint,
      [STABLECOIN_FEE_VAULT]: feeVault,
    };
  };

  const configOf = async (direction: "aToB" | "bToA"): Promise<HyloPoolConfig> => ({
    ...((await hylo.fetchPoolConfig(fixtureLoader(fixtures), USDC_PAIR_ACCOUNT)) as HyloPoolConfig),
    direction,
  });

  const executed = async (cfg: HyloPoolConfig, amountIn: bigint): Promise<bigint> => {
    // The fragment's accounts are the quote refs in order: acc<k> is the k-th of quoteAccounts.
    const refs = hylo.quoteAccounts(cfg);
    const { bytecode, manifest } = compileSvm(
      wrapQuoteMain(refs.length, hylo.emitQuote(cfg, 0, amountIn), "q0"),
    );
    const accounts = Object.fromEntries(refs.map((ref, k) => [`acc${k}`, ref.address as Address]));
    const result = expectOk(
      await execute(harness, { bytecode, manifest } as ExecutableOutput, accounts),
    );
    return toBigInt(result.returnData);
  };

  const mirror = (cfg: HyloPoolConfig, state: AccountBytesMap, amountIn: bigint): bigint =>
    hylo.referenceQuote!(cfg, state, amountIn, 0n);

  it("quotes the mint as the mirror does on the live pair", async () => {
    const state = scenario(1n);
    const cfg = await configOf("aToB");
    for (const amountIn of [1_000_000n, 100_000_000n]) {
      expect(await executed(cfg, amountIn)).toBe(mirror(cfg, state, amountIn));
    }
  });

  it("quotes the redeem at zero while the live vault holds one base unit below its floor", async () => {
    const state = scenario(1n);
    const cfg = await configOf("bToA");
    expect(await executed(cfg, 1_000_000n)).toBe(0n);
    expect(mirror(cfg, state, 1_000_000n)).toBe(0n);
  });

  it("holds the redeem to the vault's headroom above its floor, as the mirror does", async () => {
    const state = scenario(400_000_000_000n, { virtualSupply: HUGE });
    const cfg = await configOf("bToA");
    const cap = hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale);
    expect(cap).toBeGreaterThan(0n);
    const atCap = await executed(cfg, cap);
    expect(atCap).toBeGreaterThan(0n);
    expect(atCap).toBe(mirror(cfg, state, cap));
    // Above the capacity the fragment quotes zero, as the mirror does.
    expect(await executed(cfg, cap + 1n)).toBe(0n);
    expect(mirror(cfg, state, cap + 1n)).toBe(0n);
  });

  it("quotes the redeem at zero at the floor and below it", async () => {
    const cfg = await configOf("bToA");
    for (const vault of [FLOOR, FLOOR - 1n]) {
      const state = scenario(vault, { virtualSupply: HUGE });
      expect(await executed(cfg, 1_000_000n)).toBe(mirror(cfg, state, 1_000_000n));
      expect(await executed(cfg, 1_000_000n)).toBe(0n);
    }
  });

  it("settles the redeem at par, less the redeem fee, as the program does", async () => {
    const state = scenario(400_000_000_000n, { virtualSupply: HUGE });
    const cfg = await configOf("bToA");
    expect(await executed(cfg, 1_000_000n)).toBe(998_000n);
    expect(mirror(cfg, state, 1_000_000n)).toBe(998_000n);
  });

  it("pays the redeem at the par band's edge, and refuses it one raw unit past it", async () => {
    const cfg = await configOf("bToA");
    const edge = scenario(400_000_000_000n, { virtualSupply: HUGE, price: 99_900_000n });
    expect(await executed(cfg, 1_000_000n)).toBe(998_000n);
    expect(mirror(cfg, edge, 1_000_000n)).toBe(998_000n);
    const outside = scenario(400_000_000_000n, { virtualSupply: HUGE, price: 99_899_999n });
    expect(await executed(cfg, 1_000_000n)).toBe(0n);
    expect(mirror(cfg, outside, 1_000_000n)).toBe(0n);
  });

  it("quotes zero above the capacity on the engine, where the program refuses the redeem", async () => {
    const state = scenario(400_000_000_000n, { virtualSupply: HUGE });
    const cfg = await configOf("bToA");
    const cap = hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale);
    expect(await executed(cfg, cap)).toBe(mirror(cfg, state, cap));
    expect(await executed(cfg, cap)).toBeGreaterThan(0n);
    expect(await executed(cfg, cap + 1n)).toBe(0n);
    expect(mirror(cfg, state, cap + 1n)).toBe(0n);
  });

  it("refuses the redeem on the engine when the oracle's confidence exceeds its tolerance", async () => {
    const cfg = await configOf("bToA");
    const at = scenario(400_000_000_000n, { virtualSupply: HUGE, conf: 149_966n });
    expect(await executed(cfg, 1_000_000n)).toBe(998_000n);
    expect(mirror(cfg, at, 1_000_000n)).toBe(998_000n);
    const over = scenario(400_000_000_000n, { virtualSupply: HUGE, conf: 149_967n });
    expect(await executed(cfg, 1_000_000n)).toBe(0n);
    expect(mirror(cfg, over, 1_000_000n)).toBe(0n);
  });

  it("quotes zero above par while the vault sits below its floor, as the program refuses", async () => {
    const cfg = await configOf("bToA");
    const state = scenario(FLOOR - 1n, { virtualSupply: HUGE, price: 100_100_000n });
    expect(await executed(cfg, 1n)).toBe(0n);
    expect(mirror(cfg, state, 1n)).toBe(0n);
  });

  it("quotes the redeem at zero when the floor's exponent is not -6", async () => {
    const state = scenario(400_000_000_000n, { virtualSupply: HUGE, floorExpByte: 0 });
    const cfg = await configOf("bToA");
    expect(await executed(cfg, 1_000_000n)).toBe(0n);
    expect(mirror(cfg, state, 1_000_000n)).toBe(0n);
  });

  // Recipes' two redeem caps. LiteSVM's Tokenkeg wraps where a cap would bind, and so does
  // mainnet's (as measured), so the program is not shown refusing here: these hold the fragment to
  // the mirror at each cap's edge, as defensive parity with sauce-recipes.
  it("holds the redeem to the hyUSD mint's supply, as the mirror does", async () => {
    const state = scenario(400_000_000_000n, { virtualSupply: HUGE, mintSupply: 50_000_000_000n });
    const cfg = await configOf("bToA");
    const cap = hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale);
    expect(cap).toBe(50_100_200_401n);
    expect(await executed(cfg, cap)).toBe(50_000_000_000n);
    expect(await executed(cfg, cap)).toBe(mirror(cfg, state, cap));
    expect(await executed(cfg, cap + 1n)).toBe(0n);
    expect(mirror(cfg, state, cap + 1n)).toBe(0n);
  });

  it("holds the redeem to the room the hyUSD fee vault has for the fee, as the mirror does", async () => {
    const state = scenario(400_000_000_000n, {
      virtualSupply: HUGE,
      feeVault: U64_MAX - 1_000_000n,
    });
    const cfg = await configOf("bToA");
    const cap = hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale);
    expect(cap).toBe(500_000_000n);
    expect(await executed(cfg, cap)).toBe(499_000_000n);
    expect(await executed(cfg, cap)).toBe(mirror(cfg, state, cap));
    expect(await executed(cfg, cap + 1n)).toBe(0n);
    expect(mirror(cfg, state, cap + 1n)).toBe(0n);
  });

  it("caps the redeem at U64 on the engine and in the mirror when the reserves are near U64", async () => {
    const state = scenario(U64_MAX - 1n, { virtualSupply: U64_MAX, mintSupply: U64_MAX });
    const cfg = await configOf("bToA");
    const cap = hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale);
    expect(cap).toBe(U64_MAX);
    expect(await executed(cfg, cap)).toBe((U64_MAX * 9_980n) / 10_000n);
    expect(await executed(cfg, cap)).toBe(mirror(cfg, state, cap));
    expect(await executed(cfg, cap + 1n)).toBe(0n);
    expect(mirror(cfg, state, cap + 1n)).toBe(0n);
  });

  it("never caps by the hyUSD fee vault at a zero redeem fee, on the engine and in the mirror", async () => {
    const state = scenario(400_000_000_000n, {
      virtualSupply: HUGE,
      redeemFee: 0n,
      feeVault: U64_MAX - 1n,
    });
    const cfg = await configOf("bToA");
    const cap = hyloRedeemCapacity(liveStateFrom(state), cfg.priceScale);
    expect(cap).toBe(100_000_000_000n);
    expect(await executed(cfg, cap)).toBe(cap);
    expect(mirror(cfg, state, cap)).toBe(cap);
    expect(await executed(cfg, cap + 1n)).toBe(0n);
    expect(mirror(cfg, state, cap + 1n)).toBe(0n);
  });
});
