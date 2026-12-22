/**
 * The simulations of a Meteora DLMM cook's repair (`cli/solana.ts#repairSimulated`): one account
 * snapshot, read in a local copy with nothing installed; where the simulator is missing, the same
 * repair with the cluster's simulations and no snapshot, which a cook that fits one transaction is
 * simulated by. An error that is not the simulator's is not retried.
 */
import type { CommandOutput } from "../src/cli/commands.js";
import { repairSimulated, settlesTightenedRevert } from "../src/cli/solana.js";
import { forkSnapshot, SimulatorUnavailableError } from "../src/cli/svm-fork.js";

interface Options {
  readonly snapshot?: unknown;
  readonly simulatorInstall?: boolean;
}

interface Call {
  readonly plan: string;
  readonly snapshot: unknown;
  readonly simulatorInstall: boolean | undefined;
}

const output = (ok: boolean): CommandOutput => ({
  text: "",
  json: ok ? { ok: true } : { ok: false },
});

/** The repair's shape: a tightened plan first, and the reserved one when the tightened one fails. */
const tryThenReserved = async (
  run: (plan: string) => Promise<CommandOutput>,
): Promise<CommandOutput> => {
  const tightened = await run("tightened");
  return tightened.json.ok === false ? run("reserved") : tightened;
};

describe("the simulations of a DLMM cook's repair", () => {
  it("with LiteSVM missing, reaches the reserved plan through the cluster and installs nothing", async () => {
    const calls: Call[] = [];
    const simulate = async (plan: string, options: Options): Promise<CommandOutput> => {
      calls.push({ plan, snapshot: options.snapshot, simulatorInstall: options.simulatorInstall });
      if (options.snapshot !== undefined) {
        throw new SimulatorUnavailableError(
          "LiteSVM is not installed for this sauce (sauce runtime install)",
        );
      }
      return output(plan === "reserved");
    };

    const repaired = await repairSimulated(simulate, undefined, tryThenReserved);

    expect(repaired.json.ok).toBe(true);
    // The snapshot attempt fails at the local copy; the cluster then simulates each plan the repair tries.
    expect(calls.map((call) => call.plan)).toEqual(["tightened", "tightened", "reserved"]);
    expect(calls.slice(1).every((call) => call.snapshot === undefined)).toBe(true);
    expect(calls.every((call) => call.simulatorInstall === false)).toBe(true);
  });

  it("with LiteSVM there, reads every plan it tries on one snapshot, and installs nothing", async () => {
    const calls: Call[] = [];
    const simulate = async (plan: string, options: Options): Promise<CommandOutput> => {
      calls.push({ plan, snapshot: options.snapshot, simulatorInstall: options.simulatorInstall });
      return output(plan === "reserved");
    };

    const repaired = await repairSimulated(simulate, undefined, tryThenReserved);

    expect(repaired.json.ok).toBe(true);
    expect(calls.map((call) => call.plan)).toEqual(["tightened", "reserved"]);
    expect(calls[0]!.snapshot).toBeDefined();
    expect(calls[1]!.snapshot).toBe(calls[0]!.snapshot);
    expect(calls.every((call) => call.simulatorInstall === false)).toBe(true);
  });

  it("reads the snapshot the caller gives, where it gives one", async () => {
    const snapshot = forkSnapshot();
    const calls: Call[] = [];
    const simulate = async (plan: string, options: Options): Promise<CommandOutput> => {
      calls.push({ plan, snapshot: options.snapshot, simulatorInstall: options.simulatorInstall });
      return output(true);
    };

    await repairSimulated(simulate, snapshot, (run) => run("reserved"));

    expect(calls).toHaveLength(1);
    expect(calls[0]!.snapshot).toBe(snapshot);
  });

  it("does not retry an error that is not the simulator's", async () => {
    const calls: Call[] = [];
    const simulate = async (plan: string, options: Options): Promise<CommandOutput> => {
      calls.push({ plan, snapshot: options.snapshot, simulatorInstall: options.simulatorInstall });
      throw new Error("the cluster refused the read");
    };

    await expect(repairSimulated(simulate, undefined, (run) => run("reserved"))).rejects.toThrow(
      "the cluster refused the read",
    );
    expect(calls).toHaveLength(1);
  });
});

describe("the settle decision for a tightened plan that reverts", () => {
  // What the cluster reports for a one-transaction cook whose recipient has no USDC account yet:
  // the simulation reverts on the token program's error and names the account `run` creates.
  const missingRecipient: CommandOutput = {
    text: "",
    json: {
      ok: false,
      path: "simulateTransaction",
      reason: "program TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA failed: 3",
      missingAccounts: [
        "the account toUSDC: 11111111111111111111111111111111 does not exist on solana",
      ],
      logs: [],
    },
  };

  it("does not settle a revert while a cook account is still to be created", () => {
    expect(settlesTightenedRevert(missingRecipient)).toBe(false);
  });

  it("settles a revert with every account in place", () => {
    const reverted: CommandOutput = {
      text: "",
      json: { ok: false, path: "simulateTransaction", reason: "program failed: 1", logs: [] },
    };
    expect(settlesTightenedRevert(reverted)).toBe(true);
  });

  it("does not settle a cook that succeeds", () => {
    expect(settlesTightenedRevert(output(true))).toBe(false);
  });
});
