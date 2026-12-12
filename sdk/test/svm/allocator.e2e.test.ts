import { AccountRole, type Address } from "@solana/kit";
import { FailedTransactionMetadata } from "litesvm";

import { requireChain } from "../../src/chains/canonical.js";
import { svmPayload } from "../../src/cli/solana.js";
import { compileSauceProgram } from "../../src/routes/sauce-route.js";
import { resolveSvmAccountName } from "../../src/svm/account-names.js";
import {
  SVM_COOK_UNITS,
  SVM_HEADROOM_TICKS,
  SVM_SWAP_COSTS,
  SVM_SWAP_FIXED,
  SVM_SWAP_PINNED,
  svmComputeStops,
  svmPoolWalk,
  svmProgramStops,
  svmSwapCost,
  type SvmComputeStop,
} from "../../src/svm/compute-stops.js";
import {
  buildComputeBudgetPrepend,
  buildCookFromAccountInstruction,
  buildExecuteTransaction,
  buildHeapFramePrepend,
} from "../../src/svm/index.js";
import { svmTokenAccount } from "../../src/svm/token-accounts.js";
import type { OwnedAccountLoader } from "../../src/svm/venues/types.js";
import {
  allocatorArgs,
  allocatorCase,
  allocatorSource,
  type AllocatorCase,
} from "./allocator-fixture.js";
import {
  describeSvm,
  fabricateAlt,
  HARNESS_POT_SALT,
  setTokenAccount,
  stageProgram,
  startEngine,
  tokenAmount,
  type EngineHarness,
} from "./engine-harness.js";
import { loadVenues, manifest, restoreVenues, SYSTEM, TOKEN, USDC, WSOL } from "./venue-fixture.js";

const chain = requireChain("solana");

function crossings(stop: SvmComputeStop, crossed: readonly number[]): number {
  return stop.skipped
    ? -1
    : stop.stopTick === undefined
      ? crossed.length
      : crossed.indexOf(stop.stopTick);
}

