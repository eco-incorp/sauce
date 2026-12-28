/**
 * The cook's builder's model of a swap at a price (`svm/compute-stops.ts`), offline: its cost table's
 * fallback, its tick-array reader on each layout, a walk inside the price's own tick and one falling
 * to its own limit, the order it gives the pools, and a swap in a loop. Its costs and walks are held to the venues' own programs in the router suite.
 */
import { address, type Address } from "@solana/kit";

import { requireChain } from "../src/chains/canonical.js";
import {
  reservedFits,
  svmRanOutOfUnits,
  svmStopLines,
  svmStopsJson,
} from "../src/cli/svm-stops.js";
import { compileSauceProgram } from "../src/routes/sauce-route.js";
import { resolveSvmAccountName } from "../src/svm/account-names.js";
import {
  SVM_COOK_FIXED,
  SVM_COOK_UNITS,
  SVM_HEADROOM_TICKS,
  SVM_SWAP_COSTS,
  SVM_SWAP_FIXED,
  SVM_SWAP_PINNED,
  SVM_SWAP_SKIPPED,
  SVM_SWAP_UNHELD,
  SVM_SWAP_UNHELD_DLMM,
  svmAllocateStops,
  svmComputeStops,
  svmPoolWalk,
  svmProgramStops,
  svmSkipStop,
  svmStopLimit,
  svmSwapCost,
  svmTickArray,
  svmSwapRouterUnits,
  type SvmStopPool,
  type SvmComputeStop,
} from "../src/svm/compute-stops.js";
import type { OwnedAccountLoader } from "../src/svm/venues/types.js";
import { ORCA_WHIRLPOOL_PROGRAM_ID } from "../src/svm/venues/index.js";
import { raydiumSqrtPriceAtTick } from "../src/svm/venues/raydium-clmm/tick-math.js";
import { allIn, BYTES, le, LAYOUT, pool, SNAPSHOT, type Pool } from "./svm/venue-fixture.js";
import { allocatorCase } from "./svm/allocator-fixture.js";

const fromFixture = (p: Pool, priceLimit: bigint): SvmStopPool => ({
  name: p.name,
  program: p.program,
  layout: "whirlpool",
  pool: BYTES.get(p.pool)!,
  fee: LAYOUT[p.venue]!.fee(p),
  // Paying USDC for WSOL: WSOL is the lower key, so USDC is token B and the price rises.
  arrays: p.payB.map((at) => BYTES.get(at)),
  paysA: false,
  priceLimit,
});

