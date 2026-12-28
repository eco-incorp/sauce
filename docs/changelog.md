# Changelog

**Reference** · [Documentation](README.md) · [Deployments](reference/deployments.md)

> What changed in each SDK release: in SauceScript, the language you write programs
> in, and in the compiler, engines and Kitchens that release shipped. Newest first. A program that
> compiled before can stop compiling, or behave differently, after an upgrade: the entries say
> where.

This page is for anyone who upgrades a project, or who wants to know which releases made a Pot or a
program they already have. It assumes you know what a Pot, a cook, the Kitchen and the engine are;
the [glossary](concepts/glossary.md) defines each one.

## How Sauce is versioned

Sauce ships as six packages, and each has its own version number:

- **The SDK**, `@eco-incorp/sauce`: the TypeScript package, the `sauce` command and the MCP server.
  It is the one you install.
- **The compiler**, `@eco-incorp/sauce-compiler`, which turns SauceScript into bytecode.
- **v12-evm** and **v12-svm**, the engines that run that bytecode on EVM chains and on Solana.
- **kitchen-evm** and **kitchen-svm**, the Kitchens that make Pots and run cooks. kitchen-evm also
  holds the EVM Pot and Router contracts.

The five packages under the SDK are released separately. A change to one does not bump the others,
and there is no combined version number. Each SDK release pins exactly one release of each, and
compiler output and engines pair by exact version: two engines can report the same instruction-set
label and still disagree, so match versions, never labels. From 0.99.7 the SDK keeps its pins in one
table, one row per compiler version, and refuses to build a cook for an engine that a row pairs with
a different compiler.

A major version of one of those packages is not a major version of the SDK. The SDK's own major
version changes only when something you would notice breaks: a SauceScript program that no longer
compiles or behaves differently, a removed or renamed export, command, flag or MCP tool, or a chain
the command stops accepting. An engine or compiler major that the SDK absorbs, with none of that, comes
in an SDK minor or patch, and the entry's `### Compiler and engines` section says what the component
release changed.

SDK 0.99.0 and 0.99.1 named the compiler by range, `^2.2.0` and `^2.2.1`, so an install got the
newest 2.x compiler on npm that day: 2.2.1 from 2026-09-17, 2.3.0 from 2026-09-23, 2.4.0 from
2026-09-30 and 2.5.0 from 2026-10-06. Such an install compiles the language of that compiler, not
the one listed under its release, and its output is not paired with the engines that release pins.
From 0.99.2 on, every SDK release pins the compiler exactly.

At 1.0 each package said what it promises to keep stable, and from then on a breaking change to it
raises the major version; below 1.0 it raised the minor. The compiler promises its JavaScript API
(`CompileOptions`, `CompileResult` and the resolver contract), the engines their supported program
and transaction formats, kitchen-evm its public contract APIs and address derivation, and
kitchen-svm its public instruction APIs. No package promises the bytecode a program compiles to, or an address
derived from a version.

Pot addresses can change even within a 1.x release: kitchen-evm 1.1.0, 1.2.0 and 1.3.0 each changed
the Pot address family. kitchen-evm 1.4.0 made new Pots CREATE3. Derive addresses with the SDK
rather than from a version number. Existing Pots keep their address. A Pot placed before CREATE3
(kitchen-evm 1.3.0) cooks on that release's engine, which runs this SDK's programs. The `sauce`
command and the MCP server refuse a cook on a Pot of kitchen-evm 1.0.0 to 1.2.0 once they know its
release, since their engines do not run this SDK's programs. Every Pot of the current Kitchen,
dynamic, fixed-Router or Shared and whichever release minted it, cooks on the installed engine. An
upgrade does not move their funds or migrate them.
[Deployments](reference/deployments.md) lists the SDK's current
release addresses.

The SDK's 0.99.x releases included breaking changes in patch versions. Read each release's
**Now refused**, **Removed** and **Also breaking** items before you upgrade, even for a patch.

## Which versions work together

Each SDK release and the five releases it pins:

| SDK     | Compiler | v12-evm | kitchen-evm | v12-svm | kitchen-svm |
| ------- | -------- | ------- | ----------- | ------- | ----------- |
| 1.3.1   | 2.6.5    | 1.5.2   | 1.5.2       | 1.4.1   | 1.1.0       |
| 1.3.0   | 2.6.5    | 1.5.2   | 1.5.2       | 1.4.1   | 1.1.0       |
| 1.2.1   | 2.6.4    | 1.5.0   | 1.5.0       | 1.4.1   | 1.1.0       |
| 1.2.0   | 2.6.4    | 1.5.0   | 1.5.0       | 1.4.1   | 1.1.0       |
| 1.1.0   | 2.6.3    | 1.4.0   | 1.4.0       | 1.4.1   | 1.1.0       |
| None    | 2.6.2    | 1.3.0   | 1.3.0       | 1.4.0   | 1.1.0       |
| 1.0.0   | 2.6.1    | 1.3.0   | 1.3.0       | 1.4.0   | 1.1.0       |
| 0.99.18 | 2.6.1    | 1.3.0   | 1.3.0       | 1.4.0   | 1.1.0       |
| 0.99.17 | 2.6.1    | 1.3.0   | 1.3.0       | 1.4.0   | 1.1.0       |
| 0.99.16 | 2.6.0    | 1.3.0   | 1.3.0       | 1.4.0   | 1.1.0       |
| 0.99.15 | 2.5.0    | 1.2.0   | 1.2.0       | 1.3.0   | 1.0.0       |
| 0.99.14 | 2.5.0    | 1.2.0   | 1.2.0       | 1.3.0   | 1.0.0       |
| 0.99.13 | 2.5.0    | 1.2.0   | 1.2.0       | 1.3.0   | 1.0.0       |
| 0.99.12 | 2.5.0    | 1.2.0   | 1.2.0       | 1.3.0   | 1.0.0       |
| 0.99.11 | 2.5.0    | 1.2.0   | 1.2.0       | 1.3.0   | 1.0.0       |
| 0.99.10 | 2.5.0    | 1.2.0   | 1.2.0       | 1.3.0   | 1.0.0       |
| 0.99.9  | 2.5.0    | 1.2.0   | 1.2.0       | 1.3.0   | 1.0.0       |
| 0.99.8  | 2.4.0    | 1.1.0   | 1.1.0       | 1.3.0   | 1.0.0       |
| 0.99.7  | 2.4.0    | 1.1.0   | 1.1.0       | 1.3.0   | 1.0.0       |
| 0.99.6  | 2.4.0    | 1.1.0   | 1.1.0       | 1.3.0   | 1.0.0       |
| 0.99.5  | 2.4.0    | 1.1.0   | 1.1.0       | 1.3.0   | 1.0.0       |
| 0.99.4  | 2.3.0    | 1.0.1   | 1.0.0       | 1.2.0   | 1.0.0       |
| 0.99.3  | 2.3.0    | 1.0.1   | 1.0.0       | 1.1.0   | 1.0.0       |
| 0.99.2  | 2.3.0    | 1.0.1   | 1.0.0       | 1.0.1   | 1.0.0       |
| 0.99.1  | 2.2.1    | 1.0.0   | 1.0.0       | 1.0.0   | 1.0.0       |
| 0.99.0  | 2.2.0    | 0.8.0   | 0.5.0       | 0.8.0   | 0.4.0       |

**None** marks compiler 2.6.2, which no SDK release installs. Its row is the set SDK 1.1.0's
network defaults used by mistake (see 1.2.0); it is kept because its engines still run Pots made
under it.

