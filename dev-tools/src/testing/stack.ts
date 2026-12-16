/**
 * The released v12 EVM stack — engine, Router, Kitchen — on a local node, at the release addresses.
 *
 * On a fork of a chain that already runs the release, the stack there is used as it is: its
 * Kitchen keeps its owner and execution fee (`zeroFee` impersonates the owner to clear it). A
 * chain runs the release when each contract has code, the Kitchen reports the release's Pot hash
 * and Router, and `predictPot` agrees with the SDK for CREATE3 Pots. On a fork with the same Pot
 * family, upgrade the Kitchen implementation and Router in place, leaving its proxy and existing
 * Pots intact. Otherwise, deploy from the release's creation code with `deployReleaseStack`
 * (`sdk/src/evm/release-stack.ts`), the deployment the SDK's own suites run through
 * `sdk/test/evm/gated-engine.ts`. The Kitchen is then owned by `owner` and charges no fee.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createWalletClient,
  encodeFunctionData,
  getAddress,
  http,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type TestClient,
} from "viem";

import { rpc } from "./node.js";
import {
  ARTIFACTS,
  DEFAULT_POT_SALT,
  deployReleaseStack,
  upgradeReleaseStack,
  v12PredictPot,
} from "./sdk.js";

function artifact<T>(name: string): T {
  try {
    return JSON.parse(readFileSync(resolve(ARTIFACTS, `${name}.json`), "utf8")) as T;
  } catch {
    throw new Error(
      `${name}.json is not in ${ARTIFACTS}: the package's engine artifacts are missing ` +
        "(in the repository, run `pnpm build`)",
    );
  }
}

type Deployments = Parameters<typeof deployReleaseStack>[2]["deployments"];

export interface Stack {
  readonly engine: Address;
  readonly router: Address;
  readonly kitchen: Address;
  readonly potInitCodeHash: Hex;
  readonly kitchenAbi: Abi;
  readonly potAbi: Abi;
  /** "live": the chain already ran the release; "deployed": it was deployed (or switched) here. */
  readonly origin: "live" | "deployed";
  /** `"create3"` from kitchen-evm 1.4.0: a Pot is CREATE3, not CREATE2 under `potInitCodeHash`. */
  readonly scheme?: "create3";
  /** CREATE3: the init-code hash of the proxy the Kitchen CREATE2s for each Pot. */
  readonly potProxyInitCodeHash?: Hex;
}

