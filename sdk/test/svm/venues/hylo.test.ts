/**
 * Hylo adapter emitQuote units (no engine): the Account-model migration —
 * `accountUint("<ref>", …)` string refs replaced by `svm.sload(acc<k>, …).toLe()`
 * reads through main()'s ordered `Account` params (k = the ref's index in
 * quoteAccounts, which for hylo is [pair=acc0, pyth=acc1, vault=acc2, hyUSD mint=acc3, hyUSD fee
 * vault=acc4]) — and the
 * RS/svm compile that produces the account manifest in that param order.
 *
 * Hylo has no dedicated venue fixture test (only the barrel-surface export
 * check), so this is a minimal compile+manifest test following pumpswap.test.ts's
 * shape, added by the Account-model migration.
 */
import { resolve } from "node:path";
import { compileSvm, wrapQuoteMain } from "../rs-compile.js";
import { fixtureBytesMap, fixtureLoader, loadFixtures } from "../fixtures.js";
import {
  HYUSD_MINT,
  hylo,
  hyloRedeemCapacity,
  liveStateFrom,
  USDC_COLLATERAL_VAULT,
  USDC_PAIR_ACCOUNT,
} from "../../../src/svm/venues/hylo/index.js";
import type { HyloPoolConfig } from "../../../src/svm/venues/hylo/index.js";
import type { AccountBytesMap, PoolConfig } from "../../../src/svm/venues/types.js";

// emitQuote consults only `venue`, `direction` and `priceScale`; the remaining
// HyloPoolConfig fields are prepare-time gate snapshots the fragment never reads.
const baseCfg = {
  venue: "hylo",
  pool: "HYLO_USDC_PAIR",
  priceScale: 1000n,
  protocolPausedAtFetch: false,
  pairPausedAtFetch: false,
  verificationTagAtFetch: 0,
  priceRawAtFetch: 0n,
  confRawAtFetch: 0n,
  publishTimeAtFetch: 0n,
  intervalSecsAtFetch: 0n,
  confToleranceBitsAtFetch: 0n,
} as unknown as PoolConfig;

const mintCfg = { ...(baseCfg as object), direction: "aToB" } as unknown as PoolConfig;
const redeemCfg = { ...(baseCfg as object), direction: "bToA" } as unknown as PoolConfig;

describe("hylo adapter identity", () => {
  it("identifies itself", () => {
    expect(hylo.slug).toBe("hylo");
  });
});

describe("hylo quoteAccounts", () => {
  it("attaches the pair, pyth, vault, hyUSD mint and hyUSD fee vault refs in order", () => {
    expect(hylo.quoteAccounts(mintCfg).map((account) => account.ref)).toEqual([
      "hylo:pair",
      "hylo:pyth",
      "hylo:vault",
      "hylo:stablecoinMint",
      "hylo:stablecoinFeeVault",
    ]);
  });
});

describe("hylo emitQuote (Account model)", () => {
  it("mint (aToB) reads pair (acc0) and pyth (acc1) via svm.sload().toLe()", () => {
    const fragment = hylo.emitQuote(mintCfg, 0, 1_000_000n);
    expect(fragment).not.toContain("accountUint(");
    expect(fragment).toContain("const h0fee = svm.sload(acc0,");
    expect(fragment).toContain("const h0price = svm.sload(acc1,");
    expect(fragment).toContain("const h0conf = svm.sload(acc1,");
    // aToB never reads the collateral vault (acc2).
    expect(fragment).not.toContain("acc2");
  });

  it("redeem (bToA) also reads the virtual supply on pair (acc0), the vault (acc2), the hyUSD mint's supply (acc3) and fee vault (acc4)", () => {
    const fragment = hylo.emitQuote(redeemCfg, 0, 1_000_000n);
    expect(fragment).not.toContain("accountUint(");
    expect(fragment).toContain("const h0vsupply = svm.sload(acc0,");
    expect(fragment).toContain("const h0vault = svm.sload(acc2,");
    expect(fragment).toContain("const h0mintSupply = svm.sload(acc3,");
    expect(fragment).toContain("const h0feeCash = svm.sload(acc4,");
  });

  it("compiles for the svm target, manifesting the quote accounts in param order (both directions)", () => {
    for (const cfg of [mintCfg, redeemCfg]) {
      const accounts = hylo.quoteAccounts(cfg);
      const { bytecode, manifest } = compileSvm(
        wrapQuoteMain(accounts.length, hylo.emitQuote(cfg, 0, 1_000_000n), "q0"),
      );
      expect(bytecode.length).toBeGreaterThan(0);
      expect(manifest?.accounts).toEqual(
        accounts.map((_, k) => ({ kind: "slot", index: k, name: "acc" + k, requires: "readonly" })),
      );
    }
  });
});

/**
 * The redeem's two sauce-recipes caps, on the upgraded fixtures patched in place. These run the
 * TypeScript mirror only: LiteSVM's Tokenkeg wraps where a cap would bind, and so does mainnet's
 * (as measured), so no ELF case can show the program refusing at either cap. They are defensive
 * parity with sauce-recipes, so the SDK quotes zero exactly where recipes' redeem does.
 */
