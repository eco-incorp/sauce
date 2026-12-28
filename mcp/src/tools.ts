/**
 * The tools: the `sauce` command's read-only half, one tool per command, each calling the function
 * that command calls (`sdk.ts`) with the inputs it takes. No tool signs or sends anything, and
 * none takes a key: a transaction comes back unsigned, for a wallet the caller holds.
 *
 * A tool that reads a chain uses the call's own `rpcUrl`, else the server's endpoint for that chain
 * from `--config`, else a built-in public endpoint, saying so in its notes, else says plainly that
 * it has none (`reach.ts`). Every result and every error is scrubbed of the first two, so no
 * endpoint URL — which usually carries a provider key — leaves the server.
 *
 * A tool that returns a transaction builds it only on a chain the release supports: on a preview
 * chain it is refused by the command's own gate (`sdk/src/cli/support.ts`), before any endpoint is
 * reached, and the refusal comes back as the result's `refused` (`refusedResult`) — the supported
 * chains, and how to ask for that one — which the calling agent can act on.
 */
import { createHash } from "node:crypto";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { formatUnits, type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import * as z from "zod";

import type { Endpoints } from "./config.js";
import { callFiles, DEFAULT_FILE, diskProgram } from "./files.js";
import type { RpcGuard } from "./guard.js";
import { callReach, type Reach } from "./reach.js";
import { toolTerms } from "./terms.js";
import type { WalletSession } from "./wallets.js";
import {
  actionsCommand,
  actionsProgram,
  addressDefinesOf,
  assumedBalances,
  cancelCommand,
  CANONICAL_CHAINS,
  type CanonicalChain,
  CHAIN_SUPPORT_NEW_ISSUE_URL,
  chainSupport,
  CliError,
  type CliFiles,
  type CommandOutput,
  compileCommand,
  type CompileInput,
  compileProgram,
  connect,
  connectAt,
  type CookInput,
  definesReach,
  expectingRevert,
  forkSnapshot,
  type ForkSnapshot,
  fundingFor,
  fundTransfers,
  globalsCommand,
  handoff,
  inspectCommand,
  inspectFile,
  keeping,
  keepsAny,
  kitchenFee,
  type LocalStores,
  MAX_V4_KEYS,
  nativeErc20,
  nativeSymbol,
  parseAccounts,
  parseAddress,
  parseChain,
  parseDefineMap,
  parseLamports,
  parsePin,
  parsePubkey,
  parseSalt,
  parseV4Key,
  parseVia,
  parseUint256,
  parseWei,
  plannedTransactions,
  poolsCommand,
  cookPotOf,
  potCommand,
  potRouterStatus,
  potState,
  POT_UNCHECKED,
  potTarget,
  PreviewChainError,
  type PreviewChainRefusal,
  previewRefusal,
  priceCommand,
  pricedChain,
  priceGiven,
  programChain,
  type ProgramInput,
  readPoolAt,
  reclaimCommand,
  refuseSignInput,
  TABLES_PER_RUN,
  registeredBalances,
  requirePot,
  requirePotOwner,
  requireSupported,
  resolvePriceTokens,
  signCommand,
  SIGNED_COOKS_ARE_EVM,
  type SignInput,
  simulateCommand,
  supportedChainNames,
  svmAssumedBalances,
  type SvmCookInput,
  svmPoolsCommand,
  svmPotCommand,
  svmPotFacts,
  svmPotState,
  svmPotWithFacts,
  svmPotTokenAccounts,
  svmSimulateCommand,
  svmTxCommand,
  svmVerifyCommand,
  tokenGiven,
  txCommand,
  unitsCommand,
  UsageError,
  verifyCommand,
  withoutShebang,
} from "./sdk.js";

/** Input bounds, so one call cannot hand the server unbounded work. */
export const LIMITS = {
  /** Characters of one program or module, or of an action document. */
  source: 256 * 1024,
  /** Modules besides the program. */
  modules: 32,
  /** Characters of every module together. */
  modulesTotal: 512 * 1024,
  /** Characters of hex: calldata, a payload, a program. */
  hex: 1024 * 1024,
  /** Entries of a list or map: defines, arguments, accounts, balances. */
  entries: 64,
  /** Characters of a plan's cursor: a staged program at its largest, compressed, in base64. */
  cursor: 4 * 1024 * 1024,
  /** Plans named at once, by their cursors. */
  plans: 8,
} as const;

// ---------------------------------------------------------------------------------------------
// Input schemas
// ---------------------------------------------------------------------------------------------

export const chainRef = z
  .union([z.string().min(1).max(64), z.number().int().nonnegative()])
  .describe(
    "The chain: its slug (base, ethereum, solana), an alias, or its numeric id (8453). " +
      "sauce_chains lists every one, and which the release supports.",
  );

/** An integer as a JSON number (exact to 2^53) or as a decimal or 0x-hex string. */
const integer = z.union([z.string().min(1).max(80), z.number().int().nonnegative()]);

export const RPC_URL = z
  .string()
  .min(1)
  .max(2048)
  .optional()
  .describe(
    "Optional: an RPC endpoint of your own for the chain, used for this call only. Without " +
      "it, the server's own endpoint for the chain, else a built-in public one, which can be " +
      "slow or rate-limited. It is never returned or logged. A server someone else runs sees " +
      "it, so pass only a key you would share with them, or run the server yourself. A server " +
      "served over HTTP reaches only public https endpoints.",
  );

/** A block to read at: a number (a JSON number, or decimal or 0x-hex text) or a tag. */
const BLOCK = z.union([z.string().min(1).max(80), z.number().int().nonnegative()]).optional();

/** A `block` input as the `--block` text the commands parse. */
const blockText = (block: string | number | undefined): string | undefined =>
  block === undefined ? undefined : integerText(block, "block");

export const PROGRAM = {
  source: z
    .string()
    .min(1)
    .max(LIMITS.source)
    .describe("The SauceScript program: the whole text of a .sauce.ts file."),
  file: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .describe(
      `The program's file name, for messages and for resolving its relative imports ` +
        `(default ${DEFAULT_FILE}).`,
    ),
  modules: z
    .record(z.string().min(1).max(256), z.string().max(LIMITS.source))
    .optional()
    .describe(
      "Other files the program imports by relative path, as path → text, each path from the " +
        "directory of `file` (lib/math.sauce.ts for ./lib/math.sauce.ts), inside which every " +
        "import stays. The server reads nothing from its own disk, but serves what the SDK ships " +
        "without being passed: @sauce/token, @sauce/router, ./artifacts/IERC20.json, " +
        "./artifacts/ISauceRouter.json and ./protocols/<slug>/<Export>.json.",
    ),
  chain: chainRef
    .optional()
    .describe(
      "The chain the program runs on: slug, alias or id. Default: the program's own " +
        "`// @chain <slug>` header line; with target svm alone, solana.",
    ),
  target: z
    .enum(["evm", "svm"])
    .optional()
    .describe("evm or svm, checked against the chain; svm alone means solana."),
  defines: z
    .record(
      z.string().min(1).max(128),
      z.union([z.string().max(100), z.number().int().nonnegative(), z.boolean()]),
    )
    .optional()
    .describe(
      "Low-level: compile-time values for names the program leaves undeclared. A program's " +
        "inputs are main's parameters, given as args; these are the compiler's own mechanism. " +
        "Each is an integer in base units (decimal or 0x hex; a string past 2^53), an EVM " +
        "address as 0x hex, a Solana key in base58 (Solana programs), true or false. A define " +
        "replaces the program's module-level const of that name.",
    ),
};

/** `path`, beside an optional `source`: on a server over stdio, whose caller is its own user. */
const PATH = z
  .string()
  .min(1)
  .max(1024)
  .describe(
    "Instead of source: the program's file on this machine, relative to the directory the " +
      "server runs in (or absolute), read when the call runs, with its relative imports read " +
      "beside it — as `sauce compile <file>` reads it. sourceSha256 in the result is that " +
      "file's sha256, to tie what was compiled or simulated to the file. Only a server over " +
      "stdio reads files; give source, or path, not both.",
  );

/** A compiling tool's program inputs: `source`, and over stdio `path` instead. Typed as both, with
 *  `source` optional, either way: over HTTP the schema holds `source` required and no `path`. */
function sourceInputs(local: boolean): {
  readonly source: z.ZodOptional<typeof PROGRAM.source>;
  readonly path: z.ZodOptional<typeof PATH>;
} {
  return (
    local
      ? { source: PROGRAM.source.optional(), path: PATH.optional() }
      : { source: PROGRAM.source }
  ) as { source: z.ZodOptional<typeof PROGRAM.source>; path: z.ZodOptional<typeof PATH> };
}

export const POT = {
  owner: z
    .string()
    .max(66)
    .optional()
    .describe(
      "The Pot's owner: a 0x address on an EVM chain; on Solana a public key, in base58 or as its " +
        "32 bytes of 0x hex. With the " +
        "salt it derives the Pot; only the owner may cook on it. To simulate (sauce_simulate) any " +
        "address will do: nothing is signed, and a missing Pot or balance is supplied.",
    ),
  salt: z
    .string()
    .max(256)
    .optional()
    .describe(
      "A label naming one of the owner's Pots; the salt is keccak256 of it. With neither salt " +
        "nor saltHex: the owner's default Pot (salt 0).",
    ),
  saltHex: z.string().max(66).optional().describe("Or the salt itself, 32 bytes of 0x hex."),
};

const ARGS = z
  .array(z.unknown())
  .max(LIMITS.entries)
  .optional()
  .describe(
    "main's runtime arguments, in order, as JSON values: an integer in base units as a decimal " +
      'string (or a number up to 2^53; negative for an Int256 parameter, such as "-5"), an ' +
      "address as 0x hex (on Solana a base58 key), bytes as 0x hex, a bool as true/false, an " +
      "array as an array, a tuple as an array of its fields or an object naming them. " +
      "sauce_compile's entryParams lists what main takes.",
  );

const COOK = {
  ...POT,
  pot: z
    .string()
    .max(64)
    .optional()
    .describe("EVM only: the Pot by its 0x address, instead of owner and salt."),
  value: integer
    .optional()
    .describe(
      "EVM only: the cook's value in wei — the Kitchen's execution fee plus any native " +
        "currency the program spends. Default: the fee, read from the chain (which needs an " +
        "endpoint: rpcUrl or the server's).",
    ),
  args: ARGS,
  accounts: z
    .record(z.string().min(1).max(64), z.string().max(256))
    .optional()
    .describe(
      "Solana only: each Account parameter main takes, by name: an address (base58, or its 32 " +
        "bytes as 0x hex), `pot` (the " +
        "Pot, signed for by the Kitchen), `owner`, `authority` (the account that signs the engine " +
        "call: the Pot, or the owner with via engine), `system` (the System Program), `pot:USDC` or `owner:USDC` (that holder's " +
        "associated account for a token, by symbol or mint), `@to:USDC` (that of main's " +
        "argument `to`), `mint:USDC` (the mint), `program:USDC` (its token program) or " +
        "`slot:@pool:USDC.vaultA` (a pool's account, read from the pool), " +
        '`pda:<program>:"seed",@to,u64:7` (an address the program derives for those seeds). ' +
        "sauce_compile's manifest lists them; one with a `derive` (an account the token methods " +
        "added, such as USDC.transfer(to, amount)'s, or one the program writes where it uses it, " +
        "such as Account.pda(program, [seeds])) is filled by itself, and named here only to " +
        "replace it. A slot derived from the Pot (`pot`, `pot:USDC`, `authority` through the " +
        "Kitchen) takes only the Pot's own account, so leave it out to derive it. So does a slot " +
        "derived from the owner (`owner`, `owner:USDC`, `authority` with via engine), and an " +
        "address one of them seeds: any other account there is refused.",
    ),
  via: z
    .enum(["kitchen", "engine"])
    .optional()
    .describe(
      "Solana only: how the cook reaches the engine. kitchen (the default) is the Kitchen's cook " +
        "on the owner's Pot: the program can hold and spend what the Pot owns. engine is the " +
        "engine's own paid cook, with no Kitchen and no Pot: the owner signs as the authority the " +
        "program acts with (accounts `owner` or `authority` where it needs one; no `pot` form, " +
        "and no program that uses `pot`, cooks there) and pays " +
        "the fee, and the program's own calls get one more level of CPI depth. Both pay the same " +
        "execution fee.",
    ),
  maxExecutionFee: integer
    .optional()
    .describe(
      "Solana only: the most the cook may pay in execution fee, in lamports. The fee is read from " +
        "the cluster and returned as `fee`; above this the call refuses before building anything. " +
        "Either way the cook signs the fee it read as its max_execution_fee.",
    ),
  lookupTables: z
    .array(z.string())
    .max(LIMITS.entries)
    .optional()
    .describe(
      "Solana only: address lookup tables (base58 or 0x hex) holding the cook's accounts, each read from " +
        "the cluster. An account listed in the transaction costs 32 bytes and one through a table " +
        "one byte, so a cook naming more accounts than one transaction lists fits through one.",
    ),
  rpcUrl: RPC_URL,
};

/** What a signed cook's owner signs beside its program (`sauce sign`'s flags), and `cancel`. */
const SIGNED_COOK = {
  value: integer
    .optional()
    .describe(
      "What the submitter sends with the cook, in wei, signed exactly: the Pot refuses any other " +
        "amount. Default 0: the Pot pays the Kitchen's fee itself, from its balance.",
    ),
  maxExecutionFee: integer
    .optional()
    .describe(
      "The most of the Kitchen's fee the Pot pays for this cook, in wei, signed. Default: the fee " +
        "read from the chain now (which needs an endpoint: rpcUrl or the server's).",
    ),
  nonce: integer
    .optional()
    .describe(
      "The nonce the cook runs once under. Default: random, so two outstanding signatures never " +
        "collide; nonces the owner allocates densely cost the submitter less gas.",
    ),
  deadline: integer
    .optional()
    .describe("The last unix second the cook may be submitted, inclusive. Or within, not both."),
  within: integer
    .optional()
    .describe(
      "How many seconds from now (the chain's latest block, else this server's clock) the cook " +
        "may be submitted. Default 3600.",
    ),
  submitter: z
    .string()
    .max(64)
    .optional()
    .describe("The only account that may submit the cook, a 0x address. Default: anyone."),
  cancel: z
    .array(integer)
    .min(1)
    .max(LIMITS.entries)
    .optional()
    .describe(
      "Instead of a program: nonces to cancel, so no signature for them ever runs. One " +
        "invalidateNonces per nonce word, on the Pot, from its owner.",
    ),
};

/** The owner's signature of a signed cook, made elsewhere: `sauce_signed_cook`'s alone. */
const SIGNATURE = z
  .string()
  .min(4)
  .max(LIMITS.hex)
  .optional()
  .describe(
    "The owner's signature of typedData, made elsewhere, as 0x hex: 65 bytes r‖s‖v, or what a " +
      "contract wallet's isValidSignature takes. Checked against the Pot's owner (needs owner, or " +
      "an endpoint to read it), then `cook` is built.",
  );

/** What a signed cook's result holds: the typed data and the cook, or a cancellation. */
export const SIGNED_COOK_OUTPUT = {
  chainId: z.number(),
  pot: z.string(),
  owner: z.string(),
  engine: z.string(),
  program: z.string(),
  value: z.string(),
  maxExecutionFee: z.string(),
  nonce: z.string(),
  deadline: z.string(),
  submitter: z.string(),
  typedData: z.looseObject({}),
  digest: z.string(),
  signature: z.string(),
  cook: z.looseObject({ to: z.string(), data: z.string(), value: z.string() }),
  deployPot: z.looseObject({ to: z.string(), data: z.string(), value: z.string() }),
  nonces: z.array(z.string()),
  transactions: z.array(z.looseObject({ what: z.string() })),
  from: z.string(),
  sent: z.array(z.looseObject({ hash: z.string(), status: z.string() })),
};

/**
 * A signed cook's inputs: `source` optional on either transport (a cancellation has no program),
 * and over stdio (`local`) `path` instead. Typed with `path` either way, as `sourceInputs` is.
 */
export function signedCookInputs(local: boolean) {
  return {
    ...PROGRAM,
    ...((local
      ? { source: PROGRAM.source.optional(), path: PATH.optional() }
      : { source: PROGRAM.source.optional() }) as {
      source: z.ZodOptional<typeof PROGRAM.source>;
      path: z.ZodOptional<typeof PATH>;
    }),
    ...POT,
    pot: z.string().max(64).optional().describe("Or the Pot itself, by its 0x address."),
    args: ARGS,
    ...SIGNED_COOK,
    rpcUrl: RPC_URL,
  };
}

const TOKEN_AMOUNTS = z
  .array(z.string().min(3).max(200))
  .max(LIMITS.entries)
  .optional()
  .describe(
    "Each <TOKEN|address>:<amount>: a symbol the chain registers or a 0x token address, and " +
      "the amount in whole tokens (USDC:1.5 is 1.5 USDC, exact through the token's decimals, and " +
      "USDC:1.2345678 refused, never rounded; USDC:1500000 is 1.5 million USDC, which notes point " +
      "out), or in base units with a trailing n as a bigint is written (USDC:1500000n is 1.5 " +
      "USDC); ETH:<amount> is the chain's native currency.",
  );

/** How many rehearsals one `sauce_simulate` call may hold. */
export const MAX_SCENARIOS = 16;

/** One of `sauce_simulate`'s scenarios: the call's program with other arguments, defines and
 *  balances. */
/** What a rehearsal is expected to revert with, rather than succeed. */
const EXPECT_REVERT = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe(
    "Expect the cook to revert with a reason containing this text (a guard's message, such as " +
      "bought below minTokens): the simulation is ok, with asExpected, only when it does, and " +
      "fails when the cook succeeds or reverts for another reason.",
  );

const SCENARIO = z.strictObject({
  args: ARGS,
  expectRevert: EXPECT_REVERT,
  defines: PROGRAM.defines.describe(
    "Defines for this scenario, laid over the call's own (a define compiles into the program).",
  ),
  assumeBalance: TOKEN_AMOUNTS.describe(
    "EVM only: the Pot's balances for this scenario, instead of the call's assumeBalance.",
  ),
});
type Scenario = z.infer<typeof SCENARIO>;

/** What a summary of a rehearsal keeps: whether it worked or why not, what main returned, what
 *  moved, each transaction's gas, and the block. */
const SUMMARY_FIELDS = [
  "ok",
  "reverted",
  "error",
  "expectRevert",
  "asExpected",
  "leftInPot",
  "chain",
  "block",
  "stage",
  "reason",
  "returnType",
  "returned",
  "gas",
  "gasKind",
  "transactions",
  "computeUnits",
  "computeStops",
  "computeBudget",
  "computeRefused",
  "noComputeStops",
  "fee",
  "transfers",
  "nativeTransfers",
  "balanceChanges",
  "tokenChanges",
  "lamportChanges",
] as const;

/** A rehearsal's result as `summary` returns it: {@link SUMMARY_FIELDS}, and the raw return data
 *  only where main declares no type to decode it as. */
export function simulateSummary(json: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries([
    ...SUMMARY_FIELDS.filter((field) => field in json).map((field) => [field, json[field]]),
    ...("returns" in json && !("returnType" in json) ? [["returns", json.returns]] : []),
  ]);
}

/**
 * What a rehearsal says of what the cook leaves in the Pot (`leftInPot`), as a note to pass on:
 * the outcome a person looks for in their wallet and does not find there. None when it leaves the
 * Pot nothing.
 */
export function leftInPotNote(json: Record<string, unknown>): string | undefined {
  const left = json.leftInPot as
    | ReadonlyArray<{
        token?: string;
        mint?: string;
        symbol?: string;
        amount: string;
        formatted?: string;
      }>
    | undefined;
  if (left === undefined || left.length === 0) return undefined;
  const amounts = left.map((each) => {
    const unit = each.symbol ?? each.token ?? each.mint;

    return each.formatted === undefined
      ? `${each.amount} ${unit} (base units)`
      : `${each.formatted} ${unit}`;
  });

  return (
    `After this cook the Pot holds ${amounts.join(", ")} of what it moved (leftInPot), not the ` +
    "owner's wallet: only another cook moves it out. Tell the user before building the " +
    "transaction. For it to end in their wallet, the program must send it there, or name the " +
    "wallet as the recipient of the call that produces it."
  );
}

// ---------------------------------------------------------------------------------------------
// Reading a call's arguments into the commands' inputs
// ---------------------------------------------------------------------------------------------

export type ProgramArgs = z.infer<z.ZodObject<typeof PROGRAM>>;
type CookArgs = Omit<ProgramArgs, "source"> &
  z.infer<z.ZodObject<typeof COOK>> & { readonly fund?: readonly string[] };

/** A program and the files it compiles from: what every compiling tool starts with. */
export interface Program {
  readonly input: ProgramInput;
  readonly files: CliFiles;
}

/** An integer argument as the text the commands parse; a JSON number only while it is exact. */
function integerText(value: string | number, name: string): string {
  if (typeof value === "string") return value;
  if (!Number.isSafeInteger(value)) {
    throw new UsageError(`${name}: ${value} is past 2^53 as a JSON number; give it as a string`);
  }

  return String(value);
}

function programOf(given: ProgramArgs, fallback?: CanonicalChain): Program {
  // A `#!` line, as a program file may start with, is blanked as the command blanks it.
  const args = { ...given, source: withoutShebang(given.source) };

  return programWith(args, carried(args), fallback);
}

/** The program and the modules a call carries, served as the commands read files. */
function carried(args: ProgramArgs): { readonly file: string; readonly files: CliFiles } {
  const moduleText = Object.values(args.modules ?? {});
  if (moduleText.length > LIMITS.modules) {
    throw new UsageError(`modules: at most ${LIMITS.modules} files`);
  }
  if (moduleText.reduce((sum, text) => sum + text.length, 0) > LIMITS.modulesTotal) {
    throw new UsageError(`modules: at most ${LIMITS.modulesTotal} characters in all`);
  }

  return callFiles(args.file, args.source, args.modules);
}

/** The sha256 of a program's text as given or read, in hex: what `sha256sum <file>` prints. */
export const sourceSha256 = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

/** A program as {@link programFrom} reads it: its text's sha256, and the same program compiled
 *  with other defines, from the same text (a scenario's). */
export interface ProgramFrom extends Program {
  readonly sourceSha256: string;
  withDefines(defines: ProgramArgs["defines"]): Program;
}

/** A program by `source`, or on a server over stdio (`local`) by `path`, read once. */
export function programFrom(
  given: Omit<ProgramArgs, "source"> & {
    readonly source?: string | undefined;
    readonly path?: string | undefined;
  },
  local: boolean,
  fallback?: CanonicalChain,
): ProgramFrom {
  const { path, source, ...rest } = given;
  let text: string;
  let args: ProgramArgs;
  let location: { readonly file: string; readonly files: CliFiles };
  if (path === undefined) {
    if (source === undefined) {
      throw new UsageError(
        local
          ? "missing source: the program's text, or path: its file"
          : "missing source: the program's text",
      );
    }
    text = source;
    args = { ...rest, source: withoutShebang(source) };
    location = carried(args);
  } else {
    if (!local) {
      throw new UsageError(
        "path names a file on the server's disk, which a server over HTTP never reads: give " +
          "the program's text as source",
      );
    }
    if (source !== undefined) throw new UsageError("give source or path, not both");
    if (rest.file !== undefined || rest.modules !== undefined) {
      throw new UsageError(
        "with path the program is that file and its imports are read beside it: give neither " +
          "file nor modules",
      );
    }
    const read = diskProgram(path, LIMITS.source);
    text = read.text;
    args = { ...rest, source: withoutShebang(read.text) };
    location = { file: read.file, files: read.files };
  }
  const withDefines = (defines: ProgramArgs["defines"]): Program =>
    programWith({ ...args, defines }, location, fallback);

  return { ...withDefines(args.defines), sourceSha256: sourceSha256(text), withDefines };
}

/** A program's inputs read into the commands' `ProgramInput`, its files given. */
function programWith(
  args: ProgramArgs,
  { file, files }: { readonly file: string; readonly files: CliFiles },
  fallback: CanonicalChain | undefined,
): Program {
  if (Object.keys(args.defines ?? {}).length > LIMITS.entries) {
    throw new UsageError(`defines: at most ${LIMITS.entries}`);
  }
  const chain = programChain(
    {
      ...(args.chain === undefined ? {} : { chain: String(args.chain) }),
      ...(args.target === undefined ? {} : { target: args.target }),
    },
    file,
    args.source,
    fallback,
  );
  const defines = parseDefineMap(args.defines ?? {}, "defines", chain.kind);
  definesReach(file, args.source, Object.keys(defines));
  // The defines written as addresses, which the compile report shows as one; any other value is the
  // integer it is.
  const addresses = addressDefinesOf(args.defines ?? {}, chain.kind);

  return {
    input: {
      file,
      text: args.source,
      chain,
      defines,
      ...(addresses.length === 0 ? {} : { addressDefines: addresses }),
    },
    files,
  };
}

const argsOf = (args: { readonly args?: readonly unknown[] | undefined }) =>
  args.args === undefined ? {} : { args: { from: "--args-json" as const, values: args.args } };

/** An EVM cook: the program on the Pot `owner`/`salt` or `pot` names. */
function evmCook(args: CookArgs, program: Program): CookInput {
  if (args.accounts !== undefined) {
    throw new UsageError(
      `accounts names a Solana program's accounts; a program on ${program.input.chain.slug} takes none`,
    );
  }
  for (const [name, given] of [
    ["via", args.via],
    ["maxExecutionFee", args.maxExecutionFee],
    ["lookupTables", args.lookupTables],
  ] as const) {
    if (given !== undefined) {
      throw new UsageError(
        `${name} is for a Solana cook, which can reach the engine through the Kitchen or ` +
          `directly; on ${program.input.chain.slug} a cook is the Pot's, and value carries the fee`,
      );
    }
  }

  if (args.owner === undefined && args.pot === undefined) {
    throw new UsageError(
      "give owner (the Pot's owner, whose Pot the cook runs on; to simulate, any address will do) " +
        "or pot (the Pot's address)",
    );
  }

  return {
    ...program.input,
    target: potTarget({ pot: args.pot, owner: args.owner, salt: args.salt, saltHex: args.saltHex }),
    ...(args.value === undefined
      ? {}
      : { value: parseWei("value", integerText(args.value, "value")) }),
    ...argsOf(args),
  };
}

/** A Solana cook: the program on the Kitchen Pot of `owner` and `salt`, with its accounts. */
function svmCook(args: CookArgs, program: Program, rpcUrl: string): SvmCookInput {
  if (args.pot !== undefined) {
    throw new UsageError(
      "on Solana a cook names its Pot by owner and salt, which the Kitchen derives it from: give " +
        "owner (and salt), not pot",
    );
  }
  if (args.value !== undefined) {
    throw new UsageError(
      "value is for EVM: on Solana the Kitchen's fee is read from the cluster, and lamports a " +
        "program spends come from its accounts",
    );
  }
  if (args.owner === undefined) {
    throw new UsageError("missing owner: whose Pot it is (a base58 public key)");
  }
  if (Object.keys(args.accounts ?? {}).length > LIMITS.entries) {
    throw new UsageError(`accounts: at most ${LIMITS.entries}`);
  }

  return {
    ...program.input,
    owner: parsePubkey("owner", args.owner),
    ...parseSalt(args.salt, args.saltHex),
    accounts: parseAccounts(
      Object.entries(args.accounts ?? {}).map(([name, value]) => `${name}=${value}`),
    ),
    ...argsOf(args),
    rpcUrl,
    ...(args.via === undefined ? {} : { via: parseVia(args.via, "via") }),
    ...(args.maxExecutionFee === undefined
      ? {}
      : {
          maxExecutionFee: parseLamports(
            "maxExecutionFee",
            integerText(args.maxExecutionFee, "maxExecutionFee"),
          ),
        }),
    ...(args.lookupTables === undefined
      ? {}
      : {
          lookupTables: args.lookupTables.map((table) => parsePubkey("lookupTables", table)),
        }),
  };
}

/** The unsigned cook of `program` with `args`'s Pot, value and arguments: `sauce tx`'s output. */
async function cookTransaction(
  args: CookArgs,
  program: Program,
  reach: Reach,
): Promise<CommandOutput> {
  const chain = program.input.chain;
  if (chain.kind === "svm") {
    if (args.fund !== undefined && args.fund.length > 0) {
      throw new UsageError(
        `fund is for EVM chains: on ${chain.slug} a program spends from the accounts it is given`,
      );
    }
    const rpcUrl = await reach.require(
      chain,
      args.rpcUrl,
      "A Solana cook transaction (its blockhash and the Kitchen's fee)",
    );

    return svmTxCommand(svmCook(args, program, rpcUrl), program.files);
  }
  const cook = evmCook(args, program);
  const transfers = args.fund === undefined ? [] : fundTransfers(args.fund, chain);
  const rpcUrl = await reach.endpoint(chain, args.rpcUrl);
  if (cook.value === undefined && rpcUrl === undefined) {
    throw new UsageError(
      `missing value: the cook pays the Kitchen's execution fee plus any native the program ` +
        `spends, and there is no endpoint for ${chain.slug} to read the fee from. Give value, in ` +
        "wei, or rpcUrl.",
    );
  }

  return txCommand(
    {
      ...cook,
      ...(rpcUrl === undefined ? {} : { rpcUrl }),
      ...(transfers.length === 0 ? {} : { transfers }),
      endpointOf: (other) => reach.endpoint(other, undefined),
    },
    program.files,
  );
}

/** A signed cook's call, as `sauce_signed_cook` and `sauce_sign` take it. */
export interface SignedCookArgs extends Omit<ProgramArgs, "source"> {
  readonly source?: string | undefined;
  readonly path?: string | undefined;
  readonly owner?: string | undefined;
  readonly salt?: string | undefined;
  readonly saltHex?: string | undefined;
  readonly pot?: string | undefined;
  readonly args?: readonly unknown[] | undefined;
  readonly value?: string | number | undefined;
  readonly maxExecutionFee?: string | number | undefined;
  readonly nonce?: string | number | undefined;
  readonly deadline?: string | number | undefined;
  readonly within?: string | number | undefined;
  readonly submitter?: string | undefined;
  readonly signature?: string | undefined;
  readonly cancel?: readonly (string | number)[] | undefined;
  readonly rpcUrl?: string | undefined;
}

/**
 * `sauce sign` for a call: the typed data of the cook it names and, given the owner's signature (or
 * signed by `signer`, `sauce_sign`'s wallet), the cook anyone submits; with `cancel`, the owner's
 * `invalidateNonces`, sent when `signer` signs. The wallet is unlocked only once the call is past
 * the release's gate and what refuses it before any read.
 */
export async function signedCookCall(
  args: SignedCookArgs,
  local: boolean,
  reach: Reach,
  signer?: { readonly address: Address; readonly unlock: () => Promise<PrivateKeyAccount> },
): Promise<ToolOutput> {
  const named = { pot: args.pot, owner: args.owner, salt: args.salt, saltHex: args.saltHex };
  if (args.cancel !== undefined) {
    const signing = (
      [
        ...["source", "path", "file", "modules", "defines", "target", "args", "value"],
        ...["maxExecutionFee", "nonce", "deadline", "within", "submitter", "signature"],
      ] as const
    ).find((name) => args[name] !== undefined);
    if (signing !== undefined)
      throw new UsageError(`${signing} signs a cook, and cancel signs none`);
    if (args.chain === undefined) throw new UsageError("missing chain: the chain the Pot is on");
    const chain = parseChain(String(args.chain), "chain");
    if (chain.kind !== "evm") throw new UsageError(SIGNED_COOKS_ARE_EVM);
    requireSupported("cancelling signed cooks", [chain]);
    // The Pot as the call names it, before any key or endpoint: a Pot of owner zero is refused
    // first; only a Pot left to the signer waits for it.
    const given = args.pot === undefined && args.owner === undefined ? undefined : potTarget(named);
    if (given !== undefined && "owner" in given) requirePotOwner(given.owner);
    const target = given ?? potTarget(named, signer?.address);
    const nonces = args.cancel.map((nonce) => parseUint256("cancel", integerText(nonce, "cancel")));
    const account = await signer?.unlock();
    const rpcUrl =
      account === undefined
        ? await reach.endpoint(chain, args.rpcUrl)
        : await reach.require(chain, args.rpcUrl, "Sending the cancellation");

    return fromCommand(
      await cancelCommand(
        { chain, target, nonces, ...(rpcUrl === undefined ? {} : { rpcUrl }) },
        account,
      ),
    );
  }
  const program = programFrom(args, local);
  const chain = program.input.chain;
  if (chain.kind !== "evm") throw new UsageError(SIGNED_COOKS_ARE_EVM);
  requireSupported("signing a cook", [chain]);
  const signed = Object.fromEntries(
    (["maxExecutionFee", "nonce", "deadline", "within"] as const).flatMap((name) => {
      const raw = args[name];

      return raw === undefined ? [] : [[name, parseUint256(name, integerText(raw, name))]];
    }),
  ) as Pick<SignInput, "maxExecutionFee" | "nonce" | "deadline" | "within">;
  const rpcUrl = await reach.endpoint(chain, args.rpcUrl);
  const input: SignInput = {
    ...program.input,
    target: potTarget(named, signer?.address),
    ...argsOf(args),
    ...signed,
    ...(args.value === undefined
      ? {}
      : { value: parseWei("value", integerText(args.value, "value")) }),
    ...(args.submitter === undefined
      ? {}
      : { submitter: parseAddress("submitter", args.submitter) }),
    ...(args.signature === undefined ? {} : { signature: hexArg(args.signature, "signature") }),
    ...(rpcUrl === undefined ? {} : { rpcUrl }),
  };
  // Before the wallet is unlocked.
  refuseSignInput(input, signer !== undefined);

  return fromCommand(await signCommand(input, program.files, await signer?.unlock()));
}

/** `sauce compile --json`: the command's own report, its defines among it. */
async function compiled(program: {
  readonly input: CompileInput;
  readonly files: CliFiles;
}): Promise<ToolOutput> {
  return fromCommand(await compileCommand(program.input, program.files));
}

/** The decimal `price` times `numerator / denominator`, to 24 decimal places. */
function scaled(price: string, numerator: bigint, denominator: bigint): string {
  const [whole = "0", fraction = ""] = price.split(".");
  const PLACES = 24;
  const units = BigInt(`${whole}${fraction.padEnd(PLACES, "0").slice(0, PLACES)}`);
  const result = (units * numerator) / denominator;
  const text = result.toString().padStart(PLACES + 1, "0");
  const integer = text.slice(0, -PLACES);
  const decimals = text.slice(-PLACES).replace(/0+$/, "");

  return decimals === "" ? integer : `${integer}.${decimals}`;
}

const HEX = /^0x(?:[0-9a-fA-F]{2})*$/;
/** A rehearsal's approver: it sends nothing, so there is nothing to approve and no one to ask. */
/** No one to ask: what a tool would need approved is refused, never assumed. */
const NO_APPROVER = {
  auto: false,
  canAsk: false,
  approve: async () => undefined,
} as const;
/** The name an actions document goes by in messages: it comes from the call, not a file. */
const ACTIONS_FILE = "actions.json";
const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

function hexArg(raw: string, what: string): Hex {
  if (!HEX.test(raw)) throw new UsageError(`${what}: not 0x-prefixed hex bytes`);

  return raw as Hex;
}

// ---------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------

/** What a tool returns: the command's JSON, and its notes — what must be true for it to land. */
export interface ToolOutput {
  readonly json: Record<string, unknown>;
  readonly notes?: readonly string[] | undefined;
  /** An error result whose structured content is still `json`: a rehearsal that reverted. */
  readonly isError?: boolean;
}

/** A pools listing cut to its `limit` deepest pools, `more` counting the rest. */
function limited(output: CommandOutput, limit: number | undefined): CommandOutput {
  const json = output.json as { pools?: unknown[] } | undefined;
  if (limit === undefined || json?.pools === undefined || json.pools.length <= limit) return output;

  return {
    ...output,
    json: { ...json, pools: json.pools.slice(0, limit), more: json.pools.length - limit },
  };
}

const fromCommand = (output: CommandOutput): ToolOutput => ({
  json: output.json,
  notes: output.notes,
});

/** Fields that hold a program's or a file's own text, or a plan's cursor, never reworded. */
const VERBATIM = new Set(["source", "text", "cursor"]);

/** `value` with every string passed through `scrub`, and put in the tools' words (`terms.ts`)
 *  unless it is a program's own text. */
function scrubbed(value: unknown, scrub: (text: string) => string, verbatim = false): unknown {
  if (typeof value === "string") return verbatim ? scrub(value) : toolTerms(scrub(value));
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map((each) => scrubbed(each, scrub, verbatim));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [scrub(k), scrubbed(v, scrub, VERBATIM.has(k))]),
    );
  }

  return value;
}

