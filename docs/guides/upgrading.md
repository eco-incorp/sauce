# Upgrading

**How-to guide** · [Documentation](../README.md) · [The sauce command](cli.md) · [Changelog](../changelog.md)

> A new release of Sauce can bring a new `sauce` command, new agent skills, and a new compiler with
> the engine its programs run on. This page shows how to move each one forward, and what to check
> so that programs you compiled before keep running.

This page is for anyone who already uses the `sauce` command or the SDK, and sees that a newer
version is out. It needs the command installed ([Install](cli.md#install)). The
[changelog](../changelog.md) has an entry for each SDK release: what changed in SauceScript, and
what the compiler and engine releases it shipped changed. Read the entries from your version up to
the one you move to first.

Use Node.js 24 or newer for installation and the CLI (`node --version` checks it). If Node is older,
upgrade it first, then reinstall the global command:

```sh
npm install --global --engine-strict @eco-incorp/sauce@latest
```

Keep both flags: `@latest` avoids npm selecting an obsolete compatible release, which may provide
`sauce-dev-tools` instead of `sauce`; `--engine-strict` refuses unsupported runtimes.

## Check which version you run

```sh
sauce --version
sauce update --check
```

`sauce update --check` says which version is installed and which an update would install, and
installs nothing. It reads the npm registry when you run it.

### The update notice

After a command, one line on stderr says when a newer release is out:

```text
sauce 0.99.12 → 0.99.13 is available: run `sauce update`
```

It never slows a command down. The line comes from a cache, `~/.sauce/update-check.json`
(owner-only), which `sauce` refreshes from the npm registry at most once a day, in a process of its
own that no command waits for. So the first command after a release may say nothing yet. The
registry is the only host it reads. The line goes to stderr only, so `--json` output and anything
piped from stdout stay as they are. It names a newer release only, and a prerelease only to a
prerelease.

Nothing is shown, and nothing read, with `--offline`. To turn it off:

- pass `--no-update-check`. Every command takes it, and so does `sauce` before the command, so a
  shell alias can carry it: `alias sauce='sauce --no-update-check'`;
- or add `"updateCheck": false` to the `--config` file a command is given
  (`{ "rpcUrls": { … }, "updateCheck": false }`).

`sauce mcp` prints no notice: it puts one note in its first tool result instead
([A newer version](mcp.md#a-newer-version)).

## Update the command

```sh
sauce update
```

`sauce update` installs the latest release, or the one `--version <version>` names, the way the
command you ran was installed:

| Installed as     | What `sauce update` does                                                     |
| ---------------- | ---------------------------------------------------------------------------- |
| A global install | npm, pnpm, yarn or bun installs the new version globally, and it says so     |
| A project's copy | Prints the command the project's package manager takes, pinned; runs nothing |
| npx's cache      | Prints the `npx -y` command that runs the latest                             |
| Anything else    | Refuses, and prints npm's global install of it                               |

After a global update, the new `sauce` updates the agent skills installed in the current directory,
and prints what changed. Where the version it replaced had its runtime packages installed, the new
version installs its own.

## Update a project's pinned copy

A project made with `sauce init`, or one that ran
`npm install --engine-strict -D -E @eco-incorp/sauce@latest`, pins the package to one exact version,
so every machine and CI job runs the same command and compiler. Update it like any other dependency,
with the command `sauce update` prints there, for example:

```sh
npm install --engine-strict -D -E @eco-incorp/sauce@<version>
```

Then update the skills (next section), and simulate your programs again on the new version before
you run them with funds.

## Update the agent skills

The skills a project's coding agents read are copied from one version of the package, so they go
out of date when the package moves.

```sh
sauce skills status    # exit 1 while any target is outdated
sauce skills update    # after upgrading the package
```

`update` adds new skill files, replaces changed ones and removes retired ones. A file you edited
since it was installed is kept, with a short diff, unless you pass `--force`. Put `sauce skills
status` in CI to notice an upgrade the skills have not followed. [Agent skills](skills.md#keep-them-current)
covers each verb.

## Update the runtime packages

`sauce mcp` and Solana simulations in a local copy load packages that each version installs for
itself, into `~/.sauce/runtime/<version>` ([Runtime packages](cli.md#runtime-packages)). A new
version installs its own folder on first use, or at once with `sauce runtime install`; after a
global `sauce update` it does so where the old version had one. Older versions' folders are then
removed, except the newest of them. A newer version's folder is never touched.

## Update the MCP server

A project's MCP entry pins one version of the package. After an upgrade, rewrite it with
`npx --engine-strict -y @eco-incorp/sauce@latest mcp setup --force`, then restart the server from
your agent (in most agents, restart the session). The server tells the agent when a newer release
is out ([A newer version](mcp.md#a-newer-version)).

## Know how the compiler and the engine pair

A Sauce program is compiled by one compiler version and run by an **engine**, the on-chain code
that carries it out. Compiler output and engines pair by exact version, in both directions: a
compiler's programs run only on the engine releases paired with it, and an engine runs only the
output of the compiler paired with it. A compiler's row can also name earlier engines its programs
run on; the SDK then cooks a Pot of that release on its own engine. A new compiler can emit
different instructions for the same source, so an older engine can misread its programs, and an
older compiler's programs can fail on a newer engine.

The package pins one compiler and ships the engines that compiler pairs with
([Deployments](../reference/deployments.md) lists them). This is what it means for you:

- **Recompile after you upgrade.** Bytecode compiled by the previous version is for the previous
  engine. Don't store compiled programs and send them later through a new version; compile again
  with the version that sends them. The `sauce` command always compiles the file you give it.
- **Rebuild unsigned transactions.** A cook printed by `sauce tx` before the upgrade names the old
  engine. Build it again with the new version.
- **Know which release made each Pot.** `sauce pot list` shows the release each recorded Pot was
  created under. The changelog entry for the SDK release that ships a new Kitchen or engine says,
  under **Compiler and engines**, what changes for existing Pots. A Pot of an earlier release whose
  engine runs your compiler's programs keeps cooking, on that engine.
- **In TypeScript**, every SDK builder that names an engine checks the pairing first and throws for
  an engine paired with another compiler, naming the one it needs
  ([Which engine runs a program](../api/compiler.md#which-engine-runs-a-program)).

## Moving to the next SDK release

The next release names the installed engine for every Pot of the current Kitchen, fixed-Router and
Shared Pots included. Until now `potEngine`, the `sauce` command and the MCP server named the engine
built for the Router a fixed-Router or Shared Pot was minted with: one minted on kitchen-evm 1.4.0's
or 1.5.0's Router cooked on engine 1.4.0 or 1.5.0. Engine 1.5.2 cooks those Pots too, so they now
name it, as a dynamic Pot always did.

- **No Pot moves.** A signed cook already signed is unaffected: its signature names the engine it
  runs on, and that engine still runs the Pot. Calldata already encoded is unaffected too. Typed
  data an older SDK printed for a Private Pot with a fixed Router minted on an earlier Router, and
  signed outside, does not match after the upgrade: sign again, or encode the cook with
  `encodeCookSigned` and the engine that was signed. `sauce sign --signature` refuses the old
  signature, and where the owner is known (an endpoint, or `--owner`) it names the engine this cook
  uses.
- **A Pot from before CREATE3 keeps its own engine.** A Pot that kitchen-evm 1.3.0 placed before
  CREATE3 cooks on that release's engine, which runs this SDK's programs. The `sauce` command and the
  MCP server refuse a cook on a Pot of kitchen-evm 1.0.0 to 1.2.0 once the Pot's release is known, from
  a chain or the Pot store's record: their engines do not run this SDK's programs, and importing one
  does not change that. Offline with no record, the cook names the installed engine and says so. A
  cook built for a 1.3.0 Pot on the installed engine reverts whole and strands no funds, so pass an
  RPC endpoint, or
  import the Pot first with `sauce pot import`.
- **Offline, a record in the Pot store says which release minted a Pot.** With `--pot`, a record that
  is that Pot's own gives its release, and the engine follows: the installed one for a Pot of the
  current Kitchen, or the earlier release's own for a Pot placed before CREATE3. Only a Pot placed
  before CREATE3 needs importing (`sauce pot import` reads the chain and records it).
- **Neither the choice of a cook's engine nor engine 1.5.2 checks which Router a fixed-Router or
  Shared Pot has:** whoever relies on one reads `router()` on the Pot.

## Moving to SDK 1.2.0

SDK 1.2.0 pins compiler **2.6.4** (1.1.0 pinned 2.6.3), EVM engine and Kitchen **1.5.0** (1.1.0
pinned 1.4.0), SVM engine **1.4.1** and SVM Kitchen **1.1.0**. For the Kitchen's Pots and the
Solana engine, what moved is that it uses them. SDK 1.1.0 kept every default on the releases before (engine 1.3.0, CREATE2 Pot
addresses, Solana engine 1.4.0), and on 2026-11-20, before it was published, every observed EVM
chain with the Kitchen switched to kitchen-evm 1.4.0. So with 1.1.0 or 1.0.0, a new owner's Pot
address is one no Kitchen of that release deploys to.

- **New Pots are CREATE3, and new Solana Pots use engine 1.4.1.** `v12PredictPot(owner)`,
  `sauce pot` and `sauce tx` give the address the Kitchen places a new Pot at
  ([Fixed-Router, Shared and earlier releases' Pots](../api/routes.md#fixed-router-shared-and-earlier-releases-pots)).
- **Recompiled programs read a dirty `abi.decode` word instead of reverting (EVM).** The SDK pins
  compiler **2.6.4**; 1.1.0 pinned 2.6.3. A program compiled with 1.1.0 runs on engine 1.4.0, as
  before; 2.6.4's output runs on engine 1.5.0, and on 1.4.0 and 1.3.0 for Pots of those releases.
  Recompiled, an `abi.decode` field spelled `"Address"` is its word's
  low 160 bits, and a `"bool"` field reads as true for any nonzero word, where 2.6.3 reverted; an
  element of an `"Address[]"` is still checked. If a program relies on that revert, decode the
  word as `"Uint256"` and check it ([`abi` in the reference](../reference/saucescript.md#9-abi-evm)).
- **Pots you already have keep their address and keep working.** A kitchen-evm 1.3.0 Pot cooks on
  engine 1.3.0, which runs compiler 2.6.4's programs, with engine 1.3.0's behaviour. Engine 1.4.0
  hardened two things: signature checks require a complete `ecrecover` reply and the exact ERC-1271
  return word, and newly allocated memory is cleared after reuse, so a fresh array does not expose
  values from an earlier caught call. A program that relies on either should run on a Pot of the
  current release, which needs another salt (`--salt <label>`). A Solana Pot of v12-svm 1.4.0
  cooks on 1.4.0,
  a new one on 1.4.1, and a Pot of v12-svm 1.2.0 or 1.3.0 cooks on the installed engine, as earlier
  SDKs did: inside the program `ctx.self()` is that engine, so a check that the Pot's owner is
  `ctx.self()` fails, and so does a write to the Pot's storage, which only its owner's engine may
  make. `sauce simulate` and `sauce tx` send nothing; `sauce run` does not send a cook that fails
  its simulation, but for a staged program the setup transactions (the code buffer, token
  accounts) may already have landed and can be closed. Do not move funds just because you updated
  the SDK.
- **A new Router, and which Pots get it.** The EVM Kitchen now hands out a Router that also answers
  `hyperswapV3SwapCallback`. A Pot minted before your chain's switch keeps the Router it has, so to
  swap at HyperSwap V3, use a Pot minted after the switch, under a fresh salt (`--salt <label>`).
  A fixed-Router or Shared Pot keeps its Router for good, and runs only on the engine built for it:
  library code that cooks one names `potEngine(client, pot)` from `/evm/engine`, never
  `v12EngineAddress()`. This is SDK 1.2.0's rule; the next release names the installed engine for
  every Pot of the current Kitchen ([Moving to the next SDK release](#moving-to-the-next-sdk-release)).
  `sauce pot` and `sauce_pot` say which Router a deployed Pot runs.
- **Which Pot `--owner` and `--wallet` mean.** Online, an owner who already has a deployed Pot at
  that salt from an earlier release whose engine runs this SDK's programs (kitchen-evm 1.3.0's)
  cooks on that Pot, through its own engine. The command says it is an earlier release's Pot, and
  that a Pot of the current release needs another salt (`--salt`). When several are deployed, the
  oldest wins. With none, the owner's Pot is the current release's, CREATE3.
- **Offline, a record in the Pot store is not a Pot.** The store keeps what landed on a fork or
  another network with the chain's id beside what landed on the chain, and a command that reads
  no chain cannot tell them apart. With `--owner` or `--wallet` the Pot is the current release's,
  CREATE3, and the command says an earlier Pot cannot be seen offline. Where the store records an
  earlier release's Pot for that owner and salt, `sauce tx` (with `--fund` or `--value` too),
  `sauce sign` (`--cancel` too), `sauce_tx` and `sauce_signed_cook` refuse before they build
  anything: the message names the record's file, its transaction and block hash, and both
  addresses. Name the Pot you mean with `--pot <address>`, or pass an RPC endpoint and the chain
  decides. `sauce pot --offline` and `sauce_pot` show both Pots and build nothing. With `--pot`,
  the engine comes from the store's record of that Pot when the record is its own (its chain and
  Pot are the ones named, and it is filed under its Pot's name), else it is the installed engine, with a
  note: on an EVM chain a cook built for an earlier release's Pot on the installed engine reverts whole and strands no
  funds (a Solana Kitchen pins no engine to a Pot, so there the SDK picks the engine from the Pot's
  owner program), so pass an RPC endpoint, or import the Pot first.
- **An address 1.0.0 or 1.1.0 predicted that you funded and never deployed.** No Pot can be
  deployed there now: a kitchen-evm 1.4.0 Kitchen places a Pot elsewhere. What was sent to that
  address cannot be recovered with a Pot. Check the address against the Kitchen's `predictPot`
  before you fund any address.
- **Coordinate settlement producer and verifier upgrades.** If you still use the historical
  410-byte program, prepare verifiers for both explicit pins before recompiling producers.
  See [compiler upgrades and historical pins](verification.md#compiler-upgrades-and-historical-pins).

## Moving from compiler 2.5 to 2.6

This SDK moves the complete pair: compiler **2.6.0**, EVM engine/Kitchen **1.3.0**,
SVM engine **1.4.0**, SVM Kitchen **1.1.0**.

1. **Recompile every stored program and rebuild every transaction.** Inputs are ABI-v1 only.
   Remove `compactArgs`, `--compact-args`, `entrySchema`, compact codec imports and `scalarWidth`
   options. Use `routes.encodeEntryArguments` for SDK programs. A raw compile now supplies
   `entryParams`; honor `indirect: true` for top-level fixed-size tuple parameters.
2. **Migrate signed values.** Negative literals, `Math.signExtend` and ABI `intN` outputs are
   `Int256`. Replace the removed `Math.sDiv`, `sMod`, `sShr`, `sLt`, `sGt`, `sLte`, `sGte` with
   ordinary signed operators. Give signed helpers `: Int256` returns.
   - `Uint256` and `Int256` are reserved type names: rename locals, parameters, constants,
     imports and functions that used either name.
   - Negative literals cannot initialize a `Uint256`: write `const delta: Int256 = -10`,
     not `const delta: Uint256 = -10`. Change unsigned negation `-amount` to `-Int256(amount)`.
   - At a signed ABI input, use signed values: for an `int256` argument write `-1`, not the
     unsigned word `~0`. A two's-complement word such as `2 ** 256 - 10` is not signed `-10`;
     write `-10` or, for an intentional runtime bit reinterpretation, `Int256.fromBits(word)`.
     Raw compiler `args` is a separate word-based API ([Compiler API](../api/compiler.md#closure-entries-and-bound-arguments)).
   - Containers must match their ABI integer kinds: `Int256[]` for `intN[]`, `Uint256[]` for
     `uintN[]`, and matching signed/unsigned tuple fields. Converting a scalar does not convert
     an entire container.
   - `Int256(value)` and `Uint256(value)` are checked numeric conversions. Assigning a negative
     `Int256` or `Math.signExtend` result to `Uint256` reverts; so does `Uint256(-1)`.
     Use `.fromBits(value)` only when preserving the bit pattern rather than its numeric value.
     Mixed arithmetic needs an explicit conversion. Narrow ABI inputs and read outputs are
     range-checked; dirty/out-of-range words now fail.
3. **Review discarded contract-call results.** A result nothing reads now skips all output decode
   and validation, even in an unused variable. A successful empty/malformed reply or no-code target
   can pass. Check `ctx.isContract` where required and keep checked SDK token writes. Reading any
   part still decodes all declared outputs. An explicit `abi.decode` remains checked.
4. **Choose recovery boundaries deliberately.** Multi-statement EVM `try` rolls back its whole
   block before running `catch`; assignments roll back too, unlike JavaScript. A sole-call `try`
   catches the call's failure and, when its answer is read, decoding/check failures. A value-form
   `.catch()` handles the call's failure, not a dirty successful reply's decoding.
   Error bytes may be empty/truncated (256-byte cap); validate before decoding them. SVM has no
   catch support.
5. **Keep old funds on their old pairing until you move them.** New EVM Pots have new addresses;
   the new engine refuses old Pots. An SDK whose compiler's programs that Pot's engine runs keeps
   cooking it; for older Pots use the SDK the refusal names, and review the destination before
   moving funds. An upgrade never migrates balances.
   Signed cooks are new, and only newly created Pots take them; old Pots do not acquire them.
   The owner signs with `sauce sign`, `sauce_sign` or `signedCookTypedData` from
   `@eco-incorp/sauce/evm/engine`, and any account sends the result
   ([Signed cooks](signed-cooks.md)).
   For Router comparisons use `v12RouterAddress()`; `v12RouterGeneration()` is removed.
   The quote Router remains separate.
6. **Rebuild Solana cooks with the new SDK.** The engine program id and Kitchen instruction
   format changed. Do not replay serialized old cook/staged-cook instructions. High-level builders
   keep the same call shape; they supply the release's required account derivations.
7. **Remove intent integrations.** Programs run on one chain; chain namespaces such as `Base`
   and `Solana` are no longer callable, and `.route`, `.reward` and `.nest` are removed.
   Remove `EcoRoutes`, intent/Portal/vault helpers and types, `programIntent`, the transfer
   recipes, `/protocols/eco-routes`, SVM intent-route/Portal exports, and the
   `…SettleFromIntent` extractors. `compileSauceProgram` no longer accepts `intents`.
   Settlement codecs, `…FromCalls` extractors, the settle recipe and execution verification remain.
   The [SDK removals](../changelog.md#sdk-removals) list names by import path.
8. **Update renamed imports; there are no aliases.** Replace `SAUCE_INTENT_POT_SALT` with
   `DEFAULT_POT_SALT` (the default zero bytes32 salt), and `destinationExecutionFee` with
   `kitchenExecutionFee` (the Kitchen fee read for a cook).
9. **Update CLI and MCP callers.** `sauce intent` and all its verbs, every `--intent-*` flag,
   `--store` on `run`/`send`/`mcp`, and the `~/.sauce/intents` store are removed.
   `inspect` drops `--args`/`--args-json` and intent/Portal reports; `compile --json` drops
   `intentPots`. `verify` no longer accepts a Portal publish or returns `callIndex`/`target`.
   MCP removes all ten `sauce_intent_*` tools, `sauce_open_intent`, `intent*` inputs,
   `sauce_compile.rpcUrls`, `sauce_inspect.args` and Portal input to `sauce_verify`.
   Use the [current command reference](../reference/cli.md) and
   [MCP tool reference](mcp-tools.md) when updating automation. Run `sauce skills update` to
   remove the retired `sauce-intents` skill; locally edited files are kept unless forced.
10. **Rename the Pot and the native coin in programs.** Write `pot` for the old bare `self`,
    `pot.USDC` for `self.USDC`, and `<holder>.balance` for `<holder>.ETH`, `<holder>.SOL` or any
    native symbol (`pot.balance` for the Pot's). On Solana, write `pot` for `Solana.self`
    (`pot.signer()`, `pot.writable()`). Each old spelling is refused, naming the new one. On a
    contract call's result, `.balance` reads the field a struct may have: for the coin an address
    holds there, write `ctx.balance(x)`. In `--account` values and Solana derivations, `self` is
    `authority` (the Pot through the Kitchen, the owner with `--via engine`). A program that names
    `pot` is refused with `--via engine`, which has no Pot: for a direct cook write the signer's
    account (`pot.owner`, or `ctx.self()` as a token holder) where you wrote `pot`, or cook
    through the Kitchen. An account you give for a slot derived from the Pot, the owner or the
    authority must be the account its derivation gives, or the command exits 2.
11. **Test a name instead of calling `available(X)`.** A name the chain lacks is zero there.
    Where you wrote `available(X)`, write `if (UniswapV3.Factory) { … }`, `if (!USDT) return 0;`,
    `X != 0` or `X ? a : b`. The branch a test rules out is still not compiled, and the program's
    bytes do not change. The call is refused, saying so. A use of the name outside such a branch,
    and `require(X != 0)` on a chain without it, are refused at the use, naming the chain.
12. **Write `"pot"` for the Pot outside programs too** (0.99.17). In an actions
    document, a `recipient`, `onBehalfOf` or `owner` of `"self"` is refused: write `"pot"`. In
    TypeScript, write `Token.balanceOf({ token, owner: "pot" })` for the Pot's balance, and read a
    defaulted deposit beneficiary from `toDeposit` as `"pot"`. `ctx.self()` and
    `ctx.selfBalance()`, the compiler's own names, still compile; in a program the SDK compiles
    for an EVM chain, write `pot` and `pot.balance` for them.

The [language reference](../reference/saucescript.md) documents the new language forms, and the
[compiler API](../api/compiler.md) covers closure entries, scalar argument binding,
`entrySignature`, nested `programs` reports and diagnostic `code`.

**Compiler 2.6 limitation:** statement-form `.catch()` on a bound method with narrow integer
outputs, such as `uint128`, can be refused during compilation. For a method with one scalar
output, use the value form and read its result: `const value = call.catch(() => { return 0; });`.
Successful-return decoding remains outside that single-call catch. Use a general `try` block
when recovery needs to cover a multi-step operation instead.

## Moving from compiler 2.6.0 to 2.6.1

Compiler 2.6.1 pairs with the same engines and Kitchens as 2.6.0, so Pots and their addresses do
not change. Recompile anyway: 2.6.1 fixes programs that compiled to the wrong behaviour, and it
refuses three forms that 2.6.0 compiled wrongly (EVM):

- **A helper that returns an array or a signed integer from inside a `try`** needs a return-type
  annotation, as it already did outside a `try`: `function helper(): Int256 { … }`.
- **The `return`s of one `try` block must agree in type**, in `main` too.
- **A list of structs held in a local and passed to a contract call** must write each struct's
  fields in the order the contract declares them. Write the fields in that order where the list is
  built, or write the list in the call itself, where it is still reordered.

The [changelog](../changelog.md#sdk-09917--2026-10-27) quotes each error.

## Solana's accounts are `Account` and `pot.owner`

A program for Solana writes the accounts it uses where it uses them as `Account`'s, and the Pot's
owner as `pot.owner`. `Solana` names the chain and holds no account. Each old spelling is refused,
naming the new one, and the new one compiles to the same accounts, the same checks and the same
bytes:

| Write                                                                                                    | for                                                                                                     |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Account(key)`                                                                                           | `Solana.account(key)`                                                                                   |
| `Account.pda(program, [seeds])`                                                                          | `Solana.pda(program, [seeds])`                                                                          |
| `Account.systemProgram`, `.tokenProgram`, `.token2022Program`, `.associatedTokenProgram`, `.memoProgram` | `Solana.systemProgram`, `.tokenProgram`, `.token2022Program`, `.associatedTokenProgram`, `.memoProgram` |
| `pot.owner` (`pot.owner.address`, `pot.owner.signer()`, `pot.owner.USDC`)                                | `Solana.owner`                                                                                          |

- **`pot.owner` names no Pot.** A program that reads the Pot's owner and not `pot` derives its
  accounts from `authority`, as one that read `Solana.owner` did, and still cooks with
  `--via engine`.
- **An account's `.owner` is still the program that owns it.** For the program that owns the
  Pot's account, write `Account(pot.address).owner`.
- **A program's own `pot` keeps `pot.owner`.** A parameter, local or import named `pot` is the
  program's own wherever it is in scope, its `.owner` with it, and so is a `pot` the compile's
  `defines` or `contracts` give. `owner` is an ordinary name.
- **`Account` is still a type.** `Account<Writable>` declares an account `main` takes; only as a
  value does `Account` name one.
- **What a cook takes is unchanged.** The `--account` values (`owner`, `owner:USDC`,
  `pda:<program>:<seeds>`) and the derivations `sauce compile --json` reports are the same, and so
  are `USDC.accountOf(holder)`, `USDC.mint`, `USDC.tokenProgram`, `.writable()`, `.signer()` and
  `pot`.
- **On an EVM chain** `Account(…)` is refused: accounts are Solana's. `pot.owner` is the Pot's
  owner there too, read from the Pot's `owner()`.
- **In an editor**, the SauceScript types declare `Account` and `pot.owner`, and `Solana` is a chain
  with no account member, so a retired spelling shows as an error before it compiles.

## Check settlement pins

If your application verifies settlement programs, a compiler upgrade can change a program's bytes
without changing a line of its source. An upgrade is then the moment to check two things: which
program version your application now produces, and which versions it still accepts. Import the
SDK's pins rather than copying their values, and keep an older pin only for a version you have
decided to accept (`sauce verify --pin <hash:bytes>` on the command line).
[Verifying settlement programs](verification.md#compiler-upgrades-and-historical-pins) lists the
historical pins.

Compiler 2.6.0 and 2.6.1 produced the historical 410-byte program. Compiler 2.6.2 produces the
current 426-byte program with a new hash, and 2.6.3 and 2.6.4 produce the same bytes; default
verifiers accept only their own version's pin.
Upgrade verifiers to accept both explicit `{ hash, bytes }` records before upgrading producers.
Observers can otherwise return `null` silently, while validation fails with `TOKENS_OFFSET`.
Keep the explicit 410-byte pin for old payloads, or the 435-byte pin for 2.4/2.5 payloads, while
those programs need recognition. Never weaken hash validation.

## Next

- What changed in SauceScript, and in the compiler and engines, in each SDK release: the [changelog](../changelog.md).
- Before running the upgraded version with funds: the [production checklist](production-checklist.md).
- When something stopped working after the update: [Troubleshooting](troubleshooting.md).