describe("the cook's builder's model of a swap at a price", () => {
  it("prices a program its table does not hold at the table's dearest, never at nothing", () => {
    const dearest = {
      base: Math.max(...Object.values(SVM_SWAP_COSTS).map((cost) => cost.base)),
      tick: Math.max(...Object.values(SVM_SWAP_COSTS).map((cost) => cost.tick)),
    };
    expect(svmSwapCost(address("11111111111111111111111111111111"))).toEqual(dearest);
    // A pool on such a program is charged that, and held where a known one would walk.
    const orca = pool("orca-whirlpool-sol-usdc");
    const known = fromFixture(orca, (allIn(orca, false) * 10300n) / 10000n);
    const unknown = { ...known, program: address("11111111111111111111111111111111") };
    const budget = 300_000;
    const [walked] = svmComputeStops([known], budget);
    const [held] = svmComputeStops([unknown], budget);
    expect(held!.estimatedUnits).toBeGreaterThan(walked!.estimatedUnits);
    expect(held!.stop).not.toBe(0n);
  });

  it("trades a walk whose limit lies inside the price's own tick, charging its swap", () => {
    const orca = pool("orca-whirlpool-sol-usdc");
    const walk = svmPoolWalk(fromFixture(orca, (allIn(orca, false) * 100001n) / 100000n));
    expect(walk.none).toBeUndefined();
    expect(walk.crossed).toEqual([]);
    expect(walk.units).toBe(SVM_SWAP_COSTS[ORCA_WHIRLPOOL_PROGRAM_ID]!.base);
    expect(walk.output).toBeGreaterThan(0n);
  });

  // Paying WSOL the price falls to its own limit's sqrt price. Both limits here lie in the tick just
  // above the initialized tick -21400, which the walk never reaches: it crosses none, and buys the
  // USDC the swap paid out on the venue's program (the router suite cooks both).
  it("ends a falling walk at its own limit, crossing no tick below it", () => {
    const orca = pool("orca-whirlpool-sol-usdc");
    const sell = (priceLimit: bigint): SvmStopPool => ({
      ...fromFixture(orca, priceLimit),
      arrays: orca.payA.map((at) => BYTES.get(at)),
      paysA: true,
    });
    const far = svmPoolWalk(sell(8501716531025289579n));
    const near = svmPoolWalk(sell(8501291477077584537n));
    expect([far.crossed, far.output]).toEqual([[], 43_059_351_872n]);
    expect([near.crossed, near.output]).toEqual([[], 36_752_743_565n]);
  });

  // Where a cook's last unit goes decides what the runtime logs: inside a program's instructions,
  // or inside a call into the runtime. Both are Byreal's swap at three times its price, cooked under
  // limits 6,000 units apart.
  it("tells a cook that ran out of units by either message the runtime logs", () => {
    const program = "Program REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2 failed: ";
    expect(svmRanOutOfUnits([`${program}exceeded CUs meter at BPF instruction`])).toBe(true);
    expect(svmRanOutOfUnits([`${program}Computational budget exceeded`])).toBe(true);
    expect(svmRanOutOfUnits([`${program}custom program error: 0x1771`])).toBe(false);
  });

  it("reads Orca's dynamic tick arrays: their start, then each tick tagged, its net first", () => {
    const data = new Uint8Array(8 + 4 + 32 + 16 + 88 + 2 * 112);
    data.set([0x11, 0xd8, 0xf6, 0x8e, 0xe1, 0xc7, 0xda, 0x38]);
    new DataView(data.buffer).setInt32(8, -704, true);
    // Ticks 3 and 7 initialized, a net of 5 and of -9; every other place one byte.
    let at = 60;
    for (let offset = 0; offset < 88; offset++) {
      if (offset === 3 || offset === 7) {
        data[at] = 1;
        const net = offset === 3 ? 5n : (1n << 128n) - 9n;
        for (let i = 0; i < 16; i++) data[at + 1 + i] = Number((net >> BigInt(8 * i)) & 0xffn);
        at += 113;
      } else at += 1;
    }
    expect(svmTickArray("whirlpool", data, 8)).toEqual({
      start: -704,
      span: 704,
      ticks: [
        { tick: -680, net: 5n },
        { tick: -648, net: -9n },
      ],
    });
  });

  it("charges every pool that trades its headroom's crossings past its walk", () => {
    const orca = pool("orca-whirlpool-sol-usdc");
    const p = fromFixture(orca, (allIn(orca, false) * 10030n) / 10000n);
    const walk = svmPoolWalk(p);
    const [stop] = svmComputeStops([p], 10_000_000);
    const cost = SVM_SWAP_COSTS[ORCA_WHIRLPOOL_PROGRAM_ID]!;
    expect(stop!.estimatedUnits).toBe(
      cost.base + cost.tick * (walk.crossed.length + SVM_HEADROOM_TICKS),
    );
  });

  // Raydium's code stops where the furthest tick array its slot gives begins; a walk its
  // limit takes past there goes on to that array's last initialized tick (its deep tick), which the
  // stop carries in bits 224 to 255, held or not. Raydium's SOL/USDC pool bought with USDC, the price
  // rising, on the arrays the fixture holds (the router suite cooks these on the venues' programs).
  describe("a walk on into the furthest tick array", () => {
    const raydium = pool("raydium-clmm-sol-usdc");
    const biased = (tick: number): bigint => BigInt(tick) + (1n << 31n);
    const of = (
      p: Pool,
      times: bigint,
      layout: SvmStopPool["layout"],
      arrays: readonly Address[] = p.payB,
    ): SvmStopPool => ({
      name: p.name,
      program: p.program,
      layout,
      pool: BYTES.get(p.pool)!,
      fee: LAYOUT[p.venue]!.fee(p),
      arrays: arrays.map((at) => BYTES.get(at)),
      paysA: false,
      priceLimit: (allIn(p, false) * times) / 10000n,
    });
    const ONE = SVM_COOK_UNITS - SVM_COOK_FIXED - SVM_SWAP_FIXED;

    it("walks a whole walk on to the deep tick, its stop that tick alone", () => {
      // The price's own array, the next, and one behind: the window ends where the next begins.
      const near = of(raydium, 30000n, "raydium", [
        raydium.payB[0]!,
        raydium.payB[1]!,
        raydium.payA[1]!,
      ]);
      const walk = svmPoolWalk(near);
      expect([walk.window, walk.deep, walk.limitTick]).toEqual([-21360, -21303, -21305]);
      const [stop] = svmComputeStops([near], ONE);
      expect([stop!.stopTick, stop!.deepTick, String(stop!.stop)]).toEqual([
        undefined,
        -21303,
        String(biased(-21303) << 224n),
      ]);
      // A limit that ends inside the window walks no further, and no stop binds.
      const short = of(raydium, 10060n, "raydium");
      expect(svmPoolWalk(short).deep).toBeUndefined();
      expect(String(svmComputeStops([short], ONE)[0]!.stop)).toBe("0");
    });

    it("carries the deep tick where a held walk stops in the furthest array, and only there", () => {
      const far = of(raydium, 30000n, "raydium");
      const [held] = svmComputeStops([far], ONE);
      expect([held!.stopTick, held!.deepTick]).toEqual([-21264, -21241]);
      const stop = held!.stop;
      expect([
        String(stop >> 224n),
        String((stop >> 192n) & 0xffffffffn),
        String(stop & ((1n << 192n) - 1n)),
      ]).toEqual([String(biased(-21241)), String(biased(held!.from!)), String(held!.limit!)]);
      // PancakeSwap's pool is held in the array before its furthest: no deep tick.
      const pancake = pool("pancakeswap-clmm-sol-usdc");
      const [before] = svmComputeStops([of(pancake, 30000n, "raydium")], ONE);
      expect([before!.stopTick, before!.deepTick, String(before!.stop >> 224n)]).toEqual([
        -20710,
        undefined,
        "0",
      ]);
      expect(
        svmStopsJson(
          {
            stops: [
              {
                ...held!,
                pool: raydium.pool,
                label: "pool",
                venue: "Raydium CLMM",
                pay: "USDC",
                buy: "WSOL",
              },
            ],
            pinned: [],
            binding: [held!.name],
            budget: ONE,
            fixed: { units: 0, measured: false },
            headroom: 0,
            dlmmUnreserved: 0,
            floor: 0,
          },
          { kind: "ranked" },
        ).computeStops,
      ).toMatchObject([{ held: true, stopTick: -21264, deepTick: -21241 }]);
    });

    it("walks neither Crema, whose swaps the router skips, nor a whirlpool on past its window", () => {
      const crema = pool("crema-sol-usdc");
      const walk = svmPoolWalk(of(crema, 30000n, "crema"));
      expect([walk.none, walk.deep, walk.crossed]).toEqual([true, undefined, []]);
      const orca = pool("orca-whirlpool-sol-usdc");
      expect(svmPoolWalk(fromFixture(orca, allIn(orca, false) * 3n)).deep).toBeUndefined();
    });
  });

  // A swap in a loop runs as many times as the loop does: each run is the router's work and the
  // swap's own units again, and every run walks the one way to the same limit, so the crossings and
  // their headroom are charged once. A loop whose count is a value leaves no stop worked out.
  describe("a swap in a loop, read from Orca's SOL/USDC pool as the cook's builder reads it", () => {
    const orca = pool("orca-whirlpool-sol-usdc");
    const swap =
      "Orca.Whirlpool.swap(Orca.Whirlpool.pool(USDC, WSOL, 4), USDC, WSOL, amountIn, priceLimit, 0)";
    const priceLimit = (allIn(orca, false) * 10300n) / 10000n;
    const load: OwnedAccountLoader = async (at) => {
      const account = SNAPSHOT.get(at);
      return account === undefined
        ? null
        : { data: BYTES.get(at)!, owner: account.owner as Address };
    };
    const stopsOf = async (body: string, limit = priceLimit, ranked = true) => {
      const program = compileSauceProgram(
        "solana",
        "function main(amountIn: Uint256, priceLimit: Uint256, n: Uint256): Uint256 {\n" +
          `  let got = 0;\n  ${body.replaceAll("SWAP", swap)}\n  return got;\n}\n`,
      );
      const accounts: Record<string, string> = {};
      for (const [name, derive] of Object.entries(program.derivedAccounts ?? {})) {
        if (!derive.startsWith("slot:") && !derive.startsWith("mint:")) continue;
        const { value } = await resolveSvmAccountName(derive, {
          chain: requireChain("solana"),
          owner: orca.config,
          pot: orca.config,
          load,
        });
        accounts[name] = value;
      }
      return svmProgramStops(
        program,
        requireChain("solana"),
        accounts,
        { priceLimit: limit },
        load,
        undefined,
        undefined,
        undefined,
        ranked,
      );
    };
    const cost = SVM_SWAP_COSTS[ORCA_WHIRLPOOL_PROGRAM_ID]!;

    it("holds an idle Orca site to the same skip stop in the reserved plan", async () => {
      const limit = allIn(orca, false) / 2n;
      const ranked = (await stopsOf("got += SWAP;", limit))!;
      const reserved = (await stopsOf("got += SWAP;", limit, false))!;
      expect(reserved).toEqual(ranked);
      expect(reserved.stops).toMatchObject([
        { idle: true, skipped: true, stop: svmSkipStop(false) },
      ]);
    });

    it("charges a counted loop's swap for each run, its walk once", async () => {
      const looped = (await stopsOf("for (let i = 0; i < 2; i++) { got += SWAP; }"))!;
      const twice = (await stopsOf("got += SWAP;\n  got += SWAP;"))!;
      const once = (await stopsOf("got += SWAP;"))!;
      const ticks = once.stops[0]!.ticksToLimit;
      expect(ticks).toBeGreaterThan(0);
      // The router's work for each run, as two calls written out are charged.
      expect(looped.fixed.units).toBe(SVM_COOK_FIXED + 2 * SVM_SWAP_FIXED);
      expect(twice.fixed.units).toBe(looped.fixed.units);
      // The swap's own units twice; its crossings and their headroom once, where two calls written
      // out are each worked out as a walk of their own.
      expect(looped.stops.map((stop) => stop.estimatedUnits)).toEqual([
        2 * cost.base + cost.tick * (ticks + SVM_HEADROOM_TICKS),
      ]);
      expect([looped.headroom, twice.headroom]).toEqual([
        cost.tick * SVM_HEADROOM_TICKS,
        2 * cost.tick * SVM_HEADROOM_TICKS,
      ]);
      expect(looped.budget).toBe(once.budget - SVM_SWAP_FIXED);
    });

    it("works out no stop where a loop's count is a value, and none for a loop that never runs", async () => {
      const uncounted = (await stopsOf("for (let i = 0; i < n; i++) { got += SWAP; }"))!;
      expect([uncounted.stops, uncounted.binding]).toEqual([[], []]);
      const label = "Orca.Whirlpool.pool(USDC, WSOL, 4)";
      expect(uncounted.unbounded).toEqual({ label, runs: null });
      // The command says so, and gives the plain cook.
      const [line] = svmStopLines(uncounted);
      expect(line).toMatch(/^No pool is held to a stop: the swap in Orca\.Whirlpool\.pool\(USDC/);
      expect(line).toContain("whose count the program does not write out");
      expect(svmStopsJson(uncounted, { kind: "ranked" })).toEqual({
        computeAllocation: "ranked",
        computeStops: [],
        noComputeStops: line,
      });
      // A negative start is 2^256 less it to the compiler, so `-1` down to `-4` is three runs there,
      // which only the `break` cuts short: no count is read from it, and no stop worked out.
      const negative = (await stopsOf(
        "let count = 0;\n  for (let i = -1; i > -4; i--) {\n" +
          "    got += SWAP;\n    count += 1;\n    if (count == 2) { break; }\n  }",
      ))!;
      expect([negative.unbounded, negative.binding]).toEqual([{ label, runs: null }, []]);
      expect(await stopsOf("for (let i = 0; i < 0; i++) { got += SWAP; }")).toBeUndefined();
    });

    // A swap in a loop that never runs is no swap, whatever the loops around it or inside it count:
    // the swap after it is worked out alone. At 1.3 times the pool's price that one's walk crosses
    // more initialized ticks than the cook pays for, so it is held.
    it("leaves out a swap in a loop that never runs, and holds the swap after it", async () => {
      const wide = (allIn(orca, false) * 13000n) / 10000n;
      const at = "stop:Orca.Whirlpool(USDC,WSOL,4):USDC:@priceLimit";
      for (const [outer, inner] of [
        ["for (let i = 0; i < 0; i++)", "for (let j = -1; j > 0; j--)"],
        ["for (let j = -1; j > 0; j--)", "for (let i = 0; i < 0; i++)"],
      ]) {
        const stops = (await stopsOf(
          `${outer} {\n    ${inner} {\n      got += SWAP;\n    }\n  }\n  got += SWAP;`,
          wide,
        ))!;
        expect([stops.unbounded, stops.binding]).toEqual([undefined, [`${at}#2`]]);
        expect(stops.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED);
        const [live] = stops.stops;
        expect([live!.name, live!.skipped]).toEqual([`${at}#2`, undefined]);
        expect(live!.stopTick).toBeDefined();
      }
    });

    // Four runs of the swap's own work fit one cook; five do not, so a loop written to run it five
    // times or more leaves sooner (here at a `break`), at a point the count does not tell.
    it("works out no stop where a loop's count is more than the cook pays for", async () => {
      const counted = (await stopsOf("for (let i = 0; i < 4; i++) { got += SWAP; }"))!;
      expect([counted.unbounded, counted.fixed.units]).toEqual([
        undefined,
        SVM_COOK_FIXED + 4 * SVM_SWAP_FIXED,
      ]);
      const unpaid = (await stopsOf(
        "for (let i = 0; i < 5; i++) { got += SWAP; if (got > 0) { break; } }",
      ))!;
      expect([unpaid.unbounded, unpaid.stops]).toEqual([
        { label: "Orca.Whirlpool.pool(USDC, WSOL, 4)", runs: 5 },
        [],
      ]);
      expect(svmStopLines(unpaid)[0]).toContain(
        "runs in a loop written to run it more times than one cook's compute units pay for",
      );
    });
  });
});

describe("compute allocation", () => {
  const chain = requireChain("solana");
  const raydium = pool("raydium-clmm-sol-usdc");
  const orca = pool("orca-whirlpool-sol-usdc");
  const raydiumLimit = (allIn(raydium, false) * 10030n) / 10000n;
  const orcaLimit = (allIn(orca, false) * 10030n) / 10000n;
  const raydiumPool = { ...fromFixture(raydium, raydiumLimit), layout: "raydium" as const };
  const orcaPool = fromFixture(orca, orcaLimit);
  const raydiumSwap =
    "Raydium.CLMM.swap(Raydium.CLMM.pool(USDC, WSOL, 400), USDC, WSOL, amount, raydiumLimit, 0)";
  const cremaSwap =
    "Crema.CLMM.swap(Crema.CLMM.pool(USDC, WSOL, 50), USDC, WSOL, amount, orcaLimit, 0)";
  const orcaSwap =
    "Orca.Whirlpool.swap(Orca.Whirlpool.pool(USDC, WSOL, 4), USDC, WSOL, amount, orcaLimit, 0)";
  const phoenixSwap = "Phoenix.Market.swap(market, USDC, WSOL, amount, orcaLimit, 0)";
  const dlmmSwap = "Meteora.DLMM.swap(pair, USDC, WSOL, amount, 0)";
  const load: OwnedAccountLoader = async (at) =>
    BYTES.has(at) ? { data: BYTES.get(at)!, owner: SNAPSHOT.get(at)!.owner as Address } : null;
  const repeats = (swap: string, n: number): string => `got += ${swap};\n`.repeat(n);
  const loop = (swap: string, n: number | "count"): string =>
    `for (let i = 0; i < ${n}; i++) { got += ${swap}; }`;
  const compile = (body: string) =>
    compileSauceProgram(
      "solana",
      `
    function main(market: Address, pair: Address, amount: Uint256, raydiumLimit: Uint256, orcaLimit: Uint256, count: Uint256): Uint256 {
      let got = 0;
      ${body}
      return got;
    }`,
    );
  const accountsOf = async (p: ReturnType<typeof compile>) => {
    const accounts: Record<string, string> = {};
    for (const [name, derive] of Object.entries(p.derivedAccounts ?? {})) {
      if (!derive.startsWith("slot:") && !derive.startsWith("mint:")) continue;
      accounts[name] = (
        await resolveSvmAccountName(derive, {
          chain,
          owner: orca.config,
          pot: orca.config,
          args: { market: pool("phoenix-sol-usdc").pool, pair: pool("meteora-dlmm-sol-usdc").pool },
          load,
        })
      ).value;
    }
    return accounts;
  };
  const programStops = async (
    body: string,
    scale?: number,
    ranked = true,
    limits: Readonly<Record<string, bigint>> = { raydiumLimit, orcaLimit },
  ) => {
    const p = compile(body);
    return svmProgramStops(
      p,
      chain,
      await accountsOf(p),
      limits,
      load,
      undefined,
      scale,
      undefined,
      ranked,
    );
  };
  const sites = (pools: readonly SvmStopPool[]) =>
    pools.map((p, i) => ({ name: `site${i}`, runs: p.runs ?? 1, pool: p }));
  const comparison = (all: ReturnType<typeof sites>, budget: number) =>
    svmComputeStops(
      all.map((s) => ({ ...s.pool, name: s.name, runs: s.runs })),
      budget,
    );
  const crossings = (stops: readonly SvmComputeStop[], all: ReturnType<typeof sites>) =>
    [...stops]
      .sort((a, b) => a.rank - b.rank)
      .map((stop) =>
        stop.skipped || stop.idle
          ? -1
          : stop.stopTick === undefined
            ? stop.ticksToLimit
            : svmPoolWalk(all.find((s) => s.name === stop.name)!.pool).crossed.indexOf(
                stop.stopTick,
              ),
      );
  const respectsRank = (
    actual: readonly SvmComputeStop[],
    baseline: readonly SvmComputeStop[],
    all: ReturnType<typeof sites>,
  ) => {
    expect(actual).toHaveLength(baseline.length);
    const a = crossings(actual, all);
    const b = crossings(baseline, all);
    const first = a.findIndex((v, i) => v !== b[i]);
    if (first !== -1) expect(a[first]).toBeGreaterThan(b[first]!);
  };
  const checkProgramRank = (
    plan: NonNullable<Awaited<ReturnType<typeof programStops>>>,
    pools: readonly SvmStopPool[],
    unheld = 0,
  ) => {
    const all = pools.map((pool, index) => ({
      pool,
      name: plan.stops[index]!.name,
      runs: pool.runs ?? 1,
    }));
    const fixed = pools.reduce(
      (sum, pool) => sum + (pool.runs ?? 1) * svmSwapRouterUnits(pool),
      SVM_COOK_FIXED + unheld,
    );
    respectsRank(plan.stops, comparison(all, Math.max(0, SVM_COOK_UNITS - fixed)), all);
  };

  it("admits three Orca swaps and pins the fourth", async () => {
    const p = (await programStops(repeats(orcaSwap, 4)))!;
    checkProgramRank(p, [orcaPool, orcaPool, orcaPool, orcaPool]);
    expect(p.stops.slice(0, 3).every((s) => s.share > 0)).toBe(true);
    expect(p.stops[3]).toMatchObject({ stop: svmSkipStop(false), skipped: true });
    expect(p.pinned).toEqual([p.stops[3]!.name]);
    expect(p.fixed.units).toBe(SVM_COOK_FIXED + 3 * SVM_SWAP_FIXED + SVM_SWAP_PINNED);
    expect(p.budget).toBe(SVM_COOK_UNITS - p.fixed.units);
    expect(p.fixed.units + p.stops.reduce((sum, s) => sum + s.share, 0)).toBeLessThanOrEqual(
      SVM_COOK_UNITS,
    );
  });

  // Crema's program takes withdrawals only, so the router skips every Crema pool, paused or not:
  // it is given no units, and the swaps beside it are budgeted as if it were not there but for the
  // cost of its skip, however many times it runs.
  it("pins a Crema pool that is not paused, giving the pool beside it what it had alone", async () => {
    const crema = pool("crema-sol-usdc");
    const cremaPool = {
      ...fromFixture(crema, (allIn(crema, false) * 10030n) / 10000n),
      layout: "crema" as const,
    };
    expect(cremaPool.pool[747]).toBe(0);
    const alone = svmAllocateStops(sites([orcaPool]));
    const beside = svmAllocateStops(sites([cremaPool, orcaPool]));
    expect(beside.stops[0]).toMatchObject({
      idle: true,
      skipped: true,
      stop: svmSkipStop(false),
      share: 0,
    });
    expect(beside.pinned).toEqual(["site0"]);
    expect(beside.units).toBe(alone.units + SVM_SWAP_PINNED);
    expect([beside.stops[1]!.stop, beside.stops[1]!.share]).toEqual([
      alone.stops[0]!.stop,
      alone.stops[0]!.share,
    ]);

    const looped = (await programStops(loop(cremaSwap, 5) + repeats(orcaSwap, 1)))!;
    expect(looped.unbounded).toBeUndefined();
    expect(looped.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED + 5 * SVM_SWAP_PINNED);
    expect(looped.stops.map((stop) => [stop.venue, stop.idle === true, stop.share > 0])).toEqual([
      ["Crema", true, false],
      ["Orca Whirlpools", false, true],
    ]);
  });

  // A loop whose count is a value leaves no stop worked out where each run costs units. A Crema
  // swap costs only the router's skip, so its loop takes nothing from the pools beside it.
  it("budgets the pools beside a Crema loop whose count is a value as beside one Crema swap", async () => {
    const one = (await programStops(repeats(cremaSwap, 1) + repeats(orcaSwap, 1)))!;
    const looped = (await programStops(loop(cremaSwap, "count") + repeats(orcaSwap, 1)))!;
    expect(looped.unbounded).toBeUndefined();
    expect([looped.fixed.units, looped.budget]).toEqual([one.fixed.units, one.budget]);
    expect(looped.stops.map((stop) => [stop.venue, stop.stop, stop.share])).toEqual(
      one.stops.map((stop) => [stop.venue, stop.stop, stop.share]),
    );
    expect(looped.stops[1]!.share).toBeGreaterThan(0);
    // The same loop over a venue whose swap runs still leaves no stop worked out.
    const orcaLoop = (await programStops(loop(orcaSwap, "count") + repeats(cremaSwap, 1)))!;
    expect(orcaLoop.unbounded).toMatchObject({ runs: null });
    expect(orcaLoop.stops).toEqual([]);
  });

  // A key with no Crema pool gives a slot naming the System program, not Crema's, and its swap
  // returns 0 all the same: a loop of it is one skip too.
  it("budgets the pools beside a Crema loop whose key finds no pool as beside the swap alone", async () => {
    const none = cremaSwap.replace("WSOL, 50)", "WSOL, 2)");
    // At 1.3 times its price Orca's walk crosses more ticks than a cook pays for, so it is held.
    const limits = { raydiumLimit, orcaLimit: (allIn(orca, false) * 13000n) / 10000n };
    const stopsOf = async (crema: string) =>
      (await programStops(crema + repeats(orcaSwap, 1), undefined, true, limits))!;
    const once = await stopsOf(repeats(none, 1));
    const looped = await stopsOf(loop(none, "count"));
    expect(once.stops.map((stop) => stop.venue)).toEqual(["Orca Whirlpools"]);
    expect(once.stops[0]!.stopTick).toBeDefined();
    expect(looped.unbounded).toBeUndefined();
    expect([looped.fixed.units, looped.budget]).toEqual([once.fixed.units, once.budget]);
    expect(looped.stops.map((stop) => [stop.venue, stop.stop, stop.share])).toEqual(
      once.stops.map((stop) => [stop.venue, stop.stop, stop.share]),
    );
  });

  it("admits the affordable subset of two Raydium and two Orca swaps", () => {
    const narrow = { ...orcaPool, priceLimit: (allIn(orca, false) * 10005n) / 10000n };
    const all = sites([raydiumPool, raydiumPool, narrow, narrow]);
    const p = svmAllocateStops(all);
    const admitted = all.filter((s) => !p.pinned.includes(s.name));
    expect(admitted.length).toBeGreaterThanOrEqual(3);
    expect(p.budget).toBe(
      SVM_COOK_UNITS -
        SVM_COOK_FIXED -
        admitted.reduce((n, s) => n + svmSwapRouterUnits(s.pool), 0) -
        p.pinned.length * SVM_SWAP_PINNED,
    );
    const oracle = comparison(admitted, p.budget);
    expect(oracle.every((s) => !s.skipped)).toBe(true);
    for (const site of oracle)
      expect(p.stops.find((s) => s.name === site.name)).toMatchObject({
        name: site.name,
        stop: site.stop,
        share: site.share,
      });
    for (const pin of all.filter((s) => p.pinned.includes(s.name))) {
      expect(
        comparison(
          [...admitted, pin],
          p.budget - svmSwapRouterUnits(pin.pool) + SVM_SWAP_PINNED,
        ).some((s) => s.skipped),
      ).toBe(true);
    }
    const before = SVM_COOK_UNITS - SVM_COOK_FIXED - 4 * SVM_SWAP_FIXED;
    respectsRank([...p.stops], comparison(all, Math.max(0, before)), all);
  });

  it("leaves a loop of five Raydium swaps unbounded and treats four as one site", async () => {
    expect((await programStops(loop(raydiumSwap, 5)))?.unbounded).toMatchObject({ runs: 5 });
    const p = (await programStops(loop(raydiumSwap, 4)))!;
    const cost = svmSwapCost(raydiumPool.program);
    const needed =
      SVM_COOK_FIXED +
      4 * (SVM_SWAP_FIXED + cost.base) +
      cost.tick * (p.stops[0]!.ticksToLimit + SVM_HEADROOM_TICKS);
    expect(p.unbounded).toBeUndefined();
    expect(p.stops).toHaveLength(1);
    checkProgramRank(p, [{ ...raydiumPool, runs: 4 }]);
    if (needed > SVM_COOK_UNITS) {
      expect(p.stops[0]).toMatchObject({ stop: svmSkipStop(false), skipped: true });
      expect(p.fixed.units).toBe(SVM_COOK_FIXED + 4 * SVM_SWAP_PINNED);
    } else expect(p.stops[0]!.share).toBeGreaterThan(0);
  });

  it.each([
    { pools: [orcaPool] },
    { pools: [raydiumPool] },
    { pools: [orcaPool, raydiumPool] },
    { pools: [fromFixture(orca, (allIn(orca, false) * 13000n) / 10000n)] },
  ])("matches the per-swap allocator when nothing is skipped (%#)", ({ pools }) => {
    const all = sites(pools);
    const units = SVM_COOK_FIXED + pools.reduce((n, p) => n + svmSwapRouterUnits(p), 0);
    const budget = SVM_COOK_UNITS - units;
    const stops = comparison(all, budget);
    expect(stops.every((s) => !s.skipped)).toBe(true);
    const allocated = svmAllocateStops(all);
    respectsRank(allocated.stops, stops, all);
    expect(allocated).toEqual({ stops, units, budget, pinned: [] });
  });

  it("preserves a lower-ranked baseline hold at two crossings when the higher site walks whole", () => {
    const fixture = allocatorCase(["L", "H"]);
    const higher = fixture.pools[0]!;
    const lower = fixture.pools[1]!;
    const crossed = svmPoolWalk({ ...higher, priceLimit: undefined }).crossed;
    const cost = svmSwapCost(lower.program);
    const higherCost = svmSwapCost(higher.program);
    const withHeadroom = (n: number) => cost.base + cost.tick * (n + SVM_HEADROOM_TICKS);
    const fixed = SVM_COOK_FIXED + fixture.pools.reduce((sum, p) => sum + svmSwapRouterUnits(p), 0);
    const tuned = crossed
      .map((tick, i) => {
        const priceLimit = svmStopLimit(tick + 2, higher.fee, false)!;
        const whole = higherCost.base + higherCost.tick * (i + 1 + SVM_HEADROOM_TICKS);
        const runs = Math.floor(
          (SVM_COOK_UNITS - fixed - whole - withHeadroom(2)) / SVM_SWAP_SKIPPED,
        );
        const budget = SVM_COOK_UNITS - fixed - runs * SVM_SWAP_SKIPPED;
        return { priceLimit, whole, runs, budget };
      })
      .find(({ whole, runs, budget }) => runs > 0 && budget - whole < withHeadroom(3));
    expect(tuned).toBeDefined();
    const { priceLimit, whole, budget, runs } = tuned!;
    const all = sites([{ ...higher, priceLimit }, lower]);
    const baseline = comparison(all, budget);
    const [top, held] = baseline;
    expect([top!.rank, held!.rank]).toEqual([0, 1]);
    expect(top!.stop).toBe(0n);
    expect(top!.share).toBe(whole);
    expect(held!.share).toBe(withHeadroom(2));
    expect(held!.stopTick).toBeDefined();
    expect(budget - whole).toBeLessThan(withHeadroom(3));
    expect(crossings(baseline, all)).toEqual([top!.ticksToLimit, 2]);

    const allocated = svmAllocateStops([...all, { name: "missing", runs }]);
    respectsRank(allocated.stops, baseline, all);
    expect(allocated.stops[0]!.stop).toBe(0n);
    expect(crossings(allocated.stops, all)[1]).toBeGreaterThanOrEqual(2);
    expect(allocated.stops.reduce((sum, stop) => sum + stop.share, 0)).toBeLessThanOrEqual(
      allocated.budget,
    );
  });

  it("pins an idle pool, charging its skip instead of its swap", () => {
    const bytes = Uint8Array.from(orcaPool.pool);
    const view = new DataView(bytes.buffer);
    const moved = raydiumSqrtPriceAtTick(svmPoolWalk(orcaPool).limitTick + 2);
    view.setBigUint64(65, moved & ((1n << 64n) - 1n), true);
    view.setBigUint64(73, moved >> 64n, true);
    const idle = { ...orcaPool, pool: bytes };
    expect(svmPoolWalk(idle).none).toBe(true);
    const p = svmAllocateStops(sites([idle]));
    expect(p.stops[0]).toMatchObject({
      idle: true,
      skipped: true,
      stop: svmSkipStop(false),
      share: 0,
    });
    expect(p.pinned).toEqual(["site0"]);
    expect(p.units).toBe(SVM_COOK_FIXED + SVM_SWAP_PINNED);
    const mixed = svmAllocateStops(sites([idle, orcaPool]));
    expect(crossings([...mixed.stops], sites([idle, orcaPool]))).toEqual([
      svmPoolWalk(orcaPool).crossed.length,
      -1,
    ]);
  });

  it.each([2, 3])("charges %s Phoenix executions even when they share one slot", async (runs) => {
    const body = runs === 2 ? repeats(phoenixSwap, runs) : loop(phoenixSwap, runs);
    const p = (await programStops(repeats(raydiumSwap, 1) + body))!;
    expect(p.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED + runs * SVM_SWAP_UNHELD);
    expect(p.stops[0]!.share).toBeGreaterThan(0);
  });

  it("budgets Raydium beside one DLMM swap without the DLMM ceiling, so it trades", async () => {
    const p = (await programStops(repeats(raydiumSwap, 1) + repeats(dlmmSwap, 1)))!;
    expect(p.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED);
    expect(p.pinned).toEqual([]);
    expect(p.stops[0]!.skipped).toBeUndefined();
    expect(p.stops[0]!.share).toBeGreaterThan(0);
    expect(p.dlmmUnreserved).toBe(1);
  });

  it("budgets Orca beside one DLMM swap without the ceiling, and two DLMM swaps the same", async () => {
    const one = (await programStops(repeats(orcaSwap, 1) + repeats(dlmmSwap, 1)))!;
    expect(one.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED);
    expect(one.budget).toBe(SVM_COOK_UNITS - SVM_COOK_FIXED - SVM_SWAP_FIXED);
    expect(one.pinned).toEqual([]);
    expect(one.stops[0]!.share).toBeGreaterThan(0);
    expect(one.dlmmUnreserved).toBe(1);

    const two = (await programStops(repeats(orcaSwap, 1) + repeats(dlmmSwap, 2)))!;
    expect(two.unbounded).toBeUndefined();
    expect(two.pinned).toEqual([]);
    expect(two.stops[0]!.share).toBeGreaterThan(0);
    expect(two.dlmmUnreserved).toBe(2);
  });

  it("reserves a DLMM swap's ceiling in the reserved plan, where Orca skips", async () => {
    // The reserved plan: every unheld DLMM swap's ceiling reserved, the fallback a cook runs out to.
    const p = (await programStops(repeats(orcaSwap, 1) + repeats(dlmmSwap, 1), undefined, false))!;
    expect(p.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED + SVM_SWAP_UNHELD_DLMM);
    expect(p.stops[0]).toMatchObject({ skipped: true, stop: svmSkipStop(false) });
    expect(p.dlmmUnreserved).toBe(0);

    const two = (await programStops(
      repeats(orcaSwap, 1) + repeats(dlmmSwap, 2),
      undefined,
      false,
    ))!;
    expect(two.unbounded).toBeUndefined();
    expect(two.stops[0]).toMatchObject({ skipped: true, stop: svmSkipStop(false) });
    expect(two.budget).toBe(0);
  });

  it("pins a two-run loop of Orca swaps in the reserved plan beside a DLMM ceiling, not unbounded", async () => {
    // Every site beside the ceiling skips in the reserved plan: 200,000 + 1,033,000 + 2 x 15,000.
    const reserved = (await programStops(
      loop(orcaSwap, 2) + repeats(dlmmSwap, 1),
      undefined,
      false,
    ))!;
    expect(reserved.unbounded).toBeUndefined();
    expect(reserved.floor).toBe(SVM_COOK_FIXED + SVM_SWAP_UNHELD_DLMM + 2 * SVM_SWAP_PINNED);
    expect(reserved.stops).toMatchObject([{ skipped: true, stop: svmSkipStop(false) }]);
    expect(reserved.dlmmUnreserved).toBe(0);
  });

  it("keeps a counted loop unbounded in the reserved plan when no DLMM ceiling is reserved", async () => {
    const reserved = (await programStops(loop(raydiumSwap, 5), undefined, false))!;
    expect(reserved.unbounded).toMatchObject({ runs: 5 });
  });

  it("reserves a DLMM ceiling beside an idle Orca pool, and its floor fits the cap", async () => {
    // The Orca pool is past its limit, so it is idle, and only the ceiling and the skip cost.
    const idle = { raydiumLimit, orcaLimit: allIn(orca, false) / 2n };
    const reserved = (await programStops(
      repeats(orcaSwap, 1) + repeats(dlmmSwap, 1),
      undefined,
      false,
      idle,
    ))!;
    expect(reserved.stops).toMatchObject([{ idle: true }]);
    expect(reserved.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_UNHELD_DLMM + SVM_SWAP_PINNED);
    expect(reserved.floor).toBe(reserved.fixed.units);
    expect(reservedFits(reserved)).toBe(true);
  });

  it("fits the reserved plan by its floor where a trading Orca swap's reservation is over the cap", async () => {
    // The plan skips its Orca swap: 200,000 + 1,033,000 + 15,000 fits. Its reservation adds the
    // swap's 240,000, which is over the cap, but that reservation is never spent.
    const reserved = (await programStops(
      repeats(orcaSwap, 1) + repeats(dlmmSwap, 1),
      undefined,
      false,
    ))!;
    expect(reserved.stops).toMatchObject([{ skipped: true, stop: svmSkipStop(false) }]);
    expect(reserved.floor).toBe(SVM_COOK_FIXED + SVM_SWAP_UNHELD_DLMM + SVM_SWAP_PINNED);
    expect(reserved.fixed.units).toBeGreaterThan(SVM_COOK_UNITS);
    expect(reservedFits(reserved)).toBe(true);
  });

  it("finds the reserved floor over the cap beside eight Phoenix runs and a DLMM swap", async () => {
    const reserved = (await programStops(
      repeats(orcaSwap, 1) + loop(phoenixSwap, 8) + repeats(dlmmSwap, 1),
      undefined,
      false,
    ))!;
    expect(reserved.floor).toBe(
      SVM_COOK_FIXED + SVM_SWAP_UNHELD_DLMM + 8 * SVM_SWAP_UNHELD + SVM_SWAP_PINNED,
    );
    expect(reservedFits(reserved)).toBe(false);
  });

  it("keeps Phoenix's units reserved in every plan, where a DLMM swap's are not", async () => {
    const p = (await programStops(
      repeats(orcaSwap, 1) + repeats(phoenixSwap, 1) + repeats(dlmmSwap, 1),
    ))!;
    expect(p.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED + SVM_SWAP_UNHELD);
    expect(p.dlmmUnreserved).toBe(1);
    const reserved = (await programStops(
      repeats(orcaSwap, 1) + repeats(phoenixSwap, 1),
      undefined,
      false,
    ))!;
    expect(reserved.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED + SVM_SWAP_UNHELD);
    expect(reserved.dlmmUnreserved).toBe(0);
  });

  it("holds a CL swap whose full walk does not fit beside a DLMM swap to a stop", async () => {
    const walk = svmPoolWalk(orcaPool);
    expect(walk.crossed.length).toBeGreaterThan(0);
    const cost = svmSwapCost(orcaPool.program);
    const whole = cost.base + cost.tick * (walk.crossed.length + SVM_HEADROOM_TICKS);
    const budget = SVM_COOK_UNITS - SVM_COOK_FIXED - SVM_SWAP_FIXED;
    const minimum = cost.base + cost.tick * SVM_HEADROOM_TICKS;
    // Scaled to a budget that pays the walk's first crossing but not all of it.
    const scale = (minimum + (whole - minimum) / 2) / budget;
    const p = (await programStops(repeats(orcaSwap, 1) + repeats(dlmmSwap, 1), scale))!;
    expect(p.stops[0]!.skipped).toBeUndefined();
    expect(p.stops[0]!.stopTick).toBeDefined();
    expect(p.binding).toEqual([p.stops[0]!.name]);
    expect(p.stops[0]!.share).toBeLessThan(whole);
  });

  it("keeps a DLMM swap's first plan unreserved when the cook tightens", async () => {
    const p = (await programStops(repeats(orcaSwap, 1) + repeats(dlmmSwap, 1), 0.6))!;
    expect(p.stops[0]!.skipped).toBeUndefined();
    expect(p.dlmmUnreserved).toBe(1);
  });

  it("keeps unbounded loop names and no plan at all when there is no stoppable site", async () => {
    const body = loop(phoenixSwap, "count");
    const p = (await programStops(repeats(raydiumSwap, 1) + body))!;
    expect(p.unbounded).toEqual({
      label: `pool ${pool("phoenix-sol-usdc").pool} (main's argument market)`,
      runs: null,
    });
    expect(await programStops(body)).toBeUndefined();
    expect(await programStops(loop(dlmmSwap, 3))).toBeUndefined();
  });

  it("reports when even the least reservation exceeds the cap", async () => {
    const spare = SVM_COOK_UNITS - SVM_COOK_FIXED - SVM_SWAP_PINNED;
    const n = Math.floor(spare / SVM_SWAP_UNHELD_DLMM) + 1;
    const m = Math.floor(spare / SVM_SWAP_UNHELD) + 1;
    for (const [body, runs] of [[repeats(phoenixSwap, m), 1]] as const) {
      const p = (await programStops(repeats(raydiumSwap, 1) + body))!;
      expect(p).toMatchObject({
        unbounded: { least: true, runs },
        stops: [],
        binding: [],
        budget: 0,
      });
      expect(svmStopLines(p)[0]).toContain(
        "the least each other swap costs need more compute units",
      );
    }
    // A DLMM loop over the cap is no unbounded plan: the first plan leaves the ceiling unreserved.
    const looped = (await programStops(repeats(raydiumSwap, 1) + loop(dlmmSwap, n)))!;
    expect(looped.unbounded).toBeUndefined();
    expect(looped.dlmmUnreserved).toBe(n);
    const control = (await programStops(repeats(raydiumSwap, 1) + loop(dlmmSwap, n - 1)))!;
    expect(control.unbounded).toBeUndefined();
    expect(control.fixed.units).toBeLessThanOrEqual(SVM_COOK_UNITS);

    const compiled = compile(repeats(orcaSwap, 1));
    const k = Math.floor((SVM_COOK_UNITS - SVM_COOK_FIXED) / SVM_SWAP_PINNED) + 1;
    const first = compiled.stoppable![0]!;
    const accounts = await accountsOf(compiled);
    const plan = (count: number) =>
      svmProgramStops(
        {
          ...compiled,
          stoppable: Array.from({ length: count }, (_, i) =>
            i === 0 ? first : `${first}#${i + 1}`,
          ),
        },
        chain,
        accounts,
        { orcaLimit },
        load,
      );
    expect(await plan(k)).toMatchObject({
      unbounded: { label: "Orca.Whirlpool.pool(USDC, WSOL, 4)", runs: 1, least: true },
      stops: [],
      binding: [],
      budget: 0,
    });
    const bounded = (await plan(k - 1))!;
    expect(bounded.unbounded).toBeUndefined();
    expect(bounded.pinned).toHaveLength(k - 1);
    expect(bounded.fixed.units).toBe(SVM_COOK_FIXED + (k - 1) * SVM_SWAP_PINNED);
  });

  it("reserves unheld work before making a share for Orca", async () => {
    const p = (await programStops(repeats(orcaSwap, 1) + repeats(phoenixSwap, 1)))!;
    checkProgramRank(p, [orcaPool], SVM_SWAP_UNHELD);
    expect(p.fixed.units).toBe(SVM_COOK_FIXED + SVM_SWAP_FIXED + SVM_SWAP_UNHELD);
    expect(p.budget).toBe(SVM_COOK_UNITS - p.fixed.units);
    const [stop] = p.stops;
    expect(stop).toMatchObject(svmComputeStops([{ ...orcaPool, name: stop!.name }], p.budget)[0]!);
  });

  it("uses the public site's name and count for the estimate and a pinned stop", () => {
    const { name: _name, runs: _runs, ...orca } = orcaPool;
    const input = [{ name: "s", runs: 3, pool: orca }];
    const cost = svmSwapCost(orca.program);
    const estimatedUnits =
      3 * cost.base + cost.tick * (svmPoolWalk(orcaPool).crossed.length + SVM_HEADROOM_TICKS);
    const full = svmAllocateStops(input);
    expect(full.units).toBe(SVM_COOK_FIXED + 3 * SVM_SWAP_FIXED);
    expect(full.stops[0]).toMatchObject({ name: "s", estimatedUnits });
    const pinned = svmAllocateStops(input, { fixed: SVM_COOK_UNITS - 1 });
    expect(pinned.pinned).toEqual(["s"]);
    expect(pinned.stops[0]).toMatchObject({ name: "s", estimatedUnits, stop: svmSkipStop(false) });
  });

  it("keeps the active walk when the measured budget could revive a frozen pin", () => {
    const wide = { ...orcaPool, priceLimit: (allIn(orca, false) * 13000n) / 10000n };
    // A high-ranked four-run swap is too expensive in the estimate, but a measured cook could
    // afford its whole walk if that walk were still in the plan. It must not steal the wide site's
    // units: the measured fixed already includes its skip, not its trade.
    const bytes = Uint8Array.from(orcaPool.pool);
    const at = LAYOUT[orca.venue]!.liquidity;
    const boosted = le(bytes, at, 16) * 1000n;
    const view = new DataView(bytes.buffer);
    view.setBigUint64(at, boosted & ((1n << 64n) - 1n), true);
    view.setBigUint64(at + 8, boosted >> 64n, true);
    const all = sites([{ ...orcaPool, pool: bytes, runs: 4 }, wide]);
    const sitesWithOther = [...all, { name: "other", runs: 5 }];
    const first = svmAllocateStops(sitesWithOther);
    expect(first.pinned).toEqual(["site0"]);
    const fixed = first.units - SVM_SWAP_SKIPPED;
    const next = svmAllocateStops(sitesWithOther, { fixed, pinned: new Set(first.pinned) });
    expect(next.pinned).toEqual(first.pinned);
    expect(next.stops[0]).toMatchObject({ skipped: true, stop: svmSkipStop(false) });
    expect(next.stops[1]!.share).toBeGreaterThanOrEqual(first.stops[1]!.share);
    const onlyActive = comparison(all.slice(1), SVM_COOK_UNITS - fixed)[0]!;
    expect(next.stops[1]).toEqual({ ...onlyActive, rank: 1 });
  });
});