/** A failure as the one message the caller reads, scrubbed by `scrub` (the call's, by default
 *  the server's alone). */
export function errorText(
  error: unknown,
  scrub: (text: string) => string = callReach(
    { chainIds: [], endpoint: () => undefined },
    undefined,
  ).scrub,
): string {
  // The command's message, in the tools' words: an input where it names a flag.
  return toolTerms(scrub(error instanceof Error ? error.message : String(error)));
}

/**
 * A tool refused on a preview chain: an error result whose structured content is the refusal, as
 * `refused` — the supported chains, and for each preview chain the GitHub search for an existing
 * request, the prefilled new one, and the title, body and comment to post.
 */
export const refusedResult = (
  refusal: PreviewChainRefusal,
  scrub: (text: string) => string,
): CallToolResult => {
  const structured = scrubbed({ refused: refusal }, scrub) as Record<string, unknown>;

  return {
    isError: true,
    structuredContent: structured,
    content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
  };
};

const result = (output: ToolOutput, scrub: (text: string) => string): CallToolResult => {
  const notes = output.notes ?? [];
  const structured = scrubbed(
    { ...output.json, ...(notes.length === 0 ? {} : { notes }) },
    scrub,
  ) as Record<string, unknown>;

  return {
    ...(output.isError === true ? { isError: true } : {}),
    structuredContent: structured,
    content: [{ type: "text", text: JSON.stringify(structured, null, 2) }],
  };
};

