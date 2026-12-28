/**
 * `@sauce/router`'s Solana arm, executed: each function compiled into a program that calls it once
 * on one pool, staged and cooked through the released Kitchen on the harness Pot, against the venues'
 * own mainnet programs and the pools' mainnet accounts (`svm/venue-fixture.ts`). It proves what the
 * library's header says each function does:
 *
 *   - a paid swap is the swap the Solana distributed swap's per-pool helper made before the library
 *     took its venue code (`fixtures/inline-trade.svm.sauce.ts`, run from the same state): the same
 *     amount received, the same input taken, the pool left at the same price — its own limit, for
 *     an order large enough to reach it — through the venue's own function, both ways for the deep
 *     pools;
 *   - each function returns 0 having moved nothing for every skip its header names (an input too
 *     small to buy one unit and a Phoenix limit too large for an order among them); the smallest
 *     input the estimate lets through delivers at least one unit;
 *   - a swap that ran below its floor reverts;
 *   - on Raydium's code and Crema, a Stopped form given a deep tick walks on into the furthest tick
 *     array its slot gives, to a tick inside it, and refuses a tick its array does not hold as read;
 *   - Crema follows its pool's own token order, not the keys': mainnet's USDT/USDC pool keeps USDT,
 *     the higher key, as its token A, and each Crema function trades it both ways, held to a limit
 *     worked out from first principles (`crema-order.ts`), sending the instruction `cremaCpi` sends,
 *     from a slot of the tick arrays the pool's map marks and no others; a slot the price has left
 *     is skipped, not failed, and a limit inside the window is what stops the swap;
 *   - what the router spends around a swap, besides the venue's program: a Crema pool that cannot
 *     trade is judged before its tick array is scanned, and costs at most `SVM_SWAP_IDLE`;
 *   - a slot that is not the pair, whose program is not the venue's, or whose pool is another venue's
 *     or no venue's, is refused.
 *
 * GATED on the engine artifacts like every engine-executing suite, and a hard failure without them
 * in CI.
 */
import { readFileSync } from "node:fs";
import { AccountRole, getAddressCodec, getCompiledTransactionMessageDecoder } from "@solana/kit";
import type {
  Address,
  AddressesByLookupTableAddress,
  Instruction,
  TransactionMessageBytes,
} from "@solana/kit";
import { FailedTransactionMetadata } from "litesvm";
import type { TransactionMetadata } from "litesvm";

import { svmRanOutOfUnits } from "../../../src/cli/svm-stops.js";
import { encodeEntryArguments } from "../../../src/routes/entry.js";
import { compileSauceProgram } from "../../../src/routes/sauce-route.js";
import {
  buildComputeBudgetPrepend,
  buildCookFromAccountInstruction,
  buildExecuteTransaction,
  buildHeapFramePrepend,
} from "../../../src/svm/index.js";
import { fetchPhoenixConfig } from "../../../src/svm/venues/phoenix/index.js";
import { raydiumSqrtPriceAtTick } from "../../../src/svm/venues/raydium-clmm/tick-math.js";
import {
  SVM_COOK_FIXED,
  SVM_COOK_UNITS,
  SVM_CREMA_SWAP_FIXED,
  SVM_HEADROOM_TICKS,
  SVM_SWAP_COSTS,
  SVM_SWAP_FIXED,
  SVM_SWAP_IDLE,
  SVM_SWAP_PINNED,
  SVM_SWAP_UNHELD,
  SVM_SWAP_UNHELD_DLMM,
  svmAllocateStops,
  svmComputeStops,
  svmPoolWalk,
  svmOwnLimit,
  svmTickAtSqrtPrice,
  svmSkipStop,
  type SvmComputeStop,
  type SvmStopPool,
} from "../../../src/svm/compute-stops.js";
import { svmPoolSlot } from "../../../src/svm/pool-slot.js";
import type { OwnedAccountLoader } from "../../../src/svm/venues/types.js";
import {
  describeSvm,
  fabricateAlt,
  HARNESS_POT_SALT,
  randomAddress,
  setTokenAccount,
  stageProgram,
  startEngine,
  tokenAmount,
} from "../../svm/engine-harness.js";
import type { EngineHarness } from "../../svm/engine-harness.js";
import {
  allIn,
  BYTES,
  E18,
  key,
  LAYOUT,
  le,
  loadVenues,
  manifest,
  MEMO,
  NONE,
  ownLimit,
  pool,
  restoreVenues,
  SNAPSHOT,
  Q128,
  windowBound,
  windowStop,
  SYSTEM,
  TOKEN,
  TOKEN_2022,
  USDC,
  USDT,
  WSOL,
} from "../../svm/venue-fixture.js";
import type { Edit, Pool } from "../../svm/venue-fixture.js";
import {
  boot as bootExactIn,
  compiled as compileExactIn,
  cook as cookExactIn,
  editFrozen,
  freeze,
  succeeded as exactInSucceeded,
} from "./exact-in-harness.js";
import {
  cremaFrame,
  initializedTicks,
  marginalCost,
  markedIndices,
  markedTicks,
  sqrtAtCost,
} from "./crema-order.js";
import { routerSource, SVM_SLOT, svmProgramCalling, svmProgramCallingNothing } from "./harness.js";

type Compiled = ReturnType<typeof compileSauceProgram>;

interface Order {
  pool: Pool;
  pay: Address;
  buy: Address;
  amountIn: bigint;
  priceLimit: bigint;
  minOut?: bigint;
  /** Bytes to change in an account before the cook, for one case: a pool emptied, paused. */
  edit?: { address: Address; offset: number; bytes: number[] };
  /** The slot's tick arrays, where a case names fewer than the pool's three. */
  ticks?: Address[];
  /** The swap's `stop`: 0 none (the default), 1 skip, else a sqrt price it goes no further than. */
  stop?: bigint;
  /** A `…AtLimit` or `…Cpi` function's `limit`: the pool's own sqrt price limit. */
  limit?: bigint;
  /** A `…Cpi` function's direction: paying the pool's token A. */
  aToB?: boolean;
  /** The accounts a program names for itself (a `…Cpi`'s list), given the cook's two token accounts. */
  accounts?: (own: { source: Address; recipient: Address }) => Record<string, Meta>;
  /** Reports what the cook cost and what the venue was sent (`Trace`). */
  trace?: boolean;
  /** More bytes to change before the cook, beside `edit`. */
  edits?: readonly Edit[];
}

function bytesLe(value: bigint, width: number): number[] {
  return Array.from({ length: width }, (_, i) => Number((value >> BigInt(i * 8)) & 255n));
}

function holdsBound(bound: number, figures: readonly number[], factor: number): void {
  for (const units of figures) expect(units).toBeLessThanOrEqual(bound);
  expect(bound).toBeLessThanOrEqual(Math.ceil((Math.max(...figures) * factor) / 1000) * 1000);
}

interface Meta {
  address: Address;
  role: AccountRole;
}

/** The venue's own instruction, as the transaction carried it: its data and accounts, in order. */
interface Cpi {
  data: string;
  accounts: Address[];
}

/** What a traced cook reports besides its outcome. */
interface Trace {
  /** The whole cook's compute units. */
  units: number;
  /** The first instruction the venue's program was sent, where it was sent one. */
  cpi?: Cpi;
  /** The Pot's two token accounts the cook used, paying and receiving. */
  source: Address;
  recipient: Address;
}

type Outcome =
  | ({
      ok: true;
      /** What `main` returned: the function's own count. */
      returned: bigint;
      /** What the recipient's balance gained, and the paying account's lost, read from the bank. */
      received: bigint;
      paid: bigint;
      /** The pool's sqrt price after the cook, for the concentrated-liquidity venues. */
      price?: bigint;
      /** Every fixture account the cook changed. */
      changed: Address[];
      /** The units the venue's own program spent. */
      venueUnits?: number;
    } & Partial<Trace>)
  | ({ ok: false; reason: string; logs: string[] } & Partial<Trace>);

/** A signed i32 at `at` of an account's data. */
const i32 = (data: Uint8Array, at: number): number =>
  new DataView(data.buffer, data.byteOffset).getInt32(at, true);

/** What the paying account holds beside the amount offered: never offered, never spent. */
const KEPT = 7n;
/** A venue's own function, by the name its venue carries. */
const lower = (venue: string): string => venue.charAt(0).toLowerCase() + venue.slice(1);

/** The first inner instruction a cook made into `program`, its accounts read off the message. */
const cpiInto = (
  meta: TransactionMetadata,
  messageBytes: TransactionMessageBytes,
  tables: AddressesByLookupTableAddress,
  program: Address,
): Cpi | undefined => {
  const message = getCompiledTransactionMessageDecoder().decode(messageBytes) as unknown as {
    staticAccounts: Address[];
    addressTableLookups?: {
      lookupTableAddress: Address;
      writableIndexes: number[];
      readonlyIndexes: number[];
    }[];
  };
  const lookups = message.addressTableLookups ?? [];
  const keys = [
    ...message.staticAccounts,
    ...lookups.flatMap((l) => l.writableIndexes.map((i) => tables[l.lookupTableAddress]![i]!)),
    ...lookups.flatMap((l) => l.readonlyIndexes.map((i) => tables[l.lookupTableAddress]![i]!)),
  ];
  for (const inner of meta.innerInstructions().flat()) {
    const ix = inner.instruction();
    if (keys[ix.programIdIndex()] !== program) continue;
    return {
      data: Buffer.from(ix.data()).toString("hex"),
      accounts: [...ix.accounts()].map((i) => keys[i]!),
    };
  }
  return undefined;
};

