/**
 * Solana's venue namespaces, EXECUTED: `Orca.Whirlpool.swap(pool, USDC, WSOL, …)`,
 * `Raydium.CLMM.swap(…)`, `Phoenix.Market.swap(…)`, every other price-limit venue's and Meteora DLMM's
 * exact input, `Meteora.DLMM.swap(…)`, compiled for Solana and run through the `sauce` command with
 * no `--account`, the pool found by its key (`Orca.Whirlpool.pool(USDC, WSOL, 4)`) or given as main's
 * argument — the pool's nine accounts read from the pool on the cluster as the cook is built
 * (`svm/pool-slot.ts`), a key with no pool an empty slot, the trader's derived from the owner and the
 * Pot — against the released Kitchen and engine and the venues' own mainnet programs and pools
 * (`svm/venue-fixture.ts`; Meteora DLMM's program and SOL/USDC pool from the exact-input suite's
 * fixtures) in LiteSVM, behind a JSON-RPC shim (`svm/rpc-shim.ts`).
 *
 * GATED on the engine artifacts like every engine-executing suite, and a hard failure without them
 * in CI.
 */
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  address,
  createKeyPairSignerFromBytes,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  lamports,
} from "@solana/kit";
import type { Address, KeyPairSigner } from "@solana/kit";
import { findAssociatedTokenPda } from "@solana-program/token";
import { Rent } from "litesvm";

import {
  SVM_COOK_UNITS,
  svmPoolWalk,
  svmSkipStop,
  svmTickAtSqrtPrice,
} from "../src/svm/compute-stops.js";
import { v12SvmEngineProgramId, v12SvmKitchenProgramId } from "../src/deployments/index.js";
import { raydiumSqrtPriceAtTick } from "../src/svm/venues/raydium-clmm/tick-math.js";
import {
  buildSetExecutionFeeInstruction,
  deriveProgramDataPda,
  derivePotPda,
} from "../src/svm/index.js";
import { allocatorArgs, allocatorCase, allocatorSource } from "./svm/allocator-fixture.js";
import { venueProgram } from "./std/router/exact-in-harness.js";
import { loadFixtures } from "./svm/fixtures.js";
import {
  describeSvm,
  ENGINE_SO,
  loadFixtureAccounts,
  randomAddress,
  sendInstructions,
  setTokenAccount,
  startEngine,
  tokenAmount,
} from "./svm/engine-harness.js";
import type { EngineHarness } from "./svm/engine-harness.js";
import type { SolanaShim } from "./svm/rpc-shim.js";
import {
  allIn,
  BYTES,
  key,
  loadVenues,
  manifest,
  ownLimit,
  pool,
  restoreVenues,
  TOKEN,
  USDC,
  USDT,
  WSOL,
} from "./svm/venue-fixture.js";

const { jest } = import.meta as ImportMeta & {
  jest: { unstable_mockModule(path: string, factory: () => unknown): void };
};
const realOptional = await import("../src/cli/optional.js");
let simulatorMissing = false;
jest.unstable_mockModule("../src/cli/optional.js", () => ({
  ...realOptional,
  sourceOf: (extra: Parameters<typeof realOptional.sourceOf>[0]) =>
    simulatorMissing && extra === realOptional.LITESVM_EXTRA
      ? "missing"
      : realOptional.sourceOf(extra),
}));
const realRelease = await import("../src/cli/solana-release.js");
let resolvePrograms = 0;
let unknownEngine: Address | undefined;
jest.unstable_mockModule("../src/cli/solana-release.js", () => ({
  ...realRelease,
  releasedProgramCode: (
    read: Parameters<typeof realRelease.releasedProgramCode>[0],
    id: string,
    ...args: [Parameters<typeof realRelease.releasedProgramCode>[2], string]
  ) => {
    resolvePrograms++;
    return realRelease.releasedProgramCode(read, unknownEngine ?? id, ...args);
  },
}));
// Load each real module after mocking its own dependency, before replacing its exports for the
// command under test. Static imports would run before Jest can register those replacements.
const realFork = await import("../src/cli/svm-fork.js");
let copyReads:
  | Array<{
      readonly snapshot: Parameters<typeof realFork.openFork>[4];
      readonly programs: Parameters<typeof realFork.openFork>[3];
      readonly balance: bigint | null;
    }>
  | undefined;
// Runs once after a fork opens: a test makes the simulator unavailable from its first simulation on.
let afterFork: (() => void) | undefined;
// The next simulations, in order: "units" reports a cook that ran out of compute units, "failed" one
// that reverted for another reason. A cook here uses about 300,000 of the 1,400,000 its transaction
// asks for, so none runs out on its own: each is injected as the program's own log, and every
// simulation after the injected ones runs in LiteSVM for real, the reserved plan and the send
// included.
let injected: Array<"units" | "failed"> = [];
jest.unstable_mockModule("../src/cli/svm-fork.js", () => ({
  ...realFork,
  openFork: async (...args: Parameters<typeof realFork.openFork>) => {
    const fork = await realFork.openFork(...args);
    copyReads?.push({
      programs: args[3],
      snapshot: args[4],
      balance: fork.account(args[2][1]!)?.lamports ?? null,
    });
    const hook = afterFork;
    afterFork = undefined;
    hook?.();
    const wrapped: typeof fork = {
      ...fork,
      simulate: (transaction, watched) => {
        const next = injected.shift();
        if (next === undefined) return fork.simulate(transaction, watched);
        if (next === "failed") {
          return {
            ok: false,
            err: { InstructionError: [0, { Custom: 1 }] },
            logs: [
              `Program ${ENGINE} invoke [1]`,
              `Program ${ENGINE} failed: custom program error: 0x1`,
            ],
            units: 300_000n,
            returnData: new Uint8Array(),
            after: watched.map((key) => fork.account(key)),
          };
        }
        return {
          ok: false,
          err: { InstructionError: [0, "ProgramFailedToComplete"] },
          logs: [
            `Program ${ENGINE} invoke [1]`,
            `Program ${ENGINE} consumed 1400000 of 1400000 compute units`,
            `Program ${ENGINE} failed: exceeded CUs meter at BPF instruction`,
          ],
          units: 1_400_000n,
          returnData: new Uint8Array(),
          after: watched.map((key) => fork.account(key)),
        };
      },
    };
    return wrapped;
  },
}));
const { nodeIo, runCli } = await import("../src/cli/run.js");
const { solanaShim } = await import("./svm/rpc-shim.js");

const SOLANA_URL = "http://127.0.0.1:65532/";
const KITCHEN = address(v12SvmKitchenProgramId());
const ENGINE = address(v12SvmEngineProgramId());
/** USDC is the higher-key token of the pair: paying it, the pools' price rises. */
const PAYS_LOWER = key(USDC) < key(WSOL);
/** Meteora DLMM's program and its SOL/USDC pool, whose fixture holds the bins its swap walks. */
const DLMM = address("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo");
const DLMM_POOL = address("5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6");
const DLMM_FIXTURES = fileURLToPath(new URL("./svm/fixtures/meteora-dlmm/", import.meta.url));

interface Run {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function sauce(...argv: string[]): Promise<Run> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    ...nodeIo(),
    confirm: async () => undefined,
    stdout: (text) => void (stdout += text),
    stderr: (text) => void (stderr += text),
  });

  return { code, stdout, stderr };
}

const json = (run: Run): Record<string, unknown> => {
  if (run.code !== 0) throw new Error(`exit ${run.code}\n${run.stderr}${run.stdout}`);

  return JSON.parse(run.stdout) as Record<string, unknown>;
};

/** A keypair file as solana-keygen writes it, and the signer it holds. */
async function keypairFile(dir: string): Promise<{ path: string; signer: KeyPairSigner }> {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32);
  const pub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const bytes = new Uint8Array([...seed, ...pub]);
  const path = join(dir, "owner.json");
  writeFileSync(path, JSON.stringify([...bytes]));

  return { path, signer: await createKeyPairSignerFromBytes(bytes) };
}