/** Reads nothing, writes nothing: the result follows from the arguments. */
const PURE: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
/** May read a chain, through an endpoint, and never writes one. */
const READS_CHAIN: ToolAnnotations = { ...PURE, openWorldHint: true };

const notesSchema = z.array(z.string()).optional();

/**
 * A Solana cook's stops: each swap at a price's, worked out from its pool's tick arrays and its
 * share of the cook's compute units (`computeStops`), the units the venues were given between them
 * (`computeBudget`), and, where the cook ran out with the stops worked out three times, why
 * (`computeRefused`). A swap in a loop whose count is not written out, or is more runs than the cook
 * pays for, leaves no stop worked out, and `noComputeStops` says why (an uncounted loop over a Crema
 * pool, given by key or by address, only skips, and leaves the others worked out). A Crema pool's
 * stop says `why` it is skipped.
 */
const COMPUTE_STOPS = {
  computeStops: z
    .array(
      z.looseObject({
        pool: z.string(),
        label: z.string(),
        venue: z.string(),
        stop: z.string(),
        held: z.boolean(),
        skipped: z.boolean(),
        why: z.string().optional(),
        stopTick: z.number().optional(),
        stopPrice: z.string().optional(),
        deepTick: z.number().optional(),
        ticksToLimit: z.number(),
        estimatedUnits: z.number(),
        share: z.number(),
        rank: z.number(),
      }),
    )
    .optional(),
  computeBudget: z
    .looseObject({ venues: z.number(), cook: z.number(), measured: z.boolean() })
    .optional(),
  computeRefused: z.string().optional(),
  noComputeStops: z.string().optional(),
};

/** A refusal on a preview chain, as `refused` holds it (`sdk/src/cli/support.ts`). */
const REFUSED = z.looseObject({
  code: z.literal("preview-chain"),
  action: z.string(),
  message: z.string(),
  supportedChains: z.array(z.looseObject({ slug: z.string(), id: z.number(), name: z.string() })),
  previewChains: z.array(
    z.looseObject({
      slug: z.string(),
      id: z.number(),
      name: z.string(),
      request: z.looseObject({}),
    }),
  ),
});

/**
 * The output of a tool a preview chain refuses: every field optional, beside `refused`. A client
 * validates an error result's structured content against the tool's output schema too (the MCP
 * SDK's `callTool` does, once it has listed the tools), so a refusal — `{ refused }`, with none of
 * the fields a built transaction has — has to satisfy it.
 */
export function refusable<Shape extends z.ZodRawShape>(
  shape: Shape,
): { [K in keyof Shape]: z.ZodOptional<Shape[K]> } & { refused: z.ZodOptional<typeof REFUSED> } {
  return {
    ...(Object.fromEntries(
      Object.entries(shape).map(([key, field]) => [key, (field as z.ZodType).optional()]),
    ) as unknown as { [K in keyof Shape]: z.ZodOptional<Shape[K]> }),
    refused: REFUSED.optional(),
  };
}

/**
 * What a wallet's own MCP server takes from a result that carries transactions (`handoff.ts`):
 * passed whole, with nothing to convert.
 */
export const HANDOFF =
  "Each EVM transaction is itself the input of a wallet's send-transaction tool, such as " +
  "Phantom's evm_send ({ chainId, to, data, value, gas }, value and gas hex quantities), and the " +
  "result's `sendCalls` is the input of Coinbase Wallet's send_calls (every transaction in " +
  "order, as one atomic batch); a Solana `transaction` is what Phantom's solana_send takes.";