describeSvm("@sauce/router's Solana arm, on the venues' own programs and pools", () => {
  const programs = new Map<string, Compiled>();
  const compiled = (name: string): Compiled => {
    let program = programs.get(name);
    if (program === undefined) {
      program = compileSauceProgram("solana", svmProgramCalling(name));
      programs.set(name, program);
    }
    return program;
  };
  const inline = compileSauceProgram(
    "solana",
    readFileSync(new URL("./fixtures/inline-trade.svm.sauce.ts", import.meta.url), "utf8"),
  );
  let harness: EngineHarness;
  let nonce = 0n;

  beforeAll(async () => {
    // A little after the snapshot: a whirlpool refuses a clock before its last update.
    harness = await startEngine(BigInt(manifest.unixTimestamp) + 60n);
    loadVenues(harness.svm);
  }, 120_000);

  const cook = async (program: Compiled, order: Order): Promise<Outcome> => {
    restoreVenues(harness.svm, [
      ...(order.edit === undefined ? [] : [order.edit]),
      ...(order.edits ?? []),
    ]);
    const source = setTokenAccount(
      harness,
      randomAddress(),
      order.pay,
      harness.pot,
      order.amountIn + KEPT,
    );
    // The Pot's own: Crema and Phoenix pay only into the trader's account.
    const recipient = setTokenAccount(harness, randomAddress(), order.buy, harness.pot, 0n);
    const p = order.pool;
    const paysA = key(order.pay) < key(order.buy);
    const w = AccountRole.WRITABLE;
    const r = AccountRole.READONLY;
    const slot = [
      p.program,
      p.pool,
      p.config,
      p.vaultA,
      p.vaultB,
      p.extra,
      ...(order.ticks ?? (paysA ? p.payA : p.payB)),
    ];
    const named: Record<string, { address: Address; role: AccountRole }> = {
      authority: { address: harness.pot, role: r }, // the Kitchen signs for the Pot
      source: { address: source, role: w },
      payMint: { address: order.pay, role: r },
      buyMint: { address: order.buy, role: r },
      tokenProgram: { address: TOKEN, role: r },
      token2022: { address: TOKEN_2022, role: r },
      memo: { address: MEMO, role: r },
      recipient: { address: recipient, role: w },
    };
    SVM_SLOT.forEach((name, j) => {
      // The program and config are read; the rest a swap writes. The System program is never
      // writable, and stands in for every account a slot does not use.
      const writable = slot[j] !== SYSTEM && j !== 0 && j !== 2;
      named[name] = { address: slot[j]!, role: writable ? w : r };
    });
    Object.assign(named, order.accounts?.({ source, recipient }));
    const tail = program.manifest!.accounts.map((entry) => {
      if (entry.kind !== "slot") throw new Error("the program takes no remaining accounts");
      const meta = named[entry.name];
      if (meta === undefined) throw new Error(`no account for ${entry.name}`);
      return meta;
    });

    // Staged, its accounts through a lookup table: as `sauce run` cooks a program past one
    // transaction.
    const args = encodeEntryArguments(
      program,
      program.entryParams.map(
        (param) =>
          ({
            amountIn: order.amountIn,
            priceLimit: order.priceLimit,
            minOut: order.minOut ?? 0n,
            stop: order.stop ?? 0n,
            limit: order.limit ?? 0n,
            aToB: order.aToB === true ? 1n : 0n,
          })[param.name]!,
      ),
    );
    const payload = new Uint8Array(program.bytecode.length + args.length);
    payload.set(program.bytecode);
    payload.set(args, program.bytecode.length);
    nonce += 1n;
    const staged = await stageProgram(harness, payload, nonce);
    const instructions: Instruction[] = [
      ...buildComputeBudgetPrepend({ unitLimit: 1_400_000 }),
      buildHeapFramePrepend(),
      buildCookFromAccountInstruction({
        kitchen: harness.kitchen,
        owner: harness.payer.address,
        codeBuffer: staged.codeBuffer,
        code: staged.code,
        engineProgram: harness.programId,
        potSalt: HARNESS_POT_SALT,
        pot: harness.pot,
        feeConfig: harness.feeConfig,
        maxExecutionFee: 0n,
        tail,
      }),
    ];
    const keys = [
      ...new Set([
        harness.kitchen,
        harness.programId,
        harness.pot,
        harness.feeConfig,
        staged.codeBuffer,
        staged.code,
        ...tail.map((meta) => meta.address),
      ]),
    ].filter((at) => at !== harness.payer.address);
    const lookupTables: AddressesByLookupTableAddress = fabricateAlt(harness, keys);
    harness.svm.expireBlockhash();
    const transaction = await buildExecuteTransaction({
      payer: harness.payer,
      instructions,
      latestBlockhash: {
        blockhash: harness.svm.latestBlockhash(),
        lastValidBlockHeight: 1_000_000n,
      },
      lookupTables,
    });
    const result = harness.svm.sendTransaction(transaction);
    if (result instanceof FailedTransactionMetadata) {
      const meta = result.meta();
      return {
        ok: false,
        reason: new TextDecoder().decode(meta.returnData().data()),
        logs: meta.logs(),
        ...(order.trace === true
          ? {
              units: Number(meta.computeUnitsConsumed()),
              cpi: cpiInto(meta, transaction.messageBytes, lookupTables, p.program),
              source,
              recipient,
            }
          : {}),
      };
    }
    const returned = BigInt(
      `0x${Buffer.from(result.returnData().data().subarray(0, 32)).toString("hex")}`,
    );
    // What the venue's own program spent, as its log line says.
    const spent = result
      .logs()
      .map((line) => new RegExp(`^Program ${p.program} consumed (\\d+) of`).exec(line))
      .find((match) => match !== null);
    const layout = LAYOUT[p.venue];
    const priced = harness.svm.getAccount(p.pool);
    const changed = [...BYTES].flatMap(([at, data]) => {
      const now = harness.svm.getAccount(at);
      return now.exists && Buffer.from(now.data).equals(Buffer.from(data)) ? [] : [at];
    });
    return {
      ok: true,
      returned,
      received: tokenAmount(harness, recipient),
      paid: order.amountIn + KEPT - tokenAmount(harness, source),
      ...(layout === undefined || !priced.exists
        ? {}
        : { price: le(priced.data, layout.price, 16) }),
      changed,
      ...(spent === undefined ? {} : { venueUnits: Number(spent![1]) }),
      ...(order.trace === true
        ? {
            units: Number(result.computeUnitsConsumed()),
            cpi: cpiInto(result, transaction.messageBytes, lookupTables, p.program),
            source,
            recipient,
          }
        : {}),
    };
  };

  const succeeded = (outcome: Outcome): Extract<Outcome, { ok: true }> => {
    if (!outcome.ok)
      throw new Error(`the cook failed: ${outcome.reason}\n${outcome.logs.join("\n")}`);
    return outcome;
  };
  const withoutSwap = new Map<string, Compiled>();
  const bare = (name: string): Compiled => {
    let program = withoutSwap.get(name);
    if (program === undefined) {
      program = compileSauceProgram("solana", svmProgramCallingNothing(name));
      withoutSwap.set(name, program);
    }
    return program;
  };
  // The same cook with no swap isolates the router and the venue from entry and staging overhead.
  const besides = async (name: string, order: Order) => {
    const swap = succeeded(await cook(compiled(name), { ...order, trace: true }));
    const none = succeeded(await cook(bare(name), { ...order, trace: true }));
    const unheld = swap.units! - none.units!;
    return { swap, unheld, router: unheld - (swap.venueUnits ?? 0) };
  };
  const refused = (outcome: Outcome): string => {
    if (outcome.ok) throw new Error("the cook succeeded; expected a refusal");
    return outcome.reason;
  };

  // A Phoenix limit just past its book's first price level, fee included: the order takes that level
  // and leaves the next.
  const phoenixMax = async (p: Pool): Promise<bigint> => {
    const loader = async (at: Address) =>
      BYTES.has(at)
        ? { data: new Uint8Array(BYTES.get(at)!), owner: SNAPSHOT.get(at)!.owner as Address }
        : null;
    const market = await fetchPhoenixConfig(loader, p.pool);
    const data = BYTES.get(p.pool)!;
    const first = market.windows.quoteIn.orders[0]!;
    const ticks = le(data, market.asksNodesBase + (first.nodeIndex - 1) * 64 + 16, 8);
    const tick =
      (market.tickSizeInQuoteLotsPerBaseUnit * market.quoteLotSize * E18) /
      (market.baseLotsPerBaseUnit * market.baseLotSize);
    return (ticks * tick * (10000n + le(data, 856, 8))) / 10000n + tick / 2n;
  };

  // Each venue's function, one of its pools, and the trade: buying with USDC, a priceLimit a few basis
  // points above the pool's own price with its fee, and enough to reach it.
  const VENUES: { venue: string; pool: string; buy: Address; bps: bigint }[] = [
    { venue: "RaydiumClmm", pool: "raydium-clmm-sol-usdc", buy: WSOL, bps: 3n },
    { venue: "PancakeswapClmm", pool: "pancakeswap-clmm-sol-usdc", buy: WSOL, bps: 3n },
    { venue: "Byreal", pool: "byreal-usdc", buy: SYSTEM, bps: 3n },
    { venue: "StabbleClmm", pool: "stabble-clmm-usdc-usdt", buy: USDT, bps: 3n },
    { venue: "OrcaWhirlpool", pool: "orca-whirlpool-sol-usdc", buy: WSOL, bps: 3n },
    { venue: "Cropper", pool: "cropper-sol-usdc", buy: WSOL, bps: 5n },
    { venue: "Defituna", pool: "defituna-sol-usdc", buy: WSOL, bps: 3n },
    { venue: "Crema", pool: "crema-sol-usdc", buy: WSOL, bps: 5n },
    { venue: "Phoenix", pool: "phoenix-sol-usdc", buy: WSOL, bps: 0n },
  ];
  /** The token Byreal's pool trades against USDC: the mint at its first offset. */
  const other = (p: Pool): Address =>
    getAddressCodec().decode(BYTES.get(p.pool)!.subarray(73, 105));
  const orderFor = async (entry: (typeof VENUES)[number]): Promise<Order> => {
    const p = pool(entry.pool);
    const buy = entry.buy === SYSTEM ? other(p) : entry.buy;
    const paysA = key(USDC) < key(buy);
    const priceLimit =
      p.venue === "phoenix"
        ? await phoenixMax(p)
        : (allIn(p, paysA) * (10000n + entry.bps)) / 10000n;
    return { pool: p, pay: USDC, buy, amountIn: 1_000_000n * 10n ** 6n, priceLimit };
  };

  it("bounds all eight pinned forms in both directions without a venue call", async () => {
    const figures = [];
    for (const entry of VENUES.filter((one) => one.venue !== "Phoenix")) {
      const forward = await orderFor(entry);
      const paysA = key(forward.pay) < key(forward.buy);
      const back = {
        ...forward,
        pay: forward.buy,
        buy: forward.pay,
        amountIn: 10n * 10n ** 9n,
        priceLimit: (allIn(forward.pool, !paysA) * 10003n) / 10000n,
      };
      for (const [order, direction] of [
        [forward, paysA],
        [back, !paysA],
      ] as const) {
        const { swap, router } = await besides(`${lower(entry.venue)}Stopped`, {
          ...order,
          stop: svmSkipStop(direction),
        });
        expect([swap.returned, swap.received, swap.paid, swap.cpi]).toEqual([
          0n,
          0n,
          0n,
          undefined,
        ]);
        figures.push(router);
      }
    }
    expect(figures).toHaveLength(16);
    expect(Math.max(...figures)).toBeLessThanOrEqual(2 * Math.min(...figures));
    holdsBound(SVM_SWAP_PINNED, figures, 1.1);
  });

  it("bounds the Phoenix samples but not a sweep through the book", async () => {
    const p = pool("phoenix-sol-usdc");
    const quote = 611_315_655_913_004n; // enough to take every ask on the pinned book
    const base: Order = { pool: p, pay: USDC, buy: WSOL, amountIn: quote, priceLimit: 0n };
    const estimates: number[] = [];
    for (const [priceLimit, received] of [
      [129_025_299_800_000_000n, 1_046_000_000n], // the first ask level (3 orders)
      [133_914_277_400_000_000n, 262_846_000_000n], // the first five levels (7 orders)
    ] as const) {
      const { swap, unheld } = await besides("phoenix", { ...base, priceLimit });
      expect(swap.received).toBe(received);
      estimates.push(unheld);
    }
    holdsBound(SVM_SWAP_UNHELD, estimates, 1.1);

    for (const paysBase of [false, true]) {
      const w = AccountRole.WRITABLE;
      const r = AccountRole.READONLY;
      const order: Order = {
        ...base,
        ...(paysBase ? { pay: WSOL, buy: USDC, amountIn: 135_780_380_000_000n } : {}),
        trace: true,
        accounts: ({ source, recipient }) => ({
          program: { address: p.program, role: r },
          a0: { address: p.program, role: r },
          a1: { address: p.config, role: r },
          a2: { address: p.pool, role: w },
          a3: { address: harness.pot, role: r },
          a4: { address: paysBase ? source : recipient, role: w },
          a5: { address: paysBase ? recipient : source, role: w },
          a6: { address: p.vaultA, role: w },
          a7: { address: p.vaultB, role: w },
          a8: { address: TOKEN, role: r },
        }),
      };
      let lastUnits = 0;
      let lastReceived = 0n;
      for (const matches of [1, 5, 11, 0]) {
        const args = {
          lot: paysBase ? "1000000" : "1",
          ticks: "0",
          orders: String(matches),
          paysBase: String(paysBase),
        };
        const program = compileSauceProgram("solana", svmProgramCalling("phoenixData", 9, args));
        const swap = await cook(program, order);
        if (paysBase && matches === 0) {
          expect(swap).toMatchObject({ ok: false, units: SVM_COOK_UNITS });
          continue;
        }
        const none = succeeded(
          await cook(
            compileSauceProgram("solana", svmProgramCallingNothing("phoenixData", 9, args)),
            order,
          ),
        );
        const filled = succeeded(swap);
        const cost = filled.units! - none.units!;
        expect(cost).toBeGreaterThan(lastUnits);
        expect(filled.received).toBeGreaterThan(lastReceived);
        if (matches === 0) {
          expect(filled.received).toBe(998_100_000_000n); // all 334 asks
          expect(cost).toBeGreaterThan(SVM_SWAP_UNHELD);
        }
        lastUnits = cost;
        lastReceived = filled.received;
      }
    }
  });

  describe("a paid swap is the per-pool helper's swap", () => {
    it.each(VENUES)(
      "$venue: its own function",
      async (entry) => {
        const order = await orderFor(entry);
        const expected = succeeded(await cook(inline, order));
        expect(expected.received).toBeGreaterThan(0n);
        expect(expected.returned).toBe(expected.received);
        const outcome = succeeded(await cook(compiled(lower(entry.venue)), order));
        // The same swap, but for the units its venue spent, which move a little with the accounts.
        expect({ ...outcome, venueUnits: 0 }).toEqual({ ...expected, venueUnits: 0 });
        expect(outcome.paid).toBeLessThanOrEqual(order.amountIn);
        expect(outcome.paid * E18).toBeLessThanOrEqual(order.priceLimit * outcome.received);
        // Each concentrated-liquidity pool stops exactly at its own fee-adjusted limit.
        if (expected.price !== undefined)
          expect(expected.price).toBe(
            ownLimit(order.pool, order.priceLimit, key(USDC) < key(order.buy)),
          );
      },
      120_000,
    );

    it.each([
      "raydium-clmm-sol-usdc",
      "pancakeswap-clmm-sol-usdc",
      "orca-whirlpool-sol-usdc",
      "defituna-sol-usdc",
    ])(
      "%s the other way, paying the lower-key token",
      async (name) => {
        const p = pool(name);
        const order: Order = {
          pool: p,
          pay: WSOL,
          buy: USDC,
          amountIn: 100_000n * 10n ** 9n,
          priceLimit: (allIn(p, true) * 10003n) / 10000n,
        };
        const expected = succeeded(await cook(inline, order));
        expect(expected.received).toBeGreaterThan(0n);
        const venue = {
          "raydium-clmm": "raydiumClmm",
          "pancakeswap-clmm": "pancakeswapClmm",
          "orca-whirlpool": "orcaWhirlpool",
          defituna: "defituna",
        }[p.venue]!;
        const outcome = succeeded(await cook(compiled(venue), order));
        expect(outcome.received).toBe(expected.received);
        expect(outcome.paid).toBe(expected.paid);
        expect(outcome.price).toBe(expected.price);
        expect(outcome.returned).toBe(outcome.received);
        expect(expected.price).toBe(ownLimit(p, order.priceLimit, true));
      },
      120_000,
    );
  });

  // A pool priced past its own tick bitmap takes its bitmap extension among its tick arrays, in the
  // first place (`svm/pool-slot.ts`). Each fork of Raydium's code finds the extension there by its
  // key and reads the arrays after it: a slot whose first place is the extension swaps exactly as
  // the slot of three arrays does.
  it.each([
    "raydium-clmm-sol-usdc",
    "pancakeswap-clmm-sol-usdc",
    "byreal-usdc",
    "stabble-clmm-usdc-usdt",
  ])(
    "%s: its bitmap extension in the first tick-array place is passed over by its key",
    async (name) => {
      const entry = VENUES.find((one) => one.pool === name)!;
      const order = await orderFor(entry);
      const p = order.pool;
      const ticks = key(USDC) < key(order.buy) ? p.payA : p.payB;
      const plain = succeeded(await cook(compiled(lower(entry.venue)), order));
      expect(plain.received).toBeGreaterThan(0n);
      const extended = succeeded(
        await cook(compiled(lower(entry.venue)), {
          ...order,
          ticks: [p.more![0]!, ticks[0]!, ticks[1]!],
        }),
      );
      expect([extended.received, extended.paid, extended.price]).toEqual([
        plain.received,
        plain.paid,
        plain.price,
      ]);
    },
    120_000,
  );

  // A swap walks the tick arrays its slot gives it and no further: past them each program fails the
  // whole transaction (Raydium's code `NotEnoughTickArrayAccount`, or
  // `MissingTickArrayBitmapExtensionAccount` where its lookup runs past the pool's own bitmap; the
  // whirlpools' `TickArraySequenceInvalidIndex`; Crema's `NextTickNotFound`). A swap at a price holds
  // its limit a tick inside its window's last safe tick, so an order with a limit at three times the
  // pool's price and the input to reach it stops there, its pool's price exactly the window's bound.
  // Byreal's fixture pool runs out of compute units walking its own ticks before it reaches its
  // window with no stop (below, with the one the command works out), and stops at its window in the
  // cell for the price's own array below. PancakeSwap's has its own cell, after this one.
  it.each(["RaydiumClmm", "StabbleClmm", "Cropper", "Defituna", "Crema"])(
    "%s: a limit far past its window stops a tick inside it, where the cook used to fail",
    async (venue) => {
      const entry = VENUES.find((one) => one.venue === venue)!;
      const base = await orderFor(entry);
      const paysA = key(USDC) < key(base.buy);
      const order = {
        ...base,
        priceLimit: (allIn(base.pool, paysA) * 3n) / 1n,
        amountIn: 10_000_000_000n * 10n ** 6n,
      };
      const bound = windowBound(order.pool, paysA);
      const own = ownLimit(order.pool, order.priceLimit, paysA);
      expect(paysA ? own < bound : own > bound).toBe(true);
      const outcome = succeeded(await cook(compiled(lower(venue)), order));
      expect(outcome.received).toBeGreaterThan(0n);
      expect(outcome.price).toBe(bound);
    },
    120_000,
  );

  // PancakeSwap's fixture pool walks its whole window of three arrays in about 1,395,000 compute
  // units when the Kitchen finds the Pot address's bump on its first try. It searches for that bump
  // twice in every cook, each further try costing 1,500 units, and the harness draws the Pot's owner
  // at random: about one run in four takes three tries or more and runs past the cook's 1,400,000.
  // So its far limit is cooked on a window of two of those arrays (the third place one behind the
  // price), about 829,000 units at best: the same path, the limit held a tick inside the window's
  // edge, with room to spare.
  it("PancakeswapClmm: a limit far past a window of two arrays stops a tick inside it", async () => {
    const entry = VENUES.find((one) => one.venue === "PancakeswapClmm")!;
    const base = await orderFor(entry);
    const p = base.pool;
    const paysA = key(USDC) < key(base.buy);
    const [walk, behind] = paysA ? [p.payA, p.payB] : [p.payB, p.payA];
    const ticks = [walk[0]!, walk[1]!, behind[1]!];
    const order = {
      ...base,
      priceLimit: allIn(p, paysA) * 3n,
      amountIn: 10_000_000_000n * 10n ** 6n,
      ticks,
    };
    const bound = windowBound(p, paysA, ticks);
    const own = ownLimit(p, order.priceLimit, paysA);
    expect(paysA ? own < bound : own > bound).toBe(true);
    const outcome = succeeded(await cook(compiled(lower("PancakeswapClmm")), order));
    expect(outcome.received).toBeGreaterThan(0n);
    expect(outcome.price).toBe(bound);
  }, 120_000);

  /** A pool's account as the last cook left it. */
  const poolData = (p: Pool): Uint8Array => {
    const account = harness.svm.getAccount(p.pool);
    if (!account.exists) throw new Error(`pool ${p.pool} is gone`);
    return account.data;
  };
  /**
   * A swap's pool as the command reads it for its stop: the accounts as the cook has them, the
   * order's edits applied, and the direction the pool's own: Crema keeps its pair in its own order,
   * so paying its token A the price falls, whichever key that is.
   */
  const poolOf = (order: Order): SvmStopPool => {
    const p = order.pool;
    const paysA =
      p.venue === "crema"
        ? cremaFrame(BYTES.get(p.pool)!).tokenA === order.pay
        : key(order.pay) < key(order.buy);
    const layout = (
      {
        "raydium-clmm": "raydium",
        "pancakeswap-clmm": "raydium",
        byreal: "raydium",
        "stabble-clmm": "raydium",
        "orca-whirlpool": "whirlpool",
        cropper: "whirlpool",
        defituna: "defituna",
        crema: "crema",
      } as const
    )[p.venue as "byreal"];
    const edits = [...(order.edit === undefined ? [] : [order.edit]), ...(order.edits ?? [])];
    const bytesOf = (at: Address): Uint8Array | undefined => {
      const data = BYTES.get(at);
      if (data === undefined) return undefined;
      const edited = new Uint8Array(data);
      for (const edit of edits) if (edit.address === at) edited.set(edit.bytes, edit.offset);
      return edited;
    };
    return {
      name: "stop",
      program: p.program,
      layout,
      pool: bytesOf(p.pool)!,
      fee: LAYOUT[p.venue]!.fee(p),
      arrays: (order.ticks ?? (paysA ? p.payA : p.payB)).map((at) => bytesOf(at)),
      paysA,
      priceLimit: order.priceLimit,
    };
  };

  it("pins a pool idle at build time even if its price moves back before the cook", async () => {
    const p = pool("orca-whirlpool-sol-usdc");
    const order: Order = {
      pool: p,
      pay: USDC,
      buy: WSOL,
      amountIn: 10_000_000_000n * 10n ** 6n,
      priceLimit: (allIn(p, false) * 13000n) / 10000n,
    };
    const live = poolOf(order);
    const tick = svmTickAtSqrtPrice(svmOwnLimit(order.priceLimit, live.fee, false)) + 2;
    const idle = poolOf({
      ...order,
      edits: [
        { address: p.pool, offset: 65, bytes: bytesLe(raydiumSqrtPriceAtTick(tick), 16) },
        { address: p.pool, offset: 81, bytes: bytesLe(BigInt(tick), 4) },
      ],
    });
    expect(svmPoolWalk(idle).none).toBe(true);
    expect(ranOut(await cook(compiled("orcaWhirlpool"), order))).toBe(true);
    const plan = svmAllocateStops([{ name: "orca", pool: idle, runs: 1 }]);
    const stop = plan.stops[0]!.stop;
    const { swap, router } = await besides(stop === 0n ? "orcaWhirlpool" : "orcaWhirlpoolStopped", {
      ...order,
      stop,
    });
    expect([swap.received, swap.paid, swap.returned, swap.cpi]).toEqual([0n, 0n, 0n, undefined]);
    expect(router).toBeLessThanOrEqual(SVM_SWAP_PINNED);
  });
  // A pool's stop, as the command works it out for a cook of this one swap: the venues' share of the
  // cook's compute units, by the cost table, with nothing else to share it with.
  const stopOf = (order: Order): SvmComputeStop =>
    svmComputeStops([poolOf(order)], SVM_COOK_UNITS - SVM_COOK_FIXED - SVM_SWAP_FIXED)[0]!;
  /** The swap's ran out of compute units, as the command tells it: its program, or the engine. */
  const ranOut = (outcome: Outcome): boolean => !outcome.ok && svmRanOutOfUnits(outcome.logs);

  // Pools that cross more initialized ticks on the way to their limit than one cook's compute units
  // pay for: with no stop the whole cook fails, out of units; with the one the command works out
  // they stop a tick inside the first initialized tick their share does not pay to cross, and the
  // cook completes. Orca's SOL/USDC pool at 1.3 times its price, Byreal's at three times.
  it.each([
    ["OrcaWhirlpool", 13000n],
    ["Byreal", 30000n],
  ] as const)(
    "%s: a limit whose walk runs a cook out of compute units completes at the stop the command works out",
    async (venue, times) => {
      const entry = VENUES.find((one) => one.venue === venue)!;
      const base = await orderFor(entry);
      const p = base.pool;
      const paysA = key(USDC) < key(base.buy);
      const order = {
        ...base,
        priceLimit: (allIn(p, paysA) * times) / 10000n,
        amountIn: 10_000_000_000n * 10n ** 6n,
      };
      expect(ranOut(await cook(compiled(lower(venue)), order))).toBe(true);
      const stop = stopOf(order);
      expect(stop.share).toBeLessThan(stop.estimatedUnits);
      const outcome = succeeded(
        await cook(compiled(`${lower(venue)}Stopped`), { ...order, stop: stop.stop }),
      );
      expect(outcome.received).toBeGreaterThan(0n);
      // Its price ends a tick inside the initialized tick it was held short of, past its own.
      const tickAt = p.venue === "orca-whirlpool" ? 81 : 269;
      const tick = i32(BYTES.get(p.pool)!, tickAt);
      const moved = i32(poolData(p), tickAt);
      expect(paysA ? moved >= stop.stopTick! : moved < stop.stopTick!).toBe(true);
      expect(paysA ? moved < tick : moved > tick).toBe(true);
    },
    300_000,
  );

  // The cost table each stop is worked out from (`svm/compute-stops.ts`), held to the venues' own
  // programs: for walks from a few ticks to a few hundred, each walk the command predicts ends where
  // the swap does, crossing the initialized ticks it counts, and its units are at or above what the
  // venue spent, within a tenth. A program upgrade that moves them fails here.
  it.each([
    ["RaydiumClmm", [10003n, 10030n, 10060n, 10100n]],
    ["PancakeswapClmm", [10003n, 10030n, 10300n, 10500n]],
    ["Byreal", [10003n, 10100n, 10500n, 11000n, 13000n]],
    ["StabbleClmm", [10003n, 10100n]],
    ["OrcaWhirlpool", [10003n, 10030n, 10100n, 10300n]],
    ["Cropper", [10003n, 10030n, 10500n]],
    ["Defituna", [10003n, 10300n, 10500n, 11000n]],
    ["Crema", [10003n, 10700n, 11000n, 12000n, 15000n, 20000n]],
  ] as const)(
    "%s: the cost table holds to its program",
    async (venue, multiples) => {
      const entry = VENUES.find((one) => one.venue === venue)!;
      const base = await orderFor(entry);
      const p = base.pool;
      const paysA = key(USDC) < key(base.buy);
      const cost = SVM_SWAP_COSTS[p.program]!;
      const tickAt =
        { "orca-whirlpool": 81, cropper: 81, defituna: 183, crema: 206 }[p.venue as "crema"] ?? 269;
      for (const times of multiples) {
        const order = {
          ...base,
          priceLimit: (allIn(p, paysA) * times) / 10000n,
          amountIn: 10_000_000_000n * 10n ** 6n,
        };
        // A walk that fits: no stop, the plain swap, but for one that walks on into its furthest
        // tick array, which its Stopped form runs with its deep tick alone.
        const walk = svmPoolWalk(poolOf(order));
        const stop = stopOf(order);
        expect([times, stop.stopTick, stop.skipped]).toEqual([times, undefined, undefined]);
        const fn = stop.stop === 0n ? lower(venue) : `${lower(venue)}Stopped`;
        const outcome = succeeded(await cook(compiled(fn), { ...order, stop: stop.stop }));
        const ended = i32(poolData(p), tickAt);
        expect([times, ended]).toEqual([times, walk.limitTick]);
        const estimate = cost.base + cost.tick * walk.crossed.length;
        expect(estimate).toBeGreaterThanOrEqual(outcome.venueUnits!);
        expect(estimate * 10).toBeLessThanOrEqual(outcome.venueUnits! * 11);
        // What it buys, as the walk's liquidity at each stretch says, within a thousandth, and a
        // hundredth on Raydium's code, whose ticks may also hold limit orders the walk fills: the
        // order the pools are given in reads it.
        const gap = walk.output - outcome.received;
        const within = p.venue === "orca-whirlpool" || p.venue === "crema" ? 1000n : 100n;
        expect((gap < 0n ? -gap : gap) * within).toBeLessThanOrEqual(walk.output);
      }
    },
    300_000,
  );

  // Paying the lower-key token the price falls to its own limit's sqrt price. An initialized tick
  // just below that limit is never reached, so never crossed, and the walk's last stretch buys the
  // token the swap pays out. Orca's SOL/USDC pool sold into at two limits a hair apart, both just
  // above the initialized tick -21400: the walk buys what each swap does, the farther limit more,
  // and that one ranks first at the same units.
  it("OrcaWhirlpool: a falling walk ends at its own limit, short of the tick it lies above", async () => {
    const p = pool("orca-whirlpool-sol-usdc");
    const orders = [8501716531025289579n, 8501291477077584537n].map((priceLimit): Order => ({
      pool: p,
      pay: WSOL,
      buy: USDC,
      amountIn: 100_000n * 10n ** 9n,
      priceLimit,
    }));
    const walks = orders.map((order) => svmPoolWalk(poolOf(order)));
    const received: bigint[] = [];
    for (const [i, order] of orders.entries()) {
      const walk = walks[i]!;
      expect(walk.crossed).not.toContain(-21400);
      const outcome = succeeded(await cook(compiled("orcaWhirlpool"), order));
      expect(i32(poolData(p), 81)).toBe(walk.limitTick);
      const gap = walk.output - outcome.received;
      expect((gap < 0n ? -gap : gap) * 1000n).toBeLessThanOrEqual(walk.output);
      received.push(outcome.received);
    }
    expect(received[0]! > received[1]!).toBe(true);
    expect(walks[0]!.output > walks[1]!.output).toBe(true);
    const [far, near] = svmComputeStops(
      orders.map((order, i) => ({ ...poolOf(order), name: `limit ${i}` })),
      SVM_COOK_UNITS - SVM_COOK_FIXED - 2 * SVM_SWAP_FIXED,
    );
    expect([far!.estimatedUnits, far!.rank, near!.rank]).toEqual([near!.estimatedUnits, 0, 1]);
  }, 120_000);

  // The Stopped form's own checks: a pool whose price has moved further from its stop than the
  // start bound the stop carries (from bit 192) is skipped, moving nothing, so a held swap crosses no
  // more than its stop allowed for, and a bound past every tick the walk's way (`svmSkipStop`) skips
  // it whatever its price, paying either token. Where the price has not moved past, it trades as the
  // plain swap would to the same limit.
  it.each(["RaydiumClmm", "PancakeswapClmm", "OrcaWhirlpool", "Cropper", "Defituna", "Crema"])(
    "%s: the Stopped form skips for a skip stop either way, and for a price past its start bound",
    async (venue) => {
      const entry = VENUES.find((one) => one.venue === venue)!;
      const order = await orderFor(entry);
      const p = order.pool;
      const paysA = key(USDC) < key(order.buy);
      const program = compiled(`${lower(venue)}Stopped`);
      const back: Order = {
        ...order,
        pay: order.buy,
        buy: order.pay,
        amountIn: 10n * 10n ** 9n,
        priceLimit: (allIn(p, !paysA) * 10003n) / 10000n,
      };
      for (const [one, lowerKey] of [
        [order, paysA],
        [back, !paysA],
      ] as const) {
        expect(succeeded(await cook(program, { ...one, stop: 0n })).received).toBeGreaterThan(0n);
        const skip = succeeded(await cook(program, { ...one, stop: svmSkipStop(lowerKey) }));
        expect([skip.received, skip.paid, skip.returned]).toEqual([0n, 0n, 0n]);
      }
      const tickAt =
        { "orca-whirlpool": 81, cropper: 81, defituna: 183, crema: 206 }[p.venue as "crema"] ?? 269;
      const tick = BigInt(i32(BYTES.get(p.pool)!, tickAt)) + (1n << 31n);
      // The price as it lies: inside the bound, and one tick past it, the way the walk goes.
      const bound = (from: bigint) => order.priceLimit | (from << 192n);
      const passed = succeeded(
        await cook(program, { ...order, stop: bound(paysA ? tick + 1n : tick - 1n) }),
      );
      expect(passed.received).toBeGreaterThan(0n);
      const moved = succeeded(
        await cook(program, { ...order, stop: bound(paysA ? tick - 1n : tick + 1n) }),
      );
      expect([moved.received, moved.paid]).toEqual([0n, 0n]);
      // The bound unset (0 in its bits): the limit alone, as the plain swap trades to it.
      const plain = succeeded(await cook(compiled(lower(venue)), order));
      const unbounded = succeeded(await cook(program, { ...order, stop: order.priceLimit }));
      expect(unbounded.received).toBe(plain.received);
    },
    300_000,
  );

  // Crema's window is wide: tick spacing 50, arrays of 3,200 ticks, its edge about 6,300 ticks from
  // the price. The limit is held a tick inside that edge, within a millionth of its exact sqrt price
  // and never past it.
  it("Crema: a limit far past its wide window is held within a millionth of its edge", async () => {
    const entry = VENUES.find((one) => one.venue === "Crema")!;
    const base = await orderFor(entry);
    const p = base.pool;
    const paysA = key(USDC) < key(base.buy);
    const data = BYTES.get(p.pool)!;
    const tick = new DataView(data.buffer, data.byteOffset).getInt32(206, true);
    const price = le(data, 190, 16);
    const stop = windowStop(p, paysA)!;
    expect(Math.abs(stop - tick)).toBeGreaterThan(6000);
    // A tick inside the stop, less the part of a tick the price may lie past its own.
    const exact = paysA
      ? (price * raydiumSqrtPriceAtTick(tick)) / raydiumSqrtPriceAtTick(stop + 1)
      : (price * raydiumSqrtPriceAtTick(stop - 2)) / raydiumSqrtPriceAtTick(tick);
    const bound = windowBound(p, paysA);
    expect(paysA ? bound >= exact : bound <= exact).toBe(true);
    const gap = paysA ? bound - exact : exact - bound;
    expect(gap * 1_000_000n).toBeLessThan(exact);
    const order = {
      ...base,
      priceLimit: allIn(p, paysA) * 3n,
      amountIn: 10_000_000_000n * 10n ** 6n,
    };
    const outcome = succeeded(await cook(compiled(lower("Crema")), order));
    expect(outcome.price).toBe(bound);
  }, 120_000);

  // Where the furthest array a slot gives that way is the one holding the price, the window ends at
  // its last initialized tick that way, read from a fixed array (Raydium's) or a dynamic one
  // (Byreal's): the slot here is that array and two from behind the price.
  it.each(["RaydiumClmm", "Byreal"])(
    "%s: a slot of the price's own array stops at its last initialized tick",
    async (venue) => {
      const entry = VENUES.find((one) => one.venue === venue)!;
      const base = await orderFor(entry);
      const p = base.pool;
      const paysA = key(USDC) < key(base.buy);
      const [walk, behind] = paysA ? [p.payA, p.payB] : [p.payB, p.payA];
      const ticks = [walk[0]!, behind[1]!, behind[2]!];
      const order = {
        ...base,
        priceLimit: allIn(p, paysA) * 3n,
        amountIn: 10_000_000_000n * 10n ** 6n,
        ticks,
      };
      const bound = windowBound(p, paysA, ticks);
      expect(bound).not.toBe(le(BYTES.get(p.pool)!, LAYOUT[p.venue]!.price, 16));
      const outcome = succeeded(await cook(compiled(lower(venue)), order));
      expect(outcome.received).toBeGreaterThan(0n);
      expect(outcome.price).toBe(bound);
    },
    120_000,
  );

  // Crema refuses a tick array its map does not mark, so a slot names fewer by the System program,
  // and the swap at a price passes only the arrays before it.
  it("Crema: a slot of one tick array passes one", async () => {
    const order: Order = {
      ...(await orderFor(VENUES.find((v) => v.venue === "Crema")!)),
      amountIn: 10n * 10n ** 6n,
    };
    const all = succeeded(await cook(compiled("crema"), order));
    expect(all.received).toBeGreaterThan(0n);
    const first = (key(order.pay) < key(order.buy) ? order.pool.payA : order.pool.payB)[0]!;
    const one = succeeded(
      await cook(compiled("crema"), { ...order, ticks: [first, SYSTEM, SYSTEM] }),
    );
    expect([one.returned, one.received, one.paid]).toEqual([all.returned, all.received, all.paid]);
  }, 120_000);

  // Raydium's code and Crema walk on into the furthest tick array their slot gives, past where their
  // window ends, with the stop the command works out (`svm/compute-stops.ts`): its deep tick, that
  // array's last initialized tick that way, which the Stopped form reads in the array at the offsets
  // the command read it at, and checks there. The plain swap stops where that array begins; the
  // Stopped form ends a tick inside the deep tick, as the router holds a limit to any edge, past the
  // plain swap's price and having bought more. Each walks its whole way within one cook's units: on
  // fixed arrays (Raydium's, PancakeSwap's, Stabble's), dynamic ones (Byreal's) and Crema's. `near`
  // gives the slot the price's own array, the next one that way and one behind the price.
  const DEEP = [
    { venue: "RaydiumClmm", paysOther: false, near: true },
    { venue: "PancakeswapClmm", paysOther: true, near: true },
    { venue: "Byreal", paysOther: true, near: true },
    { venue: "StabbleClmm", paysOther: false, near: false },
    { venue: "Crema", paysOther: false, near: false },
  ];
  const deepOrder = async ({ venue, paysOther, near }: (typeof DEEP)[number]) => {
    const base = await orderFor(VENUES.find((one) => one.venue === venue)!);
    const p = base.pool;
    const [pay, buy] = paysOther ? [base.buy, base.pay] : [base.pay, base.buy];
    const paysA = key(pay) < key(buy);
    const [walk, behind] = paysA ? [p.payA, p.payB] : [p.payB, p.payA];
    const ticks = near ? [walk[0]!, walk[1]!, behind[1]!] : [...walk];
    const order: Order = {
      ...base,
      pay,
      buy,
      priceLimit: allIn(p, paysA) * 3n,
      amountIn: 10_000_000_000n * 10n ** 6n,
      ticks,
    };
    const stop = stopOf(order);
    return { order, p, paysA, ticks, stop, deep: stop.deepTick! };
  };
  /** A tick as the router reads it, its sign bit flipped, in the stop's deep bits. */
  const deepStop = (tick: number): bigint => (BigInt(tick) + (1n << 31n)) << 224n;
  /** Where `deep`'s state lies in the slot's arrays: the array, the tick's index, and its first byte
   *  that says it is initialized (Raydium's gross liquidity, Crema's flag). */
  const stateOf = (p: Pool, ticks: readonly Address[], deep: number) => {
    const pool = BYTES.get(p.pool)!;
    if (p.venue === "crema") {
      const spacing = Number(le(pool, 168, 2));
      const passed = ticks.filter((at) => at !== SYSTEM);
      const address = passed[passed.length - 1]!;
      const array = BYTES.get(address)!;
      const start = -443636 + (443636 % spacing) + Number(le(array, 8, 2)) * 64 * spacing;
      const flag = 44 + ((deep - start) / spacing) * 133;
      return { address, index: flag + 1, initialized: { at: flag, width: 1 } };
    }
    const spacing = Number(le(pool, 235, 2));
    for (const address of ticks) {
      const array = BYTES.get(address);
      const start = array === undefined ? NaN : i32(array, 40);
      if (!(deep >= start && deep < start + 60 * spacing)) continue;
      const offset = (deep - start) / spacing;
      const fixed = Buffer.from(array!.subarray(0, 8)).toString("hex") === "c09b55cd31f9812a";
      const index = fixed ? 44 + offset * 168 : 216 + (array![48 + offset]! - 1) * 168;
      return { address, index, initialized: { at: index + 20, width: 16 } };
    }
    throw new Error(`no array of the slot holds ${deep}`);
  };

  it.each(DEEP)(
    "$venue: a deep tick walks on into the furthest tick array, a tick inside it",
    async (entry) => {
      const { order, p, paysA, ticks, stop, deep } = await deepOrder(entry);
      // Its whole walk within the cook's units: no limit held, its deep tick alone, past the window.
      expect([stop.stopTick, stop.skipped, String(stop.stop)]).toEqual([
        undefined,
        undefined,
        String(deepStop(deep)),
      ]);
      const window = windowStop(p, paysA, ticks)!;
      expect(paysA ? deep < window : deep > window).toBe(true);
      const plain = succeeded(await cook(compiled(lower(entry.venue)), order));
      expect(String(plain.price)).toBe(String(windowBound(p, paysA, ticks)));
      const deeper = succeeded(
        await cook(compiled(`${lower(entry.venue)}Stopped`), { ...order, stop: stop.stop }),
      );
      expect(String(deeper.price)).toBe(String(windowBound(p, paysA, ticks, deep)));
      expect(deeper.received > plain.received).toBe(true);
    },
    300_000,
  );

  // A walk held inside the furthest array: Raydium's SOL/USDC pool bought with USDC at 3% past its
  // price, on its own slot, crosses more initialized ticks than one cook pays for. The command holds
  // it a tick inside -21264, which lies in the furthest array, past the window's -21300, and its stop
  // carries that array's deep tick, -21241, beside the held limit. The plain swap ends where the
  // window holds it; the Stopped form walks on past the window and stops a tick inside its hold,
  // buying more; the same stop with its deep bits cleared is held to the window again, exactly the
  // plain swap.
  it("RaydiumClmm: a stop held inside the furthest tick array walks on to it with its deep tick", async () => {
    const base = await orderFor(VENUES.find((one) => one.venue === "RaydiumClmm")!);
    const p = base.pool;
    const paysA = key(USDC) < key(base.buy);
    const order = {
      ...base,
      priceLimit: (allIn(p, paysA) * 10300n) / 10000n,
      amountIn: 10_000_000_000n * 10n ** 6n,
    };
    const stop = stopOf(order);
    expect([paysA, windowStop(p, paysA), stop.stopTick, stop.deepTick]).toEqual([
      false,
      -21300,
      -21264,
      -21241,
    ]);
    const plain = succeeded(await cook(compiled("raydiumClmm"), order));
    expect([i32(poolData(p), 269), String(plain.received)]).toEqual([-21302, "1856011235642"]);
    const held = succeeded(
      await cook(compiled("raydiumClmmStopped"), { ...order, stop: stop.stop }),
    );
    expect([i32(poolData(p), 269), String(held.received)]).toEqual([-21266, "2688958699985"]);
    const window = succeeded(
      await cook(compiled("raydiumClmmStopped"), {
        ...order,
        stop: stop.stop & ((1n << 224n) - 1n),
      }),
    );
    expect([i32(poolData(p), 269), String(window.received), String(window.price)]).toEqual([
      -21302,
      String(plain.received),
      String(plain.price),
    ]);
  }, 300_000);

  // The deep tick read where the command read it: a place in its array that holds another tick means
  // the array is not laid out as the Stopped form reads it, and the cook reverts, naming it, rather
  // than walk on a guess; a tick no longer initialized there leaves the window where it was; and a
  // tick no array of the slot holds reverts. On a fixed array (Raydium's), a dynamic one (Byreal's)
  // and Crema's.
  it.each(DEEP.filter((one) => ["RaydiumClmm", "Byreal", "Crema"].includes(one.venue)))(
    "$venue: a deep tick its array does not hold as read reverts, one no longer initialized is not walked to",
    async (entry) => {
      const { order, p, paysA, ticks, stop, deep } = await deepOrder(entry);
      const program = compiled(`${lower(entry.venue)}Stopped`);
      const state = stateOf(p, ticks, deep);
      expect(i32(BYTES.get(state.address)!, state.index)).toBe(deep);
      const other = new Uint8Array(4);
      new DataView(other.buffer).setInt32(0, deep + 1, true);
      const layout = entry.venue === "Crema" ? "Crema's" : "Raydium's";
      expect(
        refused(
          await cook(program, {
            ...order,
            stop: stop.stop,
            edit: { address: state.address, offset: state.index, bytes: [...other] },
          }),
        ),
      ).toBe(`deep: the tick array is not laid out as ${layout}`);
      const cleared = succeeded(
        await cook(program, {
          ...order,
          stop: stop.stop,
          edit: {
            address: state.address,
            offset: state.initialized.at,
            bytes: new Array<number>(state.initialized.width).fill(0),
          },
        }),
      );
      expect(String(cleared.price)).toBe(String(windowBound(p, paysA, ticks)));
      const spacing = Number(le(BYTES.get(p.pool)!, entry.venue === "Crema" ? 168 : 235, 2));
      const nowhere = deepStop(paysA ? deep - 1000 * spacing : deep + 1000 * spacing);
      expect(refused(await cook(program, { ...order, stop: nowhere }))).toBe(
        entry.venue === "Crema"
          ? "deep: its tick is not in the slot's last tick array"
          : "deep: no tick array of the slot holds its tick",
      );
    },
    300_000,
  );

  describe("each function skips, having moved nothing", () => {
    const skips: { why: string; fn: string; order: () => Promise<Order>; numbered: boolean }[] = [];
    const add = (
      why: string,
      venues: string[],
      order: (entry: (typeof VENUES)[number]) => Promise<Order>,
      numbered = false,
    ) => {
      for (const venue of venues) {
        const entry = VENUES.find((v) => v.venue === venue)!;
        skips.push({ why, fn: venue, order: () => order(entry), numbered });
      }
    };
    const ALL = VENUES.map((v) => v.venue);
    const CLMM = ALL.filter((v) => v !== "Phoenix");
    add("a missing slot", ALL, async (entry) => ({ ...(await orderFor(entry)), pool: NONE }));
    add("no input", ALL, async (entry) => ({ ...(await orderFor(entry)), amountIn: 0n }));
    add("a pool already past its own limit", CLMM, async (entry) => {
      const order = await orderFor(entry);
      return {
        ...order,
        priceLimit: (allIn(order.pool, key(USDC) < key(order.buy)) * 9990n) / 10000n,
      };
    });
    add("a pool with no liquidity at its price", CLMM, async (entry) => {
      const order = await orderFor(entry);
      const at = LAYOUT[order.pool.venue]!.liquidity;
      return { ...order, edit: { address: order.pool.pool, offset: at, bytes: Array(16).fill(0) } };
    });
    add("swaps switched off", ["RaydiumClmm", "PancakeswapClmm", "StabbleClmm"], async (entry) => {
      const order = await orderFor(entry);
      return { ...order, edit: { address: order.pool.pool, offset: 389, bytes: [16] } };
    });
    add("a Byreal pool's own fee", ["Byreal"], async (entry) => {
      const order = await orderFor(entry);
      return { ...order, edit: { address: order.pool.pool, offset: 393, bytes: [1] } };
    });
    add("an adaptive fee", ["OrcaWhirlpool", "Cropper"], async (entry) => {
      const order = await orderFor(entry);
      const spacing = le(BYTES.get(order.pool.pool)!, 41, 2);
      return {
        ...order,
        edit: { address: order.pool.pool, offset: 43, bytes: [Number(spacing + 1n) & 255, 0] },
      };
    });
    add("a paused pool", ["Crema"], async (entry) => {
      const order = await orderFor(entry);
      return { ...order, edit: { address: order.pool.pool, offset: 747, bytes: [1] } };
    });
    add("a market not open for taking", ["Phoenix"], async (entry) => {
      const order = await orderFor(entry);
      return { ...order, edit: { address: order.pool.pool, offset: 8, bytes: [2] } };
    });
    // The order is placed and fills nothing. The market numbers every order it takes, filled or not
    // (its sequence number, at 272), so that is the one byte the cook writes.
    add(
      "an order book with no offer within the limit",
      ["Phoenix"],
      async (entry) => {
        const order = await orderFor(entry);
        return { ...order, priceLimit: order.priceLimit / 2n };
      },
      true,
    );
    // One atom of USDC buys a few lamports at the pool's price, but the fee, rounded up, takes it:
    // what is left buys nothing, so the pool is not called.
    add("an input too small to buy one unit at the pool's price", CLMM, async (entry) => ({
      ...(await orderFor(entry)),
      amountIn: 1n,
    }));
    // A limit past the order's 64-bit price, both ways: buying at a price no tick reaches, and
    // selling for one so high that no bid could meet it.
    add("a limit too large for an order, buying", ["Phoenix"], async (entry) => ({
      ...(await orderFor(entry)),
      priceLimit: 2n ** 200n,
    }));
    add("a limit too large for an order, selling", ["Phoenix"], async (entry) => ({
      ...(await orderFor(entry)),
      pay: WSOL,
      buy: USDC,
      amountIn: 10n * 10n ** 9n,
      priceLimit: 1n,
    }));
    add("an input smaller than one lot", ["Phoenix"], async (entry) => {
      const order = await orderFor(entry);
      return { ...order, amountIn: le(BYTES.get(order.pool.pool)!, 192, 8) - 1n };
    });

    it.each(skips)(
      "$fn: $why",
      async ({ fn, order: make, numbered }) => {
        const order = await make();
        const outcome = succeeded(await cook(compiled(lower(fn)), order));
        expect({
          returned: outcome.returned,
          received: outcome.received,
          paid: outcome.paid,
          changed: outcome.changed,
        }).toEqual({
          returned: 0n,
          received: 0n,
          paid: 0n,
          // Nothing but the edit, which `restoreVenues` wrote before the cook, and a market's order
          // count.
          changed: [
            ...(order.edit === undefined ? [] : [order.edit.address]),
            ...(numbered ? [order.pool.pool] : []),
          ],
        });
      },
      120_000,
    );
  });

  describe("a swap that ran below its floor reverts", () => {
    it.each(VENUES)(
      "$venue",
      async (entry) => {
        const order = await orderFor(entry);
        const { received } = succeeded(await cook(inline, order));
        const name = lower(entry.venue);
        expect(refused(await cook(compiled(name), { ...order, minOut: received + 1n }))).toBe(
          "below minOut",
        );
        succeeded(await cook(compiled(name), { ...order, minOut: received }));
      },
      120_000,
    );
  });

  // A `priceLimit` of 0 is no limit only in the `…AtLimit` forms. At a price it is a price of
  // nothing: paying the token it is upside down for (the lower-key one on a concentrated-liquidity
  // pool, the base on Phoenix) the limit divides by it and the cook fails; paying the other, the pool
  // is already past it and is skipped, returning 0 having moved nothing, which `minOut` does not catch.
  describe("a priceLimit of 0 fails one way and skips the other", () => {
    it.each(VENUES)(
      "$venue",
      async (entry) => {
        const order = { ...(await orderFor(entry)), priceLimit: 0n, minOut: 1n };
        const back: Order = { ...order, pay: order.buy, buy: order.pay, amountIn: 10n * 10n ** 9n };
        const program = compiled(lower(entry.venue));
        // Phoenix's SOL/USDC market's base, SOL, is its lower-key token too.
        for (const one of [order, back]) {
          const outcome = await cook(program, one);
          if (key(one.pay) < key(one.buy)) {
            if (outcome.ok) throw new Error("the cook succeeded; expected it to fail");
            // The engine's DivisionByZero.
            expect(outcome.logs).toContainEqual(
              expect.stringMatching(/ failed: custom program error: 0x32$/),
            );
          } else {
            const skip = succeeded(outcome);
            expect([skip.returned, skip.received, skip.paid]).toEqual([0n, 0n, 0n]);
          }
        }
      },
      120_000,
    );
  });

  // The estimate lets through the smallest input that buys one unit at the pool's price, and the
  // pool delivers it.
  it.each(VENUES.filter((v) => v.venue !== "Phoenix"))(
    "$venue: two atoms pass the estimate and deliver at least one",
    async (entry) => {
      const order = { ...(await orderFor(entry)), amountIn: 2n };
      const outcome = succeeded(await cook(compiled(lower(entry.venue)), order));
      expect(outcome.paid).toBe(2n);
      expect(outcome.returned).toBe(outcome.received);
      expect(outcome.received).toBeGreaterThan(0n);
    },
    120_000,
  );

  describe("the caller's accounts, refused", () => {
    it("a pool that is not the pair, and a market that is not", async () => {
      const stabble = { ...(await orderFor(VENUES[3]!)), buy: WSOL };
      expect(refused(await cook(compiled("stabbleClmm"), stabble))).toBe("pool is not the pair");
      const phoenix = { ...(await orderFor(VENUES[8]!)), buy: USDT };
      expect(refused(await cook(compiled("phoenix"), phoenix))).toBe("market is not the pair");
    }, 120_000);

    // Each venue's function refuses any pool but its venue's, by the program it would call.
    const REASONS: Record<string, string> = {
      RaydiumClmm: "not a Raydium CLMM pool",
      PancakeswapClmm: "not a PancakeSwap CLMM pool",
      Byreal: "not a Byreal pool",
      StabbleClmm: "not a Stabble CLMM pool",
      OrcaWhirlpool: "not an Orca whirlpool",
      Cropper: "not a Cropper pool",
      Defituna: "not a DefiTuna pool",
      Crema: "not a Crema pool",
      Phoenix: "not a Phoenix market",
    };

    // The authority signs the swap, so the program a slot names must be the venue's own: each
    // venue's function checks its venue's id itself.
    it.each(VENUES)(
      "$venue: a slot naming another program reverts",
      async (entry) => {
        const order = await orderFor(entry);
        const another =
          entry.venue === "RaydiumClmm"
            ? pool("orca-whirlpool-sol-usdc").program
            : pool("raydium-clmm-sol-usdc").program;
        const misnamed = { ...order, pool: { ...order.pool, program: another } };
        expect(refused(await cook(compiled(lower(entry.venue)), misnamed))).toBe(
          REASONS[entry.venue],
        );
      },
      120_000,
    );

    it("another venue's pool, through each venue's function", async () => {
      const orca = await orderFor(VENUES[4]!);
      for (const [venue, reason] of Object.entries(REASONS))
        if (venue !== "OrcaWhirlpool")
          expect(refused(await cook(compiled(lower(venue)), orca))).toBe(reason);
    }, 120_000);

    // A pool no venue here owns is the caller's mistake, never a skip: a Meteora pool under its own
    // program, and an account the System program owns that is not the System program itself, which
    // alone stands for a missing slot.
    it("a pool no venue here owns reverts, through every function", async () => {
      const orca = await orderFor(VENUES[4]!);
      const dlmm = { ...orca, pool: pool("meteora-dlmm-sol-usdc") };
      const nobody = { ...orca, pool: { ...NONE, pool: randomAddress() } };
      for (const order of [dlmm, nobody]) {
        for (const [venue, reason] of Object.entries(REASONS))
          expect(refused(await cook(compiled(lower(venue)), order))).toBe(reason);
      }
    }, 180_000);
  });

  // ---------------------------------------------------------------------------------------------
  // A Crema pool that keeps its pair higher key first
  // ---------------------------------------------------------------------------------------------
  //
  // Crema keeps a pool's pair in the order the pool was created in, so its token A can be the higher
  // key: it is on 14 of mainnet's 27 Crema pools, 6 of them live. Mainnet's USDT/USDC pool, 7MPnn7…,
  // is one: USDT, its token A, is the higher key. Its price is a Q64.64 root of token B per token A,
  // so paying USDT it falls and paying USDC it rises, the other way round from the pair's keys, which
  // every other venue's direction follows. Each Crema function follows the pool's own order, and its
  // slot names only the tick arrays the pool's map marks.
  describe("Crema on a pool that keeps its pair higher key first: mainnet's USDT/USDC", () => {
    const usdtUsdc = pool("crema-usdt-usdc");
    const frame = cremaFrame(BYTES.get(usdtUsdc.pool)!);
    const DIRECTIONS = [
      { name: "paying USDC, its token B (the price rises)", pay: USDC, buy: USDT, paysA: false },
      { name: "paying USDT, its token A (the price falls)", pay: USDT, buy: USDC, paysA: true },
    ] as const;
    type Direction = (typeof DIRECTIONS)[number];
    type CremaFn = "crema" | "cremaStopped" | "cremaAtLimit";
    const FUNCTIONS: readonly CremaFn[] = ["crema", "cremaStopped", "cremaAtLimit"];

    // The pool was read after the fixture's own slot, and Crema refuses a clock before its pool's
    // last reward update.
    beforeAll(() => {
      const read = Math.max(
        manifest.unixTimestamp,
        ...manifest.pools.map((one) => one.unixTimestamp ?? 0),
      );
      const clock = harness.svm.getClock();
      clock.unixTimestamp = BigInt(read) + 60n;
      harness.svm.setClock(clock);
    });

    /** The five tick arrays the fixture holds for the pool, by array index. */
    const ARRAY = new Map(
      [...usdtUsdc.payA, ...usdtUsdc.payB].map(
        (at) => [Number(le(BYTES.get(at)!, 8, 2)), at] as const,
      ),
    );
    /** A slot's tick arrays paying token A or token B: the arrays the pool's map marks, then the System program. */
    const ticksOf = (paysA: boolean) =>
      markedTicks(usdtUsdc, paysA ? usdtUsdc.payA : usdtUsdc.payB);
    /** 20 whole tokens, more than the pool trades inside a limit five basis points past its price. */
    const AMOUNT = 20_000_000n;
    const orderOf = (d: Direction): Order => ({
      pool: usdtUsdc,
      pay: d.pay,
      buy: d.buy,
      amountIn: AMOUNT,
      priceLimit: (allIn(usdtUsdc, d.paysA) * 10005n) / 10000n,
      ticks: ticksOf(d.paysA),
    });
    /** A function's cook, traced: `…AtLimit` takes the limit worked out from the price limit. */
    const run = (fn: CremaFn, d: Direction, change: Partial<Order> = {}): Promise<Outcome> => {
      const order = { ...orderOf(d), ...change };
      return cook(compiled(fn), {
        ...order,
        limit: change.limit ?? sqrtAtCost(order.priceLimit, frame.fee, d.paysA),
        trace: true,
      });
    };
    /** How far below the exact limit a swap at a price may stop: it rounds its roots down. */
    const HAIR = 64n;

    /**
     * The edits that clear the tick-array map's marks for the arrays a walk this way could take (the
     * price's own array and each way on): the SDK then has no array to name for the direction.
     */
    const noMarks = (p: Pool, paysA: boolean): Edit[] => {
      const own = Number(le(BYTES.get(p.payA[0]!)!, 8, 2)); // the price's own array
      const map = BYTES.get(p.extra)!;
      const cleared = new Uint8Array(map);
      for (const index of markedIndices(map)) {
        const at = 8 + (index >> 3);
        if (paysA ? index <= own : index >= own) cleared[at] = cleared[at]! & ~(1 << (index & 7));
      }
      return [...cleared].flatMap((byte, offset) =>
        byte === map[offset] ? [] : [{ address: p.extra, offset, bytes: [byte] }],
      );
    };
    /** The loader `svmPoolSlot` reads the fixture through, with `edits` applied. */
    const loaderWith =
      (edits: readonly Edit[]): OwnedAccountLoader =>
      async (at) => {
        const data = BYTES.get(at);
        if (data === undefined) return null;
        const edited = new Uint8Array(data);
        for (const edit of edits) if (edit.address === at) edited.set(edit.bytes, edit.offset);
        return { data: edited, owner: SNAPSHOT.get(at)!.owner as Address };
      };
    /** The edit that moves a pool's tick, and not its price, to `tick`. */
    const tickAt = (p: Pool, tick: number): Edit => {
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setInt32(0, tick, true);
      return { address: p.pool, offset: 206, bytes: [...bytes] };
    };
    // The sorted SOL/USDC pool keeps its lower key, WSOL, as its token A, so the pair's keys and the
    // pool's own order agree.
    const sorted = pool("crema-sol-usdc");
    const sortedFrame = cremaFrame(BYTES.get(sorted.pool)!);
    const CONTROLS = [
      {
        name: "paying USDC (the price rises)",
        pay: USDC,
        buy: WSOL,
        paysA: false,
        amountIn: 1_000_000n * 10n ** 6n,
        fill: [22_094_785n, 2_677_555n],
      },
      {
        name: "paying WSOL (the price falls)",
        pay: WSOL,
        buy: USDC,
        paysA: true,
        amountIn: 10n * 10n ** 9n,
        fill: [2_671_530n, 22_144_599n],
      },
    ] as const;
    /** A swap through the sorted pool, as the controls fill it: a limit five basis points past its price. */
    const sortedOrder = (c: (typeof CONTROLS)[number]): Order => ({
      pool: sorted,
      pay: c.pay,
      buy: c.buy,
      amountIn: c.amountIn,
      priceLimit: (allIn(sorted, c.paysA) * 10005n) / 10000n,
    });

    it("bounds a real 64-read Crema trade up to the largest limit, with and without a start bound", async () => {
      const last = sorted.payA[2]!;
      const spacing = sortedFrame.spacing;
      const index = Number(le(BYTES.get(last)!, 8, 2));
      const start = -443636 + (443636 % spacing) + index * 64 * spacing;
      const bottom = start + 63 * spacing;
      const tick = bottom + 40;
      const sqrt = raydiumSqrtPriceAtTick(tick);
      const at = (pos: number) => 44 + pos * 133;
      const marked = [...BYTES.get(last)!.subarray(at(59), at(60))];
      marked.splice(
        0,
        21,
        1,
        ...bytesLe(BigInt(bottom), 4),
        ...bytesLe(raydiumSqrtPriceAtTick(bottom), 16),
      );
      const order: Order = {
        ...sortedOrder(CONTROLS[1]),
        ticks: [last, SYSTEM, SYSTEM],
        edits: [
          tickAt(sorted, tick),
          { address: sorted.pool, offset: 190, bytes: bytesLe(sqrt, 16) },
          ...Array.from({ length: 63 }, (_, i) => ({ address: last, offset: at(i), bytes: [0] })),
          { address: last, offset: at(63), bytes: marked },
        ],
      };
      expect(index).toBe(130);
      const costAt = (root: bigint) =>
        (Q128 * E18 * 1_000_000n) / (root * root * (1_000_000n - sortedFrame.fee));
      // Read the real scan's return, not a reimplementation: finding position 63 takes 64 reads.
      const router = routerSource("svm").replace(
        "function cremaStop(",
        "export function cremaStop(",
      );
      const source = svmProgramCalling("cremaStopped")
        .replace(/^import [^\n]+/, 'import { cremaStop } from "./crema-probe.js";')
        .replace(/\n {2}return [^\n]+/, `\n  return cremaStop([${SVM_SLOT.join(", ")}], true);`);
      const probe = compileSauceProgram("solana", source, {
        resolve: (path) =>
          path.includes("crema-probe") ? new TextEncoder().encode(router) : undefined,
      });
      expect(succeeded(await cook(probe, order)).returned).toBe((1n << 31n) + BigInt(bottom));

      const near = (costAt(sqrt) * 10005n) / 10000n;
      const maxStop = (1n << 192n) - 1n;
      const from = ((1n << 31n) + BigInt(tick + SVM_HEADROOM_TICKS * spacing)) << 192n;
      const figures: number[] = [];
      for (const priceLimit of [
        near,
        costAt(raydiumSqrtPriceAtTick(start)),
        near * 3n,
        maxStop,
        (1n << 256n) - 1n,
      ]) {
        const amount = priceLimit === near ? 2_267_227n : 17_672_882n;
        for (const [name, stop] of [
          ["crema", 0n],
          ["cremaStopped", 0n],
          ["cremaStopped", from | (priceLimit > maxStop ? maxStop : priceLimit)],
        ] as const) {
          const result = await besides(name, { ...order, priceLimit, stop });
          expect([result.swap.received, result.swap.returned]).toEqual([amount, amount]);
          expect(result.swap.cpi?.accounts.at(-1)).toBe(last);
          figures.push(result.router);
        }
      }
      holdsBound(SVM_CREMA_SWAP_FIXED, figures, 1.02);
    });

    it("measures the Crema own-limit slot check without changing the shipped router", async () => {
      const router = routerSource("svm");
      const clause = "  if (!ok || slot[6].address == 0) {";
      expect(router.split(clause)).toHaveLength(2);
      const noClause = router.replace(clause, "  if (!ok) {");
      const source = svmProgramCalling("cremaAtLimit").replace(
        '"@sauce/router"',
        '"./crema-probe.js"',
      );
      const compile = (text: string) =>
        compileSauceProgram("solana", source, {
          resolve: (path) =>
            path.includes("crema-probe") ? new TextEncoder().encode(text) : undefined,
        });
      const original = compile(router);
      const trimmed = compile(noClause);
      expect(original.bytecode).toEqual(compiled("cremaAtLimit").bytecode);
      for (const c of CONTROLS) {
        for (const fill of [true, false]) {
          const order = sortedOrder(c);
          const price = fill ? order.priceLimit : (allIn(sorted, c.paysA) * 9990n) / 10000n;
          const args = {
            ...order,
            limit: sqrtAtCost(price, sortedFrame.fee, c.paysA),
            trace: true,
          };
          const swap = succeeded(await cook(original, args));
          const less = succeeded(await cook(trimmed, args));
          expect([swap.received, swap.paid]).toEqual([less.received, less.paid]);
          expect(swap.units!).toBeGreaterThan(less.units!);
        }
      }
    });

    it("keeps USDT, the higher key, as its token A, and its map marks two of the five arrays", () => {
      expect([frame.tokenA, frame.tokenB]).toEqual([USDT, USDC]);
      expect(key(frame.tokenA) > key(frame.tokenB)).toBe(true);
      // Paying token A the walk goes down: the window names the price's own array, 3465, and the
      // two below it; paying token B, the price's own and the two above.
      expect(
        [usdtUsdc.payA, usdtUsdc.payB].map((window) =>
          window.map((at) => Number(le(BYTES.get(at)!, 8, 2))),
        ),
      ).toEqual([
        [3465, 3464, 3463],
        [3465, 3466, 3467],
      ]);
      // The map marks 3465 and 3466 alone. The price, at tick -17, is in 3465, whose one
      // initialized tick is -22; 3466 holds 18 and 26; the three arrays it does not mark exist and
      // hold none.
      expect(markedIndices(BYTES.get(usdtUsdc.extra)!)).toEqual([3465, 3466]);
      expect(frame.tick).toBe(-17);
      expect(
        [3463, 3464, 3465, 3466, 3467].map((index) =>
          initializedTicks(BYTES.get(ARRAY.get(index)!)!, frame.spacing),
        ),
      ).toEqual([[], [], [-22], [18, 26], []]);
      expect([ticksOf(true), ticksOf(false)]).toEqual([
        [ARRAY.get(3465), SYSTEM, SYSTEM],
        [ARRAY.get(3465), ARRAY.get(3466), SYSTEM],
      ]);
    });

    // Each function trades the pool both ways. The limit is worked out in `crema-order.ts` from the
    // pool's own price and fee, never from the router's arithmetic or the instruction it sends: a
    // swap ends where the next unit would cost no more than `priceLimit` (the price is the pool's
    // after the cook), and the whole swap's average cost is held to it too.
    describe.each(DIRECTIONS)("$name", (d) => {
      it.each(FUNCTIONS)(
        "%s fills, no unit costing more than the limit",
        async (fn) => {
          const order = orderOf(d);
          const outcome = succeeded(await run(fn, d));
          expect(outcome.received).toBeGreaterThan(0n);
          expect(outcome.returned).toBe(outcome.received);
          expect(outcome.paid).toBeLessThan(order.amountIn); // the rest stays in the paying account
          expect(marginalCost(outcome.price!, frame.fee, d.paysA)).toBeLessThanOrEqual(
            order.priceLimit,
          );
          expect(outcome.paid * E18).toBeLessThanOrEqual(order.priceLimit * outcome.received);
        },
        120_000,
      );
    });

    it("paying USDC, the swap at a price reaches the limit to a hair, and the one at the pool's own limit exactly", async () => {
      const d = DIRECTIONS[0];
      const exact = sqrtAtCost(orderOf(d).priceLimit, frame.fee, d.paysA);
      const priced = succeeded(await run("crema", d));
      const stopped = succeeded(await run("cremaStopped", d));
      const atLimit = succeeded(await run("cremaAtLimit", d));
      expect(atLimit.price).toBe(exact);
      for (const outcome of [priced, stopped]) {
        expect(outcome.price! <= exact).toBe(true);
        expect(exact - outcome.price!).toBeLessThan(HAIR);
      }
      expect(stopped.price).toBe(priced.price);
      expect([priced.received, priced.paid]).toEqual([984_404n, 983_084n]);
      expect([stopped.received, stopped.paid]).toEqual([984_404n, 983_084n]);
      expect([atLimit.received, atLimit.paid]).toEqual([984_404n, 983_084n]);
    }, 120_000);

    // Paying USDT the price falls to the limit's tick, -22, which is the initialized tick of the
    // pool's own array and the last of the window: below it Crema's program finds no next tick in
    // the arrays the slot holds, and fails the transaction. A swap at a price is held a tick inside
    // that edge, at tick -21, and fills 786,367 USDC; the pool's own limit is taken as it is given,
    // at tick -22 (above the initialized tick's price, which it does not cross), and fills
    // 982,738. The price limit is not what stops the first.
    it("paying USDT, the swap at a price is held a tick inside the window's last initialized tick, the pool's own limit is taken raw", async () => {
      const d = DIRECTIONS[1];
      const order = orderOf(d);
      const [last] = initializedTicks(BYTES.get(ARRAY.get(3465)!)!, frame.spacing);
      expect(last).toBe(-22);
      const exact = sqrtAtCost(order.priceLimit, frame.fee, d.paysA);
      const priced = succeeded(await run("crema", d));
      expect(priced.received).toBeGreaterThan(0n);
      expect(i32(poolData(usdtUsdc), 206)).toBe(last! + 1);
      expect(priced.price! > exact).toBe(true); // not past the limit: short of it
      expect([priced.received, priced.paid]).toEqual([786_367n, 787_938n]);
      const stopped = succeeded(await run("cremaStopped", d));
      expect([stopped.received, stopped.paid, stopped.price]).toEqual([
        priced.received,
        priced.paid,
        priced.price,
      ]);
      const atLimit = succeeded(await run("cremaAtLimit", d));
      expect(i32(poolData(usdtUsdc), 206)).toBe(last);
      expect(atLimit.price).toBe(exact);
      expect([atLimit.received, atLimit.paid]).toEqual([982_738n, 984_750n]);
    }, 120_000);

    // A limit two basis points past the price, paying USDT, falls inside the window: it is the limit
    // that stops the swap, at a tick above the window's edge, to a hair of the exact limit, and the
    // last unit it buys costs no more than `priceLimit`, fee paid. A limit taken wrongly paying
    // token A (halved, say) runs the swap on to the window's edge instead.
    it("paying USDT, a limit inside the window is what stops the swap, and the swap costs no more than it", async () => {
      const d = DIRECTIONS[1];
      const priceLimit = (allIn(usdtUsdc, d.paysA) * 10002n) / 10000n;
      const exact = sqrtAtCost(priceLimit, frame.fee, d.paysA);
      const [last] = initializedTicks(BYTES.get(ARRAY.get(3465)!)!, frame.spacing);
      for (const fn of ["crema", "cremaStopped"] as const) {
        const outcome = succeeded(await run(fn, d, { priceLimit }));
        expect(outcome.received).toBeGreaterThan(0n);
        expect(outcome.paid).toBeLessThan(AMOUNT); // stopped by the limit, with input left
        expect(i32(poolData(usdtUsdc), 206)).toBeGreaterThan(last! + 1); // short of the window's edge
        const away = outcome.price! > exact ? outcome.price! - exact : exact - outcome.price!;
        expect(away).toBeLessThan(HAIR);
        expect(outcome.paid * E18).toBeLessThanOrEqual(priceLimit * outcome.received!);
      }
    }, 120_000);

    // The same instruction: what the function sends Crema's program is what `cremaCpi` sends for the
    // pool's own direction, the same amount and the same limit, the same data and the same accounts
    // (the Pot's token accounts told apart by their place).
    /** `cremaCpi` programs, by the number of accounts they list. */
    const cpiPrograms = new Map<number, Compiled>();
    const compiledCpi = (accounts: number): Compiled => {
      let program = cpiPrograms.get(accounts);
      if (program === undefined) {
        program = compileSauceProgram("solana", svmProgramCalling("cremaCpi", accounts));
        cpiPrograms.set(accounts, program);
      }
      return program;
    };
    /** `cremaCpi`'s accounts in Crema's own order, each with the role the swap gives it: the
     *  config, the pool, mints A and B, the Pot's account of each, vaults A and B, the tick-array
     *  map, the authority, SPL Token, then the tick arrays. */
    const cpiAccounts =
      (d: Direction, ticks: readonly Address[]) =>
      (own: { source: Address; recipient: Address }): Record<string, Meta> => {
        const w = AccountRole.WRITABLE;
        const r = AccountRole.READONLY;
        const accountOf = (mint: Address): Address => (mint === d.pay ? own.source : own.recipient);
        const list: [Address, AccountRole][] = [
          [usdtUsdc.config, r],
          [usdtUsdc.pool, w],
          [frame.tokenA, r],
          [frame.tokenB, r],
          [accountOf(frame.tokenA), w],
          [accountOf(frame.tokenB), w],
          [usdtUsdc.vaultA, w],
          [usdtUsdc.vaultB, w],
          [usdtUsdc.extra, w],
          [harness.pot, r],
          [TOKEN, r],
          ...ticks.filter((at) => at !== SYSTEM).map((at): [Address, AccountRole] => [at, w]),
        ];
        return {
          program: { address: usdtUsdc.program, role: r },
          ...Object.fromEntries(list.map(([address, role], i) => [`a${i}`, { address, role }])),
        };
      };
    /** A cook's instruction to Crema, the Pot's two token accounts named by their place. */
    const told = (outcome: Extract<Outcome, { ok: true }>) => ({
      data: outcome.cpi!.data,
      accounts: outcome.cpi!.accounts.map((at) =>
        at === outcome.source
          ? "the Pot's paying account"
          : at === outcome.recipient
            ? "the Pot's receiving account"
            : at,
      ),
    });

    it.each(DIRECTIONS)(
      "$name: crema sends the instruction cremaCpi sends",
      async (d) => {
        const order = orderOf(d);
        const sent = succeeded(await run("crema", d));
        expect(sent.received).toBeGreaterThan(0n);
        // Crema's `swap`: its discriminator, a_to_b and by_amount_in, the amount and the least out
        // (two u64s), then the sqrt price limit (a u128).
        const data = Buffer.from(sent.cpi!.data, "hex");
        expect(data).toHaveLength(42);
        expect(data.subarray(0, 8).toString("hex")).toBe("f8c69e91e17587c8");
        expect([data[8], data[9]]).toEqual([d.paysA ? 1 : 0, 1]);
        expect([le(data, 10, 8), le(data, 18, 8)]).toEqual([order.amountIn, 0n]);
        const direct = succeeded(
          await cook(compiledCpi(11 + order.ticks!.filter((at) => at !== SYSTEM).length), {
            ...order,
            limit: le(data, 26, 16),
            aToB: d.paysA,
            accounts: cpiAccounts(d, order.ticks!),
            trace: true,
          }),
        );
        expect(told(direct)).toEqual(told(sent));
        expect([direct.paid, direct.received]).toEqual([sent.paid, sent.received]);
        expect(direct.returned).toBe(sent.paid); // `cremaCpi` returns what the paying account paid
      },
      120_000,
    );

    // A swap that does not run returns 0 having moved nothing, as every other function's does: an
    // input too small to buy one unit, a pool already past its limit, and a pool with no liquidity;
    // and one that ran below its floor reverts. Each is shown against the swap that fills, so a 0
    // is the skip's.
    describe.each(DIRECTIONS)("$name", (d) => {
      const emptied = {
        address: usdtUsdc.pool,
        offset: LAYOUT.crema!.liquidity,
        bytes: Array<number>(16).fill(0),
      };
      const SKIPS: [string, Partial<Order>][] = [
        ["an input too small to buy one unit", { amountIn: 1n }],
        [
          "a pool already past its limit",
          { priceLimit: (allIn(usdtUsdc, d.paysA) * 9990n) / 10000n },
        ],
        ["a pool with no liquidity at its price", { edit: emptied }],
      ];
      it.each(SKIPS.flatMap(([why, change]) => FUNCTIONS.map((fn) => [fn, why, change] as const)))(
        "%s: %s returns 0",
        async (fn, _why, change) => {
          expect(succeeded(await run(fn, d)).received).toBeGreaterThan(0n);
          const skipped = succeeded(await run(fn, d, change));
          expect({
            returned: skipped.returned,
            received: skipped.received,
            paid: skipped.paid,
            changed: skipped.changed,
            called: skipped.cpi !== undefined,
          }).toEqual({
            returned: 0n,
            received: 0n,
            paid: 0n,
            changed: change.edit === undefined ? [] : [change.edit.address],
            called: false,
          });
        },
        120_000,
      );

      it.each(["crema", "cremaStopped"] as const)(
        "%s: a floor above what it receives reverts, one at it does not",
        async (fn) => {
          const { received } = succeeded(await run(fn, d));
          expect(received).toBeGreaterThan(0n);
          expect(refused(await run(fn, d, { minOut: received + 1n }))).toBe("below minOut");
          expect(succeeded(await run(fn, d, { minOut: received })).received).toBe(received);
        },
        120_000,
      );

      it("cremaAtLimit: its floor is Crema's own, which refuses above what it receives", async () => {
        const { received } = succeeded(await run("cremaAtLimit", d));
        expect(received).toBeGreaterThan(0n);
        const refusal = await run("cremaAtLimit", d, { minOut: received + 1n });
        if (refusal.ok) throw new Error("the cook succeeded; expected Crema to refuse it");
        expect(
          refusal.logs.filter((line) => line.startsWith(`Program ${usdtUsdc.program} failed:`)),
        ).toHaveLength(1);
        expect(succeeded(await run("cremaAtLimit", d, { minOut: received })).received).toBe(
          received,
        );
      }, 120_000);
    });

    // The Stopped form's start bound, bits 192 to 223 of `stop`: the tick the pool's price may lie
    // no further from the stop than, as the router reads a tick (its sign bit flipped). Paying token
    // A the price falls, so a pool whose tick has risen past the bound is skipped; paying token B,
    // one whose tick has fallen past it. A bound a tick short of the pool's own tick the way the
    // price may move trades as the plain swap does; one a tick past it skips, calling nothing.
    describe("the Stopped form", () => {
      const live = BigInt(frame.tick) + (1n << 31n);
      it.each(DIRECTIONS)(
        "$name: its start bound skips a pool whose price has moved a tick the wrong way",
        async (d) => {
          const order = orderOf(d);
          const program = compiled("cremaStopped");
          const [through, past] = d.paysA ? [live + 1n, live - 1n] : [live - 1n, live + 1n];
          // A bound the price has not passed: the swap runs, and Crema is sent its instruction.
          const passed = succeeded(
            await cook(program, { ...order, stop: through << 192n, trace: true }),
          );
          expect(passed.received).toBeGreaterThan(0n);
          expect(passed.cpi).toBeDefined();
          // The same fill as with no bound at all.
          const plain = succeeded(await cook(program, { ...order, stop: 0n }));
          expect([passed.returned, passed.received, passed.paid, passed.price]).toEqual([
            plain.returned,
            plain.received,
            plain.paid,
            plain.price,
          ]);
          // A bound the price has passed: skipped, returning 0, and Crema is never called.
          const skipped = succeeded(
            await cook(program, { ...order, stop: past << 192n, trace: true }),
          );
          expect([skipped.returned, skipped.received, skipped.paid]).toEqual([0n, 0n, 0n]);
          expect(skipped.cpi).toBeUndefined(); // no instruction into Crema's program
          expect(skipped.changed).toEqual([]);
        },
        120_000,
      );

      // A deep tick (bits 224 to 255) walks the window on into the slot's last array. Paying USDC
      // the slot's last array is 3466, which holds the initialized ticks 18 and 26: the plain swap
      // stops where it begins, tick 12, and with the deep tick 26 the swap walks on across tick 18 to
      // a tick inside 26, having bought more. Paying USDT the slot's one array, 3465, holds a single
      // initialized tick, -22, which is already the window's end: no deep tick walks it on, and one
      // that array does not hold as initialized leaves the window where it was.
      it("paying USDC, a deep tick walks the window on across an initialized tick", async () => {
        const d = DIRECTIONS[0];
        const order = {
          ...orderOf(d),
          priceLimit: allIn(usdtUsdc, d.paysA) * 3n,
          amountIn: 10_000_000_000n * 10n ** 6n,
        };
        const ticks = order.ticks!;
        const deep = initializedTicks(BYTES.get(ARRAY.get(3466)!)!, frame.spacing).at(-1)!;
        expect(deep).toBe(26);
        const plain = succeeded(await cook(compiled("crema"), order));
        expect(String(plain.price)).toBe(String(windowBound(usdtUsdc, d.paysA, ticks)));
        const walked = succeeded(
          await cook(compiled("cremaStopped"), { ...order, stop: deepStop(deep) }),
        );
        expect(String(walked.price)).toBe(String(windowBound(usdtUsdc, d.paysA, ticks, deep)));
        expect(walked.received > plain.received).toBe(true);
      }, 300_000);

      it("paying USDT, a deep tick its array does not hold as initialized leaves the window where it was", async () => {
        const d = DIRECTIONS[1];
        const order = {
          ...orderOf(d),
          priceLimit: allIn(usdtUsdc, d.paysA) * 3n,
          amountIn: 10_000_000_000n * 10n ** 6n,
        };
        const deep = -30;
        expect(initializedTicks(BYTES.get(ARRAY.get(3465)!)!, frame.spacing)).not.toContain(deep);
        const plain = succeeded(await cook(compiled("crema"), order));
        expect(String(plain.price)).toBe(String(windowBound(usdtUsdc, d.paysA, order.ticks!)));
        expect(plain.received).toBeGreaterThan(0n);
        const held = succeeded(
          await cook(compiled("cremaStopped"), { ...order, stop: deepStop(deep) }),
        );
        expect([held.received, held.paid, held.price]).toEqual([
          plain.received,
          plain.paid,
          plain.price,
        ]);
      }, 300_000);
    });

    // The slot the SDK reads from the pool (`svm/pool-slot.ts`) names only the tick arrays its map
    // marks, the arrays the fixture holds beside them left out: Crema refuses an array its map does
    // not mark (`InvalidTickArrayAccount`, 6015). `cremaCpi` sends the swap on the accounts given,
    // so it shows what Crema's program makes of the slot.
    it.each(DIRECTIONS)(
      "$name: the slot the SDK reads is one Crema's program takes",
      async (d) => {
        const loader: OwnedAccountLoader = async (at) => {
          const data = BYTES.get(at);
          return data === undefined
            ? null
            : { data: new Uint8Array(data), owner: SNAPSHOT.get(at)!.owner as Address };
        };
        const slot = await svmPoolSlot(loader, usdtUsdc.pool, d.pay);
        const order = orderOf(d);
        const used = slot.ticks.filter((at) => at !== SYSTEM);
        const sent = succeeded(
          await cook(compiledCpi(11 + used.length), {
            ...order,
            limit: sqrtAtCost(order.priceLimit, frame.fee, d.paysA),
            aToB: d.paysA,
            accounts: cpiAccounts(d, slot.ticks),
          }),
        );
        expect(sent.paid).toBeGreaterThan(0n);
        expect(sent.received).toBeGreaterThan(0n);
      },
      120_000,
    );

    // A direction whose tick-array map marks no array. The slot the SDK reads for it names no tick
    // array, its three places the System program: a pool with nothing marked that way has nothing to
    // trade there (and a pool one-sided like that has no liquidity either), so every function skips
    // it, returning 0 with no call into Crema, rather than read a tick array it was not given
    // (`cremaStop` reads the slot's last array, and `cremaAtLimit` sends its arrays to Crema, which
    // takes at least one). With the liquidity left as it is, which no pool on chain can have, it
    // shows the skip does not rely on it. A pool of another program is still refused, not skipped.
    describe("a direction whose map marks no tick array", () => {
      /** The edits that clear the map's marks for a walk this way and, where `emptied`, the pool's liquidity. */
      const editsOf = (d: Direction, emptied: boolean): Edit[] => [
        ...(emptied
          ? [
              {
                address: usdtUsdc.pool,
                offset: LAYOUT.crema!.liquidity,
                bytes: Array<number>(16).fill(0),
              },
            ]
          : []),
        ...noMarks(usdtUsdc, d.paysA),
      ];
      const CASES = DIRECTIONS.flatMap((d) =>
        [true, false].flatMap((emptied) =>
          FUNCTIONS.map((fn) => ({
            name: `${fn}, ${d.pay === USDC ? "paying USDC" : "paying USDT"}, ${emptied ? "no liquidity" : "liquidity as it is"}`,
            fn,
            d,
            emptied,
          })),
        ),
      );
      it.each(CASES)(
        "$name: returns 0, having called nothing and moved nothing",
        async ({ fn, d, emptied }) => {
          const edits = editsOf(d, emptied);
          const slot = await svmPoolSlot(loaderWith(edits), usdtUsdc.pool, d.pay);
          expect(slot.ticks).toEqual([SYSTEM, SYSTEM, SYSTEM]);
          const outcome = succeeded(await run(fn, d, { ticks: [...slot.ticks], edits }));
          expect({
            returned: outcome.returned,
            received: outcome.received,
            paid: outcome.paid,
            called: outcome.cpi !== undefined,
            changed: [...outcome.changed].sort(),
          }).toEqual({
            returned: 0n,
            received: 0n,
            paid: 0n,
            called: false,
            changed: [...new Set(edits.map((edit) => edit.address))].sort(),
          });
        },
        120_000,
      );

      it.each(FUNCTIONS)(
        "%s: a pool of another program with no tick array is refused, not skipped",
        async (fn) => {
          const orca = await orderFor(VENUES.find((one) => one.venue === "OrcaWhirlpool")!);
          expect(
            refused(await cook(compiled(fn), { ...orca, ticks: [SYSTEM, SYSTEM, SYSTEM] })),
          ).toBe("not a Crema pool");
        },
        120_000,
      );

      // A caller's mistake is refused whatever the window holds, never skipped: a pair the pool does
      // not hold, and for `cremaAtLimit` a limit past its 16-byte field.
      it.each(FUNCTIONS)(
        "%s: a pair the pool does not hold is refused, not skipped",
        async (fn) => {
          const none: Partial<Order> = { buy: WSOL, ticks: [SYSTEM, SYSTEM, SYSTEM] };
          expect(refused(await run(fn, DIRECTIONS[0], none))).toBe("pool is not the pair");
          expect(refused(await run(fn, DIRECTIONS[1], none))).toBe("pool is not the pair");
        },
        120_000,
      );

      it("cremaAtLimit: a limit past 128 bits is refused, not skipped", async () => {
        const wide: Partial<Order> = { limit: 1n << 128n, ticks: [SYSTEM, SYSTEM, SYSTEM] };
        for (const d of DIRECTIONS)
          expect(refused(await run("cremaAtLimit", d, wide))).toBe("limit past 128 bits");
      }, 120_000);

      // The refusals of a caller's mistake come before the empty window's skip: a floor past the
      // order's 64-bit field and a zero limit, which Crema's program refuses itself, are refused
      // by the router, in its words, with no tick array to read.
      it.each(DIRECTIONS)(
        "cremaAtLimit, $name: a floor past 64 bits and a zero limit are refused, not skipped",
        async (d) => {
          const edits = editsOf(d, false);
          const slot = await svmPoolSlot(loaderWith(edits), usdtUsdc.pool, d.pay);
          expect(slot.ticks).toEqual([SYSTEM, SYSTEM, SYSTEM]);
          const empty: Partial<Order> = { ticks: [...slot.ticks], edits };
          expect(refused(await run("cremaAtLimit", d, { ...empty, minOut: 1n << 64n }))).toBe(
            "minOut past 64 bits",
          );
          expect(refused(await run("cremaAtLimit", d, { ...empty, limit: 0n }))).toBe(
            "Crema takes no zero limit",
          );
        },
        120_000,
      );
    });

    // `cremaStop` reads the slot's last tick array against the pool's tick as it is when the swap
    // runs, and a slot is built for the price as it was: a last array that lies wholly on the wrong
    // side of the price (it starts above it, paying USDT; it ends below it, paying USDC), or a price
    // that has since left the slot's arrays behind, leaves no window, so the swap is skipped,
    // returning 0 with no call into Crema, rather than failing the whole transaction (an underflow
    // reading its position). The edits move the pool's tick and leave its price as it is.
    describe("a slot whose last tick array the price is not in or ahead of", () => {
      const CASES: readonly { name: string; d: Direction; change: Partial<Order> }[] = [
        {
          name: "paying USDT, the array starts above the price",
          d: DIRECTIONS[1],
          change: { ticks: [ARRAY.get(3466)!, SYSTEM, SYSTEM] },
        },
        {
          name: "paying USDT, the price has fallen below the array",
          d: DIRECTIONS[1],
          change: { edit: tickAt(usdtUsdc, -150) },
        },
        {
          name: "paying USDC, the array ends below the price",
          d: DIRECTIONS[0],
          change: { ticks: [ARRAY.get(3464)!, SYSTEM, SYSTEM] },
        },
        {
          name: "paying USDC, the price has risen above the arrays",
          d: DIRECTIONS[0],
          change: { edit: tickAt(usdtUsdc, 150) },
        },
      ];
      it.each(
        CASES.flatMap((c) => (["crema", "cremaStopped"] as const).map((fn) => ({ ...c, fn }))),
      )(
        "$fn, $name: returns 0, having called nothing",
        async ({ fn, d, change }) => {
          const outcome = succeeded(await run(fn, d, change));
          expect({
            returned: outcome.returned,
            received: outcome.received,
            paid: outcome.paid,
            called: outcome.cpi !== undefined,
            changed: [...outcome.changed].sort(),
          }).toEqual({
            returned: 0n,
            received: 0n,
            paid: 0n,
            called: false,
            changed: change.edit === undefined ? [] : [usdtUsdc.pool],
          });
        },
        120_000,
      );
    });

    // What a swap costs the cook besides its venue's program, measured as the cook's units less those
    // of the same cook with no swap in it, less the venue's: a Crema pool that cannot trade costs at
    // most `SVM_SWAP_IDLE`, a pool whose last array holds the price or not.
    describe("what a swap costs the cook besides its venue's program", () => {
      const SKIPS: readonly {
        name: string;
        change: (paysA: boolean, p: Pool) => Partial<Order>;
      }[] = [
        {
          name: "the price is past its limit",
          change: (paysA, p) => ({ priceLimit: (allIn(p, paysA) * 9990n) / 10000n }),
        },
        {
          name: "the pool has no liquidity",
          change: (_, p) => ({
            edit: {
              address: p.pool,
              offset: LAYOUT.crema!.liquidity,
              bytes: Array<number>(16).fill(0),
            },
          }),
        },
        { name: "the input is dust", change: () => ({ amountIn: 1n }) },
      ];
      const SWAPS: readonly {
        name: string;
        order: () => Order;
        p: Pool;
        paysA: boolean;
      }[] = [
        {
          name: "USDT/USDC paying USDT",
          order: () => orderOf(DIRECTIONS[1]),
          p: usdtUsdc,
          paysA: true,
        },
        {
          name: "USDT/USDC paying USDC",
          order: () => orderOf(DIRECTIONS[0]),
          p: usdtUsdc,
          paysA: false,
        },
        {
          name: "SOL/USDC paying WSOL",
          order: () => sortedOrder(CONTROLS[1]),
          p: sorted,
          paysA: true,
        },
        {
          name: "SOL/USDC paying USDC",
          order: () => sortedOrder(CONTROLS[0]),
          p: sorted,
          paysA: false,
        },
      ];

      // A swap that trades nothing for what the pool alone shows (its price past its limit, no
      // liquidity, dust) is judged before the router reads a tick array: it costs no more than
      // `SVM_SWAP_IDLE`, a pool whose last array holds the price or not.
      it.each(
        SWAPS.flatMap((s) =>
          SKIPS.flatMap((skip) =>
            (["crema", "cremaStopped"] as const).map((fn) => ({ ...s, skip, fn })),
          ),
        ),
      )(
        "$fn, $name, $skip.name: returns 0 for no more than SVM_SWAP_IDLE",
        async ({ fn, order, skip, p, paysA }) => {
          const { swap, router } = await besides(fn, { ...order(), ...skip.change(paysA, p) });
          expect([swap.returned, swap.cpi === undefined]).toEqual([0n, true]);
          expect(router).toBeLessThanOrEqual(SVM_SWAP_IDLE);
        },
        120_000,
      );

      it.each(["crema", "cremaStopped"])(
        "%s: a 64-position idle scan and a 48-position fill fit the trade reserve",
        async (fn) => {
          const down = orderOf(DIRECTIONS[1]);
          const { swap, router } = await besides(fn, down);
          expect(swap.received).toBeGreaterThan(0n);
          expect(router).toBeLessThanOrEqual(SVM_CREMA_SWAP_FIXED);
          const idle = await besides(fn, {
            ...down,
            edits: [
              tickAt(usdtUsdc, 10),
              { address: ARRAY.get(3465)!, offset: 44 + 47 * 133, bytes: [0] },
            ],
          });
          expect([idle.swap.returned, idle.swap.cpi]).toEqual([0n, undefined]);
          expect(idle.router).toBeLessThanOrEqual(SVM_CREMA_SWAP_FIXED);
        },
      );
    });

    // The sorted SOL/USDC pool keeps its lower key, WSOL, as its token A, so the pair's keys and the
    // pool's own order agree: what it trades is what it did before Crema followed the pool's order,
    // both ways and in each function.
    describe("the sorted SOL/USDC pool, whose token A is its lower key", () => {
      it.each(CONTROLS)(
        "$name: each function fills as it did",
        async (c) => {
          expect(sortedFrame.tokenA).toBe(WSOL);
          const order = sortedOrder(c);
          for (const fn of FUNCTIONS) {
            const outcome = succeeded(
              await cook(compiled(fn), {
                ...order,
                limit: sqrtAtCost(order.priceLimit, sortedFrame.fee, c.paysA),
              }),
            );
            expect([fn, outcome.returned, outcome.received, outcome.paid]).toEqual([
              fn,
              c.fill[0],
              c.fill[0],
              c.fill[1],
            ]);
          }
        },
        120_000,
      );

      // The same refusals, in the router's words, on a pool that has tick arrays to send (a zero
      // limit used to reach Crema's program, which fails the transaction without a reason), and
      // on one whose direction has none: the empty window is skipped only for arguments it takes.
      it.each(CONTROLS)(
        "$name: cremaAtLimit refuses a zero limit and a floor past 64 bits, with a window or without one",
        async (c) => {
          const order = sortedOrder(c);
          const limit = sqrtAtCost(order.priceLimit, sortedFrame.fee, c.paysA);
          const swap = (change: Partial<Order>): Promise<Outcome> =>
            cook(compiled("cremaAtLimit"), { ...order, limit, ...change });
          expect(refused(await swap({ limit: 0n }))).toBe("Crema takes no zero limit");
          expect(refused(await swap({ minOut: 1n << 64n }))).toBe("minOut past 64 bits");
          const edits = noMarks(sorted, c.paysA);
          const slot = await svmPoolSlot(loaderWith(edits), sorted.pool, c.pay);
          expect(slot.ticks).toEqual([SYSTEM, SYSTEM, SYSTEM]);
          const empty: Partial<Order> = { ticks: [...slot.ticks], edits };
          expect(refused(await swap({ ...empty, limit: 0n }))).toBe("Crema takes no zero limit");
          expect(refused(await swap({ ...empty, minOut: 1n << 64n }))).toBe("minOut past 64 bits");
          // The same empty window with arguments it takes is skipped.
          expect(succeeded(await swap(empty)).returned).toBe(0n);
        },
        120_000,
      );
    });
  });
});