describeSvm("ranked Solana compute allocation, paired cooks", () => {
  let harness: EngineHarness;
  let nonce = 0n;
  beforeAll(async () => {
    harness = await startEngine(BigInt(manifest.unixTimestamp) + 60n);
    loadVenues(harness.svm);
  });

  const cook = async (test: AllocatorCase, amount: bigint, arm: "A" | "B" | "control") => {
    restoreVenues(harness.svm);
    const holder = harness.pot;
    const usdc = setTokenAccount(
      harness,
      await svmTokenAccount({ mint: USDC, tokenProgram: TOKEN }, holder),
      USDC,
      holder,
      amount + 7n,
    );
    const wsol = setTokenAccount(
      harness,
      await svmTokenAccount({ mint: WSOL, tokenProgram: TOKEN }, holder),
      WSOL,
      holder,
      0n,
    );
    const load: OwnedAccountLoader = async (at) => {
      const value = harness.svm.getAccount(at);
      return value.exists
        ? { owner: value.programAddress, data: Uint8Array.from(value.data) }
        : null;
    };
    const source = allocatorSource(test, true);
    const plain = compileSauceProgram(chain, source);
    const keys = { poolH: test.keys.H, poolL: test.keys.L, poolZ: test.keys.Z };
    const integers = { limitH: test.limits.H, limitL: test.limits.L, limitZ: test.limits.Z };
    const accounts: Record<string, string> = {};
    const tail = await Promise.all(
      plain.manifest!.accounts.map(async (entry) => {
        if (entry.kind !== "slot") throw new Error("expected named slot");
        const derive = plain.derivedAccounts![entry.name]!;
        const { value } = await resolveSvmAccountName(derive, {
          chain,
          owner: harness.payer.address,
          pot: holder,
          args: keys,
          integers,
          load,
        });
        const address = (value === "pot" ? holder : value) as Address;
        accounts[entry.name] = address;
        return {
          address,
          role:
            entry.requires === "writable" && address !== SYSTEM
              ? AccountRole.WRITABLE
              : AccountRole.READONLY,
        };
      }),
    );
    const ranked = await svmProgramStops(plain, chain, accounts, integers, load);
    const pools = test.pools.map((pool, i) => ({ ...pool, name: plain.stoppable![i]! }));
    expect(ranked?.stops.map((stop) => stop.name)).toEqual(pools.map((pool) => pool.name));
    const baseline = svmComputeStops(pools, test.baselineBudget);
    const stops: readonly SvmComputeStop[] =
      arm === "A" ? baseline : arm === "B" ? ranked!.stops : [];
    const binding = stops.filter((stop) => stop.stop !== 0n).map((stop) => stop.name);
    const program = compileSauceProgram(chain, source, { stops: binding });
    const values = new Map(stops.map((stop) => [stop.name, stop.stop]));
    const payload = svmPayload(
      program,
      { from: "--args", values: allocatorArgs(test) },
      program.derivedValues?.map((value) => values.get(value.derive)!),
    );
    const staged = await stageProgram(harness, payload, ++nonce);
    const ix = buildCookFromAccountInstruction({
      kitchen: harness.kitchen,
      owner: harness.payer.address,
      codeBuffer: staged.codeBuffer,
      code: staged.code,
      engineProgram: harness.programId,
      potSalt: HARNESS_POT_SALT,
      pot: holder,
      feeConfig: harness.feeConfig,
      maxExecutionFee: 0n,
      tail,
    });
    const lookup = fabricateAlt(
      harness,
      [...new Set(ix.accounts!.map((x) => x.address))].filter((x) => x !== harness.payer.address),
    );
    harness.svm.expireBlockhash();
    const tx = await buildExecuteTransaction({
      payer: harness.payer,
      instructions: [
        ...buildComputeBudgetPrepend({ unitLimit: SVM_COOK_UNITS }),
        buildHeapFramePrepend(),
        ix,
      ],
      latestBlockhash: {
        blockhash: harness.svm.latestBlockhash(),
        lastValidBlockHeight: 1_000_000n,
      },
      lookupTables: lookup,
    });
    const result = harness.svm.sendTransaction(tx);
    if (result instanceof FailedTransactionMetadata) {
      throw new Error(
        `${arm} reverted: ${String(result.err())}\n${result.meta().logs().join("\n")}`,
      );
    }
    const data = Uint8Array.from(result.returnData().data());
    expect(data.length).toBe(test.legs.length * 20);
    const view = new DataView(data.buffer);
    const prior = new Map<string, number>();
    const rows = test.legs.map((leg, i) => {
      const at = i * 20;
      const input = view.getBigUint64(at, true);
      const output = view.getBigUint64(at + 8, true);
      const tick = view.getInt32(at + 16, true);
      const walk = svmPoolWalk(pools[i]!);
      const last = prior.get(leg) ?? walk.tick;
      const crossed = walk.crossed.filter((boundary) => boundary > last && boundary <= tick).length;
      prior.set(leg, tick);
      return { leg, input, output, crossed, withinTick: crossed === 0 ? output : 0n };
    });
    const bought = tokenAmount(harness, wsol);
    const unspent = tokenAmount(harness, usdc) - 7n;
    expect(bought).toBe(rows.reduce((sum, row) => sum + row.output, 0n));
    expect(amount - unspent).toBe(rows.reduce((sum, row) => sum + row.input, 0n));
    return {
      rows,
      bought,
      unspent,
      units: Number(result.computeUnitsConsumed()),
      stops,
      baseline,
      ranked,
    };
  };

  it("keeps baseline whole walks and reports both arms of V1–V6", async () => {
    const ordered = allocatorCase(["H", "L", "Z"]);
    const reversed = allocatorCase(["L", "H", "Z"]);
    const doubled = allocatorCase(["H", "H", "L"], 0);
    const scarceControl = await cook(allocatorCase(["L"]), 1_000_000_000_000n, "control");
    const scarce = scarceControl.rows[0]!.input;
    const variants = [
      ["V1", ordered, 10_000_000_000n],
      ["V2", reversed, 10_000_000_000n],
      ["V3", ordered, scarce],
      ["V4", ordered, 1_000_000_000_000n],
      ["V5", doubled, 10_000_000_000n],
      ["V6", doubled, scarce],
    ] as const;
    const least = (i: number) => {
      const cost = svmSwapCost(ordered.pools[i]!.program);
      return cost.base + cost.tick * SVM_HEADROOM_TICKS;
    };
    expect(svmSwapCost(ordered.pools[0]!.program).tick).toBeGreaterThan(
      svmSwapCost(ordered.pools[1]!.program).tick,
    );
    expect(Math.max(...Object.values(SVM_SWAP_COSTS).map((x) => x.tick))).toBeLessThan(
      Math.min(...Object.values(SVM_SWAP_COSTS).map((x) => x.base + x.tick * SVM_HEADROOM_TICKS)),
    );
    let differed = false;
    for (const [name, test, amount] of variants) {
      const a = await cook(test, amount, "A");
      const b = await cook(test, amount, "B");
      expect(await cook(test, amount, "A")).toEqual(a);
      expect(await cook(test, amount, "B")).toEqual(b);
      const order = (stops: readonly SvmComputeStop[]) =>
        [...stops].sort((a, b) => a.rank - b.rank);
      expect(order(a.stops).map((s) => test.legs[a.stops.indexOf(s)])).toEqual(
        name === "V5" || name === "V6" ? ["H", "H", "L"] : ["H", "L", "Z"],
      );
      expect(test.baselineBudget).toBeGreaterThanOrEqual(least(1));
      expect(test.baselineBudget).toBeLessThan(least(0));
      const l = test.legs.indexOf("L");
      const h = test.legs.indexOf("H");
      const lShare = a.stops[l]!.estimatedUnits;
      expect(a.stops[l]!.share).toBe(lShare);
      expect(b.stops[l]!.share).toBe(lShare);
      const actual = b.stops.map((stop, i) => crossings(stop, svmPoolWalk(test.pools[i]!).crossed));
      expect(actual[h]).toBeGreaterThanOrEqual(0);
      expect(a.stops[h]!.skipped).toBe(true);
      const budget = b.ranked!.budget;
      expect(budget).toBe(test.baselineBudget + SVM_SWAP_FIXED - SVM_SWAP_PINNED);
      if (name === "V5" || name === "V6") {
        expect(a.stops[1]!.skipped).toBe(true);
        expect(budget - lShare).toBeGreaterThanOrEqual(least(0));
        expect(test.baselineBudget - lShare).toBeLessThan(2 * least(0));
        expect(actual).toEqual([0, -1, 0]);
      } else {
        expect(budget - lShare).toBeLessThan(b.stops[h]!.estimatedUnits);
        expect(b.stops[h]!.share).toBe(
          least(0) + actual[h]! * svmSwapCost(test.pools[h]!.program).tick,
        );
        expect(actual[test.legs.indexOf("Z")]).toBe(-1);
      }
      if (name === "V3" || name === "V6") {
        expect(b.unspent).toBe(0n);
        expect(b.rows[h]!.input * a.rows[l]!.output).toBeGreaterThan(
          a.rows[l]!.input * b.rows[h]!.output,
        );
      }
      if (name === "V4") expect(b.unspent).toBeGreaterThan(0n);
      differed ||= a.stops.some((s, i) => s.stop !== b.stops[i]!.stop);
      // Keep the figures for the implementation's A/B report, not as golden execution outputs.
      const summary = (arm: typeof a) => ({
        rows: arm.rows,
        bought: arm.bought,
        unspent: arm.unspent,
        units: arm.units,
        stops: arm.stops.map((s) => s.stop),
      });
      console.log(
        `allocator A/B ${name} ${JSON.stringify({ amount, A: summary(a), B: summary(b) }, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v))}`,
      );
    }
    expect(differed).toBe(true);
  }, 30_000);
});
