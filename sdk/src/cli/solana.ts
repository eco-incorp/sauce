/**
 * The `sauce` command on Solana: a Pot is a Kitchen PDA, a cook is a Kitchen `cook` the released
 * engine runs — or, `--via engine`, the engine's own paid `cookAndPay`, with no Kitchen and no Pot —
 * and both go through the SDK's own pieces — `createSauceSvmClient` (with the RPC URL the user gave
 * and the program ids `/deployments` records) builds, signs and simulates every cook;
 * `derivePotPda`/`buildCreatePotInstruction` are the Pot; the code-buffer builders stage a program
 * too large for one transaction. Nothing here encodes an instruction of its own.
 *
 * What this adds is the transport a command line needs and the SDK leaves to its caller: sending
 * a transaction and confirming it by polling (no websocket endpoint to configure), reading the
 * Kitchen's fee and a Pot's existence, mapping the manifest's account slots from `--account`
 * flags, and a keypair file as the signer. A keypair is read from the path given, never from the
 * environment, and its bytes are dropped once the signer holds the key.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";

import {
  AccountRole,
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  getAddressEncoder,
  getBase58Decoder,
  getBase58Encoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionSize,
  signTransaction,
  lamports,
  type Address,
  type AddressesByLookupTableAddress,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
  type Signature,
  type Transaction,
  type TransactionSigner,
} from "@solana/kit";
import type { AccountManifest } from "sauce-compiler";
import { bytesToHex, formatUnits, hexToBytes, type Hex } from "viem";

import { exactUnits, tokenAmount, type TokenAmount } from "../amounts.js";
import type { CanonicalChain } from "../chains/canonical.js";
import {
  engineRunsCompiler,
  v12SvmEngineProgramId,
  v12SvmKitchenProgramId,
} from "../deployments/index.js";
import {
  entryReturnType,
  parseEntryType,
  type EntryType,
  type EntryValue,
} from "../routes/entry.js";
import { svmTokenRows } from "../routes/token-registry.js";
import type { CompiledSauceProgram, SourcePosition } from "../routes/sauce-route.js";
import { svmKitchenIdlPath } from "../svm/engine-artifacts.js";
import {
  potAccountState,
  potCookEngine,
  svmEngineReleases,
  type PotAccountState,
} from "../svm/engine-release.js";
import {
  instructionAddresses,
  programsCalled,
  releasedProgramCode,
  requireSolanaRelease,
  type ProgramName,
  type ReadProgram,
} from "./solana-release.js";
import { verifySvmSettleExecution, type SvmSettleExecutionVerification } from "../svm/verify.js";
import {
  isSvmAccountName,
  resolveSvmAccountName,
  SvmAccountNameError,
  svmNamesPot,
  svmCookRoles,
  svmPublicKey,
  SYSTEM_HOLDER,
  type ResolvedSvmAccountName,
  type SvmAccountNameContext,
  type SvmMintProgramOf,
} from "../svm/account-names.js";
import { coalescingOwnedAccountLoader, kitBatchAccountLoader } from "../svm/loader.js";
import {
  SVM_COOK_UNITS,
  svmProgramStops,
  svmStopValues,
  type SvmPoolStop,
  type SvmProgramStops,
} from "../svm/compute-stops.js";
import type { SvmSlot } from "../svm/pool-slot.js";
import type { OwnedAccountLoader } from "../svm/venues/types.js";
import {
  type AccountResolution,
  buildAtaPrepend,
  buildComputeBudgetPrepend,
  buildCookAndPayFromAccountPinnedInstruction,
  buildCookAndPayInstruction,
  buildCookFromAccountInstruction,
  buildCookInstruction,
  buildCreateCodeBufferInstruction,
  buildCreatePotInstruction,
  buildExecuteTransaction,
  buildFinalizeCodeBufferInstruction,
  buildGrowCodeBufferInstruction,
  buildHeapFramePrepend,
  buildWriteCodeBufferInstruction,
  type CookVia,
  decodeExecutionFeeConfig,
  deriveCodeBufferPda,
  deriveCodePda,
  deriveExecutionFeeConfigPda,
  derivePotPda,
  type EngineFault,
  engineFaultName,
  fetchAlt,
  lookupTableAddresses,
  GROWTH_STEP,
  MAX_POT_LEN,
  prepareExecuteTransaction,
  resolveAccounts,
  resolveTokenProgramByOwner,
  type SauceSvmClient,
  type SimulateExecuteResult,
  svmTokenAccount,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  TRANSACTION_SIZE_LIMIT,
  associatedTokenAccountLength,
} from "../svm/index.js";
import { createSauceSvmClient } from "../svm/client.js";
import { CliError, potNotesOf, UsageError, withNotes, type SaltChoice } from "./args.js";
import {
  type Approver,
  argumentValues,
  type ArgsInput,
  type CliFiles,
  type CommandOutput,
  compileProgram,
  payloadOf,
  POT_DEPLOYMENT,
  type ProgramInput,
  revertedFirst,
  unapproved,
} from "./commands.js";
import { approveAll } from "./approvals.js";
import { decodeReturned, returnedLine } from "../routes/returned.js";
import { guardOf, type Reservation } from "./policy.js";
import { keepLanded, sayKept } from "./keep.js";
import { MAINNET_CLUSTER, type PotRecord } from "./pot-store.js";
import {
  clusterNamed,
  clusterOf,
  requireChainCluster,
  svmPotsCreated,
  type InnerInstructions,
} from "./pots.js";
import {
  FIELDLESS,
  forkSnapshot,
  openFork,
  SimulatorUnavailableError,
  type ForkProgram,
  type ForkSnapshot,
} from "./svm-fork.js";
import { secret } from "./signer.js";
import { previewRefusal, requireSupported } from "./support.js";
import {
  allocationLine,
  reservedFits,
  svmCookFixedUnits,
  svmRanOutOfUnits,
  svmStopLines,
  svmStopsJson,
  type ComputeAllocation,
} from "./svm-stops.js";
import {
  accountsNow,
  BEFORE_READ_MS,
  messageAccounts,
  movedBy,
  svmLeftInPot,
  svmLeftInPotJson,
  svmLeftInPotLines,
  svmMovedJson,
  type SvmSetupCost,
  svmMovedLines,
  unsignedWire,
  writableAccounts,
} from "./svm-effects.js";
import { linkLines, txLinks } from "./links.js";
import {
  buildPlanTx,
  encodeCursor,
  newSvmPlan,
  nextStep,
  planBuffer,
  planEngine,
  planPrograms,
  signableStep,
  unsignedSigner,
  type CookHandedOut,
  type PlanStep,
  type PlanTokenAccount,
  type PlanTx,
  type StepContext,
  type SvmPlan,
} from "./svm-plan.js";

/** The released programs, from the release record the SDK ships. */
const kitchen = (): Address => address(v12SvmKitchenProgramId());
const engine = (): Address => address(v12SvmEngineProgramId());

/** The program `account` on the cluster `rpc` serves, as the release check reads it. */
const programReader =
  (rpc: Rpc, url: string): ReadProgram =>
  async (account) => {
    const { value } = await ask(url, `the program ${account}`, () =>
      rpc.getAccountInfo(address(account), { encoding: "base64" }).send(),
    );

    return value === null
      ? undefined
      : {
          owner: value.owner,
          executable: value.executable,
          data: new Uint8Array(Buffer.from(value.data[0], "base64")),
        };
  };

/** What each connection has shown to be the release's — the Kitchen, and each engine by its id, or
 *  `<id>:digest` for an engine shown to be the release's build alone, with no word of its pairing
 *  with this SDK's compiler — so a command that checks before each thing it builds reads each
 *  program off the cluster once. A connection is one command's or one tool call's: the next reads
 *  again. */
const shownReleased = new WeakMap<object, Set<string>>();

/**
 * Refuses a cook or a Pot on a cluster without the released programs `needs` names, or on an
 * endpoint of another cluster than the one `chain` names ({@link requireCluster}). The engine is
 * each of `engines` (the installed release's by default): the one that cooks what this SDK built,
 * which may be an earlier release's, and so must run this SDK's programs. `paired: false` is for a
 * transaction this SDK did not build (`sauce send`, a wallet's planned transaction): the engines it
 * names are held to their release's digest, and not to this SDK's compiler. The refusal names
 * `chain`, as the user named the cluster.
 */
export async function requireReleased(
  rpc: Rpc,
  url: string,
  chain: CanonicalChain,
  needs: readonly ProgramName[],
  engines: readonly string[] = [v12SvmEngineProgramId()],
  options: { readonly paired?: boolean } = {},
): Promise<void> {
  const paired = options.paired !== false;
  await requireCluster(rpc, url, chain);
  const shown = shownReleased.get(rpc) ?? new Set<string>();
  // An engine shown to run this SDK's programs is shown to be its release's build: not the reverse.
  const seen = (id: string): boolean => shown.has(id) || (!paired && shown.has(`${id}:digest`));
  const unreadEngines = needs.includes("engine") ? engines.filter((id) => !seen(id)) : [];
  const unreadKitchen = needs.includes("Kitchen") && !shown.has("Kitchen");
  if (unreadEngines.length === 0 && !unreadKitchen) return;
  await requireSolanaRelease(
    programReader(rpc, url),
    [
      ...(unreadEngines.length > 0 ? (["engine"] as const) : []),
      ...(unreadKitchen ? (["Kitchen"] as const) : []),
    ],
    chain.slug,
    undefined,
    unreadEngines,
    { paired },
  );
  for (const id of unreadEngines) shown.add(paired ? id : `${id}:digest`);
  if (unreadKitchen) shown.add("Kitchen");
  shownReleased.set(rpc, shown);
}

/**
 * Every address a compiled transaction references: its own accounts, which hold each program it
 * calls, and those it loads from lookup tables (read from `rpc`). A program it passes as an account
 * is among them — a Kitchen cook passes the engine, which it reaches by CPI — so the release check
 * sees what a transaction runs, not only what it calls at the top.
 */
export async function transactionAddresses(
  rpc: Rpc,
  url: string,
  transaction: Transaction,
): Promise<string[]> {
  const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes) as {
    staticAccounts: readonly string[];
    addressTableLookups?: readonly {
      lookupTableAddress: Address;
      writableIndexes: readonly number[];
      readonlyIndexes: readonly number[];
    }[];
  };
  // Every address a lookup loads, or a refusal: an index the table does not hold yet could be
  // filled by the time the transaction lands, with a program the check never saw.
  const loaded: string[] = [];
  for (const lookup of message.addressTableLookups ?? []) {
    const table = lookup.lookupTableAddress;
    // A table missing, or an account that is not one, fails here, naming it.
    const held = (await ask(url, `lookup table ${table}`, () => fetchAlt(rpc, table)))[table] ?? [];
    for (const index of [...lookup.writableIndexes, ...lookup.readonlyIndexes]) {
      const entry = held[index];
      if (entry === undefined) {
        throw new CliError(
          `the transaction loads index ${index} of lookup table ${table}, which holds ` +
            `${held.length} addresses: what it would load cannot be checked, so nothing was sent`,
        );
      }
      loaded.push(entry);
    }
  }

  return [...message.staticAccounts, ...loaded];
}

/**
 * A Solana public key from a flag, in base58 or as the 32 bytes of hex the command prints a key in
 * too (`svmPublicKey`), or a usage error naming the flag.
 */
export function parsePubkey(flag: string, raw: string): Address {
  const key = svmPublicKey(raw);
  if (key === undefined) {
    throw new UsageError(
      `--${flag}: '${raw}' is not a Solana address (a base58 public key, or its 32 bytes as 0x hex)`,
    );
  }

  return key;
}

/**
 * `--keypair <path>`: the standard Solana keypair file, a JSON array of the 64 secret-key bytes.
 * The file's text is registered as a secret before anything can fail and print it.
 */
export async function loadKeypair(path: string, files: CliFiles): Promise<KeyPairSigner> {
  let text: string;
  try {
    text = files.readText(path);
  } catch (error) {
    const code = (error as { code?: string }).code;
    throw new CliError(`--keypair ${path}: ${code === "ENOENT" ? "no such file" : "unreadable"}`);
  }
  secret(text.trim());
  let bytes: Uint8Array | undefined;
  let wallet = false;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length === 64 &&
      parsed.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    ) {
      bytes = Uint8Array.from(parsed as number[]);
    }
    // A wallet `sauce wallet` keeps: the same keypair, encrypted under its password.
    wallet =
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { kind?: unknown }).kind === "solana" &&
      typeof (parsed as { crypto?: unknown }).crypto === "object";
  } catch {
    // Reported below, without the text.
  }
  if (wallet) {
    const name = basename(path).replace(/\.json$/, "");
    throw new UsageError(
      `--keypair ${path} is a sauce wallet, its keypair encrypted: sign with --wallet ${name} ` +
        `--wallets ${dirname(path)} (--wallet ${name} alone for one in ~/.sauce/wallets), which ` +
        "unlocks it with its password",
    );
  }
  if (bytes === undefined) {
    throw new UsageError(
      `--keypair ${path}: not a Solana keypair file (a JSON array of 64 bytes, as solana-keygen writes)`,
    );
  }
  try {
    return await createKeyPairSignerFromBytes(bytes);
  } catch {
    throw new UsageError(`--keypair ${path}: its 64 bytes are not an ed25519 keypair`);
  } finally {
    bytes.fill(0);
  }
}

// ---------------------------------------------------------------------------------------------
// The cluster: requests, the fee, a Pot, sending
// ---------------------------------------------------------------------------------------------

type Rpc = ReturnType<typeof createSolanaRpc>;

/** An RPC request, failing with what was asked and never the URL (a provider URL holds a key). */
async function ask<T>(url: string, what: string, request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    const message = (error as Error).message ?? String(error);
    throw new CliError(`reading ${what} failed: ${message.split(url).join("<RPC_URL>")}`);
  }
}

/** Requests to `url`, each failing with what it read and never the URL: for a command's reads. */
export const svmReader =
  (url: string) =>
  <T>(what: string, request: () => Promise<T>): Promise<T> =>
    ask(url, what, request);

/**
 * The execution fee in lamports, from the Kitchen's fee config account: what a cook pays, through
 * the Kitchen or direct to the engine, which reads the same account. Where the cluster holds none,
 * `absent` is asked first: a cluster without the fee config may be without the release, which it
 * then says by name.
 */
async function kitchenFee(rpc: Rpc, url: string, absent?: () => Promise<void>): Promise<bigint> {
  const { address: config } = await deriveExecutionFeeConfigPda(kitchen());
  const { value } = await ask(url, "the Kitchen's fee config", () =>
    rpc.getAccountInfo(config, { encoding: "base64" }).send(),
  );
  let fee: bigint | undefined;
  try {
    if (value !== null && value.owner === kitchen()) {
      fee = decodeExecutionFeeConfig(new Uint8Array(getBase64Encoder().encode(value.data[0])));
    }
  } catch {
    // Not a fee config: as good as none, below.
  }
  if (fee !== undefined) return fee;
  await absent?.();
  throw new CliError(
    `the released Kitchen (${kitchen()}) has no execution-fee config on this cluster: is it ` +
      "deployed there? Every cook is refused without one, through the Kitchen or direct.",
  );
}

async function exists(rpc: Rpc, url: string, account: Address, what: string): Promise<boolean> {
  const { value } = await ask(url, what, () =>
    rpc.getAccountInfo(account, { encoding: "base64" }).send(),
  );

  return value !== null;
}

/** How long {@link awaitAccount} waits for an account to show, and how often it asks. */
export const ACCOUNT_WAIT = { tries: 60, delayMs: 1000 };

/**
 * Waits until the cluster shows `account`, just created in a confirmed transaction. A read with no
 * commitment is a finalized read, which trails a confirmation by several seconds, and the cook's
 * simulation reads the same way: cooking straight after creating its Pot would fail on a Pot that
 * is there.
 */
export async function awaitAccount(
  rpc: Rpc,
  url: string,
  account: Address,
  what: string,
  wait: { readonly tries: number; readonly delayMs: number } = ACCOUNT_WAIT,
): Promise<void> {
  for (let attempt = 0; attempt < wait.tries; attempt++) {
    if (await exists(rpc, url, account, what).catch(() => false)) return;
    await new Promise((resolve) => setTimeout(resolve, wait.delayMs));
  }
  throw new CliError(
    `${what} ${account} was created, but the cluster still does not show it after ` +
      `${(wait.tries * wait.delayMs) / 1000}s: run the command again once it has caught up; the ` +
      "creation is not repeated.",
  );
}

/** The Kitchen's error names, from the release IDL that ships beside its binary. */
function kitchenErrors(): ReadonlyMap<number, string> {
  try {
    const idl = JSON.parse(readFileSync(svmKitchenIdlPath(), "utf8")) as {
      errors?: { code: number; name: string; msg: string }[];
    };

    return new Map((idl.errors ?? []).map((e) => [e.code, `${e.name}: ${e.msg}`]));
  } catch {
    return new Map();
  }
}

/**
 * The program whose own instruction failed. A transaction error names only the top-level
 * instruction, whose program may merely have passed on a failure from deep in a CPI; the logs say
 * where it began — a callee's `failed` line comes before each of its callers'.
 */
function failedProgram(logs: readonly string[]): string | undefined {
  for (const line of logs) {
    const failed = /^Program (\w+) failed: /.exec(line);
    if (failed !== null) return failed[1];
  }

  return undefined;
}

/** The return data an engine logged (`Program return: <engine> <base64>`), the last it set: any
 *  release's engine, for a Pot cooks on the engine that owns it. */
function engineReturn(logs: readonly string[]): Uint8Array | undefined {
  let found: Uint8Array | undefined;
  for (const line of logs) {
    const match = /^Program return: (\w+) ([A-Za-z0-9+/=]*)$/.exec(line);
    if (match !== null && svmEngineReleases().has(match[1]!)) {
      found = new Uint8Array(getBase64Encoder().encode(match[2]!));
    }
  }

  return found;
}

/** The two token programs, whose refusals a program's token writes meet, by the name a person reads. */
const TOKEN_PROGRAMS: ReadonlyMap<string, string> = new Map([
  [TOKEN_PROGRAM_ID, "SPL Token"],
  [TOKEN_2022_PROGRAM_ID, "Token-2022"],
]);

/**
 * Why a token program refused, in its own words: the last `Program log:` line it wrote before it
 * failed, other than the instruction's name. Token-2022 states each refusal so — a paused mint
 * ("Transferring, minting, and burning is paused on this mint"), a frozen account ("Account is
 * frozen") — where its error code alone is a number shared with every other program's.
 */
function tokenProgramMessage(logs: readonly string[], program: string): string | undefined {
  let message: string | undefined;
  for (const line of logs) {
    if (line.startsWith(`Program ${program} invoke`)) message = undefined;
    else if (line.startsWith(`Program ${program} failed`)) return message;
    else {
      const log = /^Program log: (?:Error: )?(.+)$/.exec(line);
      if (log !== null && !log[1]!.startsWith("Instruction: ")) message = log[1];
    }
  }

  return undefined;
}

/** What a few of the engine's refusals mean for the cook that met them. */
const ENGINE_FAULT_HINTS: Partial<Record<EngineFault, string>> = {
  ExecutionFeeExceedsMaximum:
    "the execution fee is above the max_execution_fee the cook signed (it rose since it was read): run it again",
  ExecutionFeeNotPaid: "the fee payer holds less than the execution fee",
  InvalidFeePayer: "the fee payer must be a System-owned account that holds no data",
  InvalidFeeConfig: "the fee config is not the released Kitchen's",
  CodeHashMismatch: "the staged program is not the bytes the cook was pinned to",
  NotCookedByKitchen: "the engine's legacy instructions run only from a Kitchen cook",
  AccountNotSigner:
    "the program wrote an account that did not sign — directly to the engine, nothing signs for a Pot",
};

/**
 * A transaction error, read: the Sauce program's thrown text when the ENGINE failed with its revert
 * code, the engine's or the Kitchen's error by name when either refused, a token program's refusal
 * in the words it logged, and otherwise the code and the program it came from. Custom codes collide across programs (every Anchor program numbers from
 * 6000; System and SPL Token both use 0), so a code is named only for the program the logs show
 * failing.
 */
