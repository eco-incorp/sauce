/**
 * A chain whose Kitchen has switched to a new Router, EXECUTED on a local anvil: the stack of an
 * earlier release (its engine E1 and Router R1: kitchen-evm 1.4.0, or 1.5.0) with a dynamic, a
 * fixed-Router and a Shared Pot minted on it, then switched the way v12's rollout does it — the new
 * engine and Router deployed, `Kitchen.setRouter` — and a new fixed-Router and a new Shared Pot
 * minted after.
 *
 *   - every Pot cooks on the installed engine E2 whichever Router it has: E2 authenticates a Pot by
 *     the Kitchen's CREATE3 address, not its Router, so the earlier Pots cook on it too;
 *   - E1 binds Router R1 and refuses the new fixed-Router and Shared Pots with empty returndata;
 *   - `potEngine` names E2 for every Pot of the family, and `potRouterUpdate` proposes `setRouter`
 *     for a dynamic Pot alone (and nothing for a fixed-Router or Shared one);
 *   - an earlier Pot pays a V3 pool through its own Router where that Router answers the pool's
 *     callback, and runs a signed cook and a Router `flash` callback on E2.
 *
 * The pool is v12's own `MockV3Pool` (`fixtures/`), with a settable callback selector.
 *
 * GATED on SAUCE_V12_RUNTIME_CREATION_HEX and on the earlier releases' artifacts, which
 * `sync-engine-artifacts` writes to `src/artifacts/legacy`: a hard failure without either in CI.
 */
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  hexToBigInt,
  http,
  parseAbi,
  toFunctionSelector,
  toHex,
} from "viem";
import type { Abi, Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { v12ReleaseSet } from "../../src/deployments/index.js";
import {
  cookNonceUsed,
  encodeCookSigned,
  potEngine,
  potRouterUpdate,
  randomCookNonce,
  signedCookTypedData,
  v12PotAbi,
  type SignedCookExecution,
} from "../../src/evm/engine.js";
import { compileSauceProgram, compileSauceRoute } from "../../src/routes/sauce-route.js";
import { freePortSync, spawnAnvil } from "../anvil-process.js";
import { hasLegacyArtifacts } from "../release-arm.js";
import { POT_SALT, startUpgradedChain, type UpgradedChain } from "./gated-engine.js";

const RUNTIME_HEX_PATH =
  process.env.SAUCE_V12_RUNTIME_CREATION_HEX ?? process.env.SAUCE_RUST_V12_RUNTIME;
if (!RUNTIME_HEX_PATH && process.env.CI) {
  throw new Error(
    "SAUCE_V12_RUNTIME_CREATION_HEX is unset in CI. This suite must never skip here — see the " +
      '"Sync engine artifacts" step in .github/workflows/ci.yml.',
  );
}

/** The earlier releases this suite switches from, and the compiler row each one's Router is in. */
const EARLIER: Readonly<Record<"1.4.0" | "1.5.0", string>> = { "1.4.0": "2.6.3", "1.5.0": "2.6.4" };
for (const from of Object.keys(EARLIER)) {
  if (!hasLegacyArtifacts("evm", from) && process.env.CI) {
    throw new Error(
      `the ${from} release's artifacts (src/artifacts/legacy) are missing in CI. This suite must ` +
        'never skip here — see the "Sync engine artifacts" step in .github/workflows/ci.yml.',
    );
  }
}

const HERE = dirname(fileURLToPath(import.meta.url));
const json = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const MOCK_ERC20 = json<{ abi: Abi; creationCode: Hex }>(
  join(HERE, "../std/token/fixtures/MockERC20.json"),
);
const MOCK_V3_POOL = json<{ abi: Abi; creationCode: Hex }>(join(HERE, "fixtures/MockV3Pool.json"));
const ISAUCE_ROUTER = json<{ abi: Abi }>(join(HERE, "../../src/artifacts/ISauceRouter.json"));

/** Anvil's first dev account: the harness's deployer, the Kitchen's owner and the Pots' owner. */
const OWNER = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
);
/** Anvil's second: anyone else, who may cook a Shared Pot and submit a signed cook. */
const STRANGER = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);

const PORT = freePortSync();
const RPC_URL = `http://127.0.0.1:${PORT}`;
const GAS_LIMIT = 10_000_000n;
const FAR_DEADLINE = 4_000_000_000n;
const transport = http(RPC_URL, { fetchOptions: { headers: { connection: "close" } } });
const publicClient = createPublicClient({ transport });
const testClient = createTestClient({ mode: "anvil", transport });
const walletClient = createWalletClient({ account: OWNER, transport });