describeSvm("Solana's venue namespaces through the sauce command, every account derived", () => {
  let harness: EngineHarness;
  let shim: SolanaShim;
  let work: string;
  let owner: { path: string; signer: KeyPairSigner };
  let pot: Address;
  let potUsdc: Address;
  let potWsol: Address;

  const program = (name: string, source: string): string => {
    const path = join(work, `${name}.sauce.ts`);
    writeFileSync(path, source);

    return path;
  };
  const run = (file: string, ...rest: string[]) =>
    sauce(
      ...["run", file, "--chain", "solana", "--rpc-url", SOLANA_URL, "--keypair", owner.path],
      ...["--json", "--yes", ...rest],
    );
  const simulate = (file: string, ...rest: string[]) =>
    sauce(
      ...["simulate", file, "--chain", "solana", "--rpc-url", SOLANA_URL],
      ...["--owner", owner.signer.address, "--json", ...rest],
    );
  /** A swap's limit a little past the pool's own price with its fee: the swap runs. */
  const priceAbove = (name: string): bigint => (allIn(pool(name), PAYS_LOWER) * 10003n) / 10000n;

  beforeAll(async () => {
    harness = await startEngine(BigInt(manifest.unixTimestamp) + 60n, ENGINE_SO as string, ENGINE);
    // Mainnet's rent and its Kitchen fee, as the distributed swap's suite runs them.
    harness.svm.setRent(new Rent(5080n, 1.0, 50));
    const feeConfig = harness.svm.getAccount(harness.feeConfig);
    if (!feeConfig.exists) throw new Error("the harness made no Kitchen fee config");
    harness.svm.setAccount({
      address: harness.feeConfig,
      data: feeConfig.data,
      executable: false,
      lamports: lamports(harness.svm.minimumBalanceForRentExemption(BigInt(feeConfig.data.length))),
      programAddress: feeConfig.programAddress,
      space: BigInt(feeConfig.data.length),
    });
    const { address: programData } = await deriveProgramDataPda(KITCHEN);
    const priced = await sendInstructions(harness, [
      buildSetExecutionFeeInstruction({
        kitchen: KITCHEN,
        authority: harness.payer.address,
        programData,
        feeConfig: harness.feeConfig,
        fee: 85_672n,
      }),
    ]);
    if (!priced.ok) throw new Error(`set_execution_fee: ${priced.err}`);
    loadVenues(harness.svm);
    restoreVenues(harness.svm);
    // Meteora DLMM's program and pool. Its reserve of wrapped SOL holds its amount in lamports too.
    harness.svm.addProgram(DLMM, venueProgram("meteora-dlmm.so.gz"));
    const dlmm = loadFixtures(DLMM_FIXTURES).filter(
      (one) => !BYTES.has(one.address as Address) || one.address === DLMM_POOL,
    );
    loadFixtureAccounts(harness, dlmm);
    for (const one of dlmm) {
      const account = harness.svm.getAccount(one.address as Address);
      if (
        !account.exists ||
        account.programAddress !== TOKEN ||
        account.data.length !== 165 ||
        getAddressDecoder().decode(account.data.subarray(0, 32)) !== WSOL
      )
        continue;
      const held = new DataView(account.data.buffer, account.data.byteOffset).getBigUint64(
        64,
        true,
      );
      harness.svm.setAccount({
        ...account,
        lamports: lamports(harness.svm.minimumBalanceForRentExemption(165n) + held),
      });
    }
    work = mkdtempSync(join(tmpdir(), "sauce-solana-venues-"));
    owner = await keypairFile(work);
    harness.svm.airdrop(owner.signer.address, lamports(10_000_000_000n));
    pot = (await derivePotPda(KITCHEN, owner.signer.address, new Uint8Array(32))).address;
    const ata = async (mint: Address) =>
      (await findAssociatedTokenPda({ owner: pot, mint, tokenProgram: TOKEN }))[0];
    potUsdc = setTokenAccount(harness, await ata(USDC), USDC, pot, 10_000n * 10n ** 6n);
    potWsol = await ata(WSOL);
    shim = solanaShim(harness.svm, SOLANA_URL, () => [...BYTES.keys()]);
    shim.install();
  }, 120_000);

  afterAll(() => {
    shim?.restore();
    if (work !== undefined) rmSync(work, { recursive: true, force: true });
  });

  // A test may move the bank's clock past a pool's dump: each one starts from the suite's own.
  afterEach(() => {
    injected = [];
    const clock = harness.svm.getClock();
    clock.unixTimestamp = BigInt(manifest.unixTimestamp) + 60n;
    harness.svm.setClock(clock);
  });

  it.each([
    ["the sauce-swaps skill's", "../../skills/sauce-swaps/examples/solana-swap.sauce.ts"],
    ["the manual's", "../../docs/examples/solana-swap.sauce.ts"],
  ])(
    "runs %s Solana swap as its header says: the amounts as --args, the pool found by its key",
    async (whose, path) => {
      restoreVenues(harness.svm);
      const file = fileURLToPath(new URL(path, import.meta.url));
      const header = readFileSync(file, "utf8")
        .split("\n")
        .filter((one) => one.startsWith("//"))
        .map((one) => one.replace(/^\/\/\s*/, ""));
      const first = header.findIndex((one) =>
        one.startsWith("sauce run solana-swap.sauce.ts --chain solana"),
      );
      const line = header
        .slice(first, first + 2)
        .map((one) => one.replace(/\\$/, ""))
        .join(" ");
      const to = randomAddress();
      const [toWsol] = await findAssociatedTokenPda({ owner: to, mint: WSOL, tokenProgram: TOKEN });
      const filled: Record<string, string> = { "<keypair>": owner.path, "<recipient>": to };
      const argv = line
        .split(/\s+/)
        .filter((word) => word !== "")
        .slice(1)
        .map((word) => filled[word] ?? word);
      expect(argv.slice(0, 2)).toEqual(["run", "solana-swap.sauce.ts"]);
      expect(argv).not.toContain("--account");
      argv[1] = file;
      const before = tokenAmount(harness, potUsdc);
      // The Pot's WSOL account, where the swap lands what it buys, does not exist before the first
      // run: the run makes it.
      if (whose === "the sauce-swaps skill's") {
        expect(harness.svm.getAccount(potWsol).exists).toBe(false);
      }
      const out = json(await sauce(...argv, "--rpc-url", SOLANA_URL, "--json", "--yes"));
      expect(out).toMatchObject({ cook: { status: "success" } });
      // 100 USDC at a whirlpool near 118 USDC a SOL: the 0.4 SOL floor is met, and all of it forwarded.
      expect(tokenAmount(harness, toWsol)).toBeGreaterThanOrEqual(400_000_000n);
      expect(tokenAmount(harness, potUsdc)).toBe(before - 100_000_000n);
    },
    300_000,
  );

  it("`sauce compile --json` lists the pool's slot and the trader's accounts with their derivations", async () => {
    const file = program(
      "orca-compile",
      "function main(pool: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  return Orca.Whirlpool.swap(pool, USDC, WSOL, amountIn, priceLimit, 1);\n}\n",
    );
    const out = json(await sauce("compile", file, "--chain", "solana", "--json"));
    const derive = (out.manifest as { accounts: { name: string; derive?: string }[] }).accounts.map(
      (slot) => `${slot.name}=${slot.derive}`,
    );
    expect(derive).toEqual([
      "poolProgram=slot:@pool:USDC.program",
      "poolAccount=slot:@pool:USDC.pool",
      "poolConfig=slot:@pool:USDC.config",
      "poolVaultA=slot:@pool:USDC.vaultA",
      "poolVaultB=slot:@pool:USDC.vaultB",
      "poolExtra=slot:@pool:USDC.extra",
      "poolTicks0=slot:@pool:USDC.ticks0",
      "poolTicks1=slot:@pool:USDC.ticks1",
      "poolTicks2=slot:@pool:USDC.ticks2",
      "pot=authority",
      "potUSDC=authority:USDC",
      "mintUSDC=mint:USDC",
      "mintWSOL=mint:WSOL",
      `tokenProgram=${TOKEN}`,
      "token2022Program=TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
      "memoProgram=MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
      "potWSOL=authority:WSOL",
    ]);
  });

  it("swaps at an Orca whirlpool given only its address, returning what arrived in the Pot", async () => {
    restoreVenues(harness.svm);
    const file = program(
      "orca",
      "function main(pool: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  return Orca.Whirlpool.swap(pool, USDC, WSOL, amountIn, priceLimit, 1);\n}\n",
    );
    const orca = pool("orca-whirlpool-sol-usdc");
    const amount = 100n * 10n ** 6n;
    const args = ["--args", orca.pool, String(amount), String(priceAbove(orca.name))];
    const before = tokenAmount(harness, potUsdc);
    const held = harness.svm.getAccount(potWsol).exists ? tokenAmount(harness, potWsol) : 0n;

    // Simulated first, then run: what main returns is what arrived in the Pot.
    const rehearsed = json(await simulate(file, ...args));
    expect(rehearsed).toMatchObject({ ok: true });
    const out = json(await run(file, ...args));
    expect(out).toMatchObject({ cook: { status: "success" } });
    const bought = tokenAmount(harness, potWsol) - held;
    expect(bought).toBeGreaterThan(0n);
    expect(BigInt(rehearsed.returned as string)).toBe(bought);
    expect(tokenAmount(harness, potUsdc)).toBe(before - amount);
  }, 300_000);

  it("signs, with the owner's key, only what the run sends, a swap's stop checked in a rehearsal first", async () => {
    restoreVenues(harness.svm);
    const file = program(
      "orca-signed",
      "function main(pool: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  return Orca.Whirlpool.swap(pool, USDC, WSOL, amountIn, priceLimit, 1);\n}\n",
    );
    const orca = pool("orca-whirlpool-sol-usdc");
    const args = ["--args", orca.pool, String(10n ** 6n), String(priceAbove(orca.name))];
    // Every ed25519 signature made while the run runs, with the bytes it signs: those the owner's
    // key made are what it signed, whoever held it.
    const subtle = globalThis.crypto.subtle;
    const original = subtle.sign.bind(subtle);
    const made: Array<{ data: Uint8Array<ArrayBuffer>; signature: ArrayBuffer }> = [];
    subtle.sign = (async (algorithm, key, data) => {
      const signature = await original(algorithm, key, data);
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      made.push({ data: Uint8Array.from(bytes), signature });

      return signature;
    }) as typeof subtle.sign;
    const sentBefore = shim.sent.length;
    let out: Record<string, unknown>;
    try {
      out = json(await run(file, ...args));
    } finally {
      subtle.sign = original;
    }
    expect(out).toMatchObject({ cook: { status: "success" } });
    expect((out.computeStops as unknown[]).length).toBe(1);
    // A transaction's message, which the key signed: not the bytes a keypair's own check signs as
    // it is loaded, which are no message.
    const isMessage = (data: Uint8Array): boolean => {
      try {
        getCompiledTransactionMessageDecoder().decode(data);

        return true;
      } catch {
        return false;
      }
    };
    const owned = [];
    for (const { data, signature } of made) {
      if (
        isMessage(data) &&
        (await subtle.verify("Ed25519", owner.signer.keyPair.publicKey, signature, data))
      ) {
        owned.push(Buffer.from(data).toString("hex"));
      }
    }
    const sent = new Set(
      shim.sent.slice(sentBefore).map((tx) => Buffer.from(tx.messageBytes).toString("hex")),
    );

    expect({
      signed: owned.length,
      unsent: owned.filter((message) => !sent.has(message)).length,
    }).toEqual({ signed: sent.size, unsent: 0 });
  }, 300_000);

  it("Raydium.CLMM.swap then forwards what arrived; past its limit it skips, moving nothing", async () => {
    restoreVenues(harness.svm);
    const file = program(
      "raydium-forward",
      "function main(pool: Address, to: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  const got = Raydium.CLMM.swap(pool, USDC, WSOL, amountIn, priceLimit, 1);\n" +
        "  if (got > 0) WSOL.transfer(to, got);\n" +
        "  return got;\n}\n",
    );
    const raydium = pool("raydium-clmm-sol-usdc");
    const to = randomAddress();
    const [toWsol] = await findAssociatedTokenPda({ owner: to, mint: WSOL, tokenProgram: TOKEN });
    const amount = 50n * 10n ** 6n;
    const before = tokenAmount(harness, potUsdc);

    const out = json(
      await run(file, "--args", raydium.pool, to, String(amount), String(priceAbove(raydium.name))),
    );
    expect(out).toMatchObject({ cook: { status: "success" } });
    expect(tokenAmount(harness, toWsol)).toBeGreaterThan(0n);
    expect(tokenAmount(harness, potUsdc)).toBe(before - amount);

    // A limit below the pool's price: the try form returns 0, and nothing moves.
    const skipped = json(
      await simulate(
        file,
        "--args",
        raydium.pool,
        to,
        String(amount),
        String(priceAbove(raydium.name) / 2n),
      ),
    );
    expect(skipped).toMatchObject({ ok: true, returned: "0" });
  }, 300_000);

  it("takes from Phoenix's order book, its slot the same paying either token", async () => {
    restoreVenues(harness.svm);
    const file = program(
      "phoenix",
      "function main(market: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  return Phoenix.Market.swap(market, USDC, WSOL, amountIn, priceLimit, 1);\n}\n",
    );
    const phoenix = pool("phoenix-sol-usdc");
    // Any limit above the book's best offer: Phoenix's own arithmetic is the router's to hold.
    const out = json(
      await simulate(file, "--args", phoenix.pool, String(20n * 10n ** 6n), String(10n ** 30n)),
    );
    expect(out).toMatchObject({ ok: true });
    expect(BigInt(out.returned as string)).toBeGreaterThan(0n);
  }, 300_000);

  it.each([
    ["Pancakeswap.CLMM", "pancakeswap-clmm-sol-usdc", WSOL],
    ["Byreal.CLMM", "byreal-usdc", address("4SoQ8UkWfeDH47T56PA53CZCeW4KytYCiU65CwBWoJUt")],
    ["Stabble.CLMM", "stabble-clmm-usdc-usdt", USDT],
    ["Cropper.Whirlpool", "cropper-sol-usdc", WSOL],
    ["Defituna.Fusion", "defituna-sol-usdc", WSOL],
  ] as const)(
    "%s.swap at %s, given only the pool and the mint bought, lands what it bought in the Pot",
    async (namespace, name, buy) => {
      restoreVenues(harness.svm);
      const file = program(
        `venue-${namespace}`,
        "function main(pool: Address, buy: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
          `  return ${namespace}.swap(pool, USDC, buy, amountIn, priceLimit, 1);\n}\n`,
      );
      const p = pool(name);
      const amount = 5n * 10n ** 6n;
      const priceLimit = (allIn(p, key(USDC) < key(buy)) * 10003n) / 10000n;
      const args = ["--args", p.pool, buy, String(amount), String(priceLimit)];
      const mint = harness.svm.getAccount(buy);
      if (!mint.exists) throw new Error(`the fixture has no mint ${buy}`);
      const [potBuy] = await findAssociatedTokenPda({
        owner: pot,
        mint: buy,
        tokenProgram: mint.programAddress,
      });
      const held = harness.svm.getAccount(potBuy).exists ? tokenAmount(harness, potBuy) : 0n;
      const before = tokenAmount(harness, potUsdc);

      // The run creates the Pot's account for what it buys where there is none (--yes).
      expect(json(await run(file, ...args))).toMatchObject({ cook: { status: "success" } });
      const bought = tokenAmount(harness, potBuy) - held;
      expect(bought).toBeGreaterThan(0n);
      const paid = before - tokenAmount(harness, potUsdc);
      expect(paid > 0n && paid <= amount).toBe(true);
      // Simulated again, what main returns is what arrives.
      restoreVenues(harness.svm);
      const again = json(await simulate(file, ...args));
      expect(again).toMatchObject({ ok: true });
      expect(BigInt(again.returned as string)).toBeGreaterThan(0n);
    },
    300_000,
  );
  // Crema's program takes withdrawals only: a swap it is sent fails the whole transaction, so the
  // router skips a Crema pool. The bank holds no Crema program, so a call into one would fail here.
  it("skips a Crema pool that comes first and offers the pool after it the whole budget", async () => {
    restoreVenues(harness.svm);
    const file = program(
      "crema-then-orca",
      "function main(crema: Address, orca: Address, budget: Uint256, priceLimit: Uint256): { first: Uint256; second: Uint256; spent: Uint256 } {\n" +
        "  const before = pot.USDC;\n" +
        "  const first = Crema.CLMM.swap(crema, USDC, WSOL, budget, priceLimit, 0);\n" +
        "  const second = Orca.Whirlpool.swap(orca, USDC, WSOL, budget - (before - pot.USDC), priceLimit, 0);\n" +
        "  return { first, second, spent: before - pot.USDC };\n}\n",
    );
    const crema = pool("crema-sol-usdc");
    const orca = pool("orca-whirlpool-sol-usdc");
    expect(harness.svm.getAccount(crema.program).exists).toBe(false);
    const budget = 20n * 10n ** 6n;
    // Past both pools' prices, so the Crema pool is not skipped for its price.
    const priceLimit = [priceAbove(crema.name), priceAbove(orca.name)].reduce((a, b) =>
      a > b ? a : b,
    );
    const args = ["--args", crema.pool, orca.pool, String(budget), String(priceLimit)];
    const held = harness.svm.getAccount(potWsol).exists ? tokenAmount(harness, potWsol) : 0n;
    const before = tokenAmount(harness, potUsdc);
    const untouched = [tokenAmount(harness, crema.vaultA), tokenAmount(harness, crema.vaultB)];

    const simulated = json(await simulate(file, ...args));
    expect(simulated).toMatchObject({
      ok: true,
      computeStops: [
        {
          venue: "Crema",
          pool: crema.pool,
          skipped: true,
          idle: true,
          share: 0,
          why: "Crema has switched off swaps",
        },
        { venue: "Orca Whirlpools", pool: orca.pool, skipped: false, held: false },
      ],
    });
    expect((simulated.computeStops as object[])[1]).not.toHaveProperty("why");
    const returned = simulated.returned as { first: string; second: string; spent: string };
    expect([returned.first, returned.spent]).toEqual(["0", String(budget)]);
    // The text names why.
    const text = await sauce(
      ...["simulate", file, "--chain", "solana", "--rpc-url", SOLANA_URL],
      ...["--owner", owner.signer.address, ...args],
    );
    expect(text.stdout + text.stderr).toContain(
      `pool ${crema.pool} (main's argument crema) is skipped: Crema has switched off swaps`,
    );

    expect(json(await run(file, ...args))).toMatchObject({ cook: { status: "success" } });
    const bought = tokenAmount(harness, potWsol) - held;
    expect(bought).toBeGreaterThan(0n);
    expect(BigInt(returned.second)).toBe(bought);
    expect(tokenAmount(harness, potUsdc)).toBe(before - budget);
    expect([tokenAmount(harness, crema.vaultA), tokenAmount(harness, crema.vaultB)]).toEqual(
      untouched,
    );
  }, 300_000);

  it("finds each venue's pool by its key, and skips a key with no pool, given --args alone", async () => {
    restoreVenues(harness.svm);
    // Three keys: Orca's spacing 1, where the fixture has no pool, its spacing 4, and Raydium's fee 400.
    const file = program(
      "by-key",
      "function main(amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  const none = Orca.Whirlpool.swap(Orca.Whirlpool.pool(USDC, WSOL, 1), USDC, WSOL, amountIn, priceLimit, 0);\n" +
        "  const first = Orca.Whirlpool.swap(Orca.Whirlpool.pool(USDC, WSOL, 4), USDC, WSOL, amountIn, priceLimit, 0);\n" +
        "  const second = Raydium.CLMM.swap(Raydium.CLMM.pool(WSOL, USDC, 400), USDC, WSOL, amountIn, priceLimit, 0);\n" +
        "  return none + first + second;\n}\n",
    );
    const compiled = json(await sauce("compile", file, "--chain", "solana", "--json")) as {
      manifest: { accounts: { name: string; derive?: string }[] };
      accountsToGive: unknown[];
    };
    // Every account derived: nothing to give.
    expect(compiled.accountsToGive).toEqual([]);
    expect(compiled.manifest.accounts.map((slot) => slot.derive)).toContain(
      "slot:Raydium.CLMM(WSOL,USDC,400):USDC.vaultA",
    );
    const orca = pool("orca-whirlpool-sol-usdc");
    const raydium = pool("raydium-clmm-sol-usdc");
    const amount = 20n * 10n ** 6n;
    const priceLimit = [priceAbove(orca.name), priceAbove(raydium.name)].reduce((a, b) =>
      a > b ? a : b,
    );
    const args = ["--args", String(amount), String(priceLimit)];
    const before = tokenAmount(harness, potUsdc);
    const held = harness.svm.getAccount(potWsol).exists ? tokenAmount(harness, potWsol) : 0n;

    const simulated = json(await simulate(file, ...args));
    expect(simulated).toMatchObject({ ok: true });
    const out = json(await run(file, ...args));
    expect(out).toMatchObject({ cook: { status: "success" } });
    // Two pools swapped, the key with none skipped: what main returned is what arrived in the Pot.
    const bought = tokenAmount(harness, potWsol) - held;
    expect(bought).toBeGreaterThan(0n);
    expect(BigInt(simulated.returned as string)).toBe(bought);
    expect(tokenAmount(harness, potUsdc)).toBe(before - 2n * amount);
  }, 300_000);

  it("Meteora.DLMM.swap pays exactly its input at the pool, given only its address", async () => {
    const file = program(
      "dlmm",
      "function main(pool: Address, amountIn: Uint256, minOut: Uint256): Uint256 {\n" +
        "  return Meteora.DLMM.swap(pool, USDC, WSOL, amountIn, minOut);\n}\n",
    );
    const amount = 100n * 10n ** 6n;
    const args = ["--args", DLMM_POOL, String(amount), "1"];
    const derive = (
      json(await sauce("compile", file, "--chain", "solana", "--json")) as {
        manifest: { accounts: { derive?: string }[] };
      }
    ).manifest.accounts.map((slot) => slot.derive);
    expect(derive).toContain("slot:@pool:USDC.ticks1");
    const tx = json(
      await sauce(
        "tx",
        file,
        "--chain",
        "solana",
        "--rpc-url",
        SOLANA_URL,
        "--owner",
        owner.signer.address,
        ...args,
      ),
    );
    expect(tx).not.toHaveProperty("computeStops");
    expect(tx).not.toHaveProperty("computeBudget");
    const simulated = json(await simulate(file, ...args));
    expect(simulated).toMatchObject({ ok: true });
    const held = harness.svm.getAccount(potWsol).exists ? tokenAmount(harness, potWsol) : 0n;
    const before = tokenAmount(harness, potUsdc);
    expect(json(await run(file, ...args))).toMatchObject({ cook: { status: "success" } });
    const bought = tokenAmount(harness, potWsol) - held;
    expect(bought).toBeGreaterThan(0n);
    expect(BigInt(simulated.returned as string)).toBe(bought);
    expect(tokenAmount(harness, potUsdc)).toBe(before - amount);
    // Its swap takes no priceLimit: a price-limit venue's arguments are refused, naming its own.
    const priced = program(
      "dlmm-priced",
      "function main(pool: Address, amountIn: Uint256): Uint256 {\n" +
        "  return Meteora.DLMM.swap(pool, USDC, WSOL, amountIn, 10, 1);\n}\n",
    );
    const refused = await sauce("compile", priced, "--chain", "solana", "--json");
    expect(refused.code).not.toBe(0);
    expect(refused.stderr).toContain("(pool, tokenIn, tokenOut, amountIn, minOut)");
  }, 300_000);

  it("trades an Orca swap beside a Meteora DLMM swap in one cook, when the compute units fit", async () => {
    restoreVenues(harness.svm);
    const file = program(
      "dlmm-orca",
      "function main(dlmm: Address, orca: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  const fromDlmm = Meteora.DLMM.swap(dlmm, USDC, WSOL, amountIn, 1);\n" +
        "  const fromOrca = Orca.Whirlpool.swap(orca, USDC, WSOL, amountIn, priceLimit, 1);\n" +
        "  return fromDlmm + fromOrca;\n}\n",
    );
    const orca = pool("orca-whirlpool-sol-usdc");
    const amount = 50n * 10n ** 6n;
    const args = ["--args", DLMM_POOL, orca.pool, String(amount), String(priceAbove(orca.name))];
    const tx = json(
      await sauce(
        "tx",
        file,
        "--chain",
        "solana",
        "--rpc-url",
        SOLANA_URL,
        "--owner",
        owner.signer.address,
        ...args,
      ),
    );
    // The Orca leg is not skipped by the DLMM swap's ceiling: the first plan budgets without it.
    expect(tx.computeStops).toEqual([expect.objectContaining({ skipped: false })]);

    const simulated = json(await simulate(file, ...args));
    expect(simulated).toMatchObject({ ok: true });
    expect(simulated.computeStops).toEqual([expect.objectContaining({ skipped: false })]);
    const held = harness.svm.getAccount(potWsol).exists ? tokenAmount(harness, potWsol) : 0n;
    const before = tokenAmount(harness, potUsdc);
    expect(json(await run(file, ...args))).toMatchObject({ cook: { status: "success" } });
    // Both legs paid their input from the Pot: a skipped Orca leg would leave `amount` unspent.
    expect(tokenAmount(harness, potUsdc)).toBe(before - amount - amount);
    expect(tokenAmount(harness, potWsol) - held).toBeGreaterThan(0n);
    expect(BigInt(simulated.returned as string)).toBe(tokenAmount(harness, potWsol) - held);
  }, 300_000);

  it("says a DLMM swap's units are unreserved in a tx plan the simulator could not check", async () => {
    if (!harness.svm.getAccount(pot).exists) {
      const init = program("dlmm-orca-init", "function main(): Uint256 { return 0; }");
      expect(json(await run(init))).toMatchObject({ cook: { status: "success" } });
    }
    restoreVenues(harness.svm);
    setTokenAccount(harness, potWsol, WSOL, pot, 0n);
    setTokenAccount(harness, potUsdc, USDC, pot, 1_000n * 10n ** 6n);
    const file = program(
      "dlmm-orca-unchecked",
      "function main(dlmm: Address, orca: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  const fromDlmm = Meteora.DLMM.swap(dlmm, USDC, WSOL, amountIn, 1);\n" +
        "  const fromOrca = Orca.Whirlpool.swap(orca, USDC, WSOL, amountIn, priceLimit, 1);\n" +
        "  return fromDlmm + fromOrca;\n}\n",
    );
    const orca = pool("orca-whirlpool-sol-usdc");
    const args = [
      "--args",
      DLMM_POOL,
      orca.pool,
      String(50n * 10n ** 6n),
      String(priceAbove(orca.name)),
    ];
    simulatorMissing = true;
    let installed = 0;
    realOptional.useRuntime({
      installer: {
        install: async () => {
          installed++;
          throw new Error("unexpected npm install");
        },
      },
    });
    try {
      const out = json(
        await sauce(
          "tx",
          file,
          "--chain",
          "solana",
          "--rpc-url",
          SOLANA_URL,
          "--owner",
          owner.signer.address,
          ...args,
        ),
      );
      expect(out).toMatchObject({ computeAllocation: "unchecked" });
      expect(out.computeAllocationReason).toContain(
        "the local simulator is not available: LiteSVM is not installed for this sauce (sauce runtime install)",
      );
      expect(out.computeAllocationReason).toContain(
        "A Meteora DLMM swap's units are not reserved in this plan",
      );
      expect(out.computeAllocationReason).toContain("simulate the cook before sending it");
      expect(installed).toBe(0);
    } finally {
      simulatorMissing = false;
      realOptional.useRuntime({ installer: undefined });
    }
  }, 300_000);

  it("keeps the DLMM warning when the simulator fails inside the plan comparison", async () => {
    if (!harness.svm.getAccount(pot).exists) {
      const init = program("dlmm-orca-init", "function main(): Uint256 { return 0; }");
      expect(json(await run(init))).toMatchObject({ cook: { status: "success" } });
    }
    restoreVenues(harness.svm);
    setTokenAccount(harness, potWsol, WSOL, pot, 0n);
    setTokenAccount(harness, potUsdc, USDC, pot, 1_000n * 10n ** 6n);
    // The DLMM swap's own floor is out of reach, so the first plan's simulation reverts (not out of
    // compute units), and the comparison with the reserved plan is the next simulation.
    const file = program(
      "dlmm-orca-floor",
      "function main(dlmm: Address, orca: Address, amountIn: Uint256, priceLimit: Uint256, floor: Uint256): Uint256 {\n" +
        "  const fromDlmm = Meteora.DLMM.swap(dlmm, USDC, WSOL, amountIn, floor);\n" +
        "  const fromOrca = Orca.Whirlpool.swap(orca, USDC, WSOL, amountIn, priceLimit, 1);\n" +
        "  return fromDlmm + fromOrca;\n}\n",
    );
    const orca = pool("orca-whirlpool-sol-usdc");
    const args = [
      "--args",
      DLMM_POOL,
      orca.pool,
      String(50n * 10n ** 6n),
      String(priceAbove(orca.name)),
      String(10n ** 30n),
    ];
    afterFork = () => {
      simulatorMissing = true;
    };
    try {
      const out = json(
        await sauce(
          "tx",
          file,
          "--chain",
          "solana",
          "--rpc-url",
          SOLANA_URL,
          "--owner",
          owner.signer.address,
          ...args,
        ),
      );
      expect(out).toMatchObject({ computeAllocation: "unchecked" });
      expect(out.computeAllocationReason).toContain(
        "the local simulator is not available: LiteSVM is not installed for this sauce (sauce runtime install)",
      );
      expect(out.computeAllocationReason).toContain(
        "A Meteora DLMM swap's units are not reserved in this plan",
      );
    } finally {
      afterFork = undefined;
      simulatorMissing = false;
    }
  }, 300_000);

  // The Pot exists, holds USDC for the swaps and an empty WSOL account, with the bank restored.
  const fundPot = async () => {
    if (!harness.svm.getAccount(pot).exists) {
      const init = program("dlmm-orca-init", "function main(): Uint256 { return 0; }");
      expect(json(await run(init))).toMatchObject({ cook: { status: "success" } });
    }
    restoreVenues(harness.svm);
    setTokenAccount(harness, potWsol, WSOL, pot, 0n);
    setTokenAccount(harness, potUsdc, USDC, pot, 1_000n * 10n ** 6n);
  };
  // The cook of the run-out tests: a DLMM swap and an Orca swap, with the Pot funded for both.
  const runOutCook = async () => {
    await fundPot();
    const file = program(
      "dlmm-orca-runout",
      "function main(dlmm: Address, orca: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  const fromDlmm = Meteora.DLMM.swap(dlmm, USDC, WSOL, amountIn, 1);\n" +
        "  const fromOrca = Orca.Whirlpool.swap(orca, USDC, WSOL, amountIn, priceLimit, 1);\n" +
        "  return fromDlmm + fromOrca;\n}\n",
    );
    const orca = pool("orca-whirlpool-sol-usdc");
    const amount = 50n * 10n ** 6n;
    const args = ["--args", DLMM_POOL, orca.pool, String(amount), String(priceAbove(orca.name))];
    return { file, amount, args };
  };
  const txOf = (file: string, args: readonly string[]) =>
    sauce(
      "tx",
      file,
      "--chain",
      "solana",
      "--rpc-url",
      SOLANA_URL,
      "--owner",
      owner.signer.address,
      ...args,
    );

  it("simulate's reserved plan trades the DLMM swap and skips Orca once the first plans run out", async () => {
    const { file, args } = await runOutCook();
    // The first plan and both tightened plans run out; the reserved plan runs for real.
    injected = ["units", "units", "units"];
    const simulated = json(await simulate(file, ...args));
    expect(injected).toEqual([]);
    expect(simulated).toMatchObject({ ok: true, computeAllocation: "reserved" });
    expect(simulated.computeStops).toEqual([expect.objectContaining({ skipped: true })]);
  }, 300_000);

  it("run sends the reserved plan once the first plans run out: only the DLMM leg pays", async () => {
    const { file, amount, args } = await runOutCook();
    const before = tokenAmount(harness, potUsdc);
    injected = ["units", "units", "units"];
    const sent = json(await run(file, ...args));
    expect(injected).toEqual([]);
    expect(sent).toMatchObject({ cook: { status: "success" }, computeAllocation: "reserved" });
    expect(sent.computeStops).toEqual([expect.objectContaining({ skipped: true })]);
    // A trading Orca leg would have taken its `amount` from the Pot too.
    expect(tokenAmount(harness, potUsdc)).toBe(before - amount);
  }, 300_000);

  it("tx plans the same reserved plan as run once the first plans run out", async () => {
    const { file, args } = await runOutCook();
    injected = ["units", "units", "units"];
    const tx = json(await txOf(file, args));
    expect(injected).toEqual([]);
    expect(tx).toMatchObject({ computeAllocation: "reserved" });
    expect(tx.computeStops).toEqual([expect.objectContaining({ skipped: true })]);
  }, 300_000);

  it("tx says unchecked, with a reason of its own, when every plan runs out of compute units", async () => {
    const { file, args } = await runOutCook();
    injected = ["units", "units", "units", "units"];
    const sent = await txOf(file, args);
    const tx = json(sent);
    expect(injected).toEqual([]);
    expect(tx).toMatchObject({ computeAllocation: "unchecked" });
    // Simulated, so no note asks for a simulation: the cook was simulated with every plan.
    expect(tx.computeAllocationReason).toBe(
      "the cook runs out of compute units in simulation with every plan, so it would fail if sent: " +
        "offer fewer pools or a tighter priceLimit",
    );
    expect(sent.stderr).toContain(
      "compute stops: no plan passed in simulation: the cook runs out of compute units in " +
        "simulation with every plan",
    );
    expect(sent.stderr).not.toContain("simulate the cook before sending it");
  }, 300_000);

  it("simulate's reserved plan runs when a tightened plan fails for another reason too", async () => {
    const { file, args } = await runOutCook();
    // The first plan runs out and the 60% plan reverts for another reason: the reserved plan is next.
    injected = ["units", "failed"];
    const simulated = json(await simulate(file, ...args));
    expect(injected).toEqual([]);
    expect(simulated).toMatchObject({ ok: true, computeAllocation: "reserved" });
    expect(simulated.computeStops).toEqual([expect.objectContaining({ skipped: true })]);
  }, 300_000);

  it("run sends the reserved plan when a tightened plan fails for another reason too", async () => {
    const { file, amount, args } = await runOutCook();
    const before = tokenAmount(harness, potUsdc);
    injected = ["units", "failed"];
    const sent = json(await run(file, ...args));
    expect(injected).toEqual([]);
    expect(sent).toMatchObject({ cook: { status: "success" }, computeAllocation: "reserved" });
    expect(tokenAmount(harness, potUsdc)).toBe(before - amount);
  }, 300_000);

  it("tx plans the reserved plan when a tightened plan fails for another reason too", async () => {
    const { file, args } = await runOutCook();
    injected = ["units", "failed"];
    const tx = json(await txOf(file, args));
    expect(injected).toEqual([]);
    expect(tx).toMatchObject({ computeAllocation: "reserved" });
    expect(tx.computeStops).toEqual([expect.objectContaining({ skipped: true })]);
  }, 300_000);

  it("simulate says no plan passed when the reserved plan reverts too, after the first plans run out", async () => {
    const { file, args } = await runOutCook();
    // The first plan and both tightened plans run out; the reserved plan reverts for another reason.
    injected = ["units", "units", "units", "failed"];
    const simulated = await simulate(file, ...args);
    expect(injected).toEqual([]);
    expect(simulated.code).toBe(1);
    expect(JSON.parse(simulated.stdout)).toMatchObject({
      reverted: true,
      computeAllocation: "unchecked",
      computeAllocationReason:
        "the cook reverts in simulation with either plan, for example a Pot not funded yet",
    });
    expect(simulated.stderr).toContain(
      "compute stops: no plan passed in simulation: the cook reverts in simulation with either plan",
    );
  }, 300_000);

  it("run sends nothing when the reserved plan reverts too, after the first plans run out", async () => {
    const { file, args } = await runOutCook();
    const before = tokenAmount(harness, potUsdc);
    injected = ["units", "units", "units", "failed"];
    const sent = await run(file, ...args);
    expect(injected).toEqual([]);
    expect(sent.code).toBe(1);
    expect(sent.stderr).toContain(
      "compute stops: no plan passed in simulation: the cook reverts in simulation with either plan",
    );
    // A cook sent from the reserved plan would have paid its input from the Pot.
    expect(tokenAmount(harness, potUsdc)).toBe(before);
  }, 300_000);

  it("holds the plans a simulate tries after the first to one account snapshot", async () => {
    const { file, args } = await runOutCook();
    copyReads = [];
    try {
      // Plan one runs out, then the 60% and 30% plans run out and the reserved plan runs for real.
      injected = ["units", "units", "units"];
      json(await simulate(file, ...args));
      expect(injected).toEqual([]);
      // Plan one simulates without a snapshot of its own; the three after it share one.
      const shared = copyReads!.slice(1).map((copy) => copy.snapshot);
      expect(shared).toHaveLength(3);
      expect(shared[0]).toBeDefined();
      expect(shared.every((snapshot) => snapshot === shared[0])).toBe(true);
    } finally {
      copyReads = undefined;
    }
  }, 300_000);

  it("simulate refuses a cook that runs out with every plan, naming the shares tried and the reserved plan", async () => {
    const { file, args } = await runOutCook();
    injected = ["units", "units", "units", "units"];
    const refused = await simulate(file, ...args);
    expect(injected).toEqual([]);
    expect(refused.code).toBe(1);
    const out = JSON.parse(refused.stdout) as Record<string, unknown>;
    expect(out.computeRefused).toBe(
      "The cook runs out of compute units with every plan: the stops worked out at 60% and then 30% " +
        "of the venues' budget (the last, 283,500 units), and the reserved plan. Offer fewer pools, " +
        "or a tighter priceLimit, and simulate again",
    );
  }, 300_000);

  // An Orca swap alone: no Meteora DLMM swap, so the first plan's stops are tightened, not repaired.
  // The first plan runs out, and the cook is then simulated with the venues given 60% of their budget.
  const orcaRunOut = async () => {
    await fundPot();
    const file = program(
      "orca-runout",
      "function main(pool: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  return Orca.Whirlpool.swap(pool, USDC, WSOL, amountIn, priceLimit, 1);\n}\n",
    );
    const orca = pool("orca-whirlpool-sol-usdc");
    const amount = 50n * 10n ** 6n;
    const args = ["--args", orca.pool, String(amount), String(priceAbove(orca.name))];
    return { file, amount, args };
  };
  const tightenedRevert =
    "the cook runs out of compute units with its stops as worked out, and reverts in simulation " +
    "for another reason with the venues given 60% of their budget";

  it("simulate settles a cook with no DLMM swap unchecked when its tightened plan reverts for another reason", async () => {
    const { file, args } = await orcaRunOut();
    injected = ["units", "failed"];
    const simulated = await simulate(file, ...args);
    expect(injected).toEqual([]);
    expect(simulated.code).toBe(1);
    expect(JSON.parse(simulated.stdout)).toMatchObject({
      reverted: true,
      computeAllocation: "unchecked",
      computeAllocationReason: tightenedRevert,
    });
    expect(simulated.stderr).toContain(
      `compute stops: no plan passed in simulation: ${tightenedRevert}`,
    );
  }, 300_000);

  it("run sends nothing when a cook with no DLMM swap has its tightened plan revert for another reason", async () => {
    const { file, args } = await orcaRunOut();
    const before = tokenAmount(harness, potUsdc);
    injected = ["units", "failed"];
    const sent = await run(file, ...args);
    expect(injected).toEqual([]);
    expect(sent.code).toBe(1);
    expect(sent.stderr).toContain(
      `compute stops: no plan passed in simulation: ${tightenedRevert}`,
    );
    expect(tokenAmount(harness, potUsdc)).toBe(before);
  }, 300_000);

  it("run still sends a cook with no DLMM swap whose tightened plan passes after the first plan runs out", async () => {
    const { file, amount, args } = await orcaRunOut();
    const before = tokenAmount(harness, potUsdc);
    injected = ["units"];
    const sent = json(await run(file, ...args));
    expect(injected).toEqual([]);
    expect(sent).toMatchObject({ cook: { status: "success" }, computeAllocation: "ranked" });
    expect(tokenAmount(harness, potUsdc)).toBe(before - amount);
  }, 300_000);

  it("refuses a pool no price-limit venue owns before the cook, and another venue's on chain", async () => {
    const file = program(
      "orca-refused",
      "function main(pool: Address, amountIn: Uint256, priceLimit: Uint256): Uint256 {\n" +
        "  return Orca.Whirlpool.swap(pool, USDC, WSOL, amountIn, priceLimit, 1);\n}\n",
    );
    const book = pool("manifest-sol-usdc");
    const wrong = await simulate(file, "--args", book.pool, "1", "1");
    expect(wrong.code).toBe(2);
    expect(wrong.stderr).toContain(
      `the account poolProgram (slot:@pool:USDC.program): pool ${book.pool}'s slot paying USDC ` +
        "could not be read",
    );
    expect(wrong.stderr).toContain("which is not a venue a namespace swaps at");
    // Another venue's pool, even one holding the token paid: its program refuses it on chain, by
    // the venue's own check, before anything moves.
    const stabble = pool("stabble-clmm-usdc-usdt");
    const other = await simulate(file, "--args", stabble.pool, "1", "1");
    expect(other.code).toBe(1);
    expect(JSON.parse(other.stdout)).toMatchObject({
      ok: false,
      reason: 'the program threw "not an Orca whirlpool"',
    });
  }, 120_000);

  it("compares differing compute plans and keeps the one that satisfies the program's floor", async () => {
    const fixture = allocatorCase(["H", "L", "Z"]);
    const file = program("allocator-v3", allocatorSource(fixture));
    const floor = 20_932_785_485n;
    const args = ["--args", ...allocatorArgs(fixture, floor)];
    const tx = (ownerAddress: Address = owner.signer.address) =>
      sauce(
        "tx",
        file,
        "--chain",
        "solana",
        "--rpc-url",
        SOLANA_URL,
        "--owner",
        ownerAddress,
        ...args,
      );
    const absent = await tx(randomAddress());
    const ranked = json(absent);
    expect(ranked).toMatchObject({
      computeAllocation: "unchecked",
      computeAllocationReason:
        "the Pot is not created yet, so the cook cannot be simulated as it will run",
    });
    if (!harness.svm.getAccount(pot).exists) {
      const init = program("allocator-init", "function main(): Uint256 { return 0; }");
      expect(json(await run(init))).toMatchObject({ cook: { status: "success" } });
    }
    restoreVenues(harness.svm);
    setTokenAccount(harness, potWsol, WSOL, pot, 0n);
    setTokenAccount(harness, potUsdc, USDC, pot, 2_465_054_939n);
    copyReads = [];
    resolvePrograms = 0;
    const fetch = globalThis.fetch;
    let potReads = 0;
    // The same owner and plan, but an RPC that has not yet seen the recipient ATA.
    globalThis.fetch = async (input, init) => {
      const response = await fetch(input, init);
      const req = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      const missingAt = req?.method === "getMultipleAccounts" ? req.params[0].indexOf(potWsol) : -1;
      if (missingAt < 0) return response;
      const answer = await response.json();
      answer.result.value[missingAt] = null;
      return Response.json(answer);
    };
    try {
      const notReady = await tx();
      expect(json(notReady)).toMatchObject({
        computeAllocation: "unchecked",
        computeAllocationReason: "token accounts the cook needs are created first",
      });
      expect(copyReads).toEqual([]); // Nothing ran in the simulator.
    } finally {
      globalThis.fetch = fetch;
    }
    globalThis.fetch = (input, init) => {
      const req = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (req?.method === "getAccountInfo" && req.params?.[0] === pot) potReads++;
      return fetch(input, init);
    };
    let simulated: Run;
    try {
      simulated = await simulate(file, ...args);
      const copies = copyReads.filter((copy) => copy.snapshot !== undefined);
      expect(copies).toHaveLength(2);
      expect(copies[0]!.snapshot).toBe(copies[1]!.snapshot);
      expect(copies[0]!.programs).toBe(copies[1]!.programs);
      expect(copies[0]!.balance).toBe(copies[1]!.balance);
      // Preparation also looks up the Pot to select its engine. The fallback rehearsals do not
      // repeat the existence read once the first simulation has used it.
      expect(potReads).toBe(2);
      expect(resolvePrograms).toBe(2); // One engine and one Kitchen for all three copies.
    } finally {
      copyReads = undefined;
      globalThis.fetch = fetch;
    }
    const tooHigh = await simulate(file, "--args", ...allocatorArgs(fixture, 20_933_084_825n));
    expect(tooHigh.code).toBe(1);
    expect(JSON.parse(tooHigh.stdout)).toMatchObject({ computeAllocation: "ranked", ok: false });
    expect(tooHigh.stderr + tooHigh.stdout).toContain("bought below minTokens");
    expect(tooHigh.stderr + tooHigh.stdout).toContain(
      "failed the program's own check in simulation too",
    );

    simulatorMissing = true;
    let installed = 0;
    realOptional.useRuntime({
      installer: {
        install: async () => {
          installed++;
          throw new Error("unexpected npm install");
        },
      },
    });
    try {
      const missing = await tx();
      expect(json(missing)).toMatchObject({
        computeAllocation: "unchecked",
        computeAllocationReason:
          "the local simulator is not available: LiteSVM is not installed for this sauce (sauce runtime install)",
      });
      expect(missing.stderr).toContain("the check against the per-swap reservation did not run");
      expect(installed).toBe(0);
      unknownEngine = randomAddress();
      const unrecognized = await tx();
      expect(unrecognized.code).toBe(1);
      expect(unrecognized.stderr).toContain(unknownEngine);
      expect(unrecognized.stderr).not.toContain(
        "the check against the per-swap reservation did not run",
      );
    } finally {
      simulatorMissing = false;
      unknownEngine = undefined;
      realOptional.useRuntime({ installer: undefined });
    }
    expect(json(simulated)).toMatchObject({
      computeAllocation: "reserved",
      returned: "20933084824",
    });
    expect(simulated.stderr).toContain("used the per-swap reservation instead");
    // These two plans bind the same names. Their argument values, not the binding list, tell
    // `sameStops` that they differ. A returned cursor must carry the plan that passed.
    const made = await tx();
    const planned = json(made);
    const { computeAllocation, computeAllocationReason } = planned;
    expect({ computeAllocation, computeAllocationReason }).toEqual({
      computeAllocation: "reserved",
      computeAllocationReason: undefined,
    });
    const stops = (out: Record<string, unknown>) =>
      out.computeStops as { pool: string; stop: string; skipped: boolean }[];
    expect(
      stops(planned)
        .filter((site) => site.stop !== "0")
        .map((site) => site.pool),
    ).toEqual(
      stops(ranked)
        .filter((site) => site.stop !== "0")
        .map((site) => site.pool),
    );
    expect(stops(ranked).find((site) => site.pool === fixture.keys.H)?.skipped).toBe(false);
    expect(stops(planned).find((site) => site.pool === fixture.keys.H)?.skipped).toBe(true);
    expect(made.stderr).toContain("used the per-swap reservation instead");
    const sent = await run(file, ...args);
    expect(json(sent)).toMatchObject({
      computeAllocation: "reserved",
      cook: { status: "success" },
    });
    expect(sent.stderr).toContain("used the per-swap reservation instead");
    expect(tokenAmount(harness, potWsol)).toBe(20_933_084_824n);

    restoreVenues(harness.svm);
    setTokenAccount(harness, potUsdc, USDC, pot, 7n);
    const unfunded = await tx();
    expect(json(unfunded)).toMatchObject({
      computeAllocation: "unchecked",
      computeAllocationReason:
        "the cook reverts in simulation with either plan, for example a Pot not funded yet",
    });
    expect(unfunded.stderr).not.toContain("failed the program's own check in simulation too");

    const idle = pool("orca-whirlpool-sol-usdc");
    const now = allIn(idle, false);
    const room = fixture.limits.L - now;
    const limit = now + room / 4n;
    expect(room).toBeGreaterThan(0n);
    const moved = ownLimit(idle, now + room / 2n, false);
    const bytes = Uint8Array.from(BYTES.get(idle.pool)!);
    const view = new DataView(bytes.buffer);
    view.setBigUint64(65, BigInt.asUintN(64, moved), true);
    view.setBigUint64(73, moved >> 64n, true);
    view.setInt32(81, svmTickAtSqrtPrice(moved), true);
    const addIdle = program(
      "allocator-v3-idle",
      allocatorSource({ ...fixture, missingRuns: fixture.missingRuns - 1 }).replace(
        "let bought = 0;",
        `let bought = 0;
        const idle = Orca.Whirlpool.swap(poolL, USDC, WSOL, 1000000, ${limit}, 0);
        require(idle == 0, "the idle site traded");`,
      ),
    );
    setTokenAccount(harness, potUsdc, USDC, pot, 2_465_054_939n);
    // The pool moves back after the first plan, so its next allocation read as well as the
    // simulator's account snapshot sees the recovered price.
    const fetchMarket = globalThis.fetch;
    shim.staleRead(idle.pool, bytes);
    let marketRecovered = false;
    let replannedAtRecoveredPrice = false;
    globalThis.fetch = async (input, init) => {
      const response = await fetchMarket(input, init);
      const req = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (req?.method !== "getMultipleAccounts" || !req.params[0].includes(idle.pool))
        return response;
      if (marketRecovered) {
        if (!req.params[0].includes(pot)) replannedAtRecoveredPrice = true;
        return response;
      }
      if (!req.params[0].includes(pot)) return response;
      marketRecovered = true;
      shim.staleRead(idle.pool, undefined);
      const answer = await response.json();
      answer.result.value[req.params[0].indexOf(idle.pool)].data[0] = Buffer.from(
        BYTES.get(idle.pool)!,
      ).toString("base64");
      return Response.json(answer);
    };
    try {
      // Both original fills held on four sites: ranked 20,932,486,145, reserved 20,933,084,824.
      const replay = json(await simulate(addIdle, ...args));
      expect(replannedAtRecoveredPrice).toBe(true);
      expect(replay).toMatchObject({ computeAllocation: "reserved", returned: "20933084824" });
      const sites = replay.computeStops as { idle?: boolean; stop: string }[];
      expect(sites.filter((site) => site.idle === true)).toEqual([
        expect.objectContaining({ stop: svmSkipStop(false).toString() }),
      ]);
      expect(Number(replay.computeUnits)).toBeLessThanOrEqual(SVM_COOK_UNITS);

      // Exhaust compute outside the swap. The CLI tightens twice, but cannot change this site's
      // original skip even though every later pool read says it can trade.
      const pressured = program(
        "allocator-idle-under-pressure",
        `function main(pool: Address, runs: Uint256): Uint256 {
          let total = Orca.Whirlpool.swap(pool, USDC, WSOL, 1000000, ${limit}, 0);
          for (let i = 0; i < runs; i++) { total += pot.USDC; }
          return total;
        }`,
      );
      marketRecovered = false;
      replannedAtRecoveredPrice = false;
      shim.staleRead(idle.pool, bytes);
      const exhausted = await simulate(pressured, "--args", idle.pool, "20000");
      expect(exhausted.code).toBe(1);
      expect(replannedAtRecoveredPrice).toBe(true);
      expect(JSON.parse(exhausted.stdout)).toMatchObject({
        computeRefused: expect.stringContaining("worked out three times"),
        computeStops: [{ idle: true, stop: svmSkipStop(false).toString() }],
      });
    } finally {
      globalThis.fetch = fetchMarket;
      shim.staleRead(idle.pool, undefined);
    }
  }, 120_000);

  it("lets the reserved plan trade a site initially pinned only for cost", async () => {
    restoreVenues(harness.svm);
    const fixture = allocatorCase(["H", "H", "H"]);
    const initial = fixture.pools[0]!;
    const poolKey = fixture.keys.H;
    const limit = fixture.limits.H;
    const initialWalk = svmPoolWalk(initial);
    expect(initialWalk.crossed).toHaveLength(20);
    const tick = initialWalk.crossed.at(-2)! - 1;
    const moved = raydiumSqrtPriceAtTick(tick);
    const movedPool = Uint8Array.from(initial.pool);
    const view = new DataView(movedPool.buffer);
    view.setBigUint64(253, BigInt.asUintN(64, moved), true);
    view.setBigUint64(261, moved >> 64n, true);
    view.setInt32(269, tick, true);
    expect(svmPoolWalk({ ...initial, pool: movedPool }).crossed).toHaveLength(2);

    const file = program(
      "reopen-cost-pin",
      `function main(pool: Address, limit: Uint256): Uint256 {
      const first = Raydium.CLMM.swap(pool, USDC, WSOL, 1000000, limit, 0);
      const second = Raydium.CLMM.swap(pool, USDC, WSOL, 1000000, limit, 0);
      const third = Raydium.CLMM.swap(pool, USDC, WSOL, 1000000, limit, 0);
      const bought = first + second + third;
      require(bought >= 20000000, "the cost-pinned leg is needed");
      return bought;
    }`,
    );
    const args = ["--args", poolKey, limit.toString()];
    const initialPlan = json(
      await sauce(
        "tx",
        file,
        "--chain",
        "solana",
        "--rpc-url",
        SOLANA_URL,
        "--owner",
        randomAddress(),
        ...args,
      ),
    );
    const initiallySkipped = (
      initialPlan.computeStops as { idle?: boolean; skipped: boolean }[]
    ).filter((stop) => stop.skipped);
    expect(initiallySkipped).toHaveLength(1);
    expect(initiallySkipped[0]!.idle).not.toBe(true);

    if (!harness.svm.getAccount(pot).exists) {
      const init = program("cost-pin-init", "function main(): Uint256 { return 0; }");
      expect(json(await run(init))).toMatchObject({ cook: { status: "success" } });
    }
    setTokenAccount(harness, potWsol, WSOL, pot, 0n);
    setTokenAccount(harness, potUsdc, USDC, pot, 3_000_000n);
    const fetchMarket = globalThis.fetch;
    let replanned = false;
    let recovered = false;
    globalThis.fetch = (input, init) => {
      const req = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (req?.method === "getMultipleAccounts" && req.params[0].includes(poolKey)) {
        if (!recovered && req.params[0].includes(pot)) {
          recovered = true;
          restoreVenues(harness.svm, {
            address: poolKey,
            offset: 253,
            bytes: Array.from(movedPool.subarray(253, 273)),
          });
        } else if (recovered && !req.params[0].includes(pot)) {
          replanned = true;
        }
      }
      return fetchMarket(input, init);
    };
    try {
      const simulated = await simulate(file, ...args);
      expect(replanned).toBe(true);
      const result = json(simulated);
      expect(result).toMatchObject({
        computeAllocation: "reserved",
        computeStops: [{ skipped: false }, { skipped: false }, { skipped: false }],
      });
      expect(simulated.stderr).toContain("used the per-swap reservation instead");
      expect(BigInt(result.returned as string)).toBeGreaterThanOrEqual(20_000_000n);
    } finally {
      globalThis.fetch = fetchMarket;
      restoreVenues(harness.svm);
    }
  }, 120_000);

  // Measured in both direct LiteSVM arms of allocator.e2e.test.ts.
  it.each([
    { name: "V1", legs: ["H", "L", "Z"], offered: 10_000_000_000n, ranked: 84_903_206_048n },
    { name: "V2", legs: ["L", "H", "Z"], offered: 10_000_000_000n, ranked: 84_910_562_593n },
    { name: "V3", legs: ["H", "L", "Z"], offered: 2_465_054_932n, ranked: 20_932_486_145n },
    { name: "V4", legs: ["H", "L", "Z"], offered: 1_000_000_000_000n, ranked: 507_118_341_590n },
    {
      name: "V5",
      legs: ["H", "H", "L"],
      ticks: 0,
      offered: 10_000_000_000n,
      ranked: 50_271_083_292n,
    },
    {
      name: "V6",
      legs: ["H", "H", "L"],
      ticks: 0,
      offered: 2_465_054_932n,
      ranked: 20_932_486_145n,
    },
  ] as const)(
    "lands $name at its measured floor through simulate and run",
    async ({ name, legs, offered, ranked, ...rest }) => {
      const fixture = allocatorCase(legs, "ticks" in rest ? rest.ticks : undefined);
      const reserved = 20_933_084_824n;
      const minTokens = (ranked + reserved + 1n) / 2n;
      const allocation = ranked >= minTokens ? "ranked" : "reserved";
      const file = program(`allocator-floor-${name.toLowerCase()}`, allocatorSource(fixture));
      const args = ["--args", ...allocatorArgs(fixture, minTokens)];
      const note = "used the per-swap reservation instead";
      restoreVenues(harness.svm);
      setTokenAccount(harness, potWsol, WSOL, pot, 0n);
      setTokenAccount(harness, potUsdc, USDC, pot, offered + 7n);
      const simulated = await simulate(file, ...args);
      const simulatedCook = json(simulated);
      expect(simulatedCook).toMatchObject({ computeAllocation: allocation });
      const bought = BigInt(simulatedCook.returned as string);
      // simulate/run can loosen a held walk after measuring it (V4); its actual fill must still
      // clear the fixed floor from the direct comparison, and the sent cook must match the simulation.
      expect(bought).toBeGreaterThanOrEqual(minTokens);
      if (allocation === "reserved") expect(bought).toBe(reserved);
      const sent = await run(file, ...args);
      expect(json(sent)).toMatchObject({
        computeAllocation: allocation,
        cook: { status: "success" },
      });
      expect(tokenAmount(harness, potWsol)).toBe(bought);
      for (const result of [simulated, sent]) {
        if (allocation === "reserved") expect(result.stderr).toContain(note);
        else expect(result.stderr).not.toContain(note);
      }
    },
    30_000,
  );
});