/** The sentence every tool that builds a transaction ends on. */
const UNSIGNED =
  "Nothing is signed or sent: the caller signs and sends with its own wallet or signer. " + HANDOFF;

/** What every tool that builds a transaction says about where it builds one. */
export const SUPPORTED_ONLY =
  `It builds transactions only on ${supportedChainNames()}, the chains this release supports. On ` +
  "any other (a preview chain: sauce_chains marks each) it is refused before any endpoint is " +
  "reached, with `refused`: the supported chains, the search for an existing request for that " +
  "chain and a prefilled new one, and the title, body and comment to post. Offer the user that " +
  "request; compile and the reads work on every chain, and simulate wherever the release is " +
  "deployed on the chain, preview chain or not.";

/** That sentence on a server with wallets (over stdio, unless `--no-wallets`). */
export const WALLET_UNSIGNED =
  "Nothing is signed or sent here: sign it with the user's own wallet. " +
  HANDOFF +
  " For experiments, sauce_wallet_send sends the whole result from one of this server's wallets.";

// ---------------------------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------------------------

/** What every tool can reach: the operator's endpoints, and over HTTP the guard callers' go through. */
export interface ToolContext {
  readonly endpoints: Endpoints;
  readonly guard?: RpcGuard;
  /** Over stdio: the caller is the server's own user, so a program may be named by `path` and
   *  read from disk. Never over HTTP. */
  readonly local?: boolean;
  /** Over stdio, unless `--no-wallets` or `--no-stores`: the wallets the server serves. Never
   *  over HTTP. */
  readonly wallets?: WalletSession;
  /**
   * Over stdio: the `sauce` command's stores the server keeps (`keep.ts`), as the command does.
   * Each tool call is a scope of them, so what its transactions do is kept as each lands, and said
   * in its notes. Never over HTTP.
   */
  readonly stores?: LocalStores;
}

/** What a send's description says becomes of the Pot records its result carries: kept by a server
 *  that keeps the Pot store, else the caller's to keep. */
export const potsKept = (context: ToolContext): string =>
  context.stores?.pots === undefined
    ? "to keep: this server keeps none"
    : "which this server also records in the sauce command's Pot store, as the command does " +
      "(sauce_pot_list lists them)";

/** How many tokens `sauce_globals` returns at a time. */
const TOKEN_PAGE = 200;

/** The names of the tools, in the order `tools/list` gives them. */
export const TOOL_NAMES = [
  "sauce_chains",
  "sauce_globals",
  "sauce_price",
  "sauce_units",
  "sauce_pools",
  "sauce_compile",
  "sauce_actions",
  "sauce_tx",
  "sauce_signed_cook",
  "sauce_pot",
  "sauce_reclaim",
  "sauce_simulate",
  "sauce_inspect",
  "sauce_verify",
] as const;

/** One tool's registration: what `tools/list` says of it, and what a call runs. */
export type ToolRegistrar = <Input extends z.ZodRawShape, Output extends z.ZodRawShape>(
  name: string,
  config: {
    readonly title: string;
    readonly description: string;
    readonly input: Input;
    readonly output: Output;
    readonly annotations: ToolAnnotations;
  },
  run: (args: z.infer<z.ZodObject<Input>>, reach: Reach) => Promise<ToolOutput> | ToolOutput,
) => void;

/**
 * Registers tools on `server` whose handlers return a ToolOutput; a throw becomes an error
 * result. Each call gets its own reach: its rpcUrl, scrubbed from everything it returns, and
 * released after.
 */
export function toolRegistrar(server: McpServer, context: ToolContext): ToolRegistrar {
  const { endpoints, guard, stores } = context;

  return (name, config, run) => {
    // A tool that builds a transaction: its result carries what a wallet's own tool takes, and on
    // a server that can send it, says how.
    const unsigned = config.description.includes(UNSIGNED);
    const sendable = context.wallets !== undefined && unsigned;
    server.registerTool(
      name,
      {
        title: config.title,
        description: sendable
          ? config.description.replace(UNSIGNED, WALLET_UNSIGNED)
          : config.description,
        // A tool that takes nothing declares no schema, so a call that sends no arguments is
        // still a call; every other refuses a field it does not know.
        inputSchema:
          Object.keys(config.input).length === 0 ? undefined : z.object(config.input).strict(),
        outputSchema: z.looseObject({ ...config.output, notes: notesSchema }),
        annotations: { title: config.title, ...config.annotations },
      },
      async (args: unknown) => {
        const reach = callReach(endpoints, guard);
        // What the call's transactions did that the server keeps, as each landed: said in its
        // result whether it succeeded or not, as the command says it whatever its exit.
        const kept: string[] = [];
        const call = async () => run(args as never, reach);
        try {
          const output = withPublicNotes(
            await (stores === undefined || !keepsAny(stores)
              ? call()
              : keeping({ stores, say: (line) => kept.push(line) }, call)),
            reach,
          );
          const keptOutput = {
            ...output,
            ...(unsigned ? { json: handoff(output.json) } : {}),
            ...(kept.length === 0 ? {} : { notes: [...(output.notes ?? []), ...kept] }),
          };

          return result(sendable ? withSendNote(keptOutput) : keptOutput, reach.scrub);
        } catch (error) {
          if (error instanceof PreviewChainError) return refusedResult(error.refusal, reach.scrub);
          // A public endpoint's failure (a rate limit) is the one an endpoint of your own fixes.
          const said = reach.publicNotes();
          // What the failure's setting adds (`CliError#notes`), as the command prints it after it.
          const noted =
            error instanceof CliError
              ? error.notes.map((note) => errorText(note, reach.scrub))
              : [];

          return {
            isError: true,
            content: [
              {
                type: "text",
                text: [
                  errorText(error, reach.scrub),
                  ...noted,
                  ...said,
                  ...kept.map(reach.scrub),
                ].join("\n"),
              },
            ],
          };
        } finally {
          reach.release();
        }
      },
    );
  };
}

/** `output` with what the call says of the chains it read through a built-in public endpoint. */
function withPublicNotes(output: ToolOutput, reach: Reach): ToolOutput {
  const said = reach.publicNotes();

  return said.length === 0 ? output : { ...output, notes: [...(output.notes ?? []), ...said] };
}

/** `output` with a note on sending it from a wallet, when it carries transactions to send. */
function withSendNote(output: ToolOutput): ToolOutput {
  // A Pot that is there already: its deployment is not to be sent.
  if (output.json.deployed === true) return output;
  try {
    const count = plannedTransactions(output.json).length;

    return {
      ...output,
      notes: [
        ...(output.notes ?? []),
        `To send ${count === 1 ? "it" : `these ${count}`} from one of this server's wallets: ` +
          "sauce_wallet_send { wallet, transaction: <this result> }. It simulates them first, " +
          "and holds them to the wallet's policy.",
      ],
    };
  } catch {
    return output;
  }
}