From 0.99.9 on, the SDK also pins kitchen-evm 1.1.0's Router, for Uniswap V3 and V4 quotes only:
the 1.2.0 Router has no quote method. For 0.99.0 and 0.99.1 the compiler column gives the version
each was built and tested with; an install could resolve a newer one, as
[How Sauce is versioned](#how-sauce-is-versioned) explains.

Each SDK entry below opens with the set it ships and what moved since the release before it.
**SauceScript** lists what changed for someone writing a program, marking each change EVM, Solana or
both. A change comes from the compiler or from the SDK: its token and protocol names, `@sauce/token`
and `@sauce/router`, and the way it compiles a program for a chain. **Compiler and engines** appears
when a component moved, and says for each one what the release changes for someone using that SDK
release: pairing, the compiler's JavaScript API, what a cook can notice of the engines, Pot
addresses, the Kitchen's fee and Router, and Solana accounts. Breaking changes outside the language
close an entry, under **Also breaking**.

Up to 0.99.6, a program compiled through the SDK could not carry type annotations (see 0.99.7).
The examples for those releases that use annotations compile with the compiler the release ships,
which the SDK exports as `@eco-incorp/sauce/compiler`.

## Unreleased

Same compiler and engines as 1.3.1.

### SauceScript

- **Removed** (EVM): Ronin (chain id 2020), shut down on 2026-12-21, and with it the `Ronin`
  chain name. A program can no longer be compiled for it.

**Also breaking:** the package root no longer exports `Ronin`, and the `sauce` command and the MCP
server no longer accept `ronin` or `2020` as a chain.

## SDK 1.3.1 — 2026-12-28

Compiler 2.6.5, v12-evm 1.5.2, kitchen-evm 1.5.2, v12-svm 1.4.1 and kitchen-svm 1.1.0. Same compiler
and engines as 1.3.0.

### SauceScript

- **Changed (Solana): a Crema swap returns `0` having moved nothing, because Crema's program has
  switched off swaps.** Since its upgrade on 2026-12-28 Crema takes withdrawals only and refuses
  every swap, and with SDK 1.3.0 and earlier that failure takes the whole cook with it.
  `Crema.CLMM.swap` and `@sauce/router`'s `crema`, `cremaStopped` and `cremaAtLimit` now skip the
  pool without calling Crema, so a cook that names other pools too trades at those. A program that
  names Crema compiles as before, and a pool's key still finds its pool. `cremaAtLimit` no longer
  reverts for a wrong pair, a limit of `0` or a floor past 64 bits: it returns `0` there too.
  `cremaCpi` and `cremaData` write Crema's own instruction as before, and Crema refuses it. A program
  compiled before this release still sends its Crema swaps, and one that reaches Crema reverts the
  whole cook; compile it again with this release to get the skip.

### The `sauce` command and the MCP server

- **Fixed (Solana): a Meteora DLMM swap no longer skips the cook's other swaps by estimate.** A
  cook with a DLMM swap budgets its other swaps without that swap's worst-case ceiling, so a
  concentrated-liquidity swap beside one trades, to its stop where its whole walk would not fit.
  Only if the cook runs out of compute units do the swaps tighten, and the reserved plan, which
  reserves the DLMM swap's ceiling and skips the swaps the ceiling crowds out, is tried once a
  tightened plan fails. Two DLMM swaps behave the same way. `sauce tx` emits the first plan that
  passes simulation, or the first plan unchecked when it cannot simulate or none passes. Where the
  reserved plan has the same stops and fits the cap, nothing is simulated and `tx` emits the ranked
  plan. `sauce simulate` always simulates the plan, and `sauce run` always simulates the cook before
  it sends it.

- **Fixed (Solana): `sauce run` stops before it sets anything up when a cook runs out of compute
  units in simulation and then reverts for another reason with less to spend.** It went on to the
  setup before, and the cook was refused only afterwards. If an account the cook needs is still to
  be created, `run` goes on as before: it creates the account, simulates the cook, and sends it
  only if that passes.

- **Fixed: `sauce sign` and the MCP signing tools refuse a cook for an engine the chain lacks, when
  they read the chain.** A cook on a Private Pot named an engine with no code on the chain, which
  `sauce tx` refuses. `sign` went on in each of its three forms without checking that code: with a
  signer it signed the typed data, with a signature it built the cook for that signature, and with
  neither it printed the typed data alone. With an endpoint, each form now refuses before it signs,
  builds or prints anything, and names the engine. Without one, `sign` does not read the chain, so
  it cannot see that code: each form works as before, and an endpoint gives the check.
- **Changed: a signature over typed data an earlier SDK printed for a Private Pot with a fixed
  Router minted on an earlier Router no longer matches.** The typed data names the engine, and the
  engine a cook names changed (see the SDK entry below). Calldata already encoded is unaffected.
  Typed data printed by an older SDK for such a Pot and signed outside does not match after the
  upgrade: sign again, or encode the cook with `encodeCookSigned` and the engine that was signed.
  `sauce sign --signature` refuses it, and where the owner is known (an endpoint, or `--owner`) it
  names the engine this cook uses.

- **Changed (Solana): `sauce pools` and `sauce_pools` list every Crema pool among the skipped
  ones, with the reason, `Crema has switched off swaps`.** `sauce simulate` and `sauce run` say the
  same of a Crema pool a program names, and leave its share of the compute units to the cook's
  other swaps, as `sauce tx` does. In JSON, and from the MCP tools, that pool's entry in
  `computeStops` has the reason as `why`. A loop over a Crema pool whose count is not written out
  leaves the other pools' stops as they are.

### The testing kit

- **Changed (Solana): in the testing kit, a cook with a Meteora DLMM swap budgets its other swaps
  too, and can run out of compute units.** The kit does not retry with less, unlike `sauce run`;
  such a cook fails with a reason that says it ran out of compute units.

### SDK

- **Changed (EVM): a fixed-Router or Shared Pot cooks on the installed engine, as every Pot of the
  current Kitchen does.** Until now `potEngine`, the `sauce` command and the MCP server named the
  engine built for the Router a fixed-Router or Shared Pot was minted with: one minted on
  kitchen-evm 1.4.0's or 1.5.0's Router cooked on engine 1.4.0 or 1.5.0. Engine 1.5.2 cooks those
  Pots too, so they now name it, as a dynamic Pot always did. This is for anyone who names an engine
  for a cook or reads `potEngine`. No Pot moves, and a signed cook already signed is unaffected: its
  signature names the engine it runs on, and that engine still runs the Pot. Someone who wants the
  old engine still names it: a cook takes its engine as an argument, so pass the earlier release's
  engine address (1.4.0's is `v12ReleaseSet("2.6.3")["v12-evm"].engine`).
  `sauce pot list` prints the engine a cook on the Pot names now; its JSON, and `sauce_pot_list`,
  give each record as it was written. Neither the choice of a cook's engine nor engine 1.5.2 checks
  which Router a fixed-Router or Shared Pot has: whoever relies on one reads `router()` on the Pot.
- **Changed (`@eco-incorp/sauce/svm`):** `SvmProgramStops` gains `dlmmUnreserved`, the Meteora DLMM
  swaps whose units the first plan leaves out of its budget. `svmProgramStops` leaves the DLMM
  ceiling out of that first plan, so a concentrated-liquidity swap beside a DLMM swap is budgeted
  rather than skipped; the reserved plan still reserves it. It also gains `floor`, the units the cook
  costs with every swap skipped.
- **Now refused (`@eco-incorp/sauce/svm`): an account that is not the venue's pool.** A
  `fetchPoolConfig` or exported pool reader that reads the account at the pool address you name
  refuses it when the venue's program does not own it, before decoding its data. The error names
  the pool, its owner and the program expected. Before, an account anyone had created with a pool's
  layout was quoted as that venue's pool. The owner is the one your account loader reports, so it
  has to report the real one: a placeholder owner, in a test for example, is refused.
- **Fixed (`@eco-incorp/sauce/svm`): the Hylo mint quote follows what Hylo pays.** Hylo mints hyUSD
  at par, one for one less its mint fee, while USDC is inside its price band. `hylo.referenceQuote`
  and the quote a program computes multiplied by the lower end of the oracle's price instead: 0.03%
  too low at the price measured on mainnet, and it could be too high with USDC above par. They give par less the
  fee now, and `0` outside the price band, past the oracle's confidence tolerance, for a fee whose
  unit is not the one Hylo uses, and where hyUSD's supply, or the virtual supply Hylo keeps beside
  it, would pass 64 bits. A paused pair and a stale oracle are still for `hyloGate` to refuse, not
  the quote. `hyloMintOut` is the payout alone, with none of those checks. In both directions the
  oracle's confidence is compared as Hylo compares it, rounded down.

## SDK 1.3.0 — 2026-12-22

Compiler 2.6.5, v12-evm 1.5.2, kitchen-evm 1.5.2, v12-svm 1.4.1 and kitchen-svm 1.1.0. New since
1.2.1: compiler 2.6.5 (from 2.6.4), and v12-evm 1.5.2 and kitchen-evm 1.5.2 (both from 1.5.0). The
Solana releases are unchanged.

### SauceScript

- **Now refused (EVM): an empty tuple in `abi.encode` or in an `abi.decode` shape.** `abi.encode({})`,
  `abi.encode([{}])` and `abi.decode(data, ["{}"])` compiled before, though an empty tuple has no ABI
  encoding. The error is
  `an empty tuple is not supported as an ABI type; a tuple must have at least one field`.
- **Now refused (EVM and Solana): importing a contract ABI in which a function takes or returns a
  tuple with no fields.** The error names the file, the function and the type. An empty tuple the
  program keeps to itself still compiles.

### The `sauce` command and the MCP server

- **Fixed (Solana): `sauce tx` budgets a cook's swaps in rank order.** A swap the cook cannot
  afford beside higher-ranked swaps is held to the skip stop. It costs a few checks instead of
  keeping its full reservation while trading nothing. Higher-ranked swaps can fill where they
  were skipped before, and a lower-ranked swap may stop sooner. A pool already past its price
  limit or with nothing to trade at its price is held to the skip stop too: it cannot start an
  unbudgeted swap if its price moves before the cook lands. A Crema swap is reserved its
  tick-array scan. `sauce simulate`, `sauce run` and the MCP server's tools use the same budget.
  Where even the least the swaps cost leaves no units to share, the command says so and holds no
  swap. A Phoenix order that matches many resting orders can cost more than its estimate.
  When the ranked plan reverts for a reason other than compute, the command can use the per-swap
  reservation instead if it passes simulation. Both plans are simulated on one snapshot of the
  cook's accounts with the same setup facts, read once. `sauce tx` says when it could not check.
  The comparison does not install the local simulator.

  The router costs and sizes from 1.2.1 are unchanged. In a test cook that mixes Crema and Orca
  swaps near the compute cap, each `cremaAtLimit` call cost 4,124 more compute units than on 1.2.0
  and each `crema` swap 1,432 fewer; in a cook with one swap, `crema` and `cremaStopped` cost 1,434
  to 1,535 fewer and `cremaAtLimit` 1,552 to 1,574 more. A program that mixes Crema with another
  concentrated-liquidity venue at a price is 632 bytes larger, and one that calls only Crema, or
  Crema with Phoenix, 29 bytes. Simulate a cook near the 1,400,000-unit cap before sending it.

- **Changed (Solana):** RPC and release-check errors during a swap-budget simulation now stop
  `sauce run` instead of becoming a note. They can also stop `sauce tx` and `sauce_tx` when those
  commands simulate the two plans. If only the local simulator is unavailable, `run` can still use
  the cluster's simulation before sending; `sauce tx` and `sauce_tx` can return an unchecked
  estimate.

### SDK

- **Added (`@eco-incorp/sauce/svm`):** `svmAllocateStops`, with `SvmStopSite` and `SvmAllocation`;
  `svmSwapRouterUnits`; and the reservations `SVM_SWAP_PINNED`, `SVM_SWAP_UNHELD`,
  `SVM_SWAP_UNHELD_DLMM` and `SVM_CREMA_SWAP_FIXED`. `SvmProgramStops` gains `pinned`, its
  `unbounded` gains `least`, and `SvmComputeStop` gains `idle`. `routes.CompiledSauceProgram` gains
  `unheldRuns`, one entry per Phoenix or Meteora DLMM swap site: its account derivation and run
  count, or `null` when the program supplies the loop count at run time.
- **Fixed (`@eco-incorp/sauce/svm`):** `raydiumLaunchlab.fetchPoolConfig` derives the platform and
  creator fee vaults with the program's seeds, so LaunchLab swaps built from it work after
  LaunchLab's 2026-12-21 program upgrade.
- **Fixed (`@eco-incorp/sauce/svm`):** `hylo.fetchPoolConfig` reads the Hylo exchange account at its
  new 639-byte size (`HYLO_ACCOUNT_SIZE`, 511 before); it refused every account on mainnet after
  Hylo's on-chain migration grew it, and now refuses one of the old size. Its redeem follows the
  upgraded program: `hyloRedeemOut` charges the redeem fee and pays at par inside the oracle's par
  band, `hyloRedeemCapacity` is the largest input, never above a u64, whose payout fits what the USDC
  vault holds above its reserve floor, the pair's virtual stablecoin supply and the hyUSD mint's
  supply, and whose fee fits the room left in the hyUSD fee vault (the last two match
  sauce-recipes; the program has not
  been measured to refuse at them), and the quote is 0 outside the
  par band, past the oracle's confidence tolerance and above the capacity, where
  `hylo.referenceQuote` quoted the capacity's payout. The state the two redeem helpers take now also
  carries the pair's redeem fee, par band, confidence tolerance and reserve floor, and the hyUSD
  mint's supply and the hyUSD fee vault's balance. On the live state neither new bound applies, so
  no quote moves.

### The testing kit

- **Changed (Solana):** `SolanaTestChain.run` and `simulate` budget swaps in the same order as the
  command and reserve compute for each Phoenix and Meteora DLMM swap. Near the compute cap, a
  cook may hold or skip different pools than it did in 1.2.1.

### Compiler and engines

- **Compiler 2.6.4 → 2.6.5:** refuses empty ABI tuples (see SauceScript above).
- **v12-evm 1.5.0 → 1.5.2:** validates `TRY` return boundaries and uses CREATE3 provenance
  authentication.
- **kitchen-evm 1.5.0 → 1.5.2:** keeps Pot addresses and `setRouter(address)`. On new dynamic Pots,
  the setter only accepts the Kitchen's current Router. Older fixed-Router and Shared Pots keep
  their release's engine.

## SDK 1.2.1 — 2026-12-11

Compiler 2.6.4, v12-evm 1.5.0, kitchen-evm 1.5.0, v12-svm 1.4.1 and kitchen-svm 1.1.0. Same compiler
and engines as 1.2.0.

### SauceScript

- **Fixed (Solana): `Crema.CLMM.swap` and `@sauce/router`'s `crema`, `cremaStopped` and
  `cremaAtLimit` trade on a pool that keeps its pair higher key first.** A Crema pool keeps its two
  tokens in the order it was created in, so its token A is not always the lower key. On 14 of
  mainnet's 27 Crema pools, 6 of them live, USDT/USDC among them, it is the higher one. The swap took
  the direction from the keys, so on such a pool paying token B (USDC at USDT/USDC) failed the whole
  cook, with the engine's `Overflow` (custom program error 51); paying token A (USDT) returned `0`
  having moved nothing; and `cremaAtLimit` reverted `pool is not the pair`. The direction, the price
  and the limit now follow the pool's own order: paying token A lowers the price, and the price is
  token B per token A. A pool that keeps its pair by key, SOL/USDC among them, trades as it did. A
  Crema swap's slot also holds only the tick arrays the pool's map marks now. It was padded with
  arrays that exist but that the map does not mark, which Crema refuses (`InvalidTickArrayAccount`),
  so a Crema swap built from it failed at USDT/USDC whichever way it traded. A direction whose map
  marks no tick array is a slot of the System program in its three places, and its swap is skipped,
  returning `0` having moved nothing.
- **Fixed (Solana): `cremaAtLimit` refuses a limit of `0` and a floor past 64 bits whatever its
  window holds.** On 1.2.0 a limit of `0` reached Crema's program, which refuses it and fails the
  whole transaction without a reason. It reverts `Crema takes no zero limit` itself now, before it
  looks at the window, as it does a limit past 128 bits, and a floor past 64 bits reverts
  `minOut past 64 bits` there too, so both are refused even where the pool is idle or its window has
  no room. What it skips first, no input and a paused pool, is skipped as before.
- **Fixed (Solana): `crema` and `cremaStopped` skip a pool whose slot the price has left.** Paying
  a pool's token A, a slot whose last tick array starts above the pool's price (liquidity opened
  below it, or a price that fell through the slot's arrays between building and landing) failed the
  whole cook with the engine's `Overflow` (custom program error 51), where the other direction
  returned `0`. It returns `0` having moved nothing.
- **Changed (Solana): `crema` and `cremaStopped` read a pool's price, liquidity and fee before its
  tick array.** A pool that cannot trade for what it alone shows (its price already at or past the
  limit, no liquidity, an input too small to buy a unit) returns `0` before the router reads the
  slot's last tick array, up to 64 reads of about 3,200 to 3,500 compute units each, and a pool that
  is not the pair is refused even where its window has no room. A Crema pool that cannot trade no
  longer meets the deep tick's checks either.
- **Fixed (Solana): paying a pool's token A, the last unit can cost a hair more than
  `priceLimit`; the documentation said it never did.** The router rounds the roots of the limit
  down, which keeps it inside the exact one paying token B and can move it past the exact one
  paying token A, by a few steps of the pool's Q64.64 square-root price. It is the same on every
  concentrated-liquidity venue. The reference, the guides and the skills now say where the limit can
  be passed. No code changed.

### The `sauce` command and the MCP server

- **Fixed (Solana): `sauce pools` and the MCP `sauce_pools` list a Crema pool that keeps its pair
  higher key first.** They asked Crema's program for the pair in key order alone, so USDT/USDC was
  missing from the listing. They ask both orders now, price each side by the pool's own order, and
  give the pool's slot the tick arrays its map marks.
- **Not changed (Solana): `sauce tx` budgets compute as on 1.2.0, while Crema's router costs change.**
  `sauce tx` charges a Crema swap what it charges every venue's. Crema's router reads the slot's
  last tick array before it swaps, a position at a time, up to 64 positions of about 3,200 to 3,500
  compute units each, so a plan near the compute cap can run out of compute, as on 1.2.0. Reserving
  that cost needs `sauce tx` to budget swaps in rank order, which this release does not do. Only the
  budgeting is unchanged. In a test cook that mixes Crema and Orca swaps near the compute cap, each
  `cremaAtLimit` call cost 4,124 more compute units than on 1.2.0 and each `crema` swap 1,432 fewer;
  in a cook with one swap, `crema` and `cremaStopped` cost 1,434 to 1,535 fewer and `cremaAtLimit`
  1,552 to 1,574 more. A program that mixes Crema with another concentrated-liquidity venue at a
  price is 632 bytes larger, and one that calls only Crema, or Crema with Phoenix, 29 bytes. A
  program close to the cook's 1,400,000 compute units can land on 1.2.0 and fail on 1.2.1, so re-run
  `sauce simulate` before sending it. `sauce simulate` and `sauce run` measure each cook's own
  units.

## SDK 1.2.0 — 2026-11-24

Compiler 2.6.4, v12-evm 1.5.0, kitchen-evm 1.5.0, v12-svm 1.4.1 and kitchen-svm 1.1.0. New since
1.1.0: compiler 2.6.4 (from 2.6.3), and kitchen-evm 1.5.0 and v12-evm 1.5.0 (both from 1.4.0): a
Router that also answers HyperSwap V3's swap callback, and the engine built for it. v12-svm and
kitchen-svm are the releases 1.1.0 pinned; what moved for them is that the SDK now uses them.

SDK 1.1.0 pinned these releases but kept every default on the ones before: engine 1.3.0, CREATE2
Pot addresses and Solana engine 1.4.0. On 2026-11-20, before 1.1.0 was published, every observed
EVM chain with the Kitchen switched to kitchen-evm 1.4.0, which places new Pots by CREATE3. So with
1.1.0, and with 1.0.0:

- online, `sauce pot`, `sauce tx` and `sauce simulate` for an owner with no Pot refused, and told
  you to upgrade to a newer SDK that did not exist yet;
- offline and unsigned, `sauce pot` and `sauce tx`, and in TypeScript `v12PredictPot(owner)`,
  gave a CREATE2 address where no Pot can ever be deployed. A cook sent there succeeds, runs
  nothing and leaves its value at that address, and tokens sent there are lost;
- Pots of the new Kitchen were not recognised: `sauce pot import` refused them,
  `checkSignedCookPot` said they predate signed cooks, and `potRouterUpdate` proposed the new
  Router for old Pots.

1.2.0 fixes this. Every new Pot, prediction and default is the release the chains run: the Kitchen
and its new Router and engine on EVM chains, engine 1.4.1 for new Pots on Solana. A Pot you already have
keeps working: a kitchen-evm 1.3.0 Pot cooks on engine 1.3.0; a Solana Pot of v12-svm 1.4.0 cooks
on 1.4.0, a new one on 1.4.1, and a Pot of v12-svm 1.2.0 or 1.3.0 (on 2026-11-22, at slot
472365757, the only created Pots on mainnet-beta were 1.3.0's) cooks on the installed engine, as
earlier SDKs cooked every Pot: inside the program `ctx.self()` is that engine, so a check that the
Pot's owner is `ctx.self()` fails, and so does a write to the Pot's storage. If you funded an
address that 1.0.0 or 1.1.0 predicted and no Pot was ever deployed there, see
[Upgrading](guides/upgrading.md#moving-to-sdk-120).

### SauceScript

- **Changed (EVM): `abi.decode` cuts a dirty `"Address"` to its low 160 bits and reads a dirty
  `"bool"` as true, instead of reverting.** With SDK 1.1.0 a decode reverted where it ran on a
  `"bool"` word other than `0` or `1`, or an `"Address"` word with a bit set above its low 160,
  whether or not the program read it. Now an `"Address"` field (a single field, or a field of a
  `{…}` record at any depth, a record that is an array's element included) is its word's low 160
  bits, and reading a `"bool"` field or a `"bool[]"` element gives `1` for any nonzero word, as
  before 1.1.0. An element of an `"Address[]"` (also `"Address[][]"` or `"{Address[]}"`) is still
  checked as in 1.1.0: a dirty one reverts where the decode runs, and a `try` block that runs the
  decode catches it. A decoded value passed on whole (`abi.encode(decoded)`, `return decoded;`, a
  `bool[]` or record given whole to a contract call, a record a closure captures in its
  `parcel.args`) carries each word as it arrived. To refuse a dirty word, decode it as `"Uint256"`
  and check it (`require(word >> 160 == 0)`). Entry parameters and a contract call's `bool`,
  `address` and fixed-bytes answers are checked as in 1.1.0.
- **Changed (EVM): a swap at a HyperSwap V3 pool pays the pool.** `@sauce/router`'s `uniswapV3`
  (and the `uniswapV3Swap` action) on a Pot whose Router is this release's: HyperSwap V3's pools
  call back `hyperswapV3SwapCallback`, which no earlier Router answers, so the swap reverted and
  `tryUniswapV3` returned 0. A Pot minted before its chain's switch keeps the Router it has; a
  Pot minted after starts on the new one.

### Compiler and engines

- **Compiler 2.6.3 → 2.6.4:** pairs with v12-evm 1.5.0 and kitchen-evm 1.5.0 (2.6.3's were 1.4.0)
  and the same Solana releases as 2.6.3. Its programs run on v12-evm 1.5.0 and v12-svm 1.4.1, and
  on v12-evm 1.4.0, v12-evm 1.3.0 and v12-svm 1.4.0 for Pots of those
  releases. It changes how an EVM `abi.decode` reads `"bool"` and `"Address"` leaves (see
  SauceScript above) and drops what checking them cost: about 13 to 17 bytes and about a thousand
  gas a leaf, read or not. The compiler measured a WETH-to-USDC swap cook on Ethereum whose program
  decodes 14 `"Address"` leaves: 2,802 bytes became 2,620, and 360,994 gas became 347,527. A
  program whose `abi.decode` reads no `"bool"` or `"Address"` compiles to the bytes 2.6.3 gave it:
  every example and recipe this package ships does, the 426-byte settlement program included (same
  hash). The compiler's JavaScript API is unchanged.
- **kitchen-evm 1.4.0 → 1.5.0 (now the default; SDK 1.1.0's defaults were 1.3.0):** New Pots are
  CREATE3 (1.4.0's change, described under 1.1.0), and start on a new Router that also answers
  HyperSwap V3's swap callback, `hyperswapV3SwapCallback`. The Kitchen, its implementation and the
  Pot are 1.4.0's, so no Pot address moves. A Pot minted before its chain's switch keeps the Router
  it has: a dynamic Pot until its owner changes it, a fixed-Router or Shared Pot for good. On a
  fixed-Router or Shared Pot that already exists with the 1.4.0 Router,
  `Kitchen.deployPot(owner, salt, true)` and `deploySharedPot(salt)` now revert
  `OccupiedPotMismatch()`: check code before deploying.
- **v12-evm 1.4.0 → 1.5.0 (now the default; 1.1.0's was 1.3.0):** Engine 1.4.0, built for the new
  Router. An engine runs a fixed-Router or Shared Pot only when it was built for that Pot's Router,
  so the SDK cooks those Pots minted on the 1.4.0 Router on engine 1.4.0, and every other
  new-Kitchen Pot on 1.5.0. It refuses a kitchen-evm 1.3.0 Pot, and engine 1.3.0 refuses a 1.4.0
  Pot, so the SDK names the engine of the Pot it cooks on. Compiler 2.6.4's output runs on all
  three, and on v12-evm 1.3.0 for kitchen-evm 1.3.0 Pots (`alsoRunsOn` in its row) with no
  recompile. That Pot keeps engine 1.3.0's behaviour, which is not engine 1.4.0's: signature checks
  now require a complete `ecrecover` reply and the exact ERC-1271 return word, and newly allocated
  memory is cleared after reuse, so a fresh array does not expose values from an earlier caught
  call. A program that relies on either should run on a Pot of the current release, which needs
  another salt (`--salt <label>`).
- **v12-svm 1.4.1 (now the default):** The engine a Solana Pot that does not exist yet is created
  under and cooked on. A Solana Pot's address does not depend on the engine, and the Kitchen binds
  no engine to a Pot: a cook that names another release's engine runs, and the chain refuses
  neither, unlike on EVM, where an engine refuses another release's Pots. So the SDK chooses the
  engine from the Pot's owner program, where that engine runs this compiler's output, and takes
  none from anywhere its release table does not hold, a plan's cursor included. Compiler 2.6.4's
  output also runs on v12-svm 1.4.0 (`alsoRunsOn`), so a Pot made under 1.4.0 keeps cooking on
  1.4.0. Pots of v12-svm 1.2.0 and 1.3.0 do not run it: they cook on 1.4.1, and the command says
  so with each cook.

### The `sauce` command and the MCP server

- **Changed (EVM): `--owner` and `--wallet` mean the Pot that is there.** Online, an owner who
  already has a deployed Pot at that salt from an earlier release whose engine runs this SDK's
  programs (today kitchen-evm 1.3.0's) cooks on that Pot, through its own engine. The command says
  it is an earlier release's Pot and that a Pot of the current release needs another salt. When
  several are deployed, the oldest release's wins: anyone may deploy a Pot for any owner, so a
  newer one deployed by someone else never displaces a funded older one. With no such Pot, the
  owner's Pot is the current release's CREATE3 one. Offline the chain cannot say, and the Pot
  store is no stand-in for it, since it also keeps Pots that landed on a fork or another network
  with the chain's id: the owner's Pot is the CREATE3 one, with a note that an earlier Pot cannot
  be seen offline. Where the store records an earlier release's Pot for that chain, owner and
  salt, `sauce tx` (with `--fund` or `--value` too), `sauce sign` (`--cancel` too) and the MCP
  `sauce_tx` and `sauce_signed_cook` refuse before they build anything, naming the record's
  file, its transaction and block hash and both addresses, until `--pot <address>` names one or
  an endpoint is given; `sauce pot --offline` and `sauce_pot` show both and build nothing.
- **Changed (EVM): `--pot <address>` names its own engine.** Online, the engine is the one of the
  release that made the Pot, and the command says so. Offline, it comes from the Pot store's
  record of that Pot when the record is the Pot's own (its chain and Pot are the ones named, and
  it is filed under its Pot's name; any other record is ignored, with a note naming its file, and
  a record that cannot be read is a note too); with no record it is the installed engine, with a note. A
  cook on the wrong engine reverts whole, so no funds are stranded.
- **Changed (EVM): a fixed-Router or Shared Pot cooks on the engine built for its Router.** The
  Router is fixed when the Pot is minted, and an engine runs such a Pot only if it was built for
  it, so online the command reads the Pot's `router()` and names that engine, and `sauce pot
import` records it with its release in the Pot store. Offline, a record's engine decides only
  for a fixed-Router or Shared Pot, and only when it is one of the family's; a dynamic Pot cooks on
  the installed engine, offline as online, whatever an earlier SDK's record names. A fixed-Router
  or Shared Pot whose Router no release this SDK knows built an engine for is refused, naming the
  Router.
- **Added (EVM): `sauce pot` and the MCP `sauce_pot` say which Router a deployed Pot runs.** The
  result carries `router`, and where it is not the Router this chain's Kitchen now gives new Pots,
  a note says that a pool calling back a name only the newer Router answers (HyperSwap V3's
  `hyperswapV3SwapCallback` is one) cannot pay that Pot.
- **Changed: `sauce pot` and `sauce pot list` know every release.** `sauce pot` says which engine
  cooks the Pot and lists an owner's deployed Pot of an earlier release; `sauce pot import`
  records a kitchen-evm 1.4.0 Pot, which it refused before ("no release this sauce knows minted
  it"). A record of a 1.4.0 Pot carries the Pot proxy's and the profile's hashes and its engine,
  and a record SDK 1.1.0 wrote for one is identified when read.
- **Changed: `sauce verify` takes cooks on the engines the installed row's `alsoRunsOn` lists**
  (v12-evm 1.3.0 and v12-svm 1.4.0 today), as well as the installed release's own.
- **Changed (EVM): a wallet whose policy names only its earlier-release Pot signs for it.**
  `sauce sign` checks the policy's gate, chains and limits before it reads anything, and the
  policy's `to` once it knows which Pot signs, so a Pot guessed first is no longer refused.
- **Changed (Solana): a cook goes to the engine that owns its Pot, where that engine runs this
  compiler's output.** New Pots are created under v12-svm 1.4.1. A Pot of v12-svm 1.2.0 or 1.3.0,
  whose engines do not run it, is cooked on the installed engine, as below. The local copy a
  simulation runs in loads each program with the code its cluster is shown to run, held to the
  release's digest, and refuses rather than run other code.
- **Solana: which Pot addresses are cooked.** A Pot owned by an engine that runs this compiler's
  output (v12-svm 1.4.1, and 1.4.0 through `alsoRunsOn`) cooks on that engine. A Pot of v12-svm 1.2.0
  or 1.3.0 cooks on the installed engine, where `ctx.self()` is not the Pot's owner, a check of the
  Pot's account owner against it fails and the Pot's storage cannot be written; the command says so
  with each cook. An address with no account at it, or only lamports (the System Program's, no
  data), is a Pot no engine owns yet: it is cooked as it is, on the installed engine, and nothing
  creates it, as SDK 1.1.0 did. `sauce pot` and the MCP `sauce_pot` report it as not created, with
  a note, and `sauce pot --deploy` creates it (the Kitchen's `create_pot` tops up the rent). An
  account owned by a program this SDK does not know as an engine (a later release's, say) is
  refused, naming the owner.
- **Changed (Solana): `sauce pot` and the MCP `sauce_pot` say which engine a cook names and which
  owns the Pot.** `engine` is the engine a cook on the Pot names, as on an EVM chain: the engine that
  owns the Pot's account where that engine runs this SDK's programs, else the installed one (SDK
  1.1.0 always gave the installed one). The new `ownerEngine` is the engine that owns the account,
  whether or not cooks name it. Where the account's owner is a program this SDK does not know as an
  engine, no cook is built on it, so the result has no `engine`, and the new `ownerProgram` names
  that program. An address no engine owns yet has neither `ownerEngine` nor `ownerProgram`, and its
  `engine` is the installed one, as for any Pot not created yet.
- **Solana: a cook that stops, and a plan resumed from its cursor, say what the Pot is.** The note
  on a Pot of v12-svm 1.2.0 or 1.3.0 (cooked on the installed engine, so a check that the Pot's
  owner is `ctx.self()` fails) and on an address that holds only lamports came with the result of
  a cook that was sent. It now also comes with the error of a `sauce run` that stops before its
  cook is sent (a setup transaction that failed, a wait, a cook that would fail its simulation,
  an endpoint that did not simulate it), with every step of a plan, so `sauce send --cursor` and
  the MCP `sauce_send` and `sauce_wallet_send` say it, and in a tool's error result, after the
  message. A plan made while the Pot was missing, whose address was funded since, says that its
  step that creates the Pot is dropped.

### SDK

- **Changed: `v12PredictPot(owner, salt?)` predicts the current release's Pot, CREATE3.** It
  predicted CREATE2 by default before. `{ compiler }` is optional now, and the compiler of an
  earlier row predicts that release's Pot, where it threw before. `{ routerFixed: true }` and the
  zero owner (a Shared Pot) are as before.
- **Changed: `v12ReleaseSet()` is the installed compiler's own row, the SDK's defaults.**
  `v12DeployedReleaseSet()` and `v12OptInReleaseSet()` stay, kept for compatibility, and return the
  same row. A row's `deployedCompiler` is gone: a row's own releases are its defaults.
- **Added: `engineRunsCompiler(target, engine, compiler?)`.** An engine runs a compiler's output
  when that compiler's row names it or lists its version in `alsoRunsOn`; `assertEngineRunsCompiler`
  reads it, so `v12Pot.encodeCook` with engine 1.3.0 and compiler 2.6.4 passes.
- **Changed: `v12PotDerivation()` gains `scheme`, `potProxyInitCodeHash`, `potProfileHash` and
  `fixedRouter`.** Its `initCodeHash` is what the Kitchen's `potInitCodeHash()` reports, the hash of
  the Pot's creation code. From kitchen-evm 1.4.0 (`scheme: "create3"`) CREATE2 under it is not a
  Pot's address and funds sent there are lost: use `v12PredictPot`. `V12EngineGate.json` and
  `V12Deployments.json` gain the same fields.
- **Changed: `checkSignedCookPot` takes a Private Pot of kitchen-evm 1.3.0 or 1.4.0** and refuses
  an earlier one by its release's version. `potRouterUpdate` proposes the Router this release pins,
  and only for a Pot of the current release whose Kitchen names that Router: it returns nothing for
  a Pot of an earlier release, a fixed-Router or Shared Pot, or a Kitchen that names another
  Router, and still throws for an address no known release derives.
- **Added: `potEngine(client, pot)`** in `/evm/engine`: the engine a cook on that Pot must name,
  which for a fixed-Router or Shared Pot is the one built for its Router.
- `v12RouterAddress()` and `v12PotDerivation().fixedRouter` are the new Router.
- The release files SDK 1.1.0 shipped as opt-in artifacts under `sdk/dist/artifacts/releases/2.6.3/`
  still ship there, unchanged. They are kitchen-evm 1.4.0's and v12-evm 1.4.0's, which the SDK still
  cooks fixed-Router and Shared Pots on. This release's own raw files ship beside them under
  `releases/2.6.4/`.

### Fixed

- `potParameters` is gone from `v12KitchenAbi`: the live Kitchen reverts on it. The kitchen-evm 1.4.0
  Kitchen's errors, the Pot's five-argument constructor and `WrongDeployer` are in the ABIs.
- `sauce inspect` names the Pot of a three-argument `deployPot` and of `deploySharedPot`.

### The testing kit

- **Fixed: on a fork of a chain that runs kitchen-evm 1.4.0, the kit uses the live stack.** SDK
  1.1.0's kit deployed kitchen-evm 1.3.0's stack over it. The kit now finds the stack it pins live
  (every contract has code, the Kitchen reports the Pot hash and the Router, and a Pot is placed
  where `v12PredictPot` says) and deploys nothing over it.
- **Changed: a test account's Pot is the release's CREATE3 address**, as `v12PredictPot` gives it.
- **Changed: on a fork of a chain whose Kitchen still hands out the 1.4.0 Router, the kit deploys
  the new Router and engine and switches the Kitchen to them**, as the release's own rollout does.
- **Changed (Solana):** the kit's bank loads the packaged engine and Kitchen only when the cluster
  is shown to run them, and cooks a Pot on the engine that owns it where that engine runs this
  compiler's output, else on the installed engine, as the command does; `SolanaCookResult.engine`
  says which. The engine has a mainnet and a devnet build, which read different chain ids, so a
  recording now names the build it was made on and its digest, and a replay runs exactly that
  build: a package whose build has another digest refuses the replay, and a recording from before
  recordings named a build was made on mainnet's and replays on it.

## SDK 1.1.0 — 2026-11-20

Compiler 2.6.3, v12-evm 1.4.0, kitchen-evm 1.4.0, v12-svm 1.4.1 and kitchen-svm 1.1.0. New since
1.0.0: compiler 2.6.3 (from 2.6.1), and v12-evm 1.4.0, kitchen-evm 1.4.0 and v12-svm 1.4.1 as
opt-in artifacts. The network defaults keep v12-evm 1.3.0, kitchen-evm 1.3.0, v12-svm 1.4.0 and
kitchen-svm 1.1.0. The defaults were wrong on the day it shipped: see SDK 1.2.0.

The SDK uses compiler 2.6.3 from the 2.6 maintenance line. Classes and Anchor IDL/Borsh
support from the compiler's main line are not included.

The SDK includes the EVM engine and Kitchen/Router 1.4.0, SVM engine 1.4.1, and unchanged
SVM Kitchen 1.1.0 as opt-in release artifacts under `sdk/dist/artifacts/releases/2.6.3/`.
Network defaults still use the prior documented deployments. Existing CREATE2 Pots retain
their bindings; the CREATE3 artifacts do not change where the CLI predicts or sends by default.
Use [`v12PredictPot(owner, salt, { compiler: "2.6.3", routerFixed: true })`](api/routes.md#fixed-router-shared-and-earlier-releases-pots)
to predict an opt-in fixed-Router Pot. The same helper predicts mutable-Router and shared
CREATE3 Pots. Omitting the release selection still uses CREATE2.

`v12ReleaseSet()` with no argument still returns the release the network defaults come from, as
before. The installed compiler's own, opt-in row is `v12OptInReleaseSet()`, or
`v12ReleaseSet(compiler)` with that compiler's version.

### SauceScript

- **Changed (EVM): `.gas(n)` caps the call it is written on.** When that call's receiver made an
  external call of its own in the same expression (a contract call or a raw `evm.*` call), as in
  `({ quote: C.at(a).quote(), pool: C.at(p) }).pool.swap(amount).gas(n)`, the cap went on the
  receiver's call (`quote()` there) and the call written ran with all the gas left, whether or not
  its result was read. The cap is now on the call written. The receiver's call runs with no cap, so
  a cap tuned for it now bounds the call written, which can run out of it, and a receiver call that
  must stay bounded needs its own `.gas()`:
  `({ quote: C.at(a).quote().gas(50000), pool: C.at(p) }).pool.swap(amount).gas(n)`. A cap
  expression that makes calls now runs after the receiver and the arguments, in source order. A
  receiver bound to a name first, one read from another call's answer
  (`C.at(C.at(a).pool()).swap(amount)`) and an argument that makes a call were not affected.
- **Now refused (EVM): a `.gas()` on something that is not a call.** It used to cap a call that ran
  before it. Each of these is now refused (`.gas()` must follow a contract call, `evm.call`,
  `evm.static` or `evm.delegate`): a cast of a field that sits beside a call in its object literal
  (`Uint256(({ x: C.at(a).one(), v: n }).v).gas(n)`); a member selected from an object literal whose
  other members make calls
  (`Uint256(({ first: C.at(a).one(), later: C.at(b).one() }).first).gas(n)` capped the first call
  and ran the next one uncapped); and a cast of a right shift whose right side is not a constant
  (`Uint256(C.at(a).one() >> C.at(b).one()).gas(n)`, and a shift by a run-time local, by an
  expression or by a `const` bound to an expression). Put the cap on the calls themselves. A cast
  of a call, or of a call shifted by a literal (`Uint256(C.at(a).one()).gas(n)`), still caps that
  call.
- **Changed (EVM): a contract call's dirty `bool`, `address` or fixed-bytes answer reverts when it
  is read.** A declared `bool` output that is anything but `0` or `1`, an `address` output with any
  bit set above its low 160, and a `bytesN` (N below 32) or `function` output with any bit set below
  its top N bytes (24 for a `function`) now revert, as Solidity's own ABI decoder does. Before, a
  `bool` was passed on as the callee sent it (an answer of `2` made `flag + 1` 3), an `address` was
  cut to its low 160 bits (`2^160 + 0xbeef` read as `0xbeef`, an account the callee never named; an
  element of an `address[]` kept the whole word) and a `bytesN` dropped whatever sat below its top
  bytes. The `bool` and `address` check covers a single output, a field of a tuple or a struct and
  an element of an array, and reading any part of a result checks all of it; a fixed-bytes value is
  read only as a method's sole output. The check is made where the call is decoded, so a `try` that
  holds the call catches the revert, and one that only reads a result made outside it does not. A
  result nothing reads is still not decoded or checked, and a `bytes32` fills its slot, so it has
  nothing to check.
- **Changed (both): `abi.decode` and entry parameters reject a dirty `bool` or `address` word.** A
  decoded `"bool"` read as `1` for any nonzero word, and a `bool` entry parameter was narrowed to
  `1` the same way; a decoded `"Address"` was masked to its low 20 bytes (`2^160 + 0xbeef` read as
  `0xbeef`), and an `Address` entry parameter passed on whatever the caller sent. Each now reverts
  on a `bool` word that is not `0` or `1` and an `Address` word with a bit set above its low 160.
  On an EVM chain `abi.decode` checks a `"bool"` or `"Address"` that is a single field, a field of
  a `{…}` tuple at any depth or an element of a `"bool[]"` or `"Address[]"`, and checks the whole
  decoded value where it is decoded, whether or not any part is read. A statement `.catch()` on an
  authored decode, `abi.decode(evm.call(…), […]).catch(() => { … });`, keeps only the call and
  decodes nothing. An entry parameter is checked before the body runs, at the top level and inside
  an array or a struct parameter, an `interface` the module declares included. A `bool` entry
  parameter is checked on Solana too, where an `Address` is a public key and is not checked. On an
  EVM chain an `Address` field of an `interface` the module imports is not checked either: declare
  the interface in the module, or spell the type inline. SDK 1.2.0 takes the `abi.decode` half
  back, but for an `"Address"` that is an array's element.
- **Now refused (EVM): a `.catch(() => { return n; })` on a `bool` call whose fallback `n` is not
  `0` or `1`.** It compiled and answered `n` when the call failed, a value a `bool` never holds. The
  error is
  ``the `.catch()` fallback must be a constant scalar that fits the declared ABI result width``.
  An `address` call's fallback already had to fit in 160 bits, and a fixed-bytes call's its width;
  both still do. A fallback replaces only a call that failed: a call that succeeded with a dirty
  answer reverts rather than taking it.
- **Added (EVM): more `.catch()`, `try` and `.gas()` forms compile.** A statement
  `.catch(() => { … })`, or a `try` around nothing but the call, on a call whose one declared output
  is an integer narrower than 256 bits (a `uint8` or an `int8`, alone, in a struct or in an array),
  or whose several outputs include one (`getReserves()`), was refused and now compiles: the result is
  discarded and the handler runs only when the call reverts. So does a statement
  `.catch(() => { … })` on a call that is the one member of an object literal, a `uint256` output
  included. A `.gas()` now compiles on a receiver whose own call already has one, and on a receiver
  whose first step is a computed `.at()` address (`({ p: C.at(a + 1) }).p.w().gas(n)`).
- **Added** (EVM): **every protocol namespace carries its contract's full verified ABI.** A registry
  ABI was the few functions a program was expected to call; it is now every function the contract's
  deployments declare in their verified source and dispatch, and every event and error their code
  carries: 9,307 functions over 240 contracts and interfaces, from 744 over 232, with 2,359 events
  (from 2) and 1,573 errors (from 11). A program calls a recorded contract's other functions by name,
  its own reads and admin functions included (`AaveV3.Pool.getReserveAToken(USDC)`,
  `BalancerV2.Vault.queryBatchSwap(…)`, `MorphoBlue.Morpho.idToMarketParams(id)`), with no ABI
  file of its own. Only what the SDK cannot expose is left out, such as the second of two overloads
  that take the same number of arguments or a name the SDK reads as its own; each protocol's
  reference page lists what its ABIs leave out. A name that gained overloads keeps the ones it had
  first, so a lookup without an argument count is unchanged: `selectorOf(router, "execute")` is
  still `0x3593564c` beside the new `execute(bytes,bytes[])`, and `AaveV3.Pool`'s `supply` still the
  four-argument one beside the L2 `supply(bytes32)`.
- **Added** (EVM): **new contracts.** `AaveV3.PoolAddressesProvider`, an address only before, has
  its ABI; `AaveV3.Oracle` is new, and so are the `AaveV3.AToken` and `AaveV3.VariableDebtToken`
  interfaces, `CompoundV3.CometRewards`, the `MorphoBlue.Oracle` interface and the `Pendle.Market`
  and `Pendle.SY` interfaces. A program calls their methods on what a function returns:
  `AaveV3.PoolAddressesProvider.getPriceOracle().getAssetPrice(USDC)`, or
  `AaveV3.Pool.getReserveVariableDebtToken(USDC)` held in a `const` and its `approveDelegation`
  called.
- **Now refused** (EVM): **a function the chain's own deployment does not run.** Deployments of one
  contract can run different releases, and the registry records which functions each one's code
  dispatches. A call to one the chain's deployment does not run is refused when the program
  compiles, naming the chains that run it, where it used to compile. Calls that compiled before
  and are refused now: `Cbeth.CbETH.exchangeRate` on Base,
  `Lifi.LiFiDiamond.startBridgeTokensViaAcrossV4` on Gnosis, Fantom and Avalanche, and
  `Paraswap.AugustusV5.simpleSwap` on Base. The message: "`Cbeth.CbETH.exchangeRate(…)`:
  `exchangeRate` is in cbeth.CbETH's ABI, but its deployment on base does not run it (as
  declared); it is on: ethereum." Each protocol's reference page lists what each deployment does
  not run. Only a namespace call is refused: an explicit twin import, or a contract a caller
  gives, is the registry's ABI for the contract (the functions its reference page lists, and none
  of those it lists as left out), with the same entries on every chain and nothing withheld for
  one chain's deployment.
- **Added** (EVM): **a function is called by its signature.** A namespace contract's function is
  called by its canonical signature, its name and parameter types with a tuple's in parentheses
  and no names or spaces:
  `Permit2.Permit2["permitTransferFrom(((address,uint256)[],uint256,uint256),(address,uint256)[],address,bytes)"](permit, transfers, owner, signature)`,
  chain-qualified (`Base.Permit2.Permit2["…"](…)`), on a `const` holding the contract, after
  `.at(address)`, or on an interface in the same expression (`Beefy.Vault(vault)["available()"]()`).
  It compiles to the same program as the call by name, and it reaches what a call by name cannot:
  the 21 overloads that take as many arguments as the one an ABI keeps (Permit2's batch `permit`,
  `permitTransferFrom` and `permitWitnessTransferFrom`, Uniswap V4's `extsload(bytes32[])`, …) and
  the 2 functions whose name an accessor keeps (Beefy's `Vault.available()`, ENS's
  `BaseRegistrar.available(uint256)`). Each protocol's reference page lists them under each ABI with
  their spelling; the ABI's twin import does not carry them. A call by name to one of them is
  refused, naming the spelling ("It is called by its signature:
  `Ens.BaseRegistrar["available(uint256)"](…)`."). A signature the contract does not have is
  refused, naming the nearest five ("`permitTransferFrom(uint256)` is not the signature of a
  function of permit2.Permit2 (15 functions; nearest: …)"), and so is one the chain's deployment
  does not run ("`getPool(address,address,uint24)` is a function of
  aerodrome-slipstream.CLFactory, called by its signature, but its deployment on base does not run
  it (as declared); it is on: arc."). Through a protocol's default contract (`Permit2["…"](…)`) or
  on a bound interface held in a `const`, a call by signature is refused.
- **Changed** (EVM): **a function the chain's deployment declares otherwise is called as it
  declares it.** Where a chain's deployment runs a function with the ABI's arguments and other
  outputs or mutability, a program compiled for that chain calls it as that deployment's verified
  source declares it. `Cbeth.CbETH.mint` on Base no longer decodes a `bool` that Base's deployment
  does not return, and `CompoundV3.CometRewards.rewardConfig` returns three fields on Ethereum and
  Polygon, where reading `multiplier` fails to compile ("`multiplier` is not a field of this tuple
  — its named fields are `token`, `rescaleFactor`, `shouldUpscale`"), and four elsewhere. The ABI,
  its twin and the TypeScript types keep the ABI's declaration; a TypeScript call made on such a
  chain decodes the deployment's, and its `toSauceScript()` is refused. Each protocol's reference
  page lists these per deployment.
- **Changed**: a method a contract does not have is refused with a shorter list. A contract with
  more than six methods is listed by its count and the five names nearest the one written:
  "`getPol` is not in uniswap-v3.Factory's vendored ABI (7 known methods; nearest: getPool,
  createPool, owner, setOwner, parameters). Did you mean `getPool`?". One with six or fewer still
  lists every method ("known methods: price").

### Compiler and engines

- **Compiler 2.6.1 → 2.6.3:** The SauceScript bullets above describe the changed gas caps, ABI
  checks, refusals and forms that now compile. Recompiling adds checks, bytes and gas/CU cost;
  already-compiled programs are unchanged. Recompiled EVM settlement programs are now 426 bytes,
  not the historical 410 bytes shipped in SDK 0.99.16–1.0.0. Default verifiers do not recognize the
  other version: validators fail with `TOKENS_OFFSET`, and observer helpers can return `null`
  silently. Upgrade verifiers to accept both explicit `{ hash, bytes }` pins **before** moving
  producers. See [settlement migration](guides/verification.md#compiler-upgrades-and-historical-pins).
  Bare package imports now resolve per importer; an ambient package uses the entry program's
  mapping, not a dependency's mapping for the same name. The SDK still refuses a bare `pot` if
  that ambient package exports `pot`.
- **v12-evm 1.3.0 → 1.4.0 (opt-in):** The engine authenticates the CREATE3 Pot profile and must
  be selected with its matching Kitchen and Router; keep the old engine for existing CREATE2
  Pots. Signature checks now require a complete `ecrecover` reply and the exact ERC-1271 return
  word. Newly allocated memory is cleared after reuse, so a fresh array does not expose values
  from an earlier caught call. The network defaults do not select this engine.
- **kitchen-evm 1.3.0 → 1.4.0 (opt-in):** New private, fixed-Router and shared Pots use CREATE3;
  existing CREATE2 Pots keep their addresses and bindings. Before funding a prediction or
  upgrading a Kitchen, follow the [CREATE3 checks](api/routes.md#fixed-router-shared-and-earlier-releases-pots),
  including deploying any funded but undeployed CREATE2 Pot first. The old constructor-only
  `potParameters()` method is removed. The Router preserves a V3 or Maverick V2 leg's spend
  receipt and an outer flash callback's authorization when the pool runs another leg. The
  network defaults keep the prior Kitchen and Router.
- **v12-svm 1.4.0 → 1.4.1 (opt-in):** Instruction decoding is cheaper per cook; the instruction
  format, account order and opcode semantics are unchanged. The Solana Kitchen remains 1.1.0,
  and network defaults keep engine 1.4.0.

### The `sauce` command and the MCP server

- **Added: `sauce units` turns an amount in whole tokens into the smallest unit a program's `main`
  takes, and back.** `sauce units --chain base 1.5 USDC` prints `1500000`, the integer `--args`
  takes; `1500000n USDC` goes the other way, with the trailing `n` that `--fund` uses for base
  units. The token is a symbol in any case, an address or a Solana mint, and its decimals come from
  the registries the compile reads, so the number is the one the program sees on that chain; a
  token the chain has no symbol for is named by its address or mint with `--decimals`. An amount
  that would need rounding (a nonzero digit past the token's decimals) is refused, never rounded,
  and a bare integer at or above 10^decimals (`1500000 USDC`) is read as whole tokens, with the
  note `--fund` gives.
  `--json` prints one object. The MCP server has it as `sauce_units`.
- **Added: `sauce where <file>` lists the chains a SauceScript program compiles on.** It compiles
  the file for every chain Sauce knows, the same compile `sauce compile` runs, reading no chain and
  needing no key; an actions document is refused, and `sauce compile <file> --chain <slug>`
  compiles those. It lists each chain the program compiles on with its size, then the chains it
  does not compile on, grouped by the first reason, most often a token or protocol that chain has
  no name for. `--chains base,ethereum` limits the run to the chains named, `--supported` keeps the
  chains transactions are built and sent on, `--source-dir` works as it does for `sauce compile`,
  and `--json` prints each chain's result.
- **Changed: `sauce globals --json` lists methods only for the namespace or interface `--protocol`
  names**, as the text output does. Every other contract and interface keeps its name, address and
  the rest. On Base the whole listing was 1.6 MB, most of it methods, and is now 49 KB; on Ethereum
  it was 3.0 MB and is now 191 KB. `sauce_globals` drops an interface's methods the same way unless
  `protocol` names it, as it already dropped a contract's: 33 KB on Base, from 322 KB.

### The agent skills and the manual

- **Changed**: the examples call every contract the registry records through its namespace. The
  ABI files beside the Aave V3, Compound III, Morpho Blue, Pendle, Uniswap V3 position, Balancer
  V2 batch swap and TWAP examples are gone; each program makes the same calls.
  `compound-repay.sauce.ts` no longer takes the CometRewards address as its first argument: it
  calls `CompoundV3.CometRewards`. `sauce-script`'s example of a program's own ABI is
  `nft-handover.sauce.ts`, for an ERC-721 collection, which no registry records.

### SDK

- **Moved import:** `createSauceSvmClient` is now imported from `@eco-incorp/sauce/svm/client`, not
  `@eco-incorp/sauce/svm`. Change value imports to
  `import { createSauceSvmClient } from "@eco-incorp/sauce/svm/client"`. `/svm` still re-exports the
  client's types (`SauceSvmClient`, `SauceSvmClientConfig`, `CookVia`, the `*Opts` types,
  `StagedBuffer`, `StagedArgs`, `EnsuredLookupTable`) as types only, so type imports need no change.
  This prevents a `/svm` import from loading Sauce's Kitchen client implementation, which constructs
  its own RPC clients when called; other barrel modules still load `@solana/kit` and its
  dependencies.

**Also breaking:** `createSauceSvmClient` is imported from `@eco-incorp/sauce/svm/client`, no longer
from `@eco-incorp/sauce/svm`; type imports from `/svm` are unchanged.

## SDK 1.0.0 — 2026-10-27

Compiler 2.6.1, v12-evm 1.3.0, kitchen-evm 1.3.0, v12-svm 1.4.0 and kitchen-svm 1.1.0, as 0.99.18:
nothing moves.

The first public release. Its code is 0.99.18's; only the version number changes.

## SDK 0.99.18 — 2026-10-27

Compiler 2.6.1, v12-evm 1.3.0, kitchen-evm 1.3.0, v12-svm 1.4.0 and kitchen-svm 1.1.0, as 0.99.17:
nothing moves.

- **Maintenance only:** test fixture fetchers require an explicit public-only `--rpc-config` for
  online setup; CI supplies it through the repository Actions variable `CHAIN_FIXTURE_RPC_CONFIG`.
  Offline replay and cache verification remain config-free; shipped runtime behavior is unchanged.
  Invalid materialized program files are removed and repaired from a verified raw cache when
  available, otherwise fetched and checked against the same pin. Offline setup refuses any missing
  or invalid program without a verified cache entry; missing programs are never skipped.
  Hylo and its stability-pool test programs were re-read after their mainnet upgrades and held
  to the unchanged real-execution vectors before their fixture pins were refreshed.

### SauceScript

- **Fixed (Solana): the refusal of `Solana.self.<member>` names a spelling that compiles.** It
  suggested `pot.<member>` whatever the member, so `Solana.self.lamports` suggested `pot.lamports`,
  which does not compile, and `Solana.self.owner` suggested `pot.owner`, the Pot's owner rather than
  the program that owns its account. Now `Solana.self.lamports` names `pot.balance`,
  `Solana.self.owner` names `Account(pot.address).owner`, a member the Pot's account or balances
  have (`address`, `dataLen`, `signer()`, `writable()`, `balance`, a token) or a scalar method of
  its key (`toBytesBe`, `toBytesLe`) keeps its name, and any other names `pot`.
- **Fixed: a compile error's message is plain text.** The compiler sets its report's headlines in
  bold with ANSI escapes, whatever the terminal, and they reached every `error.message` (and
  `stack`) from `compileSauceProgram`, `compileSauceRoute` and `@eco-incorp/sauce/compiler`'s
  `compile`, and so logs, JSON and MCP results. The SDK now takes them out where it calls the
  compiler; the words and `diagnostics` are the compiler's, and the error thrown is the compiler's
  own whatever a host's `Error.prepareStackTrace` makes of its `stack`.

### The `sauce` command and the MCP server

- **Fixed: `sauce sign --cancel` refuses an owner of the zero address**, as `sauce sign` and
  `sauce pot` do, and so does `sauce_signed_cook` with `cancel`. It printed an `invalidateNonces`
  for a Pot that cannot exist: no Kitchen call deploys a private Pot of the zero address, and a
  Shared Pot, which has no owner, runs no signed cook and refuses every cancellation.
- **Fixed: the note on a plan whose cook would revert no longer says to fund the Pot's address
  before it is deployed.** `sauce tx` and `sauce_tx` said "Fund the Pot first (its address takes
  tokens before it is deployed)". A Kitchen upgrade that changes the Pot's code moves the Pot's
  address, and what was sent to the old one stays where no Pot is ever deployed. When the plan
  deploys the Pot and moves nothing into it, the note now says to deploy it first, with
  `sauce pot --deploy` or `sauce run --fund`, which deploys before it funds; when the plan funds it
  too, to fund the Pot and build the plan again. With an endpoint, `--fund` plans the transfer after
  the Pot's deployment; offline, the plan has no deployment step. A plan that deploys the Pot with
  no `--fund` said to send its transactions in order, then fund the Pot: after the cook. It now says
  to send the deployment, fund the Pot, then send the cook (or plan with `--fund`). `sauce sign`'s
  warning that a Pot with no code cannot pay the Kitchen's fee now says to send `deployPot` before
  funding it. The README, the quick start (which now deploys the Pot with `sauce pot --deploy`
  before sending it USDC), the guides, `sauce run --help` and the `sauce-cli` skill no longer say to
  send tokens to a Pot's address before it exists, or that a Pot is never deployed by hand.
- **Fixed: `sauce tx --fund ETH:<amount>` with no token to fund carries the amount in the cook's
  value.** A plan that was the cook alone (no transfer and no deployment to plan) took the Kitchen's
  fee as its value and dropped the native amount, so the cook ran without it.
- **Fixed: `sauce mcp --http` starts its RPC guard again after a start that failed.** The guard's
  loopback forwarder kept its first start, failed or not, so one failure to listen made every later
  tool call given an `rpcUrl` fail until the server was restarted.

### The registry

- **Added** (EVM testnets): **CCTP and Circle Gateway on Arc Testnet, Base Sepolia and Ethereum
  Sepolia.** A program compiled for one of them names `Cctp.TokenMessenger`,
  `CircleGateway.GatewayWallet` and `CircleGateway.GatewayMinter`, which resolve to Circle's
  testnet contracts there, not the mainnet ones: TokenMessengerV2
  `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA`, GatewayWallet
  `0x0077777d7EBA4688BDeF3E311b846F25870A19B9` and GatewayMinter
  `0x0022222ABE238Cc2C7Bb1f21003F0a260052475B`, at the same address on all three. Each chain's
  CCTP domain is its mainnet's (Arc Testnet 26, Base Sepolia 6, Ethereum Sepolia 0), and the
  chain pages list it. The `cctpBridge` action takes `"Cctp.TokenMessenger"` on them too. Every
  address is Circle's own, pinned by on-chain evidence like every registry row. Solana Devnet is
  not covered: the SDK has no Solana path for CCTP or Gateway.
- **Fixed** (EVM): four bridge templates no longer name `ctx.msgSender()` as a refund or authority
  address. That is the Pot's owner only when the owner sends the cook; under a signed cook it is
  whoever submitted it. Stargate's `bridge` and LayerZero's `sendMessage` refund the excess fee to
  the Pot, and deBridge's `bridge` gives the Pot the order's `givePatchAuthoritySrc` (its
  `orderAuthorityAddressDst` stays `receiver`, an address on the destination chain). The zkSync
  bridge's `depositETH` refunds L2 gas, and a failed deposit's value, to its `recipient`: zkSync
  aliases a refund recipient with code on L1, so the Pot would strand it at an L2 address nobody
  controls. The `sauce-protocols` documents say the same, and the `sauce-script` skill's Aave
  example keeps its aTokens in the Pot instead of crediting `ctx.msgSender()`.
- **Fixed** (EVM): LI.FI's `bridge` template refunds to the Pot. Its Across V4 deposit named
  `receiver`, the destination's recipient, as `refundAddress`, so a deposit no relayer filled by
  `fillDeadline` was refunded on the source chain to that address, which the Pot's owner may not
  control there (a contract or smart wallet deployed only on the destination). The refund now goes
  to the Pot that paid the deposit (`ctx.self()`). On a Shared Pot, which anyone may cook, a
  refund that lands there is anyone's: bridge from a Private Pot.
- **Fixed** (EVM): Across's `bridge` template deposits as the Pot. Its `depositV3` named
  `ctx.msgSender()` as the depositor, who is refunded a deposit no relayer fills and holds the
  speed-up authority: the owner in a direct cook, but whoever submitted a signed cook
  (`cookSigned`). The depositor is now the Pot (`ctx.self()`), as the actions document's
  `acrossBridge` already was. The Shared Pot caveat above applies.

### Actions documents

- **Fixed** (EVM): a split swap from `compileSplitSwap` starts its counters at zero in every cook.
  The program keeps each venue's slice count and running output in the Pot's transient storage,
  which lasts the whole transaction, not the cook, and it reset only the venues' marginal quotes. A
  second split cooked on the same Pot in the same transaction (a contract wallet's batch, or an
  owner's two signed cooks that someone else submits together) took the first one's counts as its
  own: it swapped more than its `amount` where the Pot held more, paying the extra output to its own
  sweep recipient, or reverted the transaction. Each cook now starts from zero and spends its own
  `amount`. The program costs about 850 gas more per candidate. A cook that finds more slices than
  its buckets reverts.
- **Fixed** (EVM): `compileSplitSwap` refuses a malformed `sweep.recipient`. The sweep was lowered
  as a transfer but never checked as one, so `"0x1"`, `"1"` or `"0"` was padded to an address
  (`0x…01`) that nobody holds a key to, and the swept output was burned. It now fails with
  `sweep.recipient: expected an address (0x + 40 hex digits) or "pot"`, as a `transfer` action does.
- **Fixed** (EVM): `acrossBridge` asks Across for the destination chain's token. The deposit's
  `outputToken`, the token a relayer sends on the destination, was the deposited token's own
  address, which is the destination's copy only where both chains share it: a USDC deposit from
  Ethereum to Optimism asked for a token at Ethereum's USDC address on Optimism rather than
  Optimism's USDC, so no relayer filled it and it was refunded after `fillDeadline`. The default is
  now the registry's token of the same symbol on `destChainId`, and a new optional `outputToken`
  gives another token's address there (Arbitrum's `USDT0` for Ethereum's `USDT`). The zero address,
  Across's old "equivalent token", is not an option: the SpokePool refuses it with
  `InvalidOutputToken`.
- **Fixed** (EVM): `balancerV3Swap` with `wethIsEth: true` pays a WETH input in native ETH. It
  called the Router with no value, so the Router, which takes the router's own WETH as ETH under
  that flag, reverted every such swap, whatever the Pot held. The program now asks the Router for
  its WETH (`getWeth()`) and sends the amount as the call's value when `tokenIn` is that token, and
  no value otherwise; the Router wraps exactly the amount. A WETH output is still paid to the Pot as
  ETH, and is the action's output. `wethIsEth: false` compiles to the same program as before.
- **Fixed** (EVM): an `aaveV3Withdraw` whose output a later action spends, or that saves it with
  `saveOutputAs`, withdraws to the Pot whatever its `recipient` says, as every swap, wrap and stake
  already did. Before, it paid its own `recipient` while the next action spent the same amount again
  from the Pot: a Pot holding that amount paid out twice, and one without it reverted. Recompile
  such documents; an `aaveV3Withdraw` nothing spends still pays its `recipient`.
- **Fixed** (EVM): an `ambientSwap` whose `inBaseQty` differs from `isBuy` is refused. That pairing
  is Ambient's exact-output swap: `amount` became what the Pot receives, and the dex pulled whatever
  input it needed, up to the allowance, so the Pot could spend more than the `amount` the action
  promises. Write `inBaseQty` equal to `isBuy` (`true`/`true` pays base, `false`/`false` pays quote),
  as every existing example does.

**Also breaking:**

- An `acrossBridge` is refused at its `outputToken` unless the registry lists its token on the
  program's chain and its output on `destChainId`, with the same decimals: the deposit asks for
  `amount - relayerFee` of the output in the input's units, which a token of other decimals would
  fill for dust (USDC to BNB Chain's 18-decimal USDC, which the registry does not list). With no
  `outputToken`, the output is the registry's token of the input's symbol on `destChainId`; a
  given `outputToken` is held to the same rule.
- An `acrossBridge` is also refused at its `outputToken` when `destChainId` is the program's own
  chain or a chain of the other kind (a mainnet deposit to a testnet, or the reverse), and when
  `outputToken` is the zero address: Across does not bridge between those, and its SpokePool
  refuses a zero output token with `InvalidOutputToken`.

### The SDK in TypeScript

- **Fixed:** a registry call (`read`, `simulate`, `write`) on a viem client created without a
  `chain` asks the node for the chain id again after a failed lookup. The first failure was kept as
  the client's answer, so one transient `eth_chainId` error made every later call on that client
  fail until the client was replaced. A lookup that succeeds is kept for `read` and `simulate`.
- **Fixed:** `write` on a client without a `chain` asks for the chain id before every write instead
  of trusting the first answer. A wallet client (`custom(window.ethereum)`) that switched network
  between two writes sent the second unchecked, because viem does not check a chainless client's
  chain when it sends. It is now refused with "the client is on chain N, but this call is …". One
  extra `eth_chainId` request per write.

### The testing kit

- **Fixed** (EVM): a live `fork()` keeps `rpcUrl` off anvil's command line. It passed the URL to
  anvil as `--fork-url`, so the URL, and any key in it, showed in the process list while the fork
  ran, and in the error a failed start quotes. A live fork now reads the endpoint through the proxy
  a recording uses, configured over its stdin, and anvil sees only that proxy's loopback URL.
- **Fixed** (EVM): an `rpcUrl` with credentials in it (`https://user:pass@host/…`) records. They go
  as a Basic `Authorization` header, which Node's `fetch` requires, and a live fork takes them the
  same way. Neither a URL the proxy cannot parse nor an endpoint's answer that echoes the header is
  ever quoted in its output or in a failed recording's error.
- **Fixed** (EVM): a live fork's requests go upstream once, as anvil sent them, so anvil's own
  timeout and retries apply, and its proxy exits with the process that started it.

**Also breaking:** a network fork (record or live) reaches its endpoint directly, never through
`HTTP_PROXY`/`HTTPS_PROXY`, and anvil sends its loopback hop to the kit's proxy through
`HTTP_PROXY` when that is set: set `NO_PROXY=127.0.0.1` for a test run behind a proxy.

**Also breaking:** a live EVM `fork()` takes an http(s) `rpcUrl` only, as recording always did; a
WebSocket (`ws://`, `wss://`) or IPC endpoint, which anvil's `--fork-url` took, is refused.

### Solana Testnet

- **Added** (Solana): **Solana Testnet** (`solana-testnet`, also `testnet`), a supported chain of
  its own, with the released engine and Kitchen deployed and zero execution fees, as on devnet.
  0.99.17 reached testnet only as `--chain solana` with a testnet endpoint; that still works.
  Testnet runs devnet's engine build, so a program compiled for it reads `chainId` as 1399811150,
  the same value `ctx.chainId()` returns there; 1399811151 is the SDK's key for the chain, which
  the command, the MCP server and the Pot store name it by and no program reads. Its one symbol is
  `WSOL`: Circle publishes no testnet USDC. Its endpoint must serve testnet, so a devnet endpoint
  given for it is refused, and a testnet endpoint for `solana-devnet`; `--chain solana` still takes
  an endpoint of any cluster. A Pot recorded under `solana` on testnet lists under
  `solana-testnet`. Solscan links name the cluster, and the Solana venues are mainnet's, so a venue
  name is refused on it. The built-in public endpoint is Solana's own, which is slow to read
  accounts (up to a minute for one request), so the command waits up to 120 s for each of its
  answers where every other endpoint gets 8 s: a simulation with no `--rpc-url` takes a minute or
  two there. A send still gives 8 s to the accounts it reads only to report what it moved, since
  a blockhash lives about a minute; past that it sends without that report.
- The chain pages and the agent skills mark Solana Testnet as a testnet, and every message naming
  the supported chains names it after the mainnets.

### Skills

- **Fixed: a `priceLimit` of `0` on Solana is not "no limit".** `sauce-swaps` said a zero limit
  leaves `minOut` the only bound on both targets. That holds on an EVM chain. On Solana, a swap at a
  price with a `priceLimit` of `0` fails the cook paying the lower-key token (dividing by zero; on
  Phoenix, paying the base), and otherwise skips the pool, returning `0` having moved nothing, which
  `minOut` does not catch. Only the `…AtLimit` forms read `0` as the pool's own bound.
- **Added**: example programs for Uniswap V3 exact-output swaps, a multi-hop path, and opening and
  managing a position (adding only to a position the Pot owns); Aave V3 credit delegation;
  Compound III borrow and repay; Morpho Blue borrow and repay; Pendle PT and YT trades, and minting
  and redeeming; and a Balancer V2 batch swap and flash cycle. They are in `sauce-swaps` and
  `sauce-protocols`, and each runs on Ethereum's state.
- **Removed**: the examples ported from protocols' Solidity examples, and the guide that compared
  them.

### Solana venues in TypeScript

- **Fixed** (Solana): a Crema swap built from a slot (`Crema.CLMM.swap(Crema.CLMM.pool(…), …)`) on a
  pool with one or two readable tick arrays carried three, so the router sent three and Crema
  refused the unmarked ones: the transaction failed and its fee was lost. The slot now ends its
  tick arrays with the System program after the last readable one, which the router reads as "pass
  no more". Pools with three readable arrays are unchanged.
- **Fixed** (Solana): the Orca legacy token swap and SPL Token Swap fork adapters' quote fragment
  returns 0 for a pool whose floor quotient `rsIn * rsOut / (rsIn + netIn)` is 0. The program's
  `checked_ceil_div` fails on that case, but the fragment gave a positive quote, so a swap scored
  from it was sent with `min_out` 1 and aborted on-chain, burning the fee. `referenceQuote`
  already refused it.
- **Fixed** (Solana): the Huma adapter now checks the pool's status everywhere, not only in
  `referenceQuote`. `fetchPoolConfig` refuses a pool that is not On, so a route drops it, and the
  quote it emits reads the live status byte and quotes `0` unless the pool is On. Before, a pool
  switched Off was still quoted, and the deposit or withdrawal built for it failed on chain, costing
  the transaction fee.
- **Fixed** (Solana): Denali's swap passes the event authority and the program, which its upgraded
  program requires. Denali's program was upgraded at slot 454,575,418 to take Anchor's event-CPI
  accounts after the swap's twelve: the event authority (`3uT9abA5xgW3a499E4Qq5b19Dhy7jMmWFBEkcrW4twXd`,
  the program's `["__event_authority"]` PDA), then the program itself, both read-only. With only the
  twelve, the program fails before it moves anything (`AccountNotEnoughKeys`). `@sauce/router`'s
  `denali` now takes a slot of seven, `[program, pool, vaultA, vaultB, oracle, globalConfig,
eventAuthority]`, and passes both. `routerSvmAccountOrder("denali", …)` ends with
  `eventAuthority` and `program`, which a list for `denaliCpi` or `denaliData` must carry. The
  address is exported as `DENALI_EVENT_AUTHORITY` from `@eco-incorp/sauce/svm`. The instruction data
  is unchanged.

- **Fixed** (Solana): `fetchInvariantPoolConfig`'s Y→X window takes every initialized tick the
  swap crosses. Walking up, it resumed the search one tick spacing past the tick it had found, and
  the search itself starts one spacing above where it is resumed, so a tick right next to a found
  one was skipped (ticks 1, 2 and 3 gave the window 1 and 3). A Y→X swap that crossed the skipped
  tick lacked its account, and Invariant's program failed it. The X→Y window was right.

### SauceScript

- **Fixed** (Solana): a loop over pool keys is written out whatever sits between `pool` and its
  parenthesis. `Orca.Whirlpool.pool (USDC, WSOL, spacing)` or `pool/* … */(…)` skipped the
  unrolling, because a text check looked for the exact characters `.pool(`, so the key stayed a
  variable and the compile failed with a pool-key error. Writing `.pool(` unspaced still worked.

### License

- **Changed: the package is licensed under the Eco, Inc. Proprietary License 1.1**, which replaces
  the Eco, Inc. Proprietary License 1.0 for every version published, earlier ones included. It
  separates the SDK Components (the SDK, the command, the MCP server, the agent skills, the
  documentation, the examples and the interface definitions of the compiler, the engines and the
  Kitchens) from the Core Components (the compiler, the engines, the Kitchens and the contracts
  themselves), and its Additional Use Grant lets you use, modify and distribute the SDK
  Components, and run and redistribute unmodified Core Components, solely to create, compile,
  test, simulate and execute programs for use with the Authorized Contracts: the contracts Eco,
  Inc. publishes at docs.eco.com or in the package's [deployments reference](reference/deployments.md),
  and every Pot. Annex A names the files of the package that are Core Components.
  [LICENSE.md](../LICENSE.md) is the license itself.
- **Added: `THIRD_PARTY_NOTICES.md`** lists the third-party code, math and interface definitions
  the package carries, with each one's source, license and copyright holder, and the license
  texts. The Hylo venue's quote module, a transliteration of Hylo's SDK, carries the Mozilla
  Public License 2.0 notice that license requires, and the package ships its source,
  `sdk/src/svm/venues/hylo/index.ts`.
- **Changed: the Solana venue modules' third-party sources are attributed, and DLMM, HumidiFi
  and Manifest helpers are rewritten from specifications.** `THIRD_PARTY_NOTICES.md` adds the
  sources of the Meteora DBC and DAMM v2, Crema, Jupiter Perps, Bonkswap, Carrot and Mercurial
  modules, each under its license, and the venue files' comments name them. The DLMM bin math
  (shared by Meteora DLMM and Saros DLMM), HumidiFi's swap-data encoding and Manifest's order-book
  walk are new implementations written from specifications, with the same results.

## SDK 0.99.17 — 2026-10-27

Compiler 2.6.1, v12-evm 1.3.0, kitchen-evm 1.3.0, v12-svm 1.4.0 and kitchen-svm 1.1.0. The engines
and Kitchens are 0.99.16's; only the compiler moves. Recompile programs. The
[upgrade guide](guides/upgrading.md#solanas-accounts-are-account-and-potowner) walks through
Solana's new account spellings.

### SauceScript

- **Breaking (Solana): an account a program writes where it uses it is `Account`'s, and the Pot's
  owner is `pot.owner`.** One spelling each, with no alias:

  | Before                                                                                                  | Now                                    | The account                                 |
  | ------------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------- |
  | `Solana.account(key)`                                                                                   | `Account(key)`                         | the account at a key                        |
  | `Solana.pda(program, [seeds])`                                                                          | `Account.pda(program, [seeds])`        | the address `program` derives for the seeds |
  | `Solana.systemProgram`, `.tokenProgram`, `.token2022Program`, `.associatedTokenProgram`, `.memoProgram` | `Account.systemProgram` and the others | the program                                 |
  | `Solana.owner`                                                                                          | `pot.owner`                            | the Pot's owner, who signs the cook         |

  Each new spelling compiles to the accounts, checks and bytes its old one did. The old spellings
  no longer compile, on any chain and in code a test rules out too, and each error names the new
  one:
  `` `Solana.owner`: the Pot's owner is `pot.owner` (`pot.owner.address`, its key; `pot.owner.signer()`) ``.
  `Solana` names the chain and holds no account. `Account` stays the type of an account `main`
  takes (`Account<Writable>`). `pot.owner` names no Pot: a program that reads it and not `pot`
  derives its accounts from `authority`, as one that read `Solana.owner` did. A program that
  declares its own `Account` or `pot` owns the name where its declaration is in scope, `pot.owner`
  with `pot`, and so does a compile whose `defines` or `contracts` give one. `USDC.accountOf(holder)`,
  `USDC.mint`, `USDC.tokenProgram`, `.writable()`, `.signer()`, `pot` and every `--account` value
  are unchanged.

- **Changed (both): `pot.owner` is the Pot's owner.** 0.99.16 refused it on Solana, and a compile for
  an EVM chain failed on it. On Solana it is the owner's account, above; on an EVM chain it is the
  address the Pot's `owner()` returns (the zero address on a Shared Pot, which has no owner), read
  where the program reads it, `pot.owner.balance` its native coin and `pot.owner.USDC` its USDC.
  Any other account's `.owner` is still the program that owns it: on Solana the Pot's is
  `Account(pot.address).owner`, and `Account(pot)` and `Account(pot.address)` compile to the Pot's
  own account.
  On EVM, using a native symbol instead of `.balance` names `pot.owner.balance` in the error,
  including through TypeScript type wrappers.
- **Now refused (EVM): `Account(…)`.** Accounts are Solana's: a program compiled for an EVM chain
  that writes `Account(key)`, `Account.pda(…)` or `Account.<program>` is refused at the name. Code a
  test of a name rules out may write them, for a Solana chain to compile. `Account` as a type is
  unchanged.
- **Now refused (both): a write to a member of the Pot** (`pot.owner = x`, `pot.balance += 1`,
  `pot[0] = 1`): a member of the Pot is read, never written. A program's own `pot` is its own to
  write.
- **Now refused (Solana): an `Account` only an `ambient` module exports**, read with no import, as
  such a `pot` is: the module's value would stand in for the account factory. On an EVM chain it is
  the caller's value.
- **Changed (both): a retired spelling's refusal names a binding in the way.** Where the program
  declares its own `pot` or `Account` there, or the compile binds one, the refusal says that what it
  names would read that binding, and to rename it first.
- **Changed (both): the editor types.** `Account` is declared as a value beside the type, and
  `pot.owner` as the Pot's owner's account; `Solana`, like every chain, has no account member, so
  an editor shows a retired spelling as an error.

Compiler 2.6.1 fixes five cases where a program compiled, ran, and gave a wrong value or skipped
an effect, with no error. Two of the fixes refuse code that used to compile:

- **Fixed** (EVM): A storage, transient-storage, balance or code read inside a loop that changes
  it was computed once, before the loop, when optimizing (the default), so the optimized and
  unoptimized programs gave different answers. The read now runs on every iteration.
- **Fixed** (both): Taking one element of an array literal on the spot, as in
  `[chargeFee(), 7][1]`, skipped the calls in the other elements, and so their writes. When an
  element writes, the elements taken away now run, in source order, so an earlier read cannot move
  past a later write. A literal none of whose elements writes compiles as before, and an element
  there that can only revert (a division by zero, an index out of range) is still skipped:
  `[1 / zero, 7][1]` gives 7. An element that can revert now runs, and reverts, when an element
  after it writes: `[1 / zero, 7, charge()][1]` reverts where it gave 7, while
  `[7, 1 / zero][0]` still gives 7.
- **Now refused** (EVM): A helper with no return-type annotation that returns an array or a signed
  integer from inside a `try`. It returned a raw word where the caller expected the value. The
  error is the one the same `return` gives outside a `try`: "returning an array of 3 × number from
  a function other than `main` needs a return-type annotation …", or "a helper returning a signed
  integer needs an explicit `: Int256` return annotation". Annotate the helper's return type.
- **Now refused** (EVM): `return`s in one `try` block that disagree in type, in `main` too: "this
  `try` block's `return`s disagree in type: … every `return` in it must agree, or the function
  needs a return-type annotation". Only the first was checked before.
- **Now refused** (EVM): A list of structs held in a local and passed to a contract call whose
  struct declares its fields in another order. The fields were encoded in the order written, so
  the contract received them swapped: "this argument's fields name `IFoo.f()`'s components (a, b)
  in another order, and it is not a literal written here, so there is nothing left to reorder …".
  Write the fields in the declared order where the value is built. A list written in the call
  itself is still reordered.
- **Fixed** (Solana): a venue name supplied by the caller, such as `Orca` in `defines` or an ambient
  module, stays the caller's value through venue lowering and pool-loop handling. An active member
  call on a scalar is refused instead of silently becoming an SDK swap, on mainnet and devnet.

The settlement program compiles to the same 410 bytes and hash as under 2.6.0, so its pin is
unchanged.

### The `sauce` command and the MCP server

- **Now refused** (EVM): a cook, a Pot deployment or a signed cook on a Pot not deployed yet that
  the deployed Kitchen does not put where the SDK predicts it. After the Kitchen's upgrade to
  kitchen-evm 1.3.0, SDK 0.99.15 still predicted the old Pot address. For an owner with no Pot yet,
  its cook went to an address with no code: it reported success, ran nothing, and the cook's value
  stayed at that address. Before anything is simulated, built or sent, `simulate`, `tx`, `run`,
  `sign`, `pot` and `pot --deploy`, and the MCP tools that call them, now read the Kitchen's own
  `predictPot(owner, salt)` and refuse a mismatch, naming both addresses: `the Kitchen … puts the Pot
of owner … and salt … at <its address>, but this SDK has it at <the SDK's>: this SDK does not match
the deployed Kitchen …`.
- **Now refused** (EVM): a cook on a deployed Pot of another release. The Pot's release is told from
  the chain as `sauce pot import` tells it: its owner, salt and Kitchen are read off it, and its
  address must be that Kitchen's CREATE2 under the Pot init-code hash of a release the SDK records.
  Compiler output pairs with an engine by exact version, so a Pot of another release cannot run the
  SDK's programs: `… is a Pot of compiler 2.5.0 (v12-evm 1.2.0, kitchen-evm 1.2.0), which
@eco-incorp/sauce 0.99.9 to 0.99.15 pair with …`. Code that no release the SDK records minted there
  is refused too. A Pot of the SDK's own release still cooks after the Kitchen moves on to other
  Pots, as in 0.99.16. Its code is not compared with the release's: a contract at a Pot's address
  that answers as the Pot would needs a dishonest endpoint (a fork, or an RPC that lies), and the
  guard trusts the endpoint as every read the command makes does.
- **Changed** (EVM): a refusal of a Pot says which release the deployed Kitchen mints, read from its
  `potInitCodeHash()`: the compiler, engine and Kitchen versions, and the SDK releases that pinned
  them in the table above; for a hash no release the SDK records, `the Kitchen is newer than this
SDK. Upgrade @eco-incorp/sauce (sauce update)`. It says where the SDK deploys the owner's Pot
  under its own release. Where the command keeps the Pot store (`~/.sauce/pots`, or `sauce mcp`
  over stdio), it lists the owner's other Pots on that chain, each with its release. The MCP server
  over HTTP keeps no store, and lists none.
- **Now refused** (EVM): the same checks run again at every send, for a cook and for each of the
  Kitchen's deployments (`sauce run`, `sauce pot --deploy`, `sauce send`, a wallet's send of what
  another step built). `deployPot(owner, salt)`, `deployPot(owner, salt, true)` and
  `deploySharedPot(salt)` are each held to the Kitchen's own prediction: `predictPot(owner, salt)`,
  `predictPot(owner, salt, true)` and `predictSharedPot(salt)`. A cook to an address with no code is
  refused there outright.
- **Now refused** (EVM): a plan with a step the checks refuse, before any of its steps is sent:
  `sauce send`'s transactions, a wallet's send of a plan (MCP `sauce_wallet_send`), and the
  transactions `sauce run` sends before its cook (the Pot's deployment, the approvals and transfers
  of `--fund`). Before, a transfer into the Pot could land and the cook after it be refused. The
  refusal names the transaction: `nothing was sent — transaction 2 of 2 (cook on Pot 0x…): …`. A cook
  on a Pot an earlier step deploys is taken, and that deployment is checked in its place; so is one
  the chain already has, while its Pot has no code, even when only a transfer follows, with no cook.
  `sauce send` then says what that deployment did and stops the rest: `not sent — because
transaction 1 of 2 (Kitchen.deployPot at 0x…) landed and left no Pot at 0x…, where this SDK expects
one: … Nothing after it was sent.` `run` checks the rest of its plan again before each transaction it
  sends first, since an answer at the terminal can take a while.
- **Now refused** (EVM): a Kitchen deployment whose calldata carries no owner and salt (no salt, for
  `deploySharedPot`), before anything is sent and naming the transaction (`Kitchen.deployPot's
calldata carries no owner and salt it can be read from …`), where the decoder's own error escaped or
  the call reached the chain. `sauce send` still reports what the chain already has of the batch.
- **Now refused** (EVM): a private Pot of owner zero. `deployPot` reverts for that owner, with or
  without `routerFixed`, and no Kitchen call puts code where its Pot would be, so a transfer into it
  would stay there. `sauce send` and a wallet's send refuse that deployment before any funding is
  sent. `pot`, `pot --deploy`, `tx`, `simulate`, `run` and `sign` for `--owner` the zero address,
  and the MCP `sauce_pot`, `sauce_tx`, `sauce_actions`, `sauce_simulate` and `sauce_signed_cook`,
  refuse it before anything is built, offline too, where 0.99.16 printed the deployment and a
  transfer into that address. The refusal names `deploySharedPot(salt)` for deploying an ownerless
  Shared Pot (`Kitchen.deployPot reverts for the owner 0x0…0: a Pot with no owner is a Shared Pot,
which Kitchen.deploySharedPot(salt) deploys …`), rather than reporting a release mismatch or
  letting funding land before the deployment reverts. Importing a Shared Pot is unchanged.
- **Changed** (EVM): on a chain where the released Kitchen has no code, `sign`, `send` and a wallet's
  send say `the released Kitchen … is not deployed on <chain>: this SDK's
cook cannot run there`, as `tx`, `simulate` and `run` already did, rather than that the SDK does
  not match the Kitchen.
- **Changed** (EVM): `sauce send` and a wallet's send wait, after a transaction that deploys a Pot,
  until the endpoint shows the Pot's code, as `sauce run` and `sauce pot --deploy` do, before the
  transaction after it is checked and sent. An endpoint behind the chain had the cook refused as
  going to an address with no code.
- **Changed** (EVM): `simulate` refuses rather than warns, because a simulation on the wrong
  address would report a cook that runs nothing. Offline, the deployed release cannot be checked:
  `tx`, `sign` and `pot` say so (`The Pot's address is NOT checked against the deployed Kitchen`).

### Testnets: Arc Testnet, Base Sepolia, Ethereum Sepolia and Solana Devnet

- **Added** (EVM): three testnets, where the release is deployed at its published addresses:
  **Arc Testnet** (`arc-testnet`, chain id 5042002), with Arc's model (USDC the native coin,
  behind the ERC-20 `USDC`, and the 20 gwei minimum base fee), **Base Sepolia**
  (`base-sepolia`, 84532), and **Ethereum Sepolia** (`sepolia`, 11155111). The `sauce` command
  and the MCP server build and send transactions on all three. Each has Circle's stablecoins by
  symbol (`USDC` on all three, `EURC` on Arc Testnet), and no protocol: a program there names
  tokens and the Sauce stack. Built-in public endpoints are included.
- **Added** (Solana): **Solana Devnet** (`solana-devnet`, 1399811150), a supported chain of its
  own, with the released engine and Kitchen deployed. A program compiled for it reads `chainId`
  as 1399811150, which the devnet engine reports, and its symbols are devnet's mints (`USDC`,
  `WSOL`). The Solana venues are mainnet's, so a venue name is refused on it.
- The released Solana engine and Kitchen are also deployed on **Solana testnet**, with zero
  execution fees on devnet and testnet. Testnet uses the same engine build and chain id
  1399811150 as devnet. Use `--chain solana --rpc-url <testnet-rpc-url>` and explicit
  testnet mint addresses. The endpoint does not change `solana`'s compile-time chain identity or
  mainnet token symbols; `ctx.chainId()` reads the running cluster's chain id. Local simulation
  selects the released engine build from the endpoint's cluster. There is no `solana-testnet` chain
  or testnet venue registry.
- The chain pages and the agent skills mark each testnet, and every message naming the supported
  chains names the testnets after the mainnets.

### The registry

- **Fixed** (EVM): three of the fifteen mixed-case addresses 0.99.16 rewrote with a valid checksum
  have no code, and a fourth is the wrong contract; the next entries fix them.
- **Removed** (EVM): Seamless, wound down in 2026, and with it the `Seamless` namespace on Base.
  Its `PoolAddressesProvider` row had no code: the pool's own provider is another address.
- **Fixed** (EVM): Yearn V3's `VaultFactory` on Ethereum is Yearn's v3.0.4 factory,
  `0x770D0d1Fb036483Ed4AbB6d53c1C88fb277D812F`. The registry had an address one character off,
  with no code.
- **Fixed** (EVM): `Sommelier.CellarRouter` is Sommelier's Cellar Router. The registry had the
  address of one of its Cellars, ETH-BTC Trend.
- **Removed** (EVM): `Beefy.BIFI` on Polygon, where the address has no code, and on Base, where it
  is the bridged mooBIFI vault share, not BIFI.
- **Breaking** (EVM): On Arbitrum, Lido's wstETH is `Lido.WstETHBridged`, the bridged ERC-20, with
  its own ABI (`WstETHBridgedABI`). `Lido.WstETH` is on Ethereum only. `Lido.WstETH.wrap(…)` and the
  stETH-rate reads compiled on Arbitrum and reverted there; they no longer compile there.

### Solana venues in TypeScript

- **Fixed** (Solana): every venue adapter classifies a mint by its owner. A Token-2022 mint with no
  extensions is 82 bytes, the same as a legacy SPL mint, so a venue whose swap is legacy-only (WooFi
  and the others that drop Token-2022 pools) took such a mint for a legacy one, and the swap then
  failed on chain. `fetchPoolConfig` now refuses the pool, naming the mint as Token-2022.
- **Fixed** (Solana): `primeAlphaqStatsAccounts` keeps only well-formed AlphaQ stats accounts from
  the endpoint it is given: base64 data of exactly 336 bytes and a `BASE-QUOTE` symbol of capital
  letters and digits. It never replaces a market the SDK already lists, keeps at most 1,024 markets,
  and a failed call can be retried; before, a failure was kept for the life of the process.
- **Fixed** (Solana): `mswapPoolKey` and `sanctumInfinityPoolKey` remember at most 4,096 pairs
  each, forgetting the least recently used first, and `fetchPoolConfig` forgets a pair it refuses.
  Before, each key minted stayed in memory for the life of the process. A key that is no longer
  held fails with `unknown discovery key`; minting it again restores it.

**Also breaking:**

- The Pot is `"pot"` outside programs too, with no alias, as it is `pot` inside them:
  - Actions documents (`@eco-incorp/sauce/actions`, `sauce actions` and every command that takes a
    document, the MCP server's `sauce_actions`): a `recipient`, `onBehalfOf` or `owner` of `"pot"`
    is the executing Pot. `"self"` is refused at its path:
    `actions[1].recipient: the Pot is "pot", not "self": write "pot"`. The JSON Schema's recipient
    takes `"pot"`, and the `Recipient` type is `` `0x${string}` | "pot" ``. The SauceScript a
    document lowers to (what `sauce actions` prints and `compileProgram(...).source` returns) names
    the Pot `pot` and its native balance `pot.balance`; the bytecode is the same. A split swap
    compiled with no `chain` keeps the compiler's `ctx.self()`. `compileSplitSwap`'s
    `sweep.recipient` takes `"pot"` and refuses `"self"` at `sweep.recipient`.
  - `token.Token.balanceOf({ token, owner: "pot" })` and `token.evmBalanceExpression` read the
    Pot's balance; `owner: "self"` is refused, naming `"pot"`.
  - `deposit.toDeposit` gives a defaulted beneficiary as `"pot"`: `NormalizedDeposit.beneficiary`
    is `bigint | "pot" | null`.
- `sauce globals --chain solana`, `sauce_globals` and `routes.sourceGlobals("solana").accounts`
  list `Account(key)`, `Account.pda(program, [seeds])`, the five programs as `Account.<program>`,
  `pot` and `pot.owner`, where they listed the `Solana.*` spellings.
- `fetchPoolConfig` on every Solana venue adapter (`@eco-incorp/sauce/svm`: each adapter, the
  `fetch…Config` functions, and `poolConfig` on `venue(...)` and `Solana.<Venue>`) takes an
  `OwnedAccountLoader`, which returns each account's data and owner, instead of an
  `AccountLoader`. `coalescingAccountLoader` is removed.
  To migrate, pass `coalescingOwnedAccountLoader(kitBatchAccountLoader(rpc))`, or a loader of your
  own that returns `{ data, owner }`. Where you still need a data-only `AccountLoader`, take
  `accountDataLoader(load)`.

## SDK 0.99.16 — 2026-10-26

Compiler 2.6.0, v12-evm 1.3.0, kitchen-evm 1.3.0, v12-svm 1.4.0 and kitchen-svm 1.1.0.
Upgrade all five together; recompile programs and rebuild transactions. The
[upgrade guide](guides/upgrading.md#moving-from-compiler-25-to-26) walks through the breaking changes.

This release removes cross-chain intents from the SDK, the `sauce` command and the MCP server.
Bridging is not an intent and does not change: the `acrossBridge`, `stargateBridge`, `cctpBridge`
and `hyperlaneBridge` actions and the bridge and CCTP protocols in the registry stay.

The EVM testing kit's `run` now uses the pending block's gas limit as its budget, without a
gas estimate or a simulation before sending. A cheaper caught-failure path no longer sets the
budget. The result's `gasUsed` remains the gas actually consumed, not the budget; unused gas is
not charged. See the [testing kit](api/testing-kit.md#cookresult).

Arc (chain 5042) is a supported chain, beside Ethereum, Base and Solana: the `sauce` command and the
MCP server build and send its cooks and Pot deployments, where before they only compiled and
simulated there. Arc's native coin is USDC, which is also its 6-decimal ERC-20 `USDC`: one balance.

On a preview chain the `sauce` command's help, its refusals, the MCP server's instructions and tool
descriptions, the skills and this manual state the policy: the command and the MCP server build and
send no transaction there. Compile, `globals`, `price`, `pools` and `pot`'s prediction work there,
and `sauce simulate` runs wherever the release is deployed on the chain, preview or not; where it
is not, it stops with exit 1 (`the released engine … is not deployed on <chain>`).

Wallet policies on Solana measure the actual Pot named by each cook, including non-canonical
Pot addresses, accounts loaded through lookup tables and cooks a program the transaction calls
makes, so SOL and token limits cannot miss those outflows. A transaction whose lookup tables or
calls to the Kitchen the endpoint does not report readably is refused where a limit applies.
On Solana a policy also holds what a transaction gives another key over a token account of the
wallet or the Pot it cooks on. A delegate approval (SPL Token `Approve` or `ApproveChecked`) to
another key counts as sent, at the delegate's allowance, per transaction and in the day's total;
an allowance raised and partly spent in one transaction counts what it spent and what is left. What
the wallet spends as a delegate from an account it does not own, a Pot's with no cook among them,
counts as sent. An account handed to another owner is a send of all it holds, a transfer out of
it in the same transaction included, and so is one closed and made again at its address for
another token. A close authority given to another key, or a Token-2022 mint's permanent delegate
handed from the wallet to another key, is refused where that token is limited. `native` counts
every account the wallet controls, net: its token accounts (wrapped SOL among them, but not what an
outside delegate may take from it), the durable nonce accounts it is the authority of and the stake
accounts it is the withdrawer of, and all a wallet holds when the transaction gives it to another
program or makes it a nonce account another key commands. A balance is counted in its mint's
decimals as they were before the transaction, and what arrives as they are after it. A mint whose
decimals cannot be read refuses only the limits that name it. A transaction is held to the policy
of every wallet unlocked to sign it, whichever pays its fee, and a planned one sent from a wallet
must be paid by it. Every simulation of a transaction a wallet signs is unsigned, a swap's stops
in `sauce run` included, and the wallet signs only a transaction its policy has let go.
`sauce_wallet_send` checks a Solana plan's setup (its rent and fees) against the policy before
sending any of it, counting the rent of the wallet's own token account and of a Pot a cook creates
as the wallet's, as the send's own measurement does. `sauce simulate` and `sauce run` on Solana count a token account's change for its
owner before the transaction, and name the new owner of one handed over (`ownerAfter` in
`tokenChanges`). The SDK adds `prepareExecuteTransaction`, which compiles a transaction now and
signs it when asked. See [wallets](guides/cli-wallets.md).

Wallet policies close further ways past their limits, on both kinds of chain. On an EVM chain an
allowance another key keeps (an ERC-20's, or a standing allowance granted through Permit2, whose
events were not read before) now counts as sent with the transaction's transfers of the token, per
transaction and in the day's total, where an approval was only checked alone and never reserved.
It counts as the chain holds it once the transaction has run, each read in a simulation of its own
that runs the transaction's calls again on the block the transaction was simulated on, so one spent
or locked down in the transaction counts what is left, and one that cannot be read so (another
block, or a call that returns other data or uses other gas) is refused where its token is limited;
each allowance is its own permission, on the token or through Permit2 and the wallet's or its Pot's,
and they add up. A wallet's EVM transaction is measured whole, with the gas and fees it is then
signed with, and signed exactly as measured; `sauce send` simulates a transaction signed elsewhere
with the gas and fees it was signed with.
An approval of Permit2 for a limited token is refused: it makes the wallet's earlier Permit2
allowances of the token spendable again, which the transaction does not report. An approval of a
token whose decimals cannot be read is refused where it is limited, and the wallet's own Pot is no
longer a spender that counts. A cook's calldata makes a contract the wallet's Pot only where the
chain shows it is: sent to any other address, or to another owner's Pot, what the wallet pays
counts, and where the endpoint cannot read the Pot's owner (a failed request, or an error of the
endpoint's own rather than the contract's revert) a native or token limit refuses the cook. On
Arc, native USDC sent and a USDC allowance left are held to the `USDC` limit together, and a USDC
allowance counts against `native` too. `run --fund`, and `simulate --fund` given the owner's key,
sign and send only for the wallet's own Pot, after its policy's
`chains` and `to`: a contract that names the wallet as its owner is no longer enough. On Solana,
wrapped SOL is measured by its lamports, synced into its amount or not, and what the wallet spends
of it as a delegate counts against `native` too; an allowance raised and spent back to where it
began counts what it spent and what is left, whether the wallet's own instruction or a call a
program makes (a Pot's cook, reported parsed as a node reports it, or in a token `Batch`) raised
it, and a token program's call reported so that an approval in it cannot be read refuses where a
native or token limit applies; a balance whose mint is made again with other decimals counts at the
same raw amount; and a transaction that burns a balance of such a mint is measured rather than
refused for an error. See [wallets](guides/cli-wallets.md).

Online EVM `simulate`, `tx` and `run` refuse missing release contracts and incompatible new-Pot
deployments instead of reporting success on an address with no code. Offline unsigned builders
remain available and explicitly report that deployment availability has not been checked.

On Solana, `sauce simulate`, `tx`, `run` and `pot --deploy` (and the MCP tools that call them) read
the engine and the Kitchen at the release's addresses first, and refuse a cluster where either is
missing or is another build of the program: `the released Kitchen <id> is not deployed on solana:
this SDK's cook cannot run there`. The programs are upgradeable, so the address alone said nothing:
a simulation used to succeed in its local copy, which runs the release's own programs, on a cluster
whose Kitchen could not run the cook. A cook with `--via engine` needs the engine alone, and the
Kitchen too when its program is staged through the Kitchen's code buffer. A plan carried on with
`sauce send` or `sauce_wallet_send`, and a wallet sending what another tool built, are checked again
on the endpoint they go to, before anything is signed or sent. The check reads the programs through
that endpoint, so it does not protect against a dishonest endpoint, and it does not pin the programs'
upgrade authority, which can replace them after the check.

### SauceScript

- **Breaking (both): the Pot is `pot`, and a holder's native coin is `.balance`.** One spelling
  each, with no alias:

  | Before                                       | Now                                | What it reads                                                           |
  | -------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------- |
  | `self`                                       | `pot`                              | the Pot's address (on Solana its account too: `pot.signer()`)           |
  | `self.USDC`                                  | `pot.USDC`                         | the Pot's balance of a token the chain registers                        |
  | `self.ETH`, `recipient.ETH`, `recipient.SOL` | `pot.balance`, `recipient.balance` | the holder's native coin, in wei on an EVM chain and lamports on Solana |
  | `Solana.self`                                | `pot`                              | the Pot's account on Solana                                             |

  The old spellings no longer compile, and each error names the new one: `self` (unless the
  program declares its own), `Solana.self`, and `<holder>.<native symbol>` such as `who.ETH` or
  `who.SOL`. `.<SYMBOL>` now always reads a token the chain registers, so on Arc, whose native coin
  is USDC, `pot.USDC` reads the 6-decimal token and `pot.balance` the coin, where `self.USDC` was
  refused as ambiguous. `.balance` reads a field wherever it did: on a record, a list, a value
  `abi.decode` returns, and a struct a contract call returns (`market.userCollateral(a, b).balance`);
  for the native coin of such a value write `ctx.balance(x)`. `.ETH` on a record is an ordinary
  field now. A program that declares or imports its own `pot` owns the name, and so does a compile
  whose `defines` or `contracts` give one. A `self` given any of these ways, or by an `ambient`
  module, is the caller's and not refused. `ctx.self()`, `ctx.balance(x)` and `ctx.selfBalance()`
  are unchanged.

- **Now refused (both): a `pot` only an `ambient` module exports.** Read free, it would have stood
  in for the Pot with no word in the program. The refusal names its line and column: write
  `ctx.self()` for the Pot, or import the module's `pot` by name.
- **Now refused (both): a label named `pot` or `self`**, as SauceScript refuses every label. It was
  rewritten as a read of the Pot, a parse error on EVM and a contract-binding refusal on Solana.

- **Added (Solana):** `pot` works as on an EVM chain. Bare `pot` is the Pot's key, and its account
  wherever an `Account` is taken. A script with no `main` and a helper function can use `pot.USDC`,
  `pot.balance` and the token methods: a script is given the `main` its accounts are added to, and
  a helper takes the accounts it uses as parameters, at every call. A helper used as a value (a
  `.catch` handler) is refused, saying why, and so is a helper `main` never reaches that would add
  accounts. **One mention of `pot` makes the program the Pot's:** compiled for Solana, a program
  that names `pot` anywhere derives its accounts from the Pot (`pot`, `pot:USDC`), so cooked
  `--via engine`, which has no Pot, it is refused, naming the line and column of that mention; one
  that never names it derives them from `authority` (`authority:USDC`) and runs either way.
- **Changed (Solana): a bare `pot` is `Account<Signer>` wherever it is named**, the slot
  `Solana.self` was (the same bytes): a cook signs for it, and only a Kitchen cook makes the Pot
  sign, so a use that signs as the Pot (a token write, `pot.signer()` in `svm.call`) fails with
  another account in its place. The engine checks a signature where the program uses one, not at
  the entry, so a read of `pot` takes the account the transaction attaches: the cook commands hold
  that slot to the Pot (below).
- **Now refused (Solana): `pot.owner`.** An account's `.owner` is the program that owns it, so
  `pot.owner` read the program owning the Pot's account, not the Pot's owner. The refusal names
  `Solana.owner`, the owner who signs the cook.
- **Breaking (both): every registry name is declared on every chain, and `available(X)` is
  removed.** Each protocol namespace, family aliases included, and each token symbol some chain
  registers is a name of every program. A contract the chain has is bound at its address, one with
  no ABI is its address, and a contract or token the chain lacks is zero. Where you wrote
  `available(X)`, test the name itself. `if (X)`, `!X`, `X != 0`, `X == 0`, `?:`, `&&` and `||` are
  decided as the program compiles, and the branch a test rules out is not compiled, even when it
  calls the absent contract, reads `pot.<TOKEN>` of the absent token, or holds EVM-only code on
  Solana. Such a program compiles to the bytes `available(X)` produced, and on Solana asks for the
  accounts it did: a ruled-out token write, balance, venue call or binding adds none. A call to
  `available(...)` is refused with "`available(X)` is removed: test the name itself, `if (X)`.",
  and TypeScript no longer declares it. A decision held in a variable is live code: in
  `const has = USDT != 0; if (has) { … }` the branch is checked as if it runs. A program's own
  declaration of a name wins in the block it is declared in, from the declaration on; a type-only
  import (`import type { USDT }`) declares none. The names are no module a program imports:
  `import … from "@sauce/chain"`, and any path or package mapping that reaches them, is refused.
  `&&` and `||` give true or false, never one of their sides, and now do on a contract too:
  compiler 2.6.0 hands a contract binding under them back as the whole, so the SDK makes each such
  side the bool (`!!`) where the whole is a value: a registry contract, an alias of one
  (`const a = UniswapV3.Factory; return a || 0;` returns `true`, as it did before this release),
  an alias of an alias, a record field holding one, and an `<Abi>.at(x)` the program writes. Its
  bytes are those of the program written with `!!`, and a scalar side is left as written. Fixed:
  a program's own `IERC20.at(x) || y` as a value returned the operand's address on every earlier
  release, against the language reference; it is the bool now.
- **Changed (both): a use of a name the chain lacks is refused at the use, naming the chain.**
  Outside a branch a test of it rules out, such a name would be address zero. The SDK refuses it
  before compiling and gives the file, line and column: "`PancakeswapV3.Factory` is not deployed
  on optimism. A contract the chain lacks is zero there, and only a test of it may use it:
  `if (PancakeswapV3.Factory) { … }` compiles the branch only where the chain has it. It is
  deployed on …". A token reads "`USDT` is not a token on arbitrum. Did you mean `USDC` or
  `USDT0`? …", for the Pot's balance of it (`pot.USDT`) too. For a name another chain has, this
  replaces "Contract 'X' (slug) is not deployed on 'chain'", "`X` is not a token or protocol on
  chain" and the compiler's "is not a declared variable". `require(X != 0)` on a chain without `X`
  is refused as well, since it fails whatever the program does. A name no chain has is an error on
  every chain, tested or not, and so in a branch a test rules out: a misspelt protocol, token or
  contract, a name nothing declares, a protocol used as a contract, a method the contract does not
  have, or a balance read of an address by a name no chain registers as a token, is refused on the
  chain without the venue too, in the words the chain with it uses ("`Uniswapv3` is not a token or
  protocol on optimism. Did you mean `UniswapV3`?"), so a program that compiles there compiles
  where the branch runs. A method a registry
  contract lacks is refused naming the contract and its methods: "`UniswapV3.Factory.getPol(…)`:
  `getPol` is not in uniswap-v3.Factory's vendored ABI (known methods: getPool, createPool). Did
  you mean `getPool`?". A name the caller binds (a define, a `contracts` entry, an export of an
  `ambient` module) is the caller's on every chain, whatever the registry has it as.
- **Added (EVM): atomic `try`/`catch`.** A multi-statement block commits its calls, writes and
  assignments on success, or rolls them all back before handling failure. Work before the block
  remains. A sole external-call block has the narrower `.catch()` boundary: successful-return
  decoding is outside it. `catch (error)` and `.catch((error) => { … })` receive at most 256 raw
  revert bytes. There is no `finally`, and SVM has no catch support.
- **Breaking (both): `Int256`.** Negative literals, ABI `intN` outputs and `Math.signExtend`
  retain signedness. Use ordinary signed operators and checked `Int256(value)`/`Uint256(value)`
  conversions; `.fromBits(value)` is explicit bit reinterpretation. Mixed integer arithmetic needs
  conversion, narrow ABI integers are checked, and unsigned negation of a nonzero value now fails:
  write `-Int256(amount)`. Signed helpers need a `: Int256` return annotation.
- **Removed (both):** `Math.sDiv`, `sMod`, `sShr`, `sLt`, `sGt`, `sLte` and `sGte`. Use `/`, `%`,
  `>>`, `<`, `>`, `<=`, `>=` on `Int256`; signed minimum divided by `-1` now overflows rather than wraps.
- **Changed (EVM): unread bound-call outputs.** A discarded result or unused variable skips all
  decoding and output checks, even without optimization. An empty/malformed successful reply, or
  no-code target, can then pass. Reading any part still decodes the whole declared result; this
  release does not add partial decoding. Explicit `abi.decode` remains checked. Prefer checked
  SDK token writes; a discarded raw ERC-20 result does not enforce empty-or-true semantics.
- **Added (both):** static objects/arrays can retain compile-time names and contract bindings;
  known branches and helper arguments specialize at compilation. `program(closure, ...args)` builds
  a separate program with explicit, read-only captures. EVM calls accept a gas cap through `.gas(n)`
  or the final raw-call argument. See the [language reference](reference/saucescript.md).
- **Added (Solana): a walk on into the furthest tick array.** A swap at a price on Raydium's code
  (`raydiumClmm`, `pancakeswapClmm`, `byreal`, `stabbleClmm`) or Crema stops where the furthest
  tick array its slot gives begins. Where its limit takes it past there, the `sauce` command reads
  that array's last initialized tick that way and compiles the swap to its Stopped form, the tick in
  bits 224 to 255 of its `stop`; the swap then walks on to a tick inside it. The Stopped form reads
  the tick in its array and checks it: one no longer initialized leaves the swap where it stopped
  before, and a place that holds another tick reverts, naming the layout it expected
  (`deep: the tick array is not laid out as Raydium's`). `computeStops` gives each such pool's
  `deepTick`.
- **Changed (Solana):** the Stopped form's start bound is bits 192 to 223 of its `stop`, where it
  was everything from bit 192. Every bound the command works out fits there, `svmSkipStop`'s too.

### Compiler and engines

- **Compiler 2.5.0 → 2.6.0:** ABI-v1 is the only entry encoding. Compact options/codecs and
  `entrySchema` are removed from the SDK. Raw compile results add `entryParams`, `entrySignature`
  and nested `programs` reports; `isaRevision` is now the opaque label `"stack-v3"`.
  `entryKind: "closure"` parses a function-expression string, and raw scalar `args` binds inputs at compile
  time. Diagnostics can carry a stable `code`. Optimization can reduce code size or execution
  work, but is not a runtime resource model; known PDA derivation also runs without optimization
  and can increase SVM program size. [Compiler API](api/compiler.md) documents the contract.
- **Settlement verification:** the bundled settlement program is recompiled with 2.6.0 and has a
  new hash and length. Import `SETTLE_WIRE`; explicitly accept a historical `{ hash, bytes }` pin
  if older payloads must remain valid. See [historical pins](guides/verification.md#compiler-upgrades-and-historical-pins).
- **EVM engine and Kitchen 1.2.0 → 1.3.0:** pair with compiler 2.6.0. New Pots have different
  addresses and old Pots do not run on the new engine. Existing funds stay at the old Pot; keep
  its earlier SDK/compiler/engine pairing to manage them. The Pot adds signed cooks (`cookSigned`,
  `invalidateNonces`, the `SignedCook`/`NoncesInvalidated` events and their errors), which only
  Pots created under the new release take; old Pots do not gain them. The SDK builds them (below).
  The execution Router is now content-addressed, not generation-numbered; use
  `v12RouterAddress()`, not the removed `v12RouterGeneration()`. The separate quote Router is
  unchanged.
- **SVM engine 1.3.0 → 1.4.0 and Kitchen 1.0.0 → 1.1.0:** pair with compiler 2.6.0. The engine
  program id and Kitchen transaction format change; rebuild cooks/staged-cook instructions with
  this SDK rather than reusing serialized transactions. Existing high-level builder calls need no
  extra parameter. Catch support remains EVM-only.
  Wallet spending limits recognize the updated cook format.

### SDK removals

- **Removed** (EVM): A program can no longer open a cross-chain intent. `Base(() => { … })`, with
  `.reward({ … })` or `.nest()`, for any chain, no longer compiles, whether its body is token
  writes or a program; the error is the compiler's own.
- **Removed** (EVM): The `EcoRoutes` namespace, with `EcoRoutes.Portal`, `EcoRoutes.HyperProver` and
  `EcoRoutes.PolymerProver`, is no longer a name. The registry has 134 protocols and 313 contracts,
  where it had 135 and 316.
- **Fixed** (EVM): `UniswapV3.QuoterV2` is a name on every chain where the registry has Uniswap V3:
  Base, Arbitrum, Optimism, Polygon, BSC, Avalanche and Celo join Ethereum, Monad and Arc. It used to
  fail on Base with "Contract 'QuoterV2' (uniswap-v3) is not deployed on 'base'", so a program had
  to take the quoter's address as an argument. `UniswapV3.SwapRouter02` is a name on Arbitrum,
  Optimism and Polygon too, and `UniswapV3.NonfungiblePositionManager` on BSC, Avalanche and Celo.
  Each address is Uniswap's own, checked on chain.
- **Fixed**: In an editor, a family alias on a chain (`Base.Uniswap`, `Ethereum.Aave` and the other
  eleven) is typed by the family's contracts. Its declaration named a type that did not exist, so
  an editor typed nothing on it.
- **Changed**: `main`'s signature, arguments and return type come from the compiler. A compiled
  program's `entryParams` is the compiler's ABI signature in SauceScript's spelling, and its new
  `entrySignature` adds each parameter's ABI entry, the parameters bound with `args`, Solana's
  `Account` slots and the declared return type, which `sauce compile`, `simulate` and `run` read
  the cook's return data with. A comment in `main`'s signature is no longer read as part of a
  parameter's name or type, so `encodeEntryArguments` and `--args` take the right values. Where the
  `sauce` command still reads `main`'s text (the `--fund` wrapper), it reads the module's own
  top-level `main`, past comments.
- **Fixed**: `routes.compileSauceProgram`'s `args` are the compiler's own: a bound argument is a
  constant of `main` alone, as the parameter was. One named like something the module declares, or
  like one of the chain's values (a token symbol, `chainId`), now leaves that value as it is outside
  `main`; bound as a define, it replaced the value everywhere, so a helper outside `main` read the
  argument instead. A define named like a parameter given in `args` is still refused.
- **Fixed**: The Ambient protocol document had the swap direction backwards. `isBuy: true` pays
  base and receives quote, and `inBaseQty` names the side `qty` counts, as Ambient defines them and
  as the `ambientSwap` action already sends them.

**Also breaking:**

- `routes`: the compile option `accessors: { selfSugar }` is `accessors: { potSugar }`, for the
  bare `pot` rewrite; a bare `self` is refused either way.
- Solana derivations: `CompiledSauceProgram.derivedAccounts` and a manifest slot's `derive` name the
  Pot's accounts `pot` and `pot:<TOKEN>` where the program names `pot`, and `authority` and
  `authority:<TOKEN>` (the account that signs the engine call) where it does not, in place of `self`
  and `self:<TOKEN>`.
- The root and `routes`: the chain exports (`Base`, `Solana` and the rest) are plain namespaces,
  and calling one, or its `.route`, is removed. `openRoute`, `assembleIntent`, `hashIntent`,
  `routeHash`, `rewardHash`, the intent codecs, every Portal helper (`intentSourceTxs`,
  `publishTx`, `fulfillTx`, `proveTx`, `withdrawTx`, `refundTx`, `cancelTx`,
  `intentFromPublished`, `predictIntentVault`, `approvalTxs` and the rest), the vault helpers,
  `destinationPot`, the nest and dynamic-child helpers and the intent types are removed.
  `routes.compileSauceProgram` no longer takes an `intents` option.
- `SAUCE_INTENT_POT_SALT` is renamed `DEFAULT_POT_SALT`, with no alias. It is every owner's default
  Pot salt, the zero bytes32.
- `destinationExecutionFee` is renamed `kitchenExecutionFee`, with no alias. It builds the read of a
  chain's Kitchen execution fee, which every cook pays.
- `@eco-incorp/sauce/svm`: the Portal exports and the intent-route exports (`svmCookRoute`,
  `svmTransferRoute`, `SVM_INTENT_POT_SALT` and the rest) are removed.
- `@eco-incorp/sauce/verify` and `/svm/verify`: `extractEvmSettleFromIntent`, `IntentLike`,
  `extractSvmSettleFromIntent` and `SvmIntentLike` are removed. The settle codecs, the
  `…FromCalls` extractors, the Solana envelope and `verifySvmSettleExecution` stay.
- `@eco-incorp/sauce/recipes`: `buildCctpSplitTransfer`, `buildPlainTransfer`, `cctpSplitSource`,
  `plainTransferSource` and `CctpTransferParams` are removed. The settle recipe stays.
- `@eco-incorp/sauce/protocols/eco-routes` is removed.
- `@eco-incorp/sauce/actions`: `programIntent` and `ProgramIntentOptions` are removed.
- `@eco-incorp/sauce/sauce-script`: the `SauceDelivery`, `SauceReward` and `SauceIntent` types are
  removed.
- The `sauce` command: `sauce intent` is removed with every verb (`publish`, `fill`, `prove`,
  `claim`, `refund`, `cancel`, `status`, `list`, `show` and `import`), with every `--intent-*`
  flag, `--store` (on `run`, `send` and `mcp`) and the intent store under `~/.sauce/intents`.
  `inspect` no longer takes `--args` or `--args-json`, nor reports intents or Portal calls;
  `compile --json` no longer reports `intentPots`; `verify` no longer takes a Portal publish, and
  its result no longer has `callIndex` or `target`. A cook on a preview chain is refused by its own
  chain only.
- The MCP server: the ten `sauce_intent_*` tools, the `sauce_open_intent` prompt, the `intent*`
  inputs, `sauce_compile`'s `rpcUrls`, `sauce_inspect`'s `args` and `sauce_verify`'s Portal input
  are removed. Its tools are `sauce_chains`, `sauce_globals`, `sauce_price`, `sauce_pools`,
  `sauce_compile`, `sauce_actions`, `sauce_tx`, `sauce_signed_cook`, `sauce_pot`, `sauce_reclaim`,
  `sauce_simulate`, `sauce_inspect`, `sauce_verify`, `sauce_send`, `sauce_skills`, `sauce_skill`,
  `sauce_dev` and `sauce_install_skills`, and over stdio `sauce_wallet_enable`,
  `sauce_wallet_create`, `sauce_wallet_import`, `sauce_wallet_list`, `sauce_wallet_address`,
  `sauce_wallet_send`, `sauce_sign`, `sauce_pot_list` and `sauce_pot_import`. Its one prompt is
  `sauce_write_program`.
- The agent skills: `sauce-intents` is removed, so `sauce skills install` writes 13 skills.

### The sauce command and the MCP server

- **Breaking** (Solana): the `--account` value `self` is `authority`, and `self:<TOKEN>` is
  `authority:<TOKEN>` (in a `pda:` seed too): the account that signs the engine call, the Pot
  through the Kitchen and the owner with `--via engine`. `self` is refused, naming `pot` through the
  Kitchen and `authority` with `--via engine`. With `--via engine`, `pot`, `pot:<TOKEN>` and a
  program whose derived accounts name the Pot are refused, since that cook has no Pot. A bare
  `authority` seed in a `pda:` value is now that key's 32 bytes, not the UTF-8 bytes of the word:
  write `"authority"` for the word. Through the Kitchen, an account given for a slot derived from
  the Pot (`pot`, `pot:<TOKEN>`, `authority`, `authority:<TOKEN>`, a `pda:` seeded by the Pot) must
  be the account its derivation gives, or the command exits 2: `--account pot=owner` was accepted
  before and changed what `pot` read. The MCP server's `accounts` take the same values.
- **Now refused** (Solana): an account given for a slot derived from the owner or the authority
  that is not the account its derivation gives (`owner`, `owner:<TOKEN>`, `authority` cooked
  `--via engine`, a `pda:` the owner seeds). `--account owner=<another key>` with
  `return Solana.owner.address;` returned that key. One check now covers every slot derived from a
  role of the cook, on `simulate`, `run` and `tx`, `--account` and `--accounts` alike, and the MCP
  server's `accounts`; the role's own account, by role or by key, is taken.
- **Added** (EVM): signed cooks. A Pot's owner signs a cook as EIP-712 typed data, and any account
  sends it with the Pot's `cookSigned`, paying the gas; the Pot pays the Kitchen's fee, up to the
  signed ceiling. `sauce sign` signs one (with a wallet, or as typed data for any wallet, checking
  a signature made elsewhere with `--signature`) and prints the `cook` transaction, and
  `sauce sign --cancel <nonce>` cancels one. The MCP server adds `sauce_signed_cook`, which signs
  nothing, and over stdio `sauce_sign`, which signs with a wallet; `sauce_wallet_send` sends
  either's `cook`. `@eco-incorp/sauce/evm/engine` adds `signedCookTypedData`,
  `signedCookTypedDataJson`, `signedCookDigest`, `encodeCookSigned`, `encodeInvalidateNonces`,
  `verifySignedCook`, `checkSignedCookPot` and the nonce helpers. A wallet whose policy sets a
  `native` or `tokens` limit refuses to sign one: what a signed cook moves is decided when someone
  else sends it, so it cannot be measured when it is signed. See [Signed cooks](guides/signed-cooks.md).
- **Fixed** (Arc): `sauce simulate` and `sauce run` report each movement of native USDC once, as
  USDC. Arc logs every native transfer itself, so each was listed twice, once as an unknown token,
  a transfer through the ERC-20 once more, and what the Pot was left holding was wrong.
- **Fixed** (Arc): `sauce simulate --assume-balance USDC:<amount>`, a keyless `--fund USDC:<amount>`
  and the MCP server's `assumeBalance` and `fund` set the Pot's native balance. They were refused,
  because no storage of the ERC-20 holds it. `USDC` and the native coin are one balance, named once.
- **Changed** (Arc): A wallet policy counts native USDC that leaves as value or through the ERC-20
  against `native` and against the `USDC` token limit both. Each limit missed what left the other
  way.
- **Changed** (EVM): `sauce pot` and the `--value` refusal give the Kitchen's fee in the native coin
  beside wei: `10000000000000000 wei (0.01 USDC)` on Arc. `sauce_pot` names the native coin of its
  `kitchenFee` and `balances.native` (`symbol`), and on Arc notes that `balances.native` and the
  `USDC` token are one balance, read twice.
- **Added** (Arc): `sauce tx` and `sauce pot` (and `sauce_tx`, `sauce_pot`) say that Arc includes a
  transaction only with a `maxFeePerGas` of at least 20 gwei, its minimum base fee, since the
  unsigned transactions they print leave fees to the signer. `sauce send` and `sauce_send` refuse a
  transaction signed with a lower fee cap before sending it. `@eco-incorp/sauce/chains` records the
  floor as `minBaseFeePerGas` on Arc's chain.
- **Fixed** (Solana): A Pot or account derived from `main`'s `Int256` argument (`u64:@index`) is
  derived as from a `Uint256` one, where the command said the argument was not given. A negative
  one is refused by name, and the SDK's account resolver refuses a negative seed instead of
  deriving from its wrapped bytes.
- **Fixed** (EVM): An `Int256` swap price limit gets the note a `Uint256` one gets, a negative one
  included.
- **Changed**: The `--args` help and the MCP server's `args` description say a negative `Int256`
  is accepted, as `--args -5` with no `--` before it.
- **Fixed**: the MCP server keys a call's `modules` from the directory of `file`, as the input's
  description says: for `file: "src/main.sauce.ts"` importing `./lib/math.sauce.ts`, the key is
  `lib/math.sauce.ts`. It keyed them from the root before, so a program in a subdirectory found
  none of its imports; a key written from the root (`src/lib/math.sauce.ts`) no longer resolves.
- **Changed**: `sauce mcp --help` names `sauce_signed_cook` among every server's tools and
  `sauce_sign` among the stdio wallet tools.
- **Changed**: the manual and the skills say which signers a wallet policy applies to (`--wallet`
  and the MCP server's wallet tools, never `--keystore`, `--private-key` or `--keypair`), that
  `sauce wallet export` keeps a key out of pipes and logs but not from a program in a
  pseudo-terminal, that the stdio MCP server reads the variable `sauce_wallet_enable`'s `env`
  names, and that `sauce sign` prints the same JSON and notes with `--json` or without.

### @sauce/router

- **Fixed** (EVM): `tryUniswapV2`, `tryTraderJoeLB`, `tryCurve` and `tryBalancerV2` return 0,
  having moved nothing, for a pool, pair or Vault with no code. They reverted the program, where
  every other `try` form skipped it. A contract that has code but is not a V2 or LB pair still
  reverts `tryUniswapV2` and `tryTraderJoeLB`, which read the pair's view uncaught.

### The agent skills and the manual

- **Added**: ten of the protocols' own Solidity examples, ported to Sauce (Uniswap V3's swap,
  flash and liquidity examples, Uniswap V4's swap guide, Balancer V2's batch and flash swaps, Aave
  V3 credit delegation, Compound III, Morpho Blue and Pendle), each beside the file it ports, in
  `sauce-swaps` and `sauce-protocols` and in From Solidity examples to Sauce.
  The swaps, the liquidity examples and the flash swaps execute on Ethereum's state at a fixed
  block; the PairFlash port runs once a trade has moved one of its two pools.

### The registry

- **Fixed**: every EVM address in the protocol registry is written EIP-55 checksummed. Fifteen were
  mixed-case with a wrong checksum (Ethena's USDe on Ethereum among them), which viem's
  `getAddress` refuses, and 52 were all lowercase. Only the letters' case changes, so every address
  names the same contract.

### Protocol references

- **Fixed**: The protocol documents (the `sauce-protocols` skill, the `/skills` export and the
  manual's protocol pages) count each protocol's chains from the registry: Permit2 is at one
  address on 9 chains, Seaport on 6, and Uniswap V2 is on 10. They no longer say an address is the
  same everywhere where the registry records another: 0x's Exchange Proxy on Optimism, Ambient on
  Scroll, Silo's SiloRepository on Arbitrum, LI.FI's Diamond on Arc, and the LayerZero endpoint on
  zkSync and Arc. Ranking, best-execution and safety claims ("leading", "optimal route",
  "no third-party risk" and the like) are removed or replaced with what the protocol does. Doc
  comments on `sauceEvmDeployPotCall`, `ChainKind`, `CanonicalChain`, `protocolsOnChain`,
  `BytesInput`, `UniversalAddressInput`, `svmSettleRefs`, `SAROS_PROGRAM_ID` and the 28 Solana
  venue objects now describe what they are.

## SDK 0.99.15 — 2026-10-21

Compiler 2.5.0, v12-evm 1.2.0, kitchen-evm 1.2.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.14, so each change here comes from the SDK.

### SauceScript

#### Solana swaps by venue name

- **Added** (Solana): A program swaps at a venue by its name. `Orca.Whirlpool`, `Raydium.CLMM`,
  `Pancakeswap.CLMM`, `Byreal.CLMM`, `Stabble.CLMM`, `Cropper.Whirlpool`, `Defituna.Fusion`,
  `Crema.CLMM` and `Phoenix.Market` each have
  `swap(pool, tokenIn, tokenOut, amountIn, priceLimit, minOut)`. Compiling adds every account the
  swap needs to `main`, so none is passed by hand. The swap returns 0 having moved nothing when the
  pool cannot trade, and reverts below `minOut`.
- **Added** (Solana): `.pool(tokenA, tokenB, key)` finds a pool by key. Orca and Cropper key by
  tick spacing, with an optional fee-tier index; DefiTuna and Crema by tick spacing; Raydium,
  PancakeSwap, Byreal and Stabble by fee in millionths, with an optional tick spacing. Phoenix and
  Meteora DLMM take the pool as an address. The key must be a number written out, or the variable
  of a loop over numbers written out, and each key's pool gets its own accounts. A key read from a
  `main` argument is refused.
- **Added** (Solana): `Meteora.DLMM.swap(pool, tokenIn, tokenOut, amountIn, minOut)`, an
  exact-input swap with no price limit. `@sauce/router` exports it as
  `meteoraDlmm(slot, trader, amountIn, minOut, recipient)`.
- **Added** (Solana): `@sauce/router`'s
  `<venue>Stopped(slot, trader, amountIn, priceLimit, minOut, recipient, stop)`, for the eight
  concentrated-liquidity venues, stops a swap at a given tick. Where a pool's walk could run past
  the cook's compute budget, the `sauce` command compiles that pool's swap to its `Stopped` form and
  adds a `Uint256` stop parameter to `main`; otherwise the program compiles to the same bytes.
- **Changed** (Solana): `@sauce/router`'s plain venue functions (`raydiumClmm`, `orcaWhirlpool`,
  `gamma` and the rest, and the `…AtLimit` forms) return 0 having moved nothing where the pool
  cannot trade, instead of reverting with "nothing swapped". They still revert below `minOut`.
- **Changed** (Solana): The price argument of `@sauce/router`'s Solana swaps is named `priceLimit`
  instead of `maxPrice`. Calls pass it by position, so they compile unchanged.
- **Changed** (Solana): `phoenixData` takes a match limit, the most resting orders the match may
  touch, before `paysBase`: `phoenixData(amountIn, lot, ticks, orders, paysBase)`. An `orders` of 0
  gives the old bytes. The four-argument call no longer compiles.
- **Removed** (Solana): `@sauce/router`'s `trySwap`, `swap`, every `try<Venue>` function and every
  `try<Venue>AtLimit` function, 67 in all, with no alias. Call the venue's plain function, or
  `<Protocol>.<Program>.swap`.

```js
function main(to: Address, amountIn: Uint256, priceLimit: Uint256, minOut: Uint256): Uint256 {
  const got = Orca.Whirlpool.swap(Orca.Whirlpool.pool(USDC, WSOL, 4), USDC, WSOL, amountIn, priceLimit, minOut);
  if (got > 0) WSOL.transfer(to, got);
  return got;
}
```

#### Solana accounts and tokens written in place

- **Added** (Solana): Token methods work as on an EVM chain, with every account derived and
  checked: `USDC.transfer(to, amount)`, `Token(mint).transfer(to, amount)`,
  `USDC.balanceOf(holder)`. One file can pay in USDC on Base and on Solana. Calling `@sauce/token`
  with the token accounts as `Account` parameters still compiles to the same bytes.
- **Added** (Solana): A program writes the other accounts it uses as expressions where it uses
  them: `Solana.pda(program, [seeds])`, `Solana.account(key)`, `Solana.self`, `Solana.owner`,
  `Solana.systemProgram`, `Solana.tokenProgram`, `Solana.token2022Program`,
  `Solana.associatedTokenProgram`, `Solana.memoProgram`, `USDC.accountOf(holder)`, `USDC.mint` and
  `USDC.tokenProgram`. `.writable()` and `.signer()` give an account its role. Compiling adds each
  one to `main`, and the program checks it when it starts, refusing a wrong one ("wrong account",
  "wrong program-derived address", "wrong holder account"). Every holder and seed must be known
  when the cook is built.

```js
function main(to: Address, amount: Uint256) {
  require(self.USDC >= amount, "not enough USDC");
  USDC.transfer(to, amount);
}
```

#### Balances and chained calls

- **Added** (both): `<holder>.<TOKEN>` reads a balance for more holders: the native coin
  (`self.ETH`, `who.ETH`), `ctx.self().USDC`, a registry contract (`UniswapV4.PoolManager.WETH`), a
  bound contract (`UniswapV3.Pool(pool).USDC`), and on Solana `self.USDC`, `who.USDC`,
  `Solana.self.USDC` and `self.SOL`. On EVM chains each compiles to the same bytes as the long form.
  `self.USDC` and `<address>.<TOKEN>` on EVM chains are not new. A name the chain does not register
  is refused with a suggestion.
- **Added** (EVM): A registry function that returns a contract's address can be called on
  directly, and so can a `const` holding it. Token writes made this way are still `SafeERC20`.

```js
function main(vault: Address, to: Address, amount: Uint256): Uint256 {
  Erc4626.Vault(vault).asset().transfer(to, amount);
  return UniswapV3.Factory.getPool(USDC, WETH, 500).liquidity() + self.ETH + ctx.self().USDC;
}
```

#### Intents to and from Solana

- **Added** (EVM): A program on an EVM chain can open an intent whose body runs on Solana, as
  `Solana(() => { … }).reward({ … })`, with a body of token writes or a program. Every value the
  Solana body reads must be known when the intent is built: a number, a 32-byte key or a top-level
  constant written out, or one of `main`'s arguments bound when the file is published. A run-time
  value is refused. A Solana key for an `Address` argument may be given in base58.
- **Changed** (Solana): A program compiled for Solana still cannot open an intent. The error now
  says to publish the file from a wallet instead, with `sauce intent publish <file> --chain solana`.

In 0.99.15, an EVM-origin intent could transfer USDC on Solana when its recipient and amount were
bound with `--args` at publication. Program-opened intents and the `intents` compile option are
removed in SDK 0.99.16 (compiler 2.6.0). Current programs can still bind entry arguments
with `routes.compileSauceProgram(chain, source, { args })`; see
[Programs and arguments](guides/cli-programs.md) for supported examples.

#### MetaDAO on Solana

- **Fixed** (Solana): MetaDAO's futarchy pools are found and traded again after MetaDAO's program
  upgrade of 2026-10-20, which grew every Dao account from 1205 to 1264 bytes. The SDK refused every
  upgraded account, so those pools dropped out of Solana routing; quotes were never wrong and no
  swap reverted. A Dao shorter than the new layout is refused, and a longer one is accepted.

**Also breaking:** The package's Solana dependencies move to Solana Kit 8: `@solana/kit` ^8.5, with
`@solana-program/token` ^0.17, `system` ^0.15, `compute-budget` ^0.19 and `address-lookup-table`
^0.15. A project that installs the package beside Kit 6 and its program clients must move to Kit 8
with it. The SDK keeps Solana's 1232-byte transaction size limit itself, still exported from
`@eco-incorp/sauce/svm` as `TRANSACTION_SIZE_LIMIT`, because Kit 8 no longer exports it.

## SDK 0.99.14 — 2026-10-11

Compiler 2.5.0, v12-evm 1.2.0, kitchen-evm 1.2.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.13.

### SauceScript

No language change.

## SDK 0.99.13 — 2026-10-09

Compiler 2.5.0, v12-evm 1.2.0, kitchen-evm 1.2.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.12.

### SauceScript

No language change.

## SDK 0.99.12 — 2026-10-08

Compiler 2.5.0, v12-evm 1.2.0, kitchen-evm 1.2.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.11.

### SauceScript

- **Added** (Solana): `@sauce/router` grows from 20 functions to 280, and no existing signature
  changes. Each price-limit venue gains an at-limit form, `try<Venue>AtLimit` and
  `<venue>AtLimit`, which trades to the pool's own limit, and Invariant and OpenBook v2 join those
  venues. Exact-input swaps, `(slot, trader, amountIn, minOut, recipient)` in a `try` and a plain
  form, cover about 45 more venues, Manifest and Gamma among them. `<venue>Cpi` sends the
  instruction alone and `<venue>Data` returns its bytes, for about 75 venues.
- **Changed** (Solana): A swap at a price writes its own instruction data, so the same program
  compiles about 64 bytes smaller.
- **Fixed** (Solana): A Crema pool with fewer than three tick arrays swaps instead of failing.

**Also breaking:** The WOOFi Solana venue module no longer exports `OFF_POOL_RESERVE`.

## SDK 0.99.11 — 2026-10-07

Compiler 2.5.0, v12-evm 1.2.0, kitchen-evm 1.2.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.10.

### SauceScript

- **Added** (Solana): `@sauce/router` can be imported in a Solana program. Nine price-limit venues
  each have a `try` form and a plain form: `raydiumClmm`, `pancakeswapClmm`, `byreal`,
  `stabbleClmm`, `orcaWhirlpool`, `cropper`, `defituna`, `crema` and `phoenix` (`tryRaydiumClmm`
  and so on). `trySwap` and `swap` take a pool at any of them and find the venue from the pool's
  program. Each takes `(slot, trader, amountIn, maxPrice, minOut, recipient)` and returns what the
  recipient received. A `try` form returns 0 when it skips; the plain form reverts with "nothing
  swapped". `slot` and `trader` are arrays the program builds from its `Account` parameters,
  because `main` cannot take an array of accounts.

## SDK 0.99.10 — 2026-10-07

Compiler 2.5.0, v12-evm 1.2.0, kitchen-evm 1.2.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.9.

### SauceScript

- **Added** (EVM): `@sauce/router` has a `try` form for every EVM venue: `tryUniswapV3`,
  `tryUniswapV4`, `tryMaverickV2`, `tryDodoV2` and `tryWoofi` join the four that existed. It adds
  PancakeSwap Infinity pools as `infinityCL`, `tryInfinityCL`, `infinityBin` and `tryInfinityBin`.
  A `try` form returns 0 having moved nothing, or at least 1 when the swap ran, and a swap that
  takes input and delivers nothing reverts. With no `sqrtPriceLimitX96`, a `try` form walks an
  empty pool fully, about 10M gas, before it skips it.

```js
import { tryUniswapV3, infinityCL } from "@sauce/router";

function main(pool: Address, vault: Address, manager: Address, amountIn: Uint256, recipient: Address): Uint256 {
  const got = tryUniswapV3(pool, USDC, WETH, amountIn, 0, 1, recipient);
  if (got > 0) return got;
  return infinityCL(vault, USDC, WETH, amountIn, manager, 500, 0, 0, 0, 1, recipient);
}
```

**Also breaking:** `sauce simulate` exits 1 when the simulated cook reverts, and MCP
`sauce_simulate` returns the revert as an error.

## SDK 0.99.9 — 2026-10-07

Compiler 2.5.0, v12-evm 1.2.0, kitchen-evm 1.2.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. New since
0.99.8: compiler 2.5.0, v12-evm 1.2.0 and kitchen-evm 1.2.0.

### SauceScript

- **Added** (EVM): Block and transaction reads: `ctx.txOrigin()`, `ctx.coinbase()`,
  `ctx.prevrandao()`, `ctx.blockGasLimit()`, `ctx.baseFee()`, `ctx.gasPrice()`, `ctx.blockHash(n)`
  and `ctx.blobHash(i)`. Each is a compile error in a Solana program.
- **Added** (EVM): `ctx.blobBaseFee()`, the block's blob base fee. On a chain that does not
  implement that read, such as Arbitrum or Polygon, the cook halts, and the SDK still compiles it
  for those chains.
- **Added** (EVM): Contract creation from the Pot: `evm.create(initcode, value?)`,
  `evm.create2(initcode, salt, value?)` and `evm.create3(initcode, salt, value?)`, each returning
  the new address, and the predictions `evm.createAddress(deployer, nonce)`,
  `evm.create2Address(deployer, salt, initCodeHash)` and `evm.create3Address(salt)`. A failed
  `evm.create` or `evm.create2` returns address 0 and the program goes on; a failed `evm.create3`
  reverts.
- **Added** (EVM): `USDT0` is a token name on the 10 chains of Tether's USDT0 list: Optimism,
  Unichain, Polygon, Monad, Sei, Mantle, Plasma, Arbitrum One, Ink and Berachain.
- **Added** (EVM): An intent file published from a wallet can use `main`'s arguments in the intents
  it opens. The values given when it is published are bound in, so `main` then takes none. Each
  bound argument is one word: `Uint256`, `Address` or `bool`.
- **Changed** (both): Compile errors are worded in SauceScript's terms. An unsupported construct "is
  not supported in SauceScript"; a call to something that is not a function gets "this call does
  not name a function, builtin, or contract method in scope"; a function that keeps too many values
  in use at once is told to split into smaller functions. Anything that matches on message text
  needs updating.
- **Fixed** (EVM): A plain integer above 2^53 in an intent's reward, such as
  `amount: 1000000000000000001`, is read exactly. Before, only the `1000000000000000001n` spelling
  compiled there.

```js
function main(initcode: bytes, salt: Uint256): Address {
  require(ctx.txOrigin() != ctx.coinbase(), "same");
  const deployed = evm.create2(initcode, salt, 0);
  require(evm.create2Address(ctx.self(), salt, crypto.keccak256(initcode)) == deployed, "create2");
  return evm.create3(initcode, salt);
}
```

### Compiler and engines

- **Compiler 2.4.0 → 2.5.0:** Pairs with v12-evm 1.2.0 and kitchen-evm 1.2.0; v12-svm 1.3.0 and
  kitchen-svm 1.0.0 are unchanged. A direct caller of the compiler gets the `chain` and
  `chainProfiles` options: a chain's profile can mark a builtin `"unsupported"`, which makes a use
  of it a compile error naming the chain, or give a read that takes no arguments a constant to fold
  into the program. The SDK and the `sauce` command pass no profile, so their programs compile as
  before. Errors thrown by `compile` carry a `diagnostics` array that places each problem in its
  module, so a tool no longer parses the message text; an error with no source location, such as a
  builtin refused on Solana, carries an empty array. The reworded compile messages are listed under
  SauceScript.
- **v12-evm 1.1.0 → 1.2.0:** Pairs with compiler 2.5.0. The Pot's code changed, so every new Pot has
  a new address, and this engine refuses Pots made for earlier engines. Existing Pots keep cooking
  on the engine they were made for; a Pot names its engine on every cook, and nothing migrates. This
  shipped as a minor release under a documented exception. `eval` runs as the calling Pot,
  read-only, instead of as the engine, so `ctx.self()`, storage and balance reads inside it see the
  Pot, and nested `eval` works again; the engine no longer runs a program at its own address.
  `ctx.blobBaseFee()` returns each network's real blob base fee; earlier engines returned a constant
  on every chain.
- **kitchen-evm 1.1.0 → 1.2.0:** Pairs with v12-evm 1.2.0. Every new Pot has a new address, so
  derive Pot addresses with the SDK. `Kitchen.deploySharedPot(salt)` makes a Pot with no owner and a
  fixed Router, which anyone may cook on, and the Kitchen's fee still applies;
  `deployPot(owner, salt, true)` makes a Private Pot with a fixed Router; matching `predict…`
  functions give each address. The Router moves to generation 4, with one exact-input method for
  each venue family that calls back in the middle of a swap (`swapV3`, `swapV4`, `swapMaverickV2`,
  `swapInfinityCL` and `swapInfinityBin`), each returning `(amountInUsed, amountOut)`, and
  `flash(callback, swap)` runs a program inside a venue's callback. Only a Pot may call them. This
  Router is about a third the size and uses roughly 4k to 15k less gas per swap leg.
  `Kitchen.setRouter` installs it for new Pots, existing Pot owners opt in with `Pot.setRouter`, and
  generation 3 stays deployed. The unified `swap`, exact-output mode, `swapMaverickV2Bounded`, every
  quote method and the wrappers for venues that are paid first (Uniswap V2, Curve, Balancer V2, DODO
  V2, Trader Joe LB and WOOFi) are gone from it: a program calls those venues directly, and
  `@sauce/router` in this release does. Because the 1.2.0 Router has no quote method, the SDK also
  pins kitchen-evm 1.1.0's Router, for Uniswap V3 and V4 quotes only.

**Also breaking:** Pot addresses change with kitchen-evm 1.2.0; existing Pots keep their engine.

## SDK 0.99.8 — 2026-10-02

Compiler 2.4.0, v12-evm 1.1.0, kitchen-evm 1.1.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.7.

### SauceScript

- **Added** (Solana): 1,799 tokenized stocks and ETFs are names, each standing for its mint: xStocks
  such as `TSLAx`, Ondo's such as `TSLAon`, Backpack's such as `NVDA_US`, and PreStocks'. They are
  Token-2022 mints, moved with `transferChecked` and `approveChecked`. PreStocks' mints charge a
  transfer fee, so measure what arrives.

```js
function main(tokenProgram: Account, from: Account<Writable>, mint: Account, to: Account<Writable>, owner: Account<Signer>, amount: Uint256): void {
  transferChecked(TSLAx, tokenProgram, from, mint, to, owner, amount, 8);
}
```

## SDK 0.99.7 — 2026-10-02

Compiler 2.4.0, v12-evm 1.1.0, kitchen-evm 1.1.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.6.

### SauceScript

- **Added** (both): A program compiled through the SDK can carry type annotations: typed `main`
  parameters, which are the program's run-time arguments, return types, typed helper functions,
  `interface` declarations, and on Solana `Account` parameters. Before, any annotation was a parse
  error there, so such a program took no `main` arguments.
- **Added** (EVM): Every protocol in the registry is a namespace, 135 of them, plus family names
  such as `Balancer`, `Curve`, `Euler`, `Gmx` and `Yearn`: `Balancer.Vault`, `Curve.RouterNG`,
  `UniswapV4.StateView`.
- **Added** (EVM): An interface with no fixed address is called on an address you give, as
  `UniswapV3.Pool(pool).slot0()` or `UniswapV3.Pool.at(pool).slot0()`. The registry's AMMs have pool
  and pair interfaces, and `Erc4626.Vault(vault)` binds a vault.
- **Added** (EVM): `available(<name>)` tests at compile time whether the chain has a contract or
  token, so a branch can depend on the chain. A name no chain has is an error.
- **Added** (EVM): `@sauce/router`, a swap library with one function per venue: `uniswapV2`,
  `uniswapV3`, `uniswapV4`, `curve`, `balancerV2`, `dodoV2`, `traderJoeLB`, `woofi` and
  `maverickV2`, and `try` forms for Uniswap V2, Curve, Balancer V2 and Trader Joe LB. Each takes
  `(pool, tokenIn, tokenOut, amountIn, …venue details, minOut, recipient)` and returns the amount
  received. It is imported, and it is EVM only.
- **Added** (EVM): `@sauce/token`'s `permit(...)`, EIP-2612, checked by the owner's nonce moving by
  one, and `permitTransferFrom(...)`, through Permit2, pull tokens in on a signature.
- **Added** (EVM): Tokenized stocks and ETFs are token names with the same methods as `USDC`: 1,731
  on Ethereum, such as `TSLAx`, `TSLAon` and `bTSLA`, and 67 on Base, such as `TSLAc`.
- **Added** (Solana): `USDC`, `USDT`, `PYUSD` and `WSOL` are names, each standing for the mint's
  32-byte key.
- **Added** (Solana): `@sauce/token`'s reads accept Token-2022 accounts, and `ownerOf`,
  `transferChecked` and `approveChecked` are added. The checked writes take either token program
  and refuse a mint whose transfer hook names a program. The older writes revert with a reason, such
  as "wrong mint".
- **Changed** (EVM): Some protocol names change. `CompoundV3.CometUSDC`, `CometWETH` and `CometUSDT`
  (and the same under `Compound.`) become `CUSDCv3`, `CWETHv3` and `CUSDTv3`, and the address names
  `CompoundV3_CometUSDC` and so on become `CompoundV3_CUSDCv3` and so on. `Pancakeswap.Factory` is
  ambiguous now: write `PancakeswapV2.Factory` or `PancakeswapV3.Factory`. `Erc4626.ERC4626Vault`,
  which could not be called, becomes `Erc4626.Vault`.
- **Changed** (EVM): An intent a program opens funds its reward by moving it into the intent's
  vault and then publishing, instead of approving the Portal and publishing and funding in one call.
- **Changed** (EVM): As an intent destination, `Monad(() => …)` now compiles and `Sonic(() => …)` is
  refused.
- **Changed** (EVM): A token or protocol name the chain does not have is refused with an error that
  names the chain and suggests the nearest name.
- **Now refused** (EVM): On Arc, a reward that offers both native value and USDC, because USDC is
  Arc's native coin and the Portal would reject the reward.
- **Removed** (both): Source that returns at top level is no longer wrapped in `main`. Declare
  `function main(): Uint256 { … }` instead.
- **Fixed** (EVM): Names inside an intent a program opens resolve on the right chain: the body and
  its delivery on the destination, the reward on the chain the program runs on. Earlier releases
  could use one chain's token addresses throughout. Intent hashes change.
- **Fixed** (EVM): An intent whose values are all known when the program compiles, with no captured
  local, compiles. An intent body can call the file's own functions and use its imports.
- **Fixed** (EVM): An argument in a token-only intent body can be arithmetic, which makes the body
  compile as a program, or a plain integer above 2^53, which is now read exactly.

```js
import { uniswapV3 } from "@sauce/router";
function main(pool: Address, amountIn: Uint256, minOut: Uint256): Uint256 {
  return uniswapV3(pool, USDC, WETH, amountIn, 0, minOut, ctx.self());
}
```

```js
function main(tokenA: Address, tokenB: Address): Uint256 {
  if (available(UniswapV3.Factory)) {
    const pool = UniswapV3.Factory.getPool(tokenA, tokenB, 500);
    const [sqrtPriceX96] = UniswapV3.Pool(pool).slot0();
    return sqrtPriceX96;
  }
  return 0;
}
```

**Also breaking:** The `sauce` command and the MCP server build and send transactions only on
Ethereum, Base and Solana. The `sauce-dev-tools` bin is removed; the `sauce-run` skill is renamed
`sauce-cli`; intent commands move under `sauce intent <verb>`.
Solana token rows need `tokenProgram`. The `swap` namespace, `swapThenDepositSource` and several
swap action kinds are removed. The per-chain helpers leave `@eco-incorp/sauce/deployments`. Intents
target eco-routes' Portal 2.12.

## SDK 0.99.6 — 2026-09-30

Compiler 2.4.0, v12-evm 1.1.0, kitchen-evm 1.1.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. Same compiler
and engines as 0.99.5.

### SauceScript

- **Added** (EVM): `USDC.transferFrom(from, to, amount)` is a token shorthand, with the same
  `SafeERC20` behaviour as the other writes.
- **Changed** (EVM): The token shorthand writes, `USDC.transfer`, `USDC.approve` and
  `Token(addr).transfer`, `.approve` and `.transferFrom`, go through `@sauce/token`'s `SafeERC20`
  writes. Tokens that return nothing, such as USDT, work, and a `false` return reverts. Programs
  built from them get new hashes. An explicit `IERC20.at(token).transfer(...)` stays the raw call.
- **Changed** (EVM): A use of `Token(addr)` other than as the receiver of a method call, or through
  one `const t = Token(addr)` only ever called as `t.method(...)`, is refused with an error that
  lists the forms that work. Such uses were already refused, by a less helpful error; reads such as
  `Token(x).balanceOf(w)` still compile.
- **Changed** (EVM): In an intent body made only of token writes, each `approve` first sets the
  allowance to zero and then to the amount. These calls run as plain route calls, without
  `SafeERC20`'s checks.
- **Now refused** (EVM): Using a token write's result, as in `const ok = USDC.transfer(to, amount)`.
  A write returns nothing.
- **Now refused** (EVM): A program that uses the token shorthand cannot declare a function named
  `__sauce_transfer`, `__sauce_approve` or `__sauce_transferFrom`. Its own `transfer` still works.

```js
function main() {
  USDC.transferFrom(ctx.msgSender(), ctx.self(), 1000000);
}
```

**Also breaking:** Callers of `rewriteTokenMembers` must prepend `tokenImportLines(result)`. The
`crvusd` and `frax` templates' `transfer` and `approve` return `1`.

## SDK 0.99.5 — 2026-09-30

Compiler 2.4.0, v12-evm 1.1.0, kitchen-evm 1.1.0, v12-svm 1.3.0 and kitchen-svm 1.0.0. New since
0.99.4: compiler 2.4.0, v12-evm 1.1.0, kitchen-evm 1.1.0 and v12-svm 1.3.0.

### SauceScript

- **Added** (EVM): A program can open a cross-chain intent itself, with
  `Chain(() => { … }).reward({ tokens: [...] })`, and use its own locals in it. A body made only of
  token transfers and approves becomes route calls. Any other body is compiled for the destination
  and run there, given a delivery argument and an execution fee. Intents can nest.
- **Added** (EVM): Programs compile for Arc, where `USDC`, `EURC`, `USYC`, `WETH` and Arc's protocol
  contracts are names, and `Arc(() => …)` is an intent destination.
- **Changed** (both): Compiler 2.4.0 accepts and refuses the same programs as 2.3.0, but its output
  runs only on the engines this release pairs with, and the reverse. Recompile every program.
- **Changed** (EVM): `@sauce/token`'s `transfer`, `transferFrom` and `approve` behave like
  OpenZeppelin's `SafeERC20`. A token that returns nothing is accepted only if it has code, any
  return value must be `true`, and `approve` resets a non-zero allowance first. Before, each write
  decoded the `bool`, which reverted on tokens that return nothing and accepted `false`.
- **Changed** (EVM): Encoding a tuple of more than 255 fields is still refused, and the error now
  says the limit is the engine's and points at the source.
- **Fixed** (EVM): A plain number among a contract call's arguments, or in a multi-value
  `abi.encode`, is no longer at risk of being taken for an internal pointer. For some values that
  gave the callee a wrong argument or ran the cook out of gas.
- **Fixed** (EVM): Protocol calls take the arguments the deployed contracts take.
  `UniswapV3.SwapRouter02.exactInputSingle(...)` and its siblings compile with the deployed struct,
  which has no `deadline`; `UniswapV4.UniversalRouter.execute(commands, inputs)` needs no deadline;
  `Cctp.TokenMessenger.depositForBurn(...)` no longer decodes a return value the contract does not
  send, which made every call revert; 1inch `unoswap`'s fourth argument is a single word.

In 0.99.5, an EVM-origin program could capture its sender and USDC balance at run time and open
an Arbitrum intent transferring that amount to the sender. Its deadline and creator came from
the `intents` compile option. Program-opened intents and that option are removed in
SDK 0.99.16 (compiler 2.6.0); see [Programs and arguments](guides/cli-programs.md) for current
single-chain programs.

### Compiler and engines

- **Compiler 2.3.0 → 2.4.0:** Pairs with v12-evm 1.1.0, kitchen-evm 1.1.0 and v12-svm 1.3.0.
  Pair by exact version even when an artifact's revision label stays the same. Nested EVM tuples
  in `abi.encode` and call arguments are handled correctly. Solana output is smaller and cheaper.
- **v12-evm 1.0.1 → 1.1.0:** Pairs with compiler 2.4.0. Recompile programs rather than mixing
  compiler and engine releases; the nested tuple fix above changes the required pairing.
- **kitchen-evm 1.0.0 → 1.1.0:** Pairs with compiler 2.4.0 and v12-evm 1.1.0. Every Pot made after
  the upgrade has a new address, for two reasons: a Pot is created with no constructor arguments,
  and the Router moves to generation 3 while the Kitchen stays at generation 2. Both shipped as a
  minor release under a documented exception to the major-version rule. Existing Pots keep their
  address, Router and engine; use an engine built for the new Pots. A Router upgrade no longer moves
  Pot addresses: it is a new Router generation plus `Kitchen.setRouter(address)`, which is
  owner-only and refuses an address with no code, and `Pot.setRouter(address)` moves one Pot to
  another Router. The Router accepts Synthra V3 and UnitFlow V3 callbacks, bounded Maverick V2 swaps
  take a tick limit, and swap callbacks are single-use and cannot be paid more than the swap's exact
  input.
- **v12-svm 1.2.0 → 1.3.0:** Pairs with compiler 2.4.0; older programs need their earlier engine.
  Execution is cheaper across measured workloads, and the program binary is smaller. Fixes
  incorrect scalar reads that could affect arithmetic, comparisons, hashes and call arguments;
  existing affected programs compile to the same bytes. Concatenation rejects invalid data ranges.

**Also breaking:** Pot addresses change with kitchen-evm 1.1.0. No RPC endpoints ship
(`Chain.rpcUrls` is removed), and the SDK reads no environment variables. Chain accessors are named
imports, not globals; `baseDirs` and the earlier actions entry points are removed. The Solana
artifact helpers move to `@eco-incorp/sauce/svm/engine-artifacts`. The settle program grows from 356
to 435 bytes, with a new hash.

## SDK 0.99.4 — 2026-09-25

Compiler 2.3.0, v12-evm 1.0.1, kitchen-evm 1.0.0, v12-svm 1.2.0 and kitchen-svm 1.0.0. New since
0.99.3: v12-svm 1.2.0.

### SauceScript

No language change.

### Compiler and engines

- **v12-svm 1.1.0 → 1.2.0:** Adds `cookAndPayFromAccountPinned`, a direct staged cook that checks
  the SHA-256 of the whole code account, runtime arguments included, against an expected hash before
  it charges the fee or runs. A mismatch fails with `CodeHashMismatch`. The unpinned direct staged
  cook from 1.1.0 is unchanged: to get the content check, choose the pinned one and pass the hash on
  every cook.

## SDK 0.99.3 — 2026-09-25

Compiler 2.3.0, v12-evm 1.0.1, kitchen-evm 1.0.0, v12-svm 1.1.0 and kitchen-svm 1.0.0. New since
0.99.2: v12-svm 1.1.0.

### SauceScript

No language change.

### Compiler and engines

- **v12-svm 1.0.1 → 1.1.0:** Adds direct paid cooks that skip the Kitchen's call frame, so a caller,
  the engine, a bridge, a venue and a token fit Solana's five-frame limit: `cook_and_pay` for inline
  bytecode and `cook_and_pay_from_account` for staged code. Each takes `max_execution_fee`, refuses
  a higher configured fee before it pays, and grants no Pot signature. Their fees use the Kitchen's
  fee configuration and withdrawal. A direct paid inline cook uses about 12,700 to 14,100 fewer
  compute units than a paid Kitchen cook, and every cook derives the Pot once, saving about 1,800
  compute units.

## SDK 0.99.2 — 2026-09-24

Compiler 2.3.0, v12-evm 1.0.1, kitchen-evm 1.0.0, v12-svm 1.0.1 and kitchen-svm 1.0.0. New since
0.99.1: compiler 2.3.0, v12-evm 1.0.1 and v12-svm 1.0.1.

### SauceScript

- **Added** (EVM): A contract call that returns one value can keep its result and fall back to a
  constant when it fails, in a `const`, an assignment or a `return`. The fallback must be a constant
  that fits the declared result type. A raw `evm.call`, which returns bytes, cannot use it.
- **Added** (Solana): `acct.dataLen` reads an attached account's data length in bytes. It is
  read-only, and a compile error on EVM.
- **Changed** (both): Recompiling gives different, usually smaller bytecode, so a program's hash
  changes. What the program does is unchanged.
- **Changed** (EVM): According to the compiler's release notes, a raw `Uint256[]` return holds its
  values as contiguous 32-byte words instead of boxed ones, so an off-chain decoder of such a return
  must read it that way. Programs built by an earlier compiler keep the old shape until recompiled.
- **Changed** (Solana): `@sauce/token`'s `totalSupply(mint)` and `decimals(mint)` require an
  initialized SPL Token mint of 82 bytes. A token account or an uninitialized account passed as the
  mint reverts instead of returning a number read from the wrong bytes.
- **Now refused** (EVM): An `async` or generator function as a `.catch()` handler. A plain
  `() => { }` or `function () { }` handler is still accepted.
- **Fixed** (EVM): `abi.encode` of an array of numbers could mis-encode an element, without
  reverting. Recompile programs built by an earlier compiler.

Here `quoter.abi.json` contains this ABI (serve it through `options.resolve` when compiling from
source text rather than a file):

```json
[
  {
    "type": "function",
    "name": "quote",
    "stateMutability": "view",
    "inputs": [{ "name": "amountIn", "type": "uint256" }],
    "outputs": [{ "name": "amountOut", "type": "uint256" }]
  }
]
```

```js
import Quoter from "./quoter.abi.json";
function main(q: Address, amountIn: Uint256): Uint256 {
  const out = Quoter.at(q).quote(amountIn).catch(() => {
    return 0;
  });
  return out;
}
```

```js
function main(mint: Account): Uint256 {
  require(mint.dataLen == 82);
  return mint.dataLen;
}
```

### Compiler and engines

- **Compiler 2.2.1 → 2.3.0:** Pairs with v12-evm 1.0.1, kitchen-evm 1.0.0 and v12-svm 1.0.1;
  `acct.dataLen` needs v12-svm 1.0.1 or later. Output is smaller and cheaper to run: small scalar
  helpers are inlined when that pays, repeated expressions and tuple reads are computed once,
  `x + 0` and `x * 1` fold to `x`, and EVM scalar array literals are packed. Inlining alone cut
  about 24% of EVM gas and 33% of Solana compute units on an arithmetic benchmark. The `abi.encode`
  fix listed under SauceScript concerns EVM programs compiled by compilers 0.3.0 through 2.2.1, so
  recompile those; Solana is not affected.
- **v12-evm 1.0.0 → 1.0.1:** The engine is cheaper to run: about 5.8% less gas on a recursive
  benchmark. The scalar-array fix released beside it is a compiler fix, not an engine one: upgrade
  the compiler.
- **v12-svm 1.0.0 → 1.0.1:** Adds `acct.dataLen`, an account's data length, which `@sauce/token`
  uses to check an SPL mint before it reads supply or decimals; compiler output that uses it needs
  this engine. Total compute fell 22% to 25% on the measured swap programs.

**Also breaking:** The package needs Node.js 24 or newer. `IntentOptions` needs `execution`, or both
`pot` and `engine`. The settle program shrinks from 362 to 356 bytes, with a new hash.

## SDK 0.99.1 — 2026-09-17

Compiler 2.2.1, v12-evm 1.0.0, kitchen-evm 1.0.0, v12-svm 1.0.0 and kitchen-svm 1.0.0. New since
0.99.0: compiler 2.2.1 and the 1.0.0 releases of v12-evm, kitchen-evm, v12-svm and kitchen-svm.

### SauceScript

- **Now refused** (EVM): Calling a contract function whose ABI has a fixed-size array parameter of
  256 or more elements, such as `uint256[256]`, whatever is passed. Compiler 2.2.0 encoded the
  argument as a different ABI type than the callee expects. Declaring such a function in an
  imported ABI without calling it still compiles.
- **Fixed** (EVM): An object literal passed for a fixed-size array parameter (`T[N]`) of a contract
  call has every field type-checked, not only the first. A wrong type at a later position used to
  compile to the wrong layout; now it is a compile error. A wrong element count was already refused.

### Compiler and engines

- **Compiler 2.2.0 → 2.2.1:** Pairs with the 1.0.0 engines and Kitchens, which run what 2.2.0 output
  ran: no engine or API change. The two fixes are listed under SauceScript.
- **v12-evm 0.8.0 → 1.0.0:** Declares the instruction set stable. Runtime behaviour is the same as
  0.8.0, so nothing needs to change. `crypto.findPDA` seeds are bounds-checked on the EVM; compiler
  output was never affected. From here, an incompatible change to what an instruction does needs a
  major version.
- **kitchen-evm 0.5.0 → 1.0.0:** Declares the ABIs and the derivation of their addresses stable,
  with no ABI, address or behaviour change: Pot addresses are the same as in 0.99.0. From here a
  breaking ABI change needs a major version, unless the release notes state an exception.
- **v12-svm 0.8.0 → 1.0.0:** Declares the wire contract stable: the instruction encoding, the
  account order a caller attaches and the instruction semantics change only in a major version.
  Runtime behaviour is unchanged. Program ids derived per version are not part of the promise.
- **kitchen-svm 0.4.0 → 1.0.0:** Declares the Anchor IDL stable: instruction names and arguments,
  account lists and roles, and the seeds a client derives addresses from change only in a major
  version. Runtime behaviour is unchanged. The program id is fixed and upgraded in place, so it is
  not a version promise.

## SDK 0.99.0 — 2026-09-17

Compiler 2.2.0, v12-evm 0.8.0, kitchen-evm 0.5.0, v12-svm 0.8.0 and kitchen-svm 0.4.0.

### SauceScript

The first release of `@eco-incorp/sauce`. The language at this release:

- **Types:** `Uint256` (also `number` and `bigint`) and `Address` are one unsigned 256-bit
  integer; `bool` is kept apart from numbers; `bytes` and `string` are byte strings; `T[]` is an
  array; a record is `{ a: T }` or a top-level `interface`. An unannotated parameter is a number.
  `as`, unions, `Array<T>` and `T[N]` are refused.
- **Literals:** integers exact to 256 bits (`1n` is the same integer), `0x` hex, `_` separators,
  `hex` tagged byte strings, arrays and records. Decimals, `null` and template literals are refused.
- **Operators:** checked `+ - * / % **`, bitwise operators, unsigned comparisons, `==` and `!=`
  (and `===`, `!==`), `! && ||` and `?:`. Compound assignment works on plain variables, and
  `++` and `--` as statements. `>>>`, `??=`, `++` as a value and `a[i] += v` are refused. A
  constant that overflows is a compile error.
- **Control flow:** `if`/`else`, `while`, C-style `for`, `for…of` over an array, unlabelled
  `break` and `continue`, and `return`. `switch`, `try`/`catch`, labels, classes, optional
  chaining, nested functions and arrow functions outside `.catch()` are refused.
- **Functions:** top-level declarations, recursion allowed; a function not declared `: void` returns
  on every path. A file with no `main` is a script. Destructuring takes tuple values apart.
- **Modules and imports:** named imports of SauceScript modules; `import X from "./x.abi.json"`
  binds a contract ABI; `with { type: "json" }` reads JSON as constants. A top-level `const` is a
  compile-time constant, a `const` array a table read at a literal index, and a `let` scratch
  space for one run.
- **Builtins:** `require`, `revert`, `throw`, `log` and `eval`; `ctx.msgSender()`, `ctx.self()`,
  `ctx.chainId()`, `ctx.blockNumber()`, `ctx.timestamp()`, `ctx.selfBalance()`, `ctx.msgData()`
  and `ctx.balance(addr)`; `crypto.keccak256`, `crypto.ecdsaVerify` and `crypto.findPDA`;
  `Math.sqrt`, `Math.mulDiv` and modular and signed helpers; `.slice`, `.concat`, `.length`,
  `.toBytesBe(w)` and `.toBytesLe(w)`. `main` takes run-time arguments, ABI-encoded or compact.
- **EVM only:** `ctx.msgValue()`, `ctx.gasLeft()` and the code checks on an address; `abi.encode`
  and `abi.decode`; `evm.call`, `evm.static`, `evm.delegate` and storage, transient included;
  `log` with topics; contract bindings, `Abi.at(addr).method(...)`; `.catch(() => { … })` as a
  statement after a call. There is no contract creation.
- **Solana only:** `main`'s `Account` parameters, with `Writable` and `Signer` roles, are the
  program's accounts in order; `svm.sload`, `svm.sstore`, `svm.call` and the remaining accounts;
  `account.address`, `account.owner` and `==` on accounts.
- **What the SDK adds:** a program is a source string or a closure's text, wrapped in `main` when it
  has none. Type annotations are a parse error there, so such a program takes no `main` arguments.
  On EVM chains `USDC.transfer`, `USDC.approve`, `USDC.balanceOf` and `Token(addr).method(...)`
  are raw ERC-20 calls that decode the `bool`, not `SafeERC20`; `self.USDC` reads a balance and a
  bare `self` is `ctx.self()`. The names are 21 protocol namespaces (16 protocols, 5 family names)
  and `USDC`, `USDT`, `WETH`, `WPOL` and `WMON` on six chains, none on Solana. A program cannot
  open an intent, and on Solana the token shorthand is refused.

The [SauceScript reference](reference/saucescript.md) describes the language as it is today.

### Compiler and engines

- **Compiler 2.2.0:** Compiles for EVM and Solana. The `compactArgs` option, off by default, encodes
  entry arguments in the compact encoding instead of the ABI; `CompileResult` carries `isaRevision`,
  `entryEncoding` and, with `compactArgs`, `entrySchema`, and arguments are encoded with that
  schema. Programs pair with the engines released beside it, v12-evm 0.8.0 and v12-svm 0.8.0;
  pair by exact version. Compact arguments were subsequently removed in compiler 2.6.
- **v12-evm 0.8.0:** The engine runs only when called from a Pot the Kitchen made, so call programs
  through the Kitchen and your Pot, never the engine directly. Element and field writes are checked
  before they write, and execution costs less. It decodes compact entry arguments. Nested `eval` is
  not supported in this release; one level works.
- **kitchen-evm 0.5.0:** Every cook, whichever engine it names, pays the Kitchen's flat fee: `cook`
  reverts unless it sends at least `Kitchen.executionFee()`, so read the fee before each cook. Every
  Pot shares one creation code and reads its owner and salt from the Kitchen. Derive Pot addresses
  with the SDK.
- **v12-svm 0.8.0:** The engine runs only for a Pot that a Kitchen `cook` signs, and a direct call
  to it is rejected. Every `cook` and `cook_from_account` pays the Kitchen's flat fee and must carry
  `max_execution_fee`. Element writes are checked, and compact entry arguments decode.
- **kitchen-svm 0.4.0:** A Kitchen cannot cook until its fee is set with `initialize_execution_fee`,
  and every client passes the fee configuration and `max_execution_fee`. The fee is a flat amount of
  lamports, collected before the engine runs and rolled back if the engine run fails; a raised fee
  rejects a stale quote. A Kitchen without an upgrade authority has a frozen fee and fees nobody can
  collect. The Kitchen signs the Pot it cooks for, and the engine checks it. Cooks in one Kitchen
  run one after another.

**Also breaking**, for a project moving from `@eco-incorp/sauce-sdk` (see
[Before 0.99](#before-099)): `createSauceSvmClient` needs a `kitchen` address, and `maxExecutionFee`
where the Kitchen charges a fee. `buildCookInstruction` and `buildCookFromAccountInstruction` need
`pot`, `feeConfig` and `maxExecutionFee`. The settle program changes from 363 to 362 bytes, with a
new hash.

## Before 0.99

The compiler, the engines and the Kitchens each had releases before the first release of
`@eco-incorp/sauce`, and the SDK itself was published under another name, `@eco-incorp/sauce-sdk`.
This page does not record any of them: it starts at SDK 0.99.0.

## Next

[Upgrading](guides/upgrading.md) walks through moving a project from one SDK release to the next,
using the **Now refused**, **Removed** and **Also breaking** items above.
