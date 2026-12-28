/**
 * Stabble Weighted Swap venue adapter — program
 * `swapFpHZwjELNnjvThjajtiVmkz3yPQEHjLtka2fwHW`, a Balancer-style weighted
 * (2..4 token) Anchor AMM sharing the SAME `Pool`/`Vault` account shapes and
 * `Vault` custody program as its stable-swap sibling. See
 * `../stabble-common.ts`'s module doc for the shared layout citations and
 * `weighted_math.rs`'s `#[test]`-verified math this port mirrors.
 *
 * SCOPE: AtoB only (tokens[0] -> tokens[1]) — see the stable-swap sibling's
 * module doc for why (same precedent this repo already carries for
 * saber-stableswap/meteora-damm-v1-stable); the underlying math
 * (`weightedCalcOutGivenIn`) supports ANY token-index pair. Only plain
 * SPL-Token (Tokenkeg) mints are in scope (the v1 `swap` entry point, not
 * `swap_v2`, carries no Token-2022/transfer-fee accounting).
 *
 * A REAL, on-chain hard capacity cap applies: `amountIn` (wrapped) past 30%
 * of the wrapped `balanceIn` makes the real program's own `calc_out_given_in`
 * return `None` (an instruction panic, not a graceful 0) — `emitQuote`/
 * `referenceQuote` below CLAMP to that boundary rather than reproducing the
 * panic, matching this repo's "a capacity bound is real depth, not an
 * arithmetic accident" convention (see meteora-damm-v1-stable's ladder doc).
 */
import type { Address } from "@solana/kit";
import { readUintLE } from "../math.js";
import {
  assertStabbleU64AmountIn,
  calcUnwrappedAmount,
  calcWrappedAmount,
  complement,
  decodeStabblePoolCommon,
  decodeStabbleVault,
  deriveStabbleVaultAuthority,
  findStabbleAta,
  mulDown,
  STABBLE_SWAP_DISCRIMINATOR,
  STABBLE_TOKEN_PROGRAM_ID,
  STABBLE_VAULT_PROGRAM_ID,
  WEIGHTED_MAX_IN_RATIO,
  WEIGHTED_MAX_TOKENS,
  WEIGHTED_SWAP_PROGRAM_ID,
  weightedCalcOutGivenIn,
  weightedCoreQuoteLines,
  type StabbleTokenScale,
} from "../stabble-common.js";
import { accountDataLoader } from "../../loader.js";
import { poolOwnedBy } from "../pool-owner.js";
import type {
  AccountBytesMap,
  OwnedAccountLoader,
  PoolConfig,
  SvmVenueAdapter,
  SwapUser,
  VenueAccount,
  VenueSwap,
} from "../types.js";
import { TOKEN_2022_PROGRAM_ID, classifyMintProgram } from "../../token-program.js";
import { parseMintExtensions } from "../../token-extensions.js";

const SLUG = "stabble-weighted-swap";

// Weighted variant field offsets (see ../stabble-common.ts module doc).
const INVARIANT_OFFSET = 106;
const SWAP_FEE_OFFSET = 114;
const TOKENS_OFFSET = 122;
const TOKEN_SIZE = 58;
const WEIGHT_SUB_OFFSET = 50;
const BAL_SUB_OFFSET = 42;
const POOL_MIN_LENGTH = 126;

export interface StabbleWeightedToken extends StabbleTokenScale {
  mint: Address;
  decimals: number;
  balance: bigint;
  weight: bigint;
  vaultTokenAccount: Address;
}

export interface StabbleWeightedSwapPoolConfig extends PoolConfig {
  venue: typeof SLUG;
  vault: Address;
  authorityBump: number;
  isActive: boolean;
  swapFee: bigint;
  tokens: StabbleWeightedToken[];
  vaultAuthority: Address;
  withdrawAuthority: Address;
  beneficiary: Address;
  beneficiaryTokenOut: Address;
}

function asWeightedConfig(cfg: PoolConfig): StabbleWeightedSwapPoolConfig {
  if (cfg.venue !== SLUG)
    throw new Error(`stabble-weighted-swap adapter got a config for venue '${cfg.venue}'`);
  return cfg as StabbleWeightedSwapPoolConfig;
}

