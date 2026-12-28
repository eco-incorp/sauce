/**
 * Venue-adapter framework for the multi-venue solswap recipe: one adapter per
 * on-chain venue (raydium, pumpswap, orca, saber, meteora, ...) that decodes
 * pool state off-chain, emits the in-VM SauceScript quote fragment, builds the
 * venue's swap CPI, and mirrors the quote math in TS for tests.
 *
 * Original venue investigation (historical):
 * https://github.com/eco-incorp/sauce/blob/d3686430ee308994f95309a8c9b2d5930d71cf5d/docs/svm-venues.md
 */
import type { Address } from "@solana/kit";

/**
 * Data-only account source: address in, raw account data out (null when the account does not
 * exist). What the readers that need no owner take; `accountDataLoader` projects one out of an
 * {@link OwnedAccountLoader}.
 */
export type AccountLoader = (address: Address) => Promise<Uint8Array | null>;

/**
 * RPC-or-fixture account source WITH the owning program: address in, the account's data and owner
 * out (null when the account does not exist). `fetchPoolConfig` takes one of these, so LiteSVM
 * fixture tests run without any RPC.
 *
 * Owner-based classification is the only correct way to tell a legacy SPL mint from a Token-2022
 * one — an extensionless T22 mint is byte-identical to a classic 82-byte mint, so no amount of data
 * inspection can separate them. Every adapter's mint gate passes the owner to
 * `classifyMintProgram`.
 */
export type OwnedAccountLoader = (
  address: Address,
) => Promise<{ data: Uint8Array; owner: Address } | null>;

/**
 * Point-in-time account state keyed by base58 address — what referenceQuote
 * reads instead of the chain.
 */
export type AccountBytesMap = Record<string, Uint8Array>;

/**
 * Base shape of a decoded pool configuration. Each adapter extends it with
 * the venue-specific fields its quote emitter and swap builder need (vault
 * addresses, fee parameters, curve constants, ...) — everything is resolved
 * once, off-chain, by fetchPoolConfig.
 */
export interface PoolConfig {
  /** Slug of the adapter that produced this config. */
  venue: string;
  /** Pool state account address. */
  pool: Address;
}

/**
 * One account attached to the generated program. `ref` is the symbolic
 * account-plan ref used in generated SauceScript; `address` is present when
 * the adapter resolved it from PoolConfig and absent for caller-resolved refs
 * (the user's token accounts / owner from SwapUser).
 */
export interface VenueAccount {
  ref: string;
  address?: Address;
  writable?: boolean;
  signer?: boolean;
  /**
   * quoteRefs only: the account may legitimately NOT EXIST on-chain (e.g. an
   * uninitialized whirlpool TickArray PDA beyond the readable window). The
   * orchestrator's state fetch skips it when missing instead of throwing;
   * the fragment must never read it (a param/live gate decides), though it
   * still rides the transaction account list for the venue CPI.
   */
  optional?: boolean;
}

/**
 * User-side refs for buildSwap. Refs, not addresses: the caller resolves them
 * (resolveAccounts) when sending.
 */
export interface SwapUser {
  /** Ref of the user's output-token account. */
  outAta: string;
  /** Ref of the user's input-token account. */
  inAta: string;
  /** Ref of the user's wallet — token authority, attached as signer. */
  owner: string;
}

/**
 * A ready-to-CPI venue swap: raw instruction data plus its ordered accounts.
 * Venue-level min_out is always 1 — the recipe's post-swap outAta delta check
 * enforces the real bound.
 */
export interface VenueSwap {
  /** CALL target program id, baked into the bytecode. */
  programId: Address;
  /** Raw instruction data, discriminator included. */
  data: Uint8Array;
  /** Ordered exactly as the venue instruction expects. */
  accounts: VenueAccount[];
}

export interface SvmVenueAdapter {
  slug: string;
  kind: "constant-product" | "stable" | "sqrt-price";
  /** Mainnet program id. */
  programId: Address;
  /**
   * Off-chain, once per pool: fetch + decode the pool account (and its
   * config/vault deps), returning everything the emitter and swap builder
   * need. Reads accounts, with their owners, through the OwnedAccountLoader so
   * LiteSVM fixtures work without RPC and a mint is classified by its owner.
   * Throws a clear error naming the gate when the pool is out of scope (status
   * bits, curve_type, depeg, Token-2022 mints, transfer-fee extensions). It
   * throws before decoding when the account at `pool` is not owned by the
   * program that owns this venue's pools (`<venue> pool <address> is owned by
   * <owner>, not <program>`).
   */
  fetchPoolConfig(load: OwnedAccountLoader, pool: Address): Promise<PoolConfig>;
  /** Accounts to attach READ-ONLY for quoting (refs + resolved addresses from PoolConfig). */
  quoteAccounts(cfg: PoolConfig): VenueAccount[];
  /**
   * SauceScript fragment computing `q<i>`, the amountOut for exactIn
   * amountIn (bigint literal baked). A quote of 0 means the venue is unusable
   * for this amount (the program would fail); do not swap there. May call
   * shared helper functions (declared once by the generator).
   */
  emitQuote(cfg: PoolConfig, i: number, amountIn: bigint): string;
  /**
   * Swap CPI: raw instruction data + ordered account entries; venue-level
   * min_out set to 1 (the post-swap delta check enforces the real bound).
   */
  buildSwap(cfg: PoolConfig, user: SwapUser, amountIn: bigint): VenueSwap;
  /**
   * TS mirror of emitQuote for tests — MUST be independently derived from the
   * venue's quote formula in the historical venue investigation, not from reading the emitted
   * SauceScript. `state`
   * carries the accounts emitQuote reads; `now` is the unix timestamp for
   * time-dependent venues (amp ramps, locked-profit decay).
   */
  referenceQuote(cfg: PoolConfig, state: AccountBytesMap, amountIn: bigint, now: bigint): bigint;
}