describeSvm("Meteora DLMM's unheld compute reservation", () => {
  const pair = pool("meteora-dlmm-sol-usdc");
  const vaultX = "EYj9xKw6ZszwpyNibHY7JD5o3QgTVrSdcBp1fMJhrR9o" as Address;
  const vaultY = "CoaxzEh8p5YyGLcj36Eo3cUThVJxeKCs7qvLAGDYwBcz" as Address;
  const eventAuthority = "D1ZN9Wj1fRSUQfCjhvnu1hqDMT7hzjzBBpi12nVniYD6" as Address;
  const oracle = "59YuGWPunbchD2mbi9U7qvjWQKQReGeepn4ZSr9zz9Li" as Address;
  // The fixture's adjoining arrays, by index. The active bin (-6260) lives in -90.
  const arrays = {
    [-89]: "8CRkBdY5RkDRDBAZFKwRBpfe2JSWoPqM8jfr14KUXMpF" as Address,
    [-90]: "EsMdTh8Ce3fdpQoLGhbuqrXKQnZTUQfVpKAbokm6QjYC" as Address,
    [-91]: "BQfCpu2aNw3CXe4SQbDHY6goR6kZgSGakDs9yMqh6Bhv" as Address,
  };

  it("bounds the swap at the 140- and 70-bin ceilings", async () => {
    const figures: number[] = [];
    for (const [paysX, token2022, amountIn] of [
      [true, false, 22_904_853_218_458n],
      [false, false, 1_126_032_036_728n],
      [true, true, 13_508_994_255_884n],
      [false, true, 697_930_614_692n],
    ] as const) {
      const on = await bootExactIn(
        1_783_355_400n,
        ["meteora-dlmm"],
        [[pair.program, "meteora-dlmm.so.gz"]],
      );
      const account = (at: Address) => {
        const found = on.svm.getAccount(at);
        if (!found.exists) throw new Error(`no fixture account ${at}`);
        return found;
      };
      if (token2022) {
        for (const at of [USDC, vaultY]) {
          on.svm.setAccount({ ...account(at), programAddress: TOKEN_2022 });
        }
        freeze(on, [USDC, vaultY]);
      }

      const active = paysX ? -6231 : -6300;
      const activeOffset = 76;
      const positionOffset = 56;
      const binCount = 70;
      const binWidth = 144;
      const slot = [arrays[-90], arrays[paysX ? -91 : -89], SYSTEM];
      editFrozen(on, pair.pool, activeOffset, bytesLe(BigInt(active), 4));
      const before = slot.slice(0, token2022 ? 1 : 2).map((at, index) => {
        const data = Uint8Array.from(account(at).data);
        const view = new DataView(data.buffer);
        const arrayIndex = index === 0 ? -90 : paysX ? -91 : -89;
        for (let i = 0; i < binCount; i++) {
          const pos = positionOffset + i * binWidth;
          if (arrayIndex * binCount + i !== active)
            view.setBigUint64(pos + (paysX ? 0 : 8), 0n, true);
          const bought = pos + (paysX ? 8 : 0);
          if (view.getBigUint64(bought, true) === 0n)
            view.setBigUint64(bought, 10_000_000_000n, true);
        }
        editFrozen(on, at, 0, [...data]);
        return data;
      });

      const order = {
        slot: [
          { address: pair.program },
          { address: pair.pool, writable: true },
          { address: eventAuthority },
          { address: vaultX, writable: true },
          { address: vaultY, writable: true },
          { address: oracle, writable: true },
          ...slot.map((address) => ({ address, writable: address !== SYSTEM })),
        ],
        pay: paysX ? WSOL : USDC,
        buy: paysX ? USDC : WSOL,
        minOut: 1n,
        amountIn,
        payProgram: token2022 && !paysX ? TOKEN_2022 : TOKEN,
        buyProgram: token2022 && paysX ? TOKEN_2022 : TOKEN,
      };
      const filled = exactInSucceeded(
        await cookExactIn(on, compileExactIn("meteoraDlmm", 9), order, pair.program),
      );
      const ending = i32(account(pair.pool).data, activeOffset);
      const changed = before.reduce((n, data, j) => {
        const after = account(slot[j]!).data;
        for (let i = 0; i < binCount; i++) {
          const pos = positionOffset + i * binWidth;
          if (le(data, pos, 16) !== le(after, pos, 16)) n++;
        }
        return n;
      }, 0);
      const bins = token2022 ? 70 : 140;
      expect([Math.abs(ending - active) + 1, changed]).toEqual([bins, bins]);
      expect(filled.call?.data.slice(0, 16)).toBe(
        token2022 ? "414b3f4ceb5b5b88" : "f8c69e91e17587c8",
      );
      expect([filled.paid, filled.returned]).toEqual([amountIn, filled.received]);
      expect(filled.received).toBeGreaterThan(0n);
      const bare = exactInSucceeded(
        await cookExactIn(on, compileExactIn("", 9), order, pair.program),
      );
      figures.push(Number(filled.cu - bare.cu));
    }
    expect(Math.max(...figures)).toBeGreaterThan(2 * SVM_SWAP_UNHELD);
    // The reserve was set on the program before mainnet's upgrade at slot 484841302, which needed more. It
    // stays: too small a reserve makes a swap fail, a larger one only leaves less for the cook's others.
    holdsBound(SVM_SWAP_UNHELD_DLMM, figures, 1.25);
  });
});