export function registerTools(server: McpServer, context: ToolContext): void {
  const { endpoints } = context;
  const local = context.local === true;
  const tool = toolRegistrar(server, context);

  tool(
    "sauce_chains",
    {
      title: "List the chains",
      description:
        "Lists every chain a Sauce program can run on, to choose the `chain` the other tools " +
        "take: each chain's slug, numeric id, name, kind (evm or svm) and aliases, `support`, " +
        `and \`endpoint\`. \`support\` is "supported" for ${supportedChainNames()}, where this ` +
        'release builds transactions, and "preview" for every other chain: programs compile ' +
        "there, and globals, price, pools and pot's prediction read, but the tools that build or " +
        "send a transaction refuse it (`refused` says " +
        "how to request the chain). `endpoint` is where this server reads the chain without the " +
        'call\'s rpcUrl: "config", its operator\'s endpoint; "public", a built-in public one, ' +
        'which can be slow or rate-limited; "none", only through the call\'s rpcUrl. Reads ' +
        "nothing.",
      input: {},
      output: {
        chains: z.array(
          z.looseObject({
            slug: z.string(),
            id: z.number(),
            kind: z.enum(["evm", "svm"]),
            support: z.enum(["supported", "preview"]),
            endpoint: z.enum(["config", "public", "none"]),
          }),
        ),
        supported: z.array(z.string()),
        requestChain: z.string(),
      },
      annotations: PURE,
    },
    () => ({
      json: {
        chains: CANONICAL_CHAINS.map((chain) => ({
          slug: chain.slug,
          id: chain.id,
          name: chain.name,
          kind: chain.kind,
          aliases: chain.aliases,
          support: chainSupport(chain),
          endpoint: endpoints.chainIds.includes(chain.id)
            ? "config"
            : endpoints.public?.chainIds.includes(chain.id) === true
              ? "public"
              : "none",
        })),
        supported: CANONICAL_CHAINS.filter((chain) => chainSupport(chain) === "supported").map(
          (chain) => chain.slug,
        ),
        requestChain: CHAIN_SUPPORT_NEW_ISSUE_URL,
      },
    }),
  );

  tool(
    "sauce_globals",
    {
      title: "List the names a program can use on a chain",
      description:
        "Lists the names a program on one chain may use without declaring them — use it before " +
        "writing a program, to call tokens and protocols by name instead of by address: token " +
        "symbols with their addresses and decimals, protocol namespaces with each contract's " +
        "address, the interfaces a program binds to an address (with `protocol`, the methods of " +
        "the namespace or interface it names), on Solana the venue namespaces " +
        "(`venues`: Orca.Whirlpool.swap(pool, tokenIn, tokenOut, amountIn, priceLimit, minOut) " +
        "and eight more, the pool found by key where the venue finds pools by key " +
        "(Orca.Whirlpool.pool(USDC, WSOL, 4)), each pool's accounts derived as the cook is " +
        "built; Crema's program takes withdrawals only, so Crema.CLMM's swap returns 0) and the " +
        "accounts a " +
        "program writes where it uses them (`accounts`: Account(key), Account.pda(program, " +
        "[seeds]), Account.systemProgram, pot.owner, USDC.accountOf(holder), …), the chain names, the " +
        "defines, and the @sauce/token functions. With no filter, everything but the chain's " +
        "tokenized stocks (Ethereum and Solana have over a thousand each; Base's include " +
        "Coinbase's, such as SPCXc for SpaceX; Solana's are Token-2022 mints, such as TSLAx), " +
        "which a program names like any token: `stocks` lists them and " +
        "`search` finds one by symbol, company name or ticker, each with its issuer, the " +
        "underlying's ticker and the issuer's list it was copied from. Tokens come " +
        `${TOKEN_PAGE} at a time: \`offset\` pages on. Reads nothing.`,
      input: {
        chain: chainRef,
        tokens: z.boolean().optional().describe("Only the token symbols."),
        protocols: z.boolean().optional().describe("Only the protocol namespaces."),
        stocks: z.boolean().optional().describe("Only the chain's tokenized stocks."),
        search: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe(
            "Only the tokens, stocks included, whose symbol, name, ticker or issuer contains " +
              "this text, without regard to case: spacex, SPCX, Tesla.",
          ),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(`The first token to return, for the next page (${TOKEN_PAGE} a page).`),
        protocol: z
          .string()
          .min(1)
          .max(100)
          .optional()
          .describe(
            "One namespace, as a program writes it (UniswapV4) or by its slug (uniswap-v4), " +
              "with its methods' signatures.",
          ),
      },
      output: { chain: z.looseObject({ slug: z.string(), id: z.number() }) },
      annotations: PURE,
    },
    (args) => {
      const output = fromCommand(
        globalsCommand({
          chain: parseChain(String(args.chain), "chain"),
          tokens: args.tokens === true,
          protocols: args.protocols === true,
          stocks: args.stocks === true,
          ...(args.protocol === undefined ? {} : { protocol: args.protocol }),
          ...(args.search === undefined ? {} : { search: args.search }),
        }),
      );
      // The command lists methods only for the namespace or interface `protocol` names: every
      // namespace's and interface's together are over a megabyte on Base.
      const tokens = output.json.tokens as unknown[] | undefined;
      // A page of tokens: `stocks` on Ethereum is over a thousand.
      const offset = args.offset ?? 0;
      const page =
        tokens === undefined
          ? {}
          : {
              tokens: tokens.slice(offset, offset + TOKEN_PAGE),
              ...(tokens.length > TOKEN_PAGE || offset > 0
                ? {
                    page: {
                      offset,
                      total: tokens.length,
                      ...(offset + TOKEN_PAGE < tokens.length ? { next: offset + TOKEN_PAGE } : {}),
                    },
                  }
                : {}),
            };
      return { ...output, json: { ...output.json, ...page } };
    },
  );

  tool(
    "sauce_price",
    {
      title: "Turn a price into a swap's limits, or read a pool's price",
      description:
        "The numbers a swap program takes, for a pair on an EVM chain: the pool's sqrtPriceX96 " +
        "for the pair's order (token0 is the lower address) — which is also a swap's " +
        "sqrtPriceLimitX96 — and, for selling (`sell`) and for buying (`buy`) the base token: " +
        "`priceLimit` and `maxAvgPrice`, input paid per output bought in base units times 1e18 " +
        "(the price times 10^(18 + tokenIn decimals - tokenOut decimals)), which are the " +
        "distributed swap's priceLimit and maxAvgPrice — `buy` for buying the base token with the " +
        "quote token; and `minAvgPrice`, the other way round (output received per input, a " +
        "floor for out * 1e18 >= minAvgPrice * spent), never to be passed as a maxAvgPrice. " +
        "`units` says each. Give the price one of three ways: `price` (a decimal), " +
        "`sqrtPriceX96` (to read it back), or `pool` with an endpoint, which reads that V3-style " +
        "pool (Uniswap V3, PancakeSwap V3, Aerodrome Slipstream) now and names its venue. With " +
        "slippageBps, `limits` gives each direction's sqrtPriceLimitX96 that far from the price, " +
        "and a priceLimit, maxAvgPrice and minAvgPrice that also pay the pool's fee (feePpm, or " +
        "the pool's own). Uniswap V3 and V4 and their forks share the arithmetic. Use it to set " +
        "a swap's limits, then pass them as defines or arguments.",
      input: {
        chain: chainRef,
        base: z
          .string()
          .min(1)
          .max(64)
          .describe(
            "The token the price is per one of: a symbol the chain registers (WETH, or a " +
              "tokenized stock's such as SPCXc, in any case), or <0x address>:<decimals>, or with " +
              "an endpoint a 0x address alone (its decimals read from the token).",
          ),
        quote: z
          .string()
          .min(1)
          .max(64)
          .describe(
            "The token the price is in: a symbol (USDC), or <0x address>:<decimals>, or with an " +
              "endpoint a 0x address alone.",
          ),
        price: z
          .string()
          .max(80)
          .optional()
          .describe("How many whole quote tokens one whole base token is worth, a decimal: 2700."),
        sqrtPriceX96: z
          .string()
          .max(80)
          .optional()
          .describe("A pool's sqrtPriceX96, a decimal integer, to read back as a price."),
        pool: z
          .string()
          .max(64)
          .optional()
          .describe(
            "A V3-style pool of the pair (0x address: Uniswap V3, PancakeSwap V3 or Aerodrome " +
              "Slipstream, as sauce_pools lists them), read now through an endpoint: its price, " +
              "tick, liquidity, fee and tick spacing, and its venue when the registry's factory " +
              "made it. (A V4 pool has no address; sauce_pools reads it by its key.)",
          ),
        slippageBps: z
          .number()
          .int()
          .min(0)
          .max(5000)
          .optional()
          .describe(
            "How far from the price each direction's limit sits, in basis points: 50 = 0.5%.",
          ),
        feePpm: z
          .number()
          .int()
          .min(0)
          .max(999_999)
          .optional()
          .describe(
            "The pool's fee in millionths (3000 = 0.3%), paid into each minAvgPrice. Default: the " +
              "pool's own when `pool` is given, else none.",
          ),
        rpcUrl: RPC_URL,
      },
      output: {
        price: z.string(),
        sqrtPriceX96: z.string(),
        token0: z.string(),
        token1: z.string(),
      },
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      const chain = pricedChain(parseChain(String(args.chain), "chain"));
      const given = [args.price, args.sqrtPriceX96, args.pool].filter((each) => each !== undefined);
      if (given.length !== 1) {
        throw new UsageError("give one of price, sqrtPriceX96, or pool (with an endpoint)");
      }
      // A pool is read now, and an address with no decimals given has them read from the token;
      // otherwise the call reaches no chain.
      const reads =
        args.pool !== undefined ||
        [args.base, args.quote].some((raw) => typeof tokenGiven(raw, chain) === "string");
      const rpcUrl = reads ? await reach.endpoint(chain, args.rpcUrl) : undefined;
      const client = rpcUrl === undefined ? undefined : await connect(rpcUrl, chain);
      const tokens = await resolvePriceTokens([args.base, args.quote], chain, client);
      const [base, quote] = [tokens[0]!, tokens[1]!];
      // The pool, read now through the command's own reader: `sauce price --pool`.
      if (args.pool !== undefined && client === undefined) {
        await reach.require(chain, args.rpcUrl, "Reading a pool");
      }
      const pool =
        args.pool === undefined
          ? undefined
          : await readPoolAt(client!, chain, parseAddress("pool", args.pool));
      const feePpm = args.feePpm ?? pool?.fee;
      const at = (price: { decimal: string } | { sqrtPriceX96: bigint }) =>
        priceCommand({ chain, base, quote, price });
      const now =
        pool === undefined
          ? at(priceGiven(args.price, args.sqrtPriceX96))
          : priceCommand({ chain, base, quote, price: { sqrtPriceX96: pool.sqrtPriceX96 }, pool });
      const json: Record<string, unknown> = { ...now.json };
      if (args.slippageBps !== undefined) {
        const price = now.json.price as string;
        const bps = BigInt(args.slippageBps);
        const fee = BigInt(feePpm ?? 0);
        const side = (output: CommandOutput, name: "sell" | "buy") =>
          output.json[name] as Record<string, unknown>;
        // The limit is the pool's price that far out; the floor also pays the pool's fee.
        const sellLimit = at({ decimal: scaled(price, 10_000n - bps, 10_000n) });
        const buyLimit = at({ decimal: scaled(price, 10_000n + bps, 10_000n) });
        const sellFloor = at({
          decimal: scaled(price, (10_000n - bps) * (1_000_000n - fee), 10_000n * 1_000_000n),
        });
        const buyFloor = at({
          decimal: scaled(price, (10_000n + bps) * 1_000_000n, 10_000n * (1_000_000n - fee)),
        });
        // priceLimit is fee-inclusive, as the distributed swap's: the floor's price, read as input
        // paid per output.
        json.limits = {
          slippageBps: args.slippageBps,
          feePpm: feePpm ?? 0,
          sell: {
            price: sellLimit.json.price,
            sqrtPriceLimitX96: side(sellLimit, "sell").sqrtPriceLimitX96,
            priceLimit: side(sellFloor, "sell").priceLimit,
            maxAvgPrice: side(sellFloor, "sell").maxAvgPrice,
            minAvgPrice: side(sellFloor, "sell").minAvgPrice,
          },
          buy: {
            price: buyLimit.json.price,
            sqrtPriceLimitX96: side(buyLimit, "buy").sqrtPriceLimitX96,
            priceLimit: side(buyFloor, "buy").priceLimit,
            maxAvgPrice: side(buyFloor, "buy").maxAvgPrice,
            minAvgPrice: side(buyFloor, "buy").minAvgPrice,
          },
        };
      }

      return { json, notes: now.notes };
    },
  );

  tool(
    "sauce_units",
    {
      title: "Turn an amount into a token's smallest unit, or back",
      description:
        "An amount of one token in whole tokens and in its smallest unit, the integer a " +
        "program's main takes as args: 1.5 USDC is 1500000 on Base (6 decimals). `amount` is " +
        "whole tokens (1.5, 1000) or base units ending in n (1500000n), as fund writes them; a " +
        "bare integer at or above 10^decimals is read as whole tokens and noted. The decimals " +
        "come from the registries the compile resolves (a symbol in any case: usdc is USDC); a " +
        "token the chain has no symbol for is named by its 0x address or Solana mint, with " +
        "`decimals`. An amount that would need rounding (a digit other than 0 past the " +
        "token's decimals: 1.5000000 USDC is exact, 1.2345678 USDC is not), or more than the " +
        "chain's token amounts hold, is refused, never rounded. Reads nothing.",
      input: {
        chain: chainRef,
        amount: z
          .string()
          .min(1)
          .max(100)
          .describe("Whole tokens (1.5), or the smallest unit ending in n (1500000n)."),
        token: z
          .string()
          .min(1)
          .max(64)
          .describe(
            "A symbol the chain registers (USDC, in any case), or a token's 0x address or " +
              "Solana mint with `decimals`.",
          ),
        decimals: z
          .number()
          .int()
          .min(0)
          .max(99)
          .optional()
          .describe("The token's decimals, for a token named by address or mint."),
      },
      output: {
        chain: z.string(),
        token: z.string(),
        decimals: z.number(),
        amount: z.string(),
        baseUnits: z.string(),
      },
      annotations: PURE,
    },
    (args) =>
      unitsCommand({
        chain: parseChain(String(args.chain), "chain"),
        amount: args.amount,
        token: args.token,
        ...(args.decimals === undefined ? {} : { decimals: args.decimals }),
      }),
  );

  tool(
    "sauce_pools",
    {
      title: "List a pair's price-limit pools on a chain",
      description:
        "Every pool of a pair on an EVM chain at the price-limit venues the registry records " +
        "there — Uniswap V3 and PancakeSwap V3 at each fee tier their factory enables, Aerodrome " +
        "Slipstream at each tick spacing of each CLFactory, hookless Uniswap V4 pools at the " +
        "keys 100:1, 500:10, 3000:60 and 10000:200 and any in v4Pools — read now through an " +
        "endpoint. Use it before a distributed or limit swap, to know which pools exist, how " +
        "deep each is and what each charges. `pools` holds those with liquidity, deepest " +
        "first (by liquidity at the pool's price): each pool's venue, the contract a program " +
        "finds it through (UniswapV3.Factory), its address (a V4 pool's poolId and key), fee " +
        "in millionths read from the pool (a V4 pool's LP fee and protocolFee), tickSpacing, " +
        "liquidity, tick and sqrtPriceX96, and two `sides`, paying tokenA for tokenB then the " +
        "reverse: `mid` and `taker` (pay tokens per buy token, before and with the fee), " +
        "`priceLimit` (the taker price as the distributed swap's priceLimit argument: pay base " +
        "units per buy base unit times 1e18) and `depth1Pct` (pay tokens, fee included, that " +
        "move the price 1% against the taker, through its ticks). `empty` lists the pools with " +
        "no liquidity at their price, which a swap skips; `checked`, what was looked at. Every " +
        "read is at one block, `block` (the latest, or the one given): pass it to " +
        "sauce_simulate's block to simulate on the prices a priceLimit was taken from. On Solana " +
        "(tokenA paid first): every pool at Raydium CLMM, PancakeSwap CLMM, Byreal, Stabble CLMM, " +
        "Orca Whirlpools, Cropper, DefiTuna and Phoenix (SOL naming WSOL), each with its fee, " +
        "liquidity, sides as above but for depth1Pct, `byKey` (how a program finds the pool by key: " +
        "Orca.Whirlpool.pool(USDC, WSOL, 4)), and `slots`: by the token paid, the nine accounts a swap " +
        "at the pool takes (program, pool, config, vaultA, vaultB, extra, ticks), unused ones the " +
        "System program, which a program given the pool as an Address argument derives itself; " +
        "`skipped` lists the pools the distributed swap skips, with why, every Crema pool among " +
        "them (Crema's program takes withdrawals only, so a swap there returns 0). With pay, " +
        "`chosen` and " +
        "`poolArgs`: the pools a distributed swap takes, in slot order, padded with the System " +
        "program (an empty slot), ready for its args.",
      input: {
        chain: chainRef,
        tokenA: z
          .string()
          .min(1)
          .max(80)
          .describe(
            "One token of the pair, paid in the first side: a symbol the chain registers " +
              "(USDC, or a tokenized stock's such as SPCXc, in any case), or a 0x address (its " +
              "decimals and symbol read from the token), or <0x address>:<decimals>; on Solana " +
              "a mint, in base58 or as its 32 bytes of 0x hex.",
          ),
        tokenB: z.string().min(1).max(80).describe("The other token, written the same ways."),
        v4Pools: z
          .array(z.string().min(3).max(16))
          .max(MAX_V4_KEYS)
          .optional()
          .describe(
            "More hookless Uniswap V4 pools to try, each by its key's <fee>:<tickSpacing>, the " +
              "fee in millionths: 50:1.",
          ),
        block: BLOCK.describe(
          "The block to read the pools at: a number, or latest, safe, finalized (default: latest).",
        ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe(
            "Return only this many pools, the deepest first; `more` counts the rest. A Solana " +
              "pair can have dozens, each with its slots both ways.",
          ),
        pay: z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe(
            "Solana only: choose the pools a distributed swap paying this token (one of the " +
              "pair) takes, and return `chosen`, `poolArgs` (those pools in slot order for the " +
              "program's args, every slot past the last chosen the System program) and " +
              "`accounts` (their slots' accounts, program0 … ticks32, for a program that takes " +
              "its slots as accounts).",
          ),
        priceLimit: z
          .string()
          .regex(/^\d+$/)
          .optional()
          .describe("With pay: only pools whose price with the fee is within this priceLimit."),
        perVenue: z.boolean().optional().describe("With pay: the deepest pool of each venue only."),
        slots: z
          .number()
          .int()
          .min(1)
          .max(9)
          .optional()
          .describe("With pay: how many slots the program has (default 4)."),
        rpcUrl: RPC_URL,
      },
      // One schema for both kinds of chain: what only an EVM chain's pools have (a block, a
      // contract, tickSpacing, sqrtPriceX96, `empty`) and what only Solana's have (a mint, a
      // program, `slots`, `skipped`) is optional.
      output: {
        chain: z.string(),
        block: z.string().optional(),
        tokens: z.array(
          z.looseObject({
            symbol: z.string(),
            address: z.string().optional(),
            mint: z.string().optional(),
            decimals: z.number(),
          }),
        ),
        sortedBy: z.string(),
        pools: z.array(
          z.looseObject({
            venue: z.string(),
            contract: z.string().optional(),
            program: z.string().optional(),
            pool: z.string().optional(),
            byKey: z.string().optional(),
            fee: z.number(),
            tickSpacing: z.number().optional(),
            liquidity: z.string().optional(),
            sqrtPriceX96: z.string().optional(),
            sides: z.array(
              z.looseObject({
                pay: z.string(),
                buy: z.string(),
                mid: z.string(),
                taker: z.string(),
                priceLimit: z.string(),
              }),
            ),
            slots: z.record(z.string(), z.looseObject({})).optional(),
          }),
        ),
        more: z.number().optional(),
        chosen: z
          .array(z.looseObject({ venue: z.string(), pool: z.string(), taker: z.string() }))
          .optional(),
        accounts: z.record(z.string(), z.string()).optional(),
        empty: z.array(z.looseObject({ venue: z.string(), why: z.string() })).optional(),
        skipped: z.array(z.looseObject({ venue: z.string(), why: z.string() })).optional(),
        checked: z.array(z.looseObject({ venue: z.string() })),
      },
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      const chain = parseChain(String(args.chain), "chain");
      if (chain.kind !== "evm") {
        if (args.v4Pools !== undefined || args.block !== undefined)
          throw new UsageError("v4Pools and block are for an EVM chain's pools");
        const url = await reach.require(chain, args.rpcUrl, "Listing a pair's pools");
        if (
          args.pay === undefined &&
          (args.priceLimit !== undefined || args.perVenue !== undefined || args.slots !== undefined)
        )
          throw new UsageError("priceLimit, perVenue and slots choose pools for pay");

        return fromCommand(
          limited(
            await svmPoolsCommand({
              chain,
              rpcUrl: url,
              tokens: [args.tokenA, args.tokenB],
              ...(args.pay === undefined
                ? {}
                : {
                    choose: {
                      pay: args.pay,
                      ...(args.priceLimit === undefined
                        ? {}
                        : { priceLimit: BigInt(args.priceLimit) }),
                      perVenue: args.perVenue === true,
                      ...(args.slots === undefined ? {} : { slots: args.slots }),
                    },
                  }),
            }),
            args.limit,
          ),
        );
      }
      if (args.pay !== undefined) throw new UsageError("pay chooses a Solana pair's pools");
      const v4Keys = (args.v4Pools ?? []).map((raw) => parseV4Key(raw, "v4Pools"));
      const rpcUrl = await reach.require(chain, args.rpcUrl, "Listing a pair's pools");
      const { client, block } = await connectAt(rpcUrl, chain, blockText(args.block));

      return fromCommand(
        limited(
          await poolsCommand({ chain, client, tokens: [args.tokenA, args.tokenB], v4Keys, block }),
          args.limit,
        ),
      );
    },
  );

  tool(
    "sauce_compile",
    {
      title: "Compile a SauceScript program",
      description:
        "Compiles a SauceScript program for a chain — use it to check a program and to learn " +
        "what it takes, before sauce_simulate or sauce_tx. The chain's token symbols, protocol " +
        "namespaces, chainId and the @sauce/token functions all resolve against that chain. " +
        "Returns the bytecode (0x hex) and its size in bytes, " +
        "`entryParams` (main's runtime parameters, which sauce_tx's args fill) and how they are " +
        "encoded (`entryEncoding`: ABI-v1), the defines " +
        "it was given, the compiler and the released engine it pairs with, and on Solana the " +
        "account `manifest` (the accounts a cook attaches, in order). A program that does not " +
        "compile is an error naming its line. Also `contracts`, each protocol contract it calls " +
        "with its address, and with args the `payload` (the program with main's arguments " +
        "appended, what a cook carries) and its size; on Solana, with args and accounts, the " +
        "cook's transaction size against the one-transaction limit. Reads no chain. " +
        "`sourceSha256` is the sha256 of the program's text. To check only that a program " +
        "compiles, omitBytecode leaves the bytecode out.",
      input: {
        ...PROGRAM,
        ...sourceInputs(local),
        omitBytecode: z
          .boolean()
          .optional()
          .describe(
            "Leave the bytecode (the hex) out of the result, keeping its size: to check that a " +
              "program compiles, and what it takes, without the bytes.",
          ),
        args: COOK.args,
        accounts: COOK.accounts,
        via: COOK.via.describe(
          "Solana only: size the Kitchen's cook (the default) or the engine's own paid cook, " +
            "which carries no Kitchen, Pot or salt.",
        ),
      },
      output: {
        chain: z.string(),
        chainId: z.number(),
        target: z.enum(["evm", "svm"]),
        bytecode: z.string().optional(),
        size: z.number(),
        sourceSha256: z.string(),
        entryEncoding: z.string(),
        entryParams: z.array(z.looseObject({ name: z.string(), type: z.string() })),
        derivedValues: z
          .array(z.looseObject({ name: z.string(), type: z.string(), derive: z.string() }))
          .optional(),
        defines: z.unknown(),
        manifest: z.unknown().optional(),
      },
      annotations: PURE,
    },
    async (args) => {
      const program = programFrom(args, local);
      if (args.accounts !== undefined && program.input.chain.kind !== "svm") {
        throw new UsageError(
          `accounts names a Solana program's accounts; a program on ${program.input.chain.slug} takes none`,
        );
      }
      if (args.via !== undefined && program.input.chain.kind !== "svm") {
        throw new UsageError(
          `via chooses how a Solana cook reaches the engine; a cook on ${program.input.chain.slug} ` +
            "is the Pot's",
        );
      }
      const output = await compiled({
        input: {
          ...program.input,
          ...argsOf(args),
          ...(args.accounts === undefined
            ? {}
            : {
                accounts: parseAccounts(
                  Object.entries(args.accounts).map(([name, value]) => `${name}=${value}`),
                ),
              }),
          ...(args.via === undefined ? {} : { via: parseVia(args.via, "via") }),
        },
        files: program.files,
      });
      const { bytecode: _bytecode, ...lean } = output.json;

      return {
        ...output,
        json: {
          ...(args.omitBytecode === true ? lean : output.json),
          sourceSha256: program.sourceSha256,
        },
      };
    },
  );

  tool(
    "sauce_actions",
    {
      title: "Compile an actions document, and build its cook",
      description:
        "Compiles an actions document — protocol operations written as JSON (swaps, bridges, " +
        "wraps, staking, lending, token moves), validated against its JSON Schema (resource " +
        "sauce://actions/schema.json; the sauce-actions skill lists every action) — into the " +
        "SauceScript program that runs them on a chain, as `sauce actions` does. Use it instead " +
        "of writing SauceScript when the task is a fixed sequence of protocol operations. Names " +
        "resolve on the chain it compiles for: tokens by registry symbol (USDC), contracts as " +
        "Namespace.Contract (AaveV3.Pool), pools by their factory's key; a document without a " +
        "chainId compiles on any chain that has its names, given `chain`. Returns sauce_compile's " +
        "report for the generated program (bytecode, size, entryParams, …) with `source` (the " +
        "generated SauceScript), `parameters` (the argument actions, in the order main takes " +
        "them as args) and the bindings it calls through; given owner or pot, also " +
        "`transaction`: the unsigned cook, exactly as sauce_tx returns it — on a preview chain " +
        "the report with `refused` instead of it. EVM chains only. " +
        `${UNSIGNED} ${SUPPORTED_ONLY}`,
      input: {
        program: z
          .union([z.string().min(2).max(LIMITS.source), z.looseObject({})])
          .describe(
            'The actions document: { "version": 1, "actions": [...] }, as an object or its JSON ' +
              'text. Amounts are base-unit integers as decimal strings; `recipient: "pot"` is ' +
              "the Pot. Leave chainId out to compile it for `chain`.",
          ),
        chain: chainRef
          .optional()
          .describe(
            "The chain to compile for (slug, alias or id). Needed when the document has no " +
              "chainId; one with a chainId compiles for that chain only.",
          ),
        target: z.enum(["evm"]).optional().describe("Always evm: actions run on EVM chains."),
        ...COOK,
      },
      output: {
        bytecode: z.string(),
        size: z.number(),
        source: z.string(),
        parameters: z.array(z.string()),
        transaction: z.looseObject({}).optional(),
        refused: REFUSED.optional(),
      },
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      const text = typeof args.program === "string" ? args.program : JSON.stringify(args.program);
      if (text.length > LIMITS.source) {
        throw new UsageError(`program: at most ${LIMITS.source} characters`);
      }
      const input = {
        file: ACTIONS_FILE,
        text,
        ...(args.chain === undefined ? {} : { chain: String(args.chain) }),
      };
      const report = await actionsCommand(input);
      const cook =
        args.owner !== undefined || args.pot !== undefined
          ? { input: await actionsProgram(input), files: callFiles(ACTIONS_FILE, text, {}).files }
          : undefined;
      // The report on every chain; its cook only on a supported one, before any endpoint.
      const refused =
        cook === undefined
          ? undefined
          : previewRefusal("building the cook transaction", [cook.input.chain]);
      const building =
        cook === undefined || refused !== undefined
          ? undefined
          : await cookTransaction(args, cook, reach);

      return {
        json: {
          ...report.json,
          ...(building === undefined ? {} : { transaction: building.json }),
          ...(refused === undefined ? {} : { refused }),
        },
        notes: [
          ...(report.notes ?? []),
          ...(building?.notes ?? []),
          ...(refused === undefined ? [] : [refused.message]),
        ],
      };
    },
  );

  tool(
    "sauce_tx",
    {
      title: "Build the unsigned cook transaction",
      description:
        "Builds the transaction that runs a program on its Pot, unsigned, for the Pot's owner to " +
        "sign — the last step, once sauce_compile succeeds (and, ideally, sauce_simulate). On " +
        "an EVM chain it returns { chainId, to: the Pot, data: Pot.cook(engine, program ++ " +
        "arguments), value }; only the owner may send it, and value (wei, hex) is the Kitchen's fee " +
        "plus any native the program spends — give it, or an endpoint to read the fee from, " +
        "which also says whether the Pot is deployed. When the endpoint shows the Pot has no " +
        "code yet, it returns { chainId, pot, transactions } instead: first Kitchen.deployPot " +
        "(marked deploysPot; any account may send it), then the cook — sign them in order and " +
        "send them with sauce_send, or pass the whole result to a wallet that sends a plan. " +
        "Each comes with `gas`, the limit to sign it with: the cook's estimated as if the " +
        "deployment had landed, with 30% room (a signer's own estimate, taken while the Pot " +
        "has no code, is far too low), the deployment's unless the endpoint does not report " +
        "it apart; a cook that would revert after the deployment, on a Pot not funded yet, has " +
        "none, and a note says why. On Solana, which needs an endpoint (the blockhash and the " +
        "fee), it returns { chain, via, feePayer, pot, fee, maxExecutionFee, createsPot, " +
        "transaction, cursor }: the Kitchen cook (or, via engine, the engine's own paid cook, " +
        "with no Pot) as a base64 transaction for the owner to sign; a Pot not created yet is " +
        "created by the same transaction (createsPot). A cook that needs more than one " +
        "transaction — a program too large for one, staged in a code buffer; accounts past one " +
        "transaction's list, through a lookup table; a token account or a Pot to create first " +
        "— comes as a plan: { step, plan, transactions: [{ what, transaction, feePayer }], " +
        "cursor } for its first step, every transaction base64 for the owner to sign on one " +
        "blockhash, sent in order by sauce_send with the cursor, which returns the next step; " +
        "a step with nothing to sign says why in `wait` (a lookup table in use only from the " +
        "next slot), and sauce_send with the cursor alone builds it then. A Solana cook its " +
        "simulation says would fail is not built: the result is an error carrying `fails` and " +
        "the simulation's `logs`, and its cursor, which sauce_send simulates again once what " +
        "the cook needs is there. A Solana swap at a price may be held to a stop, to lower the " +
        "risk that a pool runs the cook out of compute units: worked out here from its pool's " +
        "tick arrays and the cost table alone, with no simulation, the pool buying the most " +
        "per unit first. `computeStops` names each pool held short of its limit (`held`, its " +
        "`stopPrice`) or skipped (with `why` for a Crema pool), and `deepTick` where its walk " +
        "goes on into the furthest tick array its slot gives. sauce_simulate works the stops out " +
        "again against the units it measures, so the cook it reports can differ from this one, " +
        "and the cursor " +
        "sauce_send resumes sends this cook as built, its stops from the pools now. " +
        "Nothing needs a fresh keypair: the owner signs and pays every " +
        "transaction. `notes` say what must be " +
        "true for it to land: a funded Pot. `sourceSha256` is the sha256 of the program's text. " +
        `${UNSIGNED} ${SUPPORTED_ONLY}`,
      input: {
        ...PROGRAM,
        ...sourceInputs(local),
        ...COOK,
        fund: TOKEN_AMOUNTS.describe(
          "EVM only: tokens the owner transfers into the Pot before the cook, as transactions of " +
            "the plan after the Pot's deployment; each <TOKEN|address>:<amount>, as " +
            "assumeBalance; ETH:<amount> rides as the cook's value instead. Sent as one batch " +
            "(sendCalls), a smart wallet deploys, funds and cooks with one approval, or nothing " +
            "happens.",
        ),
      },
      output: refusable({
        chainId: z.number(),
        to: z.string(),
        data: z.string(),
        value: z.string(),
        pot: z.string(),
        transactions: z.array(z.looseObject({ what: z.string() })),
        createsPot: z.boolean(),
        transaction: z.string(),
        step: z.string(),
        plan: z.array(z.looseObject({ step: z.string(), what: z.string(), state: z.string() })),
        cursor: z.string(),
        sourceSha256: z.string(),
        ...COMPUTE_STOPS,
      }),
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      const program = programFrom(args, local);
      // Before any endpoint: the chain.
      requireSupported("building the cook transaction", [program.input.chain]);
      const output = await cookTransaction(args, program, reach);
      if (program.input.chain.kind === "svm") {
        return {
          json: { ...output.json, sourceSha256: program.sourceSha256 },
          notes: output.notes,
          // A cook its simulation says would fail is not built: the result says why, as an error.
          ...(output.exitCode === undefined ? {} : { isError: true }),
        };
      }
      const chain = program.input.chain;
      const rpcUrl = await reach.endpoint(chain, args.rpcUrl);
      const client = rpcUrl === undefined ? undefined : await connect(rpcUrl, chain);
      const fee = client === undefined ? undefined : await kitchenFee(client, chain);
      // The Pot: the cook's `to`, or, where the plan deploys it first, its `pot`.
      const pot = (output.json.pot ?? output.json.to) as Address;
      const owner =
        args.owner !== undefined
          ? parseAddress("owner", args.owner)
          : client === undefined
            ? undefined
            : (await potState(client, pot)).owner;

      return {
        json: {
          ...output.json,
          sourceSha256: program.sourceSha256,
          from: owner ?? null,
          kitchenFee:
            fee === undefined
              ? null
              : { wei: fee.toString(), native: formatUnits(fee, 18), readFrom: chain.slug },
        },
        notes: [
          ...(output.notes ?? []),
          ...(fee === undefined
            ? ["The Kitchen's fee was not read (no endpoint): value is as given."]
            : []),
          "sauce_tx does not simulate the cook: run sauce_simulate to see whether it reverts now.",
        ],
      };
    },
  );

  tool(
    "sauce_signed_cook",
    {
      title: "Build a signed cook: what a Pot's owner signs for anyone to submit",
      description:
        "A Private Pot's owner can sign a cook that another account submits, with the Pot's own " +
        "cookSigned: a relayer, a keeper, a solver, or anyone (submitter left out). This " +
        "compiles the program with its args, as sauce_tx does, and returns `typedData`, the " +
        "EIP-712 data the owner signs (eth_signTypedData_v4; any wallet's signTypedData): Cook " +
        "{ engine, program, value, maxExecutionFee, nonce, deadline, submitter } under the " +
        "Pot's domain, for this chain alone, every field signed, and `digest`. Given the owner's " +
        "`signature`, it checks it is theirs (a contract wallet's through ERC-1271, with an " +
        "endpoint) and returns `cook`, { chainId, to: the Pot, data: cookSigned(…), value }, " +
        "which the submitter sends with exactly `value` (wei, hex) and pays gas for, nothing " +
        "else: the Pot pays the Kitchen's fee itself, from its balance. value defaults to 0, " +
        "maxExecutionFee to the fee read now, nonce to a random one, the deadline to now plus " +
        "within (3600 seconds), submitter to anyone. With an endpoint it reads the Pot: one with " +
        "no code that owner (and salt) name still signs, and `deployPot`, Kitchen.deployPot, " +
        "comes with it for any account to send first; a Pot minted before signed cooks, a " +
        "Shared Pot or a contract that is not a Pot is refused. `notes` say who may submit it " +
        "and until when, the fee, and how to cancel it. With `cancel` (nonces) instead of a " +
        "program it returns the owner's invalidateNonces, one per nonce word, so those " +
        "signatures never run. EVM chains only. " +
        `${UNSIGNED} ${SUPPORTED_ONLY}`,
      input: { ...signedCookInputs(local), signature: SIGNATURE },
      output: refusable(SIGNED_COOK_OUTPUT),
      annotations: READS_CHAIN,
    },
    (args, reach) => signedCookCall(args, local, reach),
  );

  tool(
    "sauce_pot",
    {
      title: "Predict a Pot, build its deployment, and read what it holds",
      description:
        "A Pot is the owner's on-chain account that runs their programs and holds their " +
        "tokens. Its address is known before it exists: the released Kitchen derives it from " +
        "(owner, salt) — the current release's Pot, or an earlier release's Pot the owner already " +
        "has there, which cooks keep using. Returns `pot` and the unsigned deployment — on an EVM chain " +
        "Kitchen.deployPot as { to, data, value }, which any account may send (the Pot is the " +
        "owner's either way); on Solana the Kitchen's create_pot `instruction`, which the owner " +
        "signs. With an endpoint it also says `deployed` (null without one) — when true, do not " +
        "send the deployment — and reads what the cook will need: on an EVM chain the Kitchen's " +
        "fee (the least a cook's value can be) and the Pot's balance of the native currency and " +
        "of every token the chain registers but its tokenized stocks; on Solana the Pot's " +
        "associated token account for each registered mint but the tokenized stocks, whether it " +
        "exists, and its balance. Without an endpoint, where the Pot store records an earlier " +
        "release's Pot for the owner and salt, nothing says which of the two is theirs: the result " +
        "has `candidates` (this release's Pot and the earlier one, with the record's file, " +
        "transaction and block hash), no `pot` and no deployment, and sauce_tx and " +
        "sauce_signed_cook refuse until `pot` names one or an endpoint is given. On a preview chain the Pot " +
        "is predicted and read, and the deployment is left out: `refused` says why, and how to " +
        `request the chain. ${UNSIGNED} ${SUPPORTED_ONLY}`,
      input: {
        chain: chainRef,
        ...POT,
        balances: z
          .boolean()
          .optional()
          .describe(
            "With an endpoint, read the Pot's balances (default true); false skips those reads.",
          ),
        rpcUrl: RPC_URL,
      },
      output: {
        pot: z.string().optional(),
        owner: z.string(),
        salt: z.string(),
        deployed: z.boolean().nullable(),
        // The engine a cook on the Pot names, the Router a deployed Pot runs, and (Solana) the engine
        // that owns an existing Pot's account (`ownerEngine`, which cooks name only where it runs this
        // SDK's programs) or, where that is no engine this SDK knows, the program that does
        // (`ownerProgram`: no cook is built on it, so it has no `engine`).
        engine: z.string().optional(),
        ownerEngine: z.string().optional(),
        router: z.string().optional(),
        ownerProgram: z.string().optional(),
        refused: REFUSED.optional(),
      },
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      const chain = parseChain(String(args.chain), "chain");
      if (args.owner === undefined) throw new UsageError("missing owner: whose Pot");
      const salt = parseSalt(args.salt, args.saltHex);
      const rpcUrl = await reach.endpoint(chain, args.rpcUrl);
      const reading = rpcUrl !== undefined && args.balances !== false;
      const unchecked = `There is no endpoint for ${chain.slug}, so whether the Pot exists was not checked: pass rpcUrl to check.`;
      const deployedNote = "The Pot is deployed already: do not send the deployment.";
      if (chain.kind === "svm") {
        const target = { chain, owner: parsePubkey("owner", args.owner), ...salt };
        const output = await svmPotCommand(target);
        const state = rpcUrl === undefined ? undefined : await svmPotState(target, rpcUrl);
        const deployed = state === undefined ? null : state.created;
        const facts =
          state === undefined ? undefined : svmPotFacts(String(output.json.pot), state.read);
        const tokenAccounts = reading ? await svmPotTokenAccounts(target, rpcUrl!) : undefined;

        return {
          json: {
            // `engine` is the engine a cook on the Pot names, as for a Pot of the EVM chains: where
            // an account exists its own facts say it (the owner where it runs this SDK's programs,
            // the installed engine where it does not, none where no engine this SDK knows owns it),
            // and the prediction's installed engine stands for a Pot not created yet.
            ...(facts === undefined ? output.json : svmPotWithFacts(output.json, facts)),
            deployed,
            ...(tokenAccounts === undefined ? {} : { tokenAccounts }),
          },
          notes: [
            ...(output.notes ?? []),
            ...(deployed === null ? [unchecked] : deployed ? [deployedNote] : []),
            // What owns the Pot's address, as `sauce pot` says it: lamports only, an unknown program,
            // an earlier engine.
            ...(facts?.notes ?? []),
          ],
        };
      }
      const owner = parseAddress("owner", args.owner);
      const client = rpcUrl === undefined ? undefined : await connect(rpcUrl, chain);
      const at = await cookPotOf(chain, { owner, ...salt }, client);
      const output = potCommand({ chain, owner, ...salt }, at);
      const routerStatus = await potRouterStatus(client, at);
      const pot = at.pot;
      const state =
        at.deployed === undefined
          ? undefined
          : { deployed: at.deployed, ...(at.owner === undefined ? {} : { owner: at.owner }) };
      const deployed = state === undefined ? null : state.deployed;
      const fee = client === undefined ? undefined : await kitchenFee(client, chain);
      // The deployment returned is refused where the Kitchen would put the Pot elsewhere. An earlier
      // release's Pot (its output names its `release`) has none, and `cookPotOf` has told it from
      // the chain already.
      if (client !== undefined && state !== undefined && output.json.release === undefined) {
        await requirePot(client, chain, { owner, ...salt, pot, deployed: state.deployed });
      }
      const held =
        reading && client !== undefined ? await registeredBalances(client, chain, pot) : undefined;
      const native = nativeSymbol(chain);
      // Where the native coin is also an ERC-20 (Arc's USDC), its balance is read twice.
      const nativeToken = nativeErc20(chain.id);

      return {
        json: {
          ...output.json,
          ...(routerStatus.router === undefined ? {} : { router: routerStatus.router }),
          deployed,
          ...(fee === undefined
            ? {}
            : {
                kitchenFee: { wei: fee.toString(), native: formatUnits(fee, 18), symbol: native },
              }),
          ...(held === undefined
            ? {}
            : {
                balances: {
                  native: {
                    symbol: native,
                    wei: held.native.toString(),
                    formatted: formatUnits(held.native, 18),
                  },
                  tokens: held.tokens.map((token) => ({
                    symbol: token.symbol,
                    address: token.address,
                    balance: token.balance === null ? null : token.balance.toString(),
                    formatted:
                      token.balance === null ? null : formatUnits(token.balance, token.decimals),
                  })),
                },
              }),
        },
        notes: [
          ...(output.notes ?? []),
          ...routerStatus.notes,
          ...(deployed === null ? [unchecked, POT_UNCHECKED] : deployed ? [deployedNote] : []),
          ...(held === undefined || nativeToken === undefined
            ? []
            : [
                `On ${chain.name} the native coin is ${native}, and the token at ` +
                  `${nativeToken.address} is the same balance: balances.native (18 decimals) and ` +
                  `that token's entry (${nativeToken.decimals}) read it twice, so do not add them.`,
              ]),
        ],
      };
    },
  );

  tool(
    "sauce_reclaim",
    {
      title: "List and close a Solana owner's leftover code buffers and lookup tables",
      description:
        "Lists what a Solana owner has open from its cooks, and the rent it holds: the Kitchen " +
        "code buffers a staged program ran from (a plan given up on, or never finished, leaves " +
        "one) and the address lookup tables its accounts went through (the owner's tables " +
        "holding the Kitchen's fee config, which every Sauce cook's table holds; lookupTables " +
        "names tables outright, as some endpoints refuse the scan). Returns `buffers`, " +
        "`lookupTables` (each `state`: active, deactivating with `closableFromSlot`, or " +
        "closable), `lamports` in all, and `transactions`, base64 for the owner to sign, on one " +
        "blockhash: each buffer's close (its rent back at once), each active table's " +
        "deactivation, each closable table's close. A table closes in two steps a cluster keeps " +
        "about 512 slots (three and a half minutes) apart: call again after the deactivation " +
        "to get its close; it serves cooks until then, and none after. keepTables leaves the " +
        "tables, for later cooks naming the same accounts. Nothing in use is closed: a buffer " +
        "or an active table a transaction named in the last 300 slots (about two minutes) is " +
        "listed with `inUse` and `freeFromSlot`, and left open, as a cook built for it may " +
        "still land, and one whose history the endpoint cannot read is kept so too " +
        "(`historyUnread`, said in a note); `keep` takes the cursors of plans still under way, " +
        "whose buffers and " +
        "tables stay open (`kept`) however long their cooks wait. A call takes 32 code buffers " +
        "and 24 lookup tables at most (the tables it can act on first); `remaining` counts the " +
        "rest, for a call once these are closed. Send the signed transactions " +
        `with sauce_send. ${UNSIGNED} Solana only. ${SUPPORTED_ONLY}`,
      input: {
        chain: chainRef,
        owner: z
          .string()
          .min(32)
          .max(66)
          .describe("The owner: a public key, in base58 or as its 32 bytes of 0x hex."),
        lookupTables: z
          .array(z.string().min(32).max(66))
          .max(TABLES_PER_RUN)
          .optional()
          .describe(
            `Lookup tables to close, by address, ${TABLES_PER_RUN} at most (default: the ` +
              "owner's, scanned for).",
          ),
        keepTables: z
          .boolean()
          .optional()
          .describe("Close the code buffers only, and leave the lookup tables."),
        keep: z
          .array(z.string().min(1).max(LIMITS.cursor))
          .max(LIMITS.plans)
          .optional()
          .describe(
            "Plans still under way, by the cursors sauce_tx or sauce_send returned: their code " +
              "buffers and lookup tables are left open.",
          ),
        rpcUrl: RPC_URL,
      },
      output: refusable({
        owner: z.string(),
        buffers: z.array(z.looseObject({ codeBuffer: z.string() })),
        lookupTables: z.array(z.looseObject({ address: z.string(), state: z.string() })),
        lamports: z.string(),
        transactions: z.array(z.looseObject({ what: z.string(), transaction: z.string() })),
      }),
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      const chain = parseChain(String(args.chain), "chain");
      if (chain.kind !== "svm") {
        throw new UsageError(
          `sauce_reclaim is Solana's: a cook on ${chain.slug} leaves no code buffer or lookup ` +
            "table open",
        );
      }
      requireSupported("closing what Sauce left open", [chain]);
      const rpcUrl = await reach.require(chain, args.rpcUrl, "Reading the owner's accounts");

      return fromCommand(
        await reclaimCommand({
          chain,
          owner: parsePubkey("owner", args.owner),
          rpcUrl,
          lookupTables: (args.lookupTables ?? []).map((at) => parsePubkey("lookupTables", at)),
          ...(args.keepTables === true ? { keepTables: true } : {}),
          ...(args.keep === undefined ? {} : { keep: args.keep }),
        }),
      );
    },
  );

  tool(
    "sauce_simulate",
    {
      title: "Simulate a cook, with no key and nothing sent",
      description:
        "Simulates the cook from the Pot's owner on the chain as it is now, to see what it would " +
        "do before building the transaction with sauce_tx. It runs wherever the release's engine " +
        "and Kitchen are deployed on the chain, preview chain or not, and where they are not it " +
        "stops, naming the missing contract. Needs an endpoint (rpcUrl, or the " +
        "server's). EVM: through eth_simulateV1 (else eth_call with state overrides; `path` " +
        "says which), on a Pot that need not be deployed yet — the simulation deploys it first, " +
        "and `transactions` gives each transaction's gas (Kitchen.deployPot, then the cook). " +
        "Returns ok, gas, what main returns, the ERC-20 transfers and approvals, native " +
        "transfers and each address's net balance change, and first `leftInPot`: what the Pot " +
        "holds after the cook of the tokens it moved, which stays in the Pot, not the owner's " +
        "wallet, until another cook moves it (empty when it leaves nothing; a note says so " +
        "otherwise, to tell the user). A cook that reverts is an ERROR " +
        "result, led by reverted: true and error (the decoded reason), with ok: false and the " +
        "`stage` it reverts at: it did not work. expectRevert holds a simulation of a guard to " +
        "its revert instead (ok, and asExpected, only when it reverts with that reason). " +
        "assumeBalance gives the " +
        "Pot balances for the simulation only; fund simulates pulling tokens from the owner into " +
        "the Pot in the cook, the Pot credited what they would bring. block pins the chain's " +
        "state (sauce_pools' block, to simulate on the prices a limit was taken from). " +
        "`scenarios` simulates one program several times — each its own args, defines and " +
        "balances, all at one block — with one result each. summary returns only what decides " +
        "a trade: ok or the reason, what main returns, leftInPot, balance changes, transfers, " +
        "each transaction's gas and the block. Solana: the Kitchen cook simulated from the owner (a " +
        "missing Pot created first), or via engine the engine's own paid cook with no Pot: " +
        "compute units, the fee, each token account's change and `leftInPot` (the Pot's token " +
        "accounts left holding something), or the reason and the program logs; a cook too large for one " +
        "transaction, or given assumeBalance, in a local copy of the accounts it names (`path`), " +
        "its program staged as sauce run stages it. A Solana swap at a price may be held to a " +
        "stop that keeps its pool within its share of the cook's compute units, the pool " +
        "buying the most per unit first (`computeStops`: each pool held short of its limit, " +
        "`held` with its `stopPrice`, or `skipped` (with `why` for a Crema pool), and `deepTick` " +
        "where its walk goes on into the furthest tick array its slot gives): a cook that runs " +
        "out of units anyway is " +
        "simulated again with the stops tightened, twice, then refused (`computeRefused`). " +
        "The cook simulated can differ from the one sauce_tx builds, which takes the stops " +
        "from the cost table alone. `sourceSha256` is the " +
        "sha256 of the program's text. Nothing is signed or sent.",
      input: {
        ...PROGRAM,
        ...sourceInputs(local),
        ...COOK,
        assumeBalance: TOKEN_AMOUNTS.describe(
          "Balances the Pot holds for this simulation only. Each <TOKEN|address>:<amount>, the " +
            "amount in whole tokens (USDC:2 is 2 USDC), or base units ending in n " +
            "(USDC:2000000n); ETH:<amount> for an EVM chain's native currency. EVM: by state " +
            "override. Solana: in a local copy of the accounts the cook names (the Pot's token " +
            "account for the mint, or the owner's via engine), as a cook too large for one " +
            "transaction is simulated too.",
        ),
        fund: TOKEN_AMOUNTS.describe(
          "EVM only: tokens the cook would pull from the owner into the Pot before the program " +
            "runs; with no key here, the Pot is credited them instead. Each " +
            "<TOKEN|address>:<amount>, as assumeBalance.",
        ),
        fundMode: z
          .enum(["permit2", "permit", "allowance", "transfer"])
          .optional()
          .describe("How fund pulls (default permit2)."),
        sweep: z
          .boolean()
          .optional()
          .describe("With fund: return what is left of each funded token to the owner afterwards."),
        block: BLOCK.describe(
          "EVM only: the block to simulate on, a number, or latest, safe, finalized (default: " +
            "latest).",
        ),
        scenarios: z
          .array(SCENARIO)
          .min(1)
          .max(MAX_SCENARIOS)
          .optional()
          .describe(
            `Up to ${MAX_SCENARIOS} simulations of the same program, in order, all at one block ` +
              "(block, or the latest when the call starts); on Solana, all in local copies of one " +
              "read of the accounts, at one slot. Each scenario's args and " +
              "assumeBalance replace the call's own; its defines are laid over the call's. " +
              "Each takes its own expectRevert. The result is { ok: every scenario ok, block, " +
              "scenarios: [one result each, or its error] }, an error result unless every one is ok.",
          ),
        expectRevert: EXPECT_REVERT,
        summary: z
          .boolean()
          .optional()
          .describe(
            "Return only ok or the revert reason, what main returns (decoded), what stays in " +
              "the Pot (leftInPot), balance changes, transfers, each transaction's gas and the " +
              "block: none of the state overrides, approvals or other logs.",
          ),
      },
      output: {
        ok: z.boolean(),
        reverted: z.boolean().optional(),
        error: z.string().optional(),
        expectRevert: z.string().optional(),
        asExpected: z.boolean().optional(),
        sourceSha256: z.string(),
        leftInPot: z.array(z.looseObject({ amount: z.string(), before: z.string() })).optional(),
        scenarios: z.array(z.looseObject({ ok: z.boolean() })).optional(),
        ...COMPUTE_STOPS,
      },
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      const program = programFrom(args, local);
      const chain = program.input.chain;
      const rpcUrl = await reach.require(chain, args.rpcUrl, "Simulating");
      if (args.block !== undefined && chain.kind === "svm") {
        throw new UsageError(
          "block is for EVM chains: a Solana endpoint simulates on the cluster as it is",
        );
      }
      // One rehearsal, its scenario's args, defines and balances over the call's own.
      const rehearse = async (
        each: Scenario,
        block: string | undefined,
        snapshot?: ForkSnapshot,
      ): Promise<ToolOutput> => {
        const expected = each.expectRevert ?? args.expectRevert;
        const held = (output: CommandOutput): ToolOutput => {
          const result = fromCommand(
            expected === undefined ? output : expectingRevert(output, expected),
          );
          const left = leftInPotNote(result.json);

          return left === undefined
            ? result
            : { ...result, notes: [...(result.notes ?? []), left] };
        };
        const scenario = {
          ...args,
          ...(each.args === undefined ? {} : { args: each.args }),
          ...(each.assumeBalance === undefined ? {} : { assumeBalance: each.assumeBalance }),
        };
        const built =
          each.defines === undefined
            ? program
            : program.withDefines({ ...(args.defines ?? {}), ...each.defines });
        const funding = {
          chain,
          rpcUrl,
          fund: scenario.fund ?? [],
          ...(scenario.fundMode === undefined ? {} : { mode: scenario.fundMode }),
          sweep: scenario.sweep === true,
          // A rehearsal: nothing sent, no key, so the pulls are credited rather than signed.
          send: false,
          approver: NO_APPROVER,
        };
        if (chain.kind === "svm") {
          fundingFor(funding);
          const assumed = svmAssumedBalances(scenario.assumeBalance ?? [], chain);

          return held(
            await svmSimulateCommand(
              {
                ...svmCook(scenario, built, rpcUrl),
                ...(assumed.length === 0 ? {} : { assume: assumed }),
                ...(snapshot === undefined ? {} : { snapshot }),
              },
              built.files,
            ),
          );
        }
        const cook = evmCook(scenario, built);
        const assume = assumedBalances(scenario.assumeBalance ?? [], chain);
        const fund = fundingFor(funding);

        return held(
          await simulateCommand(
            {
              ...cook,
              rpcUrl,
              assume,
              ...(fund === undefined ? {} : { fund }),
              ...(block === undefined ? {} : { block }),
            },
            built.files,
          ),
        );
      };
      const shaped = (json: Record<string, unknown>) =>
        args.summary === true ? simulateSummary(json) : json;
      if (args.scenarios === undefined) {
        const output = await rehearse({}, blockText(args.block));

        // A revert nobody expected is an error result: the call did not do what was asked.
        return {
          json: { ...shaped(output.json), sourceSha256: program.sourceSha256 },
          notes: output.notes,
          isError: output.json.ok === false,
        };
      }
      // Every scenario on one block: the one given, or the latest now, read once. On Solana, one
      // local copy's reads: the accounts and the slot the first scenario read, every one rehearsed
      // on a fresh copy of them.
      const block =
        chain.kind === "svm"
          ? undefined
          : (await connectAt(rpcUrl, chain, blockText(args.block))).block.toString();
      const snapshot = chain.kind === "svm" ? forkSnapshot() : undefined;
      const results: Array<Record<string, unknown>> = [];
      for (const [index, each] of args.scenarios.entries()) {
        try {
          const output = await rehearse(each, block, snapshot);
          const notes = output.notes ?? [];
          results.push({
            index,
            ...shaped(output.json),
            ...(notes.length === 0 ? {} : { notes }),
          });
        } catch (error) {
          // One scenario's mistake is its own result; the others still run.
          results.push({
            index,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      const ok = results.every((each) => each.ok === true);

      return {
        json: {
          ok,
          sourceSha256: program.sourceSha256,
          ...(block === undefined ? {} : { block }),
          ...(snapshot?.slot === undefined ? {} : { slot: snapshot.slot.toString() }),
          scenarios: results,
        },
        isError: !ok,
      };
    },
  );

  tool(
    "sauce_inspect",
    {
      title: "Take a call or a program apart",
      description:
        "Reads a transaction, calldata or program back into what its author wrote — use it to " +
        "check what you are about to sign, or what landed: a Pot.cook (its engine and its " +
        "program), a Kitchen.deployPot (the Pot it makes), an ERC-20 call, or a bare program. A " +
        "32-byte hash is a transaction on `chain`, fetched through an endpoint (rpcUrl, or the " +
        "server's). With `source`, a cook's program is checked against that program's and the " +
        "arguments after it are decoded against main; `source` alone is compiled and reported.",
      input: {
        hex: z
          .string()
          .max(LIMITS.hex)
          .optional()
          .describe("0x hex: calldata, a program, or a 32-byte transaction hash."),
        ...PROGRAM,
        source: PROGRAM.source
          .optional()
          .describe(
            "The program the hex was compiled from, to check and decode it against; or, with " +
              "no hex, the program to inspect.",
          ),
        rpcUrl: RPC_URL,
      },
      output: {},
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      if (args.hex === undefined) {
        if (args.source === undefined) {
          throw new UsageError("give hex (calldata, a program or a transaction hash), or source");
        }
        const program = programOf({ ...args, source: args.source });

        return fromCommand(
          inspectFile(program.input.file, compileProgram(program.input, program.files)),
        );
      }
      const hex = hexArg(args.hex, "hex");
      const given = args.chain === undefined ? undefined : parseChain(String(args.chain), "chain");
      const source =
        args.source === undefined ? undefined : programOf({ ...args, source: args.source }, given);
      const chain = given ?? source?.input.chain;
      let rpcUrl: string | undefined;
      if (TX_HASH.test(hex)) {
        if (chain === undefined) {
          throw new UsageError("32 bytes of hex is a transaction hash: give the chain it is on");
        }
        rpcUrl = await reach.require(chain, args.rpcUrl, "Fetching a transaction");
      }

      return fromCommand(
        await inspectCommand({
          hex,
          ...(chain === undefined ? {} : { chain }),
          ...(rpcUrl === undefined ? {} : { rpcUrl }),
          ...(source === undefined
            ? {}
            : {
                source: {
                  file: source.input.file,
                  program: compileProgram(source.input, source.files),
                },
              }),
        }),
      );
    },
  );

  tool(
    "sauce_verify",
    {
      title: "Check that a settle runs the audited program",
      description:
        "Checks whether a settle payload, a Pot.cook or a transaction runs the audited settle " +
        "program, and with which parameters: valid with its tokens, minOut and recipient, or " +
        "valid: false with the rejection `code` (a rejection is a result, not an error). A " +
        "32-byte hash is a transaction on `chain`, fetched through an endpoint (rpcUrl, or the " +
        "server's). On Solana (chain solana): a cook transaction's signature, with the minOut and " +
        "splCount the settle was compiled for. Use it to confirm a settlement before relying on it.",
      input: {
        hex: z
          .string()
          .max(LIMITS.hex)
          .optional()
          .describe("0x hex: a settle payload or Pot.cook calldata, or a transaction hash."),
        signature: z
          .string()
          .max(128)
          .optional()
          .describe("Solana: the cook transaction's signature, base58."),
        chain: chainRef.optional().describe("The chain a transaction is on."),
        pins: z
          .array(z.string().max(100))
          .max(LIMITS.entries)
          .optional()
          .describe("Historical settle programs also accepted, each <0x keccak256>:<bytes>."),
        engines: z
          .array(z.string().max(64))
          .max(LIMITS.entries)
          .optional()
          .describe("Engines also accepted besides the released one, each a 0x address."),
        minOut: integer
          .optional()
          .describe("Solana: the floor the settle enforces, in base units."),
        splCount: integer
          .optional()
          .describe("Solana: how many escrows the settle sweeps with its first token program."),
        rpcUrl: RPC_URL,
      },
      output: { valid: z.boolean() },
      annotations: READS_CHAIN,
    },
    async (args, reach) => {
      const chain = args.chain === undefined ? undefined : parseChain(String(args.chain), "chain");
      if (chain?.kind === "svm") {
        if (args.signature === undefined) {
          throw new UsageError(`missing signature: the cook's transaction on ${chain.slug}`);
        }
        const amount = (name: "minOut" | "splCount"): bigint => {
          const raw = args[name];
          if (raw === undefined) throw new UsageError(`missing ${name}: the settle compiles it in`);
          const text = integerText(raw, name);
          if (!/^\d+$/.test(text)) throw new UsageError(`${name}: '${text}' is not a whole number`);

          return BigInt(text);
        };

        return fromCommand(
          await svmVerifyCommand({
            chain,
            signature: args.signature,
            rpcUrl: await reach.require(chain, args.rpcUrl, "Verifying a Solana cook"),
            minOut: amount("minOut"),
            splCount: amount("splCount"),
          }),
        );
      }
      if (args.hex === undefined) {
        throw new UsageError("missing hex: a settle payload, calldata, or a transaction hash");
      }
      const hex = hexArg(args.hex, "hex");
      let fetched: { chain: CanonicalChain; rpcUrl: string } | undefined;
      if (TX_HASH.test(hex)) {
        if (chain === undefined) {
          throw new UsageError("32 bytes of hex is a transaction hash: give the chain it is on");
        }
        fetched = {
          chain,
          rpcUrl: await reach.require(chain, args.rpcUrl, "Fetching a transaction"),
        };
      }

      return fromCommand(
        await verifyCommand({
          hex,
          pins: (args.pins ?? []).map(parsePin),
          engines: (args.engines ?? []).map((engine) => parseAddress("engine", engine)),
          ...(fetched === undefined ? {} : fetched),
        }),
      );
    },
  );
}
