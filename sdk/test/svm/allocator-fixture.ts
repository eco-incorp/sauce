import type { Address } from "@solana/kit";

import {
  SVM_COOK_FIXED,
  SVM_COOK_UNITS,
  SVM_HEADROOM_TICKS,
  SVM_SWAP_FIXED,
  SVM_SWAP_SKIPPED,
  svmPoolWalk,
  svmStopLimit,
  type SvmStopPool,
  svmSwapCost,
} from "../../src/svm/compute-stops.js";
import { BYTES, LAYOUT, pool } from "./venue-fixture.js";

export type AllocatorLeg = "H" | "L" | "Z";

const VENUES = {
  H: { name: "raydium-clmm-sol-usdc", namespace: "Raydium.CLMM", layout: "raydium", tick: 269 },
  L: {
    name: "orca-whirlpool-sol-usdc",
    namespace: "Orca.Whirlpool",
    layout: "whirlpool",
    tick: 81,
  },
  Z: { name: "cropper-sol-usdc", namespace: "Cropper.Whirlpool", layout: "whirlpool", tick: 81 },
} as const;

export interface AllocatorCase {
  readonly legs: readonly AllocatorLeg[];
  readonly keys: Readonly<Record<AllocatorLeg, Address>>;
  readonly limits: Readonly<Record<AllocatorLeg, bigint>>;
  readonly pools: readonly SvmStopPool[];
  readonly missingRuns: number;
  readonly baselineBudget: number;
}

/** Unedited mainnet fixture, with limits just past (or just short of) an initialized tick. */
export function allocatorCase(legs: readonly AllocatorLeg[], hCrossings = 20): AllocatorCase {
  const keys = {} as Record<AllocatorLeg, Address>;
  const limits = {} as Record<AllocatorLeg, bigint>;
  const byLeg = {} as Record<AllocatorLeg, SvmStopPool>;
  for (const leg of ["H", "L", "Z"] as const) {
    const v = VENUES[leg];
    const p = pool(v.name);
    const reading: SvmStopPool = {
      name: leg,
      program: p.program,
      layout: v.layout,
      pool: BYTES.get(p.pool)!,
      fee: LAYOUT[p.venue]!.fee(p),
      arrays: p.payB.map((key) => BYTES.get(key)),
      paysA: false,
    };
    const n = leg === "H" ? hCrossings : 0;
    const before = svmPoolWalk(reading).crossed;
    const priceLimit =
      leg === "L"
        ? 117_759_949_177_876_472n
        : svmStopLimit(n === 0 ? before[0]! : before[n - 1]! + 2, reading.fee, false)!;
    keys[leg] = p.pool;
    limits[leg] = priceLimit;
    byLeg[leg] = { ...reading, priceLimit };
  }
  const cost = svmSwapCost(byLeg.H.program);
  const hLeast = cost.base + SVM_HEADROOM_TICKS * cost.tick;
  const available = SVM_COOK_UNITS - SVM_COOK_FIXED - legs.length * SVM_SWAP_FIXED;
  const missingRuns = Math.floor((available - hLeast) / SVM_SWAP_SKIPPED) + 1;
  return {
    legs,
    keys,
    limits,
    pools: legs.map((leg, index) => ({ ...byLeg[leg], name: `${leg}${index}` })),
    missingRuns,
    baselineBudget: available - missingRuns * SVM_SWAP_SKIPPED,
  };
}

/** Offer each leg the remaining input. The runner can also return each leg's debit, buy and ending tick. */
export function allocatorSource(
  test: AllocatorCase,
  report = false,
  minLeg?: AllocatorLeg,
): string {
  const slots = Array.from(new Set(test.legs));
  const params = slots.flatMap((leg) => [`pool${leg}: Address`, `limit${leg}: Uint256`]);
  const rows = test.legs.map((leg) => {
    const { namespace, tick } = VENUES[leg];
    return `if (true) {
      const before = pot.USDC;
      const got = ${namespace}.swap(pool${leg}, USDC, WSOL, before - 7, limit${leg}, 0);
      ${leg === minLeg ? 'require(got >= minimum, "leg below minimum");' : ""}
      bought += got;
      ${
        report
          ? `const paid = before - pot.USDC;
        const end = svm.sload(Account(pool${leg}), ${tick}, 4).toLe();
        result = result.concat(paid.toBytesLe(8)).concat(got.toBytesLe(8)).concat(end.toBytesLe(4));`
          : ""
      }
    }`;
  });
  return `function main(${[...params, "minimum: Uint256"].join(", ")}): ${report ? "bytes" : "Uint256"} {
    let bought = 0;
    ${report ? "let result = hex``;" : ""}
    ${rows.join("\n")}
    for (let i = 0; i < ${test.missingRuns}; i++) {
      bought += Orca.Whirlpool.swap(Orca.Whirlpool.pool(USDC, WSOL, 1), USDC, WSOL, pot.USDC - 7, 1, 0);
    }
    ${minLeg === undefined ? 'require(bought >= minimum, "bought below minTokens");' : ""}
    return ${report ? "result" : "bought"};
  }`;
}

export function allocatorArgs(test: AllocatorCase, minimum = 0n): string[] {
  return [
    ...Array.from(new Set(test.legs)).flatMap((leg) => [test.keys[leg], String(test.limits[leg])]),
    String(minimum),
  ];
}