describe("hylo redeem caps on patched state (sauce-recipes parity)", () => {
  const FEE_VAULT = "Hh8N3Fdauxgq1jjcKdzGBR3D8cdkpLZrFEVumL1tYQLp";
  const FIXTURES = loadFixtures(resolve(process.cwd(), "test/svm/fixtures/hylo-upgraded"));
  const HUGE = 1_000_000_000_000_000n;
  const U64_MAX = (1n << 64n) - 1n;
  /** The live pair's redeem fee, 20 bps (N4). */
  const FEE = 20n;
  let redeem: HyloPoolConfig;

  beforeAll(async () => {
    redeem = {
      ...((await hylo.fetchPoolConfig(
        fixtureLoader(FIXTURES),
        USDC_PAIR_ACCOUNT,
      )) as HyloPoolConfig),
      direction: "bToA",
    };
  });

  const bytesOf = (state: AccountBytesMap, address: string): Uint8Array => {
    const bytes = state[address];
    if (bytes === undefined) throw new Error(`fixture state has no ${address}`);
    return bytes;
  };

  const setU64 = (bytes: Uint8Array, offset: number, value: bigint): void =>
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setBigUint64(
      offset,
      value,
      true,
    );

  /**
   * The upgraded state with the redeem's inputs set: the vault (400,000 USDC by default, 100,000
   * above the floor), the pair's virtual supply (lifted by default, so it does not bind), the hyUSD
   * mint's supply and the redeem fee. The fee vault is synthesized: only its amount is read.
   */
  const stateWith = (set: {
    vault?: bigint;
    virtualSupply?: bigint;
    mintSupply?: bigint;
    feeVault?: bigint;
    redeemFee?: bigint;
  }): AccountBytesMap => {
    const state = fixtureBytesMap(FIXTURES);
    setU64(bytesOf(state, USDC_COLLATERAL_VAULT), 64, set.vault ?? 400_000_000_000n);
    setU64(bytesOf(state, USDC_PAIR_ACCOUNT), 36, set.virtualSupply ?? HUGE);
    if (set.redeemFee !== undefined) setU64(bytesOf(state, USDC_PAIR_ACCOUNT), 55, set.redeemFee);
    if (set.mintSupply !== undefined) setU64(bytesOf(state, HYUSD_MINT), 36, set.mintSupply);
    const feeVault = new Uint8Array(165);
    setU64(feeVault, 64, set.feeVault ?? 0n);
    return { ...state, [FEE_VAULT]: feeVault };
  };

  /** What the redeem pays for `x` at par, less the fee: the mirror's own rounding. */
  const paysAt = (x: bigint): bigint => (x * (10_000n - FEE)) / 10_000n;

  it("keeps the vault's headroom as the capacity when neither cap binds", () => {
    const state = stateWith({});
    const cap = hyloRedeemCapacity(liveStateFrom(state), redeem.priceScale);
    // 100,000 USDC above the floor at a 20 bps fee: the capacity from before the two caps.
    expect(cap).toBe(100_200_400_802n);
    expect(hylo.referenceQuote(redeem, state, cap, 0n)).toBe(paysAt(cap));
    expect(hylo.referenceQuote(redeem, state, cap + 1n, 0n)).toBe(0n);
  });

  it("bounds the capacity by the hyUSD mint's supply when that is below the vault's headroom", () => {
    // Recipes' first cap: the payable remainder is the mint's supply, 50,000 hyUSD.
    const state = stateWith({ mintSupply: 50_000_000_000n });
    const cap = hyloRedeemCapacity(liveStateFrom(state), redeem.priceScale);
    expect(cap).toBe(((50_000_000_000n + 1n) * 10_000n - 1n) / (10_000n - FEE));
    expect(cap).toBe(50_100_200_401n);
    expect(hylo.referenceQuote(redeem, state, cap, 0n)).toBe(paysAt(cap));
    expect(hylo.referenceQuote(redeem, state, cap + 1n, 0n)).toBe(0n);
  });

  it("bounds the capacity by the room the hyUSD fee vault has left for the fee", () => {
    // Recipes' second cap: (U64 - feeVaultBalance) * D / fee. The vault holds U64 - 1,000,000, so the
    // room left is 1,000,000 and the capacity is 1,000,000 * 10,000 / 20.
    const feeVault = U64_MAX - 1_000_000n;
    const state = stateWith({ feeVault });
    const cap = hyloRedeemCapacity(liveStateFrom(state), redeem.priceScale);
    expect(cap).toBe(((U64_MAX - feeVault) * 10_000n) / FEE);
    expect(cap).toBe(500_000_000n);
    expect(hylo.referenceQuote(redeem, state, cap, 0n)).toBe(paysAt(cap));
    expect(hylo.referenceQuote(redeem, state, cap + 1n, 0n)).toBe(0n);
  });

  it("never caps by the fee vault when the redeem fee is zero", () => {
    // With no fee nothing reaches the fee vault, so only the headroom binds.
    const state = stateWith({ redeemFee: 0n, feeVault: U64_MAX - 1n });
    const cap = hyloRedeemCapacity(liveStateFrom(state), redeem.priceScale);
    expect(cap).toBe(100_000_000_000n);
    expect(hylo.referenceQuote(redeem, state, cap, 0n)).toBe(cap);
    expect(hylo.referenceQuote(redeem, state, cap + 1n, 0n)).toBe(0n);
  });

  it("caps the capacity at U64, as sauce-recipes does, when the reserves are near U64", () => {
    // The vault holds U64 - 1 and both supplies are U64, so the headroom alone would allow more than
    // a u64 of input. Recipes bounds it at U64, the largest amount an instruction carries.
    const state = stateWith({ vault: U64_MAX - 1n, virtualSupply: U64_MAX, mintSupply: U64_MAX });
    const cap = hyloRedeemCapacity(liveStateFrom(state), redeem.priceScale);
    expect(cap).toBe(U64_MAX);
    expect(hylo.referenceQuote(redeem, state, cap, 0n)).toBe(paysAt(cap));
    expect(hylo.referenceQuote(redeem, state, cap + 1n, 0n)).toBe(0n);
  });
});