const erc20 = parseAbi([
  "function mint(address to, uint256 amount)",
  "function balanceOf(address account) view returns (uint256)",
]);
const HYPERSWAP = toFunctionSelector("hyperswapV3SwapCallback(int256,int256,bytes)");
const UNISWAP = toFunctionSelector("uniswapV3SwapCallback(int256,int256,bytes)");
const SEVEN = "function main(): Uint256 { return 7; }";
const SEVEN_RETURN = `0x${"00".repeat(31)}07`;

const sendAs = async (
  from: typeof OWNER,
  to: Address,
  data: Hex,
): Promise<"success" | "reverted"> => {
  const hash = await walletClient.sendTransaction({
    account: from,
    chain: null,
    data,
    gas: GAS_LIMIT,
    to,
  });

  return (await publicClient.waitForTransactionReceipt({ hash })).status;
};

const deploy = async (creationCode: Hex): Promise<Address> => {
  const hash = await walletClient.sendTransaction({
    account: OWNER,
    chain: null,
    data: creationCode,
    gas: GAS_LIMIT,
  });
  const { contractAddress } = await publicClient.waitForTransactionReceipt({ hash });
  if (!contractAddress) throw new Error("a deployment produced no contract address");

  return contractAddress;
};

/** What an `eth_call` of `data` to `to` from `from` comes back with: its output, or its revert data. */
const called = async (
  from: Address,
  to: Address,
  data: Hex,
): Promise<{ readonly output: Hex } | { readonly reverted: Hex }> => {
  try {
    const { data: output } = await publicClient.call({ account: from, data, gas: GAS_LIMIT, to });

    return { output: output ?? "0x" };
  } catch (error) {
    const found = (error as { walk: (fn: (e: unknown) => boolean) => unknown }).walk(
      (e) => typeof (e as { data?: unknown }).data === "string",
    ) as { data?: Hex } | undefined;

    return { reverted: found?.data ?? "0x" };
  }
};

const balance = (token: Address, holder: Address): Promise<bigint> =>
  publicClient.readContract({
    abi: erc20,
    address: token,
    args: [holder],
    functionName: "balanceOf",
  });

const mint = (token: Address, to: Address, amount: bigint) =>
  sendAs(
    OWNER,
    token,
    encodeFunctionData({ abi: erc20, args: [to, amount], functionName: "mint" }),
  );

/** A V3 pool paying token1 out per token0 in at `rate` (scaled by 1e18), calling back under `selector`. */
const deployPool = async (
  token0: Address,
  token1: Address,
  rate: bigint,
  selector: Hex,
): Promise<Address> => {
  const at = await deploy(
    `${MOCK_V3_POOL.creationCode}${encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "uint256" }],
      [token0, token1, 3000, rate],
    ).slice(2)}` as Hex,
  );
  expect(
    await sendAs(
      OWNER,
      at,
      encodeFunctionData({
        abi: MOCK_V3_POOL.abi,
        functionName: "setCallbackSelector",
        args: [selector],
      }),
    ),
  ).toBe("success");

  return at;
};