export function failureReason(
  err: unknown,
  logs: readonly string[],
  returnData?: Uint8Array,
): string {
  const detail = (err as { InstructionError?: [unknown, unknown] } | null)?.InstructionError;
  const custom = (detail?.[1] as { Custom?: unknown } | undefined)?.Custom;
  const program = failedProgram(logs);
  if (custom !== undefined) {
    const code = Number(custom);
    const ofEngine = program !== undefined && svmEngineReleases().has(program);
    if (ofEngine && code === 0) {
      // A revert's payload is the engine's return data, which the node may leave out of a failed
      // simulation's answer; its log line carries it too.
      const payload = returnData?.length ? returnData : engineReturn(logs);
      const text =
        payload === undefined || payload.length === 0
          ? ""
          : new TextDecoder("utf-8", { fatal: false }).decode(payload);

      return /^[\x20-\x7e]+$/.test(text)
        ? `the program threw "${text}"`
        : `the program reverted${payload?.length ? ` with ${bytesToHex(payload)}` : ""}`;
    }
    const named = program === kitchen() ? kitchenErrors().get(code) : undefined;
    if (named !== undefined) return `the Kitchen refused: ${named}`;
    const tokenProgram = program === undefined ? undefined : TOKEN_PROGRAMS.get(program);
    const said = tokenProgram === undefined ? undefined : tokenProgramMessage(logs, program!);
    if (said !== undefined) {
      return `${tokenProgram} refused: ${said} (custom program error ${code})`;
    }
    const fault = ofEngine ? engineFaultName(code) : undefined;
    if (fault !== undefined) {
      const hint = ENGINE_FAULT_HINTS[fault];

      return `the engine refused: ${fault} (custom program error ${code})${hint === undefined ? "" : `: ${hint}`}`;
    }

    return (
      `${program === undefined ? `instruction ${detail![0]}` : `program ${program}`} failed with ` +
      `custom program error ${code} (0x${code.toString(16)}); the logs say why`
    );
  }
  if (detail !== undefined) {
    return `${program === undefined ? `instruction ${detail[0]}` : `program ${program}`} failed: ${String(detail[1])}`;
  }

  // A transaction error with no fields, by its number (as a local copy reports one): its name.
  if (typeof err === "number" && FIELDLESS[err] !== undefined) return FIELDLESS[err];

  return JSON.stringify(err, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
}

/**
 * `reason` with the account a transaction error names only by its index in the message (`accounts`,
 * in that order) and what that account is (`labels`): a bare index cannot be read without the
 * message.
 */
export function namingAccount(
  reason: string,
  accounts: readonly Address[],
  labels?: ReadonlyMap<string, string>,
): string {
  const index = /account_index"?:\s*(\d+)/.exec(reason)?.[1];
  const account = index === undefined ? undefined : accounts[Number(index)];
  if (account === undefined) return reason;
  const label = labels?.get(account);
  const rent = /InsufficientFundsForRent/.test(reason)
    ? ", which the transaction would leave below its rent-exempt minimum"
    : "";

  return `${reason}: account ${index} is ${account}${label === undefined ? "" : ` (${label})`}${rent}`;
}

export interface SvmSent {
  readonly signature: string;
  readonly ok: boolean;
  readonly reason?: string;
  readonly computeUnits?: bigint;
  readonly logs: readonly string[];
  /** The slot it landed in, where the status said. */
  readonly slot?: bigint;
  /** The fee it paid, in lamports, where the node said. */
  readonly fee?: bigint;
  /** What the engine returned, where it ran and the node said: a program's `main`'s value. */
  readonly returnData?: Uint8Array;
  /** The Pots it created, as `pots.ts` records them: from the Kitchen's `create_pot`. */
  readonly pots?: readonly PotRecord[];
}

/**
 * Polls until `signature` is confirmed (or a minute passes); its error, or null, and its slot. The
 * cluster's history is searched too, so one that landed long ago is found.
 */
async function confirmed(
  rpc: Rpc,
  url: string,
  signature: string,
): Promise<{ err: unknown; slot: bigint }> {
  for (let tries = 0; tries < 120; tries++) {
    const { value } = await ask(url, "the transaction's status", () =>
      rpc.getSignatureStatuses([signature as Signature], { searchTransactionHistory: true }).send(),
    );
    const status = value[0];
    if (status !== null && status !== undefined && status.confirmationStatus !== "processed") {
      return { err: status.err, slot: BigInt(status.slot) };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new CliError(`transaction ${signature} was not confirmed within a minute`);
}

/**
 * Sends `transaction` and polls until it is confirmed (or fails, or a minute passes). Every wallet
 * this process holds that the transaction needs a signature of (`--wallet`), its fee payer or not,
 * holds it to its policy first (`policy.ts`), measured as that wallet's: one refusing is the whole
 * send refused. Given `sign`, `transaction` is the one to measure, the wallets' signature slots
 * empty, and `sign` makes the one sent: only once every policy lets it go, so nothing a wallet
 * signed ever reaches an endpoint for a send its policy refuses. `sending` is told just before it
 * goes out, once it is held to the policies and signed: from then on it can land.
 */
export async function sendAndConfirm(
  rpc: Rpc,
  url: string,
  chain: CanonicalChain,
  transaction: Transaction,
  sign?: () => Promise<Transaction>,
  sending?: () => void,
): Promise<SvmSent> {
  const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  const signers = message.staticAccounts.slice(0, message.header.numSignerAccounts);
  const reservations: Reservation[] = [];
  const released = (why: string) => {
    for (const reservation of reservations) reservation.released(why);
  };
  try {
    for (const key of signers) {
      const reservation = await guardOf(key)?.svm(rpc, chain, transaction);
      if (reservation !== undefined) reservations.push(reservation);
    }
  } catch (error) {
    released("another wallet's policy refused it");
    throw error;
  }
  let signed: Transaction;
  try {
    signed = sign === undefined ? transaction : await sign();
  } catch (error) {
    released("signing failed");
    throw error;
  }
  const signature = getSignatureFromTransaction(signed);
  sending?.();
  try {
    await ask(url, "sending the transaction", () =>
      rpc
        .sendTransaction(getBase64EncodedWireTransaction(signed), {
          encoding: "base64",
          // Every transaction here was simulated first; the node need not do it again.
          skipPreflight: true,
        })
        .send(),
    );
  } catch (error) {
    released("sending failed");
    throw error;
  }

  return svmLanded(rpc, url, signature, (ok) =>
    ok
      ? reservations.forEach((reservation) => reservation.sent(signature))
      : released(`${signature} failed`),
  );
}

/** Each endpoint's cluster, by its genesis hash: asked once per process. */
const geneses = new Map<string, Promise<string>>();

/** The genesis hash of the cluster `url` serves, which names the cluster a Pot is created on. */
export function genesisOf(rpc: Rpc, url: string): Promise<string> {
  const known = geneses.get(url);
  if (known !== undefined) return known;
  const asked = ask(url, "the cluster's genesis hash", () => rpc.getGenesisHash().send()).then(
    (hash) => String(hash),
  );
  // A failure is asked again next time, not remembered.
  asked.catch(() => geneses.delete(url));
  geneses.set(url, asked);

  return asked;
}

/**
 * Refuses `url` for `chain` where it serves another cluster than the one the chain names
 * (`pots.ts#requireChainCluster`): `solana-devnet` is devnet's alone, `solana-testnet` testnet's.
 * Asked once per endpoint, and never for `solana`, which takes an endpoint of any cluster, as it
 * always has.
 */
export async function requireCluster(rpc: Rpc, url: string, chain: CanonicalChain): Promise<void> {
  if (clusterNamed(chain) !== undefined) requireChainCluster(chain, await genesisOf(rpc, url));
}

/**
 * Polls until `signature` is confirmed (or a minute passes) and reads it back: whether it failed
 * and why, its logs, units, fee and what the engine returned, and the Pots it created (`pots.ts`) —
 * and hands it to the stores the command keeps (`keep.ts`). `seen` is told whether it succeeded
 * first.
 */
export async function svmLanded(
  rpc: Rpc,
  url: string,
  signature: Signature,
  seen?: (ok: boolean) => void,
): Promise<SvmSent> {
  // The status is the verdict: it is what confirmed, and it carries the error.
  const { err: statusErr, slot } = await confirmed(rpc, url, signature);
  seen?.(statusErr === null);
  // The transaction itself — its logs, units and return data — can lag its status on a node.
  let response;
  for (let tries = 0; ; tries++) {
    response = await ask(url, "the confirmed transaction", () =>
      rpc
        .getTransaction(signature, {
          commitment: "confirmed",
          encoding: "base64",
          maxSupportedTransactionVersion: 0,
        })
        .send(),
    );
    if (response !== null || tries >= 20) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const meta = response?.meta;
  const returnData =
    meta?.returnData === undefined || meta.returnData === null
      ? undefined
      : new Uint8Array(getBase64Encoder().encode(meta.returnData.data[0]));
  const err = statusErr ?? meta?.err ?? null;
  const logs = meta?.logMessages ?? [];
  // An engine's own (any release's): the node's return data where the engine set it last, else its
  // log line.
  const returnedBy = meta?.returnData?.programId;
  const returned =
    returnedBy !== undefined && svmEngineReleases().has(returnedBy)
      ? returnData
      : engineReturn(logs);
  const loaded =
    meta?.loadedAddresses === undefined || meta.loadedAddresses === null
      ? undefined
      : meta.loadedAddresses;
  const inner =
    meta?.innerInstructions === undefined || meta.innerInstructions === null
      ? undefined
      : (meta.innerInstructions as InnerInstructions);
  // What it created, kept as it lands. A record that cannot be made never fails a transaction
  // that landed; the scope says so.
  const pots =
    response === null || response === undefined
      ? []
      : await svmPotsCreated({
          transaction: response.transaction[0],
          ...(loaded === undefined ? {} : { loaded }),
          ...(inner === undefined ? {} : { inner }),
          signature,
          slot,
          ok: err === null,
          genesis: () => genesisOf(rpc, url),
        }).catch((error: unknown) => {
          sayKept(
            `warning: ${signature} created a Pot, whose record could not be made: ` +
              (error instanceof Error ? error.message : String(error)),
          );

          return [];
        });

  const landed: SvmSent = {
    signature,
    ok: err === null,
    ...(err === null ? {} : { reason: failureReason(err, logs, returnData) }),
    ...(meta?.computeUnitsConsumed === undefined
      ? {}
      : { computeUnits: meta.computeUnitsConsumed }),
    logs,
    slot,
    ...(meta?.fee === undefined ? {} : { fee: BigInt(meta.fee) }),
    ...(returned === undefined ? {} : { returnData: returned }),
    ...(pots.length === 0 ? {} : { pots }),
  };
  await keepLanded({
    kind: "svm",
    sent: landed,
    ...(response === null || response === undefined
      ? {}
      : { transaction: response.transaction[0] }),
    ...(loaded === undefined ? {} : { loaded }),
    ...(inner === undefined ? {} : { inner }),
  });

  return landed;
}

/**
 * Signs a planned Solana transaction (base64, as another tool's or command's plan hands it out: any
 * fresh keys' signatures in, the fee payer's out) with `signer`, the fee payer, once it is rehearsed
 * unsigned (refused if it would fail) and the policy of every wallet it needs a signature of lets
 * it go; then sends it and waits until it is confirmed. The fee payer is the one the transaction
 * names: a `feePayer` said beside it that differs is refused.
 */
export async function sendPlannedSvm(
  url: string,
  chain: CanonicalChain,
  signer: KeyPairSigner,
  tx: { readonly feePayer: string; readonly transaction: string; readonly what: string },
): Promise<SvmSent> {
  const decoded = getTransactionDecoder().decode(
    new Uint8Array(getBase64Encoder().encode(tx.transaction)),
  );
  const named = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes)
    .staticAccounts[0];
  for (const payer of [tx.feePayer, named]) {
    if (payer !== signer.address) {
      throw new CliError(
        `${tx.what} is paid by ${payer ?? "no one"}, and the signer is ${signer.address}: build it ` +
          "for the signer",
      );
    }
  }
  const rpc = createSolanaRpc(url);
  // The cluster it goes to, checked now: a plan made against one endpoint can be sent to another. A
  // planned transaction may come from another tool: its engines are held to their release's digest,
  // and not to this SDK's compiler.
  const called = programsCalled(await transactionAddresses(rpc, url, decoded));
  await requireReleased(rpc, url, chain, called.needs, called.engines, { paired: false });
  await rehearsed(rpc, url, decoded, tx.what, false);

  return sendAndConfirm(rpc, url, chain, decoded, () => signTransaction([signer.keyPair], decoded));
}

/**
 * Simulates `transaction` with no signature (`sigVerify: false`; on the cluster's latest blockhash
 * where `replace`), refusing it with the logs if it would fail.
 */
async function rehearsed(
  rpc: Rpc,
  url: string,
  transaction: Transaction,
  what: string,
  replace: boolean,
): Promise<void> {
  const { value } = await ask(url, `a simulation of ${what}`, () =>
    rpc
      .simulateTransaction(unsignedWire(transaction), {
        encoding: "base64",
        sigVerify: false,
        ...(replace ? { replaceRecentBlockhash: true } : {}),
      })
      .send(),
  );
  if (value.err !== null) {
    const logs = value.logs ?? [];
    throw new CliError(
      `${what} would fail, so nothing was sent: ${failureReason(value.err, logs)}\n${logs.join("\n")}`,
    );
  }
}

/** Builds, rehearses and sends `instructions` from `signer`, failing with the logs if the
 *  rehearsal fails: signed only once the rehearsal passed and the wallet's policy let it go. */
async function sendInstructions(
  rpc: Rpc,
  url: string,
  chain: CanonicalChain,
  signer: TransactionSigner,
  instructions: readonly Instruction[],
  what: string,
): Promise<SvmSent> {
  const { value: latestBlockhash } = await ask(url, "the latest blockhash", () =>
    rpc.getLatestBlockhash().send(),
  );
  const prepared = prepareExecuteTransaction({ payer: signer, instructions, latestBlockhash });
  await rehearsed(rpc, url, prepared.transaction, what, true);

  return sendAndConfirm(rpc, url, chain, prepared.transaction, prepared.sign);
}

// ---------------------------------------------------------------------------------------------
// Accounts, the Pot, the cook
// ---------------------------------------------------------------------------------------------

/** The System program, which owns every wallet. */
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/**
 * `--account name=<value>`, parsed: an address, `pot`, `owner`, `authority`, `@<argument>`, or a
 * token's account (`pot:USDC`, `@to:USDC`, `mint:USDC`, `program:USDC`) — `svm/account-names.ts`'s
 * language.
 */
export function parseAccounts(raws: readonly string[]): Record<string, string> {
  const accounts: Record<string, string> = {};
  for (const raw of raws) {
    const at = raw.indexOf("=");
    const name = raw.slice(0, at).trim();
    const value = raw.slice(at + 1).trim();
    if (at <= 0 || value === "") {
      throw new UsageError(
        `--account: expected NAME=<address | pot | owner | authority | pot:<token>>, got '${raw}'`,
      );
    }
    if (Object.hasOwn(accounts, name)) throw new UsageError(`--account: ${name} given twice`);
    if (value.startsWith("system:"))
      throw new UsageError(`--account ${name}=${SYSTEM_HOLDER(value)}`);
    if (!isSvmAccountName(value)) {
      throw new UsageError(
        `--account ${name}: '${value}' is not an address, pot, owner, authority, system, or a token's account: ` +
          "pot:USDC is the Pot's own USDC account (pot:<mint> for any mint), owner:USDC the " +
          "owner's, @to:USDC that of main's argument to, mint:USDC the mint, program:USDC its " +
          'token program, and pda:<program>:"seed",@to,u64:7 an address a program derives',
      );
    }
    accounts[name] = value;
  }

  return accounts;
}

/** One account named by what it is, resolved: the account, what it is for a person, which kind. */
export interface TokenAccountNamed {
  readonly address: Address;
  readonly label: string;
  /** A holder's token account, which a transfer can bring into being, or the mint or its program. */
  readonly kind: "account" | "mint" | "program" | "address";
  /** A holder's token account's mint, holder and token program. */
  readonly account?: {
    readonly mint: Address;
    readonly holder: Address;
    readonly program: Address;
  };
}

/** The token program that owns a mint the registry does not record, read from the cluster. */
export type MintProgramOf = SvmMintProgramOf;

/**
 * A mint's token program read from the account's owner on the cluster `rpcUrl` serves: legacy SPL
 * Token or Token-2022, and nothing else (`token-program.ts`).
 */
const mintProgramOn =
  (rpc: Rpc, url: string): MintProgramOf =>
  (mint) =>
    resolveTokenProgramByOwner(mint, async (key) => {
      const { value } = await ask(url, `the mint ${key}`, () =>
        rpc.getAccountInfo(key, { encoding: "base64" }).send(),
      );

      return value === null ? null : value.owner;
    });

/**
 * main's `Address` arguments, by name, as keys, and its integers (`Uint256`, `Int256`) as integers:
 * what an account derived from one (`@to:USDC`, a seed `u64:@index`) is derived from. None before
 * the arguments are given. A negative `Int256` is kept as it is: a seed refuses it by name.
 */
export function svmKeyArguments(
  program: CompiledSauceProgram,
  args: ArgsInput | undefined,
): { readonly keys: Record<string, Address>; readonly integers: Record<string, bigint> } {
  const keys: Record<string, Address> = {};
  const integers: Record<string, bigint> = {};
  if (args === undefined) return { keys, integers };
  let values: readonly unknown[];
  try {
    values = argumentValues(program.entryParams, args);
  } catch {
    // A malformed argument is reported where the payload is encoded, in its own words.
    return { keys, integers };
  }
  program.entryParams.forEach((param, index) => {
    const value = values[index];
    if (param.type === "Uint256" || param.type === "Int256") {
      if (
        (typeof value === "string" && /^(0x[0-9a-fA-F]+|-?\d+)$/.test(value)) ||
        typeof value === "number" ||
        typeof value === "bigint"
      ) {
        integers[param.name] = BigInt(value);
      }
      return;
    }
    if (param.type !== "Address" || typeof value !== "string") return;
    const key = svmArgumentKey(value, program.chain);
    if (key !== undefined) keys[param.name] = key;
  });

  return { keys, integers };
}

/**
 * Every account the cook attaches, by slot: what `--account` names, over the derivations the SDK
 * wrote for the accounts it added to the program (`derivedAccounts`, for the token methods), so a
 * program written with `USDC.transfer(to, amount)` needs no `--account`.
 */
export const svmAccountsWanted = (
  program: Pick<CompiledSauceProgram, "derivedAccounts">,
  given: Readonly<Record<string, string>>,
): Record<string, string> => ({ ...program.derivedAccounts, ...given });

/**
 * Each `--account` value resolved (`svm/account-names.ts`): `pot` and `owner` as they are (and
 * `authority` as one of them), `pot:USDC`, `owner:<mint>` and `@to:USDC` the holder's associated
 * token account for the mint, under the token program that owns the mint; `mint:USDC` the mint;
 * `program:USDC` that token program; `@to` main's argument `to` — the accounts `@sauce/token`'s
 * writes take. A symbol is one of the cluster's registered mints, whose row records its program;
 * any other mint is given by its base58 address, and its program is read with `programOf`.
 */
export async function resolveTokenAccounts(
  given: Readonly<Record<string, string>>,
  owner: Address,
  pot: Address,
  chain: CanonicalChain,
  via: "kitchen" | "engine" = "kitchen",
  programOf?: MintProgramOf,
  args: {
    readonly keys?: Readonly<Record<string, Address>>;
    readonly integers?: Readonly<Record<string, bigint>>;
  } = {},
  derived: ReadonlySet<string> = new Set(),
  load?: OwnedAccountLoader,
  /** Filled with the pools by key the names found (`Orca.Whirlpool(USDC,WSOL,4)`), or none. */
  found?: Map<string, Address | null>,
): Promise<{
  readonly accounts: Record<string, string>;
  readonly named: ReadonlyMap<string, TokenAccountNamed>;
}> {
  const accounts: Record<string, string> = {};
  const named = new Map<string, TokenAccountNamed>();
  // This cook's pool slots, each read once for its nine names and never kept for another cook.
  const slots = new Map<string, Promise<SvmSlot>>();
  const keyedPools = new Map<string, Promise<Address>>();
  for (const [name, value] of Object.entries(given)) {
    let resolved: ResolvedSvmAccountName;
    try {
      resolved = await resolveSvmAccountName(value, {
        chain,
        owner,
        pot,
        via,
        args: args.keys ?? {},
        integers: args.integers ?? {},
        ...(programOf === undefined ? {} : { programOf }),
        ...(load === undefined ? {} : { load, slots, keyedPools }),
        ...(found === undefined ? {} : { found }),
      });
    } catch (error) {
      if (error instanceof SvmAccountNameError) {
        throw new UsageError(
          derived.has(name)
            ? `the account ${name} (${value}): ${error.message}`
            : `--account ${name}=${value}: ${error.message}`,
        );
      }
      throw error;
    }
    accounts[name] = resolved.value;
    if (resolved.label !== undefined && resolved.value !== "pot" && resolved.value !== "owner") {
      named.set(name, {
        address: resolved.value,
        label: resolved.label,
        kind:
          resolved.kind === "account" || resolved.kind === "mint" || resolved.kind === "program"
            ? resolved.kind
            : "address",
        ...(resolved.account === undefined ? {} : { account: resolved.account }),
      });
    }
  }

  return { accounts, named };
}

/** One account of a program's that a cook cannot derive: what to give it, by its role. */
export interface SvmAccountToGive {
  readonly name: string;
  /** The role the program declares: `readonly`, `writable`, `readonly_signer`, `writable_signer`. */
  readonly requires: string;
  /** The values that suit the role, as `--account` takes them, the likeliest first. */
  readonly forms: readonly string[];
}

/**
 * The values that suit a slot of `requires`, as `--account` takes them, the likeliest first: its
 * name only orders them (`tokenProgram`, a program; `mint`, a mint), as the program alone says what
 * the account is. `authority` is the account that signs the engine call: the Pot through the
 * Kitchen, the owner cooked directly, where there is no Pot and so no `pot` form.
 */
function formsFor(name: string, requires: string, via: CookVia): string[] {
  if (/signer/.test(requires)) {
    return via === "engine" ? ["owner", "authority"] : ["pot", "owner", "authority"];
  }
  const holders =
    via === "engine"
      ? ["owner:<token>", "authority:<token>", "@<argument>:<token>"]
      : ["pot:<token>", "owner:<token>", "authority:<token>", "@<argument>:<token>"];
  if (requires === "writable") return [...holders, "<address>"];
  if (/system/i.test(name)) return ["system", "<address>"];
  if (/program$/i.test(name)) return ["program:<token>", "<address>"];
  if (/mint$/i.test(name)) return ["mint:<token>", "<address>"];

  return ["<address>", ...holders, "mint:<token>", "program:<token>"];
}

/**
 * The accounts of `manifest` no derivation fills and `given` does not name, in the program's
 * order: what a cook must be told. `derived` is the program's own (`derivedAccounts`): the accounts
 * it names where it uses them, which every cook fills by itself.
 */
export function svmAccountsToGive(
  manifest: AccountManifest,
  derived: Readonly<Record<string, string>> | undefined,
  given: Readonly<Record<string, string>> = {},
  via: CookVia = "kitchen",
): SvmAccountToGive[] {
  return manifest.accounts.flatMap((entry) =>
    entry.kind !== "slot" ||
    Object.hasOwn(given, entry.name) ||
    Object.hasOwn(derived ?? {}, entry.name)
      ? []
      : [
          {
            name: entry.name,
            requires: entry.requires,
            forms: formsFor(entry.name, entry.requires, via),
          },
        ],
  );
}

/** What each value form is, for a person. */
const FORM_MEANS: Readonly<Record<string, string>> = {
  pot: "the Pot, which the Kitchen signs for",
  owner: "the signer",
  authority: "the account that signs the engine call: the Pot, or the owner with --via engine",
  "pot:<token>": "the Pot's account for a token",
  "authority:<token>": "that account's account for a token",
  system: "the System Program",
  "program:<token>": "a token's program",
  "mint:<token>": "a token's mint",
};

/**
 * Why a cook cannot be built yet, and how to say each account: one line per account the program
 * takes that nothing derives, then a file `--accounts` takes them all from, to fill in.
 */
export function svmAccountsToGiveMessage(
  missing: readonly SvmAccountToGive[],
  chain: CanonicalChain,
): string {
  const width = Math.max(...missing.map((slot) => `${slot.name} (${slot.requires})`.length));
  const lines = missing.map((slot) => {
    const forms = slot.forms.map((form) =>
      FORM_MEANS[form] === undefined ? form : `${form} (${FORM_MEANS[form]})`,
    );

    return `  ${`${slot.name} (${slot.requires})`.padEnd(width)}  ${forms.join(", ")}`;
  });
  const file = JSON.stringify(
    Object.fromEntries(missing.map((slot) => [slot.name, slot.forms[0]])),
  );

  return (
    `main takes ${missing.length === 1 ? "an account" : `${missing.length} accounts`} the cook ` +
    `cannot derive, so ${missing.length === 1 ? "it is" : "each is"} given by name:\n` +
    `${lines.join("\n")}\n` +
    "Give each with --account NAME=<value>, or all at once with --accounts <file>, a JSON object " +
    `of each name to its value: ${file}\n` +
    `A token is a symbol (sauce globals --chain ${chain.slug}) or a mint's address. Or name the account ` +
    "where the program uses it, and every cook derives it: USDC.accountOf(pot).writable(), " +
    "USDC.mint, USDC.tokenProgram, Account.pda(program, [seeds])."
  );
}

/**
 * Refuses, cooked directly on the engine, where there is no Pot: a program whose own accounts are
 * the Pot's (it uses `pot`: `derived` names `pot`, `pot:<token>`, or an address derived from it),
 * whatever `--account` gives in their place, naming where the program first names the Pot
 * (`mention`), which makes every account it acts with the Pot's; and the Pot given for a slot that
 * must sign, which only the Kitchen signs for. Any other `pot` given is refused as it resolves
 * (`svm/account-names.ts`).
 */
function refusePotOnEngine(
  manifest: AccountManifest,
  derived: Readonly<Record<string, string>> | undefined,
  given: Readonly<Record<string, string>>,
  via: CookVia,
  mention?: SourcePosition,
): void {
  if (via !== "engine") return;
  for (const slot of manifest.accounts) {
    if (slot.kind !== "slot" || given[slot.name] !== "pot" || !/signer/.test(slot.requires)) {
      continue;
    }
    throw new UsageError(
      `--account ${slot.name}=pot: ${slot.name} must sign (${slot.requires}), and cooked ` +
        "directly to the engine (--via engine) nothing signs for the Pot — only a Kitchen cook " +
        `does. Give ${slot.name} a signer (owner), or cook --via kitchen.`,
    );
  }
  const pot = Object.entries(derived ?? {}).filter(([, value]) => svmNamesPot(value));
  if (pot.length === 0) return;
  throw new UsageError(
    `the program uses the Pot (${pot.map(([name, value]) => `${name}: ${value}`).join(", ")}), ` +
      "and --via engine cooks with no Pot, so there is no Pot to attach: cook through the Kitchen" +
      (mention === undefined
        ? ""
        : `. It names \`pot\` at line ${mention.line}, column ${mention.column}, and a program ` +
          "that names the Pot anywhere acts as the Pot throughout, its token writes and " +
          "`ctx.self()` included. To cook it directly, write the signer's own account " +
          "(`pot.owner`, or `ctx.self()` as a token holder) where it names `pot`"),
  );
}

/**
 * Refuses any account given in place of one the program derives from a role of the cook
 * (`svmCookRoles`: `pot`, `owner`, `authority`, their token accounts, an address one of them seeds)
 * that is not the one its derivation gives. The program takes such a slot as that role — `pot` is
 * its key, `pot.balance` and `pot.<TOKEN>` read it, `pot.signer()` signs as it, `pot.owner` is
 * the owner's, and the checks the lowering writes compare against that same slot — so another
 * account there would stand in for the Pot or its owner. The role's own account is taken however
 * it is given (`pot`, `authority`, `owner`, its address). `authority` is the Pot through the
 * Kitchen and the owner cooked directly (`via: "engine"`), where the Pot's slots are refused first
 * (`refusePotOnEngine`).
 */
async function refuseSubstitutedRole(
  derived: Readonly<Record<string, string>> | undefined,
  given: Readonly<Record<string, string>>,
  ctx: SvmAccountNameContext,
): Promise<void> {
  const keyOf = (resolved: ResolvedSvmAccountName): Address =>
    resolved.value === "pot" ? ctx.pot : resolved.value === "owner" ? ctx.owner : resolved.value;
  for (const [name, derivation] of Object.entries(derived ?? {})) {
    const value = given[name];
    const roles = svmCookRoles(derivation);
    if (value === undefined || roles.size === 0) continue;
    let expected: Address;
    let actual: Address;
    try {
      expected = keyOf(await resolveSvmAccountName(derivation, ctx));
      actual = keyOf(await resolveSvmAccountName(value, ctx));
    } catch (error) {
      if (error instanceof SvmAccountNameError) {
        throw new UsageError(`--account ${name}=${value}: ${error.message}`);
      }
      throw error;
    }
    if (actual === expected) continue;
    const pot = roles.has("pot") || (roles.has("authority") && ctx.via !== "engine");
    throw new UsageError(
      `--account ${name}=${value}: the account ${name} is derived from ` +
        `${pot ? "the Pot" : "the owner"}, as ${derivation} (${expected}), and ` +
        `${value === actual ? value : `${value} (${actual})`} is another account. ` +
        (pot
          ? "Through the Kitchen nothing stands in for the Pot"
          : "Nothing stands in for the owner, who signs the cook") +
        `: give ${derivation} or ${expected}, or leave the account out to derive it.`,
    );
  }
}

/**
 * Refuses a cook whose `--account`s name an account the program does not take, or leave out one
 * nothing derives, or that uses the Pot cooked with none — before anything is read from a cluster,
 * so the refusal needs no endpoint.
 */
export function requireSvmAccounts(
  chain: CanonicalChain,
  manifest: AccountManifest,
  derived: Readonly<Record<string, string>> | undefined,
  given: Readonly<Record<string, string>>,
  via: CookVia = "kitchen",
  /** Where the program first names the Pot (`CompiledSauceProgram.potMention`). */
  potMention?: SourcePosition,
): void {
  const names = manifest.accounts.flatMap((entry) => (entry.kind === "slot" ? [entry.name] : []));
  const unknown = Object.keys(given).filter((name) => !names.includes(name));
  if (unknown.length > 0) {
    throw new UsageError(
      `--account ${unknown[0]}: the program has no account by that name` +
        (names.length === 0 ? "" : `; it takes ${names.join(", ")}`),
    );
  }
  refusePotOnEngine(manifest, derived, given, via, potMention);
  const missing = svmAccountsToGive(manifest, derived, given, via);
  if (missing.length > 0) throw new UsageError(svmAccountsToGiveMessage(missing, chain));
}

/**
 * Each slot of the manifest resolved from `--account`. The Pot goes in unsigned: the Kitchen signs
 * for it — and, cooked directly (`via` engine), there is no Pot (`refusePotOnEngine`). The owner
 * signs when the slot asks for a signer — with `signer` when there is one.
 */
function resolution(
  chain: CanonicalChain,
  manifest: AccountManifest,
  given: Readonly<Record<string, string>>,
  owner: Address,
  pot: Address,
  signer: TransactionSigner,
  via: CookVia = "kitchen",
): AccountResolution {
  const slots = manifest.accounts.filter((entry) => entry.kind === "slot");
  if (manifest.accounts.some((entry) => entry.kind === "remaining")) {
    throw new UsageError(
      "the program takes a variable list of accounts after its named ones, which the CLI cannot " +
        "attach yet: build that cook with the SDK's Solana client",
    );
  }
  requireSvmAccounts(chain, manifest, undefined, given, via);
  const resolved: AccountResolution = {};
  for (const slot of slots) {
    const value = given[slot.name]!;
    const at = value === "pot" ? pot : value === "owner" ? owner : address(value);
    resolved[slot.name] =
      at === pot ? { address: pot, signer: false } : at === owner ? { address: owner, signer } : at;
  }

  return resolved;
}

export interface SvmTarget extends SaltChoice {
  /** The SVM chain the Pot is on, as the command was given it: what it says and is held to. */
  readonly chain: CanonicalChain;
  readonly owner: Address;
}

const saltBytes = (salt: Hex): Uint8Array => hexToBytes(salt);

const potOf = async (target: SvmTarget): Promise<Address> =>
  (await derivePotPda(kitchen(), target.owner, saltBytes(target.salt))).address;

/** What the cluster holds at a Pot's address, as {@link potAccountState} tells it. */
export interface PotRead {
  readonly state: PotAccountState;
  /** The account's lamports; `undefined` where the cluster holds no account there. */
  readonly lamports: bigint | undefined;
}

/** The account an RPC reply holds, as `potAccountState` reads one: its owner and its data's length. */
export const potAccountOf = (
  value: { readonly owner: string; readonly data: readonly [string, string] } | null,
): { readonly owner: string; readonly dataLength: number } | null =>
  value === null
    ? null
    : { owner: value.owner, dataLength: Buffer.from(value.data[0], "base64").length };

/**
 * What an RPC reply of a Pot's address says of it: the account as `potAccountState` classifies it,
 * and its lamports.
 */
export const potReadOf = (
  value: {
    readonly owner: string;
    readonly data: readonly [string, string];
    readonly lamports: bigint | number;
  } | null,
): PotRead => ({
  state: potAccountState(potAccountOf(value)),
  lamports: value === null ? undefined : BigInt(value.lamports),
});

async function readPot(rpc: Rpc, url: string, pot: Address): Promise<PotRead> {
  const { value } = await ask(url, `the Pot ${pot}`, () =>
    rpc.getAccountInfo(pot, { encoding: "base64" }).send(),
  );

  return potReadOf(value);
}

/**
 * Why an address that holds only lamports is not a created Pot, said where a Pot's state is
 * reported. The Kitchen cooks it as it is: its Pot "need not exist for a program that keeps no
 * storage", and a program that pays SOL out of the Pot through the System Program needs it so.
 */
const svmLamportsOnlyNote = (pot: string, lamports: bigint): string =>
  `The Pot ${pot} holds ${lamports} lamports and no engine owns it, so it is not created: cooks ` +
  `run on it as it is, on ${engine()}. \`sauce pot --deploy\` creates it, with ${MAX_POT_LEN} ` +
  "bytes of storage, after which a program can no longer pay SOL out of it through the System " +
  "Program.";

/**
 * What a Pot of an engine this SDK's programs do not run on (v12-svm 1.2.0, 1.3.0) is told, said
 * where its state is reported and, with `cook`, with each cook of it. Such a Pot is cooked on the
 * installed engine, as SDKs before this one cooked every Pot: the Kitchen binds no engine to a Pot
 * and a program that writes no Pot storage runs the same there. But `ctx.self()` in the program
 * is the engine that runs it, so a check that the Pot's owner is `ctx.self()` fails, and so does
 * a write to the Pot's storage, which its older owner alone may make.
 */
export const svmOlderPotNote = (
  pot: string,
  owned: { readonly engine: string; readonly version: string },
  cook: boolean,
): string =>
  `the Pot ${pot} is owned by v12-svm ${owned.version} (${owned.engine}); it is cooked on ` +
  `v12-svm ${svmEngineReleases().get(engine())!.version}, as earlier SDKs did. Inside the program ` +
  "ctx.self() is the installed engine, so a check that the Pot's owner is ctx.self() fails and " +
  "the Pot's storage cannot be written" +
  (cook
    ? "; the cook is not sent if it fails; for a staged program, setup transactions (the code " +
      "buffer, token accounts) may already have landed and can be closed."
    : ".");

/**
 * What a Pot whose account a program this SDK does not know as an engine owns is told where its state
 * is reported. That program may be a later release's engine: the note names it, and says the SDK
 * cooks nothing on the account.
 */
const svmUnknownOwnerNote = (owner: string): string =>
  `The Pot's account is owned by ${owner}, which is not an engine this SDK knows. This SDK cooks ` +
  "nothing on it; where a later release's engine owns it, a newer SDK does.";

/**
 * What `sauce pot` and the MCP server's `sauce_pot` say of a Pot from one reading of its account, so
 * the two cannot disagree: {@link svmPotFacts}.
 */
export interface SvmPotFacts {
  /**
   * Fields for the Pot's JSON. `engine` is the engine a cook on the Pot names, as on an EVM chain:
   * the engine that owns the account where it runs this SDK's programs, the installed one where it
   * does not. `ownerEngine` is the engine this SDK knows that owns the account, whether or not cooks
   * name it. `ownerProgram` is the program that owns it where that is no engine this SDK knows: no
   * cook is built on such a Pot, so it has no `engine`. An address no engine owns yet has none of
   * the three, and the prediction's installed engine stands for it.
   */
  readonly fields: {
    readonly engine?: string;
    readonly ownerEngine?: string;
    readonly ownerProgram?: string;
  };
  /** What the account means: only lamports, an unknown owner, an engine other than the installed one. */
  readonly notes: string[];
}

/** What the account of `pot`, as `read`, says of it, for `sauce pot` and the MCP `sauce_pot` alike. */
export function svmPotFacts(pot: string, read: PotRead): SvmPotFacts {
  const { state, lamports } = read;
  if (state.kind === "other") {
    return { fields: { ownerProgram: state.owner }, notes: [svmUnknownOwnerNote(state.owner)] };
  }
  if (state.kind === "unallocated") {
    return {
      fields: {},
      notes: lamports === undefined ? [] : [svmLamportsOnlyNote(pot, lamports)],
    };
  }

  return {
    // An account an engine owns always has an engine a cook names.
    fields: { engine: potCookEngine(state, engine())!, ownerEngine: state.engine },
    notes:
      state.engine === engine()
        ? []
        : state.runsCompiler
          ? [
              `The Pot ${pot} is owned by engine ${state.engine} (v12-svm ${state.version}): ` +
                `cooks on it run there; a new Pot runs on ${engine()} ` +
                `(v12-svm ${svmEngineReleases().get(engine())!.version}).`,
            ]
          : [svmOlderPotNote(pot, state, false)],
  };
}

/**
 * `prediction`, a Pot's JSON that names the installed engine for a Pot not created yet, with `facts`
 * laid over it. Where a program this SDK does not know owns the account, no cook is built on it, so
 * the prediction's engine goes rather than stand for it.
 */
export function svmPotWithFacts(
  prediction: Record<string, unknown>,
  facts: SvmPotFacts,
): Record<string, unknown> {
  const kept =
    facts.fields.ownerProgram === undefined
      ? prediction
      : Object.fromEntries(Object.entries(prediction).filter(([key]) => key !== "engine"));

  return { ...kept, ...facts.fields };
}

/** What the cluster says of `target`'s Pot, for a tool that tells whether to deploy it. */
export interface SvmPotState {
  /** The Kitchen has made it: an account an engine (or any program) owns is at its address. */
  readonly created: boolean;
  /** The account the cluster holds there, classified: `svmPotFacts` says what it means. */
  readonly read: PotRead;
}

/** What the cluster `rpcUrl` serves holds at `target`'s Pot. */
export async function svmPotState(target: SvmTarget, rpcUrl: string): Promise<SvmPotState> {
  const rpc = createSolanaRpc(rpcUrl);
  await requireCluster(rpc, rpcUrl, target.chain);
  const read = await readPot(rpc, rpcUrl, await potOf(target));

  return { created: read.state.kind !== "unallocated", read };
}

/**
 * What a Pot's state means for a cook on it, as the cook (`Prepared.notes`) and every step of a plan
 * on it (`svm-plan.ts`'s `nextStep`, so a cursor resumed later says what the command that made it
 * said) tell it. An address that holds only lamports is cooked as it is, and no cook creates it. A
 * Pot of a release this SDK's programs do not run on is cooked on the installed engine. With
 * `creates`, the plan the note goes with was to create the Pot, so a note on lamports says that step
 * is dropped.
 */
export function svmPotNotes(pot: string, read: PotRead, creates = false): string[] {
  const { state, lamports } = read;
  if (state.kind === "unallocated") {
    return lamports === undefined
      ? []
      : [
          `Pot ${pot} holds ${lamports} lamports and no engine owns it yet` +
            (creates ? ", so the step of this plan that creates it is dropped" : "") +
            ": the cook runs on it as it is, on the installed engine, and nothing creates it. " +
            `\`sauce pot --deploy\` creates it, with ${MAX_POT_LEN} bytes of storage, after which a ` +
            "program can no longer pay SOL out of it through the System Program.",
        ];
  }

  return state.kind === "engine" && !state.runsCompiler ? [svmOlderPotNote(pot, state, true)] : [];
}

/** What a cook on a Pot names, and what it says of the Pot. */
export interface SvmPotCooking {
  /** The engine every cook of this Pot names. */
  readonly engine: Address;
  /** What the Pot's state means for the cook, said with its result. */
  readonly notes: readonly string[];
}

/**
 * The engine a cook on `pot` names (`svm/engine-release.ts#potCookEngine`): the program that owns
 * the Pot's account, where it is a release's engine that runs this SDK's programs; the installed
 * release's for a Pot not created yet, for an address that holds only lamports (cooked as it is),
 * and for a Pot of an engine that does not run them, which the owner is told of. Refuses a Pot
 * owned by any other program, naming it.
 */
export async function svmPotEngine(rpc: Rpc, url: string, pot: Address): Promise<SvmPotCooking> {
  const read = await readPot(rpc, url, pot);
  const { state } = read;
  switch (state.kind) {
    case "unallocated":
      return {
        engine: engine(),
        notes: svmPotNotes(pot, read),
      };
    case "engine":
      return {
        engine: state.runsCompiler ? address(state.engine) : engine(),
        notes: svmPotNotes(pot, read),
      };
    case "other":
      // The classifier knows only the engines this SDK's release table holds: an owner it does not
      // know may be a later release's engine, so what is refused is the owner, not proof of no Pot.
      throw new CliError(
        `the account at ${pot}, the Pot's address, is owned by ${state.owner}, which is not an ` +
          "engine this SDK knows: nothing is cooked on it",
      );
  }
}

/** The Pot's associated token account for one registered mint, and what it holds. */
export interface SvmPotTokenAccount {
  readonly symbol: string;
  readonly mint: string;
  readonly decimals: number;
  /** The token program that owns the mint: legacy SPL Token or Token-2022. */
  readonly tokenProgram: Address;
  /** The associated token account of the Pot for the mint, under its token program. */
  readonly account: Address;
  readonly exists: boolean;
  /** Base units, as a decimal string; `null` while the account does not exist. */
  readonly balance: string | null;
}

/**
 * The Pot's associated token account for every mint the chain's cluster registers but its tokenized
 * stocks — each under the token program its row records — whether it exists, and its balance. The
 * stocks are over a thousand mints, two reads each: a stock's account is `pot:<symbol>`.
 */
export async function svmPotTokenAccounts(
  target: SvmTarget,
  rpcUrl: string,
): Promise<readonly SvmPotTokenAccount[]> {
  const { chain } = target;
  const pot = await potOf(target);
  const rpc = createSolanaRpc(rpcUrl);
  await requireCluster(rpc, rpcUrl, chain);

  return Promise.all(
    svmTokenRows(chain)
      .filter((row) => row.stock === undefined)
      .map(async (row) => {
        const mint = address(row.mint);
        const account = await svmTokenAccount({ mint, tokenProgram: row.tokenProgram }, pot);
        const base = {
          symbol: row.symbol,
          mint: row.mint,
          decimals: row.decimals,
          tokenProgram: row.tokenProgram,
          account,
        };
        if (!(await exists(rpc, rpcUrl, account, `the Pot's ${row.symbol} account`))) {
          return { ...base, exists: false, balance: null };
        }
        const { value } = await ask(rpcUrl, `the Pot's ${row.symbol} balance`, () =>
          rpc.getTokenAccountBalance(account).send(),
        );

        return { ...base, exists: true, balance: value.amount };
      }),
  );
}

/** Names for the accounts a cook writes: the owner, the Pot, the Kitchen's fee config (where its
 *  fee goes), and each `--account` by its name (a token account named `pot:USDC` as what it is). */
async function accountLabels(
  input: SvmCookInput,
  pot: Address,
  given: Prepared["given"],
): Promise<Map<string, string>> {
  const labels = new Map<string, string[]>();
  const add = (account: string, name: string) =>
    labels.set(account, [...(labels.get(account) ?? []), name]);
  add(input.owner, "the owner");
  add(pot, "the Pot");
  add((await deriveExecutionFeeConfigPda(kitchen())).address, "the Kitchen's fee config");
  for (const [name, value] of Object.entries(given.accounts)) {
    const token = given.named.get(name);
    if (value !== "pot" && value !== "owner")
      add(value, token === undefined ? name : `${name}, ${token.label}`);
  }

  return new Map([...labels].map(([account, names]) => [account, names.join(", ")]));
}

/**
 * A note for each account `--account` names that the cluster does not have: a program reading it
 * fails, and SVM guards fail with no message, so this says which. A token account the Pot or the
 * owner has not had created yet says how one comes to be.
 */
async function missingAccounts(
  rpc: Rpc,
  url: string,
  chain: CanonicalChain,
  given: Prepared["given"],
  derived: ReadonlySet<string> = new Set(),
): Promise<string[]> {
  const named = Object.entries(given.accounts).filter(
    ([, value]) => value !== "pot" && value !== "owner",
  );
  const there = await Promise.all(
    named.map(([name, value]) => exists(rpc, url, address(value), `the account ${name}`)),
  );

  return named.flatMap(([name, value], index) => {
    if (there[index]) return [];
    const token = given.named.get(name);
    // An account the token methods added, which `sauce run` creates before the cook.
    if (derived.has(name) && token?.kind === "account") {
      return [
        `the account ${name}: ${value} does not exist on ${chain.slug} (${token.label}: nothing has ` +
          "created it yet; `sauce run` creates it before the cook, asking first, or with --yes)",
      ];
    }

    return [
      `${slotLabel(name, derived)}: ${value} does not exist on ${chain.slug}` +
        (token === undefined
          ? ""
          : token.kind !== "account"
            ? ` (${token.label})`
            : ` (${token.label}: nothing has created it yet; a wallet's SPL transfer to the ` +
              "account's owner creates it, or create it with an associated-token-account " +
              "instruction)"),
    ];
  });
}

/**
 * For a cook that failed: each writable account `--account` gave as a wallet — the owner, or an
 * address the System Program owns that holds no data — where a token account was likely meant,
 * since a token program refuses a wallet as one (InvalidAccountData). Each says the form that
 * names the wallet's token account. Read only once a cook fails: a wallet is right for SOL.
 */
async function walletHints(prepared: Prepared, input: SvmCookInput): Promise<string[]> {
  const writable = new Set(
    prepared.manifest.accounts.flatMap((entry) =>
      entry.kind === "slot" && /writable/.test(entry.requires) ? [entry.name] : [],
    ),
  );
  // Each as given and as resolved: `authority` is the Pot through the Kitchen, the owner directly.
  const plain = Object.entries(input.accounts).flatMap(([name, value]) => {
    const resolved = prepared.given.accounts[name];
    if (!writable.has(name) || prepared.derived.has(name) || prepared.given.named.has(name)) {
      return [];
    }
    const key = resolved === "owner" ? input.owner : svmPublicKey(resolved ?? "");

    return key === undefined ? [] : [{ name, value, key, owner: resolved === "owner" }];
  });
  if (plain.length === 0) return [];
  let found: readonly ({ owner: string; data: readonly string[] } | null)[];
  try {
    ({ value: found } = await prepared.rpc
      .getMultipleAccounts(
        plain.map((one) => one.key),
        { encoding: "base64" },
      )
      .send());
  } catch {
    // A hint, never a failure of its own.
    return [];
  }

  return plain.flatMap(({ name, value, owner }, index) => {
    const account = found[index];
    const wallet =
      owner || (account != null && account.owner === SYSTEM_PROGRAM && account.data[0] === "");
    if (!wallet) return [];

    return [
      `--account ${name}=${value}: ${owner ? "the owner" : value} is a wallet, which ` +
        "holds SOL and no token. Where the program moves or reads a token through " +
        `${name}, give the wallet's token account instead: --account ${name}=${value}:<token> ` +
        `(${value}:USDC for its USDC account), which sauce run creates where it is missing`,
    ];
  });
}

/** How a note names a slot: by the `--account` that gave it, or as an account the SDK derived. */
const slotLabel = (name: string, derived: ReadonlySet<string>): string =>
  derived.has(name) ? `the account ${name}` : `--account ${name}`;

/** The `sauce pot` that creates `target`'s Pot. */
const createHint = (target: SvmTarget): string =>
  `sauce pot --deploy --chain ${target.chain.slug} --keypair <the owner's keypair>${target.flag === undefined ? "" : ` ${target.flag}`}`;

const createPotInstruction = (target: SvmTarget, pot: Address): Instruction =>
  buildCreatePotInstruction({
    kitchen: kitchen(),
    owner: target.owner,
    engineProgram: engine(),
    pot,
    salt: saltBytes(target.salt),
    space: MAX_POT_LEN,
  });

/**
 * The key main's `Address` argument `value` gives on Solana: a public key in base58 or as 32 bytes
 * of hex, or a token `chain` registers — by its symbol (`USDC`, a stock's in any case), or as
 * `mint:USDC`, the name `--account` gives a mint by — as its mint. `undefined` for anything else.
 */
export function svmArgumentKey(value: string, chain: CanonicalChain): Address | undefined {
  const key = svmPublicKey(value);
  if (key !== undefined) return key;
  const token = value.startsWith("mint:") ? value.slice("mint:".length) : value;
  const row = svmTokenRows(chain).find(
    (candidate) => candidate.symbol.toUpperCase() === token.toUpperCase(),
  );

  return row === undefined ? svmPublicKey(token) : address(row.mint);
}

/**
 * A value of `type` with every `Address` in it as the word the engine reads on Solana: the public
 * key's 32 bytes, whole, from any spelling `svmArgumentKey` takes.
 */
function keyWords(
  type: EntryType,
  value: EntryValue,
  at: string,
  chain: CanonicalChain,
): EntryValue {
  switch (type.kind) {
    case "address": {
      const key = typeof value === "string" ? svmArgumentKey(value, chain) : undefined;
      if (key !== undefined) return bytesToHex(new Uint8Array(getAddressEncoder().encode(key)));
      throw new TypeError(
        `${at}: ${JSON.stringify(value)} is not a Solana public key (base58, or 32 bytes of hex), ` +
          `nor a token ${chain.slug} registers (USDC, or mint:USDC, for its mint)`,
      );
    }
    case "array":
      return Array.isArray(value)
        ? value.map((item, index) => keyWords(type.of, item, `${at}[${index}]`, chain))
        : value;
    case "tuple": {
      if (Array.isArray(value)) {
        return value.map((item, index) =>
          index < type.fields.length
            ? keyWords(type.fields[index]!.type, item, `${at}.${type.fields[index]!.name}`, chain)
            : item,
        );
      }
      if (value === null || typeof value !== "object" || value instanceof Uint8Array) return value;
      const record = value as { readonly [field: string]: EntryValue };

      return Object.fromEntries(
        Object.entries(record).map(([name, item]) => {
          const field = type.fields.find((candidate) => candidate.name === name);

          return [
            name,
            field === undefined ? item : keyWords(field.type, item, `${at}.${name}`, chain),
          ];
        }),
      );
    }
    default:
      return value;
  }
}

/**
 * The program and its arguments. On Solana the engine reads an `Address` argument as a whole
 * 32-byte word, a public key, where the EVM's ABI encoding keeps 20 bytes: each is encoded as that
 * word, from base58 (or 32 bytes of hex).
 */
export function svmPayload(
  program: CompiledSauceProgram,
  args: ArgsInput | undefined,
  derived: readonly bigint[] = [],
): Uint8Array {
  const added = program.derivedValues ?? [];
  if (added.length > 0) {
    // The values the SDK added to main come after the caller's arguments, which are checked first,
    // against main's own parameters: those are the ones a caller gives.
    const given = args ?? { from: "--args", values: [] };
    if (given.values.length !== program.entryParams.length) {
      payloadOf(program, args);
    }
    const values = derived.length === 0 ? added.map(() => 0n) : derived;
    if (values.length !== added.length) {
      throw new Error(`svmPayload: ${added.length} derived values, got ${values.length}`);
    }

    return svmPayload(
      {
        ...program,
        entryParams: [
          ...program.entryParams,
          ...added.map((value) => ({ name: value.name, type: value.type })),
        ],
        derivedValues: [],
      },
      given.from === "--args"
        ? { from: "--args", values: [...given.values, ...values.map(String)] }
        : { from: "--args-json", values: [...given.values, ...values] },
    );
  }
  const keyed = program.entryParams.some((param) => /\bAddress\b/.test(param.type));

  return hexToBytes(
    payloadOf(
      program,
      args,
      keyed
        ? (compiled, values) => ({
            program: {
              ...compiled,
              entryParams: compiled.entryParams.map((param) => ({
                ...param,
                type: param.type.replace(/\bAddress\b/g, "Uint256"),
              })),
            },
            values: values.map((value, index) => {
              const param = compiled.entryParams[index];

              return param === undefined
                ? value
                : keyWords(parseEntryType(param.type), value, `${param.name}`, program.chain);
            }),
          })
        : undefined,
    ),
  );
}

export interface SvmCookInput extends ProgramInput, SvmTarget {
  readonly accounts: Readonly<Record<string, string>>;
  readonly args?: ArgsInput;
  readonly rpcUrl: string;
  /**
   * How the cook reaches the engine (`--via`): `kitchen`, the default, is the Kitchen's `cook` on
   * the owner's Pot; `engine` is the engine's own paid `cookAndPay`, with no Kitchen and no Pot, the
   * owner signing as the authority the program acts with.
   */
  readonly via?: CookVia;
  /**
   * The most the cook may pay in execution fee, in lamports (`--max-execution-fee`): with a fee
   * above it the command refuses before signing or sending anything. Either way the cook signs the
   * fee it read as its `max_execution_fee`, so it pays that or, if the fee rises first, fails.
   */
  readonly maxExecutionFee?: bigint;
  /**
   * Address lookup tables the cook's accounts are taken through (`--lookup-table`), each read from
   * the cluster: through one, an account costs the transaction one byte instead of 32, so a cook
   * naming more accounts than a transaction lists fits. `sauce run` creates one when none is given
   * and the accounts do not fit.
   */
  readonly lookupTables?: readonly Address[];
  /**
   * Balances to give for the rehearsal only (`--assume-balance`), each in the account the cook
   * spends from: the Pot's for the mint, or the owner's cooked directly. Solana's simulation takes
   * no account overrides, so a rehearsal with one runs in a local copy of the accounts.
   */
  readonly assume?: readonly SvmAssumed[];
  /**
   * The cluster's state shared with other rehearsals (`sauce_simulate`'s scenarios): rehearsed in
   * a local copy of it, so each sees the accounts and the slot the first read.
   */
  readonly snapshot?: ForkSnapshot;
  /** An allocation comparison may use the simulator, but may not install it. */
  readonly simulatorInstall?: boolean;
}

/** A balance `--assume-balance` gives, on Solana: a mint and an amount of it. */
export interface SvmAssumed {
  readonly raw: string;
  readonly mint: Address;
  /** The symbol given, or the mint. */
  readonly label: string;
  /** The registry's decimals; `undefined` for a mint by address, read from the mint. */
  readonly decimals?: number;
  readonly program?: Address;
  /** In whole tokens as written (`1.5`), or in base units (`1500000n`). */
  readonly amount: TokenAmount;
}

/** `--assume-balance` on Solana: `<TOKEN|mint>:<amount>`, each mint once. */
export function svmAssumedBalances(raws: readonly string[], chain: CanonicalChain): SvmAssumed[] {
  const rows = svmTokenRows(chain);
  const seen = new Set<string>();

  return raws.map((raw) => {
    const at = raw.lastIndexOf(":");
    const token = raw.slice(0, at).trim();
    const amount = tokenAmount(raw.slice(at + 1).trim());
    if (at <= 0 || amount === undefined) {
      throw new UsageError(
        `--assume-balance: expected <TOKEN|mint>:<amount>, as USDC:1.5 (whole tokens) or ` +
          `USDC:1500000n (base units); got '${raw}'`,
      );
    }
    const row = rows.find((candidate) => candidate.symbol.toUpperCase() === token.toUpperCase());
    const mint = row === undefined ? svmPublicKey(token) : address(row.mint);
    if (mint === undefined) {
      throw new UsageError(
        `--assume-balance ${raw}: ${token} is not a mint ${chain.slug} registers: give its symbol ` +
          `(sauce globals --chain ${chain.slug}) or its address`,
      );
    }
    if (seen.has(mint)) throw new UsageError(`--assume-balance names ${token} twice: give it once`);
    seen.add(mint);
    // A registered mint's decimals are known now: an amount that would need rounding is refused
    // before anything is read. A mint by address is held to its own once they are read.
    if (row !== undefined && "units" in amount) {
      exactUnits(amount.units, row.decimals, row.symbol, `--assume-balance ${raw}`);
    }

    return {
      raw,
      mint,
      label: row?.symbol ?? mint,
      ...(row === undefined ? {} : { decimals: row.decimals, program: address(row.tokenProgram) }),
      amount,
    };
  });
}

interface Prepared {
  readonly rpc: Rpc;
  readonly via: CookVia;
  readonly pot: Address;
  /**
   * The engine every cook of this Pot names: the program that owns its account (an earlier
   * release's for a Pot made under it), the installed release's for a Pot not created yet and
   * for a cook straight to the engine.
   */
  readonly engine: Address;
  /** What the Pot's state means for the cook, said with every result of the command. */
  readonly notes: readonly string[];
  readonly fee: bigint;
  readonly program: CompiledSauceProgram;
  readonly bytecode: Uint8Array;
  readonly client: SauceSvmClient;
  readonly accounts: AccountResolution;
  readonly manifest: AccountManifest;
  /** `--account`'s values with every `pot:<token>` resolved to its account. */
  readonly given: Awaited<ReturnType<typeof resolveTokenAccounts>>;
  /** The slots the token methods added that no `--account` gave: the command derived each. */
  readonly derived: ReadonlySet<string>;
  /** `--lookup-table`'s tables, each with the addresses it holds now. */
  readonly lookupTables: AddressesByLookupTableAddress;
  /** Each swap at a price's stop, in the payload's arguments: none for a program with none. */
  readonly stops?: SvmProgramStops;
  readonly ranked: boolean;
  readonly reserved: () => Promise<Prepared>;
  /** Works the stops out again, for the cook's own units measured, or given less (`scale`). */
  readonly restop: (fixed?: number, scale?: number) => Promise<Prepared>;
}

/** Each of `tables`, read from the cluster: the addresses it holds. */
async function lookupTablesOf(
  rpc: Rpc,
  url: string,
  chain: CanonicalChain,
  tables: readonly Address[],
): Promise<AddressesByLookupTableAddress> {
  const read: AddressesByLookupTableAddress = {};
  for (const table of tables) {
    try {
      Object.assign(read, await fetchAlt(rpc, table));
    } catch (error) {
      const message = ((error as Error).message ?? String(error)).split(url).join("<RPC_URL>");
      throw new CliError(
        `--lookup-table ${table} is not an address lookup table on ${chain.slug}: ${message.split("\n")[0]}`,
      );
    }
  }

  return read;
}

/** The lookup tables a cook is compressed against, or none: the option the client's builders take. */
const tablesOption = (
  tables: AddressesByLookupTableAddress,
): { lookupTables?: AddressesByLookupTableAddress } =>
  Object.keys(tables).length === 0 ? {} : { lookupTables: tables };

/**
 * Compiles the file, reads the fee, and builds the SDK client that cooks it as `signer`, each swap's
 * stop worked out from the cost table (`Prepared.restop` works them out again).
 */
async function prepare(
  input: SvmCookInput,
  files: CliFiles,
  signer: TransactionSigner,
): Promise<Prepared> {
  const via = input.via ?? "kitchen";
  // Compiled with every swap the plain one; a swap whose stop binds is compiled again, below, to
  // the Stopped form. The arguments are checked before anything is read.
  const plain = compileProgram(input, files);
  svmPayload(plain, input.args);
  const manifest = plain.manifest ?? { accounts: [] };
  requireSvmAccounts(
    input.chain,
    manifest,
    plain.derivedAccounts,
    input.accounts,
    via,
    plain.potMention,
  );
  const rpc = createSolanaRpc(input.rpcUrl);
  // The endpoint serves the cluster the chain names, before anything is read from it.
  await requireCluster(rpc, input.rpcUrl, input.chain);
  const pot = await potOf(input);
  const cooking: SvmPotCooking =
    via === "engine" ? { engine: engine(), notes: [] } : await svmPotEngine(rpc, input.rpcUrl, pot);
  const potEngine = cooking.engine;
  // The slots the token methods added that no `--account` gave: the command derives each.
  const derived = new Set(
    Object.keys(plain.derivedAccounts ?? {}).filter((name) => !Object.hasOwn(input.accounts, name)),
  );
  const found = new Map<string, Address | null>();
  // A pool's slot (`slot:…`, the venue namespaces') is read from the pool on the cluster, and so are
  // the pools and tick arrays a swap's stop is worked out from.
  const load = coalescingOwnedAccountLoader(kitBatchAccountLoader(rpc));
  const keyArguments = svmKeyArguments(plain, input.args);
  // A slot derived from the Pot, its owner or the authority is that account, whatever --account
  // gives: refused before anything is built.
  await refuseSubstitutedRole(plain.derivedAccounts, input.accounts, {
    chain: input.chain,
    owner: input.owner,
    pot,
    via,
    args: keyArguments.keys,
    integers: keyArguments.integers,
    programOf: mintProgramOn(rpc, input.rpcUrl),
    load,
  });
  const given = await resolveTokenAccounts(
    svmAccountsWanted(plain, input.accounts),
    input.owner,
    pot,
    input.chain,
    via,
    mintProgramOn(rpc, input.rpcUrl),
    keyArguments,
    derived,
    load,
    found,
  );
  const stopsFor = (
    fixed?: number,
    scale?: number,
    pinned?: ReadonlyMap<string, SvmPoolStop>,
    ranked = true,
  ): Promise<SvmProgramStops | undefined> =>
    ask(input.rpcUrl, "the pools the swaps stop in", () =>
      svmProgramStops(
        plain,
        input.chain,
        given.accounts,
        keyArguments.integers,
        load,
        fixed,
        scale,
        pinned,
        ranked,
      ),
    );
  // The program a cook runs: the plain one where no stop binds, byte for byte; else each binding
  // swap compiled to the Stopped form, its stop after main's arguments. The accounts are the same.
  const held = (stops: SvmProgramStops | undefined): CompiledSauceProgram =>
    stops === undefined || stops.binding.length === 0
      ? plain
      : compileProgram(input, files, undefined, stops.binding);
  const stops = await stopsFor();
  const program = held(stops);
  const bytecode = svmPayload(program, input.args, svmStopValues(stops, program));
  refuseTooManyAccounts(
    given.accounts,
    input.owner,
    pot,
    (await deriveExecutionFeeConfigPda(kitchen())).address,
    found,
  );
  const accounts = resolution(input.chain, manifest, given.accounts, input.owner, pot, signer, via);
  const needs: ProgramName[] = via === "engine" ? ["engine"] : ["engine", "Kitchen"];
  // What the cluster is asked past the Pot's read, and refuses (`--max-execution-fee`, a release it
  // lacks), is told what the Pot's state means for the cook: the failure carries `cooking.notes`.
  const cluster = await (async () => {
    // A cluster with no fee config is asked for the release first: one without it is refused by name.
    const fee = await kitchenFee(rpc, input.rpcUrl, () =>
      requireReleased(rpc, input.rpcUrl, input.chain, needs, [potEngine]),
    );
    if (input.maxExecutionFee !== undefined && fee > input.maxExecutionFee) {
      throw new CliError(
        `the execution fee is ${fee} lamports, above --max-execution-fee ${input.maxExecutionFee}: ` +
          "nothing was signed or sent",
      );
    }
    // The released engine and Kitchen, as the cluster has them: before anything is simulated, built
    // or sent. A cook straight to the engine needs the Kitchen only when it is staged, which its
    // plan (or its staged rehearsal) says, and checks.
    await requireReleased(rpc, input.rpcUrl, input.chain, needs, [potEngine]);
    // The cap the cook signs is the fee just read: it pays what is shown here, or fails.
    const client = await createSauceSvmClient({
      rpcUrl: input.rpcUrl,
      programId: potEngine,
      kitchen: kitchen(),
      payer: signer,
      potSalt: saltBytes(input.salt),
      maxExecutionFee: fee,
      via,
    });
    const lookupTables = await lookupTablesOf(
      rpc,
      input.rpcUrl,
      input.chain,
      input.lookupTables ?? [],
    );

    return { fee, client, lookupTables };
  })().catch((error: unknown) => {
    throw withNotes(error, cooking.notes);
  });
  const { fee, client, lookupTables } = cluster;

  const prepared: Prepared = {
    rpc,
    via,
    pot,
    engine: potEngine,
    notes: cooking.notes,
    fee,
    program,
    bytecode,
    client,
    accounts,
    manifest,
    given,
    derived,
    lookupTables,
    ranked: true,
    reserved: () => replan(stops, false),
    ...(stops === undefined ? {} : { stops }),
    restop: (fixed, scale) => replan(stops, true, fixed, scale),
  };

  async function replan(
    previous: SvmProgramStops | undefined,
    ranked: boolean,
    fixed?: number,
    scale?: number,
  ): Promise<Prepared> {
    // The measured fixed cost already includes every prior skip. With fresh estimates,
    // reassess cost pins; only sites that were idle at build time must stay skipped.
    const pins = previous?.stops.filter((stop) =>
      fixed === undefined ? stop.idle === true : stop.skipped,
    );
    const pinned = pins?.length ? new Map(pins.map((stop) => [stop.name, stop])) : undefined;
    const again = await stopsFor(fixed, scale, pinned, ranked);
    const recompiled = held(again);
    return {
      ...prepared,
      ranked,
      program: recompiled,
      bytecode: svmPayload(recompiled, input.args, svmStopValues(again, recompiled)),
      ...(again === undefined ? {} : { stops: again }),
      restop: (fixed, scale) => replan(again, ranked, fixed, scale),
    };
  }

  return prepared;
}

/** The most accounts a Solana transaction may lock. */
export const ACCOUNT_LOCK_LIMIT = 64;

/**
 * Refuses a cook naming more accounts than a transaction may lock, before anything is signed: the
 * accounts it attaches, and the cook's own around them — the owner, the Kitchen, the engine, the
 * Pot, the fee's config and the System program, the compute-budget program, and a staged program's
 * code buffer and code (staged or not, counted: a cook this wide is staged). Each by its address,
 * so one the program also attaches counts once; the two buffers have none before the program is
 * staged, and are its own. An address lookup table the cook goes through is not locked, nor are the
 * accounts it holds beyond these. Where the program finds pools by key, it says which keys found a
 * pool: each pool there brings up to eight accounts of its own, so naming fewer keys is how the cook
 * fits.
 */
export function refuseTooManyAccounts(
  accounts: Readonly<Record<string, string>>,
  owner: Address,
  pot: Address,
  feeConfig: Address,
  found: ReadonlyMap<string, Address | null>,
): void {
  const locked = new Set<string>([
    owner,
    pot,
    kitchen(),
    engine(),
    feeConfig,
    "11111111111111111111111111111111",
    "ComputeBudget111111111111111111111111111111",
    // A staged program's code buffer and code: new accounts, distinct from every other.
    "the code buffer",
    "its code",
  ]);
  for (const value of Object.values(accounts)) {
    locked.add(value === "pot" ? pot : value === "owner" ? owner : value);
  }
  if (locked.size <= ACCOUNT_LOCK_LIMIT) return;
  // Each as the program spells it: `Orca.Whirlpool(USDC,WSOL,4)` is `Orca.Whirlpool.pool(USDC, WSOL, 4)`.
  const pools = [...found].map(([key, pool]) => {
    const spelled = key.replace(
      /^([^(]+)\((.*)\)$/,
      (_, venue: string, args: string) => `${venue}.pool(${args.split(",").join(", ")})`,
    );
    return pool === null ? `${spelled} finds none` : `${spelled} is ${pool}`;
  });
  throw new CliError(
    `the cook names ${locked.size} accounts, and a Solana transaction locks at most ` +
      `${ACCOUNT_LOCK_LIMIT}` +
      (pools.length === 0
        ? ": attach fewer"
        : `. The program's pools by key: ${pools.join("; ")}. Each pool there brings up to ` +
          "eight accounts of its own: name fewer keys, keeping the pools you want."),
  );
}

/** What a direct cook is called in what a command prints. */
const DIRECT_COOK = "the engine's direct cook (cookAndPay)";

/**
 * Whether the cook carrying `bytecode` fits in one transaction — measured as `run` sends it, with
 * the SetComputeUnitLimit instruction its rehearsal adds (any limit encodes to the same size).
 */
async function fits(
  prepared: Prepared,
  prepends: readonly Instruction[] = [],
): Promise<{ fits: boolean; size: number; transaction: Transaction }> {
  const transaction = await prepared.client.cookTransaction(
    prepared.bytecode,
    prepared.manifest,
    prepared.accounts,
    { computeUnitLimit: 1_400_000, prepends, ...tablesOption(prepared.lookupTables) },
  );
  const size = getTransactionSize(transaction);

  return { fits: size <= TRANSACTION_SIZE_LIMIT, size, transaction };
}

/** A placeholder key, distinct per `index`, for an account a size estimate has no address for. */
const placeholderKey = (index: number): Address =>
  getBase58Decoder().decode(new Uint8Array(32).fill(index + 1)) as Address;

/** Whether a cook fits one transaction, measured without a cluster. */
export interface SvmCookSize {
  /** The cook measured: through the Kitchen, or direct to the engine. */
  readonly via: CookVia;
  readonly size: number;
  readonly limit: number;
  readonly fits: boolean;
  /** The slots measured with a placeholder: no `--account` named them. */
  readonly assumed: readonly string[];
  /** The program reads accounts after its named ones, which add to the size. */
  readonly remaining: boolean;
}

/**
 * The size of the cook that carries `bytecode` inline, offline: the transaction `run` sends (heap
 * frame, compute-unit limit, the Kitchen's `cook` — or `via` engine, the engine's `cookAndPay`) for
 * `manifest`, with each account `--account` gives where it is given — `pot` and `owner` are the
 * cook's own — and a distinct account for every other slot, so a size is the most those slots can
 * make it. The blockhash and signature are fixed widths, so a placeholder of each measures the same.
 * It names the installed release's engine: the account count and the data length do not depend on
 * which engine a Pot's cook names (an engine is one 32-byte key either way).
 */
export async function svmCookSize(
  chain: CanonicalChain,
  bytecode: Uint8Array,
  manifest: AccountManifest,
  accountsNamed: Readonly<Record<string, string>>,
  via: CookVia = "kitchen",
  derived: Readonly<Record<string, string>> = {},
  /** Where the program first names the Pot (`CompiledSauceProgram.potMention`). */
  potMention?: SourcePosition,
): Promise<SvmCookSize> {
  const owner = placeholderKey(0);
  const target: SvmTarget = { chain, owner, salt: `0x${"00".repeat(32)}` };
  const pot = await potOf(target);
  // The accounts the SDK added to the program, as each is derived where it can be with no cluster
  // and no arguments (`pot` is the Pot, a program id is itself); one derived from an argument is a
  // distinct account of its own, as it is in a real cook. A program that uses the Pot is refused
  // cooked directly on the engine, as a cook is.
  refusePotOnEngine(manifest, derived, accountsNamed, via, potMention);
  const given: Record<string, string> = { ...accountsNamed };
  for (const [name, value] of Object.entries(derived)) {
    if (Object.hasOwn(given, name)) continue;
    try {
      given[name] = (await resolveSvmAccountName(value, { chain, owner, pot, via })).value;
    } catch {
      // Measured with a placeholder, below.
    }
  }
  // A token account (`pot:USDC`) is a distinct account of its own, as it is in a real cook. With no
  // cluster, an unregistered mint's program is taken as legacy SPL Token: a key is a key to the size.
  // Sizing only: with no cluster, an unregistered mint's program is taken as SPL Token's, since a
  // key is a key to the size. A cook never assumes one (`resolveSvmAccountName` fails closed).
  const accountsGiven = (
    await resolveTokenAccounts(given, owner, pot, chain, via, async () => TOKEN_PROGRAM_ID)
  ).accounts;
  const slots = manifest.accounts.filter((entry) => entry.kind === "slot");
  const assumed = slots
    .filter((slot) => !Object.hasOwn(given, slot.name) && !Object.hasOwn(derived, slot.name))
    .map((s) => s.name);
  const named: AccountManifest = { accounts: slots };
  const signer = unsignedSigner(owner);
  // The accounts given, as a cook resolves them; every other slot a distinct account, which signs
  // for itself where the slot asks for a signer.
  const resolved: AccountResolution = resolution(
    chain,
    named,
    Object.fromEntries(slots.map((slot) => [slot.name, accountsGiven[slot.name] ?? "pot"])),
    owner,
    pot,
    signer,
  );
  slots.forEach((slot, index) => {
    if (Object.hasOwn(given, slot.name)) return;
    const at = placeholderKey(index + 1);
    resolved[slot.name] = /signer/.test(slot.requires)
      ? { address: at, signer: unsignedSigner(at) }
      : at;
  });
  const { address: feeConfig } = await deriveExecutionFeeConfigPda(kitchen());
  const tail = resolveAccounts(named, resolved, owner);
  const cook =
    via === "engine"
      ? buildCookAndPayInstruction({
          engineProgram: engine(),
          feeConfig,
          feePayer: owner,
          maxExecutionFee: 0n,
          bytecode,
          tail,
        })
      : buildCookInstruction({
          kitchen: kitchen(),
          owner,
          engineProgram: engine(),
          potSalt: saltBytes(target.salt),
          pot,
          feeConfig,
          bytecode,
          maxExecutionFee: 0n,
          tail,
        });
  const transaction = await buildExecuteTransaction({
    payer: signer,
    instructions: [
      buildHeapFramePrepend(),
      ...buildComputeBudgetPrepend({ unitLimit: 1_400_000 }),
      cook,
    ],
    latestBlockhash: {
      blockhash: placeholderKey(254) as unknown as Blockhash,
      lastValidBlockHeight: 0n,
    },
  });
  const size = getTransactionSize(transaction);

  return {
    via,
    size,
    limit: TRANSACTION_SIZE_LIMIT,
    fits: size <= TRANSACTION_SIZE_LIMIT,
    assumed,
    remaining: manifest.accounts.some((entry) => entry.kind === "remaining"),
  };
}

const simulated = (result: SimulateExecuteResult): string =>
  failureReason(result.err, result.logs, result.revert?.payload);

/** The lamports a cook takes from its owner, and what the owner holds, when it holds less. */
async function ownerShort(
  prepared: Prepared,
  input: SvmCookInput,
  creating: boolean,
): Promise<string | undefined> {
  try {
    const [held, rent] = await Promise.all([
      prepared.rpc.getBalance(input.owner).send(),
      creating
        ? prepared.rpc.getMinimumBalanceForRentExemption(BigInt(MAX_POT_LEN)).send()
        : Promise.resolve(0n),
    ]);
    // One signature's fee on top: the owner pays the transaction's too.
    const needed = BigInt(rent) + prepared.fee + 5_000n;
    if (BigInt(held.value) >= needed) return undefined;

    return (
      `${input.owner} holds ${held.value} lamports, and the cook takes ${needed}: ` +
      (creating ? `${rent} in rent for the Pot, ` : "") +
      `the execution fee of ${prepared.fee} and the transaction's. Solana's simulateTransaction ` +
      "takes no balance overrides, so the owner must hold them for a simulation too"
    );
  } catch {
    return undefined;
  }
}

/**
 * `sauce simulate` on Solana: the cook, simulated from the Pot's owner with no key — and, for a
 * Pot the Kitchen has not created yet, its `create_pot` first, in the same transaction. Directly to
 * the engine (`via` engine) there is no Pot to create: the owner is the signer, and pays.
 */
export async function svmSimulateCommand(
  input: SvmCookInput,
  files: CliFiles,
): Promise<CommandOutput> {
  return revertedFirst(await simulateSvm(input, files));
}

/** `output` with what the Pot's state means for the cook (`Prepared.notes`) first among its notes. */
const withPotOutputNotes = (output: CommandOutput, prepared: Prepared): CommandOutput =>
  prepared.notes.length === 0
    ? output
    : { ...output, notes: [...prepared.notes, ...(output.notes ?? [])] };

async function simulateSvm(input: SvmCookInput, files: CliFiles): Promise<CommandOutput> {
  const prepared = await prepare(input, files, unsignedSigner(input.owner));
  const { output } = await withStops(prepared, input);

  return withPotOutputNotes(output, prepared);
}

/** The share of their units the venues are given, round by round, in a cook that runs out. */
const TIGHTENED = [0.6, 0.3] as const;

const RANKED = { kind: "ranked" } as const;
const RESERVED = { kind: "reserved" } as const;
const BOTH_REVERTED =
  "compute stops: the per-swap reservation failed the program's own check in simulation too";
const EITHER_PLAN =
  "the cook reverts in simulation with either plan, for example a Pot not funded yet";
const EVERY_PLAN_OUT =
  "the cook runs out of compute units in simulation with every plan, so it would fail if sent: offer fewer pools or a tighter priceLimit";

/** The unchecked allocation of a cook that a simulation settled: no plan passed in one. */
const noPlanPassed = (reason: string): ComputeAllocation => ({
  kind: "unchecked",
  reason,
  settled: true,
});

/**
 * What a settled tightened plan says: the cook ran out of compute units with its stops as worked
 * out, and the plan at `scale` of the venues' budget reverted in simulation for another reason.
 */
const tightenedReverted = (scale: number): string =>
  "the cook runs out of compute units with its stops as worked out, and reverts in simulation " +
  `for another reason with the venues given ${Math.round(scale * 100)}% of their budget`;

const logsOf = (out: CommandOutput): string[] =>
  Array.isArray(out.json.logs) ? (out.json.logs as string[]) : [];
const ranOut = (out: CommandOutput): boolean =>
  out.json.ok === false && svmRanOutOfUnits(logsOf(out));
/**
 * Whether a failed simulation settles the cook as reverted for another reason: in the tightened
 * loop, and as the last plan of a DLMM repair. Not while the cook still needs an account
 * `sauce run` creates before it sends: a cluster simulation reports such an account missing and
 * reverts on it, but the cook sent after its creation works.
 */
export function settlesRevert(out: CommandOutput): boolean {
  const missing = out.json.missingAccounts;
  const none = !Array.isArray(missing) || missing.length === 0;
  return out.json.ok === false && !ranOut(out) && none;
}

/**
 * The allocation a DLMM repair settles on (`repairOutOfUnits`, read as its result). A plan that
 * passed keeps its own allocation. Otherwise the last plan, the reserved one, settles the cook: as
 * out of compute units, when it ran out (with every plan out or not), or as reverted for another
 * reason, when it did not run out and settles as a revert. A revert that names an account
 * `sauce run` still creates is not settled: the reserved plan is the one `run` sends, after that
 * account exists.
 */
export function repairAllocation(repair: {
  readonly passed?: { readonly allocation: ComputeAllocation };
  readonly last: { readonly output: CommandOutput };
  readonly exhausted: boolean;
}): ComputeAllocation {
  if (repair.passed !== undefined) return repair.passed.allocation;
  const { output } = repair.last;
  if (ranOut(output)) return noPlanPassed(repair.exhausted ? EVERY_PLAN_OUT : EITHER_PLAN);
  return settlesRevert(output) ? noPlanPassed(EITHER_PLAN) : RESERVED;
}

function sameStops(a: SvmProgramStops | undefined, b: SvmProgramStops | undefined): boolean {
  return (
    a !== undefined &&
    b !== undefined &&
    a.unbounded === undefined &&
    b.unbounded === undefined &&
    a.stops.length === b.stops.length &&
    a.stops.every((stop, i) => stop.name === b.stops[i]!.name && stop.stop === b.stops[i]!.stop)
  );
}

function simulatorUnavailable(error: unknown): ComputeAllocation {
  if (!(error instanceof SimulatorUnavailableError)) throw error;
  return {
    kind: "unchecked",
    reason: `the local simulator is not available: ${error.message.split("\n")[0]}`,
  };
}

interface RehearsalPrograms {
  readonly engine: ForkProgram;
  readonly kitchen: ForkProgram;
}

/** A command's simulations share setup facts without changing how the fork reads its accounts. */
function cookSimulator(input: SvmCookInput) {
  let potExists: Promise<boolean> | undefined;
  let programs: Promise<RehearsalPrograms> | undefined;
  const hasPot = (prepared: Prepared) =>
    (potExists ??=
      prepared.via === "engine"
        ? Promise.resolve(true)
        : exists(prepared.rpc, input.rpcUrl, prepared.pot, "the Pot"));
  return {
    hasPot,
    simulate: (
      prepared: Prepared,
      options: Pick<SvmCookInput, "snapshot" | "simulatorInstall"> = {},
    ) =>
      simulatePrepared(
        prepared,
        { ...input, ...options },
        () => hasPot(prepared),
        () => (programs ??= rehearsalPrograms(prepared, input)),
      ),
  };
}

interface CheckedAllocation {
  readonly prepared: Prepared;
  readonly output: CommandOutput;
  readonly allocation: ComputeAllocation;
  readonly bothReverted?: true;
}

/**
 * Recheck both plans in copies of one account snapshot with the same setup facts. The first plan
 * fills the fork snapshot (which also remembers absent accounts); stops change no account slots.
 */
async function compareAllocations(
  ranked: Prepared,
  reserved: Prepared,
  first: CommandOutput,
  simulate: ReturnType<typeof cookSimulator>["simulate"],
  snapshot: ForkSnapshot = forkSnapshot(),
): Promise<CheckedAllocation> {
  const options = { snapshot, simulatorInstall: false };
  try {
    const checked = await simulate(ranked, options);
    if (checked.json.ok !== false || ranOut(checked)) {
      return { prepared: ranked, output: checked, allocation: RANKED };
    }
    const again = await simulate(reserved, options);
    if (again.json.ok !== false) return { prepared: reserved, output: again, allocation: RESERVED };
    return { prepared: ranked, output: checked, allocation: RANKED, bothReverted: true };
  } catch (error) {
    return { prepared: ranked, output: first, allocation: simulatorUnavailable(error) };
  }
}

/**
 * Simulates the cook with its swaps' stops (`prepared.stops`), and, where it runs out of compute
 * units anyway, works them out again with the venues given less and simulates again, at most twice
 * (beside a Meteora DLMM swap, the reserved plan too: `repairOutOfUnits`):
 * then it is refused with the numbers. Where it succeeds with a pool held, the venues are given the
 * rest of the cook's own units as the simulation measured them, kept where the cook succeeds again.
 * What the stops held is added to the result.
 */
async function withStops(first: Prepared, input: SvmCookInput): Promise<CheckedAllocation> {
  const { simulate } = cookSimulator(input);
  let prepared = first;
  let output = await simulate(prepared);
  let allocation: ComputeAllocation = RANKED;
  let bothReverted: true | undefined;
  let repaired: OutOfUnitsRepair | undefined;
  if (
    prepared.ranked &&
    prepared.stops !== undefined &&
    prepared.stops.unbounded === undefined &&
    output.json.ok === false &&
    !ranOut(output)
  ) {
    const reserved = await prepared.reserved();
    if (!sameStops(prepared.stops, reserved.stops)) {
      const checked = await compareAllocations(
        prepared,
        reserved,
        output,
        simulate,
        input.snapshot,
      );
      ({ prepared, output, allocation, bothReverted } = checked);
    }
  }
  const holds = (stops: SvmProgramStops | undefined): boolean =>
    stops !== undefined && stops.binding.length > 0;
  // A cook that succeeds with a pool held: the cook's own units, measured, are what the venues are
  // given the rest of, once more, kept where that cook succeeds too.
  if (holds(prepared.stops) && output.json.ok !== false && output.json.computeUnits !== undefined) {
    const fixed = svmCookFixedUnits(BigInt(output.json.computeUnits as string), logsOf(output));
    if (fixed < prepared.stops!.fixed.units) {
      const loosened = await prepared.restop(fixed);
      const before = prepared.stops!.stops.map((stop) => stop.stop);
      if (loosened.stops!.stops.some((stop, i) => stop.stop !== before[i])) {
        const again = await simulate(loosened);
        // Kept only where it succeeds with the headroom still to spare: its units and the headroom's
        // crossings at every pool that trades within the cook's.
        const spent =
          again.json.computeUnits === undefined ? undefined : Number(again.json.computeUnits);
        if (
          again.json.ok !== false &&
          spent !== undefined &&
          spent + loosened.stops!.headroom <= SVM_COOK_UNITS
        ) {
          prepared = loosened;
          output = again;
        }
      }
    }
  }
  const dlmm =
    prepared.stops !== undefined &&
    prepared.stops.unbounded === undefined &&
    prepared.stops.dlmmUnreserved > 0;
  if (dlmm && ranOut(output)) {
    repaired = await repairSimulated(simulate, input.snapshot, (run) =>
      repairOutOfUnits(prepared, run),
    );
    prepared = repaired.passed?.prepared ?? repaired.last.prepared;
    output = repaired.passed?.output ?? repaired.last.output;
    allocation = repairAllocation(repaired);
  } else {
    for (const scale of TIGHTENED) {
      if (
        prepared.stops === undefined ||
        prepared.stops.unbounded !== undefined ||
        !ranOut(output)
      ) {
        break;
      }
      prepared = await prepared.restop(undefined, scale);
      output = await simulate(prepared);
      if (settlesRevert(output)) {
        allocation = noPlanPassed(tightenedReverted(scale));
        break;
      }
    }
  }
  const stops = prepared.stops;
  if (stops === undefined) return { output, prepared, allocation };
  // With no stop to work out again, a cook that runs out is the simulation's own failure.
  const refused = stops.unbounded === undefined && ranOut(output);
  const refusal = refused
    ? [
        repaired === undefined
          ? "The cook runs out of compute units with every pool's stop worked out three times, the " +
            `venues given ${stops.budget.toLocaleString("en-US")} units at the last: offer fewer ` +
            "pools, or a tighter priceLimit, and simulate again"
          : repairRefusal(repaired),
      ]
    : [];
  const check = bothReverted ? BOTH_REVERTED : allocationLine(allocation);

  return {
    prepared,
    allocation,
    ...(bothReverted === undefined ? {} : { bothReverted }),
    output: {
      ...output,
      text: [...refusal, ...svmStopLines(stops), output.text].join("\n"),
      ...(check === undefined ? {} : { notes: [check, ...(output.notes ?? [])] }),
      json: {
        ...output.json,
        ...svmStopsJson(stops, allocation),
        ...(refused ? { computeRefused: refusal[0] } : {}),
      },
      ...(refused ? { exitCode: 1 } : {}),
    },
  };
}

/** `sauce simulate`'s one simulation of a prepared cook. */
async function simulatePrepared(
  prepared: Prepared,
  input: SvmCookInput,
  hasPot: () => Promise<boolean>,
  loadPrograms: () => Promise<RehearsalPrograms>,
): Promise<CommandOutput> {
  // The size first: it is the program's own, whatever the cluster holds.
  const direct = prepared.via === "engine";
  const alone = await fits(prepared);
  // Too large for one transaction: no cluster can stage it without sending, so a local copy does;
  // and a balance to assume, which a cluster's simulation takes no override for; and a snapshot
  // shared with other rehearsals, which a cluster, moving on between them, cannot hold.
  if (!alone.fits || (input.assume ?? []).length > 0 || input.snapshot !== undefined)
    return stagedRehearsal(prepared, input, alone.fits, await hasPot(), loadPrograms);
  const created = await hasPot();
  const prepends = created ? [] : [createPotInstruction(input, prepared.pot)];
  let built = alone.transaction;
  if (!created) {
    const together = await fits(prepared, prepends);
    built = together.transaction;
    if (!together.fits) {
      const over = together.size - TRANSACTION_SIZE_LIMIT;
      throw new CliError(
        `Pot ${prepared.pot} is not created on ${input.chain.slug} yet, and its create_pot ahead of the cook ` +
          `makes a ${together.size}-byte transaction, ${over} past Solana's ` +
          `${TRANSACTION_SIZE_LIMIT}: create the Pot first (${createHint(input)}), or shrink the ` +
          `payload by at least ${over} bytes`,
      );
    }
  }
  // What the cook moved: every account it may write, read now and as the simulation leaves it.
  const tracked = writableAccounts(built, prepared.lookupTables);
  const before = await ask(input.rpcUrl, "the accounts the cook writes", () =>
    accountsNow(prepared.rpc, tracked),
  );
  const result = await prepared.client.simulate(
    prepared.bytecode,
    prepared.manifest,
    prepared.accounts,
    { prepends, accounts: tracked, ...tablesOption(prepared.lookupTables) },
  );
  const moved =
    result.ok && result.accounts !== undefined
      ? await movedBy(
          prepared.rpc,
          input.chain,
          tracked,
          before,
          result.accounts,
          await accountLabels(input, prepared.pot, prepared.given),
          input.owner,
        )
      : undefined;
  // What the cook leaves in the Pot's token accounts, which is not in the owner's wallet.
  const left = moved === undefined || direct ? undefined : svmLeftInPot(moved, prepared.pot);
  const missing = await missingAccounts(
    prepared.rpc,
    input.rpcUrl,
    input.chain,
    prepared.given,
    prepared.derived,
  );
  // What main returned: the engine's return data, read as the type main declares.
  const returns = result.ok ? bytesToHex(result.returnData ?? new Uint8Array()) : undefined;
  const returnType = entryReturnType(prepared.program.entrySignature);
  const json = {
    ok: result.ok,
    ...(left === undefined ? {} : { leftInPot: svmLeftInPotJson(left) }),
    chain: input.chain.slug,
    via: prepared.via,
    owner: input.owner,
    ...(direct ? {} : { pot: prepared.pot }),
    fee: prepared.fee.toString(),
    maxExecutionFee: prepared.fee.toString(),
    path: "simulateTransaction",
    ...(returns === undefined ? {} : { returns }),
    ...(returns === undefined || returnType === undefined
      ? {}
      : { returnType, returned: decodeReturned(returnType, returns, input.chain) ?? null }),
    ...(missing.length === 0 ? {} : { missingAccounts: missing }),
    ...(direct
      ? {}
      : {
          createPot: created ? null : { kitchen: kitchen(), owner: input.owner, salt: input.salt },
        }),
    ...(result.unitsConsumed === undefined
      ? {}
      : { computeUnits: result.unitsConsumed.toString() }),
    ...(result.ok ? {} : { reason: simulated(result) }),
    ...(result.ok ? (moved === undefined ? { moved: null } : svmMovedJson(moved)) : {}),
    logs: result.logs,
  };
  const how = [
    "Simulated with simulateTransaction, signatures unchecked; nothing was signed or sent:",
    ...(created
      ? []
      : [
          `  1. Kitchen create_pot: Pot ${prepared.pot} is not created on ${input.chain.slug} yet, so the ` +
            "transaction creates it first, the owner signing and paying its rent",
        ]),
    direct
      ? `  ${DIRECT_COOK}, from ${input.owner}, which signs for the program and pays ` +
        `the execution fee of ${prepared.fee} lamports: no Kitchen and no Pot`
      : `  ${created ? "" : "2. "}the cook, from the owner ${input.owner}, which pays the ` +
        `Kitchen's execution fee of ${prepared.fee} lamports`,
  ];
  if (result.ok) {
    return {
      text: [
        `The cook succeeds from ${input.owner}: ${result.unitsConsumed ?? "?"} compute units` +
          (returns === undefined || returns === "0x" ? "" : `, returns ${returns}`),
        ...(returns === undefined || returnType === undefined
          ? []
          : [returnedLine(returnType, returns, input.chain)]),
        ...(left === undefined ? [] : svmLeftInPotLines(left, "the owner's wallet")),
        ...how,
        ...(moved === undefined ? [] : svmMovedLines(moved)),
      ].join("\n"),
      json,
      ...(moved === undefined || missing.length > 0
        ? {
            notes: [
              ...missing,
              ...(moved === undefined
                ? [
                    "the endpoint returned no account states from simulateTransaction, so what " +
                      "the cook moved is not shown",
                  ]
                : []),
            ],
          }
        : {}),
    };
  }
  const short = await ownerShort(prepared, input, !created);
  const wallets = await walletHints(prepared, input);

  return {
    text: [
      `The cook reverts: ${simulated(result)}`,
      ...how,
      "Program logs:",
      ...result.logs.map((l) => `  ${l}`),
    ].join("\n"),
    json,
    ...(short === undefined && missing.length === 0 && wallets.length === 0
      ? {}
      : { notes: [...missing, ...wallets, ...(short === undefined ? [] : [short])] }),
    exitCode: 1,
  };
}

/** The released programs on the cluster, selected once for a command's local comparisons. */
async function rehearsalPrograms(
  prepared: Prepared,
  input: SvmCookInput,
): Promise<RehearsalPrograms> {
  const cluster = clusterOf(await genesisOf(prepared.rpc, input.rpcUrl));
  const build =
    cluster === "devnet" || cluster === "testnet"
      ? "devnet"
      : cluster === MAINNET_CLUSTER
        ? "mainnet"
        : undefined;
  const read = programReader(prepared.rpc, input.rpcUrl);
  return {
    engine: {
      id: prepared.engine,
      code: await releasedProgramCode(read, prepared.engine, build, input.chain.slug),
    },
    kitchen: {
      id: kitchen(),
      code: await releasedProgramCode(read, kitchen(), build, input.chain.slug),
    },
  };
}

/**
 * `sauce simulate` of a cook too large for one transaction: in a local copy of every account it
 * names (`svm-fork.ts`), the program staged into a code buffer as `sauce run` stages it, the Pot
 * created first where the cluster has none, then the cook from that buffer, its accounts listed in
 * full (the copy takes a transaction of any size). What the cook moved is the copy's accounts
 * before it and after. Nothing is signed or sent.
 */
async function stagedRehearsal(
  prepared: Prepared,
  input: SvmCookInput,
  fitsOne: boolean,
  created: boolean,
  loadPrograms: () => Promise<RehearsalPrograms>,
): Promise<CommandOutput> {
  const owner = input.owner;
  const direct = prepared.via === "engine";
  // Staged, a cook straight to the engine runs from the Kitchen's code buffer: the cluster's
  // Kitchen, not the copy's, is the one that stages it.
  if (direct && !fitsOne) {
    await requireReleased(prepared.rpc, input.rpcUrl, input.chain, ["engine", "Kitchen"]);
  }
  const signer = unsignedSigner(owner);
  const { bytecode } = prepared;
  const nonce = 0n;
  const { address: codeBuffer } = await deriveCodeBufferPda(kitchen(), owner, nonce);
  const { address: code } = await deriveCodePda(kitchen(), codeBuffer);
  const buffer = { kitchen: kitchen(), owner, codeBuffer, code };
  const sha256 = new Uint8Array(createHash("sha256").update(bytecode).digest());
  const CHUNK = 900;
  const staging: Instruction[][] = [
    [
      buildCreateCodeBufferInstruction({ ...buffer, nonce, capacity: bytecode.length }),
      ...Array.from({ length: Math.ceil(bytecode.length / GROWTH_STEP) - 1 }, () =>
        buildGrowCodeBufferInstruction(buffer),
      ),
    ],
    ...Array.from({ length: Math.ceil(bytecode.length / CHUNK) }, (_, i) => [
      buildWriteCodeBufferInstruction({
        ...buffer,
        offset: i * CHUNK,
        chunk: bytecode.subarray(i * CHUNK, (i + 1) * CHUNK),
      }),
    ]),
    [
      buildFinalizeCodeBufferInstruction({
        ...buffer,
        len: bytecode.length,
        expectedSha256: sha256,
      }),
    ],
  ];
  const tail = resolveAccounts(prepared.manifest, prepared.accounts, owner);
  const { address: feeConfig } = await deriveExecutionFeeConfigPda(kitchen());
  const cook = direct
    ? buildCookAndPayFromAccountPinnedInstruction({
        engineProgram: prepared.engine,
        code,
        expectedSha256: sha256,
        feeConfig,
        feePayer: owner,
        maxExecutionFee: prepared.fee,
        tail,
      })
    : buildCookFromAccountInstruction({
        kitchen: kitchen(),
        owner,
        codeBuffer,
        code,
        engineProgram: prepared.engine,
        potSalt: saltBytes(input.salt),
        pot: prepared.pot,
        feeConfig,
        maxExecutionFee: prepared.fee,
        tail,
      });
  const programs = await loadPrograms();
  const fork = await openFork(
    prepared.rpc,
    (what, request) => ask(input.rpcUrl, what, request),
    [
      owner,
      prepared.pot,
      ...(input.assume ?? []).map((assumed) => assumed.mint),
      ...(cook.accounts ?? []).map((meta) => meta.address),
    ],
    programs,
    input.snapshot,
    { install: input.simulatorInstall !== false },
  );
  // The owner signs and pays every transaction of the rehearsal: an account a program owns, or one
  // holding data, cannot pay a fee, so it is refused here, by name, before anything runs.
  const payer = fork.account(owner);
  if (payer !== null && (payer.owner !== SYSTEM_PROGRAM || payer.data.length > 0)) {
    throw new CliError(
      `--owner ${owner} is an account of ${payer.owner}${payer.data.length > 0 ? `, holding ${payer.data.length} bytes` : ""}, ` +
        "not a wallet: the owner signs and pays the cook, so give a wallet's address, or any " +
        "address with no account at all, which the copy funds",
    );
  }
  const notes: string[] = [];
  // What the first run pays before the cook that the copy does for nothing, for the result to add.
  const setup: SvmSetupCost[] = [];
  let made = 0;
  // A Pot's or owner's token account the cluster does not have yet is made, empty, in the copy:
  // `sauce run` does not make it, so the note says to.
  for (const [name, token] of prepared.given.named) {
    if (token.account === undefined || fork.account(token.address) !== null) continue;
    // The run creates it with the Associated Token Account program, which sizes a Token-2022
    // account for the extensions its mint requires.
    made++;
    setup.push({
      what: `creating ${token.label}, ${token.address}: its rent`,
      lamports: fork.svm.minimumBalanceForRentExemption(
        BigInt(
          associatedTokenAccountLength(
            fork.account(token.account.mint)?.data ?? new Uint8Array(),
            token.account.program === TOKEN_2022_PROGRAM_ID,
          ),
        ),
      ),
    });
    fork.tokenAccount(
      token.address,
      token.account.mint,
      token.account.holder,
      token.account.program,
      0n,
    );
    notes.push(
      `${slotLabel(name, prepared.derived)}: ${token.label}, ${token.address}, does not exist on ` +
        `${input.chain.slug}; the copy made it empty, and \`sauce run\` creates it before the cook (asking ` +
        "first, or with --yes)",
    );
  }
  const holder = direct ? owner : prepared.pot;
  for (const assumed of input.assume ?? []) {
    const mintAccount = fork.account(assumed.mint);
    if (mintAccount === null) {
      throw new CliError(
        `--assume-balance ${assumed.raw}: ${assumed.mint} is not a mint on ${input.chain.slug}`,
      );
    }
    const program = assumed.program ?? mintAccount.owner;
    const decimals = assumed.decimals ?? mintAccount.data[44] ?? 0;
    const amount =
      "base" in assumed.amount
        ? assumed.amount.base
        : exactUnits(
            assumed.amount.units,
            decimals,
            assumed.label,
            `--assume-balance ${assumed.raw}`,
          );
    const account = await svmTokenAccount({ mint: assumed.mint, tokenProgram: program }, holder);
    fork.tokenAccount(account, assumed.mint, holder, program, amount);
    notes.push(
      `assumed: ${direct ? "the owner" : "the Pot"}'s ${assumed.label} account, ${account}, holds ` +
        `${formatUnits(amount, decimals)} ${assumed.label} in the copy (--assume-balance)`,
    );
  }
  const held = fork.svm.getBalance(owner) ?? 0n;
  // The copy pays the staging rent and the fees from the owner's lamports as the cluster would;
  // short of them, it is given them, which the result says.
  const topUp = 10_000_000_000n;
  fork.svm.airdrop(owner, lamports(topUp));
  const transactionOf = (instructions: readonly Instruction[]): Promise<Transaction> =>
    buildExecuteTransaction({
      payer: signer,
      instructions,
      latestBlockhash: {
        blockhash: fork.svm.latestBlockhash() as Blockhash,
        lastValidBlockHeight: 1_000_000n,
      },
    });
  const send = async (instructions: readonly Instruction[], what: string): Promise<void> => {
    const result = fork.send(await transactionOf(instructions));
    if (!result.ok) {
      throw new CliError(
        `${what} fails in the local copy: ${failureReason(result.err, result.logs)}\n` +
          result.logs.join("\n"),
      );
    }
  };
  const funded = fork.svm.getBalance(owner) ?? 0n;
  let potRent = 0n;
  if (!created) {
    await send([createPotInstruction(input, prepared.pot)], "creating the Pot");
    potRent = fork.account(prepared.pot)?.lamports ?? 0n;
    setup.push({ what: "creating the Pot: its rent", lamports: potRent });
  }
  const potPaid = funded - (fork.svm.getBalance(owner) ?? 0n);
  for (const [index, batch] of staging.entries())
    await send(batch, index === 0 ? "creating the code buffer" : "staging the program");
  // A cook that fits one transaction is not staged by the run: the copy stages it all the same.
  const stagingPaid = funded - potPaid - (fork.svm.getBalance(owner) ?? 0n);
  const bufferRent =
    (fork.account(codeBuffer)?.lamports ?? 0n) + (fork.account(code)?.lamports ?? 0n);
  /** What one transaction from the owner costs in fees, as the copy charged the staging. */
  const feeEach = (stagingPaid - bufferRent) / BigInt(staging.length);
  const tracked = [
    ...new Set(
      (cook.accounts ?? [])
        .filter(
          (meta) => meta.role === AccountRole.WRITABLE || meta.role === AccountRole.WRITABLE_SIGNER,
        )
        .map((meta) => meta.address),
    ),
  ];
  const before = tracked.map(fork.account);
  fork.svm.expireBlockhash();
  // Its accounts through a lookup table, as `sauce run` sends it.
  const instructions = [
    buildHeapFramePrepend(),
    ...buildComputeBudgetPrepend({ unitLimit: 1_400_000 }),
    cook,
  ];
  const unpacked = await transactionOf(instructions);
  const lookupTables = fork.table(lookupTableAddresses(unpacked));
  if (!fitsOne) {
    setup.push({
      what: "staging the program: the code buffer's rent",
      lamports: bufferRent,
      back: "when sauce run closes the buffer after the cook",
    });
    // The run takes the cook's accounts through a table of its own where they do not fit without
    // one, and none was given.
    const table = lookupTableAddresses(unpacked);
    const tableTransactions =
      getTransactionSize(unpacked) > TRANSACTION_SIZE_LIMIT &&
      Object.keys(prepared.lookupTables).length === 0
        ? 1 + Math.ceil(table.length / 30)
        : 0;
    if (tableTransactions > 0) {
      setup.push({
        what: `the lookup table for the cook's ${table.length} accounts: its rent`,
        lamports: fork.svm.minimumBalanceForRentExemption(BigInt(56 + 32 * table.length)),
        back: "when sauce reclaim closes the table",
      });
    }
    // A staged cook's Pot is created in a transaction of its own; one that fits may ride along.
    const transactions =
      (created ? 0 : 1) + (made > 0 ? 1 : 0) + staging.length + tableTransactions;
    setup.push({
      what: `the fees of the ${transactions} transactions before the cook`,
      lamports:
        potPaid -
        potRent +
        feeEach * BigInt((made > 0 ? 1 : 0) + staging.length + tableTransactions),
    });
  } else if (made > 0) {
    setup.push({
      what: "the fee of the transaction that creates the token accounts",
      lamports: feeEach,
    });
  }
  const cookTransaction = await buildExecuteTransaction({
    payer: signer,
    instructions,
    latestBlockhash: {
      blockhash: fork.svm.latestBlockhash() as Blockhash,
      lastValidBlockHeight: 1_000_000n,
    },
    lookupTables,
  });
  const simulated = fork.simulate(cookTransaction, tracked);
  const failed = !simulated.ok;
  const { logs, units, returnData, after } = simulated;
  const labels = await accountLabels(input, prepared.pot, prepared.given);
  const cooked = failed
    ? undefined
    : await movedBy(prepared.rpc, input.chain, tracked, before, after, labels, owner);
  const moved =
    cooked === undefined
      ? undefined
      : { ...cooked, setup: setup.filter((cost) => cost.lamports > 0n) };
  // What the cook leaves in the Pot's token accounts, which is not in the owner's wallet.
  const left = moved === undefined || direct ? undefined : svmLeftInPot(moved, prepared.pot);
  // What main returned stands even when the transaction then fails on its own (a rent check, say):
  // only a failed instruction undoes the program's return.
  const instructionFailed =
    (simulated.err as { InstructionError?: unknown } | null)?.InstructionError !== undefined ||
    /InstructionError/.test(String(simulated.err));
  const returns =
    !failed || (!instructionFailed && returnData.length > 0) ? bytesToHex(returnData) : undefined;
  const returnType = entryReturnType(prepared.program.entrySignature);
  const reason = failed
    ? namingAccount(
        failureReason(simulated.err, logs, returnData.length > 0 ? returnData : undefined),
        messageAccounts(cookTransaction, lookupTables),
        labels,
      )
    : undefined;
  const staged = `${bytecode.length}-byte`;
  const json = {
    ok: !failed,
    ...(left === undefined ? {} : { leftInPot: svmLeftInPotJson(left) }),
    chain: input.chain.slug,
    via: prepared.via,
    owner,
    ...(direct ? {} : { pot: prepared.pot }),
    fee: prepared.fee.toString(),
    maxExecutionFee: prepared.fee.toString(),
    path: "local copy (LiteSVM)",
    slot: fork.slot.toString(),
    staged: { bytes: bytecode.length, transactions: staging.length },
    ...(returns === undefined ? {} : { returns }),
    ...(returns === undefined || returnType === undefined
      ? {}
      : { returnType, returned: decodeReturned(returnType, returns, input.chain) ?? null }),
    ...(direct
      ? {}
      : { createPot: created ? null : { kitchen: kitchen(), owner, salt: input.salt } }),
    computeUnits: units.toString(),
    ...(reason === undefined ? {} : { reason }),
    ...(failed ? {} : moved === undefined ? { moved: null } : svmMovedJson(moved)),
    logs,
  };
  const how = [
    `Simulated in a local copy (LiteSVM) of the ${fork.loaded} accounts the cook names, read from ` +
      `${input.chain.slug} at slot ${fork.slot}, with the released engine and Kitchen: ` +
      (fitsOne
        ? "a cluster's simulation takes no balance to assume."
        : "the cook does not fit one transaction, and no cluster can stage a program without sending.") +
      " Nothing was signed or sent:",
    ...(created
      ? []
      : [
          `  Kitchen create_pot: Pot ${prepared.pot} is not created on ${input.chain.slug} yet, so the copy creates it first`,
        ]),
    `  the ${staged} program staged into a code buffer in ${staging.length} transactions, as \`sauce run\` stages it`,
    direct
      ? `  ${DIRECT_COOK} from that buffer, from ${owner}, which signs and pays the execution fee of ${prepared.fee} lamports`
      : `  the cook from that buffer, from the owner ${owner}, which pays the Kitchen's execution fee of ${prepared.fee} lamports`,
  ];
  if (held < 100_000_000n)
    notes.push(
      `${owner} holds ${held} lamports on ${input.chain.slug}; the copy gave it more to pay the staging rent ` +
        "and the fees, which `sauce run` takes from it on the cluster (the buffer's rent comes " +
        "back when the run closes it)",
    );
  if (!failed) {
    return {
      text: [
        `The cook succeeds from ${owner}: ${units} compute units` +
          (returns === undefined || returns === "0x" ? "" : `, returns ${returns}`),
        ...(returns === undefined || returnType === undefined
          ? []
          : [returnedLine(returnType, returns, input.chain)]),
        ...(left === undefined ? [] : svmLeftInPotLines(left, "the owner's wallet")),
        ...how,
        ...(moved === undefined ? [] : svmMovedLines(moved)),
      ].join("\n"),
      json,
      ...(notes.length === 0 ? {} : { notes }),
    };
  }

  return {
    text: [
      `The cook reverts: ${reason}`,
      ...(returns === undefined || returnType === undefined
        ? []
        : [`${returnedLine(returnType, returns, input.chain)}, before the transaction failed`]),
      ...how,
      "Program logs:",
      ...logs.map((l) => `  ${l}`),
    ].join("\n"),
    json,
    ...(notes.length === 0 ? {} : { notes }),
    exitCode: 1,
  };
}

/** The plan for the cook `prepared` builds (`svm-plan.ts`): its accounts, its Pot, and the token
 *  accounts it names, which the plan creates where the cluster does not have them. */
async function planOf(prepared: Prepared, input: SvmCookInput): Promise<SvmPlan> {
  const potMissing =
    prepared.via === "kitchen" &&
    !(await exists(prepared.rpc, input.rpcUrl, prepared.pot, "the Pot"));
  const tokenAccounts: PlanTokenAccount[] = [];
  for (const token of prepared.given.named.values()) {
    if (token.account === undefined || tokenAccounts.some((one) => one.address === token.address))
      continue;
    tokenAccounts.push({ address: token.address, ...token.account, label: token.label });
  }
  const returnType = entryReturnType(prepared.program.entrySignature);

  return newSvmPlan({
    chain: input.chain,
    owner: input.owner,
    salt: input.salt,
    via: prepared.via,
    engine: prepared.engine,
    ...(input.maxExecutionFee === undefined ? {} : { maxExecutionFee: input.maxExecutionFee }),
    payload: prepared.bytecode,
    tail: resolveAccounts(prepared.manifest, prepared.accounts, input.owner).map((meta) => ({
      address: meta.address,
      role: meta.role,
    })),
    lookupTables: prepared.lookupTables,
    potMissing,
    tokenAccounts,
    ...(returnType === undefined ? {} : { returnType }),
    labels: await accountLabels(input, prepared.pot, prepared.given),
  });
}

/** A plan the repair simulated and the plan it settled on. */
interface OutOfUnitsRepair {
  /** The first plan that passed, a tightened one or the reserved plan, with its output and allocation. */
  readonly passed?: {
    readonly prepared: Prepared;
    readonly output: CommandOutput;
    readonly allocation: ComputeAllocation;
  };
  /** The last plan simulated and its output: what a cook that passes none is shown as. */
  readonly last: { readonly prepared: Prepared; readonly output: CommandOutput };
  /** Every plan simulated ran out of compute units. */
  readonly exhausted: boolean;
  /** The budget of the last tightened plan, in units: what a refusal quotes. */
  readonly budget: number;
}

/**
 * The repair of a cook whose first plan runs out of compute units while a Meteora DLMM swap's units
 * are unreserved in it (`dlmmUnreserved`): the first plan tightened to each share of the venues'
 * budget while it runs out, then the reserved plan, which a tightened plan that fails for any other
 * reason goes to as well. `sauce run`, `sauce simulate` and `sauce tx` all make this repair, through
 * `repairSimulated`, which binds the simulations to the one account snapshot every plan reads.
 */
async function repairOutOfUnits(
  first: Prepared,
  simulate: (plan: Prepared) => Promise<CommandOutput>,
): Promise<OutOfUnitsRepair> {
  let tightened = first;
  let exhausted = true;
  for (const scale of TIGHTENED) {
    tightened = await tightened.restop(undefined, scale);
    const output = await simulate(tightened);
    if (output.json.ok !== false) {
      return {
        passed: { prepared: tightened, output, allocation: RANKED },
        last: { prepared: tightened, output },
        exhausted: false,
        budget: tightened.stops?.budget ?? 0,
      };
    }
    if (!ranOut(output)) {
      exhausted = false;
      break;
    }
  }
  const budget = tightened.stops?.budget ?? 0;
  const reserved = await first.reserved();
  const output = await simulate(reserved);
  if (output.json.ok !== false) {
    return {
      passed: { prepared: reserved, output, allocation: RESERVED },
      last: { prepared: reserved, output },
      exhausted: false,
      budget,
    };
  }
  return { last: { prepared: reserved, output }, exhausted: exhausted && ranOut(output), budget };
}

/**
 * Runs a repair (`repairOutOfUnits`) with its simulations on one account snapshot, in a local copy
 * that nothing installs. Where the simulator is not available, the repair runs again with the
 * cluster's simulations, without a snapshot, as the first plan was simulated: a cook that fits one
 * transaction is simulated by the cluster (`simulatePrepared`). A cook too large for one transaction
 * already had its first plan in a local copy, so only a cook that fits reaches this retry. Any other
 * error is the caller's.
 */
export async function repairSimulated<P, R>(
  simulate: (
    plan: P,
    options: Pick<SvmCookInput, "snapshot" | "simulatorInstall">,
  ) => Promise<CommandOutput>,
  snapshot: ForkSnapshot | undefined,
  repair: (run: (plan: P) => Promise<CommandOutput>) => Promise<R>,
): Promise<R> {
  const shared = snapshot ?? forkSnapshot();
  try {
    return await repair((plan) => simulate(plan, { snapshot: shared, simulatorInstall: false }));
  } catch (error) {
    if (!(error instanceof SimulatorUnavailableError)) throw error;
    return repair((plan) => simulate(plan, { snapshot: undefined, simulatorInstall: false }));
  }
}

/** What a cook that passes no repaired plan is refused with: every plan ran out, or the reserved plan did. */
function repairRefusal(repaired: OutOfUnitsRepair): string {
  const [sixty, thirty] = TIGHTENED.map((scale) => `${Math.round(scale * 100)}%`);
  return repaired.exhausted
    ? `The cook runs out of compute units with every plan: the stops worked out at ${sixty} and then ` +
        `${thirty} of the venues' budget (the last, ${repaired.budget.toLocaleString("en-US")} units), ` +
        "and the reserved plan. Offer fewer pools, or a tighter priceLimit, and simulate again"
    : "The cook runs out of compute units with the reserved plan, and another plan reverted in " +
        "simulation: offer fewer pools, or a tighter priceLimit, and simulate again";
}

/** A plan with the allocation its check settled on. */
interface Settled {
  readonly prepared: Prepared;
  readonly allocation: ComputeAllocation;
}

/**
 * What an unchecked plan says when its first plan leaves a Meteora DLMM swap's units unreserved: a
 * cook that is not simulated can run out of compute units, so it is simulated before it is sent.
 */
const UNRESERVED_DLMM_NOTE =
  "A Meteora DLMM swap's units are not reserved in this plan, so the cook can run out of compute " +
  "units if that swap costs more than usual: simulate the cook before sending it";

/**
 * Test differing estimates only where the planned cook can already be simulated as it will run. An
 * unchecked result that no simulation settled says so where the plan leaves a DLMM swap's units
 * unreserved: one place, so no return path can leave the note out. A cook a simulation did settle
 * is not asked to be simulated again.
 */
async function checkTxAllocation(
  prepared: Prepared,
  input: SvmCookInput,
  signer: TransactionSigner,
): Promise<Settled> {
  const checked = await checkedAllocation(prepared, input, signer);
  const { allocation } = checked;
  if (
    allocation.kind !== "unchecked" ||
    allocation.settled === true ||
    (checked.prepared.stops?.dlmmUnreserved ?? 0) === 0
  ) {
    return checked;
  }
  return {
    ...checked,
    allocation: { kind: "unchecked", reason: `${allocation.reason}. ${UNRESERVED_DLMM_NOTE}` },
  };
}

async function checkedAllocation(
  prepared: Prepared,
  input: SvmCookInput,
  signer: TransactionSigner,
): Promise<Settled> {
  const unchecked = (reason: string) => ({
    prepared,
    allocation: { kind: "unchecked", reason } as const,
  });
  if (prepared.stops === undefined || prepared.stops.unbounded !== undefined)
    return { prepared, allocation: RANKED };
  const reserved = await prepared.reserved();
  if (sameStops(prepared.stops, reserved.stops)) {
    // The same stops leave no second plan to check this one against, so nothing simulates it. Where
    // a DLMM swap's units are unreserved, it is ranked only where the reserved plan's estimate fits
    // the cap, as with no DLMM swap, and is unchecked where not.
    return (prepared.stops?.dlmmUnreserved ?? 0) === 0 || reservedFits(reserved.stops!)
      ? { prepared, allocation: RANKED }
      : unchecked(
          "the reserved plan has the same stops and its estimate is over the cap, so the cook was not simulated",
        );
  }
  const { hasPot, simulate } = cookSimulator(input);
  if (!(await hasPot(prepared))) {
    return unchecked("the Pot is not created yet, so the cook cannot be simulated as it will run");
  }
  const setup = await svmTokenAccountsToCreate(
    prepared.rpc,
    input.rpcUrl,
    prepared.given.named,
    signer,
  );
  if (setup.accounts.length !== 0)
    return unchecked("token accounts the cook needs are created first");
  let output: CommandOutput;
  try {
    output = await simulate(prepared, { simulatorInstall: false });
  } catch (error) {
    return { prepared, allocation: simulatorUnavailable(error) };
  }
  if (output.json.ok !== false) return { prepared, allocation: RANKED };
  if (ranOut(output)) {
    // A first plan that runs out with a DLMM swap's units left unreserved is repaired as `sauce run`
    // repairs it. Any other out-of-units plan is emitted as it was built, as before.
    if (prepared.stops.dlmmUnreserved === 0) return { prepared, allocation: RANKED };
    try {
      const repair = await repairSimulated(simulate, input.snapshot, (run) =>
        repairOutOfUnits(prepared, run),
      );
      if (repair.passed !== undefined) {
        return { prepared: repair.passed.prepared, allocation: repair.passed.allocation };
      }
      // Simulated, and no plan passed: the cook is emitted as it was built, with the reason.
      return {
        prepared,
        allocation: noPlanPassed(repair.exhausted ? EVERY_PLAN_OUT : EITHER_PLAN),
      };
    } catch (error) {
      return { prepared, allocation: simulatorUnavailable(error) };
    }
  }
  const checked = await compareAllocations(prepared, reserved, output, simulate, input.snapshot);
  return checked.bothReverted ? { prepared, allocation: noPlanPassed(EITHER_PLAN) } : checked;
}

/**
 * `sauce tx` on Solana: the cook as an unsigned, serialized transaction for a wallet — or, where it
 * needs more than one transaction (a program staged in a code buffer, a lookup table, a Pot or a
 * token account to create first), the plan's first step, and the cursor `sauce send` takes to send
 * it and build the next one fresh.
 */
export async function svmTxCommand(input: SvmCookInput, files: CliFiles): Promise<CommandOutput> {
  requireSupported("building the cook transaction", [input.chain]);
  const signer = unsignedSigner(input.owner);
  const { prepared, allocation } = await checkTxAllocation(
    await prepare(input, files, signer),
    input,
    signer,
  );
  const direct = prepared.via === "engine";
  const plan = await planOf(prepared, input);
  await requireReleased(prepared.rpc, input.rpcUrl, input.chain, planPrograms(plan), [
    planEngine(plan),
  ]);
  const ctx: StepContext = {
    rpc: prepared.rpc,
    url: input.rpcUrl,
    chain: input.chain,
    signer,
    fee: prepared.fee,
  };
  const step = await nextStep(plan, ctx);
  const built = await signableStep(step, ctx);
  const cursor = encodeCursor(built.plan);
  // One transaction, the cook alone: the shape a wallet takes, as it always was.
  const single = step.name === "cook" && built.transactions.length === 1;
  const createsPot = step.transactions.some((tx) => tx.createsPot === true);
  const json = {
    chain: input.chain.slug,
    via: prepared.via,
    feePayer: input.owner,
    ...(direct ? {} : { pot: prepared.pot }),
    fee: prepared.fee.toString(),
    maxExecutionFee: prepared.fee.toString(),
    ...(single
      ? { ...(direct ? {} : { createsPot }), transaction: built.transactions[0]!.transaction }
      : { step: step.name, transactions: built.transactions }),
    plan: step.overview,
    ...(built.lastValidBlockHeight === undefined
      ? {}
      : { expiresAtBlockHeight: built.lastValidBlockHeight.toString() }),
    ...(step.fails === undefined ? {} : { fails: step.fails.reason, logs: step.fails.logs }),
    ...(step.wait === undefined ? {} : { wait: step.wait }),
    ...(prepared.stops === undefined ? {} : svmStopsJson(prepared.stops, allocation)),
    cursor,
  };
  // What the step shows of the Pot, which its transactions are built on: the plan's first read of it
  // may be older. What creates it is what the step carries.
  const inCook = step.transactions.some((tx) => tx.createsPot === true);
  const inSetup = step.transactions.some((tx) => tx.kind === "pot");
  const potNote = direct
    ? `${DIRECT_COOK}: no Kitchen and no Pot. ${input.owner} is the authority ` +
      "the program acts with, so the accounts it spends from are the signer's own."
    : `Pot ${prepared.pot} belongs to ${input.owner} (salt ${input.salt}). ` +
      (inCook
        ? "It isn't created yet: this transaction creates it (the Kitchen's create_pot, the " +
          "owner paying its rent) ahead of the cook."
        : inSetup
          ? "It isn't created yet: the setup creates it first (the Kitchen's create_pot, the " +
            "owner paying its rent)."
          : plan.pot === "inline" && step.potMissing === true
            ? "It isn't created yet: the cook's own transaction creates it (the Kitchen's " +
              "create_pot, the owner paying its rent) ahead of the cook."
            : step.potMissing === true
              ? "The Pot the plan saw is gone: nothing in this step creates it, and the cook runs " +
                "on the address as it is."
              : step.lamportsOnly === true
                ? "Fund its accounts with what the program spends."
                : "It is created. Fund its accounts with what the program spends.");
  const check = allocationLine(allocation);

  return {
    text: JSON.stringify(json, null, 2),
    json,
    notes: [
      potNote,
      // The step's own: what the Pot's state means for the cook first, as every step of the plan says it.
      ...step.notes,
      ...(prepared.stops === undefined
        ? []
        : prepared.stops.unbounded !== undefined
          ? svmStopLines(prepared.stops)
          : [
              ...(check === undefined ? [] : [check]),
              ...svmStopLines(prepared.stops),
              "The cook here is built with each pool's stop from the cost table: an estimate. " +
                "`sauce simulate` works the stops out again against the " +
                "units its simulation measures, so the cook it reports can differ from this one " +
                "(`sauce run` sends the cook it simulated). A stop is fixed now, from the pools' " +
                "prices now; a held pool whose price moves further than its headroom before the " +
                "cook lands is skipped, but a pool that walks its whole way is not checked. The " +
                "cursor sends this cook as built: resumed later, its stops are still these.",
            ]),
      single
        ? `The transaction is base64, signed by no one; ${input.owner} signs it and pays the ` +
          `execution fee of ${prepared.fee} lamports (its max_execution_fee). Its blockhash ` +
          "expires in about a minute. `sauce send <signed> --cursor <cursor>` sends it and reads " +
          "back what main returned."
        : step.fails !== undefined
          ? `Simulated now, the cook would fail: ${step.fails.reason}, so no cook was built and ` +
            "none is handed out. Fix what it needs (fund the Pot, create an account it names), " +
            "then `sauce send --cursor <cursor>` simulates it again and builds it; `--close` gives " +
            "up on it."
          : step.wait !== undefined
            ? `Nothing to sign yet: ${step.wait}. \`sauce send --cursor <cursor>\` builds the ` +
              `${step.name} step then.`
            : `This is the plan's ${step.name} step: ${built.transactions.length} transactions, base64 ` +
              `and signed by no one, on one blockhash that expires in about a minute. ${input.owner} ` +
              "signs each and pays for it; `sauce send <signed>… --cursor <cursor>` sends them in " +
              "order and builds the next step fresh (" +
              step.overview
                .filter((stage) => stage.state === "later")
                .map((stage) => stage.what)
                .join(", then ") +
              "). Whatever expires before it lands is built again, from what the cluster shows.",
    ],
    // No cook to sign: what the command is for, it could not give.
    ...(step.fails === undefined ? {} : { exitCode: 1 }),
  };
}

export interface SvmRunInput extends SvmCookInput {
  readonly signer: KeyPairSigner;
  readonly approver: Approver;
}

const sentLine = (what: string, sent: SvmSent): string =>
  `${what} ${sent.signature}: ${sent.ok ? "success" : "failed"}` +
  (sent.computeUnits === undefined ? "" : `, ${sent.computeUnits} compute units`) +
  (sent.reason === undefined ? "" : `, ${sent.reason}`);

/** A sent transaction's line, then where a person opens it: Solscan, and its trace. */
const sentLines = (chain: CanonicalChain, what: string, sent: SvmSent): string[] => [
  sentLine(what, sent),
  ...linkLines(txLinks(chain, sent.signature)),
];

const sentJson = (chain: CanonicalChain, sent: SvmSent): Record<string, unknown> => ({
  signature: sent.signature,
  ...txLinks(chain, sent.signature),
  status: sent.ok ? "success" : "failed",
  ...(sent.computeUnits === undefined ? {} : { computeUnits: sent.computeUnits.toString() }),
  ...(sent.reason === undefined ? {} : { reason: sent.reason, logs: sent.logs }),
  ...(sent.pots === undefined ? {} : { pots: sent.pots }),
});

/**
 * Builds a plan's transaction for `ctx.signer` on a fresh blockhash, rehearses it unsigned and
 * sends it, failing with the logs if the rehearsal fails, signed only once the wallet's policy lets
 * it go: how this process sends every step. `sending` is told the blockhash's lifetime just before
 * it goes out, once the rehearsal and the policy passed and it is signed: from then on, it can land.
 * A transaction the policy refuses never could, and `sending` never hears of it.
 */
export async function sendPlanTx(
  ctx: StepContext,
  tx: PlanTx,
  sending?: (lifetime: CookHandedOut) => void,
): Promise<SvmSent> {
  const called = programsCalled(instructionAddresses(tx.instructions));
  await requireReleased(ctx.rpc, ctx.url, ctx.chain, called.needs, called.engines);
  const { value: latestBlockhash, context } = await ask(ctx.url, "the latest blockhash", () =>
    ctx.rpc.getLatestBlockhash().send(),
  );
  const prepared = buildPlanTx(tx, ctx, latestBlockhash);
  await rehearsed(ctx.rpc, ctx.url, prepared.transaction, tx.what, true);

  return sendAndConfirm(
    ctx.rpc,
    ctx.url,
    ctx.chain,
    prepared.transaction,
    prepared.sign,
    sending === undefined
      ? undefined
      : () =>
          sending({
            blockhash: latestBlockhash.blockhash,
            lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
            slot: BigInt(context.slot),
          }),
  );
}

/**
 * Gives up on `plan`'s cook and closes its code buffer, returning its rent. Never throws: a failure
 * is the reason it stays open, which the caller reports with the buffer's address.
 */
async function closePlanBuffer(
  plan: SvmPlan,
  ctx: StepContext,
): Promise<{ sent?: SvmSent; open?: string }> {
  const buffer = await planBuffer(plan);
  try {
    const step = await nextStep(plan, ctx, { close: true });
    const tx = step.transactions[0];
    if (tx === undefined) return {};
    const sent = await sendPlanTx(ctx, tx);
    if (sent.ok) return { sent };

    return {
      sent,
      open: `the code buffer ${buffer?.codeBuffer} is still open (closing it failed in ${sent.signature}: ${sent.reason}); its rent stays there until it is closed: sauce reclaim --chain ${ctx.chain.slug} closes it`,
    };
  } catch (error) {
    return {
      open: `the code buffer ${buffer?.codeBuffer} is still open (closing it failed: ${(error as Error).message.split("\n")[0]}); its rent stays there until it is closed: sauce reclaim --chain ${ctx.chain.slug} closes it`,
    };
  }
}

/** How long a run waits for a lookup table its setup just extended to come into use: the slot
 *  after, usually well inside the first try. */
const TABLE_WARMUP = { tries: 30, delayMs: 500 };

/** What a run asks before it creates a Pot that does not fit in the cook's own transaction. */
const potApproval = (input: SvmRunInput, pot: Address) => ({
  action: `create Pot ${pot}`,
  reason: `Your Pot ${pot} on ${input.chain.slug} isn't deployed yet, and its creation does not fit in the cook's transaction`,
  offer: "Deploy it now",
  estimate: "its rent paid by you",
  byHand: `create it yourself with ${createHint(input)}`,
});

/**
 * Asks for the token accounts the cook names that the cluster does not have yet, as the Pot's creation
 * is asked for: their rent comes from the owner. A program paying into an account that does not
 * exist fails.
 */
async function approveTokenAccounts(
  input: SvmRunInput,
  missing: readonly PlanTokenAccount[],
): Promise<string[]> {
  const made = missing.map((token) => `${token.label}, ${token.address}`);
  const actions = made.map((one) => `create ${one}`);
  if (!input.approver.auto && !input.approver.canAsk) throw unapproved(actions, input.approver.why);
  const agreed = await input.approver.approve(
    actions.join("; "),
    `${made.join("; ")}: not on ${input.chain.slug} yet, and the cook names ${missing.length === 1 ? "it" : "them"}. ` +
      "Create now, the owner paying the rent? [y/N] ",
  );
  if (agreed !== true) {
    throw new CliError(
      `${made.join("; ")} ${missing.length === 1 ? "does" : "do"} not exist on ${input.chain.slug}, so nothing ` +
        "was sent: create each (its associated token account, idempotently), or pass " +
        "--yes (-y) to create them before the cook",
    );
  }

  return made;
}

/**
 * The token accounts a cook names that the cluster does not have yet — the Pot's and the owner's
 * (`pot:USDC`), and a holder's the token methods derived (`@to:USDC`, a recipient's) — each with
 * the idempotent associated-token-account instruction that creates it, `payer` paying the rent. The
 * one list both `sauce run`'s step before the cook and a step plan an external signer sends create:
 * a program paying into an account that does not exist fails, and a simulation's local copy makes
 * each empty.
 */
export async function svmTokenAccountsToCreate(
  rpc: Rpc,
  url: string,
  named: ReadonlyMap<string, TokenAccountNamed>,
  payer: TransactionSigner,
): Promise<{
  readonly accounts: readonly { readonly label: string; readonly address: Address }[];
  readonly instructions: readonly Instruction[];
}> {
  const wanted: TokenAccountNamed[] = [];
  for (const token of named.values()) {
    if (token.account !== undefined && !wanted.some((one) => one.address === token.address)) {
      wanted.push(token);
    }
  }
  // Read together, a hundred to a request: one round however many the cook names.
  const held: boolean[] = [];
  for (let at = 0; at < wanted.length; at += 100) {
    const { value } = await ask(url, "the token accounts", () =>
      rpc
        .getMultipleAccounts(
          wanted.slice(at, at + 100).map((token) => token.address),
          { encoding: "base64" },
        )
        .send(),
    );
    held.push(...value.map((account) => account !== null && account !== undefined));
  }
  const missing = wanted.filter((_, index) => !held[index]);
  const instructions = await Promise.all(
    missing.map(
      async (token) =>
        (
          await buildAtaPrepend({
            payer,
            owner: token.account!.holder,
            mint: token.account!.mint,
            tokenProgram: token.account!.program,
          })
        ).instruction,
    ),
  );

  return {
    accounts: missing.map((token) => ({ label: token.label, address: token.address })),
    instructions,
  };
}

/**
 * `sauce run` on Solana: compile, then the plan's steps (`svm-plan.ts`), each transaction built on
 * a fresh blockhash and signed with the keypair: what the cook needs created first (asked for), the
 * program staged where it does not fit one transaction, a lookup table for its accounts, the cook,
 * and the code buffer's close.
 */
export async function svmRunCommand(input: SvmRunInput, files: CliFiles): Promise<CommandOutput> {
  requireSupported("sending the cook", [input.chain]);
  // Prepared, and its swaps' stops checked, with no key at all: a rehearsal is unsigned, and the
  // owner's key signs each transaction only once its policy let it go, just before it is sent.
  let prepared = await prepare(input, files, unsignedSigner(input.owner));
  // What the Pot's state means for the cook, as the run last read it: it starts as the first read's
  // (`Prepared.notes`) and is each step's own as the plan advances, since the plan reads the Pot
  // again and builds from that read, which may differ from the first.
  let notes: readonly string[] = prepared.notes;
  // From here to the cook's send is one stretch, and a run that stops in it, whatever stops it (a
  // plan's step that cannot be built, an approval nobody can give, a failed read or send), says what
  // the Pot's state means for the cook beside its message: no stop can miss them. One whose cook was
  // sent says them in its result, whatever happened to it.
  try {
    // The swaps' stops, checked in a simulation before anything is sent, and tightened where the cook
    // would run out of compute units; one it still runs out with is refused here.
    const stopNotes: string[] = [];
    let allocation: ComputeAllocation = RANKED;
    if (prepared.stops !== undefined && prepared.stops.unbounded === undefined) {
      try {
        const checked = await withStops(prepared, input);
        allocation = checked.allocation;
        if (
          checked.output.json.ok === false &&
          (allocation.kind === "unchecked" || checked.bothReverted)
        ) {
          return withPotOutputNotes(revertedFirst(checked.output), prepared);
        }
        const check = allocationLine(allocation);
        if (check !== undefined) stopNotes.push(check);
        const logs = Array.isArray(checked.output.json.logs)
          ? (checked.output.json.logs as string[])
          : [];
        if (checked.output.json.ok === false && svmRanOutOfUnits(logs)) {
          throw new CliError(checked.output.text.split("\n")[0]!);
        }
        prepared = checked.prepared;
      } catch (error) {
        if (!(error instanceof SimulatorUnavailableError)) throw error;
        // The plan sent is the first plan, with any DLMM swap's units unreserved: the cluster's
        // simulation below refuses a cook that would run out before anything is sent.
        const dlmm = (prepared.stops?.dlmmUnreserved ?? 0) > 0;
        stopNotes.push(
          `the stops could not be checked in a simulation first (${(error as Error).message.split("\n")[0]}): ` +
            "they are the cost table's, and the cook is simulated on the cluster before it is sent" +
            (dlmm
              ? ". A Meteora DLMM swap's units are not reserved in this plan, so the cook can run out of " +
                "compute units if that swap costs more than usual; the cluster's simulation refuses such a cook"
              : ""),
        );
      }
    }
    const direct = prepared.via === "engine";
    const ctx: StepContext = {
      rpc: prepared.rpc,
      url: input.rpcUrl,
      chain: input.chain,
      signer: input.signer,
      fee: prepared.fee,
    };
    let plan = await planOf(prepared, input);
    await requireReleased(prepared.rpc, input.rpcUrl, input.chain, planPrograms(plan), [
      planEngine(plan),
    ]);
    const buffer = await planBuffer(plan);
    let created: SvmSent | undefined;
    let accountsMade: { sent: SvmSent; made: string[] } | undefined;
    const staged: SvmSent[] = [];
    const tabled: SvmSent[] = [];
    // `caught` is the failure a stop is made of: its own notes (a plan's step build carries them) are
    // kept.
    const stopped = (message: string, caught?: unknown): CliError => {
      const error = new CliError(message);
      if (caught instanceof CliError) error.notes = caught.notes;

      return error;
    };
    // Once the buffer is there, a run that stops closes it again, and says whether it did; a lookup
    // table it created stays, and is named.
    const closedAgain = async (): Promise<string> =>
      (buffer === undefined || staged.length === 0
        ? ""
        : `\n${(await closePlanBuffer(plan, ctx)).open ?? `The code buffer ${buffer.codeBuffer} was closed again.`}`) +
      (tabled.length === 0 || plan.table?.address === undefined
        ? ""
        : `\nLookup table ${plan.table.address} stays: sauce reclaim --chain ${input.chain.slug} closes it.`);
    // The step after, read from the cluster: a failure to read it is a stop like any other.
    const after = async (): Promise<PlanStep> => {
      try {
        const next = await nextStep(plan, ctx);
        notes = next.notes;

        return next;
      } catch (error) {
        // A failure that carries the Pot as its step read it replaces what the run knew of the Pot
        // from an earlier read, whatever its class: that read's notes may no longer be so.
        notes = potNotesOf(error) ?? notes;
        throw stopped(`${(error as Error).message}${await closedAgain()}`, error);
      }
    };

    let step = await after();
    while (step.name === "setup") {
      // Asked as every step a command sends first is (`approvals.ts`): with no one to ask, named
      // before anything is sent.
      if (step.transactions.some((tx) => tx.kind === "pot")) {
        await approveAll(input.approver, [potApproval(input, prepared.pot)]);
      }
      const accounts = step.transactions.find((tx) => tx.kind === "accounts")?.accounts;
      const made = accounts === undefined ? undefined : await approveTokenAccounts(input, accounts);
      plan = step.plan;
      for (const tx of step.transactions) {
        const staging = tx.kind === "buffer" || tx.kind === "write" || tx.kind === "finalize";
        let sent: SvmSent;
        try {
          sent = await sendPlanTx(ctx, tx);
        } catch (error) {
          throw stopped(
            `${staging ? "staging the program failed: " : ""}${(error as Error).message}${await closedAgain()}`,
            error,
          );
        }
        if (staging) staged.push(sent);
        if (tx.kind === "table") tabled.push(sent);
        if (!sent.ok) {
          throw stopped(
            tx.kind === "pot" || tx.kind === "accounts"
              ? sentLine(tx.what, sent)
              : `${staging ? "staging the program failed: " : ""}${tx.what} failed in ` +
                  `${sent.signature}: ${sent.reason}${await closedAgain()}`,
          );
        }
        if (tx.kind === "pot") {
          created = sent;
          await awaitAccount(prepared.rpc, input.rpcUrl, prepared.pot, "the Pot");
        }
        if (tx.kind === "accounts") accountsMade = { sent, made: made ?? [] };
      }
      step = await after();
    }
    // A lookup table the setup just extended is in use from the next slot: a run, the owner's own
    // process, waits for it, a little.
    for (let tries = 0; step.readyAt !== undefined && tries < TABLE_WARMUP.tries; tries++) {
      await new Promise((resolve) => setTimeout(resolve, TABLE_WARMUP.delayMs));
      step = await after();
    }
    if (step.wait !== undefined) throw stopped(`${step.wait}${await closedAgain()}`);
    if (step.fails !== undefined) {
      const wallets = await walletHints(prepared, input);
      throw stopped(
        `the cook would fail, so it was not sent: ${step.fails.reason}` +
          (step.fails.logs.length === 0
            ? ""
            : `\nProgram logs:\n${step.fails.logs.map((l) => `  ${l}`).join("\n")}`) +
          wallets.map((hint) => `\n${hint}`).join("") +
          (await closedAgain()),
      );
    }
    const cookTx = step.transactions[0];
    if (step.name !== "cook" || cookTx === undefined) {
      throw stopped(
        `the plan's step after its setup is ${step.name}, not the cook${await closedAgain()}`,
      );
    }
    if (step.unrehearsed === true) {
      throw stopped(
        `the endpoint did not simulate the cook, so it was not sent${await closedAgain()}`,
      );
    }
    plan = step.plan;
    const createInCook = cookTx.createsPot === true;
    const { value: latestBlockhash } = await ask(input.rpcUrl, "the latest blockhash", () =>
      prepared.rpc.getLatestBlockhash().send(),
    );
    const built = buildPlanTx(cookTx, ctx, latestBlockhash);
    // What the cook moves: every account it may write, read before it is sent and once it lands.
    const tracked = writableAccounts(built.transaction, cookTx.lookupTables ?? {});
    const before = await accountsNow(
      prepared.rpc,
      tracked,
      AbortSignal.timeout(BEFORE_READ_MS),
    ).catch(() => undefined);
    let cook: SvmSent;
    try {
      cook = await sendAndConfirm(
        prepared.rpc,
        input.rpcUrl,
        input.chain,
        built.transaction,
        built.sign,
      );
    } catch (error) {
      // Sent, perhaps: the cook may still land, so the buffer it runs from stays.
      throw stopped(
        `${(error as Error).message}` +
          (buffer === undefined
            ? ""
            : `\nThe code buffer ${buffer.codeBuffer} stays open, as the cook may still land: ` +
              `sauce reclaim --chain ${input.chain.slug} closes it once it has.`),
        error,
      );
    }
    const landedAs =
      cook.ok && before !== undefined
        ? await accountsNow(prepared.rpc, tracked).catch(() => undefined)
        : undefined;
    const moved =
      before === undefined || landedAs === undefined
        ? undefined
        : await movedBy(
            prepared.rpc,
            input.chain,
            tracked,
            before,
            landedAs,
            await accountLabels(input, prepared.pot, prepared.given),
            input.owner,
          );
    const left = moved === undefined || direct ? undefined : svmLeftInPot(moved, prepared.pot);
    plan = { ...plan, cooked: { ok: cook.ok, signature: cook.signature } };
    // The cook has landed (or failed) by now: whatever happens to the buffer, it is reported.
    const closed = buffer === undefined ? undefined : await closePlanBuffer(plan, ctx);
    const table = plan.table?.address;

    return {
      text: [
        ...(created === undefined
          ? []
          : sentLines(input.chain, `created Pot ${prepared.pot} in`, created)),
        ...(createInCook
          ? [
              cook.ok
                ? `created Pot ${prepared.pot} in the cook's own transaction, ahead of the cook`
                : `Pot ${prepared.pot} was to be created in the cook's transaction, which failed: it is not`,
            ]
          : []),
        ...(accountsMade === undefined
          ? []
          : sentLines(
              input.chain,
              `created ${accountsMade.made.join("; ")} in`,
              accountsMade.sent,
            )),
        ...(staged.length === 0
          ? []
          : [
              `staged the ${prepared.bytecode.length}-byte program in ${staged.length} transactions`,
            ]),
        ...(table === undefined || tabled.length === 0
          ? []
          : [
              `created lookup table ${table} holding the cook's ${plan.table!.addresses.length} ` +
                `accounts in ${tabled.length} transactions; a later cook naming them reuses it with ` +
                `--lookup-table ${table}, and sauce reclaim closes it once none will`,
            ]),
        ...(prepared.stops === undefined ? [] : svmStopLines(prepared.stops)),
        ...sentLines(input.chain, direct ? "cook (direct to the engine)" : "cook", cook),
        ...(cook.ok ? [`execution fee: ${step.fee ?? prepared.fee} lamports`] : []),
        ...(left === undefined ? [] : svmLeftInPotLines(left, "your wallet")),
        ...(moved === undefined ? [] : svmMovedLines(moved)),
        ...(cook.ok ? [] : ["Program logs:", ...cook.logs.map((line) => `  ${line}`)]),
        ...(closed?.sent === undefined || closed.open !== undefined
          ? []
          : sentLines(input.chain, "closed the code buffer in", closed.sent)),
      ].join("\n"),
      ...(closed?.open === undefined && stopNotes.length === 0 && notes.length === 0
        ? {}
        : {
            notes: [
              ...notes,
              ...stopNotes,
              ...(closed?.open === undefined ? [] : [`warning: ${closed.open}`]),
            ],
          }),
      json: {
        ...(prepared.stops === undefined ? {} : svmStopsJson(prepared.stops, allocation)),
        chain: input.chain.slug,
        via: prepared.via,
        owner: input.owner,
        ...(direct ? {} : { pot: prepared.pot }),
        fee: (step.fee ?? prepared.fee).toString(),
        maxExecutionFee: (step.fee ?? prepared.fee).toString(),
        ...(created === undefined ? {} : { createPot: sentJson(input.chain, created) }),
        ...(createInCook
          ? { createPot: { inCook: true, ...(cook.ok ? {} : { undone: true }) } }
          : {}),
        ...(accountsMade === undefined
          ? {}
          : {
              createTokenAccounts: {
                ...sentJson(input.chain, accountsMade.sent),
                accounts: accountsMade.made,
              },
            }),
        ...(buffer === undefined
          ? {}
          : {
              staged: {
                codeBuffer: buffer.codeBuffer,
                sha256: bytesToHex(plan.staged!.sha256),
                transactions: staged.map((one) => one.signature),
              },
            }),
        ...(table === undefined || tabled.length === 0
          ? {}
          : {
              lookupTable: {
                address: table,
                accounts: plan.table!.addresses.length,
                transactions: tabled.map((one) => one.signature),
              },
            }),
        ...(left === undefined ? {} : { leftInPot: svmLeftInPotJson(left) }),
        cook: {
          ...sentJson(input.chain, cook),
          ...(moved === undefined ? {} : svmMovedJson(moved)),
        },
        ...(closed?.sent === undefined
          ? {}
          : { closeCodeBuffer: sentJson(input.chain, closed.sent) }),
        ...(closed?.open === undefined ? {} : { warning: closed.open }),
      },
      ...(cook.ok ? {} : { exitCode: 1 }),
    };
  } catch (error) {
    throw withNotes(error, notes);
  }
}

// ---------------------------------------------------------------------------------------------
// `sauce verify` on Solana
// ---------------------------------------------------------------------------------------------

export interface SvmVerifyInput {
  /** The SVM chain the transaction is on, as the command was given it. */
  readonly chain: CanonicalChain;
  readonly signature: string;
  readonly rpcUrl: string;
  /** What the settle must enforce: both are compiled into an SVM settle, so a recompile pins them. */
  readonly minOut: bigint;
  readonly splCount: bigint;
}

/**
 * `sauce verify --chain solana <signature>`: the engine invocation a cook made, checked by the
 * SDK's `verifySvmSettleExecution` against the settle program recompiled for `minOut` and
 * `splCount`. A rejection exits 1: `TX_FAILED` when the transaction failed, `NO_SETTLE` when it
 * invokes no released engine or not with a settle's accounts, `NOT_GENUINE` with the SDK's reason
 * otherwise.
 */
export async function svmVerifyCommand(input: SvmVerifyInput): Promise<CommandOutput> {
  const rpc = createSolanaRpc(input.rpcUrl);
  await requireCluster(rpc, input.rpcUrl, input.chain);
  const response = await ask(input.rpcUrl, "the transaction", () =>
    rpc
      .getTransaction(input.signature as Parameters<Rpc["getTransaction"]>[0], {
        commitment: "confirmed",
        encoding: "json",
        maxSupportedTransactionVersion: 0,
      })
      .send(),
  );
  if (response === null) {
    throw new CliError(`no transaction ${input.signature} on ${input.chain.slug}`);
  }
  const loaded = response.meta?.loadedAddresses;
  const keys = [
    ...response.transaction.message.accountKeys,
    ...(loaded?.writable ?? []),
    ...(loaded?.readonly ?? []),
  ];
  // The invocation of any release engine that runs this SDK's programs: a Pot is cooked by the
  // engine that owns it, which may be an earlier release's.
  const engines = [...svmEngineReleases().keys()].filter(
    (id) => engineRunsCompiler("svm", id) === true,
  );
  const invocation = (response.meta?.innerInstructions ?? [])
    .flatMap((group) => group.instructions)
    .find((inner) => engines.includes(keys[inner.programIdIndex]!));
  const rejected = (code: string, message: string): CommandOutput => ({
    text: `rejected (${code}): ${message}`,
    json: { signature: input.signature, chain: input.chain.slug, valid: false, code, message },
    exitCode: 1,
  });
  // A transaction that failed settled nothing, whatever its instructions carry.
  const failed = response.meta?.err ?? null;
  if (failed !== null) {
    return rejected(
      "TX_FAILED",
      `the transaction failed (${failureReason(failed, response.meta?.logMessages ?? [])}), so it settled nothing`,
    );
  }
  if (invocation === undefined) {
    return rejected(
      "NO_SETTLE",
      `the transaction does not invoke an engine that runs this SDK's programs (${engines.join(", ")})`,
    );
  }
  let verified: SvmSettleExecutionVerification;
  try {
    verified = verifySvmSettleExecution({
      instructionData: new Uint8Array(getBase58Encoder().encode(invocation.data)),
      accounts: invocation.accounts.map((index) => keys[index]!),
      minOut: input.minOut,
      splCount: input.splCount,
    });
  } catch (error) {
    return rejected("NO_SETTLE", (error as Error).message);
  }
  if (!verified.genuine)
    return rejected("NOT_GENUINE", verified.mismatch ?? "not the settle program");
  const accounts = Object.entries(verified.accounts).map(([ref, at]) => `${ref} ${at}`);

  return {
    text: [
      `valid: the settle program, sweeping ${verified.escrowCount} escrow${verified.escrowCount === 1 ? "" : "s"} ` +
        `(minOut ${input.minOut}, splCount ${input.splCount})`,
      ...(verified.gate === undefined
        ? []
        : [`  Pot        ${verified.gate.pot}, owner ${verified.gate.owner}`]),
      ...accounts.map((line) => `  ${line}`),
      `  verified by ${verified.verifiedBy}`,
    ].join("\n"),
    json: {
      signature: input.signature,
      chain: input.chain.slug,
      valid: true,
      escrowCount: verified.escrowCount,
      minOut: input.minOut.toString(),
      splCount: input.splCount.toString(),
      accounts: verified.accounts,
      ...(verified.gate === undefined
        ? {}
        : { pot: verified.gate.pot, owner: verified.gate.owner }),
      verifiedBy: verified.verifiedBy,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// `sauce pot` on Solana
// ---------------------------------------------------------------------------------------------

const ROLE_NAMES = ["readonly", "writable", "readonly signer", "writable signer"] as const;

/**
 * `sauce pot --chain solana`: the Pot PDA an owner and salt give, and its create instruction. On a
 * preview chain only the prediction: the instruction is left out, and `refused` says why.
 */
export async function svmPotCommand(target: SvmTarget): Promise<CommandOutput> {
  const pot = await potOf(target);
  const predicted = {
    chain: target.chain.slug,
    pot,
    owner: target.owner,
    salt: target.salt,
    kitchen: kitchen(),
    engine: engine(),
  };
  const refused = previewRefusal(POT_DEPLOYMENT, [target.chain]);
  if (refused !== undefined) {
    const json = { ...predicted, refused };

    return { text: JSON.stringify(json, null, 2), json, notes: [refused.message] };
  }
  const instruction = createPotInstruction(target, pot);
  const json = {
    ...predicted,
    instruction: {
      programAddress: instruction.programAddress,
      accounts: (instruction.accounts ?? []).map((meta) => ({
        address: meta.address,
        role: ROLE_NAMES[meta.role],
      })),
      data: getBase58Decoder().decode(instruction.data ?? new Uint8Array()),
    },
  };

  return {
    text: JSON.stringify(json, null, 2),
    json,
    notes: [
      `Kitchen create_pot on the released Kitchen. ${target.owner} signs it and pays the rent; ` +
        "it creates the Pot once.",
    ],
  };
}

/** The released programs on the cluster, and the Pot: what a cook there needs. */
async function deployment(
  rpc: Rpc,
  url: string,
  pot: Address,
): Promise<{ json: Record<string, unknown>; notes: string[]; facts: SvmPotFacts }> {
  const program = async (at: Address, what: string): Promise<boolean> => {
    const { value } = await ask(url, what, () =>
      rpc.getAccountInfo(at, { encoding: "base64" }).send(),
    );

    return value !== null && value.executable;
  };
  const [engineThere, kitchenThere, potAccount] = await Promise.all([
    program(engine(), "the engine program"),
    program(kitchen(), "the Kitchen program"),
    ask(url, "the Pot", () => rpc.getAccountInfo(pot, { encoding: "base64" }).send()),
  ]);
  // Created is an account an engine (or any program) owns: an address that holds nothing, or only
  // lamports, is not, and an engine owns it only once `create_pot` has made it.
  const potRead = potReadOf(potAccount.value);
  const potThere = potRead.state.kind !== "unallocated";
  // What the Pot is, its owning engine or program and what that means for a cook: the MCP server's
  // `sauce_pot` tells it from the same function.
  const potFacts = svmPotFacts(pot, potRead);
  const fee = kitchenThere ? await kitchenFee(rpc, url).catch(() => undefined) : undefined;
  const there = (deployed: boolean) => (deployed ? "deployed" : "NOT deployed");

  return {
    json: {
      engine: { address: engine(), deployed: engineThere },
      kitchen: {
        address: kitchen(),
        deployed: kitchenThere,
        ...(fee === undefined ? {} : { executionFee: fee.toString() }),
      },
      pot: {
        address: pot,
        deployed: potThere,
        ...potFacts.fields,
      },
    },
    notes: [
      `On the cluster: the engine ${engine()} is ${there(engineThere)}; the Kitchen ${kitchen()} ` +
        `is ${there(kitchenThere)}` +
        (fee === undefined ? "" : `, its execution fee ${fee} lamports`) +
        `; the Pot ${pot} is ${there(potThere)}.`,
      ...(kitchenThere && fee === undefined
        ? ["The Kitchen has no execution-fee config on this cluster: a cook there is refused."]
        : []),
      ...potFacts.notes,
    ],
    facts: potFacts,
  };
}

/** `sauce pot --chain solana` with an endpoint: the prediction, and what the cluster has. */
export async function svmPotStatusCommand(
  target: SvmTarget & { readonly rpcUrl: string },
): Promise<CommandOutput> {
  const rpc = createSolanaRpc(target.rpcUrl);
  // The endpoint serves the cluster the chain names, before anything is read from it.
  await requireCluster(rpc, target.rpcUrl, target.chain);
  const predicted = await svmPotCommand(target);
  const pot = predicted.json.pot as Address;
  const found = await deployment(rpc, target.rpcUrl, pot);
  const tokenAccounts = await svmPotTokenAccounts(target, target.rpcUrl);
  const json = {
    ...svmPotWithFacts(predicted.json, found.facts),
    deployment: found.json,
    tokenAccounts,
  };
  const accountNotes = tokenAccounts.map(
    (one) =>
      `The Pot's ${one.symbol} account, --account NAME=pot:${one.symbol}: ${one.account}, ` +
      (one.balance === null
        ? "not created yet (a wallet's SPL transfer to the Pot creates it)"
        : `holding ${formatUnits(BigInt(one.balance), one.decimals)} ${one.symbol}`),
  );

  return {
    text: JSON.stringify(json, null, 2),
    json,
    notes: [
      ...found.notes,
      ...accountNotes,
      // On a preview chain, why the prediction has no create_pot.
      ...("refused" in predicted.json ? (predicted.notes ?? []) : []),
    ],
  };
}

/**
 * `sauce pot --deploy --chain solana`: creates the signer's Pot unless it is already there. An
 * address that holds only lamports is not a created Pot, and the Kitchen's `create_pot` takes it
 * (it tops up the rent, allocates and assigns), so it is created like any other.
 */
export async function svmPotDeployCommand(
  target: SvmTarget & { readonly rpcUrl: string; readonly signer: KeyPairSigner },
): Promise<CommandOutput> {
  const { chain } = target;
  requireSupported("creating a Pot", [chain]);
  const predicted = await svmPotCommand(target);
  const pot = predicted.json.pot as Address;
  const rpc = createSolanaRpc(target.rpcUrl);
  await requireReleased(rpc, target.rpcUrl, chain, ["engine", "Kitchen"]);
  const read = await readPot(rpc, target.rpcUrl, pot);
  const { state, lamports } = read;
  if (state.kind !== "unallocated") {
    // What the account is, as `sauce pot` and the MCP `sauce_pot` say it: the engine a cook names,
    // its owner, and what that means for a cook.
    const facts = svmPotFacts(pot, read);
    const json = { ...svmPotWithFacts(predicted.json, facts), deployed: true };

    return {
      text: JSON.stringify(json, null, 2),
      json,
      notes: [`Pot ${pot} is already created on ${chain.slug}.`, ...facts.notes],
    };
  }
  const sent = await sendInstructions(
    rpc,
    target.rpcUrl,
    chain,
    target.signer,
    [createPotInstruction(target, pot)],
    "creating the Pot",
  );
  if (sent.ok) await awaitAccount(rpc, target.rpcUrl, pot, "the Pot");
  const json = { ...predicted.json, deployed: sent.ok, createPot: sentJson(chain, sent) };

  return {
    text: JSON.stringify(json, null, 2),
    json,
    notes: [
      ...sentLines(chain, `created Pot ${pot} in`, sent).map((line) => line.trim()),
      ...(sent.ok && lamports !== undefined
        ? [
            `Pot ${pot} held ${lamports} lamports and no engine owned it: create_pot made it for ` +
              `${engine()}, with ${MAX_POT_LEN} bytes of storage and the lamports kept. A program ` +
              "can no longer pay SOL out of it through the System Program.",
          ]
        : []),
    ],
    ...(sent.ok ? {} : { exitCode: 1 }),
  };
}
