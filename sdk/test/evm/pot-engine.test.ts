/**
 * `potEngine`: the engine a cook on a Pot names, read off its owner, salt and Kitchen. Every Pot of
 * the current Kitchen family (CREATE3, kitchen-evm 1.4.0 on) cooks on the installed engine whichever
 * Router it was minted with, a fixed-Router or Shared Pot of 1.4.0's or 1.5.0's included. A Pot from
 * before CREATE3 (kitchen-evm 1.3.0, CREATE2) keeps its own release's engine.
 *
 * The chain's four reads are stubbed, so the cases hold with no endpoint.
 */
import { getAddress, zeroAddress, type Address, type Hex } from "viem";

import { v12EngineAddress, v12KitchenAddress, v12ReleaseSet } from "../../src/deployments/index.js";
import { DEFAULT_POT_SALT, v12PredictPot } from "../../src/deployments/pot.js";
import { potEngine, type PotRouterClient } from "../../src/evm/engine.js";

const OWNER = getAddress("0x000000000000000000000000000000000000dEaD");
const KITCHEN = getAddress(v12KitchenAddress());
const INSTALLED = getAddress(v12EngineAddress());
/** kitchen-evm 1.3.0's engine: the one a CREATE2 Pot keeps. */
const CREATE2_ENGINE = getAddress(v12ReleaseSet("2.6.2")["v12-evm"].engine!);

/** The four reads `potEngine` makes of a Pot, answered as the Pot holds them. */
const onChain = (state: {
  readonly owner: Address;
  readonly salt: Hex;
  readonly router: Address;
}) =>
  ({
    readContract: async ({ functionName }: { functionName: string }) => {
      switch (functionName) {
        case "kitchen":
          return KITCHEN;
        case "owner":
          return state.owner;
        case "userSalt":
          return state.salt;
        case "router":
          return state.router;
      }
      throw new Error(`potEngine read ${functionName}, which the stub does not answer`);
    },
  }) as unknown as PotRouterClient;

/** The fixed Router each CREATE3 release pins: kitchen-evm 1.4.0, 1.5.0 and the installed 1.5.2. */
const FIXED_ROUTERS: ReadonlyArray<readonly [string, Address]> = [
  ["1.4.0", getAddress(v12ReleaseSet("2.6.3")["kitchen-evm"].fixedRouter!)],
  ["1.5.0", getAddress(v12ReleaseSet("2.6.4")["kitchen-evm"].fixedRouter!)],
  ["1.5.2", getAddress(v12ReleaseSet()["kitchen-evm"].fixedRouter!)],
];

describe("potEngine on the current Kitchen family", () => {
  const fixedPot = getAddress(v12PredictPot(OWNER, DEFAULT_POT_SALT, { routerFixed: true }));
  const sharedPot = getAddress(v12PredictPot(zeroAddress, DEFAULT_POT_SALT));
  const dynamicPot = getAddress(v12PredictPot(OWNER));

  it.each(FIXED_ROUTERS)(
    "names the installed engine for a fixed-Router Pot minted on the %s Router",
    async (_release, router) => {
      const named = await potEngine(
        onChain({ owner: OWNER, salt: DEFAULT_POT_SALT, router }),
        fixedPot,
      );
      expect(named).toBe(INSTALLED);
    },
  );

  it.each(FIXED_ROUTERS)(
    "names the installed engine for a Shared Pot minted on the %s Router",
    async (_release, router) => {
      const named = await potEngine(
        onChain({ owner: zeroAddress, salt: DEFAULT_POT_SALT, router }),
        sharedPot,
      );
      expect(named).toBe(INSTALLED);
    },
  );

  it.each(FIXED_ROUTERS)(
    "names the installed engine for a dynamic Pot whose Router is the %s one",
    async (_release, router) => {
      const named = await potEngine(
        onChain({ owner: OWNER, salt: DEFAULT_POT_SALT, router }),
        dynamicPot,
      );
      expect(named).toBe(INSTALLED);
    },
  );

  it("names kitchen-evm 1.3.0's engine for a CREATE2 Pot, whatever its Router", async () => {
    const pot = getAddress(v12PredictPot(OWNER, DEFAULT_POT_SALT, { compiler: "2.6.2" }));
    const named = await potEngine(
      onChain({ owner: OWNER, salt: DEFAULT_POT_SALT, router: getAddress(FIXED_ROUTERS[0]![1]) }),
      pot,
    );
    expect(named).toBe(CREATE2_ENGINE);
    expect(CREATE2_ENGINE).not.toBe(INSTALLED);
  });

  it("refuses an address no release this SDK knows derives", async () => {
    const stranger = getAddress("0x00000000000000000000000000000000000000aa");
    await expect(
      potEngine(onChain({ owner: OWNER, salt: DEFAULT_POT_SALT, router: zeroAddress }), stranger),
    ).rejects.toThrow(/is not a Pot of a Kitchen release this SDK knows/);
  });
});