export async function setUpStack(
  url: string,
  client: PublicClient,
  test: TestClient,
  owner: Address,
  options: { zeroFee?: boolean } = {},
): Promise<Stack> {
  const { evm } = artifact<{ evm: Deployments }>("V12Deployments");
  const gate = artifact<{
    kitchen: Address;
    potInitCodeHash: Hex;
    scheme?: "create3";
    authentication?: "provenance";
    potProxyInitCodeHash?: Hex;
  }>("V12EngineGate");
  const kitchenArtifact = artifact<{ abi: Abi; bytecode: Hex }>("V12Kitchen");
  const kitchenAbi = kitchenArtifact.abi;
  const potAbi = artifact<{ abi: Abi }>("V12Pot").abi;
  const engine = getAddress(evm.contracts.engine.address);
  const router = getAddress(evm.contracts.router.address);
  const kitchen = getAddress(gate.kitchen);

  const has = async (address: Address) => ((await client.getCode({ address })) ?? "0x") !== "0x";
  const read = (functionName: string) =>
    client.readContract({ abi: kitchenAbi, address: kitchen, functionName });

  // Where the Kitchen places `owner`'s default Pot, against where this package predicts it: from
  // kitchen-evm 1.4.0 (CREATE3) a Kitchen that places Pots elsewhere would send every cook the kit
  // makes to an address with no code, which "succeeds" and runs nothing. A Kitchen that cannot
  // answer places none.
  const predictsPot = async (): Promise<boolean> => {
    if (gate.scheme !== "create3") return true;
    try {
      const placed = (await client.readContract({
        abi: kitchenAbi,
        address: kitchen,
        functionName: "predictPot",
        args: [owner, DEFAULT_POT_SALT],
      })) as Address;

      return getAddress(placed) === getAddress(v12PredictPot(owner, DEFAULT_POT_SALT));
    } catch {
      return false;
    }
  };

  // A live Kitchen must mint the release's Pots, even when the engine accepts older Pots too.
  const kitchenLive = async (): Promise<boolean> => {
    if (!(await has(kitchen))) return false;
    const hash = (await read("potInitCodeHash")) as Hex;

    return hash.toLowerCase() === gate.potInitCodeHash.toLowerCase() && (await predictsPot());
  };
  // The release is live when its engine and Router have code and its Kitchen hands that Router out:
  // a fork past the release's rollout is live, and nothing is deployed over it.
  const releaseLive = async (): Promise<boolean> => {
    if (!(await has(engine)) || !(await has(router)) || !(await kitchenLive())) return false;

    return getAddress((await read("router")) as Address) === router;
  };
  const artifacts = (): Parameters<typeof deployReleaseStack>[2] => ({
    deployments: evm,
    runtimeCreationCode: artifact<{ runtimeCreationCode: Hex }>("V12RuntimeBytecode")
      .runtimeCreationCode,
    routerBytecode: artifact<{ bytecode: Hex }>("Router").bytecode,
    kitchen: kitchenArtifact,
    kitchenProxyBytecode: artifact<{ bytecode: Hex }>("V12KitchenProxy").bytecode,
  });
  /** Runs `use` as the Kitchen's owner, impersonated and funded, and stops impersonating. */
  const asKitchenOwner = async <T>(use: (kitchenOwner: Address) => Promise<T>): Promise<T> => {
    const kitchenOwner = getAddress((await read("owner")) as Address);
    await test.impersonateAccount({ address: kitchenOwner });
    await test.setBalance({ address: kitchenOwner, value: 10n ** 18n });
    try {
      return await use(kitchenOwner);
    } finally {
      await test.stopImpersonatingAccount({ address: kitchenOwner });
    }
  };
  const zeroFee = async (): Promise<void> => {
    await asKitchenOwner(async (kitchenOwner) => {
      const hash = (await rpc(url, "eth_sendTransaction", [
        {
          from: kitchenOwner,
          to: kitchen,
          data: encodeFunctionData({
            abi: kitchenAbi,
            functionName: "setExecutionFee",
            args: [0n],
          }),
        },
      ])) as Hex;
      const receipt = await client.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("clearing the Kitchen's fee reverted");
    });
  };

  const live = await releaseLive();
  if (live) {
    if (options.zeroFee) await zeroFee();
  } else if (
    (await kitchenLive()) ||
    (gate.authentication === "provenance" && (await has(kitchen)) && (await predictsPot()))
  ) {
    // Provenance preserves the CREATE3 family even when an upgrade changes the Pot init code.
    // Upgrade the existing proxy instead of clearing its code or touching previously minted Pots.
    await asKitchenOwner(async (kitchenOwner) => {
      const walletClient = createWalletClient({ transport: http(url) });
      await upgradeReleaseStack(
        { publicClient: client, walletClient, testClient: test },
        kitchenOwner,
        artifacts(),
      );
    });
    if (!(await releaseLive())) {
      throw new Error(
        `the fork's Kitchen failed the release check after upgrade: expected the released Pot and Router ${router} and deployed engine and Router code`,
      );
    }
    if (options.zeroFee) await zeroFee();
  } else {
    // `owner` is a dev account the node signs for, so a wallet with no local key sends as it.
    const walletClient = createWalletClient({ transport: http(url) });
    const deployed = await deployReleaseStack(
      { publicClient: client, walletClient, testClient: test },
      owner,
      artifacts(),
    );
    if (deployed.kitchen !== kitchen) {
      throw new Error(
        `the Kitchen landed at ${deployed.kitchen}, but the engine gates on ${kitchen}`,
      );
    }
    // The check that makes a mismatched Kitchen fail here, naming the cause, rather than as an
    // empty revert from the engine's gate on the first cook.
    const hash = (await read("potInitCodeHash")) as Hex;
    if (hash.toLowerCase() !== gate.potInitCodeHash.toLowerCase()) {
      throw new Error(
        `the deployed Kitchen reports potInitCodeHash ${hash}, but the engine gates on ` +
          `${gate.potInitCodeHash}: every Pot it mints would be refused`,
      );
    }
    if (!(await predictsPot())) {
      throw new Error(
        "the deployed Kitchen places a Pot elsewhere than this package's v12PredictPot does: a " +
          "cook the kit sends to a Pot it predicts would run nothing",
      );
    }
  }

  return {
    engine,
    router,
    kitchen,
    potInitCodeHash: gate.potInitCodeHash,
    kitchenAbi,
    potAbi,
    origin: live ? "live" : "deployed",
    ...(gate.scheme === "create3" && gate.potProxyInitCodeHash !== undefined
      ? { scheme: "create3" as const, potProxyInitCodeHash: gate.potProxyInitCodeHash }
      : {}),
  };
}