for (const from of Object.keys(EARLIER) as Array<keyof typeof EARLIER>) {
  const describeSwitched =
    RUNTIME_HEX_PATH && hasLegacyArtifacts("evm", from) ? describe : describe.skip;
  describeSwitched(
    `a chain switched from kitchen-evm ${from} cooks each Pot on the installed engine`,
    () => {
      let chain: UpgradedChain;
      let anvil: ChildProcess;
      /** The engines: the earlier release's, and the installed one, built for the new Router. */
      let E1: Address;
      let E2: Address;
      let R1: Address;
      let R2: Address;
      /** Whether the earlier Router answers HyperSwap V3's callback: its release's, from 1.5.0 on. */
      const OLD_ANSWERS_HYPERSWAP = from === "1.5.0";

      /** The five Pots and who cooks them. */
      interface Row {
        readonly name: string;
        readonly pot: Address;
        readonly from: Address;
      }
      let rows: Row[];

      /** The route call a program with `source` compiles to for `pot` on `engine`. */
      const cookOf = (source: string, pot: Address, engine: Address): Hex => {
        const { calls } = compileSauceRoute("base", source, { engine, pot });

        return calls[0]!.data;
      };

      beforeAll(async () => {
        anvil = await spawnAnvil(PORT);
        const creationCode = readFileSync(RUNTIME_HEX_PATH as string, "utf8").trim() as Hex;
        chain = await startUpgradedChain(
          { publicClient, testClient, walletClient },
          OWNER.address,
          creationCode,
          { from },
        );
        E1 = getAddress(chain.legacy.engine);
        E2 = getAddress(chain.engine);
        R1 = getAddress(chain.legacy.router);
        R2 = getAddress(chain.router);
        rows = [
          { name: "legacy dynamic", pot: chain.legacy.pot, from: OWNER.address },
          { name: "legacy fixed", pot: chain.legacy.fixedPot!, from: OWNER.address },
          { name: "legacy shared", pot: chain.legacy.sharedPot!, from: STRANGER.address },
          { name: "new fixed", pot: chain.fixedPot!, from: OWNER.address },
          { name: "new shared", pot: chain.sharedPot!, from: STRANGER.address },
        ];
      }, 180_000);

      afterAll(async () => {
        if (anvil && anvil.exitCode === null) {
          const exited = once(anvil, "exit");
          anvil.kill();
          await exited;
        }
      });

      it("the stack is the two releases, each Pot on the Router it was minted with", async () => {
        const earlier = v12ReleaseSet(EARLIER[from]);
        expect([E1, E2]).toEqual([
          getAddress(earlier["v12-evm"].engine!),
          getAddress(v12ReleaseSet()["v12-evm"].engine!),
        ]);
        expect(E1).not.toBe(E2);
        expect(R1).not.toBe(R2);
        expect(R1).toBe(getAddress(earlier["kitchen-evm"].fixedRouter!));
        const routerOf = (pot: Address) =>
          publicClient.readContract({ abi: v12PotAbi, address: pot, functionName: "router" });
        for (const row of rows) {
          expect([row.name, await routerOf(row.pot)]).toEqual([
            row.name,
            row.name.startsWith("legacy") ? R1 : R2,
          ]);
        }
        // The Kitchen's own Router moved with the switch: a Pot minted from now on starts on the new one.
        expect(await routerOf(chain.pot)).toBe(R2);
      });

      it("the engine matrix: the old engine binds its Router and the new engine runs every generation", async () => {
        // A Pot of the earlier release runs on either engine, and a new fixed-Router or Shared Pot on
        // the new engine alone.
        const runsOn: Readonly<Record<string, "E2" | "either">> = {
          "legacy dynamic": "either",
          "legacy fixed": "either",
          "legacy shared": "either",
          "new fixed": "E2",
          "new shared": "E2",
        };
        for (const row of rows) {
          for (const which of ["E1", "E2"] as const) {
            const result = await called(
              row.from,
              row.pot,
              cookOf(SEVEN, row.pot, which === "E1" ? E1 : E2),
            );
            const runs = which === "E2" || runsOn[row.name] !== "E2";
            expect([row.name, which, result]).toEqual([
              row.name,
              which,
              runs ? { output: SEVEN_RETURN } : { reverted: "0x" },
            ]);
          }
        }
      }, 120_000);

      it("potEngine names the installed engine for every Pot of the family, the earlier Routers' included", async () => {
        for (const row of rows) {
          const named = await potEngine(publicClient, row.pot);
          expect([row.name, named]).toEqual([row.name, E2]);
          const result = await called(row.from, row.pot, cookOf(SEVEN, row.pot, named));
          expect([row.name, result]).toEqual([row.name, { output: SEVEN_RETURN }]);
        }
      }, 120_000);

      it("minting again at a salt occupied by a Pot on the old Router reverts OccupiedPotMismatch()", async () => {
        // The Kitchen will not return a Pot on the old Router in place of one minted on the new Router.
        const kitchenAbi = parseAbi([
          "function deployPot(address owner, bytes32 salt) returns (address)",
          "function deployPot(address owner, bytes32 salt, bool routerFixed) returns (address)",
          "function deploySharedPot(bytes32 salt) returns (address)",
        ]);
        const mismatch = toFunctionSelector("OccupiedPotMismatch()");
        const fixed = encodeFunctionData({
          abi: kitchenAbi,
          functionName: "deployPot",
          args: [OWNER.address, POT_SALT, true],
        });
        const shared = encodeFunctionData({
          abi: kitchenAbi,
          functionName: "deploySharedPot",
          args: [POT_SALT],
        });
        const dynamic = encodeFunctionData({
          abi: kitchenAbi,
          functionName: "deployPot",
          args: [OWNER.address, POT_SALT],
        });

        expect(await called(OWNER.address, chain.kitchen, fixed)).toEqual({ reverted: mismatch });
        expect(await called(OWNER.address, chain.kitchen, shared)).toEqual({ reverted: mismatch });
        expect(await called(OWNER.address, chain.kitchen, dynamic)).toEqual({ reverted: mismatch });
      }, 120_000);

      it("potRouterUpdate proposes setRouter for the dynamic Pot alone, and the owner's call moves it", async () => {
        const [dynamic, ...others] = rows;
        const update = await potRouterUpdate(publicClient, dynamic!.pot);
        expect(update?.to).toBe(dynamic!.pot);
        const call = decodeFunctionData({ abi: v12PotAbi, data: update!.data });
        expect([call.functionName, call.args]).toEqual(["setRouter", [R2]]);
        for (const row of others) {
          expect([row.name, await potRouterUpdate(publicClient, row.pot)]).toEqual([
            row.name,
            undefined,
          ]);
        }
        // Only the owner's call moves it; nothing in the SDK sends it.
        expect(await sendAs(STRANGER, update!.to, update!.data)).toBe("reverted");
        expect(await sendAs(OWNER, update!.to, update!.data)).toBe("success");
        expect(
          await publicClient.readContract({
            abi: v12PotAbi,
            address: dynamic!.pot,
            functionName: "router",
          }),
        ).toBe(R2);
        expect(await potRouterUpdate(publicClient, dynamic!.pot)).toBeUndefined();
      });

      it("a signed cook on the old Router's fixed-Router Pot, submitted by a stranger, runs on the installed engine", async () => {
        const pot = chain.legacy.fixedPot!;
        const cook: SignedCookExecution = {
          chainId: await publicClient.getChainId(),
          pot,
          engine: E2,
          program: toHex(compileSauceProgram("base", SEVEN).bytecode),
          maxExecutionFee: 0n,
          nonce: randomCookNonce(),
          deadline: FAR_DEADLINE,
          submitter: STRANGER.address,
        };
        const tx = encodeCookSigned({
          ...cook,
          signature: await OWNER.signTypedData(signedCookTypedData(cook)),
        });
        expect(await called(STRANGER.address, tx.to, tx.data)).toEqual({
          output: SEVEN_RETURN,
        });
        expect(await sendAs(STRANGER, tx.to, tx.data)).toBe("success");
        expect(await cookNonceUsed(publicClient, pot, cook.nonce)).toBe(true);
      }, 120_000);

      describe("a V3 pool, which calls back under the selector the test sets", () => {
        const AMOUNT_IN = 1_000n;
        const RATE = 2n * 10n ** 18n; // token0 -> token1 at 2x
        let token0: Address;
        let token1: Address;

        /** A funded pool for token0 -> token1 that calls back under `selector`. */
        const pool = async (selector: Hex): Promise<Address> => {
          const at = await deployPool(token0, token1, RATE, selector);
          await mint(token1, at, 10n ** 24n);

          return at;
        };

        /** The call a swap of `AMOUNT_IN` at `at` compiles to for `pot` on `engine`: `try` or plain. */
        const swapOf = (
          at: Address,
          pot: Address,
          engine: Address,
          tryForm: boolean,
          expectOut: bigint,
        ): Hex => {
          const swap = tryForm ? "tryUniswapV3" : "uniswapV3";
          const source = [
            `import { ${swap} } from "@sauce/router";`,
            "function main() {",
            tryForm
              ? `  const got = ${swap}(${BigInt(at)}n, ${BigInt(token0)}n, ${BigInt(token1)}n, ${AMOUNT_IN}n, 0n, 0n, ctx.self());\n  require(got == ${expectOut}n);`
              : `  ${swap}(${BigInt(at)}n, ${BigInt(token0)}n, ${BigInt(token1)}n, ${AMOUNT_IN}n, 0n, 0n, ctx.self());`,
            "}",
          ].join("\n");

          return cookOf(source, pot, engine);
        };

        beforeAll(async () => {
          const [a, b] = [
            await deploy(MOCK_ERC20.creationCode),
            await deploy(MOCK_ERC20.creationCode),
          ];
          [token0, token1] = hexToBigInt(a) < hexToBigInt(b) ? [a, b] : [b, a];
          for (const row of rows) await mint(token0, row.pot, 10n ** 24n);
        });

        /** Cooks the swap on `engine`, and returns the status, the pool's and the Pot's changes. */
        const swapOn = async (
          row: Row,
          at: Address,
          engine: Address,
          tryForm = false,
          expectOut = 0n,
        ): Promise<{ status: string; pool: bigint; potIn: bigint; potOut: bigint }> => {
          const [poolIn, potIn, potOut] = [
            await balance(token0, at),
            await balance(token0, row.pot),
            await balance(token1, row.pot),
          ];
          const status = await sendAs(
            row.from === OWNER.address ? OWNER : STRANGER,
            row.pot,
            swapOf(at, row.pot, engine, tryForm, expectOut),
          );

          return {
            status,
            pool: (await balance(token0, at)) - poolIn,
            potIn: (await balance(token0, row.pot)) - potIn,
            potOut: (await balance(token1, row.pot)) - potOut,
          };
        };
        const PAID = {
          status: "success",
          pool: AMOUNT_IN,
          potIn: -AMOUNT_IN,
          potOut: 2n * AMOUNT_IN,
        };
        const UNTOUCHED = { status: "reverted", pool: 0n, potIn: 0n, potOut: 0n };

        it("the callback names each Router answers: the new one answers HyperSwap's, the earlier one only where its release has it", async () => {
          // The control for everything below: a call no swap is in flight for reverts
          // UnauthorizedCallback() where the Router has the name, and with no data where it has not.
          const probe = (router: Address, selector: Hex) =>
            called(
              "0x000000000000000000000000000000000000dEaD",
              router,
              `${selector}${"00".repeat(31)}01${"00".repeat(32)}${"00".repeat(31)}60${"00".repeat(32)}`,
            );
          expect(await probe(R2, HYPERSWAP)).toEqual({ reverted: "0xf5c6c81a" });
          expect(await probe(R1, HYPERSWAP)).toEqual(
            OLD_ANSWERS_HYPERSWAP ? { reverted: "0xf5c6c81a" } : { reverted: "0x" },
          );
          expect(await probe(R1, UNISWAP)).toEqual({ reverted: "0xf5c6c81a" });
          expect(await probe(R2, UNISWAP)).toEqual({ reverted: "0xf5c6c81a" });
        });

        it("pays the pool from every Pot on the installed engine whose Router answers HyperSwap's callback", async () => {
          const at = await pool(HYPERSWAP);
          const [dynamic, legacyFixed, legacyShared, newFixed, newShared] = rows as [
            Row,
            Row,
            Row,
            Row,
            Row,
          ];
          // The Pots minted after the switch, and the dynamic Pot moved onto the new Router above.
          expect(await swapOn(newFixed!, at, E2)).toEqual(PAID);
          expect(await swapOn(newShared!, at, E2)).toEqual(PAID);
          expect(await swapOn(dynamic!, at, E2)).toEqual(PAID);
          // The Pots minted before the switch keep R1 for good: R1 answers this callback only from
          // 1.5.0 on, so from 1.4.0 the swap reverts and nothing moves.
          const earlierPot = OLD_ANSWERS_HYPERSWAP ? PAID : UNTOUCHED;
          expect(await swapOn(legacyFixed!, at, E2)).toEqual(earlierPot);
          expect(await swapOn(legacyShared!, at, E2)).toEqual(earlierPot);
        }, 180_000);

        it("tryUniswapV3 returns what the pool paid, or 0 and nothing moved, on a Pot of the old Router", async () => {
          const at = await pool(HYPERSWAP);
          const [, legacyFixed, legacyShared] = rows as [Row, Row, Row, Row, Row];
          const expectOut = OLD_ANSWERS_HYPERSWAP ? 2n * AMOUNT_IN : 0n;
          const earlierPot = OLD_ANSWERS_HYPERSWAP ? PAID : { ...UNTOUCHED, status: "success" };
          for (const row of [legacyFixed!, legacyShared!]) {
            expect([row.name, await swapOn(row, at, E2, true, expectOut)]).toEqual([
              row.name,
              earlierPot,
            ]);
          }
        }, 120_000);

        it("a pool that calls back uniswapV3SwapCallback pays every Pot, the earlier Routers' included", async () => {
          const at = await pool(UNISWAP);
          for (const row of rows) {
            expect([row.name, await swapOn(row, at, E2)]).toEqual([row.name, PAID]);
          }
        }, 180_000);

        it("on the earlier engine, the legacy fixed and Shared Pots pay the V3 pool their Router answers, and a try call on the one it does not returns 0", async () => {
          const uniswap = await pool(UNISWAP);
          const hyperswap = await pool(HYPERSWAP);
          const [, legacyFixed, legacyShared] = rows as [Row, Row, Row, Row, Row];
          // Their Router is R1: it answers HyperSwap's callback only from kitchen-evm 1.5.0 on.
          const hyperswapPaid = OLD_ANSWERS_HYPERSWAP ? PAID : UNTOUCHED;
          const hyperswapTry = OLD_ANSWERS_HYPERSWAP ? PAID : { ...UNTOUCHED, status: "success" };
          const hyperswapOut = OLD_ANSWERS_HYPERSWAP ? 2n * AMOUNT_IN : 0n;
          for (const row of [legacyFixed!, legacyShared!]) {
            expect([row.name, await swapOn(row, uniswap, E1)]).toEqual([row.name, PAID]);
            expect([row.name, await swapOn(row, hyperswap, E1)]).toEqual([row.name, hyperswapPaid]);
            expect([row.name, await swapOn(row, hyperswap, E1, true, hyperswapOut)]).toEqual([
              row.name,
              hyperswapTry,
            ]);
          }
        }, 180_000);
      });

      describe("a Router flash callback, run as the Pot of the old Router, on the installed engine", () => {
        const ONE = 10n ** 18n;
        /** Above the lowest price a V3 pool takes: a bound for selling token0 that never binds. */
        const PRICE_BOUND = 4_295_128_740n;
        /** The borrow pool pays 2 token1 for each token0 the Pot owes it. */
        const BORROW_RATE = 2n * ONE;
        const OWED = 3_000n;
        const BORROWED = (OWED * BORROW_RATE) / ONE;
        /** A resale pool paying 1 token0 for 1.5 token1 turns BORROWED into more than OWED. */
        const KIND_RATE = (3n * ONE) / 2n;
        const PROFIT = (BORROWED * ONE) / KIND_RATE - OWED;
        const HELD0 = 5_000n;
        const HELD1 = 777n;
        const POOL_FUNDS = 10n ** 12n;

        it("borrows through the old Router's flash, repays from a resale, and keeps the profit", async () => {
          const pot = chain.legacy.fixedPot!;
          const [a, b] = [
            await deploy(MOCK_ERC20.creationCode),
            await deploy(MOCK_ERC20.creationCode),
          ];
          const [token0, token1] = hexToBigInt(a) < hexToBigInt(b) ? [a, b] : [b, a];
          const borrow = await deployPool(token0, token1, BORROW_RATE, UNISWAP);
          const resale = await deployPool(token0, token1, KIND_RATE, UNISWAP);
          expect(await mint(token1, borrow, POOL_FUNDS)).toBe("success");
          expect(await mint(token0, resale, POOL_FUNDS)).toBe("success");
          expect(await mint(token0, pot, HELD0)).toBe("success");
          expect(await mint(token1, pot, HELD1)).toBe("success");

          // The Router's `swapV3` that `flash` runs: OWED token0 into the borrow pool, paid to the Pot.
          const borrowSwap = encodeFunctionData({
            abi: ISAUCE_ROUTER.abi,
            args: [borrow, token0, true, OWED, PRICE_BOUND, pot],
            functionName: "swapV3",
          });
          const source = [
            'import { uniswapV3 } from "@sauce/router";',
            'import { balanceOf } from "@sauce/token";',
            'import { ISauceRouter } from "./artifacts/ISauceRouter.json";',
            "function main() {",
            "  const self = ctx.self();",
            "  const callback = program(() => {",
            '    require(ctx.self() == self, "callback: not the Pot");',
            `    require(balanceOf(${BigInt(token1)}n, pot) == ${HELD1 + BORROWED}n, "callback: no output yet");`,
            `    uniswapV3(${BigInt(resale)}n, ${BigInt(token1)}n, ${BigInt(token0)}n, ${BORROWED}n, 0n, 0n, pot);`,
            "  });",
            `  ISauceRouter.at(pot).flash(callback.code.concat(callback.args), hex\`${borrowSwap.slice(2)}\`);`,
            `  require(balanceOf(${BigInt(token0)}n, pot) == ${HELD0 + PROFIT}n, "after: token0 held");`,
            "}",
          ].join("\n");
          const data = compileSauceRoute("base", source, { engine: E2, pot }).calls[0]!.data;

          expect(await sendAs(OWNER, pot, data)).toBe("success");
          expect([await balance(token0, pot), await balance(token1, pot)]).toEqual([
            HELD0 + PROFIT,
            HELD1,
          ]);
        }, 180_000);
      });
    },
  );
}
