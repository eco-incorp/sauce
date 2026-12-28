/**
 * The `sauce` command's side of a Solana swap at a price's stop (`svm/compute-stops.ts`): the values
 * the venue namespaces added to `main` (`program.derivedValues`, `stop:<pool>:<token>:<limit>`),
 * worked out from the pools the cook's slots name as the cook is built, and how a command shows
 * them. `sauce tx` takes them from the cost table; `sauce simulate` and `sauce run` check them in a
 * simulation, and tighten them where the cook still runs out of compute units.
 */
import {
  SVM_COOK_UNITS,
  SVM_SWAP_COSTS,
  type SvmProgramStops as SvmStops,
} from "../svm/compute-stops.js";

/**
 * The units a simulated cook spent besides its venues' programs, from its total and its log: what
 * the stops are worked out against once a simulation has measured it.
 */
export function svmCookFixedUnits(total: bigint | number, logs: readonly string[]): number {
  let venues = 0;
  for (const line of logs) {
    const match = /^Program (\S+) consumed (\d+) of \d+ compute units$/.exec(line);
    if (match !== null && Object.hasOwn(SVM_SWAP_COSTS, match[1]!)) venues += Number(match[2]);
  }

  return Math.max(0, Number(total) - venues);
}

/**
 * Whether a simulated cook ran out of compute units: in a program's own instructions ("exceeded CUs
 * meter"), or in a call it made into the runtime, which the runtime reports as "Computational budget
 * exceeded". Which one a cook logs depends on where its last unit goes.
 */
export const svmRanOutOfUnits = (logs: readonly string[]): boolean =>
  logs.some((line) =>
    /exceeded CUs meter|Computational budget exceeded|exceeded maximum compute|ComputationalBudgetExceeded/.test(
      line,
    ),
  );

const grouped = (units: number): string => units.toLocaleString("en-US");

/** Why no swap is held where one runs a number of times known only as the cook runs. */
const unboundedLine = ({ label, runs, least }: NonNullable<SvmStops["unbounded"]>): string => {
  if (least === true) {
    return (
      "No pool is held to a stop: the cook's own work, its swaps no stop can hold and the " +
      "least each other swap costs need more compute units than one cook has " +
      `(the swap in ${label} the most${runs === 1 ? "" : `, run ${runs} times`}), so none are left ` +
      "to share out. Every swap is the plain one"
    );
  }
  return runs === null
    ? `No pool is held to a stop: the swap in ${label} runs in a loop whose count the program does ` +
        "not write out, so how many units it leaves the other swaps is known only as the cook runs. " +
        "Every swap is the plain one; a loop written `for (let i = 0; i < 3; i++)` has its stops worked out"
    : `No pool is held to a stop: the swap in ${label} runs in a loop written to run it more times ` +
        "than one cook's compute units pay for, so the program leaves the loop sooner, at a point " +
        "known only as the cook runs. Every swap is the plain one";
};

/** Why every Crema pool is skipped: its program takes withdrawals only. */
export const CREMA_SKIPPED = "Crema has switched off swaps";

/** A line for each pool a stop holds or skips: what a person reads. */
export function svmStopLines(stops: SvmStops): string[] {
  if (stops.unbounded !== undefined) return [unboundedLine(stops.unbounded)];
  return stops.stops.flatMap((stop) => {
    if (stop.venue === "Crema") return [`${stop.label} is skipped: ${CREMA_SKIPPED}`];
    if (stop.idle === true) {
      return [
        `${stop.label} is held to a skip: its price is past its limit, or it has nothing to trade ` +
          "at its price, as the cook is built, so a price that comes back before the cook lands " +
          "does not trade it without units",
      ];
    }
    if (stop.skipped === true) {
      return [
        `${stop.label} is skipped: the pools ahead of it leave too few compute units for its swap ` +
          `(about ${grouped(stop.estimatedUnits)} to its limit, ${stop.ticksToLimit} initialized ` +
          "ticks)",
      ];
    }
    if (stop.stopTick === undefined) return [];
    return [
      `${stop.label} stops at ${stop.stopPrice} ${stop.pay} per ${stop.buy}, short of its limit: ` +
        `reaching it would cross ${stop.ticksToLimit} initialized ticks, about ` +
        `${grouped(stop.estimatedUnits)} compute units, past its share of ${grouped(stop.share)}`,
    ];
  });
}

/**
 * How a cook's allocation was checked. `settled`: a simulation ran and no plan passed it, so the
 * cook is emitted as it was built, with the reason; otherwise the check itself did not run.
 */
export type ComputeAllocation =
  | { readonly kind: "ranked" | "reserved" }
  | { readonly kind: "unchecked"; readonly reason: string; readonly settled?: true };

/**
 * Whether a reserved plan's floor fits one cook. A plan whose stops are the reserved plan's own
 * (none differs) is sent ranked where it does: the floor includes the DLMM ceilings the first plan
 * leaves out, so a plan within the cap by it fits. Over it, nothing simulates the plan, so it is
 * unchecked.
 */
export function reservedFits(reserved: SvmStops): boolean {
  return reserved.floor <= SVM_COOK_UNITS;
}

export function allocationLine(allocation: ComputeAllocation): string | undefined {
  if (allocation.kind === "ranked") return undefined;
  if (allocation.kind === "unchecked") {
    return allocation.settled === true
      ? `compute stops: no plan passed in simulation: ${allocation.reason}`
      : `compute stops: the check against the per-swap reservation did not run: ${allocation.reason}`;
  }
  return "compute stops: the ranked allocation did not pass in simulation (the program's own check failed, or the cook ran out of compute units); used the per-swap reservation instead";
}

/** The stops as `--json` and the MCP server give them. */
export function svmStopsJson(
  stops: SvmStops,
  allocation: ComputeAllocation,
): Record<string, unknown> {
  const allocationJson = {
    computeAllocation: allocation.kind,
    ...(allocation.kind === "unchecked" ? { computeAllocationReason: allocation.reason } : {}),
  };
  if (stops.unbounded !== undefined) {
    return { ...allocationJson, computeStops: [], noComputeStops: unboundedLine(stops.unbounded) };
  }
  return {
    ...allocationJson,
    computeStops: stops.stops.map((stop) => ({
      pool: stop.pool,
      label: stop.label,
      venue: stop.venue,
      stop: stop.stop.toString(),
      held: stop.stopTick !== undefined,
      skipped: stop.skipped === true,
      ...(stop.idle === true ? { idle: true } : {}),
      ...(stop.venue === "Crema" ? { why: CREMA_SKIPPED } : {}),
      ...(stop.stopTick === undefined ? {} : { stopTick: stop.stopTick }),
      ...(stop.stopPrice === undefined ? {} : { stopPrice: stop.stopPrice }),
      ...(stop.deepTick === undefined ? {} : { deepTick: stop.deepTick }),
      ticksToLimit: stop.ticksToLimit,
      estimatedUnits: stop.estimatedUnits,
      share: stop.share,
      rank: stop.rank,
    })),
    computeBudget: {
      venues: stops.budget,
      cook: stops.fixed.units,
      measured: stops.fixed.measured,
    },
  };
}