export const stabbleWeightedSwap: SvmVenueAdapter = {
  slug: SLUG,
  kind: "constant-product", // no discrete window/Newton — a closed-form curve, same bucket as CP families for CU/oracle purposes
  programId: WEIGHTED_SWAP_PROGRAM_ID,

  async fetchPoolConfig(
    owned: OwnedAccountLoader,
    pool: Address,
  ): Promise<StabbleWeightedSwapPoolConfig> {
    const load = accountDataLoader(
      poolOwnedBy(owned, "stabble-weighted-swap", pool, WEIGHTED_SWAP_PROGRAM_ID),
    );
    const data = await load(pool);
    const common = decodeStabblePoolCommon(
      pool,
      data,
      SLUG,
      TOKENS_OFFSET,
      TOKEN_SIZE,
      true,
      POOL_MIN_LENGTH,
    );
    if (common.tokens.length > WEIGHTED_MAX_TOKENS) {
      throw new Error(
        `${SLUG} pool ${pool} has ${common.tokens.length} tokens, expected at most ${WEIGHTED_MAX_TOKENS}`,
      );
    }
    if (!common.isActive) throw new Error(`${SLUG} pool ${pool} is not active`);

    const vaultData = await load(common.vault);
    const vault = decodeStabbleVault(pool, vaultData);
    if (!vault.isActive)
      throw new Error(`${SLUG} pool ${pool}'s vault ${common.vault} is not active`);
    const vaultAuthority = deriveStabbleVaultAuthority(common.vault, vault.authorityBump);

    const [tokenA, tokenB] = common.tokens as Array<
      (typeof common.tokens)[number] & { weight: bigint }
    >;

    // This venue's v1 `swap` entry point is legacy-SPL (Tokenkeg) only — no
    // Token-2022/transfer-fee accounting (see the module doc SCOPE). Detect a
    // Token-2022 (or otherwise un-routable) mint per side by its OWNER (an
    // extensionless Token-2022 mint is byte-identical to a legacy one) and
    // GRACEFULLY SELF-DROP the pool: the SvmRoute orchestrator catches a
    // fetchPoolConfig throw and drops the venue. The LEGACY path is
    // byte-identical — a Tokenkeg-owned mint classifies as Tokenkeg, parses no
    // extensions, and the config is built exactly as before; an unreadable
    // mint (a fixture that does not vendor it) falls back to the legacy
    // assumption.
    const _mints = [tokenA.mint, tokenB.mint];
    const _mintAccounts = await Promise.all(_mints.map((mint) => owned(mint)));
    for (let _i = 0; _i < _mints.length; _i++) {
      const mint = _mints[_i]!;
      const mintAccount = _mintAccounts[_i]!;
      if (mintAccount === null) continue;
      if (
        classifyMintProgram(mint, mintAccount.data, mintAccount.owner) === TOKEN_2022_PROGRAM_ID
      ) {
        throw new Error(
          `${SLUG}: dropping pool ${pool} — mint ${mint} is Token-2022 (this venue's swap is legacy-SPL only)`,
        );
      }
      const { blocking } = parseMintExtensions(mintAccount.data);
      if (blocking.length > 0) {
        throw new Error(
          `${SLUG}: dropping pool ${pool} — mint ${mint} is un-routable: ${blocking.join("; ")}`,
        );
      }
    }

    const vaultTokenA = await findStabbleAta(vaultAuthority, tokenA.mint);
    const vaultTokenB = await findStabbleAta(vaultAuthority, tokenB.mint);
    const beneficiaryTokenOut = await findStabbleAta(vault.beneficiary, tokenB.mint);

    const tokens: StabbleWeightedToken[] = [
      { ...tokenA, weight: tokenA.weight, vaultTokenAccount: vaultTokenA },
      { ...tokenB, weight: tokenB.weight, vaultTokenAccount: vaultTokenB },
    ];

    return {
      venue: SLUG,
      pool,
      vault: common.vault,
      authorityBump: common.authorityBump,
      isActive: common.isActive,
      swapFee: readUintLE(data as Uint8Array, SWAP_FEE_OFFSET, 8),
      tokens,
      vaultAuthority,
      withdrawAuthority: vault.withdrawAuthority,
      beneficiary: vault.beneficiary,
      beneficiaryTokenOut,
    };
  },

  quoteAccounts(cfg: PoolConfig): VenueAccount[] {
    const c = asWeightedConfig(cfg);
    return [{ ref: c.pool, address: c.pool }];
  },

  emitQuote(cfg: PoolConfig, i: number, amountIn: bigint): string {
    const c = asWeightedConfig(cfg);
    assertStabbleU64AmountIn(amountIn, `${SLUG} emitQuote`);
    const [tokenIn, tokenOut] = c.tokens;
    const wrappedIn = calcWrappedAmount(amountIn, tokenIn);

    // Account model (RS compiler): quoteAccounts() attaches the pool alone, so the
    // pool is slot 0 (acc0). accountUint lowered to CAST_LE and these are u64 LE
    // fields, so `.toLe()` is the exact endianness match.
    const lines: string[] = [
      `  const bal0_${i} = svm.sload(acc0, ${TOKENS_OFFSET + 4 + BAL_SUB_OFFSET}, 8).toLe();`,
      `  const bal1_${i} = svm.sload(acc0, ${TOKENS_OFFSET + 4 + TOKEN_SIZE + BAL_SUB_OFFSET}, 8).toLe();`,
      `  const fee${i} = svm.sload(acc0, ${SWAP_FEE_OFFSET}, 8).toLe();`,
    ];
    const xcapExpr = `Math.mulDiv(bal0_${i}, ${WEIGHTED_MAX_IN_RATIO}, 1000000000)`;
    lines.push(`  let wrapped${i} = ${wrappedIn};`);
    lines.push(`  if (wrapped${i} > ${xcapExpr}) { wrapped${i} = ${xcapExpr} }`);
    const core = weightedCoreQuoteLines(
      `q${i}_`,
      `bal0_${i}`,
      `bal1_${i}`,
      tokenIn.weight,
      tokenOut.weight,
      `wrapped${i}`,
      `rawOut${i}`,
    );
    lines.push(...core.map((l) => `  ${l}`));
    lines.push(`  const netOut${i} = Math.mulDiv(rawOut${i}, 1000000000 - fee${i}, 1000000000);`);
    const unwrapExpr =
      tokenOut.scalingFactor === 1n
        ? `netOut${i}`
        : tokenOut.scalingUp
          ? `netOut${i} / ${tokenOut.scalingFactor}`
          : `netOut${i} * ${tokenOut.scalingFactor}`;
    lines.push(`  const q${i} = ${unwrapExpr};`);
    return lines.join("\n");
  },

  buildSwap(cfg: PoolConfig, user: SwapUser, amountIn: bigint): VenueSwap {
    const c = asWeightedConfig(cfg);
    assertStabbleU64AmountIn(amountIn, `${SLUG} buildSwap`);
    const [tokenIn, tokenOut] = c.tokens;

    const data = new Uint8Array(25);
    data.set(STABBLE_SWAP_DISCRIMINATOR, 0);
    data[8] = 1;
    new DataView(data.buffer).setBigUint64(9, amountIn, true);
    new DataView(data.buffer).setBigUint64(17, 1n, true);

    return {
      programId: WEIGHTED_SWAP_PROGRAM_ID,
      data,
      accounts: [
        { ref: user.owner, signer: true },
        { ref: user.inAta, writable: true },
        { ref: user.outAta, writable: true },
        { ref: tokenIn.vaultTokenAccount, address: tokenIn.vaultTokenAccount, writable: true },
        { ref: tokenOut.vaultTokenAccount, address: tokenOut.vaultTokenAccount, writable: true },
        { ref: c.beneficiaryTokenOut, address: c.beneficiaryTokenOut, writable: true },
        { ref: c.pool, address: c.pool, writable: true },
        { ref: c.withdrawAuthority, address: c.withdrawAuthority },
        { ref: c.vault, address: c.vault },
        { ref: c.vaultAuthority, address: c.vaultAuthority },
        { ref: STABBLE_VAULT_PROGRAM_ID, address: STABBLE_VAULT_PROGRAM_ID },
        { ref: STABBLE_TOKEN_PROGRAM_ID, address: STABBLE_TOKEN_PROGRAM_ID },
      ],
    };
  },

  referenceQuote(cfg: PoolConfig, state: AccountBytesMap, amountIn: bigint): bigint {
    const c = asWeightedConfig(cfg);
    if (amountIn < 0n) throw new Error(`${SLUG} amountIn must be non-negative, got ${amountIn}`);
    if (amountIn === 0n) return 0n;
    assertStabbleU64AmountIn(amountIn, `${SLUG} referenceQuote`);

    const poolData = state[c.pool];
    if (poolData === undefined)
      throw new Error(`${SLUG} referenceQuote state is missing pool ${c.pool}`);
    const [tokenIn, tokenOut] = c.tokens;
    const bal0 = readUintLE(poolData, TOKENS_OFFSET + 4 + BAL_SUB_OFFSET, 8);
    const bal1 = readUintLE(poolData, TOKENS_OFFSET + 4 + TOKEN_SIZE + BAL_SUB_OFFSET, 8);
    const swapFee = readUintLE(poolData, SWAP_FEE_OFFSET, 8);

    const wrappedIn = calcWrappedAmount(amountIn, tokenIn);
    const cap = mulDown(bal0, WEIGHTED_MAX_IN_RATIO);
    const clamped = wrappedIn > cap ? cap : wrappedIn;
    const rawOut =
      weightedCalcOutGivenIn(bal0, tokenIn.weight, bal1, tokenOut.weight, clamped) ?? 0n;
    const netOut = mulDown(rawOut, complement(swapFee));
    return calcUnwrappedAmount(netOut, tokenOut);
  },
};

export { INVARIANT_OFFSET as STABBLE_WEIGHTED_INVARIANT_OFFSET, WEIGHT_SUB_OFFSET };
