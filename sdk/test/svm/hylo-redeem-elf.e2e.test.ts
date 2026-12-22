/**
 * The Hylo redeem quote, held to what the UPGRADED Hylo exchange program pays. Every case executes
 * the program itself (mainnet's ELF at HYEXCH…, redeployed at slot 484009318, sha256 a201e7c8…, the
 * `hylo-upgraded` pin in `fixtures/svm-exact-in-programs/manifest.json`) in LiteSVM, on the live
 * `Hylo` account, UsdcPair, USDC collateral vault, USDC/USD feed and mints of slot 484279770
 * (`fixtures/hylo-upgraded`, with its provenance beside it), sending the instruction the adapter's
 * own `buildSwap` builds. It then holds, case by case:
 *
 *   - the program's payout is the literal in the table, and the redeem quote the SDK gives for the
 *     same state is that payout exactly: `hylo.referenceQuote`, and the emitted quote fragment
 *     executed on the engine, so neither the TypeScript mirror nor the SauceScript it mirrors can
 *     drift from the program;
 *   - where the program refuses, it refuses with the table's error (name and number, from its own
 *     log), moves nothing, and both quotes are 0.
 *
 * `venues/hylo.test.ts` and `hylo-quote.e2e.test.ts` compare the SDK's fragment with its own
 * mirror and do not execute Hylo, so neither can tell the quote from the program's behaviour. The
 * literals here were measured on that ELF, never derived from the SDK: a case that fails is a
 * disagreement between the SDK and the program, and its expected value is not edited to fit.
 *
 * Adding a case: append to `CASES` the state it patches, the input, the capacity the SDK should
 * report, and the program's result, `{ pays }` or `{ refuses: <error> }`. A case boots its own
 * bank, so cases are independent.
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

/** The slot and the cluster time of the fixtures (`hylo-upgraded-provenance.json`). */
const FIXTURE_SLOT = 484_279_770n;
const FIXTURE_UNIX = 1_797_873_187n;

const UPGRADED = loadFixtures(join(HERE, "fixtures", "hylo-upgraded"));
// The redeem also writes the USDC and hyUSD fee vaults, which the upgraded capture does not hold:
// they come from the earlier `hylo-live` read. The program checks their owner and mint, and no
// case here depends on their amounts.
const FEE_VAULTS = [
  "Bz6Xsr7vTo2oSFxjmJVpoC4bVNGVpP5egbdVk4Jeu1JZ", // USDC
  "Hh8N3Fdauxgq1jjcKdzGBR3D8cdkpLZrFEVumL1tYQLp", // hyUSD
];
const FIXTURES: AccountFixture[] = [
  ...loadFixtures(join(HERE, "fixtures", "hylo-live")).filter((fixture) =>
    FEE_VAULTS.includes(fixture.address),
  ),
  ...UPGRADED,
];

// Byte offsets: the SPL token account's amount, the UsdcPair's virtual supply and the feed's price
// and confidence words.
const TOKEN_AMOUNT = 64;
const PAIR_VIRTUAL_SUPPLY = 36;
const PYTH_PRICE = 73;
const PYTH_CONF = 81;

const HUGE = 1_000_000_000_000_000n;
const FLOOR = 300_000_000_000n; // the pair's reserve floor, 300,000 USDC

/** The error codes the table names, as the program logs them (`Error Code: <name>. Error Number: <code>`). */
const ERRORS = {
  PythOracleConfidence: 13011,
  BurnUnderflow: 13053,
  ParToleranceExceeded: 13115,
  UsdcReserveBelowMinimum: 13120,
} as const;

/** What the program did with the redeem, as measured: the USDC it paid, or the error it refused with. */
type Program = { pays: bigint } | { refuses: keyof typeof ERRORS };

interface RedeemCase {
  label: string;
  /** Overwrites applied to the live accounts; the vault defaults to 400,000 USDC (100,000 above
   *  the floor) and the pair's virtual supply to `HUGE`, so neither bounds a redeem by default. */
  state?: {
    /** The USDC collateral vault's amount. */
    vault?: bigint;
    /** The UsdcPair's virtual stablecoin supply. */
    virtualSupply?: bigint;
    /** The feed's price and confidence words (exponent -8). */
    price?: bigint;
    conf?: bigint;
  };
  /** The hyUSD redeemed. */
  amountIn: bigint;
  /** What `hyloRedeemCapacity` is for the state: the largest input the program accepts, 0 where it
   *  refuses every redeem. */
  capacity: bigint;
  program: Program;
}

/** The capacity of the default state: 100,000 USDC above the floor, less the 20 bps redeem fee. */
const CAPACITY = 100_200_400_802n;

