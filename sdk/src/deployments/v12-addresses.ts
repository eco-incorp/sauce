/**
 * The deterministic addresses of the pinned Sauce v12 releases.
 *
 * `sync-engine-artifacts` assembles these from the `addresses.json` each of the four v12 releases
 * publishes and writes `artifacts/V12Deployments.json` — `dist/artifacts` in an installed package,
 * `src/artifacts` in a from-source tree — which `files: ["sdk/dist"]` carries into the tarball. It is
 * a JSON import, like `pot.ts`'s `V12EngineGate.json`, so no filesystem is read at run time and a
 * bundler inlines it; from a source checkout, run the sync before `tsc`.
 *
 * These are the deterministic addresses — CREATE3 on EVM, a fixed/derived keypair on SVM — so they are
 * `chainIndependent` / `clusterIndependent`: one address set, the same everywhere it is deployed. They
 * are ADDRESSES, not liveness: check code/programs on the target chain before use.
 */
import deployments from "../artifacts/V12Deployments.json" with { type: "json" };

/** One EVM contract as the release records it: the address plus its CREATE3 derivation metadata. */
export interface V12EvmContractRef {
  address: string;
  addressing?: "content";
  initCodeHash?: string;
  saltName?: string;
  rawSalt?: string;
  guardedSalt?: string;
  derivation?: string;
  /** Present on the Kitchen — it is a UUPS proxy. */
  proxyKind?: string;
  /** Fixed-address generation, where the release uses a named salt (Kitchen and quote Router). */
  generation?: number;
  note?: string;
}

/** How the current Kitchen places a Pot from its owner and salt. */
export interface V12PotDerivation {
  /** The Kitchen that deploys every Pot. */
  deployer: string;
  /**
   * keccak256 of the Pot's creation code: what the Kitchen's `potInitCodeHash()` reports. Up to
   * kitchen-evm 1.3.0 a Pot was `CREATE2(deployer, keccak256(abi.encode(owner, salt)),
   * initCodeHash)`. From kitchen-evm 1.4.0 (`scheme: "create3"`) it is NOT: nothing is ever
   * deployed at that CREATE2 address, and what is sent there is lost. Derive a Pot with
   * `v12PredictPot(owner, salt)`.
   */
  initCodeHash: string;
  saltFormula: string;
  derivation?: string;
  /**
   * `"create3"` from kitchen-evm 1.4.0: a Pot is `CREATE(CREATE2(deployer, gate salt,
   * potProxyInitCodeHash), 1)`, the gate salt `keccak256(abi.encode(owner, salt))`, with `, true`
   * for a fixed Router or a Shared Pot.
   */
  scheme?: "create3";
  /** CREATE3: the init-code hash of the proxy the Kitchen CREATE2s for each Pot. */
  potProxyInitCodeHash?: string;
  /** CREATE3: the hash of the Pot profile the engine authenticates. */
  potProfileHash?: string;
  /**
   * CREATE3: the Router a fixed-Router or Shared Pot minted on this release is fixed to. One minted
   * earlier keeps its own (`v12ReleaseSet(compiler)["kitchen-evm"].fixedRouter`), and cooks on the
   * installed engine like every Pot of the family (`potEngine`).
   */
  fixedRouter?: string;
}

/** One SVM program as the release records it. */
export interface V12SvmProgramRef {
  programId: string;
  label?: string;
  derivation?: string;
  upgradeAuthority?: string;
}

/** The assembled `V12Deployments.json`: release addresses and per-component provenance. */
export interface V12DeployedAddresses {
  /** The compiler version these releases were synced for: the row of `releases.json` they come
   *  from. Every program this SDK compiles is that compiler's output. */
  compiler: string;
  /** Legacy EVM Kitchen version; use `releases` for per-component versions. */
  version: string;
  /** Legacy EVM Kitchen commit; use `releases` for per-component commits. */
  commit: string;
  releases: Record<
    "v12-evm" | "kitchen-evm" | "v12-svm" | "kitchen-svm",
    { version: string; commit: string }
  >;
  evm: {
    chainIndependent: true;
    /** The CreateX-style factory every contract is deployed through. */
    factory: string;
    deployer: string;
    contracts: {
      /** The Huff interpreter runtime that executes Sauce bytecode. */
      engine: V12EvmContractRef;
      /** Swap surface every Pot's fallback delegatecalls into. */
      router: V12EvmContractRef;
      /** Generation-3 token-free quote service, independent of the Pot's execution Router. */
      quoteRouter: V12EvmContractRef;
      /** The UUPS Kitchen proxy — mints Pots and gates every cook. */
      kitchen: V12EvmContractRef;
      /** The Kitchen implementation behind the proxy. */
      kitchenImplementation: V12EvmContractRef;
    };
    pot: V12PotDerivation;
  };
  svm: {
    clusterIndependent: true;
    programs: {
      /** The SVM engine program — pass as `programId` to `createSauceSvmClient`. */
      engine: V12SvmProgramRef;
      /** The SVM Kitchen program every cook is gated to. */
      kitchen: V12SvmProgramRef;
    };
  };
}

/** The assembled release-address record. */
export function v12DeployedAddresses(): V12DeployedAddresses {
  return deployments as V12DeployedAddresses;
}

/** Legacy EVM Kitchen version. Engine versions are in `v12DeployedAddresses().releases`. */
export const v12DeployedVersion = (): string => v12DeployedAddresses().version;

/** The current EVM engine (interpreter runtime) address. */
export const v12EngineAddress = (): string => v12DeployedAddresses().evm.contracts.engine.address;

/** The current EVM Router address. */
export const v12RouterAddress = (): string => v12DeployedAddresses().evm.contracts.router.address;

/** Generation-3 quote service, independent of the content-addressed execution Router. */
export const v12QuoteRouterAddress = (): string =>
  v12DeployedAddresses().evm.contracts.quoteRouter.address;

/** The current EVM Kitchen (UUPS proxy) address — mints Pots and gates every cook. */
export const v12KitchenAddress = (): string => v12DeployedAddresses().evm.contracts.kitchen.address;

/** The current EVM Kitchen implementation address (behind the proxy). */
export const v12KitchenImplementationAddress = (): string =>
  v12DeployedAddresses().evm.contracts.kitchenImplementation.address;

/**
 * How the current Kitchen places a Pot. Use `v12PredictPot` for an address: since kitchen-evm 1.4.0
 * a Pot is CREATE3 (`scheme`).
 */
export const v12PotDerivation = (): V12PotDerivation => v12DeployedAddresses().evm.pot;

/** The current SVM engine program id — pass as `programId` to `createSauceSvmClient`. */
export const v12SvmEngineProgramId = (): string =>
  v12DeployedAddresses().svm.programs.engine.programId;

/** The current SVM Kitchen program id every cook is gated to. */
export const v12SvmKitchenProgramId = (): string =>
  v12DeployedAddresses().svm.programs.kitchen.programId;