/** The par band, the oracle's confidence, the reserve floor and the virtual supply, at the edges the program draws. */
const CASES: RedeemCase[] = [
  {
    label: "in band, at the capacity: pays the headroom above the floor",
    amountIn: 100_200_400_802n,
    capacity: CAPACITY,
    program: { pays: 100_000_000_000n },
  },
  {
    label: "in band, one above the capacity: refused below the reserve floor",
    amountIn: 100_200_400_803n,
    capacity: CAPACITY,
    program: { refuses: "UsdcReserveBelowMinimum" },
  },
  {
    label: "in band, 1,000 hyUSD: pays par less the 20 bps redeem fee",
    amountIn: 1_000_000_000n,
    capacity: CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "price 0.999, the band's lower edge: pays",
    state: { price: 99_900_000n },
    amountIn: 1_000_000_000n,
    capacity: CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "price 0.998999, one raw unit below the band: refused",
    state: { price: 99_899_999n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "ParToleranceExceeded" },
  },
  {
    label: "price 1.001, the band's upper edge: pays",
    state: { price: 100_100_000n },
    amountIn: 1_000_000_000n,
    capacity: CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "price 1.001001, one raw unit above the band: refused",
    state: { price: 100_100_001n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "ParToleranceExceeded" },
  },
  {
    label: "confidence 149966, at the oracle's tolerance: pays",
    state: { conf: 149_966n },
    amountIn: 1_000_000_000n,
    capacity: CAPACITY,
    program: { pays: 998_000_000n },
  },
  {
    label: "confidence 149967, one raw unit past the tolerance: refused",
    state: { conf: 149_967n },
    amountIn: 1_000_000_000n,
    capacity: 0n,
    program: { refuses: "PythOracleConfidence" },
  },
  {
    label: "vault one base unit under the floor, price 1.001: refused for 1 hyUSD",
    state: { vault: FLOOR - 1n, price: 100_100_000n },
    amountIn: 1n,
    capacity: 0n,
    program: { refuses: "UsdcReserveBelowMinimum" },
  },
  {
    label: "vault at the floor: 1 hyUSD, which pays nothing out of the vault",
    state: { vault: FLOOR },
    amountIn: 1n,
    capacity: 1n,
    program: { pays: 0n },
  },
  {
    label: "vault at the floor: 2 hyUSD, which pays 1 below it, refused",
    state: { vault: FLOOR },
    amountIn: 2n,
    capacity: 1n,
    program: { refuses: "UsdcReserveBelowMinimum" },
  },
  {
    label: "virtual supply 5e10, at the capacity it sets: pays the supply",
    state: { virtualSupply: 50_000_000_000n },
    amountIn: 50_100_200_401n,
    capacity: 50_100_200_401n,
    program: { pays: 50_000_000_000n },
  },
  {
    label: "virtual supply 5e10, one above the capacity it sets: refused",
    state: { virtualSupply: 50_000_000_000n },
    amountIn: 50_100_200_402n,
    capacity: 50_100_200_401n,
    program: { refuses: "BurnUnderflow" },
  },
];

interface Outcome {
  /** `hyloRedeemCapacity` for the case's state. */
  capacity: bigint;
  /** `hylo.referenceQuote`, the TypeScript mirror. */
  mirror: bigint;
  /** The emitted quote fragment, executed on the engine. */
  fragment: bigint;
  /** The program's transaction: whether it succeeded, and else its error and logs. */
  ok: boolean;
  err?: string;
  logs: string[];
  /** The Anchor error the program refused with, from its log, when it did. */
  error?: { name: string; code: number };
  /** The USDC the user received and the hyUSD it gave up. */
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

/** The Anchor error a program's log line names, `Error Code: <name>. Error Number: <code>.` */
const anchorError = (logs: string[]): { name: string; code: number } | undefined => {
  for (const line of logs) {
    const match = /Error Code: (\w+)\. Error Number: (\d+)\./.exec(line);
    if (match !== null) return { name: match[1] as string, code: Number(match[2]) };
  }
  return undefined;
};

describeSvm("hylo redeem, held to the upgraded program's payouts", () => {
  let hyloElf: Uint8Array;

  beforeAll(() => {
    const manifest = JSON.parse(readFileSync(join(PROGRAMS, "manifest.json"), "utf8")) as {
      programs: { name: string; programId: string; file: string; sha256: string }[];
    };
    const pin = manifest.programs.find((program) => program.name === "hylo-upgraded");
    if (pin === undefined) throw new Error("manifest.json has no hylo-upgraded program");
    expect(pin.programId).toBe(HYLO_PROGRAM_ID);
    hyloElf = new Uint8Array(gunzipSync(readFileSync(join(PROGRAMS, pin.file))));
    // A locally stale file is a different program: refuse it rather than measure the wrong one.
    expect(createHash("sha256").update(hyloElf).digest("hex")).toBe(pin.sha256);
  });

  const run = async (c: RedeemCase): Promise<Outcome> => {
    const state = c.state ?? {};
    let list = patched(
      FIXTURES,
      USDC_COLLATERAL_VAULT,
      setU64(TOKEN_AMOUNT, state.vault ?? 400_000_000_000n),
    );
    list = patched(
      list,
      USDC_PAIR_ACCOUNT,
      setU64(PAIR_VIRTUAL_SUPPLY, state.virtualSupply ?? HUGE),
    );
    list = patched(list, USDC_USD_PYTH_FEED, (data) => {
      if (state.price !== undefined) setU64(PYTH_PRICE, state.price)(data);
      if (state.conf !== undefined) setU64(PYTH_CONF, state.conf)(data);
    });

    const cfg: HyloPoolConfig = {
      ...((await hylo.fetchPoolConfig(fixtureLoader(list), USDC_PAIR_ACCOUNT)) as HyloPoolConfig),
      direction: "bToA",
    };
    const bytes = fixtureBytesMap(list);
    const capacity = hyloRedeemCapacity(liveStateFrom(bytes), cfg.priceScale);
    const mirror = hylo.referenceQuote!(cfg, bytes, c.amountIn, 0n);

    const harness = await startEngine(FIXTURE_UNIX);
    loadFixtureAccounts(harness, list);

    // The emitted fragment, run on the engine over the same accounts, before the swap moves any.
    const refs = hylo.quoteAccounts(cfg);
    const { bytecode, manifest } = compileSvm(
      wrapQuoteMain(refs.length, hylo.emitQuote(cfg, 0, c.amountIn), "q0"),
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

    // The program itself, at the fixtures' slot and time, called with the SDK's own instruction.
    harness.svm.addProgram(HYLO_PROGRAM_ID, hyloElf);
    harness.svm.warpToSlot(FIXTURE_SLOT);
    harness.svm.setClock(new Clock(FIXTURE_SLOT, 0n, 0n, 0n, FIXTURE_UNIX));
    const user = harness.payer.address;
    // The user holds the hyUSD it redeems, no more: far below the mint's supply, as on chain.
    const inAta = setTokenAccount(
      harness,
      (await generateKeyPairSigner()).address,
      HYUSD_MINT,
      user,
      c.amountIn,
    );
    const outAta = setTokenAccount(
      harness,
      (await generateKeyPairSigner()).address,
      USDC_MINT,
      user,
      0n,
    );
    const swap = hylo.buildSwap(cfg, { owner: user, inAta, outAta }, c.amountIn);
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
      error: result.ok ? undefined : anchorError(result.logs),
      paid: tokenAmount(harness, outAta),
      spent: c.amountIn - tokenAmount(harness, inAta),
    };
  };

  it("runs the program pinned as hylo-upgraded", () => {
    // The ELF the cases below run is the manifest's hylo-upgraded pin, redeployed at slot 484009318.
    expect(createHash("sha256").update(hyloElf).digest("hex")).toBe(
      "a201e7c87edcd8a8226e1d28096820165ba016f04f956642e67dce5a3a9c37eb",
    );
  });

  it.each(CASES.map((c) => [c.label, c] as const))("%s", async (_label, c) => {
    const outcome = await run(c);
    const why = `${outcome.err ?? "ok"}\n${outcome.logs.join("\n")}`;
    expect(outcome.capacity).toBe(c.capacity);
    if ("pays" in c.program) {
      expect({ ok: outcome.ok, why: outcome.ok ? "" : why }).toEqual({ ok: true, why: "" });
      expect(outcome.paid).toBe(c.program.pays);
      expect(outcome.spent).toBe(c.amountIn);
      expect(outcome.mirror).toBe(c.program.pays);
      expect(outcome.fragment).toBe(c.program.pays);
    } else {
      expect({ ok: outcome.ok, error: outcome.error, why: outcome.ok ? "" : why }).toEqual({
        ok: false,
        error: { name: c.program.refuses, code: ERRORS[c.program.refuses] },
        why,
      });
      expect(outcome.paid).toBe(0n);
      expect(outcome.spent).toBe(0n);
      expect(outcome.mirror).toBe(0n);
      expect(outcome.fragment).toBe(0n);
    }
  });
});
